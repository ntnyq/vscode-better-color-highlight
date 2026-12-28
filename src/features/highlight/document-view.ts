import type { TextDocument, TextEditor } from 'vscode'
import { DecorationTypeCache } from './decorations/decoration-type'
import { clearDecorations } from './highlight-run'
import { clearHighlightState } from './state'

type Paint = (editor: TextEditor, cache: DecorationTypeCache) => void

/** One scan and render plan per document, independent decorations per split. */
export class DocumentView {
  public readonly document: TextDocument
  private readonly editors = new Map<TextEditor, DecorationTypeCache>()
  private paint?: Paint

  public constructor(document: TextDocument) {
    this.document = document
  }

  public sync(visible: ReadonlySet<TextEditor>) {
    for (const [editor, cache] of this.editors) {
      if (!visible.has(editor)) {
        cache.dispose()
        this.editors.delete(editor)
      }
    }

    for (const editor of visible) {
      if (!this.editors.has(editor)) {
        const cache = new DecorationTypeCache()

        this.editors.set(editor, cache)
        this.paint?.(editor, cache)
      }
    }
  }

  public render(paint: Paint) {
    this.paint = paint

    for (const [editor, cache] of this.editors) {
      paint(editor, cache)
    }
  }

  public invalidate() {
    this.paint = undefined
  }

  public clear() {
    this.render(clearDecorations)
    this.invalidate()
  }

  public dispose() {
    this.sync(new Set())
    clearHighlightState(this.document.uri.toString())
  }
}
