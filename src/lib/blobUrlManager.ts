/**
 * Centralized Object URL cache so components reuse object URLs for identical content hashes
 * and revoke them cleanly on eviction or deletion.
 */
const urlCache = new Map<string, string>();

export function getOrCreateBlobUrl(key: string, blob: Blob): string {
  const existing = urlCache.get(key);
  if (existing) return existing;
  const created = URL.createObjectURL(blob);
  urlCache.set(key, created);
  return created;
}

export function revokeBlobUrl(key: string): void {
  const existing = urlCache.get(key);
  if (existing) {
    URL.revokeObjectURL(existing);
    urlCache.delete(key);
  }
}

export function revokeImageBlobUrls(blobId: string): void {
  revokeBlobUrl(`blob-full-${blobId}`);
  revokeBlobUrl(`blob-thumb-${blobId}`);
}

export function revokeSourceImageUrls(sourceId: string): void {
  revokeBlobUrl(`src-full-${sourceId}`);
  revokeBlobUrl(`src-thumb-${sourceId}`);
}

export function revokeBlobUrlsByPrefix(prefix: string): void {
  for (const [key, url] of urlCache.entries()) {
    if (key.startsWith(prefix)) {
      URL.revokeObjectURL(url);
      urlCache.delete(key);
    }
  }
}

export function revokeAllBlobUrls(): void {
  for (const url of urlCache.values()) {
    URL.revokeObjectURL(url);
  }
  urlCache.clear();
}
