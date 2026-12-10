import {
  SyncError,
  type SyncFileEntry,
  type SyncRootEntry,
  type SyncSubdir,
  type SyncTarget,
} from './syncTypes';

// Minimal File System Access API typings so strict TS compiles cleanly without extra @types packages
export interface FsaWritableFileStream {
  write(data: Uint8Array | Blob | string): Promise<void>;
  close(): Promise<void>;
}

export interface FsaFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FsaWritableFileStream>;
}

export interface FsaDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission(desc?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission(desc?: { mode?: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsaDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsaFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterableIterator<[string, FsaFileHandle | FsaDirectoryHandle]>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads' | 'pictures';
  }) => Promise<FsaDirectoryHandle>;
}

export function isLocalFolderSyncSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function'
  );
}

export async function pickLocalSyncFolder(): Promise<FsaDirectoryHandle> {
  if (!isLocalFolderSyncSupported()) {
    throw new SyncError(
      'UNSUPPORTED_BROWSER',
      'Local folder sync requires Chrome, Edge, Arc, or Brave on desktop.'
    );
  }

  try {
    const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker!;
    return await picker({
      id: 'texture-studio-library',
      mode: 'readwrite',
      startIn: 'documents',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new SyncError('USER_CANCELLED', 'Folder selection cancelled.');
    }
    throw new SyncError(
      'IO_ERROR',
      err instanceof Error ? err.message : 'Could not open local folder.'
    );
  }
}

function isNotFoundError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'NotFoundError';
}

/**
 * SyncTarget backed by a user-chosen local directory handle (including folders inside
 * Google Drive for Desktop, iCloud Drive, Dropbox, OneDrive, or a studio NAS).
 */
export class LocalFolderSyncAdapter implements SyncTarget {
  readonly provider = 'local-folder' as const;
  readonly handle: FsaDirectoryHandle;

  constructor(handle: FsaDirectoryHandle) {
    this.handle = handle;
  }

  get label(): string {
    return this.handle.name || 'Local Folder';
  }

  async ensureReady(interactive: boolean): Promise<'ready' | 'needs-permission'> {
    if (typeof this.handle.queryPermission !== 'function') return 'ready';
    const opts = { mode: 'readwrite' as const };
    try {
      const current = await this.handle.queryPermission(opts);
      if (current === 'granted') return 'ready';
      if (!interactive) return 'needs-permission';
      const requested = await this.handle.requestPermission(opts);
      if (requested === 'granted') return 'ready';
      throw new SyncError('PERMISSION_DENIED', 'Folder read/write permission was not granted.');
    } catch (err) {
      if (err instanceof SyncError) throw err;
      throw new SyncError(
        'PERMISSION_DENIED',
        err instanceof Error ? err.message : 'Could not verify folder permissions.'
      );
    }
  }

  async listRoot(): Promise<SyncRootEntry[]> {
    const out: SyncRootEntry[] = [];
    for await (const [name, entry] of this.handle.entries()) {
      out.push({ name, kind: entry.kind });
    }
    return out;
  }

  async listDir(subdir: SyncSubdir): Promise<SyncFileEntry[]> {
    let dir: FsaDirectoryHandle;
    try {
      dir = await this.handle.getDirectoryHandle(subdir, { create: false });
    } catch (err) {
      if (isNotFoundError(err)) return [];
      throw err;
    }

    const entries: SyncFileEntry[] = [];
    for await (const [name, entry] of dir.entries()) {
      if (entry.kind !== 'file') continue;
      entries.push({
        name,
        path: `${subdir}/${name}`,
        modifiedAt: 0,
      });
    }
    return entries;
  }

  private async resolveParentDir(
    path: string,
    create: boolean
  ): Promise<{ dir: FsaDirectoryHandle; filename: string } | null> {
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return null;
    const filename = parts[parts.length - 1];
    let dir = this.handle;
    for (let i = 0; i < parts.length - 1; i++) {
      try {
        dir = await dir.getDirectoryHandle(parts[i], { create });
      } catch (err) {
        if (!create && isNotFoundError(err)) return null;
        throw err;
      }
    }
    return { dir, filename };
  }

  async readBytes(path: string): Promise<Uint8Array | null> {
    const resolved = await this.resolveParentDir(path, false);
    if (!resolved) return null;
    try {
      const fileHandle = await resolved.dir.getFileHandle(resolved.filename, { create: false });
      const file = await fileHandle.getFile();
      const buffer = await file.arrayBuffer();
      return new Uint8Array(buffer);
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async writeBytes(path: string, bytes: Uint8Array, mimeType: string): Promise<void> {
    const resolved = await this.resolveParentDir(path, true);
    if (!resolved) return;
    const fileHandle = await resolved.dir.getFileHandle(resolved.filename, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await writable.write(new Blob([copy], { type: mimeType || 'application/octet-stream' }));
      await writable.close();
    } catch (err) {
      try {
        await writable.close();
      } catch {
        // Ignore close failure after write error
      }
      throw err;
    }
  }

  async deleteFile(path: string): Promise<void> {
    const resolved = await this.resolveParentDir(path, false);
    if (!resolved) return;
    try {
      await resolved.dir.removeEntry(resolved.filename);
    } catch (err) {
      if (isNotFoundError(err)) return;
      throw err;
    }
  }
}
