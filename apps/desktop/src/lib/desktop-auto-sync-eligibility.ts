import { canAutoSync, type SyncBackend } from '@mindwtr/core';

type SyncServiceLike = {
    getPersistedSyncConfigurationSnapshot: () => Promise<{
        backend: SyncBackend;
        syncPath: string;
        cloud: { url: string };
    }>;
};

export async function canDesktopAutoSync(syncService: SyncServiceLike): Promise<boolean> {
    const { backend, syncPath, cloud } = await syncService.getPersistedSyncConfigurationSnapshot();
    return canAutoSync({
        backend,
        filePath: backend === 'file' ? syncPath : undefined,
        cloudUrl: backend === 'cloud' ? cloud.url : undefined,
    });
}
