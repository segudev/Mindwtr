import { normalizeSyncFileLockError, SyncFileLockUnavailableError } from './sync-service-utils';

export type SyncFileLockNativePort = {
    acquireAsync(uri: string): Promise<string>;
    revalidateAsync(token: string): Promise<void>;
    releaseAsync(token: string): Promise<void>;
};

const SYNC_FILE_LOCK_IDENTITY_LOST_CODE = 'SYNC_FILE_LOCK_IDENTITY_LOST';

export type MobileFileSyncLease = {
    token: string;
};

export class SyncFileLockIdentityLostError extends SyncFileLockUnavailableError {
    constructor(cause: unknown) {
        super('Safe File Sync locking was lost because the lock identity changed.');
        this.name = 'SyncFileLockIdentityLostError';
        (this as Error & { cause?: unknown }).cause = cause;
    }
}

const isNativeLockIdentityLoss = (error: unknown): boolean =>
    String(error ?? '').includes(SYNC_FILE_LOCK_IDENTITY_LOST_CODE)
    || /SYNC_FILE_LOCK_UNAVAILABLE:[^\n]*(?:identity|root)[^\n]*changed/i.test(String(error ?? ''));

export const createMobileFileSyncLeases = (host: {
    nativeModule(): SyncFileLockNativePort | null;
}) => {
    const acquire = async (syncFileUri: string): Promise<MobileFileSyncLease> => {
        const nativeModule = host.nativeModule();
        if (!nativeModule) {
            throw new SyncFileLockUnavailableError();
        }
        let token: string;
        try {
            token = await nativeModule.acquireAsync(syncFileUri);
        } catch (error) {
            throw normalizeSyncFileLockError(error);
        }
        if (!token || typeof token !== 'string') {
            throw new SyncFileLockUnavailableError();
        }
        return { token };
    };

    const revalidate = async (lease: MobileFileSyncLease): Promise<void> => {
        const nativeModule = host.nativeModule();
        if (!nativeModule) throw new SyncFileLockUnavailableError();
        try {
            await nativeModule.revalidateAsync(lease.token);
        } catch (error) {
            throw normalizeSyncFileLockError(error);
        }
    };

    const release = async (lease: MobileFileSyncLease): Promise<void> => {
        const nativeModule = host.nativeModule();
        if (!nativeModule) {
            throw new SyncFileLockUnavailableError();
        }
        try {
            await nativeModule.releaseAsync(lease.token);
        } catch (error) {
            if (isNativeLockIdentityLoss(error)) throw new SyncFileLockIdentityLostError(error);
            throw normalizeSyncFileLockError(error);
        }
    };

    return { acquire, revalidate, release };
};
