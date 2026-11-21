/** A handle lives only for the folder opened through the desktop's native picker. */
export interface DesktopLocalFolder {
  token: string;
  name: string;
  trusted: boolean;
  /** Opaque grouping for open folders on the same drive or mounted volume. */
  volumeId?: string;
  isVolumeRoot?: boolean;
  parentName?: string;
}

export interface DesktopLocalFolderChoice extends DesktopLocalFolder {
  /** A previously opened directory at this location was replaced on disk. */
  replacedToken?: string;
}

export interface DesktopLocalEntry {
  name: string;
  kind: 'directory' | 'document' | 'file' | 'link';
}

export interface DesktopLocalFilePage {
  entries: DesktopLocalEntry[];
  next: { snapshot: string; offset: number } | null;
}

export interface DesktopLocalFiles {
  readonly supportsDocumentOpen?: boolean;
  listPage?(
    token: string,
    segments: string[],
    cursor?: NonNullable<DesktopLocalFilePage['next']>
  ): Promise<DesktopLocalFilePage>;
  choose(): Promise<DesktopLocalFolderChoice | null>;
  list(token: string, segments: string[]): Promise<DesktopLocalEntry[]>;
  setTrust(token: string, trusted: boolean): Promise<DesktopLocalFolder>;
  open(token: string, segments: string[]): Promise<'opened' | 'revealed'>;
  close(token: string): Promise<void>;
}
