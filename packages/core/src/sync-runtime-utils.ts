import type { AppData } from './types';
import { mapPass, type CooperativePass } from './cooperative';

const cloneValue = <T>(value: T): T => {
    if (typeof globalThis.structuredClone === 'function') {
        try {
            return globalThis.structuredClone(value);
        } catch {

        }
    }
    return JSON.parse(JSON.stringify(value)) as T;
};

export const cloneAppData = (data: AppData): AppData => cloneValue(data);

export function* cloneAppDataPass(data: AppData): CooperativePass<AppData> {
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
        copy[key] = Array.isArray(value) ? yield* mapPass(value, (item) => cloneValue(item)) : cloneValue(value);
    }
    return copy as unknown as AppData;
}

export const getErrorStatus = (error: unknown): number | null => {
    if (!error || typeof error !== 'object') return null;
    const anyError = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } };
    const status = anyError.status ?? anyError.statusCode ?? anyError.response?.status;
    return typeof status === 'number' ? status : null;
};

export type SyncFailureCooldownOptions = {
    consecutiveFailures: number;
    baseMs: number;
    maxMs: number;
};

export const resolveSyncFailureCooldownMs = ({
    consecutiveFailures,
    baseMs,
    maxMs,
}: SyncFailureCooldownOptions): number => {
    const attempt = Math.max(1, Math.floor(consecutiveFailures));
    const exponentialMs = baseMs * (2 ** (attempt - 1));
    return Math.min(maxMs, Math.max(baseMs, exponentialMs));
};

type AttachmentDownloadBackoffOptions = {
    missingBackoffMs: number;
    errorBackoffMs: number;
};

export const createAttachmentDownloadBackoff = (options: AttachmentDownloadBackoffOptions) => {
    const backoff = new Map<string, number>();

    return {
        getBlockedUntil(attachmentId: string): number | null {
            const blockedUntil = backoff.get(attachmentId);
            if (!blockedUntil) return null;
            if (Date.now() >= blockedUntil) {
                backoff.delete(attachmentId);
                return null;
            }
            return blockedUntil;
        },
        setFromError(attachmentId: string, error: unknown): void {
            const status = getErrorStatus(error);
            if (status === 404) {
                backoff.set(attachmentId, Date.now() + options.missingBackoffMs);
                return;
            }
            backoff.set(attachmentId, Date.now() + options.errorBackoffMs);
        },
        prune(now = Date.now()): void {
            for (const [id, blockedUntil] of backoff) {
                if (blockedUntil <= now) {
                    backoff.delete(id);
                }
            }
        },
        deleteEntry(attachmentId: string): void {
            backoff.delete(attachmentId);
        },
        clear(): void {
            backoff.clear();
        },
        size(): number {
            return backoff.size;
        },
    };
};
