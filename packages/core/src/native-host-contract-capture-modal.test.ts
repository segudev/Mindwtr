import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CaptureModalCopilotSuggestion, CaptureModalParams } from './capture-modal-model';
import { configureDateFormatting } from './date';
import { openScreenHost, openSqliteHost, requestId, restartScreenHost, value } from './screen-parity.replay';
import { requestRowId } from './native-request-receipts';
import { flushPendingSave, resetForTests, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task } from './types';


type Action =
    | ['type', string] | ['description', string] | ['help'] | ['save'] | ['saveAndEdit'] | ['cancel'] | ['back']
    | ['confirmBulk'] | ['cancelBulk'] | ['applyCopilot', string] | ['applyAllCopilot'] | ['refuseWrites', boolean];
type Scenario = {
    name: string;
    params: CaptureModalParams;
    settings: string;
    canGoBack: boolean;
    suggestions?: Record<string, CaptureModalCopilotSuggestion>;
    actions: Action[];
};
type Fixture = {
    now: string;
    timeZone: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: Scenario[];
};

const fixture = JSON.parse(readFileSync(new URL('./capture-modal.seed.json', import.meta.url), 'utf8')) as Fixture;


const withLocalAIEndpoint = (settings: AppSettings): AppSettings => (
    settings.ai?.enabled ? { ...settings, ai: { ...settings.ai, baseUrl: 'http://127.0.0.1:11434/v1' } } : settings
);


const linkParams: CaptureModalParams = {
    initialValue: 'Plan%20trip',
    initialProps: encodeURIComponent(JSON.stringify({ description: 'Book flights', tags: ['#travel'] })),
    project: 'Shopping',
};

