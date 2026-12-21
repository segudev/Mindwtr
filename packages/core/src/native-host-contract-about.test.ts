import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTranslator, resolveI18nText } from './i18n';
import { loadTranslations } from './i18n/i18n-loader';
import { createNativeHostContract, type NativeAboutHost, type NativeHostResult } from './native-host-contract';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings } from './types';

const NOW = Date.parse('2026-10-07T10:00:00.000Z');

const value = <T,>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value;
};

type Event = unknown[];
type GithubAnswer = { status: number; body?: unknown };


function device(options: { storage?: Record<string, string>; github?: GithubAnswer[]; feedbackStatus?: number; foss?: boolean; feedbackEndpointUrl?: string;
    releaseVersion?: string; heartbeatUrl?: string; channel?: string; isDev?: boolean; version?: string; releaseCandidateUpdates?: boolean } = {}) {
    const storage = new Map(Object.entries(options.storage ?? {}));
    const events: Event[] = [];
    const github = [...(options.github ?? [])];
    const host: NativeAboutHost = {
        app: {
            appName: 'Mindwtr', version: options.version ?? '1.3.4', releaseVersion: options.releaseVersion ?? '', build: '154', packageName: 'tech.dongdongbh.mindwtr',
            isFossBuild: options.foss ?? false, isDev: options.isDev ?? false, platform: 'android', platformVersion: 34, osRelease: '14',
            feedbackEndpointUrl: options.feedbackEndpointUrl ?? '', analyticsHeartbeatUrl: options.heartbeatUrl ?? '', analyticsHeartbeatChannel: options.channel ?? '',
            ...(options.releaseCandidateUpdates === undefined ? {} : { releaseCandidateUpdates: options.releaseCandidateUpdates }),
        },
        storage: {
            getItem: async (key) => storage.get(key) ?? null,
            setItem: async (key, next) => { events.push(['storage.set', key, next]); storage.set(key, next); },
            removeItem: async (key) => { events.push(['storage.remove', key]); storage.delete(key); },
        },
        fetcher: async (input, init) => {
            const url = String(input);
            const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
            if (body && typeof body.submittedAt === 'string') body.submittedAt = '<now>';
            events.push(['fetch', { url, method: init?.method ?? 'GET', headers: init?.headers ?? null, body: body ?? null }]);
            if (url.startsWith('https://api.github.com/')) {
                const next = github.shift();
                if (!next) throw new Error('No GitHub answer queued');
                return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body } as Response;
            }
            const status = options.feedbackStatus ?? 200;
            return { ok: status < 300, status, json: async () => ({}) } as Response;
        },
        locale: () => 'en-US',
        generateId: () => 'made-id',
        feedbackDiagnostics: async () => '{"ts":"2026-10-07T09:59:00.000Z","level":"warn","scope":"sync","message":"x"}',
        logWarn: () => undefined,
        logInfo: () => undefined,
    };
    return { host, storage, events };
}

let current: ReturnType<typeof device> | null = null;
async function openContract(bound: ReturnType<typeof device> | null, language = 'en', settings: AppSettings = {}, slot: 'about' | 'analyticsAbout' = 'about') {
    await flushPendingSave();
    resetForTests();
    let data = { tasks: [], projects: [], sections: [], areas: [], people: [], settings };
    setStorageAdapter({
        getData: async () => JSON.parse(JSON.stringify(data)),
        saveData: async (next) => { data = JSON.parse(JSON.stringify(next)); },
    });
    useTaskStore.setState({ error: null, persistenceFailure: null, isLoading: false, editLockCount: 0 } as never);
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    current = bound;
    const contract = createNativeHostContract(bound ? { [slot]: bound.host } : {});
    value(await contract.setLanguage({ storedLanguage: language, systemLocale: 'en-US' }));
    value(await contract.activate({ writeSafetyReady: true }));
    return contract;
}

const label = (language: string, key: string) => resolveI18nText(getTranslator(language), key, {});

