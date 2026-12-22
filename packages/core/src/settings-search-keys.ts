import { getEnglishI18nValue } from './i18n';


export type SettingsSearchPageId =
    | 'main'
    | 'gtd'
    | 'manage'
    | 'notifications'
    | 'sync'
    | 'data'
    | 'integrations'
    | 'advanced'
    | 'about';


export type SettingsSearchEntry = string | { key: string; section?: string };

export const SETTINGS_SEARCH_PAGE_KEYS: Record<SettingsSearchPageId, readonly SettingsSearchEntry[]> = {
    main: [
        'general',
        { key: 'appearance', section: 'lookAndFeel' },
        { key: 'density', section: 'lookAndFeel' },
        { key: 'textSize', section: 'lookAndFeel' },
        { key: 'fontFamily', section: 'lookAndFeel' },
        { key: 'showTaskAge', section: 'lookAndFeel' },
        { key: 'sidebarViews', section: 'lookAndFeel' },
        { key: 'weekStart', section: 'regionalFormats' },
        { key: 'dateFormat', section: 'regionalFormats' },
        { key: 'timeFormat', section: 'regionalFormats' },
        { key: 'globalQuickAddShortcut', section: 'input' },
        { key: 'undoNotifications', section: 'input' },
    ],
    gtd: [
        'gtd',
        'autoArchive',
        'defaultScheduleTime',
        'focusTaskLimit',
        'focusIncludeStartDates',
        'defaultProjectFlowMode',
        'features',
        { key: 'featureTimeline', section: 'features' },
        { key: 'featurePomodoro', section: 'features' },
        { key: 'pomodoroCustomPreset', section: 'features' },
        { key: 'pomodoroLinkTask', section: 'features' },
        { key: 'pomodoroAutoStartBreaks', section: 'features' },
        { key: 'pomodoroAutoStartFocus', section: 'features' },
        { key: 'pomodoroCompletionAlert', section: 'features' },
        'captureDefault',
        { key: 'defaultArea', section: 'captureDefault' },
        { key: 'quickAddAutoClean', section: 'captureDefault' },
        { key: 'fetchLinkTitles', section: 'captureDefault' },
        { key: 'naturalLanguageDates', section: 'captureDefault' },
        { key: 'markdownEditorAssist', section: 'captureDefault' },
        'weeklyReviewConfig',
        { key: 'weeklyReviewIncludeContextsStep', section: 'weeklyReviewConfig' },
        'inboxProcessing',
        { key: 'inboxDefaultMode', section: 'inboxProcessing' },
        { key: 'inboxTwoMinuteEnabled', section: 'inboxProcessing' },
        { key: 'inboxTwoMinuteFirst', section: 'inboxProcessing' },
        { key: 'inboxProjectFirst', section: 'inboxProcessing' },
        { key: 'inboxContextStepEnabled', section: 'inboxProcessing' },
        { key: 'inboxScheduleEnabled', section: 'inboxProcessing' },
        'taskEditorLayout',


        { key: 'taskEditorPresentation', section: 'taskEditorLayout' },
    ],
    manage: ['manage', 'manageAreas', 'managePeople', 'manageSomedaySections', 'manageContexts', 'manageTags'],
    notifications: [
        'notifications',
        'notificationsEnable',
        'taskReminderDefault',
        'startDateNotifications',
        'dueDateNotifications',
        'dateOnlyStartReminderTime',
        'dateOnlyDueReminderTime',
        'reviewAtNotifications',
        'weeklyReview',
        { key: 'weeklyReviewDay', section: 'weeklyReview' },
        { key: 'weeklyReviewTime', section: 'weeklyReview' },
        'dailyDigest',
        { key: 'dailyDigestMorning', section: 'dailyDigest' },
        { key: 'dailyDigestEvening', section: 'dailyDigest' },
    ],
    sync: [
        'sync',
        'syncBackend',

        { key: 'syncFolderLocation', section: 'syncBackend' },
        { key: 'cloudUrl', section: 'syncBackend' },
        { key: 'cloudToken', section: 'syncBackend' },
        'calendarFeed',


        'syncEncryption',
        'syncPreferences',
        'backgroundSync',
        'syncHistory',
        'recoverySnapshots',
    ],
    data: [
        'backup',
        { key: 'exportBackup', section: 'backup' },
        { key: 'exportCsv', section: 'backup' },
        { key: 'restoreBackup', section: 'backup' },
        { key: 'mergeBackup', section: 'backup' },
        'attachmentsCleanup',
        'archiveRetention',
        'diagnostics',
        { key: 'debugLogging', section: 'diagnostics' },
        { key: 'logFile', section: 'diagnostics' },
    ],
    integrations: [
        'integrations',
        'calendar',
        { key: 'calendarName', section: 'calendar' },
        { key: 'calendarUrl', section: 'calendar' },
        { key: 'calendarChooseLocalFile', section: 'calendar' },
        'externalCalendars',
        'calendarSystemTitle',
        { key: 'calendarPushTitle', section: 'calendarSystemTitle' },
        { key: 'calendarPushTarget', section: 'calendarSystemTitle' },
        { key: 'calendarPushIncludeStartDates', section: 'calendarSystemTitle' },
        'mcpTitle',
    ],
    advanced: [
        'advanced',
        { key: 'keybindings', section: 'keyboardAndWindow' },
        { key: 'windowDecorations', section: 'keyboardAndWindow' },
        { key: 'closeBehavior', section: 'keyboardAndWindow' },
        { key: 'showTray', section: 'keyboardAndWindow' },
        { key: 'launchAtStartup', section: 'keyboardAndWindow' },
        { key: 'localApiServer', section: 'automation' },
        { key: 'localApiPort', section: 'automation' },
        { key: 'localApiToken', section: 'automation' },
        { key: 'networkProxyUrl', section: 'network' },
    ],
    about: [
        'about',
        'version',
        'documentation',
        'github',
        'license',
    ],
};


