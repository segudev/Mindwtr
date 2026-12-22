export type RemoteFileMetadata = {
    exists: boolean;
    fingerprint: string | null;
    etag: string | null;
    lastModified: string | null;
    contentLength: string | null;
};

export const buildHttpRemoteFileFingerprint = (
    source: string,
    metadata: Pick<RemoteFileMetadata, 'etag' | 'lastModified' | 'contentLength'>,
): string | null => {
    const etag = metadata.etag?.trim() || '';
    const lastModified = metadata.lastModified?.trim() || '';
    const contentLength = metadata.contentLength?.trim() || '';
    if (etag) return `${source}:v1:etag=${etag}`;
    if (lastModified && contentLength) return `${source}:v1:mtime=${lastModified}:len=${contentLength}`;
    return null;
};
