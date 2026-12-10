export type SyncProvider = 'none' | 'local-folder';

export type SyncStatusState =
  | 'disconnected'
  | 'needs-permission'
  | 'syncing'
  | 'synced'
  | 'error';

export type SyncSubdir = 'blobs' | 'sources' | 'materials' | 'versions' | 'tombstones';

export interface SyncFileEntry {
  /** Bare filename within its directory (e.g. `<id>.json` or `<sha256>.png`). */
  name: string;
  /** Relative path from library root (e.g. `materials/<id>.json`). */
  path: string;
  modifiedAt: number;
  size?: number;
}

export interface SyncRootEntry {
  name: string;
  kind: 'file' | 'directory';
}

export interface LibraryMarkerFile {
  schemaVersion: 1;
  app: 'texture-studio';
  createdAt: number;
}

export interface SyncResult {
  pulledMaterials: number;
  pushedMaterials: number;
  deletedLocalMaterials: number;
  deletedRemoteMaterials: number;
  pulledBlobs: number;
  pushedBlobs: number;
  pulledSources: number;
  pushedSources: number;
  changed: boolean;
  syncedAt: number;
}

export interface SyncConfigMeta {
  provider: SyncProvider;
  label: string;
  lastSyncedAt: number | null;
}

export type SyncErrorCode =
  | 'UNSUPPORTED_BROWSER'
  | 'USER_CANCELLED'
  | 'PERMISSION_DENIED'
  | 'FOLDER_NOT_EMPTY'
  | 'INVALID_LIBRARY_MARKER'
  | 'IO_ERROR';

export class SyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, message: string) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
  }
}

/**
 * Storage-agnostic adapter interface implemented by LocalFolderSyncAdapter
 * (and ready for future cloud adapters like Google Drive using the exact same layout).
 */
export interface SyncTarget {
  readonly provider: Exclude<SyncProvider, 'none'>;
  readonly label: string;
  ensureReady(interactive: boolean): Promise<'ready' | 'needs-permission'>;
  listRoot(): Promise<SyncRootEntry[]>;
  listDir(subdir: SyncSubdir): Promise<SyncFileEntry[]>;
  readBytes(path: string): Promise<Uint8Array | null>;
  writeBytes(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
}