export const SETTINGS_SEARCH_PAGE_TITLE_KEYS: Record<SettingsSearchPageId, string> = {
    main: 'settings.general',
    gtd: 'settings.gtd',
    manage: 'settings.manage',
    notifications: 'settings.notifications',
    sync: 'settings.sync',
    data: 'settings.data',
    integrations: 'settings.integrations',
    advanced: 'settings.advanced',
    about: 'settings.about',
};


const SEARCH_KEY_I18N_OVERRIDES: Record<string, string> = {
    keybindings: 'keybindings.helpTitle',
    manageAreas: 'areas.manage',
    managePeople: 'people.title',
    manageSomedaySections: 'viewSections.somedaySections',
    manageContexts: 'contexts.title',
    manageTags: 'tags.title',
    dateOnlyStartReminderTime: 'settings.dateOnlyStartReminders',
    dateOnlyDueReminderTime: 'settings.dateOnlyDueReminders',
};

export function resolveSettingsSearchI18nKey(key: string): string {
    return SEARCH_KEY_I18N_OVERRIDES[key] ?? `settings.${key}`;
}

export type SettingsSearchIndexEntry = {
    pageId: SettingsSearchPageId;
    key: string;
    section?: string;
};

export function getSettingsSearchEntries(pageId: SettingsSearchPageId): SettingsSearchIndexEntry[] {
    return SETTINGS_SEARCH_PAGE_KEYS[pageId].map((entry) =>
        typeof entry === 'string'
            ? { pageId, key: entry }
            : { pageId, key: entry.key, ...(entry.section ? { section: entry.section } : {}) },
    );
}


export function getSettingsSearchEntryKeys(pageId: SettingsSearchPageId): string[] {
    return SETTINGS_SEARCH_PAGE_KEYS[pageId].map((entry) => (typeof entry === 'string' ? entry : entry.key));
}

export const SETTINGS_SEARCH_PAGE_IDS = Object.keys(SETTINGS_SEARCH_PAGE_KEYS) as SettingsSearchPageId[];


export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchIndexEntry[] =
    SETTINGS_SEARCH_PAGE_IDS.flatMap((pageId) => getSettingsSearchEntries(pageId));