describe('native host contract: the capture confirmation screen', () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
        process.env.TZ = fixture.timeZone;
    });
    afterAll(() => {
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });
    afterEach(async () => {
        vi.useRealTimers();
        configureDateFormatting();
        await flushPendingSave();
        resetForTests();
    });

    const data = { tasks: fixture.tasks, projects: fixture.projects, areas: fixture.areas, settings: fixture.settings.ai };
    const storeData = () => {
        const state = useTaskStore.getState();
        return [state._allTasks, state._allProjects, state._allSections, state._allAreas, state._allPeople, state.settings];
    };

    const afterRestart = async <T,>(run: (host: Awaited<ReturnType<typeof restartScreenHost>>) => Promise<T> | T) => {
        const host = await restartScreenHost();
        const before = storeData();
        const result = await run(host);
        return { result, wrote: storeData().some((entry, index) => entry !== before[index]) };
    };

    it('reads the same screen after a restart and writes nothing: open, view, edit and discard', async () => {
        const log: unknown[][] = [];
        const host = await openScreenHost({ data, record: { addTask: 2, addTasks: 1, addProject: 1 }, log });
        const opened = value(host.openCaptureModal({ params: linkParams }));
        expect(opened.draft).toEqual({ text: 'Plan trip', description: 'Book flights', showHelp: false, suggestion: null, applied: { tags: [] }, failed: false,
            initialDestination: { kind: 'none' } });
        const help = value(host.editCaptureModal({ params: linkParams, draft: opened.draft, edit: opened.view.help.edit }));
        const discarded = value(host.discardCaptureModal({ params: linkParams }));
        expect(discarded).toEqual({ close: { returnTo: null, returnToPreviousApp: false } });

        const replayed = await afterRestart(async (restarted) => [
            value(restarted.openCaptureModal({ params: linkParams })),
            value(restarted.getCaptureModalView({ params: linkParams, draft: opened.draft })),
            value(restarted.editCaptureModal({ params: linkParams, draft: opened.draft, edit: opened.view.help.edit })),
            value(restarted.discardCaptureModal({ params: linkParams })),
        ]);

        const unrevised = (value: unknown) => JSON.parse(JSON.stringify(value, (key, entry) => (key === 'revision' ? undefined : entry)));
        expect(replayed.wrote).toBe(false);
        expect(unrevised(replayed.result)).toEqual(unrevised([opened, opened.view, help, discarded]));
        expect(log).toEqual([]);
    });

    it("names the project a project's + opened the screen from, so the host opens it again on close, also after a restart", async () => {
        const fromProject = (projectId: string): CaptureModalParams => ({
            initialProps: JSON.stringify({ projectId, status: 'next' }),
            returnTo: `/projects-screen?projectId=${encodeURIComponent(projectId)}`,
        });
        const host = await openScreenHost({ data, record: { addTask: 2 }, log: [] });
        const params = fromProject('p-launch');
        const opened = value(host.openCaptureModal({ params }));
        expect(value(host.discardCaptureModal({ params }))).toEqual({ close: { returnTo: params.returnTo, returnToPreviousApp: false, returnToProjectId: 'p-launch' } });

        const restarted = await restartScreenHost();
        const saved = value(await restarted.submitCaptureModal({ params, draft: { ...opened.draft, text: 'Order parts' }, captureId: requestId() }));
        expect(saved).toMatchObject({ kind: 'saved', projectId: 'p-launch', next: 'close', close: { returnToProjectId: 'p-launch' } });
        expect(useTaskStore.getState()._tasksById.get((saved as { taskId: string }).taskId)).toMatchObject({ title: 'Order parts', projectId: 'p-launch', status: 'next' });

        expect(value(await restarted.submitCaptureModal({ params, draft: { ...opened.draft, text: 'Call shop' }, captureId: requestId(), openAfterSave: true })))
            .toMatchObject({ next: 'openInProject', projectId: 'p-launch' });

        expect(value(restarted.discardCaptureModal({ params: fromProject('p-gone') })).close).toEqual({ returnTo: '/projects-screen?projectId=p-gone', returnToPreviousApp: false });
        expect(value(restarted.discardCaptureModal({ params: linkParams })).close).toEqual({ returnTo: null, returnToPreviousApp: false });
    });

    it('saves under the capture UUID; a retry, or a replay after a restart, writes nothing more', async () => {
        const log: unknown[][] = [];
        const host = await openScreenHost({ data, record: { addTask: 2, addProject: 1 }, log });
        const { draft } = value(host.openCaptureModal({ params: linkParams }));
        const input = { params: linkParams, draft, captureId: requestId() };
        const saved = value(await host.submitCaptureModal(input));
        expect(saved).toEqual({
            kind: 'saved', taskId: input.captureId, projectId: expect.any(String), next: 'close',
            close: { returnTo: null, returnToPreviousApp: false },
        });
        expect(log.map(([name]) => name)).toEqual(['addProject', 'addTask']);
        expect(value(await host.submitCaptureModal(input))).toEqual(saved);

        const replayed = await afterRestart((restarted) => restarted.submitCaptureModal(input));
        expect(replayed).toEqual({ result: { ok: true, value: saved }, wrote: false });
        expect(log).toHaveLength(2);
        const task = useTaskStore.getState()._allTasks.find((entry) => entry.id === input.captureId);
        expect(task).toMatchObject({ title: 'Plan trip', description: 'Book flights', tags: ['#travel'] });
        expect(useTaskStore.getState()._allProjects.filter((project) => project.title === 'Shopping')).toHaveLength(1);


        const other = await afterRestart((restarted) => restarted.submitCaptureModal({ ...input, draft: { ...draft, text: 'Plan a different trip' } }));
        expect(other).toMatchObject({ result: { ok: false, error: { code: 'INVALID_INPUT' } }, wrote: false });
    });


    it('without a receipt on disk, a reused capture UUID answers saved only for the draft that made its task', async () => {

        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(fixture.now));
        const host = await openScreenHost({ data, record: {}, log: [] });
        const { draft } = value(host.openCaptureModal({ params: linkParams }));
        const input = { params: linkParams, draft: { ...draft, text: 'Plan trip /start:tomorrow %Ann' }, captureId: requestId() };
        const saved = value(await host.submitCaptureModal(input));
        expect(await afterRestart((restarted) => restarted.submitCaptureModal(input))).toEqual({ result: { ok: true, value: saved }, wrote: false });
        const changed = [
            { ...input.draft, description: 'Book hotels' },
            { ...input.draft, applied: { tags: [], timeEstimate: '30min' as const } },
            { ...input.draft, text: 'Plan trip /start:friday %Ann' },
            { ...input.draft, text: 'Plan trip /start:tomorrow %Bob' },
        ];
        for (const other of changed) {
            expect(await afterRestart((restarted) => restarted.submitCaptureModal({ ...input, draft: other })))
                .toMatchObject({ result: { ok: false, error: { code: 'INVALID_INPUT' } }, wrote: false });
        }
    });

    it('finishes a save that failed to persist on retry, without a second task', async () => {
        let failSave = false;
        const log: unknown[][] = [];
        const host = await openScreenHost({
            data, record: { addTask: 2 }, log,
            saveData: async () => {
                if (failSave) throw new Error('disk unavailable');
            },
        });
        const { draft } = value(host.openCaptureModal({ params: { initialValue: 'Water%20plants' } }));
        const input = { params: { initialValue: 'Water%20plants' }, draft, captureId: requestId() };
        failSave = true;
        expect(await host.submitCaptureModal(input)).toMatchObject({ ok: false, error: { code: 'SAVE_FAILED' } });
        failSave = false;
        expect(value(await host.submitCaptureModal(input))).toMatchObject({ kind: 'saved', taskId: input.captureId });
        expect(log).toHaveLength(1);
        expect(useTaskStore.getState()._allTasks.filter((task) => task.title === 'Water plants')).toHaveLength(1);
    });

    it('creates one task per line under their UUIDs; a retry after a restart writes what did not land, once', async () => {
        let refuse = true;
        const log: unknown[][] = [];
        const host = await openScreenHost({
            data, record: { addTasks: 1, addProject: 1 }, log,
            intercept: (name) => (refuse && name === 'addTasks' ? Promise.resolve({ success: false, error: 'Disk full' }) : undefined),
        });
        const params = { initialValue: 'Buy%20eggs%0ACall%20plumber%20%2BPlumbing', origin: 'system' };
        const { draft } = value(host.openCaptureModal({ params }));
        const asked = value(await host.submitCaptureModal({ params, draft, captureId: requestId() }));
        expect(asked).toEqual({
            kind: 'confirmLines', lineCount: 2,
            confirm: { title: 'Create 2 tasks?', message: 'Buy eggs\nCall plumber +Plumbing', confirmLabel: 'Create tasks', cancelLabel: 'Cancel' },
        });
        const input = { params, draft, captureIds: [requestId(), requestId()] };

        expect(await host.submitCaptureModalLines(input)).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
        expect(log.map(([name]) => name)).toEqual(['addProject', 'addTasks']);

        refuse = false;
        log.length = 0;
        const retried = await afterRestart((restarted) => restarted.submitCaptureModalLines(input));
        const saved = { kind: 'saved', taskIds: input.captureIds, close: { returnTo: null, returnToPreviousApp: true } };
        expect(retried).toEqual({ result: { ok: true, value: saved }, wrote: true });
        expect(log.map(([name]) => name)).toEqual(['addTasks']);

        const replayed = await afterRestart((restarted) => restarted.submitCaptureModalLines(input));
        expect(replayed).toEqual({ result: { ok: true, value: saved }, wrote: false });
        const state = useTaskStore.getState();
        expect(input.captureIds.map((id) => state._allTasks.find((task) => task.id === id)?.title)).toEqual(['Buy eggs', 'Call plumber']);
        expect(state._allProjects.filter((project) => project.title === 'Plumbing')).toHaveLength(1);
    });

    it('refuses an unreadable date command before any write; the UUIDs stay free', async () => {
        const log: unknown[][] = [];
        const host = await openScreenHost({ data, record: { addTask: 2, addTasks: 1, addProject: 1 }, log });
        const params = {};
        const { draft } = value(host.openCaptureModal({ params }));
        const captureId = requestId();
        const refused = value(await host.submitCaptureModal({ params, draft: { ...draft, text: 'Pay rent /due:whenever' }, captureId }));
        expect(refused).toEqual({
            kind: 'refused',
            notice: { tone: 'warning', title: 'Notice', message: 'Invalid date command: /due:whenever', durationMs: 4200 },
        });
        const ids = [requestId(), requestId()];
        const lines = { params, draft: { ...draft, text: 'Plan beds +Garden plan\nPay rent /due:whenever' }, captureIds: ids };
        expect(value(await host.submitCaptureModalLines(lines))).toMatchObject({ kind: 'refused' });
        expect(log).toEqual([]);
        expect(value(await host.submitCaptureModal({ params, draft: { ...draft, text: 'Pay rent /due:friday' }, captureId }))).toMatchObject({ kind: 'saved', taskId: captureId });
        expect(value(await host.submitCaptureModalLines({ ...lines, draft: { ...draft, text: 'Plan beds\nPay rent' } }))).toMatchObject({ kind: 'saved', taskIds: ids });
    });

    it.each([
        [{ areaId: 'a-work' }, 'a-work'],
        [{}, '<undefined>'],
    ])('files a capture in the active area filter %j when new tasks follow it (#1460)', async (filters, areaId) => {
        const log: unknown[][] = [];
        const settings = { ...fixture.settings.ai, gtd: { ...fixture.settings.ai.gtd, defaultAreaMode: 'active' as const }, filters };
        const host = await openScreenHost({ data: { ...data, settings }, record: { addTask: 2 }, log });
        const params = { initialValue: 'Call plumber' };
        const opened = value(host.openCaptureModal({ params }));
        value(await host.submitCaptureModal({ params, draft: opened.draft, captureId: requestId() }));
        expect(log).toEqual([['addTask', 'Call plumber', { status: 'inbox', areaId }]]);
    });

    it('leaves shared files out, and checks what the host sends', async () => {
        const log: unknown[][] = [];
        const host = await openScreenHost({ data, record: { addTask: 2 }, log });
        const params = {
            initialValue: 'Receipt',
            initialProps: encodeURIComponent(JSON.stringify({
                attachments: [{ id: 'a1', kind: 'file', title: 'Receipt.pdf', uri: 'file:///data/mindwtr/attachments/a1.pdf', createdAt: fixture.now }],
            })),
        };
        const opened = value(host.openCaptureModal({ params }));
        expect(opened.view.attachments).toBeNull();
        value(await host.submitCaptureModal({ params, draft: opened.draft, captureId: requestId() }));
        expect(log).toEqual([['addTask', 'Receipt', { status: 'inbox', areaId: '<undefined>' }]]);

        const { draft } = opened;
        const invalid = [
            host.openCaptureModal({ params: { unknown: 'x' } as never }),
            host.getCaptureModalView({ params, draft: { ...draft, extra: true } as never }),
            host.getCaptureModalView({ params, draft: { ...draft, applied: { tags: [], timeEstimate: 'forever' } } as never }),
            host.editCaptureModal({ params, draft, edit: { type: 'applyCopilot', parts: [{ kind: 'tag', value: '#never-suggested' }] } }),
            host.editCaptureModal({ params, draft, edit: { type: 'rename' } as never }),
        ];
        expect(invalid.map((result) => (result.ok ? 'ok' : result.error.code))).toEqual(Array(5).fill('INVALID_INPUT'));
    });


    it('asks the AI as React Native does: never for a provider that needs a key this host does not hold', async () => {
        const params = { initialValue: 'Call%20the%20bank' };
        const keyed = await openScreenHost({ data, record: {}, log: [] });
        const opened = value(keyed.openCaptureModal({ params }));
        expect(opened.view.copilot.request).toBeNull();
        const answered = value(keyed.editCaptureModal({ params, draft: opened.draft, edit: { type: 'setSuggestion', title: 'Call the bank', suggestion: { tags: ['#finance'] } } }));
        expect(answered.draft.suggestion).toBeNull();


        const local = await openScreenHost({ data: { ...data, settings: withLocalAIEndpoint(data.settings) }, record: {}, log: [] });
        expect(value(local.openCaptureModal({ params })).view.copilot.request).toMatchObject({ title: 'Call the bank' });
    });


    it('asks the AI for any provider on a host that binds AI: requestAICopilot checks the key', async () => {
        const params = { initialValue: 'Call%20the%20bank' };
        const ai = {
            platform: { isFossBuild: false },
            storage: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
            secrets: { get: async () => null, set: async () => undefined, delete: async () => undefined },
        };
        const bound = await openScreenHost({ data, record: {}, log: [], bindings: { ai } });
        const { view } = value(bound.openCaptureModal({ params }));
        expect(view.copilot.request).toMatchObject({ title: 'Call the bank' });
        expect(value(await bound.requestAICopilot({ request: view.copilot.request! }))).toEqual({ suggestion: null });
    });

    it('drops an AI answer for a title the field no longer holds', async () => {
        const host = await openScreenHost({ data: { ...data, settings: withLocalAIEndpoint(data.settings) }, record: {}, log: [] });
        const params = { initialValue: 'Call%20the%20bank' };
        const { draft, view } = value(host.openCaptureModal({ params }));
        expect(view.copilot.request).toMatchObject({ title: 'Call the bank', contexts: [], tags: ['#computer', '#finance', '#home office', '#phone', '#work'] });
        const late = value(host.editCaptureModal({ params, draft, edit: { type: 'setSuggestion', title: 'Call the', suggestion: { tags: ['#finance'] } } }));
        expect(late.draft.suggestion).toBeNull();
        const current = value(host.editCaptureModal({ params, draft, edit: { type: 'setSuggestion', title: 'Call the bank', suggestion: { tags: ['#finance'] } } }));
        expect(current.view.copilot.suggested?.parts).toEqual([{ label: '#finance', edit: { type: 'applyCopilot', parts: [{ kind: 'tag', value: '#finance' }] } }]);
    });
});


