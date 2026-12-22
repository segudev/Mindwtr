

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    inspectSyncArtifact,
    runSyncEncryptionTransitionWithDiagnostics,
    SyncEncryptionTerminalError,
} from '@mindwtr/core';

type NativeState = {
    state: 'off' | 'enabled' | 'remote-encrypted-no-key' | 'remote-plaintext';
    salt?: string;
    kdfParams?: { mKib: number; t: number; p: number };
    key?: string;
    incompleteTransition?: 'enable' | 'disable' | 'change-passphrase';
};

const native = vi.hoisted(() => ({
    state: { state: 'off' } as NativeState,
    calls: [] as string[],
    failingCommand: null as string | null,
    failSetAfterKeyWriteOnce: false,
}));

const bytesToBase64 = (bytes: Uint8Array): string => {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
};

vi.mock('./tauri-invoke', () => {
    const derive = async (passphrase: string, saltHex: string) => {

        const seed = new TextEncoder().encode(`${passphrase}:${saltHex}`);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', seed));
        return bytesToBase64(digest);
    };
    const invoke = async (command: string, args?: Record<string, unknown>) => {
        native.calls.push(command);
        if (native.failingCommand === command) throw new Error('local encryption state unavailable');
        switch (command) {
            case 'get_sync_encryption_status':
                return native.state.state === 'off'
                    ? { state: 'off', hasKey: false, incompleteTransition: native.state.incompleteTransition }
                    : { state: native.state.state, kdfParams: native.state.kdfParams, hasKey: Boolean(native.state.key), incompleteTransition: native.state.incompleteTransition };
            case 'get_sync_encryption_key_material':

                return native.state.state !== 'off'
                    && native.state.state !== 'remote-encrypted-no-key'
                    && native.state.key
                    ? { key: native.state.key, salt: native.state.salt, kdfParams: native.state.kdfParams }
                    : null;
            case 'set_sync_encryption_key_material':
                if (native.failSetAfterKeyWriteOnce) {
                    native.failSetAfterKeyWriteOnce = false;

                    native.state = { ...native.state, key: args?.key as string };
                    throw new Error('local encryption state unavailable');
                }
                native.state = {
                    state: 'enabled',
                    key: args?.key as string,
                    salt: args?.salt as string,
                    kdfParams: args?.kdfParams as NativeState['kdfParams'],
                };
                return null;
            case 'clear_sync_encryption_key_material':
                native.state = { state: 'off' };
                return null;
            case 'mark_sync_encryption_transition_incomplete':
                native.state = {
                    ...native.state,
                    incompleteTransition: args?.transitionKind as NativeState['incompleteTransition'],
                };
                return null;
            case 'mark_sync_encryption_remote_plaintext':
                if (native.state.state === 'enabled') {
                    native.state = { ...native.state, state: 'remote-plaintext' };
                }
                return null;
            case 'mark_sync_encryption_remote_discovered':
                if (native.state.state !== 'enabled') {
                    native.state = {
                        state: 'remote-encrypted-no-key',
                        salt: args?.salt as string,
                        kdfParams: args?.kdfParams as NativeState['kdfParams'],
                    };
                }
                return null;
            case 'derive_sync_encryption_key': {
                const salt = (args?.salt as string) ?? '00'.repeat(16);
                return {
                    key: await derive(args?.passphrase as string, salt),
                    salt,
                    kdfParams: args?.kdfParams ?? { mKib: 19456, t: 2, p: 1 },
                };
            }
            default:
                throw new Error(`unexpected command ${command}`);
        }
    };
    return {
        invokeNative: invoke,
        invokeNativeOr: async (_fallback: unknown, command: string, args?: Record<string, unknown>) =>
            invoke(command, args),
    };
});

const appLog = vi.hoisted(() => ({
    logInfo: vi.fn(async () => null),
    logWarn: vi.fn(async () => null),
}));
vi.mock('./app-log', () => appLog);

const {
    classifySyncEncryptionFailure,
    clearSyncEncryptionMaterialCache,
    createDesktopSyncEncryptionService,
    getSyncEncryptionMaterial,
    logSyncEncryptionEvent,
    markRemoteSyncEncryptionPlaintext,
    openAttachmentBytes,
    sealAttachmentBytes,
} = await import('./sync-encryption-service');

const serviceFor = () =>
    createDesktopSyncEncryptionService({
        location: {
            readTarget: async () => ({ backend: 'off' as const }),
            readLocationScope: async () => null,
            invalidateCycleProofs: async () => undefined,
        },
    });

beforeEach(() => {
    native.state = { state: 'off' };
    native.calls = [];
    native.failingCommand = null;
    native.failSetAfterKeyWriteOnce = false;
    clearSyncEncryptionMaterialCache();
});

