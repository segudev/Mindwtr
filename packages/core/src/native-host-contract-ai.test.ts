import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadTranslations } from './i18n/i18n-loader';
import { createNativeHostContract, NATIVE_AI_UNJOURNALED_COMMANDS, type NativeAIHost, type NativeHostResult } from './native-host-contract';
import { readNativeAIExtraBodyInput } from './native-host-contract-ai';
import type { NativeAISettings } from './native-host-contract-ai';
import { NATIVE_UNJOURNALED_COMMANDS } from './native-request-receipts';
import { openSqliteHost } from './screen-parity.replay';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { createTaskDraft } from './task-draft';
import type { Area, AppSettings, Project, Section, Task } from './types';
import { generateUUID } from './uuid';


const device = vi.hoisted(() => ({
    queues: {} as Record<string, unknown[]>,
    calls: [] as unknown[][],

    signals: [] as (AbortSignal | undefined)[],
    modelFetch: null as null | ((url: string, init: RequestInit) => Promise<unknown>),
}));


const answer = async (name: string, fallback: string): Promise<any> => {
    const queue = device.queues[name];
    const next = queue && queue.length > 0 ? queue.shift() : { error: fallback };
    const entry = typeof next === 'function' ? await (next as () => Promise<unknown>)() : next;
    if (entry && typeof entry === 'object' && 'error' in entry) throw new Error(String((entry as { error: string }).error));
    return (entry as { value: unknown }).value;
};

vi.mock('./ai/ai-service', () => ({
    createAIProvider: (config: Record<string, unknown>) => {
        const record = (method: string, input: unknown) => {
            device.calls.push(['ai', method, {
                provider: config.provider, apiKey: config.apiKey, model: config.model, reasoningEffort: config.reasoningEffort,
                thinkingBudget: config.thinkingBudget, timeoutMs: config.timeoutMs, endpoint: config.endpoint,
                extraBodyParams: config.extraBodyParams, language: config.language, onRequestStop: typeof config.onRequestStop,
            }, input]);
            return answer(method, `No ${method} answer queued`);
        };
        const signalled = (method: string) => (input: unknown, options?: { signal?: AbortSignal }) => {
            device.signals.push(options?.signal);
            return record(method, input);
        };
        return {
            predictMetadata: signalled('predictMetadata'),
            clarifyTask: signalled('clarifyTask'),
            breakDownTask: signalled('breakDownTask'),
            analyzeReview: signalled('analyzeReview'),
        };
    },
}));
vi.mock('./ai/model-list', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./ai/model-list')>()),
    fetchProviderModelsCached: async (provider: string, options: { apiKey: string; baseUrl: string; kind: string; fetchImpl?: (url: string, init: RequestInit) => Promise<unknown> }) => {
        device.modelFetch = options.fetchImpl ?? null;
        device.calls.push(['fetchModels', provider, { apiKey: options.apiKey, baseUrl: options.baseUrl, kind: options.kind }]);
        return answer('models', 'offline');
    },
}));

const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (entry === undefined ? '<undefined>' : entry)));
const value = <T,>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value;
};

type Device = { language?: string; foss?: boolean; storage?: Record<string, string>; secrets?: Record<string, string>; queues?: Record<string, unknown[]> };


function createDevice(input: Device, warnings: unknown[][] = []) {
    const storage = new Map(Object.entries(input.storage ?? {}));
    const secrets = new Map(Object.entries(input.secrets ?? {}));
    const log: unknown[][] = [];
    const host: NativeAIHost = {
        platform: { isFossBuild: input.foss ?? false },
        storage: {
            getItem: async (key) => storage.get(key) ?? null,
            setItem: async (key, entry) => { log.push(['setItem', key, entry]); storage.set(key, entry); },
            removeItem: async (key) => { log.push(['removeItem', key]); storage.delete(key); },
        },
        secrets: {
            get: async (key) => secrets.get(key) ?? null,

            set: async (key, entry) => { log.push(['setSecret', key, entry, 'whenUnlockedThisDeviceOnly']); secrets.set(key, entry); },
            delete: async (key) => { log.push(['deleteSecret', key]); secrets.delete(key); },
        },
        log: {
            warn: (message) => { warnings.push(['logWarn', message]); },
            info: () => undefined,
        },
        whisper: {
            preferredModelUri: (modelId) => `file:///whisper/${modelId}.bin`,
            locate: async (modelId) => ({ exists: false, uri: `file:///whisper/${modelId}.bin`, size: 0 }),
        },
    };
    device.queues = Object.fromEntries(Object.entries(input.queues ?? {}).map(([name, entries]) => [name,
        entries.map((entry) => (typeof entry === 'function' ? entry : JSON.parse(JSON.stringify(entry))))]));
    device.calls.length = 0;
    return { host, log, storage, secrets };
}

const writes: unknown[][] = [];
let realActions: Record<string, (...args: any[]) => Promise<any>> | null = null;

async function seed(data: { tasks?: Task[]; projects?: Project[]; sections?: Section[]; areas?: Area[]; settings: AppSettings }) {
    await flushPendingSave();
    resetForTests();
    const state = useTaskStore.getState() as unknown as Record<string, (...args: any[]) => Promise<any>>;
    realActions ??= { updateTask: state.updateTask, batchUpdateTasks: state.batchUpdateTasks, updateSettings: state.updateSettings };
    let stored = JSON.parse(JSON.stringify({ tasks: data.tasks ?? [], projects: data.projects ?? [], sections: data.sections ?? [], areas: data.areas ?? [], people: [], settings: data.settings }));
    setStorageAdapter({ getData: async () => stored, saveData: async (next) => { stored = JSON.parse(JSON.stringify(next)); } });
    useTaskStore.setState({
        ...realActions,
        _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
        settings: {}, error: null, persistenceFailure: null, isLoading: false, editLockCount: 0, lastDataChangeAt: 0,
    } as never);
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    useTaskStore.setState(Object.fromEntries(Object.entries(realActions).map(([name, real]) => [name, async (...args: unknown[]) => {
        writes.push([name, ...(normalize(args) as unknown[])]);
        return real(...args);
    }])) as never);
    writes.length = 0;
}

async function openHost(host: NativeAIHost, language = 'en') {
    const contract = createNativeHostContract({ ai: host });
    value(await contract.setLanguage({ storedLanguage: language, systemLocale: 'en-US' }));
    expect(await contract.activate({ writeSafetyReady: true })).toEqual({ ok: true, value: null });
    return contract;
}


describe('native host contract: AI', () => {
    const strings: Record<string, Record<string, string>> = {};
    const originalTz = process.env.TZ;
    beforeAll(async () => {
        process.env.TZ = 'UTC';
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-09-23T14:00:00.000Z'));
        strings.en = await loadTranslations('en');
        strings.de = await loadTranslations('de');
    });
    afterAll(() => {
        vi.useRealTimers();
        resetForTests();
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });

    it('never journals a command that carries an API key', () => {
        for (const command of NATIVE_AI_UNJOURNALED_COMMANDS) expect(NATIVE_UNJOURNALED_COMMANDS.has(command)).toBe(true);
    });
});


