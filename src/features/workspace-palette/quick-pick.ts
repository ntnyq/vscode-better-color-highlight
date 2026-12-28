import {
  env,
  QuickInputButtons,
  Selection,
  ThemeIcon,
  Uri,
  window,
  workspace,
} from 'vscode'
import type { Disposable, QuickInputButton, QuickPickItem } from 'vscode'
import {
  getColorPresentationsFromRgba,
  parseResolvedColor,
} from '../../shared/color/presentation'
import { createColorSwatch } from '../../shared/color/swatch'
import { isNonEmptyString } from '../../shared/guards'
import { evaluateColorContrast } from '../contrast/evaluate'
import type { ColorContrastEvaluation } from '../contrast/types'
import type {
  ContrastColorSelection,
  WorkspaceColorGroup,
  WorkspaceColorOccurrence,
  WorkspacePaletteResult,
} from './types'

/**
 * Copy the group's HEX value while leaving the palette open.
 */
const copyButton: QuickInputButton = {
  iconPath: new ThemeIcon('copy'),
  tooltip: 'Copy HEX',
}

/**
 * Start a contrast comparison with the selected palette color.
 */
const contrastButton: QuickInputButton = {
  iconPath: new ThemeIcon('symbol-color'),
  tooltip: 'Check contrast',
}

/**
 * Quick pick row representing all occurrences of one resolved color.
 */
interface PaletteItem extends QuickPickItem {
  /**
   * Color formats and source locations used by row actions.
   */
  readonly group: WorkspaceColorGroup
}

/**
 * Row for navigating to a source occurrence or copying a formatted color.
 */
interface OccurrenceItem extends QuickPickItem {
  /**
   * Source location to validate and reveal when a navigation row is selected.
   */
  readonly occurrence?: WorkspaceColorOccurrence

  /**
   * Clipboard text supplied by a copy row.
   */
  readonly value?: string
}

/**
 * Palette entry offered for one role in a contrast comparison.
 */
interface ColorItem extends QuickPickItem {
  /**
   * Color passed to the comparison when this row is accepted.
   */
  readonly selection: ContrastColorSelection
}

/**
 * User action that closes a quick pick, including navigation and row buttons.
 * @template T - Item type retained for selections and button actions.
 */
type PickOutcome<T> =
  | { readonly kind: 'accept'; readonly item: T }
  | { readonly kind: 'back' }
  | { readonly kind: 'cancel' }
  | {
      readonly kind: 'item-button'
      readonly button: QuickInputButton
      readonly item: T
    }

/**
 * Content and event handling for one step of the palette quick pick.
 * @template T - Row type shared by the picker and its item-button handler.
 */
interface PickOptions<T extends QuickPickItem> {
  /**
   * Title bar actions such as returning to the previous step.
   * @default []
   */
  readonly buttons?: readonly QuickInputButton[]

  /**
   * Rows displayed in the order supplied by the caller.
   */
  readonly items: readonly T[]

  /**
   * Prompt shown while the filter input is empty.
   */
  readonly placeholder?: string

  /**
   * Heading for the current selection step.
   */
  readonly title: string

  /**
   * Handle a row action before closing the picker. Return false to keep the
   * picker open or true to finish with the button outcome.
   *
   * @param item - Row on which the action was triggered.
   * @param button - Button selected on that row.
   */
  readonly onItemButton?: (
    item: T,
    button: QuickInputButton,
  ) => Promise<boolean> | boolean
}

/**
 * Show the ephemeral workspace palette until the user navigates or cancels.
 *
 * @param palette - Grouped matches and scan statistics displayed in the picker.
 * @param onContrast - Open a comparison using the chosen color and the current
 *   palette.
 */