export const SETTINGS_SEARCH_MOBILE_EXCLUSIONS: Record<string, string> = {
    mcpTitle: 'Bundled local MCP server is available in the desktop app only.',
    featureTimeline: 'Timeline view exists on desktop only; the mobile GTD > Features screen has no row for it (#1145).',
    density: 'No adjustable list density setting on mobile.',
    textSize: 'Mobile follows the OS text-size setting automatically; no in-app override.',
    keybindings: 'No hardware-keyboard shortcuts configuration on mobile.',
    globalQuickAddShortcut: 'System-wide hotkey; no equivalent on mobile.',
    windowDecorations: 'Desktop window chrome; not applicable on mobile.',
    closeBehavior: 'Desktop window-close behavior (ask/tray/quit); mobile apps background instead of closing.',
    showTray: 'No system tray on mobile.',
    launchAtStartup: 'No user-facing autostart setting on mobile.',
    undoNotifications: 'Desktop-only preference; not present on mobile.',
    inboxDefaultMode: 'Mobile inbox processing has no guided/quick default-mode row.',
    inboxTwoMinuteFirst: 'Mobile inbox processing has no two-minute-rule ordering row.',
    taskEditorPresentation: 'Desktop-only card, inline, or modal task-editor choice; the mobile editor has one fixed presentation.',
    attachmentsCleanup: 'Desktop-only attachments cleanup section.',
    localApiServer: 'No local API server on mobile.',
    localApiPort: 'Part of the desktop-only local API server above.',
    localApiToken: 'Part of the desktop-only local API server above.',
    networkProxyUrl: 'Desktop-only HTTP proxy override.',
    calendarFeed: 'The self-hosted server\'s calendar subscription is published and revoked from desktop settings only (#952).',
    integrations: 'No mobile settings row for this desktop page (folds Obsidian + local calendar-file import, neither of which exists on mobile).',
    calendarName: 'Field of desktop\'s external-calendar add form; mobile\'s ICS subscription screen has its own labels.',
    calendarUrl: 'Field of desktop\'s external-calendar add form; mobile\'s ICS subscription screen has its own labels.',
    calendarSystemTitle: 'Desktop system-calendar (EventKit/EDS) integration; mobile uses expo-calendar with its own screen.',
    calendarPushTitle: 'Part of the desktop system-calendar integration above.',
    calendarPushTarget: 'Part of the desktop system-calendar integration above.',
    calendarPushIncludeStartDates: 'Part of the desktop system-calendar integration above.',
    calendarChooseLocalFile: 'No local .ics file picker on mobile (same Integrations page as obsidianVault above).',
    version: 'Mobile\'s About screen renders the version from expo-constants under its own label.',
    github: 'No repository link row on mobile\'s About screen.',
};


export type SettingsSearchResult = {
    pageId: SettingsSearchPageId;
    key: string;
    title: string;
    pageTitle: string;
    sectionKey?: string;
    sectionTitle?: string;


    keywords?: readonly string[];
};


export function buildSettingsSearchResults(
    translate: (i18nKey: string) => string | undefined,
    pageKeywords: Partial<Record<SettingsSearchPageId, readonly string[]>> = {},
): SettingsSearchResult[] {
    const resolve = (i18nKey: string): string | undefined => {
        const translated = translate(i18nKey);
        if (translated && translated !== i18nKey && translated.trim()) return translated.trim();
        return getEnglishI18nValue(i18nKey)?.trim() || undefined;
    };
    const results: SettingsSearchResult[] = [];
    for (const entry of SETTINGS_SEARCH_INDEX) {
        const title = resolve(resolveSettingsSearchI18nKey(entry.key));
        if (!title) continue;
        const pageTitle = resolve(SETTINGS_SEARCH_PAGE_TITLE_KEYS[entry.pageId]) ?? entry.pageId;
        const sectionTitle = entry.section
            ? resolve(resolveSettingsSearchI18nKey(entry.section))
            : undefined;
        results.push({
            pageId: entry.pageId,
            key: entry.key,
            title,
            pageTitle,
            ...(entry.section ? { sectionKey: entry.section } : {}),
            ...(sectionTitle ? { sectionTitle } : {}),


            ...(title === pageTitle && pageKeywords[entry.pageId]
                ? { keywords: pageKeywords[entry.pageId] }
                : {}),
        });
    }
    return results;
}


export function formatSettingsSearchPath(result: SettingsSearchResult): string {
    return result.sectionTitle ? `${result.pageTitle} → ${result.sectionTitle}` : result.pageTitle;
}


export function matchSettingsSearchResults(
    results: readonly SettingsSearchResult[],
    query: string,
    limit = 12,
): SettingsSearchResult[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const ranked: Array<{ result: SettingsSearchResult; rank: number }> = [];
    for (const result of results) {
        const title = result.title.toLowerCase();
        const rank = title.startsWith(q)
            ? 0
            : title.includes(q)
                ? 1
                : [result.sectionTitle, result.pageTitle, ...(result.keywords ?? [])]
                    .some((value) => value?.toLowerCase().includes(q))
                    ? 2
                    : -1;
        if (rank >= 0) ranked.push({ result, rank });
    }
    return ranked
        .map((entry, index) => ({ ...entry, index }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .slice(0, limit)
        .map((entry) => entry.result);
}


export function getSettingsSearchPageEnglishText(pageId: SettingsSearchPageId): string[] {
    return getSettingsSearchEntryKeys(pageId)
        .filter((key) => !(key in SETTINGS_SEARCH_MOBILE_EXCLUSIONS))
        .map((key) => getEnglishI18nValue(resolveSettingsSearchI18nKey(key)))
        .filter((value): value is string => Boolean(value && value.trim()));
}
