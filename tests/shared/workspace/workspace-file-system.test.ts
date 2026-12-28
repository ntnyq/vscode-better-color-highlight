import { describe, expect, it, vi } from 'vitest'
import {
  basenameWorkspacePath,
  dirnameWorkspacePath,
  extnameWorkspacePath,
  getWorkspacePathIdentity,
  isAbsoluteWorkspacePath,
  joinWorkspacePath,
  readWorkspaceFile,
  readWorkspaceDirectory,
  resolveWorkspaceGlob,
  resolveWorkspacePath,
  statWorkspaceFile,
} from '../../../src/shared/workspace/file-system'

const fileUri = {
  scheme: 'file',
  fsPath: '/tmp/tokens.css',
  toString: () => 'file:///tmp/tokens.css',
}
const openDocument = {
  getText: () => ':root { --brand: #0ea5e9; }',
  uri: fileUri,
  version: 7,
}

vi.mock('vscode', () => ({
  FileType: { File: 1, Directory: 2 },
  Uri: {
    file: () => fileUri,
    parse: () => fileUri,
  },
  workspace: {
    fs: {
      readDirectory: vi
        .fn<() => Promise<[string, number][]>>()
        .mockResolvedValue([
          ['values', 2],
          ['colors.xml', 1],
          ['linked', 66],
        ]),
      readFile: vi
        .fn<() => Promise<Uint8Array>>()
        .mockResolvedValue(new TextEncoder().encode('disk text')),
      stat: vi
        .fn<() => Promise<{ mtime: number; size: number }>>()
        .mockResolvedValue({ mtime: 1, size: 9 }),
    },
    textDocuments: [openDocument],
  },
}))

describe('workspace file system path helpers', () => {
  it('enumerates provider entries without following symbolic links', async () => {
    await expect(
      readWorkspaceDirectory('/workspace/res'),
    ).resolves.toStrictEqual([
      { name: 'values', kind: 'directory' },
      { name: 'colors.xml', kind: 'file' },
      { name: 'linked', kind: 'unknown' },
    ])
  })

  it('treats Windows drive paths as local paths instead of URI schemes', () => {
    const filePath = String.raw`C:\repo\src\entry.scss`

    expect(isAbsoluteWorkspacePath(filePath)).toBe(true)
    expect(basenameWorkspacePath(filePath)).toBe('entry.scss')
    expect(extnameWorkspacePath(filePath)).toBe('.scss')
    expect(dirnameWorkspacePath(filePath)).toBe('C:/repo/src')
    expect(resolveWorkspacePath(filePath, '../tokens')).toBe('C:/repo/tokens')
  })

  it('preserves URI authorities and encodes path-only special characters', () => {
    const remoteFileUri =
      'vscode-remote://ssh-remote+host/home/me/src/entry.scss'

    expect(
      joinWorkspacePath(dirnameWorkspacePath(remoteFileUri), 'theme #1.scss'),
    ).toBe('vscode-remote://ssh-remote+host/home/me/src/theme%20%231.scss')
    expect(resolveWorkspacePath(remoteFileUri, '../tokens?raw')).toBe(
      'vscode-remote://ssh-remote+host/home/me/tokens%3Fraw',
    )
  })

  it('keeps remote and file URI roots when resolving sibling files', () => {
    expect(
      resolveWorkspacePath(
        'vscode-remote://ssh-remote+host/main.css',
        'theme.css',
      ),
    ).toBe('vscode-remote://ssh-remote+host/theme.css')
    expect(resolveWorkspacePath('file:///main.css', 'theme.css')).toBe(
      'file:///theme.css',
    )
  })

  it('keeps Windows drive and UNC share roots when resolving siblings', () => {
    expect(resolveWorkspacePath('C:/main.css', '../theme.css')).toBe(
      'C:/theme.css',
    )
    expect(
      resolveWorkspacePath('//server/share/main.css', '../theme.css'),
    ).toBe('//server/share/theme.css')
    expect(resolveWorkspacePath('file:///C%3A/main.css', '../theme.css')).toBe(
      'file:///C%3A/theme.css',
    )
    expect(
      resolveWorkspacePath('file://server/share/main.css', '../theme.css'),
    ).toBe('file://server/share/theme.css')
    expect(getWorkspacePathIdentity('file://server/share/theme.css')).toBe(
      getWorkspacePathIdentity(String.raw`\\server\share\theme.css`),
    )
    expect(getWorkspacePathIdentity('//server/share/theme.css')).not.toBe(
      getWorkspacePathIdentity('/server/share/theme.css'),
    )
  })

  it('resolves parent segments before passing relative globs to the search provider', () => {
    expect(
      resolveWorkspaceGlob('../themes/**/*.css', 'file:///repo/src/app.css'),
    ).toStrictEqual({
      basePath: 'file:///repo',
      pattern: 'themes/**/*.css',
    })
    expect(resolveWorkspaceGlob('./*.css', '/repo/app.css')).toStrictEqual({
      basePath: '/repo',
      pattern: '*.css',
    })
  })

  it.each([
    ['/*.css', '/'],
    [String.raw`C:\*.css`, 'C:/'],
    ['//server/share/*.css', '//server/share/'],
    ['file:///*.css', 'file:///'],
    [
      'vscode-remote://ssh-remote+host/*.css',
      'vscode-remote://ssh-remote+host/',
    ],
  ])('retains the absolute search root for %s', (glob, basePath) => {
    expect(resolveWorkspaceGlob(glob)).toStrictEqual({
      basePath,
      pattern: '*.css',
    })
  })

  it('reads unsaved open-document text and reports its version', async () => {
    await expect(readWorkspaceFile('/tmp/tokens.css')).resolves.toBe(
      ':root { --brand: #0ea5e9; }',
    )
    await expect(statWorkspaceFile('/tmp/tokens.css')).resolves.toStrictEqual({
      documentSession: expect.any(Number) as unknown,
      documentVersion: 7,
      mtimeMs: 1,
      size: 27,
    })
  })
})
