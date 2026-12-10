import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteSyncMeta,
  getSyncMeta,
  setSyncMeta,
  subscribeLibraryMutations,
} from '../db';
import {
  isLocalFolderSyncSupported,
  LocalFolderSyncAdapter,
  pickLocalSyncFolder,
  type FsaDirectoryHandle,
} from './localFolderAdapter';
import { runTwoWaySync, validateOrInitializeTarget } from './syncEngine';
import {
  SyncError,
  type SyncConfigMeta,
  type SyncErrorCode,
  type SyncResult,
  type SyncStatusState,
} from './syncTypes';

const META_KEY_HANDLE = 'localFolderHandle';
const META_KEY_CONFIG = 'syncConfig';
const AUTO_SYNC_DEBOUNCE_MS = 1500;
const FOCUS_SYNC_COOLDOWN_MS = 20_000;

export interface LibrarySyncState {
  supported: boolean;
  status: SyncStatusState;
  folderName: string | null;
  lastSyncedAt: number | null;
  errorCode: SyncErrorCode | null;
  errorMessage: string | null;
  lastResult: SyncResult | null;
}

export interface LibrarySyncController {
  state: LibrarySyncState;
  connectFolder: () => Promise<SyncResult | null>;
  reconnectFolder: () => Promise<SyncResult | null>;
  syncNow: () => Promise<SyncResult | null>;
  disconnectFolder: () => Promise<void>;
  clearError: () => void;
}