describe('no backend yet (#1001)', () => {
    it('manages the key in Rust only, and refuses what needs a remote', async () => {
        const service = serviceFor();

        await service.enableSyncEncryption('correct horse battery');
        expect(native.state.state).toBe('enabled');
        expect(native.state.key).toBeTruthy();
        await expect(service.provideSyncEncryptionPassphrase('correct horse battery'))
            .rejects.toThrow('SYNC_ENCRYPTION_BACKEND_REQUIRED');

        await service.disableSyncEncryption();
        expect(native.state).toEqual({ state: 'off' });
    });
});

describe('attachment bytes', () => {
    it('propagates native encryption-state read failures instead of treating them as off', async () => {
        native.failingCommand = 'get_sync_encryption_status';

        await expect(getSyncEncryptionMaterial()).rejects.toThrow('local encryption state unavailable');
    });

    it('are a no-op while encryption is off', async () => {
        const bytes = new Uint8Array([9, 8, 7]);
        expect(await sealAttachmentBytes(bytes, 'attachments/a1.png')).toBe(bytes);
        expect(await openAttachmentBytes(bytes, 'attachments/a1.png')).toBe(bytes);
    });

    it('round-trips cached material with identity and refuses plaintext while enabled', async () => {
        native.state = {
            state: 'enabled',
            key: bytesToBase64(new Uint8Array(32).fill(7)),
            salt: '00'.repeat(16),
            kdfParams: { mKib: 19456, t: 2, p: 1 },
        };
        clearSyncEncryptionMaterialCache();

        const plain = new Uint8Array([1, 2, 3]);
        const sealed = await sealAttachmentBytes(plain, 'attachments/a1.png');
        expect(inspectSyncArtifact(sealed).kind).toBe('encrypted');
        expect(await openAttachmentBytes(sealed, 'attachments/a1.png')).toEqual(plain);

        await expect(openAttachmentBytes(plain, 'attachments/a1.png')).rejects.toThrow('PLAINTEXT_ATTACHMENT');
    });

    it('S3: fail closed on upload when local state says enabled but the keyring has no key', async () => {

        native.state = {
            state: 'enabled',
            kdfParams: { mKib: 19456, t: 2, p: 1 },
        };
        clearSyncEncryptionMaterialCache();

        await expect(sealAttachmentBytes(new Uint8Array([1, 2, 3]), 'attachments/a1.png')).rejects.toBeInstanceOf(
            SyncEncryptionTerminalError,
        );
    });

    it('fail closed, and record the discovery, when the bytes are encrypted and there is no key', async () => {
        native.state = {
            state: 'enabled',
            key: bytesToBase64(new Uint8Array(32).fill(7)),
            salt: '00'.repeat(16),
            kdfParams: { mKib: 19456, t: 2, p: 1 },
        };
        clearSyncEncryptionMaterialCache();
        const sealed = await sealAttachmentBytes(new Uint8Array([1, 2, 3]), 'attachments/a1.png');

        native.state = { state: 'off' };
        clearSyncEncryptionMaterialCache();
        await expect(openAttachmentBytes(sealed, 'attachments/a1.png')).rejects.toBeInstanceOf(SyncEncryptionTerminalError);
        expect(native.state.state).toBe('remote-encrypted-no-key');
    });

    it('fails closed for an unsupported MWENC1 attachment container', async () => {
        const truncated = new Uint8Array(20);
        truncated.set(new TextEncoder().encode('MWENC1'));

        await expect(openAttachmentBytes(truncated, 'attachments/a1.png')).rejects.toBeInstanceOf(
            SyncEncryptionTerminalError,
        );
    });
});

describe('failure classification', () => {
    it('persists remote-plaintext without disturbing the cached key', async () => {
        native.state = {
            state: 'enabled',
            key: bytesToBase64(new Uint8Array(32).fill(7)),
            salt: '00'.repeat(16),
            kdfParams: { mKib: 19456, t: 2, p: 1 },
        };
        clearSyncEncryptionMaterialCache();

        await markRemoteSyncEncryptionPlaintext();

        expect(native.state.state).toBe('remote-plaintext');

        expect(native.state.key).toBeTruthy();
    });

    it('maps decrypt failures to a passphrase signal and leaves everything else alone', () => {
        expect(classifySyncEncryptionFailure('SYNC_ENCRYPTION_TERMINAL: wrong passphrase or corrupted data'))
            .toBe('needs-passphrase');
        expect(classifySyncEncryptionFailure('SYNC_ENCRYPTION_STATE_UNAVAILABLE: invalid local state'))
            .toBe('local-state-unavailable');
        expect(classifySyncEncryptionFailure('SYNC_ENCRYPTION_REMOTE_ENCRYPTED'))
            .toBe('remote-encrypted-no-key');
        expect(classifySyncEncryptionFailure('SYNC_ENCRYPTION_REMOTE_PLAINTEXT'))
            .toBe('remote-plaintext');
        expect(classifySyncEncryptionFailure(new Error('SYNC_ENCRYPTION_TERMINAL: nope')))
            .toBe('needs-passphrase');

        expect(classifySyncEncryptionFailure('WebDAV GET failed (403): forbidden')).toBeNull();
        expect(classifySyncEncryptionFailure('Invalid sync payload shape: expected an object')).toBeNull();
    });
});

