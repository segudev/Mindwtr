import { describe, expect, it } from 'vitest';
import { parseFastSyncState, serializeFastSyncState, type FastSyncState } from './sync-fast-sync';

describe('sync fast state helpers', () => {
    it('parses only matching fast-sync state records', () => {
        const state: FastSyncState = {
            scope: 'scope-a',
            localFingerprint: 'local',
            remoteFingerprint: 'remote',
            checkedAt: '2026-06-10T00:00:00.000Z',
        };
        const raw = serializeFastSyncState(state);

        expect(parseFastSyncState(raw, 'scope-a')).toEqual(state);
        expect(parseFastSyncState(raw, 'scope-b')).toBeNull();
        expect(parseFastSyncState('{"scope":"scope-a"}', 'scope-a')).toBeNull();
        expect(parseFastSyncState('not-json', 'scope-a')).toBeNull();
    });
});
