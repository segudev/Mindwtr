import type { NativeHostResult } from './native-host-contract';
import { createNativeRequestReceipts, runStoreWrite, settleWrite } from './native-request-receipts';
import { useTaskStore } from './store';

// One icon string per Area or Project: a Lucide name (e.g. "briefcase") or an emoji. Null clears it.
// Area icons live on the synced Area row; Project icons live in settings.appearance.projectIcons,
// the same place the desktop picker writes them.
export type NativeItemIconRequest = { requestId: string; kind: 'area' | 'project'; id: string; icon: string | null };
export type NativeItemIconResult = { kind: 'area' | 'project'; id: string; icon: string | null; changed: boolean };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });

const readRequest = (value: unknown): NativeItemIconRequest | null => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const input = value as Record<string, unknown>;
    const keys = Object.keys(input);
    if (keys.length !== 4 || !['requestId', 'kind', 'id', 'icon'].every((key) => keys.includes(key))) return null;
    if (typeof input.requestId !== 'string' || !UUID.test(input.requestId)) return null;
    if (input.kind !== 'area' && input.kind !== 'project') return null;
    if (typeof input.id !== 'string' || !input.id || input.id.length > 500) return null;
    if (input.icon !== null && (typeof input.icon !== 'string' || input.icon.length > 64)) return null;
    const icon = typeof input.icon === 'string' ? input.icon.trim() || null : null;
    return { requestId: input.requestId, kind: input.kind, id: input.id, icon };
};

const currentIcon = (request: NativeItemIconRequest): NativeHostResult<string | null> => {
    const state = useTaskStore.getState();
    if (request.kind === 'area') {
        const area = state._allAreas.find((item) => item.id === request.id && !item.deletedAt);
        return area ? { ok: true, value: area.icon ?? null } : fail('STALE_REVISION', 'The Area is no longer there');
    }
    const project = state._allProjects.find((item) => item.id === request.id && !item.deletedAt);
    return project ? { ok: true, value: state.settings.appearance?.projectIcons?.[request.id] ?? null }
        : fail('STALE_REVISION', 'The Project is no longer there');
};

export function createItemIconMethods(deps: {
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
}) {
    const durableSave = async (): Promise<NativeHostResult<null>> => {
        try {
            if (useTaskStore.getState().persistenceFailure) await useTaskStore.getState().retryPersistence();
        } catch (error) {
            return fail('SAVE_FAILED', error instanceof Error ? error.message : String(error));
        }
        return deps.save();
    };
    const receipts = createNativeRequestReceipts({ save: durableSave });

    return {
        async runItemIcon(input: NativeItemIconRequest): Promise<NativeHostResult<NativeItemIconResult>> {
            const request = readRequest(input);
            if (!request) return fail('INVALID_INPUT', 'A bounded Area or Project icon request is required');
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            const payload = JSON.stringify(request);
            const identity = receipts.checkIdentity(request.requestId, payload);
            if (!identity.ok) return identity;
            return receipts.run<NativeItemIconResult>(request.requestId, payload, async () => {
                const before = currentIcon(request);
                if (!before.ok) return before;
                const result = { kind: request.kind, id: request.id, icon: request.icon };
                if (before.value === request.icon) return { ok: true, value: { ...result, changed: false } };
                const store = useTaskStore.getState();
                const written = request.kind === 'area'
                    ? await runStoreWrite(() => store.updateArea(request.id, { icon: request.icon ?? undefined }))
                    : await runStoreWrite(() => {
                        const icons = { ...(store.settings.appearance?.projectIcons ?? {}) };
                        if (request.icon) icons[request.id] = request.icon;
                        else delete icons[request.id];
                        return store.updateSettings({ appearance: { ...store.settings.appearance, projectIcons: icons } });
                    });
                return settleWrite(written, { ...result, changed: true });
            });
        },
    };
}
