import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildGtdSettingsModel, type GtdSettingsEdit } from './gtd-settings-model';
import { getTranslator } from './i18n';
import { loadTranslations } from './i18n/i18n-loader';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { replayAfterRestart } from './screen-parity.replay';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { noopStorage } from './storage';
import { DEFAULT_TASK_EDITOR_ORDER } from './task-editor-layout';
import type { AppSettings, Area } from './types';
import { generateUUID } from './uuid';


type Screen = 'gtd' | 'gtd-archive' | 'gtd-capture' | 'gtd-inbox' | 'gtd-pomodoro' | 'gtd-review' | 'gtd-task-editor';
type Device = { language?: string; storage?: Record<string, string>; exactAlarm?: { relevant: boolean; allowed: boolean } };
type Scenario = { name: string; screen: Screen; settings: string; device: Device; actions: [string, ...unknown[]][] };
type Fixture = {
    now: string;
    timeZone: string;
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: Scenario[];
};
type Host = ReturnType<typeof createNativeHostContract>;

const fixture: Fixture = JSON.parse(readFileSync(new URL('./gtd-settings.seed.json', import.meta.url), 'utf8'));
const OPEN_MODE_KEY = 'mindwtr:view:taskOpenMode:v1';

const value = <T,>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value;
};
const normalize = (entry: unknown): unknown => JSON.parse(JSON.stringify(entry, (_key, item) => (item === undefined ? '<undefined>' : item)));


const writes: unknown[][] = [];
let realUpdateSettings: ((...args: unknown[]) => Promise<unknown>) | null = null;

async function seed(settings: string | AppSettings, saveData?: (data: unknown) => Promise<void>) {
    await flushPendingSave();
    resetForTests();
    realUpdateSettings ??= useTaskStore.getState().updateSettings as never;
    const real = realUpdateSettings!;
    const stored = typeof settings === 'string' ? fixture.settings[settings] : settings;
    let data = JSON.parse(JSON.stringify({ tasks: [], projects: [], sections: [], areas: fixture.areas, people: [], settings: stored }));
    setStorageAdapter({
        getData: async () => data,
        saveData: async (next) => {
            await saveData?.(next);
            data = JSON.parse(JSON.stringify(next));
        },
    });
    useTaskStore.setState({
        updateSettings: real,
        _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
        settings: {}, error: null, persistenceFailure: null, isLoading: false, editLockCount: 0, lastDataChangeAt: 0,
    } as never);
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    useTaskStore.setState({
        updateSettings: async (...args: unknown[]) => {
            writes.push(['updateSettings', ...(normalize(args) as unknown[])]);
            return real(...args);
        },
    } as never);
    writes.length = 0;
}

async function openHost(language = 'en'): Promise<Host> {
    const host = createNativeHostContract();
    value(await host.setLanguage({ storedLanguage: language, systemLocale: 'en-US' }));
    expect(await host.activate({ writeSafetyReady: true })).toEqual({ ok: true, value: null });
    return host;
}