describe('native host contract: the capture confirmation screen over SQLite', () => {
    let env: Awaited<ReturnType<typeof openSqliteHost>> | null = null;
    const open = async () => {
        env = await openSqliteHost({ tasks: fixture.tasks, projects: fixture.projects, areas: fixture.areas });
        return env;
    };
    afterEach(async () => {
        await env?.close();
        env = null;
    });

    it('a capture UUID reused after process death answers its first reply, and refuses another draft', async () => {
        const env = await open();
        const { draft } = value(env.host.openCaptureModal({ params: linkParams }));
        const input = { params: linkParams, draft, captureId: requestId() };
        const first = await env.host.submitCaptureModal(input);
        expect(first).toMatchObject({ ok: true, value: { kind: 'saved', taskId: input.captureId } });
        expect(await env.receiptIds()).toEqual([input.captureId]);
        expect(await env.replay((restarted) => restarted.submitCaptureModal(input))).toEqual({ result: first, wrote: false, receipts: false });
        expect(await env.replay((restarted) => restarted.submitCaptureModal({ ...input, draft: { ...draft, description: 'Book hotels' } })))
            .toMatchObject({ result: { ok: false, error: { code: 'INVALID_INPUT' } }, wrote: false, receipts: false });
    });


    it('a batch retried after process death under a changed UUID list is refused and writes nothing', async () => {
        const env = await open();
        const params = { initialValue: 'First%0ASecond' };
        const { draft } = value(env.host.openCaptureModal({ params }));
        const [a, b, c] = [requestId(), requestId(), requestId()];
        const first = await env.host.submitCaptureModalLines({ params, draft, captureIds: [a, b] });
        expect(first).toMatchObject({ ok: true, value: { kind: 'saved', taskIds: [a, b] } });
        expect(await env.replay((restarted) => restarted.submitCaptureModalLines({ params, draft, captureIds: [a, b] })))
            .toEqual({ result: first, wrote: false, receipts: false });
        for (const captureIds of [[a, c], [c, b], [b, a]]) {
            expect(await env.replay((restarted) => restarted.submitCaptureModalLines({ params, draft, captureIds })))
                .toMatchObject({ result: { ok: false, error: { code: 'INVALID_INPUT' } }, wrote: false, receipts: false });
        }
        expect(useTaskStore.getState()._allTasks.filter((task) => task.title === 'First' || task.title === 'Second').map((task) => task.id).sort())
            .toEqual([a, b].sort());
    });


    const withTaskWritesRefused = async <T,>(write: () => Promise<T>): Promise<T> => {
        const { addTask, addTasks } = useTaskStore.getState();
        useTaskStore.setState({
            addTask: async () => ({ success: false, error: 'Task store refused' }),
            addTasks: async () => ({ success: false, error: 'Task store refused' }),
        });
        try {
            return await write();
        } finally {
            useTaskStore.setState({ addTask, addTasks });
            await flushPendingSave();
        }
    };
    const store = () => useTaskStore.getState();


    it.each([
        ['a link\'s project param', linkParams, 'shopping'],
        ['a typed +Project', { initialValue: 'Plan%20beds%20%2BGarden' }, 'garden'],
    ] as const)('%s whose project landed and task failed: a replay after a rename files the task there and makes no second project', async (_entry, params, name) => {
        {
            const env = await open();
            const { draft } = value(env.host.openCaptureModal({ params }));
            const input = { params, draft, captureId: requestId() };
            const projectId = requestRowId(input.captureId, `project:${name}`);
            expect(await withTaskWritesRefused(() => env.host.submitCaptureModal(input))).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
            expect(await env.receiptIds()).toEqual([]);
            await store().updateProject(projectId, { title: 'Renamed' });
            await flushPendingSave();
            const replay = await env.replay((restarted) => restarted.submitCaptureModal(input));
            expect(replay.result).toMatchObject({ ok: true, value: { kind: 'saved', taskId: input.captureId, projectId } });
            expect(store()._allProjects.filter((project) => !['p-launch', 'p-home', 'p-old', 'p-gone'].includes(project.id)).map((project) => [project.id, project.title]))
                .toEqual([[projectId, 'Renamed']]);
            expect(store()._tasksById.get(input.captureId)).toMatchObject({ projectId });
            expect(await env.replay((restarted) => restarted.submitCaptureModal(input))).toEqual({ result: replay.result, wrote: false, receipts: false });
        }
    });

    it('a capture whose project was deleted since is refused (STALE_REVISION) and writes nothing', async () => {
        const env = await open();
        const { draft } = value(env.host.openCaptureModal({ params: linkParams }));
        const input = { params: linkParams, draft, captureId: requestId() };
        await withTaskWritesRefused(() => env.host.submitCaptureModal(input));
        await store().deleteProject(requestRowId(input.captureId, 'project:shopping'));
        await flushPendingSave();
        expect(await env.replay((restarted) => restarted.submitCaptureModal(input)))
            .toMatchObject({ result: { ok: false, error: { code: 'STALE_REVISION' } }, wrote: false, receipts: false });
    });

    it('a batch whose project landed and tasks failed: a replay after a rename files every line there', async () => {
        const env = await open();
        const params = { initialValue: 'Buy%20seeds%20%2BGarden%0AWeed%20%2BGarden' };
        const { draft } = value(env.host.openCaptureModal({ params }));
        const input = { params, draft, captureIds: [requestId(), requestId()] };
        const projectId = requestRowId(input.captureIds[0], 'project:garden');
        expect(await withTaskWritesRefused(() => env.host.submitCaptureModalLines(input))).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
        await store().updateProject(projectId, { title: 'Beds' });
        await flushPendingSave();
        const replay = await env.replay((restarted) => restarted.submitCaptureModalLines(input));
        expect(replay.result).toMatchObject({ ok: true, value: { kind: 'saved', taskIds: input.captureIds } });
        expect(input.captureIds.map((id) => store()._tasksById.get(id)?.projectId)).toEqual([projectId, projectId]);
        expect(store()._allProjects.filter((project) => project.title === 'Garden' || project.id === projectId).map((project) => project.title)).toEqual(['Beds']);
    });
});