describe('native host contract: Settings › About', () => {
    beforeAll(async () => {
        await loadTranslations('zh');
    });
    afterEach(() => {
        vi.useRealTimers();
        current = null;
    });

    it('the silent check asks once a day and answers the stored dot within it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
        const within = device({ storage: { 'mindwtr-update-last-check': String(NOW - 60_000), 'mindwtr-update-available': 'true' } });
        let contract = await openContract(within);
        expect(value(await contract.runAboutUpdateCheck({ mode: 'silent', installerSource: 'play-store', play: null, marketAvailable: true }))).toEqual({ badge: true, notices: [] });
        expect(within.events).toEqual([]);

        const stale = device({ storage: { 'mindwtr-update-last-check': String(NOW - 25 * 60 * 60 * 1000) } });
        contract = await openContract(stale);
        const answer = value(await contract.runAboutUpdateCheck({ mode: 'silent', installerSource: 'play-store',
            play: { value: { updateAvailable: true, availableVersionCode: 160 } }, marketAvailable: true }));
        expect(answer).toEqual({ badge: true, notices: [] });
        expect(stale.events).toEqual([
            ['storage.set', 'mindwtr-update-last-check', String(NOW)],
            ['storage.set', 'mindwtr-update-available', 'true'],
            ['storage.remove', 'mindwtr-update-latest'],
        ]);

        const foss = device({ foss: true });
        contract = await openContract(foss);
        expect(value(await contract.runAboutUpdateCheck({ mode: 'silent', installerSource: 'sideload', play: null, marketAvailable: false }))).toEqual({ badge: null, notices: [] });
        expect(foss.events).toEqual([]);
    });

    it('says whether a check is due before the host asks Google Play, so Play is asked only when core checks', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
        const within = device({ storage: { 'mindwtr-update-last-check': String(NOW - 60_000) } });
        let contract = await openContract(within);
        expect(value(await contract.isAboutUpdateCheckDue({ mode: 'silent' }))).toEqual({ due: false });
        expect(value(await contract.isAboutUpdateCheckDue({ mode: 'manual' }))).toEqual({ due: true });
        expect(within.events).toEqual([]);
        contract = await openContract(device({ storage: { 'mindwtr-update-last-check': String(NOW - 25 * 60 * 60 * 1000) } }));
        expect(value(await contract.isAboutUpdateCheckDue({ mode: 'silent' }))).toEqual({ due: true });
        contract = await openContract(device({ foss: true }));
        expect(value(await contract.isAboutUpdateCheckDue({ mode: 'manual' }))).toEqual({ due: false });
        expect(await contract.isAboutUpdateCheckDue({ mode: 'later' as never })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    });

    it('a check Play was not asked for (its preflight failed) neither falls back to GitHub nor writes the dot', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
        const bound = device({ storage: { 'mindwtr-update-last-check': String(NOW - 25 * 60 * 60 * 1000) }, github: [{ status: 200, body: { tag_name: 'v9.9.9' } }] });
        const getItem = bound.host.storage.getItem;
        let failNext = true;
        bound.host.storage.getItem = async (key) => {
            if (failNext) { failNext = false; throw new Error('storage busy'); }
            return getItem(key);
        };
        const contract = await openContract(bound);

        expect(await contract.isAboutUpdateCheckDue({ mode: 'silent' })).toMatchObject({ ok: false });
        for (const mode of ['silent', 'manual'] as const) {
            expect(value(await contract.runAboutUpdateCheck({ mode, installerSource: 'play-store', play: null, marketAvailable: true }))).toEqual({ badge: null, notices: [] });
        }
        expect(bound.events).toEqual([]);

        bound.storage.set('mindwtr-update-last-check', String(NOW - 60_000));
        bound.storage.set('mindwtr-update-available', 'true');
        expect(value(await contract.runAboutUpdateCheck({ mode: 'silent', installerSource: 'unknown', play: null, marketAvailable: true }))).toEqual({ badge: true, notices: [] });
        expect(bound.events).toEqual([]);
    });

    it('reads the install from Play\'s installer and the referrer, as RN does', async () => {
        let contract = await openContract(device());
        const source = (referrer: string | null, installerPackageName: string | null) => value(contract.getAboutInstallerSource({ referrer, installerPackageName })).source;
        expect(source('', 'com.android.vending')).toBe('play-store');
        expect(source(null, 'com.android.vending')).toBe('play-store');
        expect(source('utm_source=google-play', null)).toBe('play-store');
        expect(source('', null)).toBe('sideload');

        expect(source(null, null)).toBe('unknown');
        contract = await openContract(device({ foss: true }));
        expect(source('utm_source=google-play', 'com.android.vending')).toBe('sideload');
        expect(contract.getAboutInstallerSource({ referrer: 1 as never, installerPackageName: null })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    });

    it('a native release candidate is offered only newer release candidates, never a React Native stable', async () => {
        const release = (tag: string, prerelease: boolean, draft = false) => ({ tag_name: tag, prerelease, draft, html_url: `https://github.com/dongdongbh/Mindwtr/releases/tag/${tag}` });
        const rc = { version: '1.4.0', releaseVersion: 'v1.4.0-rc.1', releaseCandidateUpdates: true };
        const newer = device({ ...rc, github: [{ status: 200, body: [release('v1.4.1', false), release('v1.4.0-rc.9', true, true), release('v1.4.0-rc.2', true), release('v1.3.9-rc.3', true)] }] });
        let contract = await openContract(newer);
        const offered = value(await contract.runAboutUpdateCheck({ mode: 'manual', installerSource: 'sideload', play: null, marketAvailable: false }));
        expect(offered.badge).toBe(true);
        expect(offered.notices).toHaveLength(1);
        expect(offered.notices[0]).toMatchObject({ kind: 'alert' });
        expect((offered.notices[0] as { message: string }).message).toContain('v1.4.0-rc.1 → v1.4.0-rc.2');
        expect((offered.notices[0] as { buttons: { url?: string }[] }).buttons[1].url).toBe('https://github.com/dongdongbh/Mindwtr/releases/tag/v1.4.0-rc.2');
        expect(newer.events.find((event) => event[0] === 'fetch')![1]).toMatchObject({ url: 'https://api.github.com/repos/dongdongbh/Mindwtr/releases?per_page=30' });

        contract = await openContract(device({ ...rc, github: [{ status: 200, body: [release('v1.4.5', false), release('v1.4.0-rc.1', true)] }] }));
        const stableOnly = value(await contract.runAboutUpdateCheck({ mode: 'manual', installerSource: 'sideload', play: null, marketAvailable: false }));
        expect(stableOnly.badge).toBe(false);
        expect(stableOnly.notices[0]).toMatchObject({ kind: 'toast', tone: 'success' });

        contract = await openContract(device({ ...rc, github: [{ status: 200, body: [release('v1.4.5', false)] }] }));
        expect(value(await contract.runAboutUpdateCheck({ mode: 'manual', installerSource: 'play-store', play: { error: 'Play unavailable' }, marketAvailable: true })).badge).toBe(false);

        contract = await openContract(device({ version: '1.4.0', releaseVersion: 'v1.4.0-rc.1', github: [{ status: 200, body: release('v1.4.5', false) }] }));
        expect(value(await contract.runAboutUpdateCheck({ mode: 'manual', installerSource: 'sideload', play: null, marketAvailable: false })).badge).toBe(true);
    });

    it('a FOSS build\'s Check for updates is RN\'s info toast', async () => {
        const contract = await openContract(device({ foss: true }));
        const t = getTranslator('en');
        expect(value(await contract.runAboutUpdateCheck({ mode: 'manual', installerSource: 'sideload', play: null, marketAvailable: false })).notices).toEqual([{
            kind: 'toast', title: resolveI18nText(t, 'settings.aboutMobile.updatesAreManagedByYourDistributionSource', {}),
            message: resolveI18nText(t, 'settings.aboutMobile.inAppUpdateChecksAreDisabledInThisFossBuild', {}), tone: 'info', durationMs: 4800,
        }]);
    });

    it('rate and links open RN\'s urls', async () => {
        const contract = await openContract(device());
        const about = value(contract.getAboutSettings({ installerSource: 'play-store' }));
        expect([about.rate.urls[0], ...['website', 'tutorials', 'privacy', 'terms', 'sponsor'].map((id) => about.rows.find((row) => row.id === id)!.url)]).toEqual([
            'market://details?id=tech.dongdongbh.mindwtr', 'https://mindwtr.app', 'https://youtube.com/playlist?list=PLLwV6zeTfB_k',
            'https://mindwtr.app/privacy', 'https://mindwtr.app/terms', 'https://mindwtr.app/donate?src=app_about',
        ]);
        expect(about.rate.urls[1]).toBe('https://play.google.com/store/apps/details?id=tech.dongdongbh.mindwtr');
    });


    it('refuses a blank message and an invalid email with RN\'s lines, sending nothing', async () => {
        const bound = device({ feedbackEndpointUrl: 'https://feedback.example.test/submit' });
        const contract = await openContract(bound);
        const draft = { category: 'bug', message: ' ', email: '', location: '', includeDiagnostics: false };
        expect(value(await contract.submitAboutFeedback({ draft, installerSource: 'sideload' })).refused).toBe(label('en', 'settings.feedbackRequired'));
        expect(value(await contract.submitAboutFeedback({ draft: { ...draft, message: 'x', email: 'a@b' }, installerSource: 'sideload' })).refused)
            .toBe(label('en', 'settings.feedbackInvalidEmail'));
        expect(bound.events).toEqual([]);
        expect(contract.submitAboutFeedback({ draft: { ...draft, location: 'kitchen' }, installerSource: 'sideload' })).resolves.toMatchObject({ ok: false });
    });

    it('sends the heartbeat with the synced profile id, and nothing when it is off, a dev build or unset', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
        const config = { heartbeatUrl: 'https://analytics.example.test/', releaseVersion: '1.3.4-rc.2' };
        const profile = device({ ...config, storage: { 'mindwtr-analytics-distinct-id': ' stored-id ' } });
        let contract = await openContract(profile, 'en', { analyticsProfileId: 'profile-1' });
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: true });
        expect((profile.events[0][1] as { body: unknown }).body).toMatchObject({ distinct_id: 'stored-id', profile_id: 'profile-1' });
        const off = device(config);
        contract = await openContract(off, 'en', { analytics: { heartbeatEnabled: false } });
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: false });
        expect(off.events).toEqual([]);
        const dev = device({ ...config, isDev: true });
        contract = await openContract(dev);
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: false });
        expect(dev.events).toEqual([]);
        const unset = device();
        contract = await openContract(unset);
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: false });
        expect(unset.events).toEqual([]);
    });

    it('sends the iOS heartbeat like RN iOS from a heartbeat-only host, iPad counted as a tablet', async () => {
        const bound = device({ heartbeatUrl: 'https://analytics.example.test/', version: '1.4.0', releaseVersion: 'v1.4.0-rc.1' });
        bound.host.app = { ...bound.host.app, platform: 'ios', platformVersion: '17.5.1', osRelease: '17.5.1', isPad: true };
        const contract = await openContract(bound, 'en', {}, 'analyticsAbout');
        expect(value(contract.getDataSettings()).diagnostics.analytics?.edit).toEqual({ type: 'analyticsOptOut', value: true });
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: true });
        const fetches = bound.events.filter((event) => event[0] === 'fetch');
        expect(fetches).toHaveLength(1);
        const sent = fetches[0][1] as { url: string; method: string; body: Record<string, string> };
        expect(sent.url).toBe('https://analytics.example.test/');
        expect(sent.method).toBe('POST');
        expect(sent.body).toEqual({ distinct_id: 'made-id', profile_id: useTaskStore.getState().settings.analyticsProfileId, platform: 'ios',
            channel: 'app-store', app_version: '1.4.0-rc.1', version: '1.4.0-rc.1', device_class: 'tablet', os_major: 'ios-17', locale: 'en-US' });
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: false });
        expect(bound.events.filter((event) => event[0] === 'fetch')).toHaveLength(1);
    });

    it('sends the device model with the heartbeat and drops characters outside the model alphabet', async () => {
        const bound = device({ heartbeatUrl: 'https://analytics.example.test/', version: '1.4.0', releaseVersion: 'v1.4.0' });
        bound.host.app = { ...bound.host.app, platform: 'android', platformVersion: 36, osRelease: '16', deviceModel: ' samsung SM-F966U\u0000<x> ' };
        const contract = await openContract(bound, 'en', {}, 'analyticsAbout');
        expect(value(await contract.sendAboutHeartbeat())).toEqual({ sent: true });
        const sent = bound.events.filter((event) => event[0] === 'fetch')[0][1] as { body: Record<string, string> };
        expect(sent.body.device_model).toBe('samsung SM-F966Ux');
        expect(sent.body.device_class).toBe('phone');
    });

    it('sends RN\'s opt-out event once after the opt-out is saved, and re-arms it after opting back in', async () => {
        const bound = device({ heartbeatUrl: 'https://analytics.example.test/', storage: { 'mindwtr-analytics-distinct-id': 'rn-id' } });
        bound.host.app = { ...bound.host.app, platform: 'ios', platformVersion: '17.5.1', osRelease: '17.5.1' };
        const contract = await openContract(bound, 'en', {}, 'analyticsAbout');
        const optOuts = () => bound.events.filter((event) => event[0] === 'fetch')
            .map((event) => (event[1] as { body: Record<string, string> }).body)
            .filter((body) => body.event === 'opt_out');
        expect(value(await contract.setDataSetting({ requestId: '00000000-0000-4000-8000-000000000011', edit: { type: 'analyticsOptOut', value: true } })).changed).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(optOuts()).toHaveLength(0);
        expect(bound.storage.has('mindwtr-analytics-opt-out-sent')).toBe(false);
        expect(value(await contract.syncAboutAnalyticsOptOut())).toEqual({ sent: true });
        expect(optOuts()).toHaveLength(1);
        expect(optOuts()[0]).toMatchObject({ distinct_id: 'rn-id', analytics_enabled: 'false' });
        expect(value(await contract.syncAboutAnalyticsOptOut())).toEqual({ sent: false });
        expect(optOuts()).toHaveLength(1);
        await useTaskStore.getState().updateSettings({ analytics: { heartbeatEnabled: true } });
        expect(value(await contract.syncAboutAnalyticsOptOut())).toEqual({ sent: false });
        await useTaskStore.getState().updateSettings({ analytics: { heartbeatEnabled: false } });
        expect(value(await contract.syncAboutAnalyticsOptOut())).toEqual({ sent: true });
        expect(optOuts()).toHaveLength(2);
    });

    it('asks for the store review only when due, recording the attempt first, on Android and iOS', async () => {
        const day = 24 * 60 * 60 * 1000;
        const days = (count: number) => Array.from({ length: count }, (_, index) => new Date(NOW - index * day).toISOString().slice(0, 10));
        const state = (extra: Record<string, unknown> = {}) => JSON.stringify({ firstSeenAt: new Date(NOW - 20 * day).toISOString(), activeDayKeys: days(8), ...extra });
        const cases: { name: string; requested?: true; stored?: string; foss?: boolean; hasAction?: boolean }[] = [
            { name: 'eligible', requested: true, stored: state() },
            { name: 'no state yet' },
            { name: 'unreadable state', stored: '{' },
            { name: 'too new', stored: state({ firstSeenAt: new Date(NOW - 3 * day).toISOString() }) },
            { name: 'too few active days', stored: state({ activeDayKeys: days(3) }) },
            { name: 'recent attempt', stored: state({ storeReview: { lastAttemptAt: new Date(NOW - 30 * day).toISOString(), attemptCount: 1 } }) },
            { name: 'old attempt', requested: true, stored: state({ storeReview: { lastAttemptAt: new Date(NOW - 100 * day).toISOString(), attemptCount: 1 } }) },
            { name: 'recent other prompt', stored: state({ lastInterruptivePromptAt: new Date(NOW - 2 * day).toISOString() }) },
            { name: 'no review action', stored: state(), hasAction: false },
            { name: 'foss build', stored: state(), foss: true },
        ];
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
        for (const platform of ['android', 'ios'] as const) {
            for (const entry of cases) {
                const bound = device({ foss: entry.foss, storage: entry.stored === undefined ? {} : { 'mindwtr:local-user-prompts:v1': entry.stored } });
                bound.host.app = { ...bound.host.app, platform };
                const contract = await openContract(bound);
                const answer = value(await contract.attemptAboutStoreReview({ storeReviewAvailable: entry.hasAction ?? true }));
                expect(answer.request, `${platform} ${entry.name}`).toBe(entry.requested ?? false);
                const kept = bound.storage.get('mindwtr:local-user-prompts:v1');
                if (entry.requested) {
                    expect(JSON.parse(kept!).storeReview, `${platform} ${entry.name}`).toMatchObject({ lastAttemptAt: new Date(NOW).toISOString() });
                } else {
                    expect(kept, `${platform} ${entry.name}`).toBe(entry.stored);
                }
            }
        }
    });

    it('draws Data\'s analytics switch in a build with the heartbeat, and opts out as RN does', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
        const t = getTranslator('en');
        const none = await openContract(device());
        expect(value(none.getDataSettings()).diagnostics.analytics).toBeNull();
        expect(none.setDataSetting({ requestId: '00000000-0000-4000-8000-000000000001', edit: { type: 'analyticsOptOut', value: true } }))
            .resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
        const bound = device({ heartbeatUrl: 'https://analytics.example.test/', storage: { 'mindwtr-analytics-distinct-id': 'id-6' } });
        const contract = await openContract(bound);
        const analytics = value(contract.getDataSettings()).diagnostics.analytics!;
        expect(analytics).toEqual({
            label: t('settings.analyticsHeartbeat'), description: t('settings.analyticsHeartbeatDesc'), value: false,
            edit: { type: 'analyticsOptOut', value: true },
            confirm: { title: t('settings.analyticsHeartbeatDisableTitle'), message: t('settings.analyticsHeartbeatDisableDesc'),
                keepLabel: t('settings.analyticsHeartbeatKeepEnabled'), disableLabel: t('settings.analyticsHeartbeatDisableConfirm') },
        });
        expect(value(await contract.setDataSetting({ requestId: '00000000-0000-4000-8000-000000000002', edit: analytics.edit })).changed).toBe(true);
        await vi.waitFor(() => expect(bound.storage.get('mindwtr-analytics-opt-out-sent')).toBe(new Date(NOW).toISOString()));
        expect(useTaskStore.getState().settings.analytics?.heartbeatEnabled).toBe(false);
        const optOut = bound.events.find((event) => event[0] === 'fetch')![1] as { body: Record<string, string> };
        expect(optOut.body).toMatchObject({ event: 'opt_out', analytics_enabled: 'false', distinct_id: 'id-6' });

        const sends = bound.events.length;
        expect(value(await contract.setDataSetting({ requestId: '00000000-0000-4000-8000-000000000002', edit: analytics.edit })).changed).toBe(true);
        expect(bound.events.length).toBe(sends);
        const back = value(contract.getDataSettings()).diagnostics.analytics!;
        expect(back).toMatchObject({ value: true, edit: { type: 'analyticsOptOut', value: false } });
        expect(value(await contract.setDataSetting({ requestId: '00000000-0000-4000-8000-000000000003', edit: back.edit })).changed).toBe(true);
        await vi.waitFor(() => expect(bound.storage.has('mindwtr-analytics-opt-out-sent')).toBe(false));
        expect(useTaskStore.getState().settings.analytics?.heartbeatEnabled).toBe(true);
    });

    it('answers ACTION_FAILED without an About host', async () => {
        const contract = await openContract(null);
        expect(contract.getAboutSettings({ installerSource: 'sideload' })).toMatchObject({ ok: false, error: { code: 'ACTION_FAILED' } });
        expect(current).toBeNull();
    });
});