describe('native host contract: Settings › GTD', () => {
    const originalTz = process.env.TZ;
    beforeAll(async () => {
        process.env.TZ = fixture.timeZone;
        await loadTranslations('en');
        await loadTranslations('de');
    });
    afterAll(() => {
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });
    afterEach(async () => {
        vi.useRealTimers();
        await flushPendingSave();
        resetForTests();
        vi.restoreAllMocks();
    });
    const freezeClock = () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(fixture.now));
    };

    it('names one day in the singular in Auto-archive', () => {
        const labels = (language: string) => buildGtdSettingsModel({ settings: {} as AppSettings, areas: [], taskOpenMode: 'automatic', t: getTranslator(language) })
            .archive.options.slice(1, 3).map((option) => option.label);
        expect(labels('en')).toEqual(['1 day', '3 days']);
        expect(labels('de')).toEqual(['1 Tag', '3 Tage']);
    });

    it('returns what core\'s GTD model returns when called directly, and opens GTD from the menu', async () => {
        freezeClock();
        await seed('stored');
        const host = await openHost('de');
        const view = value(host.getGtdSettings({ taskOpenMode: 'preview' }));
        const { version: _version, revision: _revision, ...model } = view;
        const state = useTaskStore.getState();
        expect(model).toEqual(buildGtdSettingsModel({ settings: state.settings, areas: state.areas, taskOpenMode: 'preview', t: getTranslator('de') }));
        expect(value(host.getGtdSettings({ taskOpenMode: 'sideways' })).taskEditor.openMode.options.find((option) => option.selected)?.value).toBe('automatic');
        const menu = value(host.getSettingsMenu());
        expect(menu.groups.flat().filter((row) => row.enabled).map((row) => row.id)).toEqual(['general', 'gtd', 'manage', 'notifications', 'sync', 'data', 'advanced', 'about']);

        expect(menu.advanced.rows.filter((row) => row.enabled).map((row) => row.id)).toEqual(['ai', 'calendar']);
    });

    it('changes the revision with the settings and the language', async () => {
        freezeClock();
        await seed('base');
        const host = await openHost();
        const first = value(host.getGtdSettings()).revision;
        expect(value(host.getGtdSettings()).revision).toBe(first);
        value(await host.setGtdSetting({ requestId: generateUUID(), edit: { type: 'focusTaskLimit', value: 5 } }));
        const second = value(host.getGtdSettings()).revision;
        expect(second).not.toBe(first);
        value(await host.setLanguage({ storedLanguage: 'de', systemLocale: 'de-DE' }));
        expect(value(host.getGtdSettings()).revision).not.toBe(second);
    });

    it('writes only the keys a control changes and keeps every other stored key', async () => {
        freezeClock();
        const stored = {
            ...fixture.settings.stored,
            gtd: { ...fixture.settings.stored.gtd, futureOption: 'kept', inboxProcessing: { ...fixture.settings.stored.gtd!.inboxProcessing, futureStep: 1 } },
        } as AppSettings;
        await seed(stored);
        const host = await openHost();
        const before = useTaskStore.getState().settings;
        value(await host.setGtdSetting({ requestId: generateUUID(), edit: { type: 'inboxSchedule', value: false } }));
        const after = useTaskStore.getState().settings;
        expect(after.gtd).toEqual({ ...before.gtd, inboxProcessing: { ...before.gtd!.inboxProcessing, scheduleEnabled: false } });
        expect({ ...after, gtd: before.gtd, syncPreferencesUpdatedAt: before.syncPreferencesUpdatedAt }).toEqual(before);
        expect(writes).toHaveLength(1);
    });

    it('writes nothing again for a value already stored, even after a restart', async () => {
        freezeClock();
        await seed('customEditor');
        const edits: GtdSettingsEdit[] = [
            { type: 'pomodoro', value: true },
            { type: 'defaultScheduleTime', value: ' 7:05 ' },
            { type: 'focusTaskLimit', value: 10 },
            { type: 'defaultProjectFlowMode', value: 'sequential' },
            { type: 'autoArchiveDays', value: 30 },
            { type: 'pomodoroDurations', focusMinutes: '45', breakMinutes: 'x' },
            { type: 'pomodoroAutoStartFocus', value: true },
            { type: 'captureMethod', value: 'audio' },
            { type: 'defaultArea', value: 'a-home' },
            { type: 'quickAddAutoClean', value: true },
            { type: 'inboxProjectFirst', value: true },
            { type: 'weeklyReviewContextStep', value: false },
            { type: 'taskEditorFieldVisible', field: 'priority', value: true },
            { type: 'taskEditorFieldSection', field: 'tags', value: 'organization' },
            { type: 'taskEditorSectionOpen', section: 'details', value: false },
            { type: 'taskEditorOrder', value: ['project', ...DEFAULT_TASK_EDITOR_ORDER.filter((id) => id !== 'project')] },
        ];
        const run = async (host: Host) => {
            for (const edit of edits) value(await host.setGtdSetting({ requestId: generateUUID(), edit }));
        };
        await run(await openHost());
        await flushPendingSave();
        const written = writes.length;
        expect(written).toBe(edits.length);
        const settings = useTaskStore.getState().settings;

        await run(await openHost());
        expect(writes).toHaveLength(written);
        expect(useTaskStore.getState().settings).toBe(settings);

        const host = await openHost();
        for (const edit of [{ type: 'taskEditorPreset', value: 'full' }, { type: 'taskEditorReset' }] as GtdSettingsEdit[]) {
            expect(value(await host.setGtdSetting({ requestId: generateUUID(), edit })).changed).toBe(true);
            expect(value(await host.setGtdSetting({ requestId: generateUUID(), edit })).changed).toBe(false);
        }
    });

    it('a replay after a restart answers changed: false and keeps a later change to another GTD setting', async () => {
        freezeClock();
        await seed('base');
        const host = await openHost();
        const input = { requestId: generateUUID(), edit: { type: 'dailyReviewFocusStep' as const, value: false } };
        expect(value(await host.setGtdSetting(input)).changed).toBe(true);
        await useTaskStore.getState().updateSettings({ gtd: { ...useTaskStore.getState().settings.gtd, weeklyReview: { includeContextStep: false } } });
        const { result, wrote } = await replayAfterRestart((restarted) => restarted.setGtdSetting(input));
        expect(result).toEqual({ ok: true, value: { changed: false, deviceWrites: [] } });
        expect(wrote).toBe(false);
        expect(useTaskStore.getState().settings.gtd).toMatchObject({ dailyReview: { includeFocusStep: false }, weeklyReview: { includeContextStep: false } });
    });

    describe('exact retry after a failed save: one write, and the retry finishes the save', () => {
        it.each([
            ['feature switch', { type: 'pomodoro', value: true }, (saved: AppSettings) => expect(saved.features?.pomodoro).toBe(true)],
            ['top-level switch', { type: 'markdownEditorAssist', value: false }, (saved: AppSettings) => expect(saved.markdownEditorAssist).toBe(false)],
            ['gtd choice', { type: 'autoArchiveDays', value: 60 }, (saved: AppSettings) => expect(saved.gtd?.autoArchiveDays).toBe(60)],
            ['gtd group switch', { type: 'dailyReviewFocusStep', value: false }, (saved: AppSettings) => expect(saved.gtd?.dailyReview).toEqual({ includeFocusStep: false })],
            ['schedule time', { type: 'defaultScheduleTime', value: '1745' }, (saved: AppSettings) => expect(saved.gtd?.defaultScheduleTime).toBe('17:45')],
            ['pomodoro minutes', { type: 'pomodoroDurations', focusMinutes: '40', breakMinutes: '8' },
                (saved: AppSettings) => expect(saved.gtd?.pomodoro?.customDurations).toEqual({ focusMinutes: 40, breakMinutes: 8 })],
            ['default area', { type: 'defaultArea', value: 'a-errands' },
                (saved: AppSettings) => expect(saved.gtd).toMatchObject({ defaultAreaMode: 'fixed', defaultAreaId: 'a-errands' })],
            ['task editor preset', { type: 'taskEditorPreset', value: 'simple' },
                (saved: AppSettings) => expect(saved.gtd?.taskEditor?.order).toEqual(DEFAULT_TASK_EDITOR_ORDER)],
            ['field visibility', { type: 'taskEditorFieldVisible', field: 'timeEstimate', value: true }, (saved: AppSettings) => {
                expect(saved.features?.timeEstimates).toBe(true);
                expect(saved.gtd?.taskEditor?.hidden).not.toContain('timeEstimate');
            }],
            ['field section', { type: 'taskEditorFieldSection', field: 'location', value: 'basic' },
                (saved: AppSettings) => expect(saved.gtd?.taskEditor?.sections).toEqual({ location: 'basic' })],
            ['section open', { type: 'taskEditorSectionOpen', section: 'organization', value: true },
                (saved: AppSettings) => expect(saved.gtd?.taskEditor?.sectionOpen).toEqual({ organization: true })],
            ['reset', { type: 'taskEditorReset' }, (saved: AppSettings) => expect(saved.gtd?.taskEditor).toMatchObject({ sections: {}, sectionOpen: {} })],
        ] as const)('setGtdSetting: %s', async (_name, edit, check) => {
            freezeClock();
            const saveData = vi.fn().mockResolvedValue(undefined);
            await seed('base', saveData);
            const host = await openHost();
            const requestId = generateUUID();
            const run = () => host.setGtdSetting({ requestId, edit: edit as GtdSettingsEdit });
            saveData.mockRejectedValue(new Error('disk unavailable'));
            expect(await run()).toMatchObject({ ok: false, error: { code: 'SAVE_FAILED', message: 'disk unavailable' } });
            expect(writes).toHaveLength(1);
            saveData.mockResolvedValue(undefined);
            const retried = await run();
            expect(retried).toMatchObject({ ok: true, value: { changed: true, deviceWrites: [] } });
            expect(writes).toHaveLength(1);
            check((saveData.mock.lastCall?.[0] as { settings: AppSettings }).settings);

            const saves = saveData.mock.calls.length;
            expect(await run()).toEqual(retried);
            expect(saveData).toHaveBeenCalledTimes(saves);
        });


        it('setGtdSetting: task open mode (device only)', async () => {
            freezeClock();
            const saveData = vi.fn().mockResolvedValue(undefined);
            await seed('base', saveData);
            const host = await openHost();
            saveData.mockClear();
            saveData.mockRejectedValue(new Error('disk unavailable'));
            const requestId = generateUUID();
            const answer = { ok: true, value: { changed: false, deviceWrites: [{ key: OPEN_MODE_KEY, value: 'edit' }] } };
            expect(await host.setGtdSetting({ requestId, edit: { type: 'taskOpenMode', value: 'edit' } })).toEqual(answer);
            expect(await host.setGtdSetting({ requestId, edit: { type: 'taskOpenMode', value: 'edit' } })).toEqual(answer);
            expect(writes).toEqual([]);
            expect(saveData).not.toHaveBeenCalled();
        });
    });

    it('refuses input the screens do not offer', async () => {
        freezeClock();
        await seed('base');
        const host = await openHost();
        const invalid = { ok: false, error: { code: 'INVALID_INPUT' } };
        const send = (edit: unknown) => host.setGtdSetting({ requestId: generateUUID(), edit: edit as GtdSettingsEdit });
        expect(host.getGtdSettings({ taskOpenMode: 3 as never })).toMatchObject(invalid);
        for (const edit of [
            { type: 'defaultScheduleTime', value: '25:00' },
            { type: 'defaultScheduleTime', value: 'noon' },
            { type: 'focusTaskLimit', value: 4 },
            { type: 'defaultProjectFlowMode', value: 'serial' },
            { type: 'autoArchiveDays', value: 10 },
            { type: 'captureMethod', value: 'video' },
            { type: 'defaultArea', value: 'a-gone' },
            { type: 'defaultArea', value: 'a-missing' },
            { type: 'taskOpenMode', value: 'sideways' },
            { type: 'taskEditorPreset', value: 'custom' },
            { type: 'taskEditorFieldVisible', field: 'textDirection', value: true },
            { type: 'taskEditorFieldSection', field: 'textDirection', value: 'details' },
            { type: 'taskEditorFieldSection', field: 'tags', value: 'misc' },
            { type: 'taskEditorSectionOpen', section: 'basic', value: false },
            { type: 'taskEditorOrder', value: ['status', 'project'] },
            { type: 'taskEditorOrder', value: [...Array(18).fill('status')] },
            { type: 'pomodoroDurations', focusMinutes: 25, breakMinutes: '5' },
            { type: 'inboxSchedule', value: 'yes' },
            { type: 'inboxSchedule', value: true, extra: 1 },
            { type: 'taskEditorReset', value: true },
            { type: 'theme', value: 'dark' },
        ]) {
            expect(await send(edit)).toMatchObject(invalid);
        }
        expect(await host.setGtdSetting({ requestId: 'not-a-uuid', edit: { type: 'inboxSchedule', value: true } })).toMatchObject(invalid);
        expect(writes).toEqual([]);
    });

    it('is NOT_READY until storage is activated', async () => {
        setStorageAdapter(noopStorage);
        const host = createNativeHostContract();
        const notReady = { ok: false, error: { code: 'NOT_READY' } };
        expect(host.getGtdSettings()).toMatchObject(notReady);
        expect(await host.setGtdSetting({ requestId: generateUUID(), edit: { type: 'inboxSchedule', value: true } })).toMatchObject(notReady);
    });
});