export async function showWorkspacePaletteQuickPick(
  palette: WorkspacePaletteResult,
  onContrast: (
    selection: ContrastColorSelection,
    palette: WorkspacePaletteResult,
  ) => Promise<void>,
) {
  const items = palette.groups.map(toPaletteItem)

  await repeatPicker(async () => {
    const outcome = await runQuickPick({
      items,
      title: paletteTitle(palette),
      placeholder: 'Select a color to view its occurrences',
      async onItemButton(item, button) {
        if (button === copyButton) {
          await env.clipboard.writeText(item.group.presentations.hex)

          return false
        }

        return true
      },
    })

    if (outcome.kind === 'item-button' && outcome.button === contrastButton) {
      await onContrast({ color: outcome.item.group.color }, palette)

      return 'done'
    }

    if (outcome.kind !== 'accept') {
      return outcome.kind === 'cancel' ? 'done' : 'retry'
    }

    const next = await showOccurrenceQuickPick(outcome.item.group)

    return next === 'back' ? 'retry' : 'done'
  })
}

/** Reopen a picker after copying, going back, or failing to open a file. */
async function repeatPicker<T extends string>(
  step: () => Promise<T | 'retry'>,
): Promise<T> {
  const result = await step()

  return result === 'retry' ? repeatPicker(step) : result
}

/**
 * Ask which contrast role a palette-button selection should occupy.
 */
export async function selectContrastRole(): Promise<
  'background' | 'cancel' | 'foreground'
> {
  const outcome = await runQuickPick({
    items: [
      { label: 'Background', description: 'Use this color as the canvas' },
      { label: 'Foreground', description: 'Use this color as the text' },
    ],
    title: 'Use Selected Color As',
  })

  if (outcome.kind !== 'accept') {
    return 'cancel'
  }

  return outcome.item.label === 'Background' ? 'background' : 'foreground'
}

/**
 * Select one color group for a contrast role.
 *
 * @param palette - Scan results to reuse for this selection.
 * @param role - Color role displayed in the prompt.
 * @param allowBack - Whether to offer navigation to the preceding step.
 * @returns The selected color, 'back' for navigation, or null on cancellation.
 */
export async function selectContrastColor(
  palette: WorkspacePaletteResult,
  role: 'Background' | 'Foreground',
  allowBack: boolean,
): Promise<ContrastColorSelection | 'back' | null> {
  const outcome = await runQuickPick({
    buttons: allowBack ? [QuickInputButtons.Back] : undefined,
    items: palette.groups.map<ColorItem>(group => ({
      ...colorRow(group),
      selection: { color: group.color },
    })),
    placeholder: `Select the ${role.toLocaleLowerCase()} color`,
    title: `${role} Color`,
  })

  if (outcome.kind === 'back') {
    return 'back'
  }

  if (outcome.kind !== 'accept') {
    return null
  }

  return outcome.item.selection
}

/**
 * Next comparison step requested from the results, including replacing either
 * color or starting over.
 */
export type ContrastResultAction =
  | 'background'
  | 'cancel'
  | 'foreground'
  | 'rerun'

/**
 * Display one WCAG comparison and return the requested next action.
 *
 * @param background - Color behind the text, opaque for a determinate result.
 * @param foreground - Text color to composite over the background.
 * @param canChangeSelection - Offer replacement and retry actions when a
 *   palette is available.
 * @returns The next requested comparison step, or 'cancel' when dismissed.
 */
export async function showContrastResult(
  background: ContrastColorSelection,
  foreground: ContrastColorSelection,
  canChangeSelection: boolean,
): Promise<ContrastResultAction> {
  const backgroundRgba = parseResolvedColor(background.color)
  const foregroundRgba = parseResolvedColor(foreground.color)

  if (!backgroundRgba || !foregroundRgba) {
    await window.showWarningMessage('The selected color could not be compared.')

    return 'cancel'
  }

  const evaluation = evaluateColorContrast(foregroundRgba, backgroundRgba)
  const { items, title } = buildContrastResult(
    evaluation,
    background,
    foreground,
    canChangeSelection,
  )

  return repeatPicker<ContrastResultAction>(async () => {
    const outcome = await runQuickPick({ items, title })

    if (outcome.kind !== 'accept') {
      return 'cancel'
    }

    if (isNonEmptyString(outcome.item.value)) {
      await env.clipboard.writeText(outcome.item.value)

      return 'retry'
    }

    return outcome.item.action ?? 'retry'
  })
}

