import { computeStableValueFingerprint, normalizeCloudUrl,  } from './sync-helpers';
import type { CloudProvider } from './sync-client-helpers';

export type FastSyncState = {
    scope: string;
    localFingerprint: string;
    remoteFingerprint: string;
    checkedAt: string;
};

export type FastSyncScopeContext = {
    backend: string;
    cloudProvider: CloudProvider | string;
    cloudConfig: { url?: string | null; token?: string | null } | null;
};

export const parseFastSyncState = (raw: string | null | undefined, scope: string): FastSyncState | null => {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<FastSyncState>;
        if (
            parsed.scope !== scope
            || typeof parsed.localFingerprint !== 'string'
            || typeof parsed.remoteFingerprint !== 'string'
        ) {
            return null;
        }
        return parsed as FastSyncState;
    } catch {
        return null;
    }
};

export const serializeFastSyncState = (state: FastSyncState): string => JSON.stringify(state);

export const buildFastSyncScope = (context: FastSyncScopeContext): string | null => {
    
    if ((context.backend === 'cloud') && context.cloudConfig?.url) {
        return computeStableValueFingerprint({
            backend: 'cloud',
            provider: 'selfhosted',
            url: normalizeCloudUrl(context.cloudConfig.url),
            token: context.cloudConfig.token || '',
        });
    }
    
    return null;
};
