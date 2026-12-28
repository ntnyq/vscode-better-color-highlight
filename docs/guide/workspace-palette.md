# Workspace palette

English · [简体中文](../zh/guide/workspace-palette.md)

Run `color-highlight.showWorkspacePalette` to scan the workspace on demand and
group every detected color by its canonical value. The scan uses
`color-highlight.workspacePaletteInclude`, whose default is `"**/*"`, and
`color-highlight.workspacePaletteExclude`, whose default is
`"{**/.git/**,**/node_modules/**,**/dist/**,**/build/**,**/coverage/**}"`.
Empty or invalid glob patterns show an error without returning partial results.

The top-level Quick Pick can copy a color as HEX or begin a contrast check.
Opening a color lists its occurrences and actions to copy it as HEX, RGB, HSL,
or OKLCH. Choosing an occurrence opens the document and selects the exact source
text; deleted or stale occurrences produce a warning instead of selecting a
different range. Palette data belongs to that Quick Pick session, so the
extension does not retain a workspace index after the interaction ends.

Select **Check contrast** to [compare two colors](contrast.md).

## Scan limits

Each palette invocation is cancellable and has non-configurable safety bounds:
at most 256 workspace files, 512 KiB of UTF-8 text per file, and 512 unique dependency-file reads
shared by the entire scan, plus 2,000 retained occurrences per
file, 20,000 retained occurrences per scan, and 1,024 distinct color groups. The extension also
honors `color-highlight.maxFileSize`. Open, unsaved content overrides a matched
file's disk content, but new or untitled documents outside the bounded query are
not added. Binary, unreadable, over-limit, and unsupported files are skipped in
isolation. Results are ordered deterministically by URI; when more than 256
files match, progress and the final palette disclose file truncation. The final
palette separately discloses occurrence truncation whenever any occurrence is
omitted by a per-file, global, or distinct-group retention cap.
Cancelling the scan opens no stale palette.

See [workspace trust and compatibility](../reference/compatibility.md).

[Documentation index](../README.md)