describe('native host contract: AI commands replayed after a restart', () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
        process.env.TZ = 'UTC';
    });
    afterAll(() => {
        resetForTests();
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });

    const openFile = async (settings: AppSettings, input: Device = {}) => {
        const dev = createDevice(input);
        const env = await openSqliteHost({ settings }, undefined, { ai: dev.host });
        return { dev, env };
    };

    it('openAISettings: a landed FOSS correction answers its first reply and writes nothing again', async () => {
        const { dev, env } = await openFile({ ai: { provider: 'gemini', speechToText: { provider: 'openai' } } }, { foss: true });
        try {
            const input = { requestId: generateUUID() };
            value(await env.host.openAISettings(input));
            expect(useTaskStore.getState().settings.ai).toMatchObject({ provider: 'openai-compatible', model: 'llama3.2', speechToText: { provider: 'whisper' } });
            expect(await env.receiptIds()).toEqual([input.requestId]);
            const { result, wrote } = await env.replay((restarted) => restarted.openAISettings(input));
            expect(value(result).assistant.model.value).toBe('llama3.2');
            expect(wrote).toBe(false);
            expect(dev.log.filter((entry) => entry[0] === 'setItem')).toEqual([]);
        } finally {
            await env.close();
        }
    });

    it('setAISetting: a landed change answers its first reply and keeps a later change', async () => {
        const { env } = await openFile({ ai: { enabled: true, provider: 'openai' } });
        try {
            const input = { requestId: generateUUID(), change: { type: 'model' as const, value: 'gpt-5.6' } };
            expect(value(await env.host.setAISetting(input))).toEqual({ changed: true, consent: null, extraBodyDraft: null, toasts: [] });
            await useTaskStore.getState().updateSettings({ ai: { ...useTaskStore.getState().settings.ai, copilotModel: 'fast-one' } });
            await flushPendingSave();
            const { result, wrote } = await env.replay((restarted) => restarted.setAISetting(input));
            expect(value(result)).toEqual({ changed: true, consent: null, extraBodyDraft: null, toasts: [] });
            expect(wrote).toBe(false);
            expect(useTaskStore.getState().settings.ai).toMatchObject({ model: 'gpt-5.6', copilotModel: 'fast-one' });
        } finally {
            await env.close();
        }
    });

    it('setAISetting: without a receipt, a replay finds the target reached and writes nothing', async () => {
        await seed({ settings: { ai: { provider: 'openai' } } });
        const dev = createDevice({});
        const input = { requestId: generateUUID(), change: { type: 'reasoningEffort' as const, value: 'high' as const } };
        value(await (await openHost(dev.host)).setAISetting(input));
        const restarted = await openHost(dev.host);
        const before = useTaskStore.getState().settings;
        expect(value(await restarted.setAISetting(input))).toMatchObject({ changed: false });
        expect(useTaskStore.getState().settings).toBe(before);
    });

    it('setAISetting with consent: records the agreement once, and a replay records and writes nothing again', async () => {
        const { dev, env } = await openFile({ ai: { provider: 'anthropic' } });
        try {
            const change = { type: 'enabled' as const, value: true };
            const asked = value(await env.host.setAISetting({ requestId: generateUUID(), change }));
            expect(asked.changed).toBe(false);
            expect(asked.consent?.message).toContain('Anthropic (Claude)');
            expect(useTaskStore.getState().settings.ai?.enabled).toBeUndefined();
            const agreed = { requestId: generateUUID(), change, consent: true };
            expect(value(await env.host.setAISetting(agreed)).changed).toBe(true);
            expect(dev.storage.get('mindwtr-ai-provider-consent-v1')).toBe('{"anthropic":true}');
            const consentWrites = dev.log.length;
            const { result, wrote } = await env.replay((restarted) => restarted.setAISetting(agreed));
            expect(value(result).changed).toBe(true);
            expect(wrote).toBe(false);
            expect(dev.log.length).toBe(consentWrites);

            await useTaskStore.getState().updateSettings({ ai: { ...useTaskStore.getState().settings.ai, enabled: false } });
            expect(value(await env.host.setAISetting({ requestId: generateUUID(), change })).consent).toBeNull();
        } finally {
            await env.close();
        }
    });

    it('setAIKey: never on disk (no receipt, no key in any receipt), and a replay stores the same key', async () => {
        const { dev, env } = await openFile({ ai: { provider: 'openai' } });
        try {
            value(await env.host.openAISettings({ requestId: generateUUID() }));
            const input = { requestId: generateUUID(), field: 'assistant' as const, provider: 'openai', value: 'sk-secret-000111' };
            expect(value(await env.host.setAIKey(input))).toEqual({ mask: '•'.repeat(16) });
            expect(dev.secrets.get('mindwtr-ai-key_openai')).toBe('sk-secret-000111');

            expect(await env.host.setAIKey({ ...input, value: 'other' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
            const rows = await env.sql<{ request_id: string; method: string; reply: string }>('SELECT request_id, method, reply FROM native_request_receipts');
            expect(rows.map((row) => row.request_id)).not.toContain(input.requestId);
            expect(JSON.stringify(rows)).not.toContain('sk-secret');
            const { result, wrote, receipts } = await env.replay((restarted) => restarted.setAIKey(input));
            expect(value(result)).toEqual({ mask: '•'.repeat(16) });
            expect({ wrote, receipts }).toEqual({ wrote: false, receipts: false });
            expect(dev.secrets.get('mindwtr-ai-key_openai')).toBe('sk-secret-000111');
        } finally {
            await env.close();
        }
    });

    it('setAIEndpoint: never on disk, and a replay finds the URL stored and writes nothing', async () => {
        const { env } = await openFile({ ai: { provider: 'openai-compatible' } });
        try {
            const input = { requestId: generateUUID(), field: 'assistant' as const, value: 'http://ann:pw-1@10.0.0.5:11434/v1' };
            expect(value(await env.host.setAIEndpoint(input))).toEqual({ changed: true });
            expect(useTaskStore.getState().settings.ai?.baseUrl).toBe(input.value);
            const rows = await env.sql<{ request_id: string; method: string; reply: string }>('SELECT request_id, method, reply FROM native_request_receipts');
            expect(JSON.stringify(rows)).not.toContain('pw-1');
            expect(rows.map((row) => row.request_id)).not.toContain(input.requestId);
            const { result, wrote, receipts } = await env.replay((restarted) => restarted.setAIEndpoint(input));
            expect(value(result)).toEqual({ changed: false });
            expect({ wrote, receipts }).toEqual({ wrote: false, receipts: false });

            expect(await env.host.setAIEndpoint({ requestId: generateUUID(), field: 'speech', value: 'http://stt' }))
                .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
        } finally {
            await env.close();
        }
    });

    it('setAISetting: a replayed provider or thinking choice never resets what was chosen since', async () => {
        await seed({ settings: { ai: { provider: 'anthropic', thinkingBudget: 0, speechToText: { provider: 'gemini' } } } });
        const dev = createDevice({});
        const first = await openHost(dev.host);
        const thinking = { requestId: generateUUID(), change: { type: 'anthropicThinking' as const, value: true } };
        const speech = { requestId: generateUUID(), change: { type: 'speechProvider' as const, value: 'openai' as const } };
        value(await first.setAISetting(thinking));
        value(await first.setAISetting(speech));
        value(await first.setAISetting({ requestId: generateUUID(), change: { type: 'thinkingBudget', value: 4096 } }));
        value(await first.setAISetting({ requestId: generateUUID(), change: { type: 'speechModel', value: 'whisper-1' } }));
        const restarted = await openHost(dev.host);
        expect(value(await restarted.setAISetting(thinking)).changed).toBe(false);
        expect(value(await restarted.setAISetting(speech)).changed).toBe(false);
        expect(useTaskStore.getState().settings.ai).toMatchObject({ thinkingBudget: 4096, speechToText: { provider: 'openai', model: 'whisper-1' } });
    });

    it('offers no Whisper Download or Delete on a host without a Whisper model store', async () => {
        const dev = createDevice({});
        delete dev.host.whisper;
        const env = await openSqliteHost({ settings: { ai: { speechToText: { provider: 'whisper', model: 'whisper-tiny' } } } }, undefined, { ai: dev.host });
        try {
            const opened = value(await env.host.openAISettings({ requestId: generateUUID() }));
            expect(opened.speech.whisper?.action).toMatchObject({ kind: 'download', enabled: false });
        } finally {
            await env.close();
        }
    });

    it('openAISettings answered from its receipt still reads the Whisper model file', async () => {
        const dev = createDevice({});
        dev.host.whisper = {
            preferredModelUri: (modelId) => `file:///whisper/${modelId}.bin`,
            locate: async (modelId) => ({ exists: true, uri: `file:///whisper/${modelId}.bin`, size: 77691713 }),
        };
        const env = await openSqliteHost({ settings: { ai: { speechToText: { provider: 'whisper', model: 'whisper-tiny' } } } }, undefined, { ai: dev.host });
        try {
            const input = { requestId: generateUUID() };
            const opened = value(await env.host.openAISettings(input));
            expect(opened.speech.whisper?.status).toBe('Model downloaded - 74.1 MB');
            expect(opened.speech.whisper?.action).toMatchObject({ kind: 'delete', enabled: true });
            const { result } = await env.replay((restarted) => restarted.openAISettings(input));
            expect(value(result).speech.whisper?.status).toBe('Model downloaded - 74.1 MB');
        } finally {
            await env.close();
        }
    });

    it.each(['setAIKey', 'setAIEndpoint'] as const)('%s: A, then B, then A\'s request sent again in the same process keeps B', async (command) => {
        await seed({ settings: { ai: { provider: 'openai-compatible' } } });
        const dev = createDevice({});
        const contract = await openHost(dev.host);
        const send = (text: string, requestId: string) => (command === 'setAIKey'
            ? contract.setAIKey({ requestId, field: 'assistant', provider: 'openai-compatible', value: text })
            : contract.setAIEndpoint({ requestId, field: 'assistant', value: text }));
        const stored = () => (command === 'setAIKey' ? dev.secrets.get('mindwtr-ai-key_openai-compatible') : useTaskStore.getState().settings.ai?.baseUrl);
        const first = generateUUID();
        const answerA = value(await send('http://a/v1', first));
        value(await send('http://b/v1', generateUUID()));
        const writes = dev.log.length;
        expect(value(await send('http://a/v1', first))).toEqual(answerA);
        expect(stored()).toBe('http://b/v1');
        expect(dev.log.length).toBe(writes);
    });

    it('setAIKey: a provider the view no longer shows is refused', async () => {
        await seed({ settings: { ai: { provider: 'gemini' } } });
        const dev = createDevice({});
        const contract = await openHost(dev.host);
        expect(await contract.setAIKey({ requestId: generateUUID(), field: 'assistant', provider: 'openai', value: 'k' }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(await contract.setAIKey({ requestId: generateUUID(), field: 'speech', provider: 'whisper', value: 'k' }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(dev.secrets.size).toBe(0);
    });
});


describe('native host contract: AI provider split', () => {
    afterAll(() => resetForTests());
    const COMPATIBLE_URL = 'http://10.0.0.5:11434/v1';
    const panelOf = (view: NativeAISettings) => {
        if (view.assistant.panel.kind !== 'openai') throw new Error(`Expected the OpenAI panel, got ${view.assistant.panel.kind}`);
        return view.assistant.panel;
    };
    const providerValues = (view: NativeAISettings) => view.assistant.provider.options.map((option) => option.value);

    it('shows no base URL or extra request parameters for official OpenAI, and both for OpenAI-compatible', async () => {
        await seed({ settings: { ai: { provider: 'openai' } } });
        const official = value(await (await openHost(createDevice({}).host)).openAISettings({ requestId: generateUUID() }));
        expect(providerValues(official)).toEqual(['openai', 'gemini', 'anthropic', 'openai-compatible']);
        expect(panelOf(official)).toMatchObject({ baseUrl: null, extraBody: null, apiKey: { note: null } });

        await seed({ settings: { ai: { provider: 'openai-compatible', baseUrl: COMPATIBLE_URL, openAIExtraBodyParams: { temperature: 0.2 } } } });
        const compatible = value(await (await openHost(createDevice({}).host)).openAISettings({ requestId: generateUUID() }));
        expect(compatible.assistant.provider.options.find((option) => option.selected)).toMatchObject({ value: 'openai-compatible', label: 'OpenAI-compatible' });
        expect(panelOf(compatible).baseUrl?.value).toBe(COMPATIBLE_URL);
        expect(panelOf(compatible).extraBody?.value).toBe('{\n  "temperature": 0.2\n}');
    });

    it('offers only OpenAI-compatible in a FOSS build and refuses official OpenAI', async () => {
        await seed({ settings: { ai: { provider: 'openai' } } });
        const contract = await openHost(createDevice({ foss: true }).host);
        const view = value(await contract.openAISettings({ requestId: generateUUID() }));
        expect(view.assistant.provider.options).toEqual([{ value: 'openai-compatible', label: 'OpenAI-compatible', selected: true }]);
        expect(panelOf(view).baseUrl).not.toBeNull();
        expect(await contract.setAISetting({ requestId: generateUUID(), change: { type: 'provider', value: 'openai' } }))
            .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
        expect(useTaskStore.getState().settings.ai?.provider).toBe('openai-compatible');
    });

    it('refuses a base URL or extra request parameters for official OpenAI and writes nothing', async () => {
        await seed({ settings: { ai: { provider: 'openai' } } });
        const contract = await openHost(createDevice({}).host);
        const before = useTaskStore.getState().settings;
        expect(await contract.setAIEndpoint({ requestId: generateUUID(), field: 'assistant', value: COMPATIBLE_URL }))
            .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
        expect(await contract.setAIExtraBodyParams({ requestId: generateUUID(), text: '{"temperature":0.2}' }))
            .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
        expect(await contract.setAISetting({ requestId: generateUUID(), change: { type: 'extraBodyParams', text: '{"temperature":0.2}' } }))
            .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
        expect(useTaskStore.getState().settings).toBe(before);
    });

    it('keeps the base URL while official OpenAI hides it, lists official models without it, and shows it again for OpenAI-compatible', async () => {
        await seed({ settings: { ai: { enabled: true, provider: 'openai-compatible', baseUrl: COMPATIBLE_URL } } });
        const consent = JSON.stringify({ openai: true, 'openai-compatible': true });
        const contract = await openHost(createDevice({ storage: { 'mindwtr-ai-provider-consent-v1': consent } }).host);
        expect(value(await contract.openAISettings({ requestId: generateUUID() })).modelLists.assistant.request).not.toBeNull();
        value(await contract.setAISetting({ requestId: generateUUID(), change: { type: 'provider', value: 'openai' } }));
        const official = value(contract.getAISettings());
        expect(panelOf(official)).toMatchObject({ baseUrl: null, extraBody: null });
        expect(official.modelLists.assistant.request).toBeNull();
        expect(useTaskStore.getState().settings.ai?.baseUrl).toBe(COMPATIBLE_URL);
        value(await contract.setAISetting({ requestId: generateUUID(), change: { type: 'provider', value: 'openai-compatible' } }));
        expect(panelOf(value(contract.getAISettings())).baseUrl?.value).toBe(COMPATIBLE_URL);
    });
});


describe('native host contract: AI keys stay out of views, errors and logs', () => {
    beforeAll(() => {
        process.env.TZ = 'UTC';
    });
    afterAll(() => {
        resetForTests();
    });

    it('shows a stored key only as dots', async () => {
        await seed({ settings: { ai: { provider: 'openai', speechToText: { provider: 'openai' } } } });
        const dev = createDevice({ secrets: { 'mindwtr-ai-key_openai': 'sk-live-424242' } });
        const contract = await openHost(dev.host);
        const view = value(await contract.openAISettings({ requestId: generateUUID() }));
        expect(JSON.stringify(view)).not.toContain('sk-live-424242');
        expect(view.assistant.panel.kind === 'openai' && view.assistant.panel.apiKey.mask).toBe('•'.repeat(14));
        expect(view.speech.apiKey?.mask).toBe('•'.repeat(14));
    });

    it('drops the key and the endpoint password from an error and its log line', async () => {
        const settings: AppSettings = { ai: { enabled: true, provider: 'openai-compatible', baseUrl: 'http://ann:pw-9x7@10.0.0.5:11434/v1' } };
        const tasks = [{ id: 't1', title: 'Plan the trip', status: 'next', contexts: [], tags: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings });
        const warned: unknown[][] = [];
        const dev = createDevice({
            secrets: { 'mindwtr-ai-key_openai-compatible': 'home-key-77' },
            queues: { clarifyTask: [{ error: 'Upstream 401 for http://ann:pw-9x7@10.0.0.5:11434/v1 with key home-key-77' }] },
        }, warned);
        const contract = await openHost(dev.host);
        const draft = createTaskDraft(useTaskStore.getState()._tasksById.get('t1')!);
        const result = value(await contract.requestTaskEditorClarify({ id: 't1', draft }));
        const text = JSON.stringify([result, warned]);
        expect(result.kind).toBe('alert');
        expect(text).toContain('Upstream 401');
        expect(text).not.toContain('home-key-77');
        expect(text).not.toContain('pw-9x7');
    });


    it('drops the password the request was sent with, though the endpoint changed while it waited', async () => {
        const settings: AppSettings = { ai: { enabled: true, provider: 'openai', baseUrl: 'http://ann:pw-old-1@10.0.0.5:11434/v1' } };
        const tasks = [{ id: 't1', title: 'Plan the trip', status: 'next', contexts: [], tags: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings });
        const warned: unknown[][] = [];
        const changed = async () => {
            await useTaskStore.getState().updateSettings({ ai: { ...useTaskStore.getState().settings.ai, baseUrl: 'http://ann:pw-new-2@10.0.0.6:11434/v1' } });
            return { error: 'Upstream 401: the password pw-old-1 is wrong' };
        };
        const dev = createDevice({ queues: { clarifyTask: [changed], analyzeReview: [changed] } }, warned);
        const contract = await openHost(dev.host);
        const draft = createTaskDraft(useTaskStore.getState()._tasksById.get('t1')!);
        const result = value(await contract.requestTaskEditorClarify({ id: 't1', draft }));
        expect(result.kind).toBe('alert');
        expect(JSON.stringify([result, warned])).toContain('Upstream 401');
        expect(JSON.stringify([result, warned])).not.toContain('pw-old-1');
        await useTaskStore.getState().updateSettings({ ai: { ...useTaskStore.getState().settings.ai, baseUrl: 'http://ann:pw-old-1@10.0.0.5:11434/v1' } });
        const tasksStale = [{ ...tasks[0], updatedAt: '2026-01-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks: tasksStale, settings });
        const analysis = value(await (await openHost(createDevice({ queues: { analyzeReview: [changed] } }, warned).host)).requestWeeklyReviewAnalysis());
        expect(analysis.error).toContain('Upstream 401');
        expect(JSON.stringify([analysis, warned])).not.toContain('pw-old-1');
    });

    it('sends the same sequence-aware stale snapshot the wizard shows, including Per-section flow', async () => {
        const stamp = '2026-01-01T00:00:00.000Z';
        const project: Project = { id: 'p', title: 'Project', status: 'active', color: '#000000', order: 0, tagIds: [], perSectionFlow: true, createdAt: stamp, updatedAt: stamp };
        const section: Section = { id: 's', projectId: 'p', title: 'Sequence', order: 0, isSequential: true, createdAt: stamp, updatedAt: stamp };
        const task = (id: string, status: Task['status'], order: number): Task => ({ id, title: id, projectId: 'p', sectionId: 's', status, order, contexts: [], tags: [], createdAt: stamp, updatedAt: stamp });
        await seed({ tasks: [task('head', 'waiting', 0), task('tail', 'next', 1)], projects: [project], sections: [section], settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://local/v1' } } });
        const dev = createDevice({ queues: { analyzeReview: [{ value: { suggestions: [] } }] } });
        const info = vi.fn();
        dev.host.log!.info = info;
        const host = await openHost(dev.host);
        const wizard = value(host.getWeeklyReview({ checkpoint: JSON.stringify({ step: 'stale', startedAt: new Date().toISOString() }), offset: 0, limit: 100 }));
        expect(wizard.content.step).toBe('stale');
        expect(wizard.items.filter((item) => item.type === 'task').map((item) => item.row.id)).toEqual(['head']);
        await host.requestWeeklyReviewAnalysis();
        const request = device.calls.find((call) => call[1] === 'analyzeReview')!;
        expect((request[3] as { items: { id: string }[] }).items.map((item) => item.id)).toEqual(['head', 'project:p']);
        expect(info).toHaveBeenCalledWith('Weekly review sequence candidates prepared', { scope: 'ai', extra: { candidateCount: 2, staleTaskCount: 1, staleProjectCount: 1 } });
    });


    it('gives each suggestion the revision the analysis read, so Apply refuses a task changed while it waited', async () => {
        const tasks = [{ id: 's1', title: 'Old errand', status: 'next', contexts: [], tags: [], rev: 3, revBy: 'this', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://local/v1' } } });
        const installNewer = async () => {
            const state = useTaskStore.getState();
            const newer = { ...state._tasksById.get('s1')!, rev: 4, revBy: 'other-device' } as Task;
            const swap = (list: Task[]) => list.map((task) => (task.id === 's1' ? newer : task));
            useTaskStore.setState({ _allTasks: swap(state._allTasks), tasks: swap(state.tasks), _tasksById: new Map(state._tasksById).set('s1', newer) } as never);
            return { value: { suggestions: [{ id: 's1', action: 'someday', reason: 'Stale' }] } };
        };
        const contract = await openHost(createDevice({ queues: { analyzeReview: [installNewer] } }).host);
        const analysis = value(await contract.requestWeeklyReviewAnalysis());
        const suggestion = analysis.suggestions!.find((entry) => entry.id === 's1')!;
        expect(suggestion.taskRevision).toBe('3:this:2026-01-01T00:00:00.000Z');
        const applied = await contract.runReviewAction({
            requestId: generateUUID(),
            action: { type: 'applySuggestions', suggestions: [{ id: 's1', action: 'someday', reason: 'Stale' }], taskRevisions: { s1: suggestion.taskRevision! } },
        });
        expect(applied).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(useTaskStore.getState()._tasksById.get('s1')!.status).toBe('next');
    });


    it('hands the caller\'s abort signal to each provider call and to the model list\'s fetch', async () => {
        const tasks = [{ id: 't1', title: 'Plan the trip', status: 'next', contexts: [], tags: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://local/v1' } } });
        const dev = createDevice({ queues: { clarifyTask: [{ error: 'x' }], breakDownTask: [{ error: 'x' }], predictMetadata: [{ error: 'x' }, { error: 'x' }], analyzeReview: [{ error: 'x' }], models: [{ value: [] }] } });
        const seen: RequestInit[] = [];
        dev.host.fetch = (async (_url: string, init: RequestInit) => { seen.push(init); return new Response('{}'); }) as typeof fetch;
        const contract = await openHost(dev.host);
        const draft = createTaskDraft(useTaskStore.getState()._tasksById.get('t1')!);
        const signal = new AbortController().signal;
        device.signals.length = 0;
        await contract.requestTaskEditorClarify({ id: 't1', draft }, { signal });
        await contract.requestTaskEditorBreakdown({ id: 't1', draft, checklist: [] }, { signal });
        await contract.requestTaskEditorCopilot({ id: 't1', draft }, { signal });
        await contract.requestAICopilot({ request: { title: 'Plan the trip', contexts: [], tags: [] } }, { signal });
        await contract.requestWeeklyReviewAnalysis({ signal });
        expect(device.signals).toEqual([signal, signal, signal, signal, signal]);
        const view = value(await contract.openAISettings({ requestId: generateUUID() }));
        const aborting = new AbortController();
        value(await contract.loadAIModels({ list: 'assistant', request: view.modelLists.assistant.request! }, { signal: aborting.signal }));
        await device.modelFetch!('http://local/v1/models', {});
        aborting.abort();
        expect(seen[0].signal?.aborted).toBe(true);
    });


    it('fetches a model list again after its earlier load was cancelled (endpoint A, B, then A while A loads)', async () => {
        await seed({ settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://a/v1' } } });
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        const dev = createDevice({ queues: { models: [async () => { await held; return { error: 'aborted' }; }, { value: ['a-model'] }] } });
        dev.secrets.set('mindwtr-ai-key_openai', 'sk-1');
        const contract = await openHost(dev.host);
        let view = value(await contract.openAISettings({ requestId: generateUUID() }));
        const atA = view.modelLists.assistant.request!;
        const first = new AbortController();
        const loading = contract.loadAIModels({ list: 'assistant', request: atA }, { signal: first.signal });
        await new Promise((resolve) => setTimeout(resolve, 0));
        value(await contract.setAIEndpoint({ requestId: generateUUID(), field: 'assistant', value: 'http://b/v1' }));
        expect(value(contract.getAISettings()).modelLists.assistant.request).not.toBe(atA);
        value(await contract.setAIEndpoint({ requestId: generateUUID(), field: 'assistant', value: 'http://a/v1' }));
        expect(value(contract.getAISettings()).modelLists.assistant.request).toBe(atA);

        first.abort();
        view = value(await contract.loadAIModels({ list: 'assistant', request: atA }, { signal: new AbortController().signal }));
        release();
        await loading;
        expect(device.calls.filter((call) => call[0] === 'fetchModels')).toHaveLength(2);
        expect(JSON.stringify(view)).toContain('a-model');
    });

    it('answers an unreadable keystore with an alert, and the screen shows no key', async () => {
        const tasks = [{ id: 't1', title: 'Plan the trip', status: 'next', contexts: [], tags: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings: { ai: { enabled: true, provider: 'gemini' } } });
        const warned: unknown[][] = [];
        const dev = createDevice({}, warned);
        dev.host.secrets.get = async () => { throw new Error('Keystore locked'); };
        const contract = await openHost(dev.host);
        const draft = createTaskDraft(useTaskStore.getState()._tasksById.get('t1')!);
        expect(value(await contract.requestTaskEditorClarify({ id: 't1', draft }))).toMatchObject({ kind: 'alert', message: expect.stringContaining('Keystore locked') });
        const view = value(await contract.openAISettings({ requestId: generateUUID() }));
        expect(view.assistant.panel.kind === 'gemini' && view.assistant.panel.apiKey.mask).toBe('');
        expect(warned).toContainEqual(['logWarn', 'Failed to load AI key']);
    });

    it('asks the copilot for another screen\'s question only while AI is on with the key it needs', async () => {
        const request = { title: 'Call the bank', contexts: ['@phone'], tags: [] };
        await seed({ settings: { ai: { enabled: true, provider: 'gemini' } } });
        const dev = createDevice({ queues: { predictMetadata: [{ value: { context: '@phone', timeEstimate: '5min' } }] } });
        const contract = await openHost(dev.host);
        expect(value(await contract.requestAICopilot({ request }))).toEqual({ suggestion: null });
        expect(device.calls).toEqual([]);
        dev.secrets.set('mindwtr-ai-key_gemini', 'gem-1');
        expect(value(await contract.requestAICopilot({ request }))).toEqual({ suggestion: { context: '@phone', timeEstimate: '5min' } });
        expect(device.calls).toEqual([['ai', 'predictMetadata', expect.objectContaining({ provider: 'gemini', apiKey: 'gem-1' }), request]]);
    });

    it('uses a selected configuration key owner without a settings visit or broad key-store access', async () => {
        await seed({ settings: { ai: { provider: 'openai' } } });
        const dev = createDevice({ storage: { 'mindwtr-ai-key:openai': 'legacy-must-stay' } });
        const save = vi.fn<(provider: string, value: string) => Promise<void>>().mockResolvedValue(undefined);
        dev.host.saveConfigurationKey = save;
        dev.host.storage.getItem = async () => { throw new Error('Broad storage read must not run'); };
        dev.host.secrets.set = async () => { throw new Error('Default setter must not run'); };
        dev.host.secrets.delete = async () => { throw new Error('Default deleter must not run'); };
        const contract = await openHost(dev.host);
        const input = { requestId: generateUUID(), field: 'assistant' as const, provider: 'openai', value: 'sensitive-replacement' };
        expect(value(await contract.setAIKey(input))).toEqual({ mask: '•'.repeat(input.value.length) });
        expect(value(await contract.setAIKey(input))).toEqual({ mask: '•'.repeat(input.value.length) });
        expect(save).toHaveBeenCalledExactlyOnceWith('openai', 'sensitive-replacement');
        expect(value(await contract.setAIKey({ ...input, requestId: generateUUID(), value: '' }))).toEqual({ mask: '' });
        expect(save).toHaveBeenLastCalledWith('openai', '');
        expect(await contract.setAIKey({ ...input, requestId: generateUUID(), provider: 'gemini' }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(save).toHaveBeenCalledTimes(2);
        save.mockRejectedValueOnce(new Error('Denied sensitive-replacement'));
        const failed = await contract.setAIKey({ ...input, requestId: generateUUID() });
        expect(failed).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
        expect(JSON.stringify(failed)).not.toContain('sensitive-replacement');
        expect(dev.storage.get('mindwtr-ai-key:openai')).toBe('legacy-must-stay');
        expect(dev.log).toEqual([]); expect(device.calls).toEqual([]);
    });

    it('uses an optional read-only action loader without secure or legacy migrations and fails closed on denial', async () => {
        const request = { title: 'Read-only capture question', contexts: ['@desk'], tags: ['#saved'] };
        await seed({ settings: { ai: { enabled: true, provider: 'openai' } } });
        const dev = createDevice({ storage: { 'mindwtr-ai-key:openai': 'legacy-must-stay' },
            queues: { predictMetadata: [{ value: { context: '@desk' } }] } });
        const load = vi.fn<(provider: string) => Promise<string | null>>().mockResolvedValue('selected-action-value');
        dev.host.loadRequestKey = load;
        dev.host.secrets.get = async () => { throw new Error('Default loader must not run'); };
        const contract = await openHost(dev.host);
        expect(value(await contract.requestAICopilot({ request }))).toEqual({ suggestion: { context: '@desk' } });
        expect(load).toHaveBeenCalledExactlyOnceWith('openai');
        expect(device.calls).toEqual([['ai', 'predictMetadata', expect.objectContaining({ provider: 'openai', apiKey: 'selected-action-value' }), request]]);
        expect(dev.log).toEqual([]);
        expect(dev.storage.get('mindwtr-ai-key:openai')).toBe('legacy-must-stay');
        load.mockRejectedValueOnce(new Error('Secure access denied'));
        expect(value(await contract.requestAICopilot({ request }))).toEqual({ suggestion: null });
        expect(device.calls).toHaveLength(1);
        expect(dev.log).toEqual([]);
    });

    it('Break down on a finished list task reopens it through a status edit, as React Native does', async () => {
        const tasks = [{
            id: 'l1', title: 'Pack', status: 'done', taskMode: 'list', contexts: [], tags: [], checklist: [{ id: 'c1', title: 'Passport', isCompleted: true }],

            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: new Date().toISOString(),
        }] as Task[];
        await seed({ tasks, settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://local/v1' } } });
        const dev = createDevice({ queues: { breakDownTask: [{ value: { steps: ['Charger'] } }] } });
        const contract = await openHost(dev.host);
        const task = useTaskStore.getState()._tasksById.get('l1')!;
        const answered = value(await contract.requestTaskEditorBreakdown({ id: 'l1', draft: createTaskDraft(task), checklist: task.checklist! }));
        const add = answered.kind === 'dialog' ? answered.choices[1].apply : null;
        expect(add).toEqual({
            checklist: [{ id: 'c1', title: 'Passport', isCompleted: true }, { id: expect.any(String), title: 'Charger', isCompleted: false }],
            edit: { type: 'fields', patch: { status: 'next' } },
        });
    });

    it('Process Inbox\'s Clarify only adds its context, never takes one away', async () => {
        const tasks = [{ id: 'i1', title: 'Gift', status: 'inbox', contexts: ['@calls'], tags: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://local/v1' } } });
        const suggestion = { value: { question: 'Next?', options: [], suggestedAction: { title: 'Call Sam', context: '@calls' } } };
        const dev = createDevice({ queues: { clarifyTask: [suggestion] } });
        const contract = await openHost(dev.host);
        const started = value(contract.startInboxProcessing({}));
        let view = started.view!;
        const answered = value(await contract.requestInboxClarify({ sessionId: started.sessionId!, taskId: view.taskId, step: view.step }));
        const edits = answered.kind === 'dialog' ? answered.choices.find((choice) => choice.variant === 'primary')!.apply! : [];
        for (const edit of edits) view = value(contract.getInboxProcessingStep({ sessionId: started.sessionId!, taskId: view.taskId, step: view.step, edit }));
        expect(view.draft).toMatchObject({ title: 'Call Sam', contexts: ['@calls'] });
    });


    it('offers a separate Area choice and checks the draft and live Areas on acceptance', async () => {
        const stamp = '2026-11-23T00:00:00.000Z';
        const task: Task = { id: 'car', title: 'Swap tires', status: 'inbox', contexts: [], tags: [], createdAt: stamp, updatedAt: stamp };
        const area = { id: 'personal', name: 'Personal', order: 0, createdAt: stamp, updatedAt: stamp };
        await seed({ tasks: [task], areas: [area], settings: { ai: { enabled: true, provider: 'openai', baseUrl: 'http://local/v1' } } });
        const response = { value: { question: 'Next?', options: [], suggestedAction: { title: 'Call shop', areaId: area.id } } };
        const dev = createDevice({ queues: { clarifyTask: [response, response], predictMetadata: [{ value: { areaId: area.id } }] } });
        const contract = await openHost(dev.host);
        const draft = createTaskDraft(task);
        const input = { id: task.id, draft };
        const clarified = value(await contract.requestTaskEditorClarify(input));
        const choice = clarified.kind === 'dialog' && clarified.choices.find(item => item.label === 'Area: Personal')?.apply;
        if (!choice) throw Error('expected a separate Area choice');
        expect(value(contract.editTaskDraft({ ...input, edit: choice })).draft).toMatchObject({ title: task.title, areaId: area.id });
        expect(value(contract.editTaskDraft({ ...input, draft: { ...draft, projectId: 'chosen' }, edit: choice })).draft.areaId).toBe('');

        const { suggestion } = value(await contract.requestTaskEditorCopilot(input));
        const copilot = value(contract.getTaskEditorAI({ ...input, copilot: { suggestion, applied: { tags: [] } } })).copilot;
        expect(copilot.suggested?.parts[0]).toMatchObject({ kind: 'area', label: 'Area: Personal' });

        const staleInline = value(contract.editTaskDraft({ ...input, draft: { ...draft, title: 'Call lawyer' }, edit: copilot.suggested!.parts[0].edit }));
        expect(staleInline.draft.areaId).toBe('');

        const start = value(contract.startInboxProcessing({})).view!;
        const inbox = { sessionId: start.sessionId, step: start.step, taskId: start.taskId };
        const inboxAnswer = value(await contract.requestInboxClarify(inbox));
        const edit = inboxAnswer.kind === 'dialog' && inboxAnswer.choices.find(item => item.label === 'Area: Personal')?.apply?.[0];
        if (!edit) throw Error('expected an Inbox Area choice');
        value(contract.getInboxProcessingStep({ ...inbox, edit: { type: 'setArea', value: null } }));
        expect(contract.getInboxProcessingStep({ ...inbox, edit })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });

        await useTaskStore.getState().deleteArea(area.id);
        expect(value(contract.editTaskDraft({ ...input, edit: choice })).draft.areaId).toBe('');
    });

    it('names Process Inbox\'s Clarify button while AI is on, and no button while it is off', async () => {
        const tasks = [{ id: 'i1', title: 'Gift', status: 'inbox', tags: [], contexts: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' }] as Task[];
        await seed({ tasks, settings: { ai: { enabled: true, provider: 'openai' } } });
        const contract = await openHost(createDevice({}).host);
        expect(value(contract.startInboxProcessing({})).view!.aiClarify).toEqual({ label: 'AI clarify', working: 'Working...' });
        await seed({ tasks, settings: { ai: { enabled: false, provider: 'openai' } } });
        const off = await openHost(createDevice({}).host);
        expect(value(off.startInboxProcessing({})).view!.aiClarify).toBeNull();
    });

    it('answers ACTION_FAILED without a bound AI host, and sends nothing', async () => {
        await seed({ settings: { ai: { enabled: true, provider: 'openai' } } });
        device.calls.length = 0;
        const bare = createNativeHostContract();
        value(await bare.setLanguage({ storedLanguage: 'en', systemLocale: null }));
        value(await bare.activate({ writeSafetyReady: true }));
        expect(await bare.requestWeeklyReviewAnalysis()).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
        expect(await bare.openAISettings({ requestId: generateUUID() })).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
        expect(device.calls).toEqual([]);
    });
});


describe('private extra body editor process receipts', () => {
    afterAll(() => resetForTests());
    const sourceText = '{"nested":{"private":"EXTRA-BODY-PRIVATE-SENTINEL"}}';
    const privateDevice = () => {
        const dev = createDevice({});
        const deny = vi.fn(async () => { throw new Error('Private binding must not run'); });
        dev.host.storage = { getItem: deny, setItem: deny, removeItem: deny };
        dev.host.secrets = { get: deny, set: deny, delete: deny };
        dev.host.fetch = deny;
        return { ...dev, deny };
    };

    it('preflights exact shared clear/object semantics and bounds formatting expansion', () => {
        expect(readNativeAIExtraBodyInput(' \n ')).toEqual({ value: undefined, formatted: '' });
        expect(readNativeAIExtraBodyInput('{}')).toEqual({ value: undefined, formatted: '' });
        expect(readNativeAIExtraBodyInput('{"thinking":{"type":"disabled"}}'))
            .toEqual({ value: { thinking: { type: 'disabled' } }, formatted: '{\n  "thinking": {\n    "type": "disabled"\n  }\n}' });
        const expansion = '{"a":'.repeat(60) + '0' + '}'.repeat(60);
        expect(expansion.length).toBeLessThan(4000);
        for (const invalid of [null, false, [], 'null', '[]', 'true', '"object"', '{bad}', 'x'.repeat(4001), expansion])
            expect(readNativeAIExtraBodyInput(invalid)).toBeNull();
    });

    it('saves only the requested object without secrets, consent, HTTP, private replies or disk receipts', async () => {
        const dev = privateDevice();
        const env = await openSqliteHost({ settings: { ai: { provider: 'openai', enabled: false, model: 'custom',
            baseUrl: 'https://private.invalid', speechToText: { provider: 'whisper' } }, unrelated: 'retained' } as AppSettings,
            tasks: [{ id: 'extra-body-row', title: 'Keep', status: 'inbox', createdAt: '2026-10-31T00:00:00.000Z', updatedAt: '2026-10-31T00:00:00.000Z' }] }, undefined, { ai: dev.host });
        try {
            const before = structuredClone(useTaskStore.getState().settings);
            const raw = await env.sql('SELECT * FROM tasks');
            const input = { requestId: generateUUID(), text: sourceText };
            expect(env.host.probeAIExtraBodyParamsOutcome(input)).toBeNull();
            expect(await env.host.setAIExtraBodyParams(input)).toEqual({ ok: true, value: { changed: true } });
            expect(env.host.probeAIExtraBodyParamsOutcome(input)).toEqual({ ok: true, value: { changed: true } });
            expect(useTaskStore.getState().settings.ai).toEqual({ ...before.ai, openAIExtraBodyParams: JSON.parse(sourceText) });
            expect((useTaskStore.getState().settings as AppSettings & { unrelated: string }).unrelated).toBe('retained');
            expect(await env.sql('SELECT * FROM tasks')).toEqual(raw);
            expect(await env.sql('SELECT * FROM native_request_receipts')).toEqual([]);
            expect(dev.deny).not.toHaveBeenCalled(); expect(dev.log).toEqual([]); expect(device.calls).toEqual([]);
            expect(NATIVE_AI_UNJOURNALED_COMMANDS).toContain('setAIExtraBodyParams');
            expect(NATIVE_UNJOURNALED_COMMANDS.has('setAIExtraBodyParams')).toBe(true);
        } finally { await env.close(); }
    });

    it('clears with blank or empty object and skips a subsequent effective clear', async () => {
        const dev = privateDevice(), env = await openSqliteHost({ settings: { ai: { provider: 'openai-compatible', openAIExtraBodyParams: { old: true } } } }, undefined, { ai: dev.host });
        try {
            expect(await env.host.setAIExtraBodyParams({ requestId: generateUUID(), text: '  ' })).toEqual({ ok: true, value: { changed: true } });
            expect(useTaskStore.getState().settings.ai?.openAIExtraBodyParams).toBeUndefined();
            expect(await env.host.setAIExtraBodyParams({ requestId: generateUUID(), text: '{}' })).toEqual({ ok: true, value: { changed: false } });
            expect(await env.sql('SELECT * FROM native_request_receipts')).toEqual([]);
        } finally { await env.close(); }
    });

    it('rejects malformed, over-bound, non-OpenAI and changed-input requests without echoing private text or mutating', async () => {
        const dev = privateDevice(), env = await openSqliteHost({ settings: { ai: { provider: 'openai-compatible', openAIExtraBodyParams: { old: true } } } }, undefined, { ai: dev.host });
        try {
            const before = structuredClone(useTaskStore.getState().settings);
            const expansion = '{"a":'.repeat(60) + '0' + '}'.repeat(60);
            for (const text of ['["EXTRA-BODY-PRIVATE-SENTINEL"]', '{bad}', 'null', 'true', 'x'.repeat(4001), expansion]) {
                const input = { requestId: generateUUID(), text };
                const result = await env.host.setAIExtraBodyParams(input);
                expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
                expect(env.host.probeAIExtraBodyParamsOutcome(input)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
                expect(JSON.stringify(result)).not.toContain('EXTRA-BODY-PRIVATE-SENTINEL');
            }
            const extra = { requestId: generateUUID(), text: sourceText, extra: true };
            expect(await env.host.setAIExtraBodyParams(extra)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
            const hostile = { requestId: generateUUID(), text: '' };
            Object.defineProperty(hostile, 'text', { get() { throw new Error('EXTRA-BODY-PRIVATE-SENTINEL'); } });
            expect(env.host.probeAIExtraBodyParamsOutcome(hostile)).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
            expect(await env.host.setAIExtraBodyParams(hostile)).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
            expect(useTaskStore.getState().settings).toEqual(before);
            await useTaskStore.getState().updateSettings({ ai: { ...before.ai, provider: 'anthropic' } }); await flushPendingSave();
            const changed = structuredClone(useTaskStore.getState().settings);
            expect(await env.host.setAIExtraBodyParams({ requestId: generateUUID(), text: sourceText }))
                .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
            expect(useTaskStore.getState().settings).toEqual(changed); expect(await env.sql('SELECT * FROM native_request_receipts')).toEqual([]);
        } finally { await env.close(); }
    });

    it('answers exact saved A after B and provider changes, while semantic-equivalent changed text reuses no receipt', async () => {
        const dev = privateDevice(), env = await openSqliteHost({ settings: { ai: { provider: 'openai-compatible' } } }, undefined, { ai: dev.host });
        try {
            const a = { requestId: generateUUID(), text: sourceText };
            const reply = await env.host.setAIExtraBodyParams(a); expect(reply).toEqual({ ok: true, value: { changed: true } });
            expect(await env.host.setAIExtraBodyParams({ requestId: generateUUID(), text: '{"later":"B"}' })).toMatchObject({ ok: true });
            const before = useTaskStore.getState().settings;
            expect(await env.host.setAIExtraBodyParams(a)).toEqual(reply);
            expect(env.host.probeAIExtraBodyParamsOutcome(a)).toEqual(reply);
            expect(useTaskStore.getState().settings).toBe(before);
            const altered = { ...a, text: ' ' + sourceText };
            expect(env.host.probeAIExtraBodyParamsOutcome(altered)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
            expect(await env.host.setAIExtraBodyParams(altered)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
            await useTaskStore.getState().updateSettings({ ai: { ...before.ai, provider: 'gemini' } }); await flushPendingSave();
            const afterProvider = useTaskStore.getState().settings;
            expect(env.host.probeAIExtraBodyParamsOutcome(a)).toEqual(reply);
            expect(env.host.probeAIExtraBodyParamsOutcome({ requestId: generateUUID(), text: sourceText })).toBeNull();
            expect(useTaskStore.getState().settings).toBe(afterProvider);
            expect(await env.sql('SELECT * FROM native_request_receipts')).toEqual([]);
            await env.restart();
            expect(env.host.probeAIExtraBodyParamsOutcome(a)).toBeNull();
            expect(useTaskStore.getState().settings.ai?.openAIExtraBodyParams).toEqual({ later: 'B' });
        } finally { await env.close(); }
    });

    it('retains an unsaved exact attempt and retry only saves once its original raw snapshot is requeued', async () => {
        const dev = privateDevice(); let failing = false, failures = 0;
        const env = await openSqliteHost({ settings: { ai: { provider: 'openai-compatible' } } }, client => ({ ...client,
            run: async (sql, params) => {
                if (failing && sql === 'COMMIT') { failures++; throw new Error('EXTRA-BODY-PRIVATE-SENTINEL'); }
                return client.run(sql, params);
            },
        }), { ai: dev.host });
        try {
            const input = { requestId: generateUUID(), text: sourceText };
            failing = true;
            const result = await env.host.setAIExtraBodyParams(input);
            expect(result).toMatchObject({ ok: false, error: { code: 'SAVE_FAILED' } });
            expect(JSON.stringify(result)).not.toContain('EXTRA-BODY-PRIVATE-SENTINEL'); expect(failures).toBeGreaterThan(0);
            expect(env.host.probeAIExtraBodyParamsOutcome(input)).toBeNull();
            expect(await env.host.setAIExtraBodyParams({ ...input, text: ' ' + sourceText }))
                .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
            expect(await env.sql('SELECT * FROM native_request_receipts')).toEqual([]);
            failing = false;
            await useTaskStore.getState().persistSnapshot(); await flushPendingSave();
            const accepted = useTaskStore.getState().settings;
            expect(await env.host.setAIExtraBodyParams(input)).toEqual({ ok: true, value: { changed: true } });
            expect(env.host.probeAIExtraBodyParamsOutcome(input)).toEqual({ ok: true, value: { changed: true } });
            expect(useTaskStore.getState().settings).toBe(accepted);
            expect(await env.sql('SELECT * FROM native_request_receipts')).toEqual([]);
            expect(dev.deny).not.toHaveBeenCalled();
        } finally { failing = false; await env.close(); }
    }, 20_000);
});
