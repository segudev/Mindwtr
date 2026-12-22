import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { spawn, type ChildProcess } from 'child_process';
import { connect } from 'net';
import {
    existsSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import {
    DEFAULT_PROJECT_COLOR,
    cloudHeadJson,
    cloudPutJson,
    flushPendingSave,
    parseSyncDocument,
    resetForTests,
    setStorageAdapter,
    useTaskStore,
    type AppData,
    type Project,
    type Section,
    type Task,
} from '@mindwtr/core';
import {
    getToken,
    isAuthorizedToken,
    parseAllowedAuthTokens,
    tokenToKey,
} from './server-auth';
import {
    CLOUD_AREA_CREATION_ALLOWED_PROP_KEYS,
    CLOUD_AREA_PATCH_ALLOWED_PROP_KEYS,
    CLOUD_PROJECT_CREATION_ALLOWED_PROP_KEYS,
    CLOUD_PROJECT_PATCH_ALLOWED_PROP_KEYS,
    CLOUD_SECTION_CREATION_ALLOWED_PROP_KEYS,
    CLOUD_SECTION_PATCH_ALLOWED_PROP_KEYS,
    CLOUD_TASK_CREATION_ALLOWED_PROP_KEYS,
    CLOUD_TASK_PATCH_ALLOWED_PROP_KEYS,
} from './server-config';
import {
    __serverDataCacheTestUtils,
    loadAppData,
} from './server-data-cache';
import {
    createRequestAbortError,
    createWriteLockRunner,
    isBodyReadError,
    isPathWithinRoot,
    normalizeAttachmentRelativePath,
    pathContainsSymlink,
    readJsonBody,
    resolveAttachmentPath,
    writeData,
} from './server-storage';
import {
    asStatus,
    validateAppData,
    validateEntityProps,
} from './server-validation';
import {
    resolveServerMergeTimestamp,
    startCloudServer,
    type CloudRequestCompletion,
} from './server';

const expireFileForOrphanGc = (path: string): void => {
    const staleTime = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(path, staleTime, staleTime);
};

const testDirectory = dirname(fileURLToPath(import.meta.url));
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const waitForChildExit = async (
    child: ChildProcess,
    timeoutMs: number,
): Promise<{ timedOut: boolean; code: number | null }> => {
    if (child.exitCode !== null || child.signalCode !== null) {
        return { timedOut: false, code: child.exitCode };
    }
    return new Promise((resolve) => {
        const onExit = (code: number | null) => {
            clearTimeout(timeout);
            resolve({ timedOut: false, code });
        };
        const timeout = setTimeout(() => {
            child.off('exit', onExit);
            resolve({ timedOut: true, code: null });
        }, timeoutMs);
        child.once('exit', onExit);
    });
};
const collectChildStderr = (child: ChildProcess): (() => string) => {
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
        stderr += String(chunk);
    });
    return () => stderr.trim();
};

const makeTestTask = (overrides: Pick<Task, 'id' | 'title'> & Partial<Task>): Task => ({
    status: 'inbox',
    tags: [],
    contexts: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
});

