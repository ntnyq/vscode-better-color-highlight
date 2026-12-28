import { isCancelled } from '../../../shared/guards'
import { visitInOrder } from '../../../shared/sequential'
import {
  basenameWorkspacePath,
  dirnameWorkspacePath,
  getWorkspacePathIdentity,
  joinWorkspacePath,
  readWorkspaceDirectory,
  readWorkspaceFile,
  statWorkspaceFile,
} from '../../../shared/workspace/file-system'
import { createWorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import type { WorkspaceReadBudget } from '../../../shared/workspace/read-budget'
import type { WorkspaceDirectoryEntry } from '../../../shared/workspace/types'
import type { StrategyContext } from '../../detection'
import {
  parseAndroidResourceDocument,
  type AndroidColorDeclaration,
  type AndroidResourceDocument,
} from './parser'

/**
 * Resource root and immediate subdirectory inferred from an XML path.
 */
export interface AndroidResourceLocation {
  /**
   * Path or URI of the enclosing res directory.
   */
  readonly root: string

  /**
   * Resource directory name including qualifiers, such as values-night.
   */
  readonly directory: string
}

/**
 * Unique unqualified declaration and the snapshot used to locate it.
 */
export interface AndroidColorSource extends AndroidColorDeclaration {
  /**
   * Path or URI of the defining values file.
   */
  readonly filePath: string

  /**
   * Full XML snapshot used to validate the navigation target.
   */
  readonly text: string
}

/**
 * Maximum candidate XML files in a complete resource index.
 */
const MAX_RESOURCE_FILES = 64

/**
 * Maximum values and color directories inspected under one resource root.
 */
const MAX_RESOURCE_DIRECTORIES = 64

/**
 * Maximum entries per directory listing before filtering by name.
 */
const MAX_DIRECTORY_ENTRIES = 4096

/**
 * Maximum UTF-8 size in bytes of an XML document used for navigation.
 */
export const MAX_ANDROID_RESOURCE_FILE_SIZE = 512 * 1024

/**
 * Supported Android resource directory names with optional qualifiers.
 */
const RESOURCE_DIRECTORY =
  /^(?:anim|animator|color|drawable|font|interpolator|layout|menu|mipmap|navigation|transition|values|xml)(?:-[\w-]+)?$/u

/**
 * Infer exactly one resource root from an XML file directly inside res/type.
 * No Gradle, source-set, dependency, or other module discovery is performed.
 *
 * @param filePath - Path or URI of the requesting XML file.
 * @returns The resource root and directory, or null for an unsupported path.
 */
export function getAndroidResourceLocation(
  filePath: string,
): AndroidResourceLocation | null {
  if (!basenameWorkspacePath(filePath).endsWith('.xml')) {
    return null
  }

  const directoryPath = dirnameWorkspacePath(filePath)
  const directory = basenameWorkspacePath(directoryPath)
  const root = dirnameWorkspacePath(directoryPath)

  return basenameWorkspacePath(root) === 'res' &&
    RESOURCE_DIRECTORY.test(directory)
    ? { root, directory }
    : null
}

/**
 * Read a complete, bounded resource index for one request. No persistent cache
 * means edits, closes, creates, deletes, and renamed qualifiers take effect on
 * the next navigation request. Open document contents take precedence on disk.
 * A null entry blocks duplicate, qualified, and state-list resource names.
 *
 * @param text - Current editor snapshot, including unsaved changes.
 * @param document - Resources parsed from the current snapshot.
 * @param filePath - Current XML file path or URI.
 * @param location - Resource directory and root inferred from the path.
 * @param context - Workspace permissions, cancellation, and shared read budget.
 * @returns The complete name index, or null when the scan cannot finish safely.
 */
export async function loadAndroidColorSources(
  text: string,
  document: AndroidResourceDocument,
  {
    filePath,
    location,
    context,
  }: {
    filePath: string
    location: AndroidResourceLocation
    context: StrategyContext
  },
): Promise<ReadonlyMap<string, AndroidColorSource | null> | null> {
  if (context.workspaceIsTrusted !== true || isCancelled(context.signal)) {
    return null
  }

  const sources = new Map<string, AndroidColorSource | null>()
  const budget = createWorkspaceReadBudget(
    MAX_RESOURCE_FILES + MAX_RESOURCE_DIRECTORIES + 1,
  )
  const claim = (path: string): boolean =>
    budget.tryClaim(path) &&
    (context.workspaceReadBudget?.tryClaim(path) ?? true)

  try {
    const candidates = await collectResourcePaths(
      location.root,
      { tryClaim: claim },
      context,
    )

    if (!candidates || isCancelled(context.signal)) {
      return null
    }

    const paths = new Map(
      candidates.map(path => [getWorkspacePathIdentity(path), path]),
    )
    const currentIdentity = getWorkspacePathIdentity(filePath)

    if (/^(?:values|color)(?:-|$)/u.test(location.directory)) {
      paths.set(currentIdentity, filePath)
    }

    if (paths.size > MAX_RESOURCE_FILES) {
      return null
    }

    const current = { text, document, identity: currentIdentity }
    const scan = { current, sources, context, claim, root: location.root }
    const failed = await visitInOrder(paths, ([identity, path]) =>
      collectAndroidSource(identity, path, scan),
    )

    return failed === null ? null : sources
  } catch {
    // A partial index cannot prove that a name is unique.
    return null
  }
}

interface ResourceScan {
  current: { text: string; document: AndroidResourceDocument; identity: string }
  sources: Map<string, AndroidColorSource | null>
  context: StrategyContext
  claim: (path: string) => boolean
  root: string
}

async function collectAndroidSource(
  identity: string,
  path: string,
  scan: ResourceScan,
) {
  const { context, sources, root, current } = scan

  if (isCancelled(context.signal)) {
    return null
  }

  const candidateLocation = getAndroidResourceLocation(path)

  if (
    !candidateLocation ||
    getWorkspacePathIdentity(candidateLocation.root) !==
      getWorkspacePathIdentity(root)
  ) {
    return null
  }

  const directory = candidateLocation.directory

  if (/^color(?:-|$)/u.test(directory)) {
    sources.set(basenameWorkspacePath(path).slice(0, -4), null)

    return undefined
  }

  if (!/^values(?:-|$)/u.test(directory)) {
    return null
  }

  const source =
    identity === current.identity
      ? current
      : await readAndroidSource(path, scan)

  if (!source) {
    return null
  }

  for (const declaration of source.document.declarations) {
    sources.set(
      declaration.name,
      isAmbiguousSource(directory, sources, declaration)
        ? null
        : { ...declaration, filePath: path, text: source.text },
    )
  }

  return undefined
}

async function readAndroidSource(
  path: string,
  { context, claim }: ResourceScan,
) {
  if (!claim(path)) {
    return null
  }

  const stat = await statWorkspaceFile(path)

  if (
    isCancelled(context.signal) ||
    stat.size > MAX_ANDROID_RESOURCE_FILE_SIZE
  ) {
    return null
  }

  const text = await readWorkspaceFile(path)

  if (invalidResourceText(context, text)) {
    return null
  }

  const document = parseAndroidResourceDocument(text, true)

  return document ? { text, document } : null
}

function isAmbiguousSource(
  directory: string,
  sources: Map<string, AndroidColorSource | null>,
  declaration: AndroidColorDeclaration,
) {
  return directory !== 'values' || sources.has(declaration.name)
}

function invalidResourceText(context: StrategyContext, sourceText: string) {
  return (
    isCancelled(context.signal) ||
    sourceText.length > MAX_ANDROID_RESOURCE_FILE_SIZE ||
    new TextEncoder().encode(sourceText).byteLength >
      MAX_ANDROID_RESOURCE_FILE_SIZE
  )
}

/**
 * Inspect only immediate values/color directories and their XML files. A
 * partial listing, unsupported entry, or exhausted budget rejects the index.
 */
async function collectResourcePaths(
  root: string,
  budget: WorkspaceReadBudget,
  context: StrategyContext,
): Promise<string[] | null> {
  if (!budget.tryClaim(root)) {
    return null
  }

  const entries = await readWorkspaceDirectory(root)

  if (isCancelled(context.signal) || entries.length > MAX_DIRECTORY_ENTRIES) {
    return null
  }

  const directories = entries.filter(entry =>
    /^(?:values|color)(?:-[\w-]+)?$/u.test(entry.name),
  )

  if (directories.length > MAX_RESOURCE_DIRECTORIES) {
    return null
  }

  const paths: string[] = []

  const directoryResult = await visitInOrder(directories, async directory => {
    if (directory.kind !== 'directory') {
      return null
    }

    const directoryPath = joinWorkspacePath(root, directory.name)

    if (!budget.tryClaim(directoryPath) || isCancelled(context.signal)) {
      return null
    }

    const files = await readWorkspaceDirectory(directoryPath)

    if (isCancelled(context.signal) || files.length > MAX_DIRECTORY_ENTRIES) {
      return null
    }

    for (const file of files) {
      if (!file.name.endsWith('.xml')) {
        continue
      }

      if (skipResourceFile(file)) {
        return null
      }

      paths.push(joinWorkspacePath(directoryPath, file.name))

      if (paths.length > MAX_RESOURCE_FILES) {
        return null
      }
    }

    return undefined
  })

  if (directoryResult !== undefined) {
    return directoryResult
  }

  return paths
}

function skipResourceFile(file: WorkspaceDirectoryEntry) {
  return file.kind !== 'file' || /[/\\]/u.test(file.name)
}