/** Build the WCAG summary and the actions available for the current pair. */
function buildContrastResult(
  evaluation: ColorContrastEvaluation,
  background: ContrastColorSelection,
  foreground: ContrastColorSelection,
  canChangeSelection: boolean,
) {
  const items: (QuickPickItem & {
    action?: ContrastResultAction
    value?: string
  })[] = []
  let title: string

  if (evaluation.kind === 'determinate') {
    title = `Color Contrast — ${evaluation.ratio.toFixed(2)}:1`
    const effective = getColorPresentationsFromRgba(
      evaluation.effectiveForeground,
    ).rgb

    items.push(
      resultRow('AA normal text', evaluation.aaNormalText),
      resultRow('AA large text', evaluation.aaLargeText),
      resultRow('AAA normal text', evaluation.aaaNormalText),
      resultRow('AAA large text', evaluation.aaaLargeText),
      {
        label: 'Effective foreground',
        description: effective,
        value: effective,
      },
    )
  } else {
    title = 'Color Contrast — Indeterminate'
    items.push({
      label: 'Cannot determine WCAG contrast',
      detail:
        'The selected background is translucent, so its effective canvas color is unknown.',
    })
  }

  if (canChangeSelection) {
    for (const action of ['background', 'foreground'] as const) {
      items.push({
        action,
        label: `Change ${action} color`,
        description:
          action === 'background' ? background.color : foreground.color,
      })
    }
  }

  items.push(
    { label: 'Copy background color', value: background.color },
    { label: 'Copy foreground color', value: foreground.color },
  )

  if (canChangeSelection) {
    items.push({ action: 'rerun', label: 'Compare another pair' })
  }

  return {
    items,
    title,
  }
}

/**
 * Show color occurrences with copy actions and navigation back to the palette.
 */
async function showOccurrenceQuickPick(
  group: WorkspaceColorGroup,
): Promise<'back' | 'cancel' | 'done'> {
  return repeatPicker<'back' | 'cancel' | 'done'>(async () => {
    const outcome = await runQuickPick<OccurrenceItem>({
      buttons: [QuickInputButtons.Back],
      items: [
        { label: 'Copy as HEX', value: group.presentations.hex },
        { label: 'Copy as RGB', value: group.presentations.rgb },
        { label: 'Copy as HSL', value: group.presentations.hsl },
        { label: 'Copy as OKLCH', value: group.presentations.oklch },
        ...group.occurrences.map(occurrence => ({
          description: occurrence.sourceText,
          label: Uri.parse(occurrence.uri).path,
          occurrence,
        })),
      ],
      title: `${group.presentations.hex} Occurrences`,
    })

    if (outcome.kind === 'back') {
      return 'back'
    }

    if (outcome.kind !== 'accept') {
      return 'cancel'
    }

    if (isNonEmptyString(outcome.item.value)) {
      await env.clipboard.writeText(outcome.item.value)

      return 'retry'
    }

    if (
      outcome.item.occurrence &&
      (await navigateToOccurrence(outcome.item.occurrence))
    ) {
      return 'done'
    }

    return 'retry'
  })
}

/**
 * Reveal an occurrence only if its file and original source text still match.
 */
async function navigateToOccurrence(
  occurrence: WorkspaceColorOccurrence,
): Promise<boolean> {
  let document

  try {
    document = await workspace.openTextDocument(Uri.parse(occurrence.uri))
  } catch {
    await window.showWarningMessage(
      'The selected color file is no longer available.',
    )

    return false
  }

  const start = document.positionAt(occurrence.start)
  const end = document.positionAt(occurrence.end)
  const selection = new Selection(start, end)

  if (document.getText(selection) !== occurrence.sourceText) {
    await window.showWarningMessage(
      'The selected color occurrence has changed.',
    )

    return false
  }

  try {
    const editor = await window.showTextDocument(document)

    editor.selection = selection
    editor.revealRange(selection)

    return true
  } catch {
    await window.showWarningMessage(
      'The selected color file could not be opened.',
    )

    return false
  }
}

