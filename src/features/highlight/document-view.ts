import type {
  TextDocument,
  TextEditor,
  TextDocumentContentChangeEvent,
} from 'vscode'
import { DecorationTypeCache } from './decorations/decoration-type'
import { clearHighlightState } from './state'

type Paint = (
  editors: readonly TextEditor[],
  cache: DecorationTypeCache,
) => void

/** Splits share registered types but receive their own editor decorations. */
export class DocumentView {
  public readonly document: TextDocument
  private readonly cache = new DecorationTypeCache()
  private editors: ReadonlySet<TextEditor> = new Set()
  private paint?: Paint

  public constructor(document: TextDocument) {
    this.document = document
  }

  public sync(visible: ReadonlySet<TextEditor>) {
    const added = [...visible].filter(editor => !this.editors.has(editor))

    this.editors = visible

    if (added.length) {
      // A new split has no decorations, including when it opens during debounce.
      this.cache.overview.clear()
      this.paint?.(added, this.cache)
    }
  }

  public render(paint: Paint) {
    this.paint = paint
    paint([...this.editors], this.cache)
  }

  public changed(changes: readonly TextDocumentContentChangeEvent[]) {
    this.cache.overview.changed(changes)
  }

  public invalidate() {
    this.paint = undefined
  }

  public clear() {
    this.invalidate()
    clearHighlightState(this.document.uri.toString())

    for (const type of this.cache.getAll()) {
      for (const editor of this.editors) {
        editor.setDecorations(type, [])
      }
    }

    this.cache.clear()
  }

  public dispose() {
    this.invalidate()
    this.editors = new Set()
    this.cache.dispose()
    clearHighlightState(this.document.uri.toString())
  }
}