describe('cloud server utils', () => {

    test('parses bearer token and hashes it', () => {
        const req = new Request('http://localhost/v1/data', {
            headers: { Authorization: 'Bearer demo-token-1234567890' },
        });
        const token = getToken(req);
        expect(token).toBe('demo-token-1234567890');
        expect(tokenToKey(token!)).toHaveLength(64);

        const base64TokenReq = new Request('http://localhost/v1/data', {
            headers: { Authorization: 'Bearer YWxhZGRpbjpvcGVuL3Nlc2FtZT0=' },
        });
        expect(getToken(base64TokenReq)).toBe('YWxhZGRpbjpvcGVuL3Nlc2FtZT0=');

        const shortTokenReq = new Request('http://localhost/v1/data', {
            headers: { Authorization: 'Bearer short' },
        });
        expect(getToken(shortTokenReq)).toBeNull();

        const tokenWithWhitespaceReq = new Request('http://localhost/v1/data', {
            headers: { Authorization: 'Bearer token with spaces' },
        });
        expect(getToken(tokenWithWhitespaceReq)).toBeNull();
    });

    test('parses optional auth token allowlist', () => {
        expect(parseAllowedAuthTokens('')).toBeNull();
        const tokens = parseAllowedAuthTokens(
            'token-alpha-1234567890, token-beta-1234567890 ,token-gamma-1234567890'
        );
        expect(tokens?.size).toBe(3);
        expect(tokens?.digests.every((digest) => digest.length === 32)).toBe(true);
        expect(isAuthorizedToken('token-beta-1234567890', tokens || null)).toBe(true);
        expect(isAuthorizedToken('token-delta-1234567890', tokens || null)).toBe(false);
        expect(isAuthorizedToken('any', null)).toBe(true);
    });

    test('rejects invalid app data payload', () => {
        const result = validateAppData({ tasks: 'invalid', projects: [] });
        expect(result.ok).toBe(false);
    });

    test('rejects invalid task status and timestamps in app data', () => {
        const invalidStatus = validateAppData({
            tasks: [{
                id: 't1',
                title: 'Task 1',
                status: 'todo',
                createdAt: '2024-01-01T00:00:00.000Z',
                updatedAt: '2024-01-01T00:00:00.000Z',
            }],
            projects: [],
        });
        expect(invalidStatus.ok).toBe(false);

        const invalidTimestamp = validateAppData({
            tasks: [{
                id: 't1',
                title: 'Task 1',
                status: 'inbox',
                createdAt: 'invalid',
                updatedAt: '2024-01-01T00:00:00.000Z',
            }],
            projects: [],
        });
        expect(invalidTimestamp.ok).toBe(false);
    });

    test('accepts null optional deletedAt timestamps while requiring area createdAt/updatedAt', () => {
     const iso = '2024-01-01T00:00:00.000Z';
     const result = validateAppData({
         tasks: [{
             id: 't1',
             title: 'Task',
             status: 'inbox',
             createdAt: iso,
             updatedAt: iso,
             deletedAt: null,
         }],
         projects: [{
             id: 'p1',
             title: 'Project',
             status: 'active',
             createdAt: iso,
             updatedAt: iso,
             deletedAt: null,
         }],
         sections: [{
             id: 's1',
             projectId: 'p1',
             title: 'Section',
             createdAt: iso,
             updatedAt: iso,
             deletedAt: null,
         }],
         areas: [{
             id: 'a1',
             name: 'Area',
             createdAt: iso,
             updatedAt: iso,
             deletedAt: null,
         }],
     });
     expect(result.ok).toBe(true);
    });

    test('rejects blank area ids, area names, and section ids in app data', () => {
        const iso = '2024-01-01T00:00:00.000Z';
        const project = { id: 'p1', title: 'Project', status: 'active', createdAt: iso, updatedAt: iso };
        const area = { id: 'a1', name: 'Area', createdAt: iso, updatedAt: iso };
        const section = { id: 's1', projectId: 'p1', title: 'Section', createdAt: iso, updatedAt: iso };
        expect(validateAppData({ tasks: [], projects: [], areas: [{ ...area, id: ' ' }] }).ok).toBe(false);
        expect(validateAppData({ tasks: [], projects: [], areas: [{ ...area, name: ' ' }] }).ok).toBe(false);
        expect(validateAppData({ tasks: [], projects: [project], sections: [{ ...section, id: ' ' }] }).ok).toBe(false);
        expect(validateAppData({ tasks: [], projects: [project], sections: [section], areas: [area] }).ok).toBe(true);
    });

    test('rejects live records with broken project, section, or area references', () => {
        const iso = '2024-01-01T00:00:00.000Z';

        const invalidTaskProject = validateAppData({
            tasks: [{
                id: 't1',
                title: 'Task',
                status: 'inbox',
                projectId: 'missing-project',
                createdAt: iso,
                updatedAt: iso,
            }],
            projects: [],
            sections: [],
            areas: [],
        });
        expect(invalidTaskProject.ok).toBe(false);

        const invalidTaskSection = validateAppData({
            tasks: [{
                id: 't1',
                title: 'Task',
                status: 'inbox',
                projectId: 'p1',
                sectionId: 's1',
                createdAt: iso,
                updatedAt: iso,
            }],
            projects: [{
                id: 'p1',
                title: 'Project',
                status: 'active',
                color: '#000000',
                order: 0,
                tagIds: [],
                createdAt: iso,
                updatedAt: iso,
            }],
            sections: [],
            areas: [],
        });
        expect(invalidTaskSection.ok).toBe(false);

        const invalidProjectArea = validateAppData({
            tasks: [],
            projects: [{
                id: 'p1',
                title: 'Project',
                status: 'active',
                color: '#000000',
                order: 0,
                tagIds: [],
                areaId: 'missing-area',
                createdAt: iso,
                updatedAt: iso,
            }],
            sections: [],
            areas: [],
        });
        expect(invalidProjectArea.ok).toBe(false);
    });

    test('accepts only project-archive-owned deleted section references', () => {
        const iso = '2026-01-01T00:00:00.000Z';
        const archivedAt = '2026-09-08T10:00:00.000Z';
        const project = {
            id: 'p1',
            title: 'Archived project',
            status: 'archived',
            color: '#000000',
            order: 0,
            tagIds: [],
            createdAt: iso,
            updatedAt: archivedAt,
        };
        const archiveOwnedSection = {
            id: 's1',
            projectId: project.id,
            title: 'Archived section',
            createdAt: iso,
            updatedAt: archivedAt,
            deletedAt: archivedAt,
            projectArchivedAt: archivedAt,
        };
        const archiveOwnedTask = {
            id: 't1',
            title: 'Archived child',
            status: 'done',
            projectId: project.id,
            sectionId: archiveOwnedSection.id,
            statusBeforeProjectArchive: 'next',
            projectArchivedAt: archivedAt,
            createdAt: iso,
            updatedAt: archivedAt,
        };

        expect(validateAppData({
            tasks: [archiveOwnedTask],
            projects: [project],
            sections: [archiveOwnedSection],
            areas: [],
        }).ok).toBe(true);

        const ordinaryDeletedSection = {
            ...archiveOwnedSection,
            projectArchivedAt: undefined,
        };
        expect(validateAppData({
            tasks: [archiveOwnedTask],
            projects: [project],
            sections: [ordinaryDeletedSection],
            areas: [],
        }).ok).toBe(false);

        expect(validateAppData({
            tasks: [{ ...archiveOwnedTask, status: 'next' }],
            projects: [project],
            sections: [archiveOwnedSection],
            areas: [],
        }).ok).toBe(false);
    });

    test('accepts only core task statuses', () => {
        expect(asStatus('reference')).toBe('reference');
        expect(asStatus('todo')).toBeNull();
        expect(asStatus('in-progress')).toBeNull();
    });

    const ENTITY_PROPS_ALLOWED_KEYS: Record<'task' | 'project' | 'section' | 'area', Record<'create' | 'patch', ReadonlySet<string>>> = {
        task: { create: CLOUD_TASK_CREATION_ALLOWED_PROP_KEYS, patch: CLOUD_TASK_PATCH_ALLOWED_PROP_KEYS },
        project: { create: CLOUD_PROJECT_CREATION_ALLOWED_PROP_KEYS, patch: CLOUD_PROJECT_PATCH_ALLOWED_PROP_KEYS },
        section: { create: CLOUD_SECTION_CREATION_ALLOWED_PROP_KEYS, patch: CLOUD_SECTION_PATCH_ALLOWED_PROP_KEYS },
        area: { create: CLOUD_AREA_CREATION_ALLOWED_PROP_KEYS, patch: CLOUD_AREA_PATCH_ALLOWED_PROP_KEYS },
    };

    test('validateEntityProps enforces the right allowlist for every (kind, mode) pair', () => {
        for (const kind of ['task', 'project', 'section', 'area'] as const) {
            for (const mode of ['create', 'patch'] as const) {
                const label = `${kind} ${mode}`;
                const allowedKeys = ENTITY_PROPS_ALLOWED_KEYS[kind][mode];
                const [sampleValidKey] = allowedKeys;
                if (!sampleValidKey) throw new Error(`${label} allowlist should be non-empty`);

                const validResult = validateEntityProps(kind, mode, { [sampleValidKey]: undefined });
                if (!validResult.ok) throw new Error(`${label} should accept ${sampleValidKey}, got: ${validResult.error}`);

                const invalidResult = validateEntityProps(kind, mode, { __never_a_real_prop__: true });
                if (invalidResult.ok) throw new Error(`${label} should reject an unlisted key`);
                expect(invalidResult.error).toContain('__never_a_real_prop__');
                expect(invalidResult.error).toContain(kind);
            }
        }

        for (const kind of ['task', 'project', 'section', 'area'] as const) {
            for (const mode of ['create', 'patch'] as const) {
                const result = validateEntityProps(kind, mode, 'not-an-object');
                expect(result.ok).toBe(false);
            }
        }
    });

    test('validates cancellation timestamps on task and project writes', () => {
        for (const kind of ['task', 'project'] as const) {
            for (const mode of ['create', 'patch'] as const) {
                expect(validateEntityProps(kind, mode, { cancelledAt: '2026-09-07T16:00:00.000Z' }).ok).toBe(true);
                expect(validateEntityProps(kind, mode, { cancelledAt: null }).ok).toBe(true);
                for (const cancelledAt of ['2026-09-07', '2026-02-30T12:00:00Z', '2026-09-07T24:00:00Z', 'tomorrow', '', 123, true]) {
                    expect(validateEntityProps(kind, mode, { cancelledAt }).ok).toBe(false);
                }
            }
        }
    });

    test('validates task and project attachment arrays without rejecting tombstones or extra fields', () => {
        const iso = '2026-09-13T12:00:00.000Z';
        const linkAttachment = {
            id: 'link-1',
            kind: 'link',
            title: 'Issue link',
            uri: 'https://example.test/issue/1',
            createdAt: iso,
            updatedAt: iso,
            providerMetadata: { issueKey: 'JIRA-1' },
        };
        const fileTombstone = {
            id: 'file-1',
            kind: 'file',
            title: '',
            uri: '',
            createdAt: iso,
            updatedAt: iso,
            deletedAt: iso,
        };

        for (const kind of ['task', 'project'] as const) {
            for (const mode of ['create', 'patch'] as const) {
                expect(validateEntityProps(kind, mode, { attachments: [linkAttachment, fileTombstone] }).ok).toBe(true);
                expect(validateEntityProps(kind, mode, { attachments: [] }).ok).toBe(true);
                expect(validateEntityProps(kind, mode, { attachments: null }).ok).toBe(true);
                expect(validateEntityProps(kind, mode, { attachments: 'https://example.test/issue/1' }).ok).toBe(false);
                expect(validateEntityProps(kind, mode, { attachments: [null] }).ok).toBe(false);
                expect(validateEntityProps(kind, mode, {
                    attachments: [{ ...linkAttachment, kind: 'bookmark' }],
                }).ok).toBe(false);
                expect(validateEntityProps(kind, mode, {
                    attachments: [{ ...linkAttachment, updatedAt: undefined }],
                }).ok).toBe(false);
                expect(validateEntityProps(kind, mode, {
                    attachments: [{ ...linkAttachment, size: 'large' }],
                }).ok).toBe(false);
                expect(validateEntityProps(kind, mode, {
                    attachments: [{ ...linkAttachment, localStatus: 'remote-only' }],
                }).ok).toBe(false);
            }
        }

        const baseTask = makeTestTask({ id: 'task-with-link', title: 'Task with link' });
        const baseProject = {
            id: 'project-with-file',
            title: 'Project with file tombstone',
            status: 'active' as const,
            color: '#6B7280',
            order: 0,
            tagIds: [],
            createdAt: iso,
            updatedAt: iso,
        };
        expect(validateAppData({
            tasks: [{ ...baseTask, attachments: [linkAttachment] }],
            projects: [{ ...baseProject, attachments: [fileTombstone] }],
        }).ok).toBe(true);
        expect(validateAppData({
            tasks: [{ ...baseTask, attachments: 'https://example.test/issue/1' }],
            projects: [baseProject],
        }).ok).toBe(false);
        expect(validateAppData({
            tasks: [baseTask],
            projects: [{ ...baseProject, attachments: 'https://example.test/issue/1' }],
        }).ok).toBe(false);
    });

    test('rejects reserved task creation props', () => {
        expect(validateEntityProps('task', 'create', {
            status: 'next',
            energyLevel: 'medium',
            assignedTo: 'person-1',
            projectId: 'p1',
            showFutureRecurrence: true,
            suppressMindwtrReminders: true,
        }).ok).toBe(true);

        const invalid = validateEntityProps('task', 'create', {
            status: 'next',
            rev: 99,
            deletedAt: '2026-01-01T00:00:00.000Z',
        });
        expect(invalid.ok).toBe(false);
        if (invalid.ok) throw new Error('Expected invalid task props');
        expect(invalid.error).toContain('rev');
        expect(invalid.error).toContain('deletedAt');
    });

    test('rejects reserved task patch props', () => {
        expect(validateEntityProps('task', 'patch', {
            title: 'Renamed',
            status: 'next',
            energyLevel: 'low',
            assignedTo: 'person-2',
            order: 1,
            suppressMindwtrReminders: false,
        }).ok).toBe(true);

        const invalid = validateEntityProps('task', 'patch', {
            id: 'override',
            createdAt: '2026-01-01T00:00:00.000Z',
            arbitrary: 'value',
        });
        expect(invalid.ok).toBe(false);
        if (invalid.ok) throw new Error('Expected invalid task patch props');
        expect(invalid.error).toContain('id');
        expect(invalid.error).toContain('createdAt');
        expect(invalid.error).toContain('arbitrary');
    });

    test('validates schedule task prop values before REST writes', () => {
        expect(validateEntityProps('task', 'create', {
            status: 'next',
            repeatReminderMinutes: 15,
            relativeStartOffset: { amount: -3, unit: 'day' },
            recurrence: { rule: 'weekly', seriesId: 'series-1', byDay: ['MO'] },
        }).ok).toBe(true);
        expect(validateEntityProps('task', 'patch', {
            repeatReminderMinutes: 0,
            recurrence: 'FREQ=DAILY;INTERVAL=2',
        }).ok).toBe(true);

        const invalidRepeat = validateEntityProps('task', 'create', { repeatReminderMinutes: 7 });
        expect(invalidRepeat.ok).toBe(false);
        if (invalidRepeat.ok) throw new Error('Expected invalid repeatReminderMinutes');
        expect(invalidRepeat.error).toContain('repeatReminderMinutes');

        const invalidOffset = validateEntityProps('task', 'patch', { relativeStartOffset: { amount: 3, unit: 'day' } });
        expect(invalidOffset.ok).toBe(false);
        if (invalidOffset.ok) throw new Error('Expected invalid relativeStartOffset');
        expect(invalidOffset.error).toContain('relativeStartOffset');

        expect(validateEntityProps('task', 'patch', { recurrence: { rule: 'weekly', preserveChecklistOnRepeat: true } }).ok).toBe(true);
        expect(validateEntityProps('task', 'patch', { recurrence: { rule: 'weekly', preserveChecklistOnRepeat: false } }).ok).toBe(true);
        expect(validateEntityProps('task', 'patch', { recurrence: { rule: 'weekly', preserveChecklistOnRepeat: 'true' } }).ok).toBe(false);
        const invalidRecurrence = validateEntityProps('task', 'patch', { recurrence: { rule: 'daily', arbitrary: true } });
        expect(invalidRecurrence.ok).toBe(false);
        if (invalidRecurrence.ok) throw new Error('Expected invalid recurrence');
        expect(invalidRecurrence.error).toContain('recurrence');

        const invalidRecurrenceValue = validateEntityProps('task', 'patch', { recurrence: { rule: 'weekly', byDay: ['NOPE'] } });
        expect(invalidRecurrenceValue.ok).toBe(false);
        if (invalidRecurrenceValue.ok) throw new Error('Expected invalid recurrence value');
        expect(invalidRecurrenceValue.error).toContain('recurrence');
    });

    test('validates schedule task prop values in app data snapshots', () => {
        const baseTask = makeTestTask({ id: 't1', title: 'Task' });

        const valid = validateAppData({
            tasks: [{
                ...baseTask,
                repeatReminderMinutes: 15,
                relativeStartOffset: { amount: -3, unit: 'day' },
                recurrence: { rule: 'weekly', byDay: ['MO'] },
            }],
            projects: [],
        });
        expect(valid.ok).toBe(true);

        const invalidRepeat = validateAppData({
            tasks: [{ ...baseTask, repeatReminderMinutes: 7 }],
            projects: [],
        });
        expect(invalidRepeat.ok).toBe(false);
        if (invalidRepeat.ok) throw new Error('Expected invalid repeatReminderMinutes');
        expect(invalidRepeat.error).toContain('repeatReminderMinutes');

        const invalidOffset = validateAppData({
            tasks: [{ ...baseTask, relativeStartOffset: { amount: 3, unit: 'day' } }],
            projects: [],
        });
        expect(invalidOffset.ok).toBe(false);
        if (invalidOffset.ok) throw new Error('Expected invalid relativeStartOffset');
        expect(invalidOffset.error).toContain('relativeStartOffset');

        const invalidRecurrence = validateAppData({
            tasks: [{ ...baseTask, recurrence: { rule: 'weekly', byDay: ['NOPE'] } }],
            projects: [],
        });
        expect(invalidRecurrence.ok).toBe(false);
        if (invalidRecurrence.ok) throw new Error('Expected invalid recurrence');
        expect(invalidRecurrence.error).toContain('recurrence');
    });

    test('validates settings.attachments.pendingRemoteDeletes structure', () => {
        const iso = '2024-01-01T00:00:00.000Z';
        const base = {
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
        };
        const valid = validateAppData({
            ...base,
            settings: {
                attachments: {
                    pendingRemoteDeletes: [{
                        cloudKey: 'attachments/file-1.png',
                        title: 'file-1',
                        attempts: 2,
                        lastErrorAt: iso,
                    }],
                },
            },
        });
        expect(valid.ok).toBe(true);

        const invalidCloudKey = validateAppData({
            ...base,
            settings: {
                attachments: {
                    pendingRemoteDeletes: [{ cloudKey: '../escape' }],
                },
            },
        });
        expect(invalidCloudKey.ok).toBe(false);

        const invalidAttempts = validateAppData({
            ...base,
            settings: {
                attachments: {
                    pendingRemoteDeletes: [{ cloudKey: 'attachments/file-2.png', attempts: -1 }],
                },
            },
        });
        expect(invalidAttempts.ok).toBe(false);
    });

    test('enforces JSON body size limit without relying on content-length', async () => {
        const body = JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} });
        const req = new Request('http://localhost/v1/data', {
            method: 'PUT',
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(body));
                    controller.close();
                },
            }),
            duplex: 'half' as RequestDuplex,
        });
        const parsed = await readJsonBody(req, 10);
        expect(isBodyReadError(parsed)).toBe(true);
        if (!isBodyReadError(parsed)) throw new Error('Expected body read error');
        expect(parsed.__mindwtrError.message).toBe('Payload too large: the limit is 10 bytes');
        expect(parsed.__mindwtrError.status).toBe(413);
    });

    test('returns request timeout when body read is aborted', async () => {
        const controller = new AbortController();
        const req = new Request('http://localhost/v1/data', {
            method: 'PUT',
            body: new ReadableStream({
                start(streamController) {
                    streamController.enqueue(new TextEncoder().encode('{"tasks":['));
                },
                cancel() {
                    return undefined;
                },
            }),
            duplex: 'half' as RequestDuplex,
        });

        controller.abort(new Error('Request timed out'));
        const parsed = await readJsonBody(req, 1024, controller.signal);
        expect(isBodyReadError(parsed)).toBe(true);
        if (!isBodyReadError(parsed)) throw new Error('Expected body read error');
        expect(parsed.__mindwtrError.message).toBe('Request timed out');
        expect(parsed.__mindwtrError.status).toBe(408);
    });

    test('normalizes attachment paths with allowlist and segment checks', () => {
        expect(normalizeAttachmentRelativePath('folder/file.txt')).toBe('folder/file.txt');
        expect(normalizeAttachmentRelativePath('/folder/file.txt/')).toBe('folder/file.txt');
        expect(normalizeAttachmentRelativePath('%2e%2e/secret')).toBeNull();
        expect(normalizeAttachmentRelativePath('%252e%252e/secret')).toBeNull();
        expect(normalizeAttachmentRelativePath('%25252e%25252e/secret')).toBeNull();
        expect(normalizeAttachmentRelativePath('../secret')).toBeNull();
        expect(normalizeAttachmentRelativePath('folder\\\\file.txt')).toBeNull();
        expect(normalizeAttachmentRelativePath('folder/file?.txt')).toBeNull();
    });

    test('checks whether resolved path stays inside root directory', () => {
        expect(isPathWithinRoot('/data/ns/attachments/file.txt', '/data/ns/attachments')).toBe(true);
        expect(isPathWithinRoot('/data/ns/attachments', '/data/ns/attachments')).toBe(true);
        expect(isPathWithinRoot('/data/ns/attachments-evil/file.txt', '/data/ns/attachments')).toBe(false);
    });

    test('detects symlink segments in attachment paths', () => {
        const sandbox = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-symlink-check-'));
        const root = join(sandbox, 'root');
        const outside = join(sandbox, 'outside');
        mkdirSync(root, { recursive: true });
        mkdirSync(outside, { recursive: true });

        const normalDir = join(root, 'plain');
        mkdirSync(normalDir, { recursive: true });
        expect(pathContainsSymlink(root, normalDir)).toBe(false);

        const linkDir = join(root, 'linked');
        symlinkSync(outside, linkDir);
        expect(pathContainsSymlink(root, linkDir)).toBe(true);

        rmSync(sandbox, { recursive: true, force: true });
    });

    test('does not create attachment roots through a symlinked namespace', () => {
        const sandbox = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-attachment-root-'));
        const dataDirForTest = join(sandbox, 'data');
        const outside = join(sandbox, 'outside');
        const key = 'namespace-key';
        mkdirSync(dataDirForTest, { recursive: true });
        mkdirSync(outside, { recursive: true });
        symlinkSync(outside, join(dataDirForTest, key), 'dir');

        const resolvedPath = resolveAttachmentPath(dataDirForTest, key, 'folder/file.bin', { create: true });

        expect(resolvedPath).toBeNull();
        expect(existsSync(join(outside, 'attachments'))).toBe(false);

        rmSync(sandbox, { recursive: true, force: true });
    });

    test('resolves a read-only attachment path without creating the namespace directory', () => {
        const sandbox = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-attachment-readonly-resolve-'));
        const dataDirForTest = join(sandbox, 'data');
        mkdirSync(dataDirForTest, { recursive: true });
        const key = 'namespace-key-readonly';

        const resolvedForGet = resolveAttachmentPath(dataDirForTest, key, 'folder/file.bin', { create: false });
        expect(resolvedForGet).not.toBeNull();
        expect(existsSync(join(dataDirForTest, key))).toBe(false);

        const resolvedForDelete = resolveAttachmentPath(dataDirForTest, key, 'folder/file.bin', { create: false });
        expect(resolvedForDelete).not.toBeNull();
        expect(existsSync(join(dataDirForTest, key))).toBe(false);

        rmSync(sandbox, { recursive: true, force: true });
    });

    test('write lock runner executes each queued write once, even after a failure', async () => {
        const withWriteLock = createWriteLockRunner();
        let failingCalls = 0;
        let succeedingCalls = 0;

        const first = withWriteLock('key', async () => {
            failingCalls += 1;
            throw new Error('boom');
        });
        const second = withWriteLock('key', async () => {
            succeedingCalls += 1;
            return 'ok';
        });

        expect(withWriteLock.getPendingLockCount()).toBe(1);
        await expect(first).rejects.toThrow('boom');
        await expect(second).resolves.toBe('ok');
        expect(failingCalls).toBe(1);
        expect(succeedingCalls).toBe(1);
        expect(withWriteLock.getPendingLockCount()).toBe(0);
    });

    test('write lock runner rechecks storage authority before creating lock state', async () => {
        const dataRoot = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-lock-authority-'));
        let storageCurrent = true;
        let handlerCalled = false;
        const withWriteLock = createWriteLockRunner(dataRoot, () => {
            if (!storageCurrent) throw new Error('storage root changed');
        });
        storageCurrent = false;

        await expect(withWriteLock('namespace', async () => {
            handlerCalled = true;
        })).rejects.toThrow('storage root changed');
        expect(handlerCalled).toBe(false);
        expect(readdirSync(dataRoot)).toEqual([]);

        rmSync(dataRoot, { recursive: true, force: true });
    });

    test('write lock runner rejects a serialized result after storage authority changes', async () => {
        const dataRoot = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-lock-result-authority-'));
        let storageCurrent = true;
        const withWriteLock = createWriteLockRunner(dataRoot, () => {
            if (!storageCurrent) throw new Error('storage root changed');
        });

        await expect(withWriteLock('namespace', async () => {
            storageCurrent = false;
            return 'replacement-root-data';
        })).rejects.toThrow('storage root changed');

        rmSync(dataRoot, { recursive: true, force: true });
    });

    test('bounds cross-process lock files independently of attacker-controlled keys', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-lock-shards-'));
        try {
            const withWriteLock = createWriteLockRunner(dir);
            for (let index = 0; index < 96; index += 1) {
                await withWriteLock(`untrusted-token-key-${index}`, async () => undefined);
            }

            const lockDir = join(dir, '.locks');
            const lockFiles = existsSync(lockDir)
                ? readdirSync(lockDir).filter((name) => name.endsWith('.sqlite'))
                : [];
            expect(lockFiles.length).toBeGreaterThan(0);
            expect(lockFiles.length).toBeLessThanOrEqual(64);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('cancels a queued in-process lock wait when its request is aborted', async () => {
        const withWriteLock = createWriteLockRunner();
        let releaseHolder!: () => void;
        const holderGate = new Promise<void>((resolve) => {
            releaseHolder = resolve;
        });
        const holder = withWriteLock('key', async () => holderGate);
        const abortController = new AbortController();
        const abortableWithWriteLock = withWriteLock as unknown as <T>(
            key: string,
            handler: () => Promise<T>,
            signal?: AbortSignal,
        ) => Promise<T>;
        const waiter = abortableWithWriteLock('key', async () => 'unexpected', abortController.signal);

        abortController.abort(createRequestAbortError('Request timed out', 408));
        const outcome = await Promise.race([
            waiter.then(
                () => ({ kind: 'resolved' as const }),
                (error: unknown) => ({ kind: 'rejected' as const, error }),
            ),
            delay(200).then(() => ({ kind: 'timed-out' as const })),
        ]);

        releaseHolder();
        await holder;
        await waiter.catch(() => undefined);
        for (let attempt = 0; attempt < 20 && withWriteLock.getPendingLockCount() > 0; attempt += 1) {
            await delay(1);
        }
        expect(outcome.kind).toBe('rejected');
        if (outcome.kind === 'rejected') {
            expect((outcome.error as { status?: number }).status).toBe(408);
        }
        expect(withWriteLock.getPendingLockCount()).toBe(0);
    });

    test('cancels a cross-process lock poll when its request is aborted', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-lock-abort-'));
        const holderLock = createWriteLockRunner(dir);
        const waiterLock = createWriteLockRunner(dir);
        let releaseHolder!: () => void;
        let markHolderReady!: () => void;
        const holderGate = new Promise<void>((resolve) => {
            releaseHolder = resolve;
        });
        const holderReady = new Promise<void>((resolve) => {
            markHolderReady = resolve;
        });
        const holder = holderLock('same-key', async () => {
            markHolderReady();
            return holderGate;
        });
        try {
            await holderReady;
            const abortController = new AbortController();
            const waiter = waiterLock('same-key', async () => 'unexpected', abortController.signal);
            await delay(25);
            abortController.abort(createRequestAbortError('Request timed out', 408));

            const outcome = await Promise.race([
                waiter.then(
                    () => ({ kind: 'resolved' as const }),
                    (error: unknown) => ({ kind: 'rejected' as const, error }),
                ),
                delay(200).then(() => ({ kind: 'timed-out' as const })),
            ]);
            expect(outcome.kind).toBe('rejected');
            if (outcome.kind === 'rejected') {
                expect((outcome.error as { status?: number }).status).toBe(408);
            }
        } finally {
            releaseHolder();
            await holder;
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('releases the cross-process write lock immediately when its owner crashes', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-lock-crash-'));
        const workerPath = join(testDirectory, 'test-fixtures', 'cloud-lock-worker.ts');
        const holderReadyPath = join(dir, 'holder-ready');
        const contenderReadyPath = join(dir, 'contender-ready');
        const holder = spawn(process.execPath, [workerPath, 'hold', dir, holderReadyPath], {
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const holderStderr = collectChildStderr(holder);
        let contender: ChildProcess | null = null;
        try {
            for (let attempt = 0; attempt < 1_000 && !existsSync(holderReadyPath); attempt += 1) {
                await delay(10);
            }
            if (!existsSync(holderReadyPath)) {
                throw new Error(`Lock holder did not become ready: ${holderStderr()}`);
            }
            expect(existsSync(holderReadyPath)).toBe(true);
            holder.kill('SIGKILL');
            const holderExit = await waitForChildExit(holder, 5_000);
            if (holderExit.timedOut) {
                throw new Error(`Lock holder did not exit after SIGKILL: ${holderStderr()}`);
            }
            expect(holderExit.timedOut).toBe(false);

            contender = spawn(process.execPath, [workerPath, 'acquire', dir, contenderReadyPath], {
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            const contenderStderr = collectChildStderr(contender);
            const exit = await waitForChildExit(contender, 5_000);
            if (exit.timedOut || exit.code !== 0 || !existsSync(contenderReadyPath)) {
                throw new Error(`Lock contender failed: ${JSON.stringify(exit)} ${contenderStderr()}`);
            }
            expect(exit).toEqual({ timedOut: false, code: 0 });
            expect(existsSync(contenderReadyPath)).toBe(true);
        } finally {
            holder.kill('SIGKILL');
            contender?.kill('SIGKILL');
            if (contender) await waitForChildExit(contender, 1_000);
            rmSync(dir, { recursive: true, force: true });
        }
    }, 20_000);

    test('serializes a real two-process read-modify-write stress run', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-lock-stress-'));
        const workerPath = join(testDirectory, 'test-fixtures', 'cloud-lock-worker.ts');
        const firstDonePath = join(dir, 'first-done');
        const secondDonePath = join(dir, 'second-done');
        const counterPath = join(dir, 'cross-process-counter.txt');
        const workers = [
            spawn(process.execPath, [workerPath, 'increment', dir, firstDonePath, '30'], {
                stdio: ['ignore', 'pipe', 'pipe'],
            }),
            spawn(process.execPath, [workerPath, 'increment', dir, secondDonePath, '30'], {
                stdio: ['ignore', 'pipe', 'pipe'],
            }),
        ];
        try {
            const exits = await Promise.all(workers.map((worker) => waitForChildExit(worker, 10_000)));
            expect(exits).toEqual([
                { timedOut: false, code: 0 },
                { timedOut: false, code: 0 },
            ]);
            expect(existsSync(firstDonePath)).toBe(true);
            expect(existsSync(secondDonePath)).toBe(true);
            expect(Number(readFileSync(counterPath, 'utf8'))).toBe(60);
        } finally {
            for (const worker of workers) worker.kill('SIGKILL');
            rmSync(dir, { recursive: true, force: true });
        }
    }, 20_000);

    test('writeData atomically replaces the JSON file and cleans up temp files', () => {
        const dir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-write-data-'));
        const filePath = join(dir, 'data.json');

        writeData(filePath, { ok: true, version: 1 });
        expect(JSON.parse(readFileSync(filePath, 'utf8'))).toEqual({ ok: true, version: 1 });

        writeData(filePath, { ok: true, version: 2 });
        expect(JSON.parse(readFileSync(filePath, 'utf8'))).toEqual({ ok: true, version: 2 });
        expect(readdirSync(dir)).toEqual(['data.json']);

        rmSync(dir, { recursive: true, force: true });
    });

    test('writeData never recreates a missing storage root', () => {
        const parent = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-missing-root-'));
        const missingRoot = join(parent, 'data');

        expect(() => writeData(join(missingRoot, 'namespace.json'), { ok: true }))
            .toThrow('Cloud data directory is unsafe');
        expect(existsSync(missingRoot)).toBe(false);

        rmSync(parent, { recursive: true, force: true });
    });

    test('caches parsed app data for unchanged data files without leaking caller mutations', () => {
        const dir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-load-cache-'));
        const filePath = join(dir, 'data.json');
        const iso = '2026-01-01T00:00:00.000Z';
        const data: AppData = {
            tasks: [makeTestTask({
                id: 'task-1',
                title: 'Cached',
                createdAt: iso,
                updatedAt: iso,
            })],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };

        try {
            __serverDataCacheTestUtils.clearDataCaches();
            writeFileSync(filePath, JSON.stringify(data));

            const first = loadAppData(filePath);
            first.tasks.push(makeTestTask({
                id: 'caller-mutation',
                title: 'Caller mutation',
                createdAt: iso,
                updatedAt: iso,
            }));

            const second = loadAppData(filePath);

            expect(__serverDataCacheTestUtils.getParsedDataCacheSize()).toBe(1);
            expect(second.tasks.map((task) => task.id)).toEqual(['task-1']);
        } finally {
            __serverDataCacheTestUtils.clearDataCaches();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('uses server time for merge repair timestamps without spreading large payloads', () => {
        const startedAt = Date.now();
        const iso = '2026-01-01T00:00:00.000Z';
        const data: AppData = {
            tasks: Array.from({ length: 60_000 }, (_, index) => makeTestTask({
                id: `task-${index}`,
                title: `Task ${index}`,
                createdAt: iso,
                updatedAt: index === 59_999 ? '2026-01-02T00:00:00.000Z' : iso,
            })),
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };

        const resolved = Date.parse(resolveServerMergeTimestamp(data));
        expect(Number.isFinite(resolved)).toBe(true);
        expect(resolved).toBeGreaterThanOrEqual(startedAt);
        expect(resolved).toBeLessThanOrEqual(Date.now());
    });

    test('does not trust future payload timestamps for server merge repairs', () => {
        const startedAt = Date.now();
        const iso = '2026-01-01T00:00:00.000Z';
        const farFuture = new Date(startedAt + 365 * 24 * 60 * 60 * 1000).toISOString();
        const data: AppData = {
            tasks: [makeTestTask({
                id: 'task-future',
                title: 'Future task',
                createdAt: iso,
                updatedAt: farFuture,
            })],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };

        const resolved = Date.parse(resolveServerMergeTimestamp(data));
        expect(Number.isFinite(resolved)).toBe(true);
        expect(resolved).toBeGreaterThanOrEqual(startedAt);
        expect(resolved).toBeLessThanOrEqual(Date.now());
    });
});

describe('cloud server namespace mode', () => {
    test('keeps arbitrary HEAD probes from allocating unbounded lock files or namespaces', async () => {
        const tempDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-head-lock-growth-'));
        const server = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir: tempDataDir,
            allowedAuthTokens: null,
            maxAnyTokenNamespaces: 1,
            maxPerWindow: 200,
        });
        try {
            const url = `http://127.0.0.1:${server.port}`;
            for (let index = 0; index < 80; index += 1) {
                const response = await fetch(`${url}/v1/data`, {
                    method: 'HEAD',
                    headers: { Authorization: `Bearer head-probe-token-${index}-1234567890` },
                });
                expect(response.status).toBe(404);
            }

            expect(readdirSync(tempDataDir).filter((name) => /^[a-f0-9]{64}\.json$/.test(name))).toHaveLength(0);
            const lockFiles = readdirSync(join(tempDataDir, '.locks'))
                .filter((name) => name.endsWith('.sqlite'));
            expect(lockFiles.length).toBeLessThanOrEqual(64);
        } finally {
            server.stop();
            rmSync(tempDataDir, { recursive: true, force: true });
        }
    });

    test('admits only one concurrent first writer when a single any-token namespace remains', async () => {
        const tempDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-namespace-race-'));
        const server = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir: tempDataDir,
            allowedAuthTokens: null,
            maxAnyTokenNamespaces: 1,
        });
        const url = `http://127.0.0.1:${server.port}`;
        let releaseBodies!: () => void;
        const bodyGate = new Promise<void>((resolve) => {
            releaseBodies = resolve;
        });
        const payload = JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} });
        const createGatedBody = () => new ReadableStream<Uint8Array>({
            start(controller) {
                const splitAt = Math.floor(payload.length / 2);
                controller.enqueue(new TextEncoder().encode(payload.slice(0, splitAt)));
                void bodyGate.then(() => {

                    try {
                        controller.enqueue(new TextEncoder().encode(payload.slice(splitAt)));
                        controller.close();
                    } catch {

                    }
                });
            },
        });

        try {
            const write = (token: string) => fetch(`${url}/v1/data`, {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'content-type': 'application/json',
                },
                body: createGatedBody(),
                duplex: 'half',
            });
            const first = write('namespace-race-token-one-1234567890');
            for (let attempt = 0; attempt < 100; attempt += 1) {
                const namespaceCount = readdirSync(tempDataDir)
                    .filter((name) => /^[a-f0-9]{64}\.json$/.test(name)).length;
                if (namespaceCount === 1) break;
                await delay(10);
            }
            expect(readdirSync(tempDataDir).filter((name) => /^[a-f0-9]{64}\.json$/.test(name))).toHaveLength(1);

            const secondStatus = await Promise.race([
                write('namespace-race-token-two-1234567890').then((response) => response.status),
                delay(500).then(() => 'timed-out' as const),
            ]);
            expect(secondStatus).toBe(403);
            releaseBodies();

            expect((await first).status).toBe(200);
            expect(readdirSync(tempDataDir).filter((name) => /^[a-f0-9]{64}\.json$/.test(name))).toHaveLength(1);
        } finally {
            releaseBodies();
            server.stop();
            rmSync(tempDataDir, { recursive: true, force: true });
        }
    });

    test('enforces namespace admission across two cloud server processes', async () => {
        const tempDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-namespace-process-race-'));
        const workerPath = join(testDirectory, 'test-fixtures', 'cloud-server-worker.ts');
        const readyPaths = [join(tempDataDir, 'server-one-ready'), join(tempDataDir, 'server-two-ready')];
        const workers = readyPaths.map((readyPath) => spawn(
            process.execPath,
            [workerPath, tempDataDir, readyPath],
            { stdio: ['ignore', 'pipe', 'pipe'] },
        ));
        const workerStderr = workers.map(collectChildStderr);
        let releaseBodies!: () => void;
        const bodyGate = new Promise<void>((resolve) => {
            releaseBodies = resolve;
        });
        const payload = JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} });
        const createGatedBody = () => new ReadableStream<Uint8Array>({
            start(controller) {
                const splitAt = Math.floor(payload.length / 2);
                controller.enqueue(new TextEncoder().encode(payload.slice(0, splitAt)));
                void bodyGate.then(() => {

                    try {
                        controller.enqueue(new TextEncoder().encode(payload.slice(splitAt)));
                        controller.close();
                    } catch {

                    }
                });
            },
        });

        try {
            for (let attempt = 0; attempt < 1_000 && readyPaths.some((path) => !existsSync(path)); attempt += 1) {
                await delay(10);
            }
            if (!readyPaths.every((path) => existsSync(path))) {
                const stderr = workerStderr.map((readStderr) => readStderr()).filter(Boolean).join('\n');
                throw new Error(`Cloud server workers did not become ready: ${stderr}`);
            }
            expect(readyPaths.every((path) => existsSync(path))).toBe(true);
            const ports = readyPaths.map((path) => Number(readFileSync(path, 'utf8')));
            const requests = ports.map((port, index) => fetch(`http://127.0.0.1:${port}/v1/data`, {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer namespace-process-token-${index}-1234567890`,
                    'content-type': 'application/json',
                },
                body: createGatedBody(),
                duplex: 'half',
            }));
            await delay(50);
            releaseBodies();

            const responses = await Promise.all(requests);
            expect(responses.map((response) => response.status).sort()).toEqual([200, 403]);
            expect(readdirSync(tempDataDir).filter((name) => /^[a-f0-9]{64}\.json$/.test(name))).toHaveLength(1);
        } finally {
            releaseBodies();
            for (const worker of workers) worker.kill('SIGKILL');
            await Promise.all(workers.map((worker) => waitForChildExit(worker, 5_000)));
            rmSync(tempDataDir, { recursive: true, force: true });
        }

    }, 20_000);

    test('caps new namespace creation when any-token mode is enabled', async () => {
        const tempDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-namespace-test-'));
        const firstToken = 'namespace-token-one-1234567890';
        const secondToken = 'namespace-token-two-1234567890';
        const server = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir: tempDataDir,
            allowedAuthTokens: null,
            maxAnyTokenNamespaces: 1,
        });
        const url = `http://127.0.0.1:${server.port}`;
        try {
            const firstResponse = await fetch(`${url}/v1/data`, {
                headers: { Authorization: `Bearer ${firstToken}` },
            });
            expect(firstResponse.status).toBe(200);

            const secondResponse = await fetch(`${url}/v1/data`, {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${secondToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} }),
            });
            expect(secondResponse.status).toBe(403);
            expect((await secondResponse.json()).error).toBe('Token namespace limit reached');

            const existingNamespaceResponse = await fetch(`${url}/v1/data`, {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${firstToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} }),
            });
            expect(existingNamespaceResponse.status).toBe(200);
        } finally {
            server.stop();
            rmSync(tempDataDir, { recursive: true, force: true });
        }
    });

    const NAMESPACED_WRITE_ROUTES: Array<{ name: string; method: string; path: string; body?: unknown }> = [
        { name: 'POST /v1/tasks', method: 'POST', path: '/v1/tasks', body: { title: 'Namespace probe' } },
        { name: 'PATCH /v1/tasks/:id', method: 'PATCH', path: '/v1/tasks/00000000-0000-4000-8000-000000000000', body: { title: 'x' } },
        { name: 'DELETE /v1/tasks/:id', method: 'DELETE', path: '/v1/tasks/00000000-0000-4000-8000-000000000000' },
        { name: 'POST /v1/tasks/:id/complete', method: 'POST', path: '/v1/tasks/00000000-0000-4000-8000-000000000000/complete' },
        { name: 'POST /v1/tasks/:id/archive', method: 'POST', path: '/v1/tasks/00000000-0000-4000-8000-000000000000/archive' },
        { name: 'POST /v1/projects', method: 'POST', path: '/v1/projects', body: { title: 'Namespace probe' } },
        { name: 'PATCH /v1/projects/:id', method: 'PATCH', path: '/v1/projects/probe-id', body: { title: 'x' } },
        { name: 'DELETE /v1/projects/:id', method: 'DELETE', path: '/v1/projects/probe-id' },
        { name: 'POST /v1/sections', method: 'POST', path: '/v1/sections', body: { title: 'Namespace probe', projectId: 'p1' } },
        { name: 'PATCH /v1/sections/:id', method: 'PATCH', path: '/v1/sections/probe-id', body: { title: 'x' } },
        { name: 'DELETE /v1/sections/:id', method: 'DELETE', path: '/v1/sections/probe-id' },
        { name: 'POST /v1/areas', method: 'POST', path: '/v1/areas', body: { name: 'Namespace probe' } },
        { name: 'PATCH /v1/areas/:id', method: 'PATCH', path: '/v1/areas/probe-id', body: { name: 'x' } },
        { name: 'DELETE /v1/areas/:id', method: 'DELETE', path: '/v1/areas/probe-id' },
        {
            name: 'PUT /v1/data',
            method: 'PUT',
            path: '/v1/data',
            body: { tasks: [], projects: [], sections: [], areas: [], settings: {} },
        },
        { name: 'POST /v1/capture', method: 'POST', path: '/v1/capture', body: { transcription: 'Namespace probe' } },
        { name: 'POST /v1/calendar/feed', method: 'POST', path: '/v1/calendar/feed' },
        { name: 'DELETE /v1/calendar/feed', method: 'DELETE', path: '/v1/calendar/feed' },
        { name: 'POST /v1/attachments/orphans', method: 'POST', path: '/v1/attachments/orphans' },
        { name: 'DELETE /v1/attachments/orphans', method: 'DELETE', path: '/v1/attachments/orphans' },
        { name: 'PUT /v1/attachments/:path', method: 'PUT', path: '/v1/attachments/probe.bin', body: 'raw-bytes' },
    ];

    test('enforces the namespace cap and the rate limiter on every namespaced write route', async () => {
        const tempDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-namespace-routes-test-'));
        const server = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir: tempDataDir,
            allowedAuthTokens: null,

            maxAnyTokenNamespaces: 0,
        });
        const url = `http://127.0.0.1:${server.port}`;
        try {
            for (const [index, route] of NAMESPACED_WRITE_ROUTES.entries()) {
                const token = `namespace-route-probe-token-${index}-1234567890`;
                const isJsonBody = typeof route.body === 'object';
                const response = await fetch(`${url}${route.path}`, {
                    method: route.method,
                    headers: {
                        Authorization: `Bearer ${token}`,
                        ...(route.body !== undefined ? { 'content-type': isJsonBody ? 'application/json' : 'application/octet-stream' } : {}),
                    },
                    body: route.body === undefined ? undefined : isJsonBody ? JSON.stringify(route.body) : String(route.body),
                });
                const payload = await response.json().catch(() => null);
                if (response.status !== 403 || payload?.error !== 'Token namespace creation is disabled') {
                    throw new Error(`${route.name}: expected 403 "Token namespace creation is disabled", got ${response.status} ${JSON.stringify(payload)}`);
                }
            }
        } finally {
            server.stop();
            rmSync(tempDataDir, { recursive: true, force: true });
        }
    });

    test('attachment reads and cleanup never consume the any-token namespace cap', async () => {
        const tempDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-attachment-cap-bypass-'));
        const server = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir: tempDataDir,
            allowedAuthTokens: null,
            maxAnyTokenNamespaces: 1,
        });
        const url = `http://127.0.0.1:${server.port}`;
        try {
            const strangerToken = 'attachment-cap-bypass-stranger-token-0001';
            const strangerHeaders = { Authorization: `Bearer ${strangerToken}` };
            await fetch(`${url}/v1/attachments/probe.bin`, { headers: strangerHeaders });
            await fetch(`${url}/v1/attachments/probe.bin`, { method: 'DELETE', headers: strangerHeaders });
            await fetch(`${url}/v1/attachments/orphans`, { method: 'POST', headers: strangerHeaders });
            await fetch(`${url}/v1/attachments/orphans`, { method: 'DELETE', headers: strangerHeaders });

            const writerToken = 'attachment-cap-bypass-writer-token-0001';
            const putResponse = await fetch(`${url}/v1/data`, {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${writerToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} }),
            });
            expect(putResponse.status).toBe(200);
        } finally {
            server.stop();
            rmSync(tempDataDir, { recursive: true, force: true });
        }
    });
});