/**
 * Create a palette picker item with color formats and occurrence actions.
 */
function toPaletteItem(group: WorkspaceColorGroup): PaletteItem {
  return {
    buttons: [copyButton, contrastButton],
    group,
    ...colorRow(group),
  }
}

const colorRows = new WeakMap<WorkspaceColorGroup, QuickPickItem>()

/**
 * Share the same color preview and metadata across both picker flows.
 */
function colorRow(group: WorkspaceColorGroup): QuickPickItem {
  const cached = colorRows.get(group)

  if (cached) {
    return cached
  }

  const swatch = createColorSwatch(group.color, 'icon')
  const occurrences = group.occurrences.length
  const files = new Set(group.occurrences.map(item => item.uri)).size
  const row = {
    description: `${occurrences} ${plural(occurrences, 'occurrence')} in ${files} ${plural(files, 'file')}`,
    detail: `${group.presentations.rgb} · ${group.presentations.hsl} · ${group.presentations.oklch}`,
    iconPath:
      swatch !== null ? Uri.parse(swatch) : new ThemeIcon('symbol-color'),
    label: group.presentations.hex,
  }

  colorRows.set(group, row)

  return row
}

/**
 * Build the palette title with scanned, skipped, and truncated result counts.
 */
function paletteTitle(palette: WorkspacePaletteResult): string {
  const parts = [
    `${palette.scannedFileCount} ${plural(palette.scannedFileCount, 'file')}`,
  ]

  if (palette.skippedFileCount > 0) {
    parts.push(`${palette.skippedFileCount} skipped`)
  }

  if (palette.truncated) {
    parts.push('files truncated')
  }

  if (palette.occurrenceTruncated) {
    parts.push('occurrences truncated')
  }

  return `Workspace Palette — ${parts.join(' · ')}`
}

/**
 * Choose the singular noun for one item and append s otherwise.
 */
function plural(count: number, singular: string): string {
  return count === 1 ? singular : `${singular}s`
}

/**
 * Create a contrast threshold result row with pass or fail status.
 */
function resultRow(label: string, passed: boolean): QuickPickItem {
  return {
    description: passed ? 'Pass' : 'Fail',
    iconPath: new ThemeIcon(passed ? 'pass' : 'error'),
    label,
  }
}

/**
 * Show a quick pick and dispose its resources when an outcome is selected.
 */
function runQuickPick<T extends QuickPickItem>({
  buttons,
  items,
  onItemButton,
  placeholder,
  title,
}: PickOptions<T>): Promise<PickOutcome<T>> {
  const quickPick = window.createQuickPick<T>()

  quickPick.buttons = buttons ? [...buttons] : []
  quickPick.items = [...items]
  quickPick.placeholder = placeholder
  quickPick.title = title

  const { promise, resolve } = Promise.withResolvers<PickOutcome<T>>()
  const disposables: Disposable[] = []
  let settled = false
  const finish = (outcome: PickOutcome<T>) => {
    if (settled) {
      return
    }

    settled = true

    for (const disposable of disposables) {
      disposable.dispose()
    }

    quickPick.dispose()
    resolve(outcome)
  }

  disposables.push(
    quickPick.onDidAccept(() => {
      const item = quickPick.selectedItems.at(0)

      if (item) {
        finish({ kind: 'accept', item })
      }
    }),
    quickPick.onDidHide(() => finish({ kind: 'cancel' })),
    quickPick.onDidTriggerButton(button => {
      if (button === QuickInputButtons.Back) {
        finish({ kind: 'back' })
      }
    }),
    quickPick.onDidTriggerItemButton(async ({ button, item }) => {
      if (onItemButton && !(await onItemButton(item, button))) {
        return
      }

      finish({ button, item, kind: 'item-button' })
    }),
  )
  quickPick.show()

  return promise
}
