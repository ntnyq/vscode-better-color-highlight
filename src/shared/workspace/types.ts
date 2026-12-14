/**
 * A provider's directory entry without following symbolic links.
 */
export interface WorkspaceDirectoryEntry {
  /**
   * Child name relative to the directory being listed.
   */
  readonly name: string

  /**
   * Entry type reported by the provider, with symbolic links treated as
   * unknown.
   */
  readonly kind: 'file' | 'directory' | 'unknown'
}

/**
 * Workspace file metadata used by dependency caches.
 */
export interface WorkspaceFileStat {
  /**
   * Open text-document version when unsaved editor content is available.
   */
  readonly documentVersion?: number

  /**
   * Identity of the open document instance, independent of its version.
   */
  readonly documentSession?: number

  /**
   * Last known file modification timestamp.
   */
  readonly mtimeMs: number

  /**
   * File size in bytes.
   */
  readonly size: number
}

/**
 * Parsed workspace path parts.
 */
export interface WorkspacePathParts {
  /**
   * URI prefix before the path, or empty for plain paths.
   */
  readonly prefix: string

  /**
   * Path component.
   */
  readonly path: string

  /**
   * Whether the original value was a URI string.
   */
  readonly isUri: boolean
}