export function useLibrarySync(
  onRemoteDataChanged: () => Promise<void> | void
): LibrarySyncController {
  const supported = isLocalFolderSyncSupported();
  const [state, setState] = useState<LibrarySyncState>({
    supported,
    status: 'disconnected',
    folderName: null,
    lastSyncedAt: null,
    errorCode: null,
    errorMessage: null,
    lastResult: null,
  });

  const adapterRef = useRef<LocalFolderSyncAdapter | null>(null);
  const inFlightRef = useRef(false);
  const queuedSyncRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const lastAttemptRef = useRef<number>(0);
  const onChangedRef = useRef(onRemoteDataChanged);
  onChangedRef.current = onRemoteDataChanged;

  const executeSync = useCallback(
    async (adapter: LocalFolderSyncAdapter, interactive: boolean): Promise<SyncResult | null> => {
      if (inFlightRef.current) {
        queuedSyncRef.current = true;
        return null;
      }

      inFlightRef.current = true;
      lastAttemptRef.current = Date.now();
      setState((prev) => ({
        ...prev,
        status: 'syncing',
        folderName: adapter.label,
        errorCode: null,
        errorMessage: null,
      }));

      try {
        const perm = await adapter.ensureReady(interactive);
        if (perm === 'needs-permission') {
          setState((prev) => ({
            ...prev,
            status: 'needs-permission',
            folderName: adapter.label,
            errorCode: null,
            errorMessage: null,
          }));
          return null;
        }

        const result = await runTwoWaySync(adapter);
        const config: SyncConfigMeta = {
          provider: 'local-folder',
          label: adapter.label,
          lastSyncedAt: result.syncedAt,
        };
        await setSyncMeta(META_KEY_CONFIG, config);

        if (result.changed) {
          await onChangedRef.current();
        }

        setState((prev) => ({
          ...prev,
          status: 'synced',
          folderName: adapter.label,
          lastSyncedAt: result.syncedAt,
          errorCode: null,
          errorMessage: null,
          lastResult: result,
        }));
        return result;
      } catch (err) {
        const code: SyncErrorCode = err instanceof SyncError ? err.code : 'IO_ERROR';
        const message = err instanceof Error ? err.message : 'Sync failed.';
        setState((prev) => ({
          ...prev,
          status: code === 'PERMISSION_DENIED' ? 'needs-permission' : 'error',
          folderName: adapter.label,
          errorCode: code,
          errorMessage: message,
        }));
        return null;
      } finally {
        inFlightRef.current = false;
        if (queuedSyncRef.current && adapterRef.current === adapter) {
          queuedSyncRef.current = false;
          window.setTimeout(() => {
            if (adapterRef.current === adapter) {
              void executeSync(adapter, false);
            }
          }, 300);
        }
      }
    },
    []
  );

  // Hydrate persisted folder handle on startup
  useEffect(() => {
    if (!supported) return;
    let cancelled = false;

    void (async () => {
      try {
        const [handle, config] = await Promise.all([
          getSyncMeta<FsaDirectoryHandle>(META_KEY_HANDLE),
          getSyncMeta<SyncConfigMeta>(META_KEY_CONFIG),
        ]);
        if (cancelled || !handle) return;

        const adapter = new LocalFolderSyncAdapter(handle);
        adapterRef.current = adapter;

        const perm = await adapter.ensureReady(false);
        if (cancelled) return;

        if (perm === 'ready') {
          setState((prev) => ({
            ...prev,
            folderName: adapter.label,
            lastSyncedAt: config?.lastSyncedAt ?? null,
          }));
          void executeSync(adapter, false);
        } else {
          setState((prev) => ({
            ...prev,
            status: 'needs-permission',
            folderName: adapter.label,
            lastSyncedAt: config?.lastSyncedAt ?? null,
            errorCode: null,
            errorMessage: null,
          }));
        }
      } catch {
        // Ignore stale or revoked handle errors on boot
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [supported, executeSync]);

  // Debounced auto-sync after local IndexedDB mutations
  useEffect(() => {
    if (!supported) return;
    return subscribeLibraryMutations(() => {
      const adapter = adapterRef.current;
      if (!adapter) return;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (adapterRef.current === adapter) {
          void executeSync(adapter, false);
        }
      }, AUTO_SYNC_DEBOUNCE_MS);
    });
  }, [supported, executeSync]);

  // Quiet background sync when returning to the tab (pulls cloud-synced updates from other devices)
  useEffect(() => {
    if (!supported) return;
    const maybeSyncOnFocus = () => {
      const adapter = adapterRef.current;
      if (!adapter || inFlightRef.current) return;
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastAttemptRef.current < FOCUS_SYNC_COOLDOWN_MS) return;
      void (async () => {
        const perm = await adapter.ensureReady(false);
        if (perm === 'ready' && adapterRef.current === adapter) {
          void executeSync(adapter, false);
        }
      })();
    };

    window.addEventListener('focus', maybeSyncOnFocus);
    document.addEventListener('visibilitychange', maybeSyncOnFocus);
    return () => {
      window.removeEventListener('focus', maybeSyncOnFocus);
      document.removeEventListener('visibilitychange', maybeSyncOnFocus);
    };
  }, [supported, executeSync]);

  const connectFolder = useCallback(async (): Promise<SyncResult | null> => {
    try {
      const handle = await pickLocalSyncFolder();
      const adapter = new LocalFolderSyncAdapter(handle);
      await adapter.ensureReady(true);

      // Validate BEFORE persisting so choosing an unrelated non-empty folder never replaces an existing connection
      await validateOrInitializeTarget(adapter);

      await setSyncMeta(META_KEY_HANDLE, handle);
      await setSyncMeta<SyncConfigMeta>(META_KEY_CONFIG, {
        provider: 'local-folder',
        label: adapter.label,
        lastSyncedAt: null,
      });
      adapterRef.current = adapter;

      return await executeSync(adapter, true);
    } catch (err) {
      if (err instanceof SyncError && err.code === 'USER_CANCELLED') {
        return null;
      }
      const code: SyncErrorCode = err instanceof SyncError ? err.code : 'IO_ERROR';
      const message = err instanceof Error ? err.message : 'Could not connect folder.';
      setState((prev) => ({
        ...prev,
        status: adapterRef.current ? prev.status : 'disconnected',
        errorCode: code,
        errorMessage: message,
      }));
      throw err;
    }
  }, [executeSync]);

  const reconnectFolder = useCallback(async (): Promise<SyncResult | null> => {
    const adapter = adapterRef.current;
    if (!adapter) return null;
    return executeSync(adapter, true);
  }, [executeSync]);

  const syncNow = useCallback(async (): Promise<SyncResult | null> => {
    const adapter = adapterRef.current;
    if (!adapter) return null;
    return executeSync(adapter, true);
  }, [executeSync]);

  const disconnectFolder = useCallback(async (): Promise<void> => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    queuedSyncRef.current = false;
    adapterRef.current = null;
    await Promise.all([deleteSyncMeta(META_KEY_HANDLE), deleteSyncMeta(META_KEY_CONFIG)]);
    setState({
      supported,
      status: 'disconnected',
      folderName: null,
      lastSyncedAt: null,
      errorCode: null,
      errorMessage: null,
      lastResult: null,
    });
  }, [supported]);

  const clearError = useCallback(() => {
    setState((prev) => ({ ...prev, errorCode: null, errorMessage: null }));
  }, []);

  return {
    state,
    connectFolder,
    reconnectFolder,
    syncNow,
    disconnectFolder,
    clearError,
  };
}