describe('cloud server api', () => {
    let dataDir = '';
    let baseUrl = '';
    let stopServer: (() => void) | null = null;
    let completionRecords: CloudRequestCompletion[] = [];

    const integrationToken = 'integration-token-1234567890';
    const authHeaders = {
        Authorization: `Bearer ${integrationToken}`,
    };
    const expectCompletion = (
        completion: CloudRequestCompletion,
        expected: Omit<CloudRequestCompletion, 'elapsedMs'>,
    ): void => {
        const { elapsedMs, ...actual } = completion;
        expect(actual).toEqual(expected);
        expect(Number.isFinite(elapsedMs) && elapsedMs >= 0).toBe(true);
    };
    const getRequestId = (response: Response): string => {
        const requestId = response.headers.get('X-Request-Id');
        expect(requestId).toBeTruthy();
        return requestId!;
    };
    const seedFocusData = async (tasks: Task[], focusTaskLimit: number): Promise<Response> => fetch(`${baseUrl}/v1/data`, {
        method: 'PUT',
        headers: { ...authHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
            tasks,
            projects: [],
            sections: [],
            areas: [],
            settings: { gtd: { focusTaskLimit } },
        } satisfies AppData),
    });

    beforeEach(async () => {
        dataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-test-'));
        completionRecords = [];
        const server = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir,
            windowMs: 10_000,
            maxPerWindow: 1_000,
            maxAttachmentPerWindow: 1_000,
            allowedAuthTokens: new Set([integrationToken]),
            logAllRequests: true,
            requestCompletionSink: (record) => completionRecords.push(record),
        });
        baseUrl = `http://127.0.0.1:${server.port}`;
        stopServer = server.stop;
    });

    afterEach(() => {
        stopServer?.();
        stopServer = null;
        if (dataDir) {
            rmSync(dataDir, { recursive: true, force: true });
        }
        dataDir = '';
        baseUrl = '';
    });

    test('accepts a sync document larger than the small JSON limit and refuses the same size elsewhere', async () => {
        const iso = '2026-10-07T00:00:00.000Z';
        const tasks = Array.from({ length: 3_000 }, (_, index) => makeTestTask({
            id: `large-library-${index}`,
            title: `Large library task ${index} ${'x'.repeat(900)}`,
            createdAt: iso,
            updatedAt: iso,
        }));
        const body = JSON.stringify({ tasks, projects: [], sections: [], areas: [], people: [], settings: {} });
        expect(body.length).toBeGreaterThan(3_000_000);

        const dataResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            keepalive: false,
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body,
        });
        expect(dataResponse.status).toBe(200);

        const taskResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            keepalive: false,
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ title: 'Too big', description: 'x'.repeat(3_000_000) }),
        });
        expect(taskResponse.status).toBe(413);
        expect(await taskResponse.json()).toEqual({ error: 'Payload too large: the limit is 2000000 bytes' });

        const captureResponse = await fetch(`${baseUrl}/v1/capture`, {
            method: 'POST',
            keepalive: false,
            headers: { ...authHeaders, 'content-type': 'application/json' },

            body: JSON.stringify({ transcription: 'Short note', pad: 'x'.repeat(3_000_000) }),
        });
        expect(captureResponse.status).toBe(413);
        expect(await captureResponse.json()).toEqual({ error: 'Payload too large: the limit is 2000000 bytes' });
    });

    test('a refusal that leaves the body unread tells the client to close the connection', async () => {

        const { hostname, port } = new URL(baseUrl);
        const body = JSON.stringify({ title: 'Too big', description: 'x'.repeat(3_000_000) });
        const head = await new Promise<string>((resolve, reject) => {
            const socket = connect(Number(port), hostname);
            let received = '';
            const timer = setTimeout(() => { socket.destroy(); reject(new Error('no response')); }, 3_000);
            socket.on('data', (chunk) => {
                received += chunk.toString('latin1');
                const end = received.indexOf('\r\n\r\n');
                if (end >= 0) { clearTimeout(timer); socket.destroy(); resolve(received.slice(0, end)); }
            });
            socket.on('error', reject);
            socket.write(`POST /v1/tasks HTTP/1.1\r\nHost: ${hostname}\r\nAuthorization: ${authHeaders.Authorization}\r\n`
                + `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n`);
            socket.write(body);
        });
        expect(head.split('\r\n')[0]).toBe('HTTP/1.1 413 Payload Too Large');
        expect(head.toLowerCase().split('\r\n')).toContain('connection: close');
    });

    test('uses the configured sync document limit for the data write only', async () => {
        stopServer?.();
        const isolatedServer = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir,
            maxBodyBytes: 100,
            maxDataBodyBytes: 1_000,
            allowedAuthTokens: new Set([integrationToken]),
        });
        baseUrl = `http://127.0.0.1:${isolatedServer.port}`;
        stopServer = isolatedServer.stop;

        const put = (pad: string) => fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {}, pad }),
        });
        expect((await put('x'.repeat(500))).status).toBe(200);
        const refused = await put('x'.repeat(2_000));
        expect(refused.status).toBe(413);
        expect(await refused.json()).toEqual({
            error: 'Payload too large: the limit is 1000 bytes',
            limitBytes: 1_000,
        });
    });

    const postOversizedTaskHeaders = async (serverPort: number, contentLength: number): Promise<string> => {
        const socket = connect({ host: '127.0.0.1', port: serverPort });
        let rawResponse = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            rawResponse += chunk;
        });
        try {
            await new Promise<void>((resolve, reject) => {
                socket.once('connect', resolve);
                socket.once('error', reject);
            });
            socket.write([
                'POST /v1/tasks HTTP/1.1',
                `Host: 127.0.0.1:${serverPort}`,
                `Authorization: Bearer ${integrationToken}`,
                'Content-Type: application/json',
                `Content-Length: ${contentLength}`,
                'Connection: close',
                '',
                '{',
            ].join('\r\n'));
            for (let attempt = 0; attempt < 400 && !rawResponse.includes('}'); attempt += 1) {
                await delay(5);
            }
        } finally {
            socket.destroy();
        }
        return rawResponse;
    };

    const restartWithLimits = async (limits: { maxBodyBytes?: number; maxDataBodyBytes?: number; maxAttachmentBytes?: number }) => {
        stopServer?.();
        const isolatedServer = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir,
            allowedAuthTokens: new Set([integrationToken]),
            ...limits,
        });
        baseUrl = `http://127.0.0.1:${isolatedServer.port}`;
        stopServer = isolatedServer.stop;
        return isolatedServer.port;
    };

    test('lets the app answer a body above the Bun default transport limit with JSON', async () => {

        const port = await restartWithLimits({ maxDataBodyBytes: 140_000_000 });
        const rawResponse = await postOversizedTaskHeaders(port, 139_000_000);
        expect(rawResponse.startsWith('HTTP/1.1 413')).toBe(true);
        expect(rawResponse).toContain('"error": "Payload too large: the limit is 2000000 bytes"');
    });

    test('keeps the app JSON 413 up to Bun default when every configured limit is small', async () => {
        const port = await restartWithLimits({ maxBodyBytes: 100, maxDataBodyBytes: 1_000, maxAttachmentBytes: 1_000 });
        const rawResponse = await postOversizedTaskHeaders(port, 100_000_000);
        expect(rawResponse.startsWith('HTTP/1.1 413')).toBe(true);
        expect(rawResponse).toContain('"error": "Payload too large: the limit is 100 bytes"');
    });

    test('refuses a sync document over the data limit with the limit in the JSON answer', async () => {
        const body = JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: { pad: 'x'.repeat(50_000_000) } });
        const response = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body,
        });
        expect(response.status).toBe(413);
        expect(await response.json()).toEqual({
            error: 'Payload too large: the limit is 50000000 bytes',
            limitBytes: 50_000_000,
        });
    });

    test('whole-document sync and stored data accept id-less and plain text checklist items', async () => {
        const document = (checklist: unknown) => ({
            tasks: [{ ...makeTestTask({ id: 'checklist-task', title: 'Groceries' }), checklist }],
            projects: [], sections: [], areas: [], settings: {},
        });
        for (const checklist of [[{ title: 'Milk', isCompleted: false }], ['Milk']]) {
            expect(validateAppData(document(checklist)).ok).toBe(true);
        }

        writeFileSync(join(dataDir, `${tokenToKey(integrationToken)}.json`), JSON.stringify(document(['Milk'])));
        const read = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(read.status).toBe(200);
        expect((await read.json() as AppData).tasks[0]?.checklist).toEqual(['Milk'] as unknown as Task['checklist']);

        for (const checklist of [[{ title: 'Milk', isCompleted: false }], ['Milk']]) {
            const put = await fetch(`${baseUrl}/v1/data`, {
                method: 'PUT', headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify(document(checklist)),
            });
            expect(put.status).toBe(200);
        }
    });

    test('keeps liveness independent while readiness fails closed when storage becomes unavailable', async () => {
        const live = await fetch(`${baseUrl}/health`);
        expect(live.status).toBe(200);
        expect(await live.json()).toEqual({ ok: true });

        const ready = await fetch(`${baseUrl}/ready`);
        expect(ready.status).toBe(200);
        expect(await ready.json()).toEqual({ ok: true });
        expectCompletion(completionRecords.at(-1)!, {
            requestId: getRequestId(ready),
            method: 'GET',
            route: '/ready',
            status: 200,
        });

        rmSync(dataDir, { recursive: true, force: true });

        const missingStorage = await fetch(`${baseUrl}/ready`);
        expect(missingStorage.status).toBe(503);
        expect(await missingStorage.json()).toEqual({ ok: false });
        expect(existsSync(dataDir)).toBe(false);
        expectCompletion(completionRecords.at(-1)!, {
            requestId: getRequestId(missingStorage),
            method: 'GET',
            route: '/ready',
            status: 503,
        });

        const missingRead = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(missingRead.status).toBe(503);
        const missingWrite = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], people: [], settings: {} }),
        });
        expect(missingWrite.status).toBe(503);
        const missingAttachmentWrite = await fetch(`${baseUrl}/v1/attachments/tasks/test.txt`, {
            method: 'PUT',
            headers: authHeaders,
            body: 'must not be written',
        });
        expect(missingAttachmentWrite.status).toBe(503);
        expect(existsSync(dataDir)).toBe(false);

        mkdirSync(dataDir, { recursive: true });
        const replacementSentinel = join(dataDir, 'replacement-sentinel');
        writeFileSync(replacementSentinel, 'keep');
        const replacedStorage = await fetch(`${baseUrl}/ready`);
        expect(replacedStorage.status).toBe(503);
        expect(await replacedStorage.json()).toEqual({ ok: false });
        const replacedRead = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(replacedRead.status).toBe(503);
        const replacedWrite = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], people: [], settings: {} }),
        });
        expect(replacedWrite.status).toBe(503);
        const replacedAttachmentWrite = await fetch(`${baseUrl}/v1/attachments/tasks/test.txt`, {
            method: 'PUT',
            headers: authHeaders,
            body: 'must not be written',
        });
        expect(replacedAttachmentWrite.status).toBe(503);
        expect(readdirSync(dataDir)).toEqual(['replacement-sentinel']);

        rmSync(dataDir, { recursive: true, force: true });
        writeFileSync(dataDir, 'storage unavailable');

        const liveWithoutStorage = await fetch(`${baseUrl}/health`);
        expect(liveWithoutStorage.status).toBe(200);
        expect(await liveWithoutStorage.json()).toEqual({ ok: true });

        const unavailable = await fetch(`${baseUrl}/ready`);
        expect(unavailable.status).toBe(503);
        const unavailableBody = await unavailable.text();
        expect(JSON.parse(unavailableBody)).toEqual({ ok: false });
        expect(unavailableBody).not.toContain(dataDir);
        expectCompletion(completionRecords.at(-1)!, {
            requestId: getRequestId(unavailable),
            method: 'GET',
            route: '/ready',
            status: 503,
        });
    });

    test('fails a large data merge when the configured storage root is replaced mid-write', async () => {
        stopServer?.();
        const isolatedServer = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir,
            maxBodyBytes: 20_000_000,
            requestTimeoutMs: 30_000,
            allowedAuthTokens: new Set([integrationToken]),
        });
        baseUrl = `http://127.0.0.1:${isolatedServer.port}`;
        stopServer = isolatedServer.stop;

        const emptyData = { tasks: [], projects: [], sections: [], areas: [], people: [], settings: {} };
        const seedResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify(emptyData),
        });
        expect(seedResponse.status).toBe(200);

        const key = tokenToKey(integrationToken);
        const controlDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-root-replacer-'));
        const readyPath = join(controlDir, 'ready');
        const resultPath = join(controlDir, 'result');
        const displacedDataDir = `${dataDir}-data-write-displaced`;
        const workerPath = join(testDirectory, 'test-fixtures', 'cloud-storage-root-replacer.ts');
        const replacer = spawn(process.execPath, [
            workerPath,
            dataDir,
            displacedDataDir,
            key,
            readyPath,
            resultPath,
        ], { stdio: ['ignore', 'pipe', 'pipe'] });
        const replacerStderr = collectChildStderr(replacer);

        try {
            for (let attempt = 0; attempt < 200 && !existsSync(readyPath); attempt += 1) {
                await delay(5);
            }
            expect(existsSync(readyPath)).toBe(true);

            const iso = '2026-01-01T00:00:00.000Z';
            const tasks = Array.from({ length: 50_000 }, (_, index) => makeTestTask({
                id: `large-root-race-${index}`,
                title: `Large root race ${index}`,
                createdAt: iso,
                updatedAt: iso,
            }));
            const request = fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({ ...emptyData, tasks }),
            });
            const [response, replacerExit] = await Promise.all([
                request,
                waitForChildExit(replacer, 15_000),
            ]);
            if (replacerExit.timedOut) replacer.kill('SIGKILL');

            expect({ ...replacerExit, stderr: replacerStderr() }).toEqual({
                timedOut: false,
                code: 0,
                stderr: '',
            });
            expect(readFileSync(resultPath, 'utf8')).toBe('stage-observed');
            expect(response.status).toBe(503);
            expect(readdirSync(dataDir)).toEqual(['replacement-sentinel']);
            expect(existsSync(join(dataDir, `${key}.json`))).toBe(false);
            expect(existsSync(join(dataDir, '.locks'))).toBe(false);

            const originalData = JSON.parse(readFileSync(join(displacedDataDir, `${key}.json`), 'utf8'));
            expect(originalData.tasks).toHaveLength(0);
        } finally {
            if (replacer.exitCode === null && replacer.signalCode === null) {
                replacer.kill('SIGKILL');
                await waitForChildExit(replacer, 2_000);
            }
            rmSync(controlDir, { recursive: true, force: true });
            rmSync(displacedDataDir, { recursive: true, force: true });
        }
    });

    test('returns post-write metadata for PUT /v1/data', async () => {
        const response = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [],
                projects: [],
                sections: [],
                areas: [],
                settings: {},
            } satisfies AppData),
        });

        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.ok).toBe(true);
        expect(body.etag).toMatch(/^W\/"mindwtr-/);
        expect(body.remoteFingerprint).toBe(`cloud:v1:etag=${body.etag}`);
        expect(body.serverMergedRemoteData).toBe(false);
        expect(body.contentLength).toBeTruthy();
        expect(response.headers.get('etag')).toBe(body.etag);
        expect(response.headers.get('access-control-expose-headers')).toContain('ETag');
    });

    test('drops an expired tombstone from PUT /v1/data so a client that purged it is not asked to sync again', async () => {
        const expiredAt = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
        const liveTask = makeTestTask({ id: 'live-task', title: 'Live task' });
        const expiredTombstone = makeTestTask({
            id: 'expired-tombstone',
            title: 'Deleted long ago',
            deletedAt: expiredAt,
            updatedAt: expiredAt,
        });
        const put = async (tasks: Task[]) => {
            const response = await fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({ tasks, projects: [], sections: [], areas: [], settings: {} } satisfies AppData),
            });
            expect(response.status).toBe(200);
            return response.json();
        };

        const captured: string[] = [];
        const stdoutSpy = spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
            captured.push(String(chunk));
            return true;
        });
        let tombstonePut: { serverMergedRemoteData?: boolean };
        let purgedClientPut: { serverMergedRemoteData?: boolean };
        try {
            tombstonePut = await put([liveTask, expiredTombstone]);
            purgedClientPut = await put([liveTask]);
        } finally {
            stdoutSpy.mockRestore();
        }

        expect(tombstonePut.serverMergedRemoteData).toBe(false);
        expect(purgedClientPut.serverMergedRemoteData).toBe(false);
        const proof = captured.join('').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
            .filter((entry) => entry.message === 'Cloud dropped expired tombstones from the stored data');
        expect(proof.map((entry) => entry.context)).toEqual([
            { releaseCheck: 'v1.4.0/cloud-expired-tombstone-purge', count: 1 },
        ]);
        const getResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        const stored = await getResponse.json() as AppData;
        expect(stored.tasks.map((task) => task.id)).toEqual(['live-task']);
    });

    test('auth failure throttling never bypasses token checks for PUT /v1/data', async () => {
        let firstStatus = 0;
        let lastStatus = 0;
        for (let attempt = 0; attempt < 31; attempt += 1) {
            const response = await fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ tasks: [], projects: [], sections: [], areas: [], settings: {} }),
            });
            if (attempt === 0) firstStatus = response.status;
            lastStatus = response.status;
        }

        expect(firstStatus).toBe(401);
        expect(lastStatus).toBe(429);
        expect(readdirSync(dataDir)).toEqual([]);
    });

    test('converges concurrent task creation and full data merge writes', async () => {
        const iso = '2026-01-01T00:00:00.000Z';
        const createRequest = fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Task from POST' }),
        });
        const putRequest = fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [makeTestTask({
                    id: 'task-from-put',
                    title: 'Task from PUT',
                    createdAt: iso,
                    updatedAt: iso,
                })],
                projects: [],
                sections: [],
                areas: [],
                settings: {},
            } satisfies AppData),
        });

        const [createResponse, putResponse] = await Promise.all([createRequest, putRequest]);
        expect(createResponse.status).toBe(201);
        expect(putResponse.status).toBe(200);
        const createdJson = await createResponse.json();
        const createdId = String(createdJson.task?.id || '');
        expect(createdId).toBeTruthy();

        const dataResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(dataResponse.status).toBe(200);
        const data = await dataResponse.json() as AppData;
        const tasksById = new Map(data.tasks.map((task) => [task.id, task]));
        expect(tasksById.get('task-from-put')?.title).toBe('Task from PUT');
        expect(tasksById.get(createdId)?.title).toBe('Task from POST');
    });

    test('rejects writes when stored namespace data is corrupt before atomic write', async () => {
        const key = tokenToKey(integrationToken);
        const filePath = join(dataDir, `${key}.json`);
        const corruptPayload = '{"tasks":[';
        writeFileSync(filePath, corruptPayload);

        const response = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [makeTestTask({ id: 'replacement-task', title: 'Replacement Task' })],
                projects: [],
                sections: [],
                areas: [],
                settings: {},
            } satisfies AppData),
        });

        expect(response.status).toBe(500);
        expect((await response.json()).error).toBe('Stored data failed validation');
        expect(readFileSync(filePath, 'utf8')).toBe(corruptPayload);
    });

    test('refuses REST entity writes and attachment GC when stored namespace data is corrupt', async () => {
        const key = tokenToKey(integrationToken);
        const filePath = join(dataDir, `${key}.json`);
        const corruptPayload = '{"tasks":[';
        writeFileSync(filePath, corruptPayload);

        const postResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ input: 'Task from POST' }),
        });
        expect(postResponse.status).toBe(500);
        expect((await postResponse.json()).error).toBe('Stored data failed validation');
        expect(readFileSync(filePath, 'utf8')).toBe(corruptPayload);

        const patchResponse = await fetch(`${baseUrl}/v1/tasks/${crypto.randomUUID()}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ title: 'Should not apply' }),
        });
        expect(patchResponse.status).toBe(500);
        expect((await patchResponse.json()).error).toBe('Stored data failed validation');

        const deleteResponse = await fetch(`${baseUrl}/v1/tasks/${crypto.randomUUID()}`, {
            method: 'DELETE',
            headers: authHeaders,
        });
        expect(deleteResponse.status).toBe(500);
        expect((await deleteResponse.json()).error).toBe('Stored data failed validation');

        const completeResponse = await fetch(`${baseUrl}/v1/tasks/${crypto.randomUUID()}/complete`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(completeResponse.status).toBe(500);
        expect((await completeResponse.json()).error).toBe('Stored data failed validation');

        const gcResponse = await fetch(`${baseUrl}/v1/attachments/orphans`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(gcResponse.status).toBe(500);
        expect((await gcResponse.json()).error).toBe('Stored data failed validation');

        expect(readFileSync(filePath, 'utf8')).toBe(corruptPayload);
    });

    test('refuses REST entity reads and search when stored namespace data is corrupt, but an absent namespace still reads empty', async () => {
        const key = tokenToKey(integrationToken);
        const filePath = join(dataDir, `${key}.json`);
        expect(existsSync(filePath)).toBe(false);

        const emptyTasks = await fetch(`${baseUrl}/v1/tasks`, { headers: authHeaders });
        expect(emptyTasks.status).toBe(200);
        expect((await emptyTasks.json()).tasks).toEqual([]);
        const emptySearch = await fetch(`${baseUrl}/v1/search?query=anything`, { headers: authHeaders });
        expect(emptySearch.status).toBe(200);
        expect((await emptySearch.json()).tasks).toEqual([]);

        const corruptPayload = '{"tasks":[';
        writeFileSync(filePath, corruptPayload);

        const tasksResponse = await fetch(`${baseUrl}/v1/tasks`, { headers: authHeaders });
        expect(tasksResponse.status).toBe(500);
        expect((await tasksResponse.json()).error).toBe('Stored data failed validation');

        const projectsResponse = await fetch(`${baseUrl}/v1/projects`, { headers: authHeaders });
        expect(projectsResponse.status).toBe(500);
        expect((await projectsResponse.json()).error).toBe('Stored data failed validation');

        const singleTaskResponse = await fetch(`${baseUrl}/v1/tasks/${crypto.randomUUID()}`, { headers: authHeaders });
        expect(singleTaskResponse.status).toBe(500);
        expect((await singleTaskResponse.json()).error).toBe('Stored data failed validation');

        const searchResponse = await fetch(`${baseUrl}/v1/search?query=anything`, { headers: authHeaders });
        expect(searchResponse.status).toBe(500);
        expect((await searchResponse.json()).error).toBe('Stored data failed validation');

        expect(readFileSync(filePath, 'utf8')).toBe(corruptPayload);
    });

    test('first write to a namespace with no stored data still succeeds', async () => {
        const key = tokenToKey(integrationToken);
        const filePath = join(dataDir, `${key}.json`);
        expect(existsSync(filePath)).toBe(false);

        const postResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ input: 'First task' }),
        });
        expect(postResponse.status).toBe(201);
        const created = await postResponse.json();
        expect(created.task?.title).toBe('First task');
    });

    test('preserves people across /v1/data server-side merges', async () => {
        const seedData: AppData = {
            tasks: [],
            projects: [],
            sections: [],
            areas: [],
            people: [{
                id: 'person-1',
                name: 'Alex',
                note: 'Design lead',
                referenceLink: 'https://example.com/alex',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
                rev: 1,
                revBy: 'device-a',
            }],
            settings: {},
        };
        const seedResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify(seedData),
        });
        expect(seedResponse.status).toBe(200);

        const staleResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [],
                projects: [],
                sections: [],
                areas: [],
                people: [],
                settings: {},
            } satisfies AppData),
        });
        expect(staleResponse.status).toBe(200);

        const getResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(getResponse.status).toBe(200);
        const data = await getResponse.json() as AppData;
        expect(data.people).toEqual(seedData.people);
    });

    test('returns fast-sync fingerprints for real self-hosted two-device writes', async () => {
        const dataUrl = `${baseUrl}/v1/data`;
        const firstDeviceData: AppData = {
            tasks: [makeTestTask({ id: 'device-a-task', title: 'Device A task' })],
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: {},
        };
        const secondDeviceData: AppData = {
            tasks: [makeTestTask({ id: 'device-b-task', title: 'Device B task' })],
            projects: [],
            sections: [],
            areas: [],
            people: [],
            settings: {},
        };

        const firstWrite = await cloudPutJson(dataUrl, firstDeviceData, {
            token: integrationToken,
            allowInsecureHttp: true,
        });
        expect(firstWrite.serverMergedRemoteData).toBe(false);
        expect(firstWrite.fingerprint).toMatch(/^cloud:v1:etag=/);
        expect(firstWrite.etag).toBeTruthy();

        const firstHead = await cloudHeadJson(dataUrl, {
            token: integrationToken,
            allowInsecureHttp: true,
        });
        expect(firstHead.fingerprint).toBe(firstWrite.fingerprint);

        const secondWrite = await cloudPutJson(dataUrl, secondDeviceData, {
            token: integrationToken,
            allowInsecureHttp: true,
        });
        expect(secondWrite.serverMergedRemoteData).toBe(true);
        expect(secondWrite.fingerprint).toMatch(/^cloud:v1:etag=/);

        const secondHead = await cloudHeadJson(dataUrl, {
            token: integrationToken,
            allowInsecureHttp: true,
        });
        expect(secondHead.fingerprint).toBe(secondWrite.fingerprint);

        const mergedResponse = await fetch(dataUrl, { headers: authHeaders });
        expect(mergedResponse.status).toBe(200);
        const mergedData = await mergedResponse.json() as AppData;
        expect(mergedData.tasks.map((task) => task.id).sort()).toEqual([
            'device-a-task',
            'device-b-task',
        ]);
    });

    test('returns data metadata for HEAD /v1/data without a body', async () => {
        const seedResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [],
                projects: [{
                    id: 'project-multibyte',
                    title: '多字节项目',
                    status: 'active',
                    color: '#2563EB',
                    order: 0,
                    tagIds: [],
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-01T00:00:00.000Z',
                }],
                sections: [],
                areas: [],
                settings: {},
            }),
        });
        expect(seedResponse.status).toBe(200);

        const response = await fetch(`${baseUrl}/v1/data`, {
            method: 'HEAD',
            headers: authHeaders,
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('etag')).toMatch(/^W\/"mindwtr-/);
        expect(response.headers.get('last-modified')).toBeTruthy();
        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'GET',
            headers: authHeaders,
        });
        const getBody = await getResponse.text();
        expect(response.headers.get('content-length')).toBe(String(new TextEncoder().encode(getBody).byteLength));
        expect(await response.text()).toBe('');
    });

    test('supports task CRUD and soft delete flow', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Cloud Task' }),
        });
        expect(createResponse.status).toBe(201);
        const createdJson = await createResponse.json();
        const taskId = createdJson.task.id as string;
        expect(taskId).toBeTruthy();
        expect(createdJson.task.rev).toBe(1);
        expect(createdJson.task.revBy).toBe('cloud');
        expect(createdJson.task.reminderPolicy).toBe('inherit');

        const patchResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Updated Cloud Task' }),
        });
        expect(patchResponse.status).toBe(200);
        const patchJson = await patchResponse.json();
        expect(patchJson.task.rev).toBe(2);
        expect(patchJson.task.revBy).toBe('cloud');
        expect(patchJson.task.reminderPolicy).toBe('inherit');

        const getResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const getJson = await getResponse.json();
        expect(getJson.task.title).toBe('Updated Cloud Task');

        const deleteResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
            method: 'DELETE',
            headers: authHeaders,
        });
        expect(deleteResponse.status).toBe(200);

        const listDeleted = await fetch(`${baseUrl}/v1/tasks?deleted=1&all=1`, {
            headers: authHeaders,
        });
        expect(listDeleted.status).toBe(200);
        const deletedJson = await listDeleted.json();
        const deletedTask = (deletedJson.tasks as { id: string; deletedAt?: string; rev?: number; revBy?: string }[]).find((task) => task.id === taskId);
        expect(deletedTask?.deletedAt).toBeTruthy();
        expect(deletedTask?.rev).toBe(3);
        expect(deletedTask?.revBy).toBe('cloud');

        const getDeleted = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
            headers: authHeaders,
        });
        expect(getDeleted.status).toBe(404);

        const patchDeleted = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Should fail' }),
        });
        expect(patchDeleted.status).toBe(404);

        const completeDeleted = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/complete`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(completeDeleted.status).toBe(404);

        const archiveDeleted = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/archive`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(archiveDeleted.status).toBe(404);
    });

    test('guards a task PATCH with the strong ETag from the individual GET', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ title: 'Concurrent task' }),
        });
        const taskId = (await createResponse.json()).task.id as string;
        const entityUrl = `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`;

        const initialGet = await fetch(entityUrl, { headers: authHeaders });
        const initialEtag = initialGet.headers.get('etag');
        expect(initialEtag).toMatch(/^"mindwtr-entity-sha256-[0-9a-f]{64}"$/);

        const concurrentPatch = await fetch(entityUrl, {
            method: 'PATCH',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ description: 'written concurrently' }),
        });
        expect(concurrentPatch.status).toBe(200);

        const stalePatch = await fetch(entityUrl, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
                'if-match': initialEtag!,
            },
            body: JSON.stringify({ title: 'must not overwrite' }),
        });
        expect(stalePatch.status).toBe(412);
        expect((await stalePatch.json()).error).toBe('Entity changed; refresh and retry');

        const finalGet = await fetch(entityUrl, { headers: authHeaders });
        const finalTask = (await finalGet.json()).task;
        expect(finalTask.title).toBe('Concurrent task');
        expect(finalTask.description).toBe('written concurrently');
    });

    test('accepts a project PATCH with the current individual-entity ETag', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ title: 'Concurrent project' }),
        });
        const projectId = (await createResponse.json()).project.id as string;
        const entityUrl = `${baseUrl}/v1/projects/${encodeURIComponent(projectId)}`;
        const initialGet = await fetch(entityUrl, { headers: authHeaders });
        const initialEtag = initialGet.headers.get('etag');
        expect(initialEtag).toMatch(/^"mindwtr-entity-sha256-[0-9a-f]{64}"$/);

        const guardedPatch = await fetch(entityUrl, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
                'if-match': initialEtag!,
            },
            body: JSON.stringify({ supportNotes: 'guarded update' }),
        });

        expect(guardedPatch.status).toBe(200);
        expect((await guardedPatch.json()).project.supportNotes).toBe('guarded update');
        expect(guardedPatch.headers.get('etag')).toMatch(/^"mindwtr-entity-sha256-[0-9a-f]{64}"$/);
        expect(guardedPatch.headers.get('etag')).not.toBe(initialEtag);
    });

    test('changes task and project ETags for attachment content updates with unchanged parent revisions', async () => {
        const taskId = crypto.randomUUID();
        const unchangedRev = 7;
        const baseAttachment = {
            id: 'file-1',
            kind: 'file' as const,
            title: 'document.txt',
            uri: '',
            cloudKey: 'attachments/file-1.txt',
            fileHash: 'a'.repeat(64),
            contentRev: 1,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        };
        const task = makeTestTask({
            id: taskId,
            title: 'Attachment task',
            rev: unchangedRev,
            attachments: [baseAttachment],
        });
        const project = {
            id: 'attachment-project',
            title: 'Attachment project',
            status: 'active' as const,
            color: '#6B7280',
            order: 0,
            tagIds: [],
            rev: unchangedRev,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            attachments: [baseAttachment],
        };
        const putData = async (contentRev: number, fileHash: string) => fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({
                tasks: [{ ...task, attachments: [{ ...baseAttachment, contentRev, fileHash }] }],
                projects: [{ ...project, attachments: [{ ...baseAttachment, contentRev, fileHash }] }],
                sections: [],
                areas: [],
                settings: {},
            } satisfies AppData),
        });
        expect((await putData(1, 'a'.repeat(64))).status).toBe(200);

        const taskUrl = `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`;
        const projectUrl = `${baseUrl}/v1/projects/${encodeURIComponent(project.id)}`;
        const beforeTask = await fetch(taskUrl, { headers: authHeaders });
        const beforeProject = await fetch(projectUrl, { headers: authHeaders });
        const taskEtag = beforeTask.headers.get('etag');
        const projectEtag = beforeProject.headers.get('etag');

        expect((await putData(2, 'b'.repeat(64))).status).toBe(200);
        const afterTask = await fetch(taskUrl, { headers: authHeaders });
        const afterProject = await fetch(projectUrl, { headers: authHeaders });
        const afterTaskBody = await afterTask.json();
        const afterProjectBody = await afterProject.json();

        expect(afterTaskBody.task.rev).toBe(unchangedRev);
        expect(afterProjectBody.project.rev).toBe(unchangedRev);
        expect(afterTaskBody.task.attachments[0].contentRev).toBe(2);
        expect(afterProjectBody.project.attachments[0].contentRev).toBe(2);
        expect(afterTask.headers.get('etag')).not.toBe(taskEtag);
        expect(afterProject.headers.get('etag')).not.toBe(projectEtag);
    });

    test('preserves a valid over-cap Focus snapshot on PUT', async () => {
        const tasks = Array.from({ length: 4 }, (_, index) => makeTestTask({
            id: crypto.randomUUID(),
            title: `Focused ${index}`,
            status: 'next',
            isFocusedToday: true,
        }));
        expect((await seedFocusData(tasks, 1)).status).toBe(200);

        const response = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(response.status).toBe(200);
        const data = await response.json() as AppData;
        expect(data.tasks.filter((task) => task.isFocusedToday === true)).toHaveLength(4);
    });

    test('rejects malformed REST attachment values without mutation and round-trips link arrays', async () => {
        const createProjectResponse = await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ title: 'JIRA project' }),
        });
        expect(createProjectResponse.status).toBe(201);
        const projectId = (await createProjectResponse.json()).project.id as string;

        for (const dueDate of ['', '2026-09-14']) {
            const invalidCreateResponse = await fetch(`${baseUrl}/v1/tasks`, {
                method: 'POST',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({
                    title: `Invalid attachment ${dueDate || 'blank due date'}`,
                    props: {
                        attachments: 'https://example.test/issue/1',
                        dueDate,
                        projectId,
                        status: 'next',
                    },
                }),
            });
            expect(invalidCreateResponse.status).toBe(400);
            expect((await invalidCreateResponse.json()).error).toContain('attachments: expected an array');
        }

        const emptyListResponse = await fetch(`${baseUrl}/v1/tasks?all=1`, { headers: authHeaders });
        expect(emptyListResponse.status).toBe(200);
        expect((await emptyListResponse.json()).total).toBe(0);

        const iso = '2026-09-13T12:00:00.000Z';
        const linkAttachment = {
            id: 'jira-link',
            kind: 'link',
            title: 'JIRA-1',
            uri: 'https://example.test/issue/1',
            createdAt: iso,
            updatedAt: iso,
        };
        const createdTasks: Task[] = [];
        for (const dueDate of ['', undefined]) {
            const expectedAttachment = {
                ...linkAttachment,
                id: `jira-link-${createdTasks.length + 1}`,
            };
            const validCreateResponse = await fetch(`${baseUrl}/v1/tasks`, {
                method: 'POST',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({
                    title: `Valid attachment ${dueDate === '' ? 'blank' : 'absent'} due date`,
                    props: {
                        attachments: [expectedAttachment],
                        dueDate,
                        projectId,
                        status: 'next',
                    },
                }),
            });
            expect(validCreateResponse.status).toBe(201);
            const createdTask = (await validCreateResponse.json()).task as Task;
            expect(createdTask.attachments).toEqual([expectedAttachment]);
            expect(createdTask.dueDate).toBe(dueDate);
            expect(createdTask.projectId).toBe(projectId);
            expect(createdTask.status).toBe('next');
            createdTasks.push(createdTask);
        }

        const taskUrl = `${baseUrl}/v1/tasks/${encodeURIComponent(createdTasks[0]!.id)}`;
        const beforePatchResponse = await fetch(taskUrl, { headers: authHeaders });
        expect(beforePatchResponse.status).toBe(200);
        const beforePatch = await beforePatchResponse.json();
        const invalidPatchResponse = await fetch(taskUrl, {
            method: 'PATCH',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ attachments: 'https://example.test/issue/2' }),
        });
        expect(invalidPatchResponse.status).toBe(400);
        expect((await invalidPatchResponse.json()).error).toContain('attachments: expected an array');
        expect(await (await fetch(taskUrl, { headers: authHeaders })).json()).toEqual(beforePatch);

        const beforePutResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(beforePutResponse.status).toBe(200);
        const beforePut = await beforePutResponse.json() as AppData;
        const invalidPutResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({
                ...beforePut,
                tasks: beforePut.tasks.map((task, index) => (
                    index === 0
                        ? { ...task, attachments: 'https://example.test/issue/3' }
                        : task
                )),
            }),
        });
        expect(invalidPutResponse.status).toBe(400);
        expect((await invalidPutResponse.json()).error).toContain('attachments: expected an array');
        expect(await (await fetch(`${baseUrl}/v1/data`, { headers: authHeaders })).json()).toEqual(beforePut);
    });

    test('finalizes task REST writes before storing data', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                title: 'Dangling create',
                props: {
                    projectId: 'missing-project',
                    sectionId: 'missing-section',
                    areaId: 'missing-area',
                },
            }),
        });
        expect(createResponse.status).toBe(400);
        expect((await createResponse.json()).error).toContain('references missing or deleted project');

        const validCreateResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Valid task' }),
        });
        expect(validCreateResponse.status).toBe(201);
        const validCreatedJson = await validCreateResponse.json();
        const validTask = validCreatedJson.task as Task;

        const patchResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(validTask.id)}`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                projectId: 'missing-project-after-patch',
                sectionId: 'missing-section-after-patch',
                areaId: 'missing-area-after-patch',
            }),
        });
        expect(patchResponse.status).toBe(400);
        expect((await patchResponse.json()).error).toBe('Project not found');

        const dataResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(dataResponse.status).toBe(200);
        const stored = await dataResponse.json() as AppData;
        expect(stored.tasks).toHaveLength(1);
        const storedTask = stored.tasks.find((task) => task.id === validTask.id);
        expect(storedTask?.projectId).toBeUndefined();
        expect(storedTask?.sectionId).toBeUndefined();
        expect(storedTask?.areaId).toBeUndefined();
    });

    test('rejects invalid task ids in task and task-action routes', async () => {
        const invalidGet = await fetch(`${baseUrl}/v1/tasks/not-a-uuid`, {
            headers: authHeaders,
        });
        expect(invalidGet.status).toBe(400);
        expect((await invalidGet.json()).error).toBe('Invalid task id');

        const invalidAction = await fetch(`${baseUrl}/v1/tasks/not-a-uuid/complete`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(invalidAction.status).toBe(400);
        expect((await invalidAction.json()).error).toBe('Invalid task id');
    });

    test('purges deleted REST projects with refcounted remote attachment cleanup', async () => {
        const iso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
        const purgeIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const projectOnlyCloudKey = 'attachments/project-only.bin';
        const sharedCloudKey = 'attachments/shared.bin';
        const attachmentBase = {
            kind: 'file' as const,
            uri: '',
            createdAt: iso,
            updatedAt: iso,
            localStatus: 'available' as const,
        };

        const seedData: AppData = {
            tasks: [makeTestTask({
                id: 'task-retaining-shared',
                title: 'Retains shared attachment',
                attachments: [{
                    ...attachmentBase,
                    id: 'task-att-shared',
                    title: 'shared.bin',
                    cloudKey: sharedCloudKey,
                }],
            })],
            projects: [{
                id: 'project-purged',
                title: 'Purged project',
                status: 'active',
                color: '#6B7280',
                order: 0,
                tagIds: [],
                createdAt: iso,
                updatedAt: iso,
                deletedAt: iso,
                supportNotes: 'Private project notes',
                attachments: [
                    {
                        ...attachmentBase,
                        id: 'project-att-only',
                        title: 'project-only.bin',
                        cloudKey: projectOnlyCloudKey,
                    },
                    {
                        ...attachmentBase,
                        id: 'project-att-shared',
                        title: 'shared.bin',
                        cloudKey: sharedCloudKey,
                    },
                ],
            }],
            sections: [{
                id: 'section-purged',
                projectId: 'project-purged',
                title: 'Private section',
                description: 'Private section notes',
                order: 0,
                createdAt: iso,
                updatedAt: iso,
                deletedAt: iso,
            }],
            areas: [],
            people: [],
            settings: {},
        };
        const seedResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify(seedData),
        });
        expect(seedResponse.status).toBe(200);

        const purgeResponse = await fetch(`${baseUrl}/v1/projects/project-purged`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ purgedAt: purgeIso }),
        });
        expect(purgeResponse.status).toBe(200);
        const purgeBody = await purgeResponse.json();
        expect(purgeBody.project.title).toBe('(deleted)');
        expect(purgeBody.project.purgedAt).toBe(purgeIso);
        expect(purgeBody.project.supportNotes).toBeUndefined();
        expect(purgeBody.project.attachments).toBeUndefined();

        const dataResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(dataResponse.status).toBe(200);
        const storedData = await dataResponse.json() as AppData;
        const storedProject = storedData.projects.find((project) => project.id === 'project-purged');
        expect(storedProject?.title).toBe('(deleted)');
        expect(storedProject?.purgedAt).toBe(purgeIso);
        expect(storedProject?.supportNotes).toBeUndefined();
        expect(storedProject?.attachments).toBeUndefined();
        const storedSection = storedData.sections.find((section) => section.id === 'section-purged');
        expect(storedSection?.title).toBe('');
        expect(storedSection?.deletedAt).toBe(purgeIso);
        expect(storedSection?.description).toBeUndefined();
        expect(storedData.settings.attachments?.pendingRemoteDeletes).toEqual([{
            cloudKey: projectOnlyCloudKey,
        }]);
    });

    test('rejects reserved fields on task patch', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Cloud Task' }),
        });
        expect(createResponse.status).toBe(201);
        const createdJson = await createResponse.json();
        const taskId = createdJson.task.id as string;

        const patchResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                id: 'override',
                rev: 99,
                createdAt: '2026-01-01T00:00:00.000Z',
                arbitrary: 'value',
            }),
        });
        expect(patchResponse.status).toBe(400);
        const payload = await patchResponse.json();
        expect(payload.error).toContain('Unsupported task updates');
    });

    test('creation applies cancellation precedence while preserving normalized project fields', async () => {
        const headers = { ...authHeaders, 'content-type': 'application/json' };
        const cancelledAt = '2026-09-01T12:00:00.000Z';
        for (const entity of ['task', 'project'] as const) {
            const response = await fetch(`${baseUrl}/v1/${entity}s`, {
                method: 'POST', headers,
                body: JSON.stringify({ title: 'Historical commitment', props: {
                    cancelledAt,
                    ...(entity === 'task' ? { isFocusedToday: true } : { color: ' ', tagIds: ['travel'] }),
                } }),
            });
            expect(response.status).toBe(201);
            const record = (await response.json())[entity];
            expect(record.status).toBe('archived');
            expect(record.cancelledAt).toBe(cancelledAt);
            expect(record.completedAt).toBeUndefined();
            if (entity === 'project') expect(record.color).toBe(DEFAULT_PROJECT_COLOR);
            else expect(record.isFocusedToday).toBe(false);

            const explicitStatus = entity === 'task' ? 'next' : 'active';
            const activeResponse = await fetch(`${baseUrl}/v1/${entity}s`, {
                method: 'POST', headers,
                body: JSON.stringify({ title: 'Active commitment', props: { status: explicitStatus, cancelledAt } }),
            });
            expect(activeResponse.status).toBe(201);
            const active = (await activeResponse.json())[entity];
            expect(active.status).toBe(explicitStatus);
            expect(active.cancelledAt).toBeUndefined();
        }
    });

    test('cancels a recurring task through REST without creating a follow-up', async () => {
        const headers = { ...authHeaders, 'content-type': 'application/json' };
        const created = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST', headers,
            body: JSON.stringify({ title: 'Weekly booking', props: { status: 'next', recurrence: { rule: 'weekly', strategy: 'strict' }, dueDate: '2026-09-07' } }),
        });
        expect(created.status).toBe(201);
        const task = (await created.json()).task;
        const cancelledAt = new Date().toISOString();
        const response = await fetch(`${baseUrl}/v1/tasks/${task.id}`, {
            method: 'PATCH', headers, body: JSON.stringify({ cancelledAt }),
        });
        expect(response.status).toBe(200);
        const cancelled = (await response.json()).task;
        expect(cancelled.status).toBe('archived');
        expect(cancelled.cancelledAt).toBe(cancelledAt);
        expect(cancelled.completedAt).toBeUndefined();
        expect(cancelled.isFocusedToday).toBe(false);
        const data = await (await fetch(`${baseUrl}/v1/data`, { headers: authHeaders })).json();
        expect(data.tasks).toHaveLength(1);
        const resumed = await fetch(`${baseUrl}/v1/tasks/${task.id}`, {
            method: 'PATCH', headers, body: JSON.stringify({ status: 'next' }),
        });
        expect(resumed.status).toBe(200);
        expect((await resumed.json()).task.cancelledAt).toBeUndefined();
    });

    test('project cancellation and reactivation share the reversible child lifecycle through REST', async () => {
        const headers = { ...authHeaders, 'content-type': 'application/json' };
        const createProject = await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST', headers, body: JSON.stringify({ title: 'Japan trip' }),
        });
        expect(createProject.status).toBe(201);
        const project = (await createProject.json()).project;
        const createTask = async (title: string, status: string) => {
            const response = await fetch(`${baseUrl}/v1/tasks`, {
                method: 'POST', headers, body: JSON.stringify({ title, props: { projectId: project.id, status } }),
            });
            expect(response.status).toBe(201);
            return (await response.json()).task;
        };
        const done = await createTask('Research flights', 'done');
        const remaining = await createTask('Book hotel', 'waiting');
        const cancelledAt = new Date().toISOString();
        const cancelled = await fetch(`${baseUrl}/v1/projects/${project.id}`, {
            method: 'PATCH', headers, body: JSON.stringify({ cancelledAt }),
        });
        expect(cancelled.status).toBe(200);
        const closedProject = (await cancelled.json()).project;
        expect(closedProject.status).toBe('archived');
        expect(closedProject.cancelledAt).toBe(cancelledAt);
        const getTask = async (id: string) => (await (await fetch(`${baseUrl}/v1/tasks/${id}`, { headers: authHeaders })).json()).task;
        const preserved = await getTask(done.id);
        expect(preserved.status).toBe('done');
        expect(preserved.completedAt).toBe(done.completedAt);
        const stopped = await getTask(remaining.id);
        expect(stopped.status).toBe('archived');
        expect(stopped.cancelledAt).toBeTruthy();
        expect(stopped.completedAt).toBeUndefined();
        const resumed = await fetch(`${baseUrl}/v1/projects/${project.id}`, {
            method: 'PATCH', headers, body: JSON.stringify({ status: 'active' }),
        });
        expect(resumed.status).toBe(200);
        expect((await resumed.json()).project.cancelledAt).toBeUndefined();
        expect((await getTask(remaining.id)).status).toBe('waiting');
        expect((await getTask(done.id)).status).toBe('done');
    });

    test('reopening an archived-project task durably reactivates its parent and retires sibling restore markers', async () => {
        const headers = { ...authHeaders, 'content-type': 'application/json' };
        const cancelledAt = '2026-09-07T08:00:00.000Z';
        const projectResponse = await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ title: 'Archived project' }),
        });
        expect(projectResponse.status).toBe(201);
        const projectId = (await projectResponse.json()).project.id as string;
        const sectionResponse = await fetch(`${baseUrl}/v1/sections`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ projectId, title: 'Archived section' }),
        });
        expect(sectionResponse.status).toBe(201);
        const sectionId = (await sectionResponse.json()).section.id as string;
        const createTask = async (title: string, props: Partial<Task>): Promise<Task> => {
            const response = await fetch(`${baseUrl}/v1/tasks`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ title, props: { projectId, ...props } }),
            });
            expect(response.status).toBe(201);
            return (await response.json()).task as Task;
        };
        const taskToReopen = await createTask('Reopen this task', {
            status: 'next',
            sectionId,
            isFocusedToday: true,
        });
        const sibling = await createTask('Keep this sibling done', {
            status: 'waiting',
            sectionId,
            description: 'Preserve this note',
        });
        const alreadyDone = await createTask('Already done', { status: 'done' });
        const independentlyCancelled = await createTask('Independently cancelled', { cancelledAt });
        const reference = await createTask('Reference sibling', { status: 'reference' });

        const archiveResponse = await fetch(`${baseUrl}/v1/projects/${projectId}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ status: 'archived' }),
        });
        const archiveResponseBody = await archiveResponse.json() as { error?: string };
        expect({ status: archiveResponse.status, error: archiveResponseBody.error }).toEqual({ status: 200, error: undefined });

        const readStoredData = async (): Promise<AppData> => {
            const response = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
            expect(response.status).toBe(200);
            return await response.json() as AppData;
        };
        const archivedData = await readStoredData();
        const archivedTasks = new Map(archivedData.tasks.map((task) => [task.id, task]));
        const archivedSibling = archivedTasks.get(sibling.id)!;
        const archivedSection = archivedData.sections.find((section) => section.id === sectionId)!;
        expect(archivedTasks.get(taskToReopen.id)?.status).toBe('done');
        expect(archivedSibling.status).toBe('done');
        expect(archivedSibling.statusBeforeProjectArchive).toBe('waiting');
        expect(archivedSibling.description).toBe('Preserve this note');
        expect(archivedSection.deletedAt).toBeTruthy();
        expect(archivedSection.projectArchivedAt).toBe(archivedSection.deletedAt);

        const reopenResponse = await fetch(`${baseUrl}/v1/tasks/${taskToReopen.id}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ status: 'next' }),
        });
        expect(reopenResponse.status).toBe(200);
        const reopened = (await reopenResponse.json()).task as Task;
        expect(reopened.status).toBe('next');
        expect(reopened.projectId).toBe(projectId);
        expect(reopened.sectionId).toBe(sectionId);
        expect(reopened.completedAt).toBeUndefined();
        expect(reopened.statusBeforeProjectArchive).toBeUndefined();
        expect(reopened.projectArchivedAt).toBeUndefined();

        const firstCycle = await readStoredData();
        const firstCycleProject = firstCycle.projects.find((project) => project.id === projectId);
        expect(firstCycleProject?.status).toBe('active');
        expect(firstCycleProject?.revBy).toBe('cloud');
        expect(firstCycle.sections.find((section) => section.id === sectionId)?.revBy).toBe('cloud');
        expect(firstCycle.sections.find((section) => section.id === sectionId)?.deletedAt).toBeUndefined();
        expect(firstCycle.sections.find((section) => section.id === sectionId)?.projectArchivedAt).toBeUndefined();

        const firstCycleTasks = new Map(firstCycle.tasks.map((task) => [task.id, task]));
        expect(firstCycleTasks.get(sibling.id)?.status).toBe('done');
        expect(firstCycleTasks.get(sibling.id)?.completedAt).toBe(archivedSibling.completedAt);
        expect(firstCycleTasks.get(sibling.id)?.description).toBe('Preserve this note');
        expect(firstCycleTasks.get(sibling.id)?.rev).toBe((archivedSibling.rev ?? 0) + 1);
        expect(firstCycleTasks.get(sibling.id)?.revBy).toBe('cloud');
        expect(firstCycleTasks.get(sibling.id)?.statusBeforeProjectArchive).toBeUndefined();
        expect(firstCycleTasks.get(sibling.id)?.projectArchivedAt).toBeUndefined();
        expect(firstCycleTasks.get(alreadyDone.id)).toEqual(archivedTasks.get(alreadyDone.id));
        expect(firstCycleTasks.get(independentlyCancelled.id)).toEqual(archivedTasks.get(independentlyCancelled.id));
        expect(firstCycleTasks.get(reference.id)).toEqual(archivedTasks.get(reference.id));

        const secondArchiveResponse = await fetch(`${baseUrl}/v1/projects/${projectId}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ status: 'archived' }),
        });
        expect(secondArchiveResponse.status).toBe(200);
        const secondReopenResponse = await fetch(`${baseUrl}/v1/tasks/${taskToReopen.id}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ status: 'next' }),
        });
        expect(secondReopenResponse.status).toBe(200);

        const secondCycle = await readStoredData();
        const secondCycleTasks = new Map(secondCycle.tasks.map((task) => [task.id, task]));
        expect(secondCycle.projects.find((project) => project.id === projectId)?.status).toBe('active');
        expect(secondCycle.sections.find((section) => section.id === sectionId)?.deletedAt).toBeUndefined();
        expect(secondCycleTasks.get(taskToReopen.id)?.status).toBe('next');
        expect(secondCycleTasks.get(sibling.id)?.status).toBe('done');
        expect(secondCycleTasks.get(sibling.id)?.completedAt).toBe(archivedSibling.completedAt);
        expect(secondCycleTasks.get(sibling.id)?.description).toBe('Preserve this note');
        expect(secondCycleTasks.get(sibling.id)?.rev).toBe((archivedSibling.rev ?? 0) + 1);
        expect(secondCycleTasks.get(sibling.id)?.revBy).toBe('cloud');
    });

    test('task status PATCH reactivates only its final archived project assignment', async () => {
        const headers = { ...authHeaders, 'content-type': 'application/json' };
        const createProjectWithSection = async (title: string) => {
            const projectResponse = await fetch(`${baseUrl}/v1/projects`, {
                method: 'POST', headers, body: JSON.stringify({ title }),
            });
            expect(projectResponse.status).toBe(201);
            const project = (await projectResponse.json()).project;
            const sectionResponse = await fetch(`${baseUrl}/v1/sections`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ projectId: project.id, title: `${title} section` }),
            });
            expect(sectionResponse.status).toBe(201);
            return { project, section: (await sectionResponse.json()).section };
        };
        const source = await createProjectWithSection('Source project');
        const destination = await createProjectWithSection('Destination project');
        const taskResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                title: 'Move while reopening',
                props: { status: 'next', projectId: source.project.id, sectionId: source.section.id },
            }),
        });
        expect(taskResponse.status).toBe(201);
        const task = (await taskResponse.json()).task as Task;

        for (const projectId of [source.project.id, destination.project.id]) {
            const response = await fetch(`${baseUrl}/v1/projects/${projectId}`, {
                method: 'PATCH', headers, body: JSON.stringify({ status: 'archived' }),
            });
            expect(response.status).toBe(200);
        }

        const notesOnlyResponse = await fetch(`${baseUrl}/v1/tasks/${task.id}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ description: 'Keep the source archived' }),
        });
        expect(notesOnlyResponse.status).toBe(200);
        expect((await notesOnlyResponse.json()).task.status).toBe('done');

        const reopenResponse = await fetch(`${baseUrl}/v1/tasks/${task.id}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
                status: 'waiting',
                projectId: destination.project.id,
                sectionId: destination.section.id,
            }),
        });
        expect(reopenResponse.status).toBe(200);
        const reopened = (await reopenResponse.json()).task as Task;
        expect(reopened.status).toBe('waiting');
        expect(reopened.projectId).toBe(destination.project.id);
        expect(reopened.sectionId).toBe(destination.section.id);
        expect(reopened.description).toBe('Keep the source archived');

        const stored = await (await fetch(`${baseUrl}/v1/data`, { headers: authHeaders })).json() as AppData;
        expect(stored.projects.find((project) => project.id === source.project.id)?.status).toBe('archived');
        expect(stored.projects.find((project) => project.id === destination.project.id)?.status).toBe('active');
        expect(stored.sections.find((section) => section.id === source.section.id)?.deletedAt).toBeTruthy();
        expect(stored.sections.find((section) => section.id === destination.section.id)?.deletedAt).toBeUndefined();
    });

    test('PATCH /v1/sections/:id atomically moves member tasks when changing projectId and returns 409 for archived projects', async () => {
        const headers = { ...authHeaders, 'content-type': 'application/json' };
        const src = (await (await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ title: 'Move Source' }),
        })).json()).project as Project;
        const dst = (await (await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ title: 'Move Dest' }),
        })).json()).project as Project;
        const archived = (await (await fetch(`${baseUrl}/v1/projects`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ title: 'Archived Dest', props: { status: 'archived' } }),
        })).json()).project as Project;
        const sec = (await (await fetch(`${baseUrl}/v1/sections`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ title: 'Phase 2', projectId: src.id }),
        })).json()).section as Section;
        const task = (await (await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ title: 'Move me', props: { projectId: src.id, sectionId: sec.id } }),
        })).json()).task as Task;

        const archivedMove = await fetch(`${baseUrl}/v1/sections/${encodeURIComponent(sec.id)}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ projectId: archived.id }),
        });
        expect(archivedMove.status).toBe(409);

        const okMove = await fetch(`${baseUrl}/v1/sections/${encodeURIComponent(sec.id)}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ projectId: dst.id }),
        });
        expect(okMove.status).toBe(200);
        const movedSection = (await okMove.json()).section as Section;
        expect(movedSection.projectId).toBe(dst.id);

        const stored = await (await fetch(`${baseUrl}/v1/data`, { headers: authHeaders })).json() as AppData;
        const movedTask = stored.tasks.find((item) => item.id === task.id);
        expect(movedTask?.projectId).toBe(dst.id);
        expect(movedTask?.sectionId).toBe(sec.id);
    });

    test('bumps revision when completing and archiving a task', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Revision Task' }),
        });
        expect(createResponse.status).toBe(201);
        const createdJson = await createResponse.json();
        const taskId = createdJson.task.id as string;

        const completeResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/complete`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(completeResponse.status).toBe(200);
        const completeJson = await completeResponse.json();
        expect(completeJson.task.status).toBe('done');
        expect(completeJson.task.rev).toBe(2);
        expect(completeJson.task.revBy).toBe('cloud');

        const archiveResponse = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/archive`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(archiveResponse.status).toBe(200);
        const archiveJson = await archiveResponse.json();
        expect(archiveJson.task.status).toBe('archived');
        expect(archiveJson.task.rev).toBe(3);
        expect(archiveJson.task.revBy).toBe('cloud');
    });

    test('deduplicates recurring follow-ups on /complete and rejects task recurrence inside repeatAfterCount projects', async () => {
        const repeatingProjectId = crypto.randomUUID();
        const seedRes = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({
                tasks: [],
                projects: [{
                    id: repeatingProjectId,
                    title: 'Repeating Whole Project',
                    status: 'active',
                    color: '#3b82f6',
                    order: 0,
                    tagIds: [],
                    repeatAfterCount: 2,
                    repeatAfterUnit: 'week',
                    createdAt: '2026-08-01T00:00:00.000Z',
                    updatedAt: '2026-08-01T00:00:00.000Z',
                }],
                sections: [],
                areas: [],
                settings: {},
            } satisfies AppData),
        });
        expect(seedRes.status).toBe(200);

        const plainTaskRes = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({
                title: 'Regular Task',
                props: { status: 'next', dueDate: '2026-08-20', recurrence: { rule: 'daily', strategy: 'strict' } },
            }),
        });
        expect(plainTaskRes.status).toBe(201);
        const plainTaskId = (await plainTaskRes.json()).task.id as string;

        const rejectedMove = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(plainTaskId)}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ projectId: repeatingProjectId }),
        });
        expect(rejectedMove.status).toBe(400);

        const firstComplete = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(plainTaskId)}/complete`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(firstComplete.status).toBe(200);

        const reopen = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(plainTaskId)}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ status: 'next' }),
        });
        expect(reopen.status).toBe(200);

        const secondComplete = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(plainTaskId)}/complete`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(secondComplete.status).toBe(200);

        const listRes = await fetch(`${baseUrl}/v1/tasks?limit=100`, { headers: authHeaders });
        expect(listRes.status).toBe(200);
        const allTasks = (await listRes.json()).tasks as Task[];
        const followUps = allTasks.filter((task) => task.title === 'Regular Task' && task.id !== plainTaskId);
        expect(followUps).toHaveLength(1);
        expect(followUps[0]?.rev).toBe(1);
        expect(followUps[0]?.revBy).toBe('cloud');
    });

    test('saves the store stamp shape through both recurring completion routes', async () => {
        for (const route of ['complete', 'patch'] as const) {
            const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
                method: 'POST',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({
                    title: `Canonical ${route}`,
                    props: {
                        status: 'next',
                        dueDate: '2026-09-20',
                        recurrence: { rule: 'daily', strategy: 'strict', seriesId: `series-${route}` },
                    },
                }),
            });
            expect(createResponse.status).toBe(201);
            const source = (await createResponse.json()).task as Task;

            let storeSnapshot: AppData | undefined;
            resetForTests();
            useTaskStore.setState({
                tasks: [], projects: [], sections: [], areas: [], people: [], settings: {},
                isLoading: false, error: null,
                _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
                _tasksById: new Map(), _projectsById: new Map(), _sectionsById: new Map(),
                _areasById: new Map(), _peopleById: new Map(),
                lastDataChangeAt: 0,
            });
            setStorageAdapter({
                getData: async () => ({ tasks: [source], projects: [], sections: [], areas: [], settings: {} }),
                saveData: async (data) => { storeSnapshot = structuredClone(data); },
            });
            await useTaskStore.getState().fetchData({ silent: true });
            await useTaskStore.getState().updateTask(source.id, { status: 'done' });
            await flushPendingSave();
            const storeFollowUp = storeSnapshot?.tasks.find((task) => task.id !== source.id);
            expect(storeFollowUp).toBeTruthy();

            const completionResponse = route === 'complete'
                ? await fetch(`${baseUrl}/v1/tasks/${source.id}/complete`, { method: 'POST', headers: authHeaders })
                : await fetch(`${baseUrl}/v1/tasks/${source.id}`, {
                    method: 'PATCH',
                    headers: { ...authHeaders, 'content-type': 'application/json' },
                    body: JSON.stringify({ status: 'done' }),
                });
            expect(completionResponse.status).toBe(200);
            const stored = await (await fetch(`${baseUrl}/v1/data`, { headers: authHeaders })).json() as AppData;
            const cloudFollowUp = stored.tasks.find((task) => task.id !== source.id && task.title === source.title);
            expect(cloudFollowUp).toBeTruthy();
            const cloudRule = typeof cloudFollowUp?.recurrence === 'object' ? cloudFollowUp.recurrence.rrule : undefined;
            const storeRule = typeof storeFollowUp?.recurrence === 'object' ? storeFollowUp.recurrence.rrule : undefined;
            expect(cloudRule).toBe(storeRule);
            expect(cloudFollowUp?.suppressMindwtrReminders).toBe(storeFollowUp?.suppressMindwtrReminders);
        }
        resetForTests();
    });

    test('rejects reserved fields on task creation', async () => {
        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                title: 'Cloud Task',
                props: {
                    rev: 99,
                    deletedAt: '2026-01-01T00:00:00.000Z',
                },
            }),
        });
        expect(createResponse.status).toBe(400);
        const payload = await createResponse.json();
        expect(payload.error).toContain('Unsupported task props');
    });

    test('rejects invalid task prop values on REST writes', async () => {
        const invalidCreate = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Cloud Task', props: { repeatReminderMinutes: 7 } }),
        });
        expect(invalidCreate.status).toBe(400);
        expect((await invalidCreate.json()).error).toContain('repeatReminderMinutes');

        const createResponse = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ title: 'Cloud Task' }),
        });
        expect(createResponse.status).toBe(201);
        const created = (await createResponse.json()).task as Task;

        const invalidOffsetPatch = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(created.id)}`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ relativeStartOffset: { amount: 1, unit: 'day' } }),
        });
        expect(invalidOffsetPatch.status).toBe(400);
        expect((await invalidOffsetPatch.json()).error).toContain('relativeStartOffset');

        const invalidRecurrencePatch = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(created.id)}`, {
            method: 'PATCH',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ recurrence: { rule: 'daily', arbitrary: true } }),
        });
        expect(invalidRecurrencePatch.status).toBe(400);
        expect((await invalidRecurrencePatch.json()).error).toContain('recurrence');

        const wrongTypeCreate = await fetch(`${baseUrl}/v1/tasks`, {
            method: 'POST',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ title: 'Cloud Task', props: { description: 42 } }),
        });
        expect(wrongTypeCreate.status).toBe(400);
        expect((await wrongTypeCreate.json()).error).toContain('description');

        const wrongTypePatches: Array<[string, unknown]> = [
            ['tags', 'work'],
            ['tags', [1]],
            ['contexts', '@home'],
            ['isFocusedToday', 'yes'],
            ['pushCount', '2'],
            ['dueDate', 20260101],
            ['location', {}],
        ];
        for (const [field, value] of wrongTypePatches) {
            const response = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(created.id)}`, {
                method: 'PATCH',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({ [field]: value }),
            });
            expect(response.status).toBe(400);
            expect((await response.json()).error).toContain(field);
        }

        const clearingPatch = await fetch(`${baseUrl}/v1/tasks/${encodeURIComponent(created.id)}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'content-type': 'application/json' },
            body: JSON.stringify({ description: null, dueDate: null, tags: ['#ok'], pushCount: 1, isFocusedToday: false }),
        });
        expect(clearingPatch.status).toBe(200);
    });

    test('auth failure rate limiting does not trust spoofed forwarded IP headers by default', async () => {
        let lastStatus = 0;
        for (let attempt = 0; attempt < 31; attempt += 1) {
            const response = await fetch(`${baseUrl}/v1/tasks`, {
                headers: {
                    'x-forwarded-for': `203.0.113.${attempt}`,
                },
            });
            lastStatus = response.status;
        }
        expect(lastStatus).toBe(429);
    });

    test('supports attachment upload/download/delete endpoints', async () => {
        const payload = new TextEncoder().encode('attachment-bytes');
        const putResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/octet-stream',
            },
            body: payload,
        });
        expect(putResponse.status).toBe(200);

        const getResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const downloaded = new Uint8Array(await getResponse.arrayBuffer());
        expect(Array.from(downloaded)).toEqual(Array.from(payload));

        const headResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            method: 'HEAD',
            headers: authHeaders,
        });
        expect(headResponse.status).toBe(200);
        expect(headResponse.headers.get('content-length')).toBe(String(payload.byteLength));
        expect(new Uint8Array(await headResponse.arrayBuffer())).toHaveLength(0);

        const unauthorizedHead = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            method: 'HEAD',
        });
        expect(unauthorizedHead.status).toBe(401);

        const deleteResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            method: 'DELETE',
            headers: authHeaders,
        });
        expect(deleteResponse.status).toBe(200);

        const missingResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            headers: authHeaders,
        });
        expect(missingResponse.status).toBe(404);

        const missingHead = await fetch(`${baseUrl}/v1/attachments/folder/file.bin`, {
            method: 'HEAD',
            headers: authHeaders,
        });
        expect(missingHead.status).toBe(404);
    });

    test('fails a partial attachment upload when the configured storage root is replaced', async () => {
        const key = tokenToKey(integrationToken);
        const relativePath = 'stream/replaced-root.bin';
        const attachmentParent = join(dataDir, key, 'attachments', 'stream');
        const replacementTarget = join(dataDir, key, 'attachments', relativePath);
        const displacedDataDir = `${dataDir}-displaced`;
        const firstChunk = 'first-half-';
        const secondChunk = 'second-half';
        const contentLength = Buffer.byteLength(firstChunk) + Buffer.byteLength(secondChunk);
        const serverPort = Number(new URL(baseUrl).port);
        const socket = connect({ host: '127.0.0.1', port: serverPort });
        let rawResponse = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            rawResponse += chunk;
        });

        try {
            await new Promise<void>((resolve, reject) => {
                socket.once('connect', resolve);
                socket.once('error', reject);
            });
            const responseFinished = new Promise<void>((resolve, reject) => {
                socket.once('end', resolve);
                socket.once('error', reject);
            });
            socket.write([
                `PUT /v1/attachments/${relativePath} HTTP/1.1`,
                `Host: 127.0.0.1:${serverPort}`,
                `Authorization: Bearer ${integrationToken}`,
                'Content-Type: application/octet-stream',
                `Content-Length: ${contentLength}`,
                'Connection: close',
                '',
                firstChunk,
            ].join('\r\n'));

            let stagedBeforeReplacement = false;
            for (let attempt = 0; attempt < 200; attempt += 1) {
                if (
                    existsSync(attachmentParent)
                    && readdirSync(attachmentParent).some((name) => name.startsWith('.mindwtr-upload-'))
                ) {
                    stagedBeforeReplacement = true;
                    break;
                }
                await delay(5);
            }
            expect(stagedBeforeReplacement).toBe(true);

            renameSync(dataDir, displacedDataDir);
            mkdirSync(dataDir);
            writeFileSync(join(dataDir, 'replacement-sentinel'), 'keep');
            socket.write(secondChunk);

            await Promise.race([
                responseFinished,
                delay(2_000).then(() => {
                    throw new Error('Timed out waiting for partial attachment upload response');
                }),
            ]);

            expect(rawResponse.split('\r\n', 1)[0]).toContain(' 503 ');
            expect(existsSync(replacementTarget)).toBe(false);
            expect(readdirSync(dataDir)).toEqual(['replacement-sentinel']);
        } finally {
            socket.destroy();
            rmSync(displacedDataDir, { recursive: true, force: true });
        }
    });

    test('returns redacted retryable 5xx for attachment directory durability failures while unsafe paths stay 400', async () => {
        const unsafeResponse = await fetch(`${baseUrl}/v1/attachments/%252e%252e/private.bin`, {
            method: 'PUT',
            headers: authHeaders,
            body: new TextEncoder().encode('unsafe'),
        });
        expect(unsafeResponse.status).toBe(400);

        const isolatedDataDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-directory-failure-'));
        const sensitivePath = join(isolatedDataDir, 'private-namespace', 'attachments');
        const captured: string[] = [];
        const stderrSpy = spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
            captured.push(String(chunk));
            return true;
        });
        const isolatedServer = await startCloudServer({
            host: '127.0.0.1',
            port: 0,
            dataDir: isolatedDataDir,
            allowedAuthTokens: new Set([integrationToken]),
            attachmentPathResolver: () => {
                throw Object.assign(new Error(`fsync failed for ${sensitivePath}`), { code: 'EIO' });
            },
        });

        try {
            const response = await fetch(
                `http://127.0.0.1:${isolatedServer.port}/v1/attachments/private.bin`,
                {
                    method: 'PUT',
                    headers: authHeaders,
                    body: new TextEncoder().encode('private bytes'),
                },
            );

            expect(response.status).toBe(500);
            expect((await response.json()).error).toBe('Internal server error');
            const serializedLogs = captured.join('');
            expect(serializedLogs).toContain('"failureClass":"filesystem"');
            expect(serializedLogs).toContain('"failureCode":"attachment_io_failed"');
            expect(serializedLogs).not.toContain(sensitivePath);
            expect(serializedLogs).not.toContain('fsync failed');
            expect(serializedLogs).not.toContain('private bytes');
        } finally {
            isolatedServer.stop();
            stderrSpy.mockRestore();
            rmSync(isolatedDataDir, { recursive: true, force: true });
        }
    });

    test('garbage-collects unreferenced attachment files on demand', async () => {
        const referencedPath = 'referenced.bin';
        const referencedCloudKey = `attachments/${referencedPath}`;
        const orphanPath = 'orphan.bin';
        const uploadReferenced = await fetch(`${baseUrl}/v1/attachments/${referencedPath}`, {
            method: 'PUT',
            headers: authHeaders,
            body: new TextEncoder().encode('referenced'),
        });
        const uploadOrphan = await fetch(`${baseUrl}/v1/attachments/${orphanPath}`, {
            method: 'PUT',
            headers: authHeaders,
            body: new TextEncoder().encode('orphan'),
        });
        expect(uploadReferenced.status).toBe(200);
        expect(uploadOrphan.status).toBe(200);
        const key = tokenToKey(integrationToken);
        expireFileForOrphanGc(join(dataDir, key, 'attachments', referencedPath));
        expireFileForOrphanGc(join(dataDir, key, 'attachments', orphanPath));

        const iso = '2026-01-01T00:00:00.000Z';
        const seedResponse = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [{
                    id: 'task-with-attachment',
                    title: 'Task with attachment',
                    status: 'inbox',
                    tags: [],
                    contexts: [],
                    createdAt: iso,
                    updatedAt: iso,
                    attachments: [{
                        id: 'att-1',
                        kind: 'file',
                        title: 'referenced.bin',
                        uri: '',
                        cloudKey: referencedCloudKey,
                        createdAt: iso,
                        updatedAt: iso,
                    }],
                }],
                projects: [],
                sections: [],
                areas: [],
                settings: {},
            }),
        });
        expect(seedResponse.status).toBe(200);
        const seededResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        const seededData = (await seededResponse.json()) as AppData;
        expect(seededData.tasks[0].attachments?.[0].cloudKey).toBe(referencedCloudKey);

        const gcResponse = await fetch(`${baseUrl}/v1/attachments/orphans`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(gcResponse.status).toBe(200);
        const gcBody = await gcResponse.json();
        expect(gcBody.deleted).toBe(1);

        const referencedGet = await fetch(`${baseUrl}/v1/attachments/${referencedPath}`, { headers: authHeaders });
        const referencedHead = await fetch(`${baseUrl}/v1/attachments/${referencedPath}`, {
            method: 'HEAD',
            headers: authHeaders,
        });
        const orphanGet = await fetch(`${baseUrl}/v1/attachments/${orphanPath}`, { headers: authHeaders });
        expect(referencedGet.status).toBe(200);
        expect(await referencedGet.text()).toBe('referenced');
        expect(referencedHead.status).toBe(200);
        expect(referencedHead.headers.get('content-length')).toBe(String('referenced'.length));
        expect(orphanGet.status).toBe(404);
    });

    test('does not garbage-collect fresh unreferenced attachment uploads', async () => {
        const freshPath = 'folder/fresh-orphan.bin';
        const uploadFresh = await fetch(`${baseUrl}/v1/attachments/${freshPath}`, {
            method: 'PUT',
            headers: authHeaders,
            body: new TextEncoder().encode('fresh'),
        });
        expect(uploadFresh.status).toBe(200);

        const gcResponse = await fetch(`${baseUrl}/v1/attachments/orphans`, {
            method: 'POST',
            headers: authHeaders,
        });
        expect(gcResponse.status).toBe(200);
        const gcBody = await gcResponse.json();
        expect(gcBody.deleted).toBe(0);
        expect(gcBody.kept).toBe(1);

        const freshGet = await fetch(`${baseUrl}/v1/attachments/${freshPath}`, { headers: authHeaders });
        expect(freshGet.status).toBe(200);
    });

    test('does not garbage-collect through a symlinked attachment root', async () => {
        const key = tokenToKey(integrationToken);
        const namespaceDir = join(dataDir, key);
        const outsideDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-outside-'));
        const outsideFile = join(outsideDir, 'private.bin');
        mkdirSync(namespaceDir, { recursive: true });
        writeFileSync(outsideFile, 'private');
        symlinkSync(outsideDir, join(namespaceDir, 'attachments'), 'dir');

        try {
            const gcResponse = await fetch(`${baseUrl}/v1/attachments/orphans`, {
                method: 'POST',
                headers: authHeaders,
            });

            expect(gcResponse.status).toBe(500);
            const gcBody = await gcResponse.json();
            expect(gcBody.ok).toBe(false);
            expect(gcBody.deleted).toBe(0);
            expect(gcBody.errors).toContain('attachment root is not a normal directory');
            expect(existsSync(outsideFile)).toBe(true);
        } finally {
            rmSync(outsideDir, { recursive: true, force: true });
        }
    });

    test('rejects attachment uploads with blocked executable content types', async () => {
        const putResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.exe`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/x-msdownload; charset=binary',
            },
            body: new Uint8Array([1, 2, 3]),
        });
        expect(putResponse.status).toBe(400);
        expect((await putResponse.json()).error).toBe('Blocked attachment content type: application/x-msdownload');

        const getResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.exe`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(404);
    });

    test('rejects unauthenticated attachment uploads before writing files', async () => {
        const putResponse = await fetch(`${baseUrl}/v1/attachments/folder/unauth.bin`, {
            method: 'PUT',
            headers: {
                'content-type': 'application/octet-stream',
            },
            body: new TextEncoder().encode('unauthenticated-bytes'),
        });

        expect(putResponse.status).toBe(401);
        expect(readdirSync(dataDir)).toEqual([]);
    });

    test('rejects attachment uploads with executable file signatures even when content-type is benign', async () => {
        const putResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.png`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'image/png',
            },
            body: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
        });
        expect(putResponse.status).toBe(400);
        expect((await putResponse.json()).error).toBe('Blocked executable attachment signature: windows-pe');

        const getResponse = await fetch(`${baseUrl}/v1/attachments/folder/file.png`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(404);
    });

    test('rejects attachment uploads when target path is a symlink', async () => {
        const token = integrationToken;
        const key = tokenToKey(token);
        const attachmentDir = join(dataDir, key, 'attachments', 'folder');
        mkdirSync(attachmentDir, { recursive: true });

        const outsideDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-outside-'));
        const outsideFile = join(outsideDir, 'outside.bin');
        writeFileSync(outsideFile, 'original');
        const symlinkPath = join(attachmentDir, 'link.bin');
        symlinkSync(outsideFile, symlinkPath);

        const putResponse = await fetch(`${baseUrl}/v1/attachments/folder/link.bin`, {
            method: 'PUT',
            headers: authHeaders,
            body: new TextEncoder().encode('attacker-data'),
        });
        expect(putResponse.status).toBe(400);
        expect(readFileSync(outsideFile, 'utf8')).toBe('original');

        rmSync(outsideDir, { recursive: true, force: true });
    });

    test('rejects attachment uploads when parent directory is a symlink', async () => {
        const token = integrationToken;
        const key = tokenToKey(token);
        const attachmentRoot = join(dataDir, key, 'attachments');
        mkdirSync(attachmentRoot, { recursive: true });

        const outsideDir = mkdtempSync(join(tmpdir(), 'mindwtr-cloud-outside-parent-'));
        const symlinkedParent = join(attachmentRoot, 'folder');
        symlinkSync(outsideDir, symlinkedParent);

        const putResponse = await fetch(`${baseUrl}/v1/attachments/folder/nested/file.bin`, {
            method: 'PUT',
            headers: authHeaders,
            body: new TextEncoder().encode('attacker-data'),
        });

        expect(putResponse.status).toBe(400);
        expect(existsSync(join(outsideDir, 'file.bin'))).toBe(false);
        expect(existsSync(join(outsideDir, 'nested'))).toBe(false);

        rmSync(outsideDir, { recursive: true, force: true });
    });

    test('serializes concurrent task writes without dropping records', async () => {
        const requests: Array<Promise<Response>> = [];
        for (let i = 0; i < 20; i += 1) {
            requests.push(fetch(`${baseUrl}/v1/tasks`, {
                method: 'POST',
                headers: {
                    ...authHeaders,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ title: `Task ${i}` }),
            }));
        }
        const responses = await Promise.all(requests);
        const createdIds = new Set<string>();
        for (const response of responses) {
            expect(response.status).toBe(201);
            const createdJson = await response.json();
            createdIds.add(String(createdJson.task?.id || ''));
        }
        expect(createdIds.size).toBe(20);

        const tasksResponse = await fetch(`${baseUrl}/v1/tasks?all=1`, {
            headers: authHeaders,
        });
        expect(tasksResponse.status).toBe(200);
        const tasksJson = await tasksResponse.json();
        const taskIds = new Set((tasksJson.tasks as Array<{ id: string }>).map((task) => task.id));
        for (const id of createdIds) {
            expect(taskIds.has(id)).toBe(true);
        }
    });

    test('serializes concurrent /v1/data merges without dropping records', async () => {
        const iso = '2026-01-01T00:00:00.000Z';
        const requests: Array<Promise<Response>> = [];
        for (let i = 0; i < 20; i += 1) {
            requests.push(fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: {
                    ...authHeaders,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    tasks: [{
                        id: `data-task-${i}`,
                        title: `Data Task ${i}`,
                        status: 'inbox',
                        createdAt: iso,
                        updatedAt: iso,
                    }],
                    projects: [],
                    sections: [],
                    areas: [],
                    settings: {},
                }),
            }));
        }

        const responses = await Promise.all(requests);
        for (const response of responses) {
            expect(response.status).toBe(200);
        }

        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const data = await getResponse.json();
        const taskIds = new Set((data.tasks as Array<{ id: string }>).map((task) => task.id));
        for (let i = 0; i < 20; i += 1) {
            expect(taskIds.has(`data-task-${i}`)).toBe(true);
        }
    });

    test('serializes concurrent /v1/data read-merge-write cycles against existing data', async () => {
        const iso = '2026-01-01T00:00:00.000Z';
        const key = tokenToKey(integrationToken);
        writeFileSync(join(dataDir, `${key}.json`), JSON.stringify({
            tasks: [makeTestTask({
                id: 'seed-task',
                title: 'Seed Task',
                rev: 1,
                revBy: 'seed-device',
                createdAt: iso,
                updatedAt: iso,
            })],
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        }));

        const putTask = (id: string, title: string) => fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [makeTestTask({
                    id,
                    title,
                    rev: 2,
                    revBy: id,
                    createdAt: iso,
                    updatedAt: '2026-01-01T00:01:00.000Z',
                })],
                projects: [],
                sections: [],
                areas: [],
                settings: {},
            }),
        });

        const responses = await Promise.all([
            putTask('client-a-task', 'Client A Task'),
            putTask('client-b-task', 'Client B Task'),
        ]);

        for (const response of responses) {
            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.ok).toBe(true);
            expect(body.stats).toBeTruthy();
        }

        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const data = await getResponse.json();
        const taskIds = new Set((data.tasks as Array<{ id: string }>).map((task) => task.id));
        expect(taskIds.has('seed-task')).toBe(true);
        expect(taskIds.has('client-a-task')).toBe(true);
        expect(taskIds.has('client-b-task')).toBe(true);
    });

    test('uses server timestamps for server-side merge repairs', async () => {
        const deletedProjectAt = '2026-01-01T00:00:00.000Z';
        const sectionAt = '2026-01-02T00:00:00.000Z';
        const key = tokenToKey(integrationToken);
        writeFileSync(join(dataDir, `${key}.json`), JSON.stringify({
            tasks: [],
            projects: [{
                id: 'project-deleted',
                title: 'Deleted project',
                status: 'active',
                createdAt: deletedProjectAt,
                updatedAt: deletedProjectAt,
                deletedAt: deletedProjectAt,
            }],
            sections: [],
            areas: [],
            settings: {},
        }));

        const startedAt = Date.now();
        const putSection = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [],
                projects: [{
                    id: 'project-deleted',
                    title: 'Deleted project before delete',
                    status: 'active',
                    createdAt: '2025-12-31T00:00:00.000Z',
                    updatedAt: '2025-12-31T00:00:00.000Z',
                }],
                sections: [{
                    id: 'section-stale',
                    projectId: 'project-deleted',
                    title: 'Stale section',
                    order: 0,
                    createdAt: sectionAt,
                    updatedAt: sectionAt,
                }],
                areas: [],
                settings: {},
            }),
        });
        expect(putSection.status).toBe(200);

        const getResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(getResponse.status).toBe(200);
        const body = await getResponse.json();
        const section = (body.sections as Array<{ id: string; deletedAt?: string; updatedAt: string }>).find((item) => item.id === 'section-stale');
        const repairedAt = Date.parse(section?.updatedAt ?? '');
        expect(Number.isFinite(repairedAt)).toBe(true);
        expect(section?.deletedAt).toBe(section?.updatedAt);
        expect(section?.updatedAt).not.toBe(sectionAt);
        expect(repairedAt).toBeGreaterThanOrEqual(startedAt);
        expect(repairedAt).toBeLessThanOrEqual(Date.now() + 1000);
    });

    test('clamps adversarial future payload timestamps for server-side repairs', async () => {
        const deletedProjectAt = '2026-01-01T00:00:00.000Z';
        const futureSectionAt = '2099-01-01T00:00:00.000Z';
        const key = tokenToKey(integrationToken);
        writeFileSync(join(dataDir, `${key}.json`), JSON.stringify({
            tasks: [],
            projects: [{
                id: 'project-deleted',
                title: 'Deleted project',
                status: 'active',
                createdAt: deletedProjectAt,
                updatedAt: deletedProjectAt,
                deletedAt: deletedProjectAt,
            }],
            sections: [],
            areas: [],
            settings: {},
        }));

        const startedAt = Date.now();
        const putSection = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                tasks: [],
                projects: [{
                    id: 'project-deleted',
                    title: 'Deleted project before delete',
                    status: 'active',
                    createdAt: '2025-12-31T00:00:00.000Z',
                    updatedAt: '2025-12-31T00:00:00.000Z',
                }],
                sections: [{
                    id: 'section-future',
                    projectId: 'project-deleted',
                    title: 'Future section',
                    order: 0,
                    createdAt: futureSectionAt,
                    updatedAt: futureSectionAt,
                }],
                areas: [],
                settings: {},
            }),
        });
        expect(putSection.status).toBe(200);

        const getResponse = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(getResponse.status).toBe(200);
        const body = await getResponse.json();
        const section = (body.sections as Array<{ id: string; deletedAt?: string; updatedAt: string }>).find((item) => item.id === 'section-future');
        const repairedAt = Date.parse(section?.updatedAt ?? '');
        expect(Number.isFinite(repairedAt)).toBe(true);
        expect(section?.deletedAt).toBe(section?.updatedAt);
        expect(section?.updatedAt).not.toBe(futureSectionAt);
        expect(repairedAt).toBeGreaterThanOrEqual(startedAt);
        expect(repairedAt).toBeLessThanOrEqual(Date.now() + 1000);
    });

    test('serializes concurrent /v1/data edits to the same task with record-level merge rules', async () => {
        const base = {
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };
        const taskA = {
            id: 'shared-task',
            title: 'foo',
            status: 'inbox',
            rev: 2,
            revBy: 'client-a',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:01:00.000Z',
        };
        const taskB = {
            id: 'shared-task',
            title: 'bar',
            status: 'inbox',
            rev: 3,
            revBy: 'client-b',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:02:00.000Z',
        };

        const responses = await Promise.all([taskA, taskB].map((task) =>
            fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: {
                    ...authHeaders,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    ...base,
                    tasks: [task],
                }),
            })
        ));

        for (const response of responses) {
            expect(response.status).toBe(200);
        }

        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const data = await getResponse.json();
        const task = (data.tasks as Array<{ id: string; title: string; rev?: number; revBy?: string }>).find(
            (candidate) => candidate.id === 'shared-task'
        );
        expect(task?.title).toBe('bar');
        expect(task?.rev).toBe(3);
        expect(task?.revBy).toBe('client-b');
    });

    test('merges /v1/data payload with existing server state', async () => {
        const base = {
            projects: [],
            sections: [],
            areas: [],
            settings: {},
        };
        const taskA = {
            id: 'task-a',
            title: 'Task A',
            status: 'inbox',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        };
        const taskB = {
            id: 'task-b',
            title: 'Task B',
            status: 'inbox',
            createdAt: '2026-01-01T00:01:00.000Z',
            updatedAt: '2026-01-01T00:01:00.000Z',
        };

        const firstPut = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                ...base,
                tasks: [taskA],
            }),
        });
        expect(firstPut.status).toBe(200);
        const firstPutBody = await firstPut.json();
        expect(firstPutBody.ok).toBe(true);
        expect(firstPutBody.stats.tasks.localTotal).toBe(0);
        expect(firstPutBody.stats.tasks.incomingTotal).toBe(1);
        expect(firstPutBody.stats.tasks.incomingOnly).toBe(1);
        expect(firstPutBody.stats.tasks.mergedTotal).toBe(1);
        expect(firstPutBody.stats.tasks.conflicts).toBe(0);
        expect(firstPutBody.clockSkewWarning).toBeNull();

        const secondPut = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                ...base,
                tasks: [taskB],
            }),
        });
        expect(secondPut.status).toBe(200);
        const secondPutBody = await secondPut.json();
        expect(secondPutBody.ok).toBe(true);
        expect(secondPutBody.stats.tasks.localTotal).toBe(1);
        expect(secondPutBody.stats.tasks.incomingTotal).toBe(1);
        expect(secondPutBody.stats.tasks.localOnly).toBe(1);
        expect(secondPutBody.stats.tasks.incomingOnly).toBe(1);
        expect(secondPutBody.stats.tasks.mergedTotal).toBe(2);
        expect(secondPutBody.stats.tasks.conflicts).toBe(0);

        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const body = await getResponse.json();
        const taskIds = new Set((body.tasks as Array<{ id: string }>).map((task) => task.id));
        expect(taskIds.has(taskA.id)).toBe(true);
        expect(taskIds.has(taskB.id)).toBe(true);
    });

    test('rejects /v1/data merge when existing on-disk state is invalid', async () => {
        const key = tokenToKey(integrationToken);
        const filePath = join(dataDir, `${key}.json`);
        writeFileSync(filePath, JSON.stringify({
            tasks: [],
            projects: [{ id: 'broken-project', title: 'Broken project', status: 'active', createdAt: '2026-01-01T00:00:00.000Z' }],
            sections: [],
            areas: [],
            settings: {},
        }));
        const captured: string[] = [];
        const stdoutSpy = spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
            captured.push(String(chunk));
            return true;
        });

        try {
            const response = await fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: {
                    ...authHeaders,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    tasks: [{
                        id: 'valid-task',
                        title: 'Valid task',
                        status: 'inbox',
                        createdAt: '2026-01-01T00:00:00.000Z',
                        updatedAt: '2026-01-01T00:00:00.000Z',
                    }],
                    projects: [],
                    sections: [],
                    areas: [],
                    settings: {},
                }),
            });

            expect(response.status).toBe(500);
            const body = await response.json();

            expect(body.error).toBe(
                'Stored data failed validation: Invalid data: project createdAt/updatedAt must be valid ISO timestamps',
            );
            expect(body.error).not.toContain('broken-project');

            const serializedLogs = captured.join('');
            expect(serializedLogs).toContain('"failureClass":"validation"');
            expect(serializedLogs).toContain('"failureCode":"stored_data_invalid"');
            expect(serializedLogs).not.toContain(key);
            expect(serializedLogs).not.toContain(filePath);
            expect(serializedLogs).not.toContain('broken-project');
            expect(serializedLogs).not.toContain('createdAt/updatedAt');
        } finally {
            stdoutSpy.mockRestore();
        }

        const persisted = JSON.parse(readFileSync(filePath, 'utf8'));
        expect((persisted.tasks as Array<{ id: string }>).some((task) => task.id === 'valid-task')).toBe(false);
        expect((persisted.projects as Array<{ id: string }>).some((project) => project.id === 'broken-project')).toBe(true);
    });

    test('PUT /v1/data rejects blank area and section ids and blank area names so stored data stays readable', async () => {
        const iso = '2026-01-01T00:00:00.000Z';
        const project = { id: 'blank-id-project', title: 'Project', status: 'active', createdAt: iso, updatedAt: iso };
        const area = { id: 'blank-id-area', name: 'Area', createdAt: iso, updatedAt: iso };
        const section = { id: 'blank-id-section', projectId: project.id, title: 'Section', createdAt: iso, updatedAt: iso };
        const payloads = [
            { areas: [{ ...area, id: '' }], sections: [] },
            { areas: [{ ...area, id: '   ' }], sections: [] },
            { areas: [{ ...area, name: '' }], sections: [] },
            { areas: [{ ...area, name: '  ' }], sections: [] },
            { areas: [], sections: [{ ...section, id: '' }] },
            { areas: [], sections: [{ ...section, id: ' ' }] },
        ];
        for (const payload of payloads) {
            const response = await fetch(`${baseUrl}/v1/data`, {
                method: 'PUT',
                headers: { ...authHeaders, 'content-type': 'application/json' },
                body: JSON.stringify({ tasks: [], projects: [project], settings: {}, ...payload }),
            });
            expect(response.status).toBe(400);
        }
        const loaded = await fetch(`${baseUrl}/v1/data`, { headers: authHeaders });
        expect(loaded.status).toBe(200);
        expect(parseSyncDocument(await loaded.json(), 'remote').ok).toBe(true);
    });

    test('keeps a nearby legacy delete during /v1/data merge', async () => {
        const base = { projects: [], sections: [], areas: [], settings: {} };
        const recentBaseMs = Date.now() - 24 * 60 * 60 * 1000;
        const recentAt = (offsetMs: number) => new Date(recentBaseMs + offsetMs).toISOString();
        const taskId = 'merge-race-live-wins';

        const seed = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                ...base,
                tasks: [{
                    id: taskId,
                    title: 'Live task',
                    status: 'inbox',
                    createdAt: recentAt(0),
                    updatedAt: recentAt(100),
                }],
            }),
        });
        expect(seed.status).toBe(200);

        const staleDelete = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                ...base,
                tasks: [{
                    id: taskId,
                    title: 'Live task',
                    status: 'inbox',
                    createdAt: recentAt(0),
                    updatedAt: recentAt(0),
                    deletedAt: recentAt(0),
                }],
            }),
        });
        expect(staleDelete.status).toBe(200);

        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const body = await getResponse.json();
        const mergedTask = (body.tasks as Array<{ id: string; updatedAt: string; deletedAt?: string }>).find((task) => task.id === taskId);
        expect(mergedTask).toBeTruthy();
        expect(mergedTask?.deletedAt).toBe(recentAt(0));
        expect(mergedTask?.updatedAt).toBe(recentAt(0));
    });

    test('keeps a slightly newer legacy delete during /v1/data merge', async () => {
        const base = { projects: [], sections: [], areas: [], settings: {} };
        const recentBaseMs = Date.now() - 24 * 60 * 60 * 1000;
        const recentAt = (offsetMs: number) => new Date(recentBaseMs + offsetMs).toISOString();
        const taskId = 'merge-race-delete-wins';

        const seed = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                ...base,
                tasks: [{
                    id: taskId,
                    title: 'Task deleted later',
                    status: 'inbox',
                    createdAt: recentAt(0),
                    updatedAt: recentAt(100),
                    deletedAt: recentAt(100),
                }],
            }),
        });
        expect(seed.status).toBe(200);

        const staleLiveUpdate = await fetch(`${baseUrl}/v1/data`, {
            method: 'PUT',
            headers: {
                ...authHeaders,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                ...base,
                tasks: [{
                    id: taskId,
                    title: 'Task deleted later',
                    status: 'inbox',
                    createdAt: recentAt(0),
                    updatedAt: recentAt(0),
                }],
            }),
        });
        expect(staleLiveUpdate.status).toBe(200);

        const getResponse = await fetch(`${baseUrl}/v1/data`, {
            headers: authHeaders,
        });
        expect(getResponse.status).toBe(200);
        const body = await getResponse.json();
        const mergedTask = (body.tasks as Array<{ id: string; updatedAt: string; deletedAt?: string }>).find((task) => task.id === taskId);
        expect(mergedTask).toBeTruthy();
        expect(mergedTask?.deletedAt).toBe(recentAt(100));
        expect(mergedTask?.updatedAt).toBe(recentAt(100));
    });
});