describe('sync-encryption diagnostics trail (#1056 follow-up)', () => {

    type LoggedCall = [string, { extra: Record<string, string> }];
    const capturedTrail = (): string => JSON.stringify(
        ([...appLog.logInfo.mock.calls, ...appLog.logWarn.mock.calls] as unknown as LoggedCall[])
            .filter((call) => typeof call[0] === 'string' && call[0].startsWith('[sync-encryption]')),
    );

    beforeEach(() => {
        appLog.logInfo.mockClear();
        appLog.logWarn.mockClear();
    });

    describe('attachment byte seams', () => {
        it('precedes a failing attachment decrypt (no key) with a remote-read line', async () => {
            native.state = {
                state: 'enabled',
                key: bytesToBase64(new Uint8Array(32).fill(7)),
                salt: '00'.repeat(16),
                kdfParams: { mKib: 19456, t: 2, p: 1 },
            };
            clearSyncEncryptionMaterialCache();
            const sealed = await sealAttachmentBytes(new Uint8Array([1, 2, 3]), 'attachments/a1.png');

            native.state = { state: 'off' };
            clearSyncEncryptionMaterialCache();
            appLog.logInfo.mockClear();
            appLog.logWarn.mockClear();

            await expect(openAttachmentBytes(sealed, 'attachments/a1.png')).rejects.toBeInstanceOf(SyncEncryptionTerminalError);

            const trail = capturedTrail();
            expect(trail).toContain('[sync-encryption] remote-read');
            expect(trail).toContain('"decision":"no-key"');
            expect(trail).toContain('"kind":"encrypted"');
        });

        it('precedes a failing attachment decrypt (unsupported container) with a remote-read line', async () => {
            const truncated = new Uint8Array(20);
            truncated.set(new TextEncoder().encode('MWENC1'));

            await expect(openAttachmentBytes(truncated, 'attachments/a1.png')).rejects.toBeInstanceOf(SyncEncryptionTerminalError);

            const trail = capturedTrail();
            expect(trail).toContain('[sync-encryption] remote-read');
            expect(trail).toContain('"kind":"unsupported"');
        });

        it('logs a remote-read line for an ordinary successful seal and decrypt', async () => {
            native.state = {
                state: 'enabled',
                key: bytesToBase64(new Uint8Array(32).fill(7)),
                salt: '00'.repeat(16),
                kdfParams: { mKib: 19456, t: 2, p: 1 },
            };
            clearSyncEncryptionMaterialCache();

            const sealed = await sealAttachmentBytes(new Uint8Array([1, 2, 3]), 'attachments/a1.png');
            await openAttachmentBytes(sealed, 'attachments/a1.png');

            const trail = capturedTrail();
            expect(trail).toContain('"decision":"seal"');
            expect(trail).toContain('"decision":"decrypt"');
        });

        it('logs a plaintext seal (encryption off) without upgrading it to a failure line', async () => {
            const bytes = new Uint8Array([9, 8, 7]);

            expect(await sealAttachmentBytes(bytes, 'attachments/a1.png')).toBe(bytes);

            const trail = capturedTrail();
            expect(trail).toContain('"decision":"seal"');
            expect(trail).toContain('"kind":"plaintext"');
        });

        it('names the attachment on both the seal and the open line', async () => {
            native.state = {
                state: 'enabled',
                key: bytesToBase64(new Uint8Array(32).fill(7)),
                salt: '00'.repeat(16),
                kdfParams: { mKib: 19456, t: 2, p: 1 },
            };
            clearSyncEncryptionMaterialCache();

            const sealed = await sealAttachmentBytes(new Uint8Array([1, 2, 3]), 'attachments/att-1.txt');
            await openAttachmentBytes(sealed, 'attachments/att-1.txt');

            const trail = capturedTrail();
            expect(trail).toContain('"artifact":"att-1.txt"');
            expect(trail).not.toContain('"artifact":"absent"');
        });
    });

    it('clamps a transition failure message instead of logging it whole', async () => {
        const longMessage = `/home/someone/very/long/sync/folder/path/${'x'.repeat(400)}`;

        await expect(runSyncEncryptionTransitionWithDiagnostics(logSyncEncryptionEvent, 'disable', 'file', undefined, async () => {
            throw new Error(longMessage);
        })).rejects.toThrow();

        const trail = capturedTrail();
        expect(trail).toContain('"outcome":"error"');
        expect(trail).not.toContain(longMessage);
        const logged = JSON.parse(trail) as LoggedCall[];
        const errorMessages = logged
            .map(([, context]) => context.extra.errorMessage)
            .filter((value): value is string => typeof value === 'string' && value !== '-');
        expect(errorMessages).toHaveLength(1);
        expect(errorMessages[0]!.length).toBeLessThanOrEqual(201);
    });
});
