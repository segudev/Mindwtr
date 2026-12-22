import { thingsLabel } from '../../things/ThingsGlyph';
import { thingsDesktop } from '../../../lib/things-desktop';
import { Select } from '../../ui/Select';
import {
    type GlobalQuickAddShortcutSetting,
    formatGlobalQuickAddShortcutForDisplay,
    getGlobalQuickAddShortcutOptions,
    isPresetGlobalQuickAddShortcut,
    recordGlobalQuickAddShortcut,
    type ShortcutRecorderProblem,
} from '../../../lib/global-quick-add-shortcut';
import { formatI18nTemplate, normalizeWeekStartSetting, resolveFeatureFlags, useTaskStore, type TranslateFn } from '@mindwtr/core';
import type { DesktopThemeMode } from '../../../lib/theme';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { Switch } from '../../ui/Switch';
import { SettingRow, SettingsCard, SettingsDisclosureCard, SettingsSectionHeader } from './SettingRow';
import { useUiStore } from '../../../store/ui-store';
import { HIDEABLE_SIDEBAR_VIEW_IDS, type HideableSidebarViewId } from '../../../lib/sidebar-views';
import { canListInstalledFonts, loadInstalledFontFamilies } from '../../../lib/font-family';
import { AutocompleteTextInput } from '../../ui/AutocompleteTextInput';
import { systemShortDateExample } from '../../../lib/system-locale';

type ThemeMode = DesktopThemeMode;
type DensityMode = 'comfortable' | 'compact' | 'condensed';
type TextSizeMode = 'small' | 'default' | 'large' | 'extra-large';
type WeekStart = 'system' | 'sunday' | 'monday' | 'saturday';
type DateFormatSetting = 'system' | 'dmy' | 'mdy' | 'ymd';
type TimeFormatSetting = 'system' | '12h' | '24h';

type Labels = {
    lookAndFeel: string;
    localization: string;
    regionalFormats: string;
    input: string;
    windowBehavior: string;
    appearance: string;
    density: string;
    densityDesc: string;
    densityComfortable: string;
    densityCompact: string;
    densityCondensed: string;
    textSize: string;
    textSizeDesc: string;
    textSizeSmall: string;
    textSizeDefault: string;
    textSizeLarge: string;
    textSizeExtraLarge: string;
    fontFamily: string;
    fontFamilyDesc: string;
    fontFamilyDefault: string;
    fontFamilyPlaceholder: string;
    showTaskAge: string;
    showTaskAgeDesc: string;
    sidebarViews: string;
    sidebarViewsDesc: string;
    navAgenda: string;
    navNext: string;
    navSomeday: string;
    navWaiting: string;
    navReference: string;
    navCalendar: string;
    navReview: string;
    navContexts: string;
    navBoard: string;
    navTimeline: string;
    navHistory: string;
    navTrash: string;
    system: string;
    light: string;
    dark: string;
    eink: string;
    nord: string;
    catppuccinMacchiato: string;
    dracula: string;
    gruvboxLight: string;
    gruvboxDark: string;
    sepia: string;
    oled: string;
    weekStart: string;
    weekStartSunday: string;
    weekStartMonday: string;
    weekStartSaturday: string;
    weekStartSystem: string;
    dateFormat: string;
    dateFormatSystem: string;
    dateFormatDmy: string;
    dateFormatMdy: string;
    dateFormatYmd: string;
    timeFormat: string;
    timeFormatSystem: string;
    timeFormat12h: string;
    timeFormat24h: string;
    keybindings: string;
    keybindingsDesc: string;
    undoNotifications: string;
    undoNotificationsDesc: string;
    globalQuickAddShortcut: string;
    globalQuickAddShortcutDesc: string;
    keybindingStandard: string;
    keybindingVim: string;
    keybindingEmacs: string;
    viewShortcuts: string;
    windowDecorations: string;
    windowDecorationsDesc: string;
    closeBehavior: string;
    closeBehaviorDesc: string;
    closeBehaviorAsk: string;
    closeBehaviorTray: string;
    closeBehaviorQuit: string;
    launchAtStartup: string;
    launchAtStartupDesc: string;
    showTray: string;
    showTrayDesc: string;
};

export type SettingsMainPageProps = Pick<SettingsKeyboardWindowProps, 'showCloseBehavior' | 'closeBehavior' | 'onCloseBehaviorChange'> & {
    t: Labels;
    translate: TranslateFn;
    themeMode: ThemeMode;
    onThemeChange: (mode: ThemeMode) => void;
    densityMode: DensityMode;
    onDensityChange: (mode: DensityMode) => void;
    textSizeMode: TextSizeMode;
    onTextSizeChange: (mode: TextSizeMode) => void;

    fontFamily: string;
    onFontFamilyChange: (value: string) => void;
    showTaskAge: boolean;
    onShowTaskAgeChange: (enabled: boolean) => void;
    weekStart: WeekStart;
    onWeekStartChange: (weekStart: WeekStart) => void;
    dateFormat: DateFormatSetting;
    onDateFormatChange: (format: DateFormatSetting) => void;
    timeFormat: TimeFormatSetting;
    onTimeFormatChange: (format: TimeFormatSetting) => void;
    globalQuickAddShortcut: GlobalQuickAddShortcutSetting;
    onGlobalQuickAddShortcutChange: (shortcut: GlobalQuickAddShortcutSetting) => void;
    undoNotificationsEnabled: boolean;
    onUndoNotificationsChange: (enabled: boolean) => void;
};

export type SettingsKeyboardWindowProps = {
    onOpenHelp: () => void;
    keybindingStyle: 'vim' | 'emacs' | 'standard';
    onKeybindingStyleChange: (style: 'vim' | 'emacs' | 'standard') => void;
    windowDecorationsEnabled: boolean;
    onWindowDecorationsChange: (enabled: boolean) => void;
    showCloseBehavior?: boolean;
    closeBehavior?: 'ask' | 'tray' | 'quit';
    onCloseBehaviorChange?: (behavior: 'ask' | 'tray' | 'quit') => void;
    showLaunchAtStartup?: boolean;
    launchAtStartupEnabled?: boolean;
    launchAtStartupLoading?: boolean;
    onLaunchAtStartupChange?: (enabled: boolean) => void;
    showTrayToggle?: boolean;
    trayVisible?: boolean;
    onTrayVisibleChange?: (visible: boolean) => void;
};

const selectCls =
    "text-[13px] bg-muted/50 text-foreground border border-border rounded-md px-2.5 py-1.5 hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40";

export function SettingsMainPage({
    t,
    translate,
    themeMode,
    onThemeChange,
    densityMode,
    onDensityChange,
    textSizeMode,
    onTextSizeChange,
    fontFamily,
    onFontFamilyChange,
    showTaskAge,
    onShowTaskAgeChange,
    weekStart,
    onWeekStartChange,
    dateFormat,
    onDateFormatChange,
    timeFormat,
    onTimeFormatChange,
    globalQuickAddShortcut,
    onGlobalQuickAddShortcutChange,
    undoNotificationsEnabled,
    onUndoNotificationsChange,
    showCloseBehavior,
    closeBehavior,
    onCloseBehaviorChange,
}: SettingsMainPageProps) {
    const globalQuickAddOptions = getGlobalQuickAddShortcutOptions(translate);
    const quickAddShortcutValue = globalQuickAddShortcut;
    const weekStartDescription = weekStart === 'monday'
        ? t.weekStartMonday
        : weekStart === 'saturday'
            ? t.weekStartSaturday
            : weekStart === 'sunday'
                ? t.weekStartSunday
                : t.weekStartSystem;

    const [sidebarViewsOpen, setSidebarViewsOpen] = useState(false);
    const [regionalFormatsOpen, setRegionalFormatsOpen] = useState(false);
    const hiddenSidebarViews = useUiStore((state) => state.hiddenSidebarViews);
    const setSidebarViewHidden = useUiStore((state) => state.setSidebarViewHidden);
    const shownOptInSidebarViews = useUiStore((state) => state.shownOptInSidebarViews);
    const setOptInSidebarViewShown = useUiStore((state) => state.setOptInSidebarViewShown);
    const timelineEnabled = useTaskStore((state) => resolveFeatureFlags(state.settings).timeline);
    const sidebarViewLabels: Record<HideableSidebarViewId, string> = {
        agenda: t.navAgenda,
        someday: t.navSomeday,
        waiting: t.navWaiting,
        reference: t.navReference,
        calendar: t.navCalendar,
        review: t.navReview,
        contexts: t.navContexts,
        board: t.navBoard,
        timeline: t.navTimeline,
        done: t.navHistory,
        archived: t.navHistory,
        trash: t.navTrash,
    };

    const hideableSidebarViewOptions = HIDEABLE_SIDEBAR_VIEW_IDS
        .filter((id) => (id !== 'timeline' || timelineEnabled) && id !== 'archived')
        .map((id) => {
            const ids = (id === 'done' ? ['done', 'archived'] : [id]) as HideableSidebarViewId[];
            const visible = !ids.every((hiddenId) => hiddenSidebarViews.includes(hiddenId));
            return {
                key: ids.join('+'),
                label: sidebarViewLabels[id],
                visible,
                toggle: () => ids.forEach((hiddenId) => setSidebarViewHidden(hiddenId, visible)),
            };
        });
    const nextActionsShown = shownOptInSidebarViews.includes('next');
    const sidebarViewOptions = [
        hideableSidebarViewOptions[0],
        { key: 'next', label: t.navNext, visible: nextActionsShown, toggle: () => setOptInSidebarViewShown('next', !nextActionsShown) },
        ...hideableSidebarViewOptions.slice(1),
    ];

    return (
        <div className="space-y-5">
            <SettingsSectionHeader>{t.lookAndFeel}</SettingsSectionHeader>
            <SettingsCard>
                <SettingRow padded
                    settingsKey="appearance"
                    title={t.appearance}
                    description={thingsDesktop ? undefined : `${t.system} / ${t.system} (${t.light} / OLED ${t.dark}) / ${t.light} / ${t.dark} / ${t.eink} / ${t.nord} / ${t.catppuccinMacchiato} / ${t.dracula} / ${t.gruvboxLight} / ${t.gruvboxDark} / ${t.sepia} / ${t.oled}`}
                >
                    <Select
                        aria-label={t.appearance}
                        value={thingsDesktop && !['system', 'light', 'dark'].includes(themeMode) ? (themeMode === 'system-oled' ? 'system' : document.documentElement.classList.contains('dark') ? 'dark' : 'light') : themeMode}
                        onChange={(e) => onThemeChange(e.target.value as ThemeMode)}
                        className={selectCls}
                    >
                        <option value="system">{t.system}</option>
                        <option value="light">{t.light}</option>
                        <option value="dark">{t.dark}</option>
                        {!thingsDesktop && <>
                            <option value="system-oled">{t.system} ({t.light} / OLED {t.dark})</option>
                        <option value="eink">{t.eink}</option>
                        <option value="nord">{t.nord}</option>
                        <option value="catppuccin-macchiato">{t.catppuccinMacchiato}</option>
                        <option value="dracula">{t.dracula}</option>
                        <option value="gruvbox-light">{t.gruvboxLight}</option>
                        <option value="gruvbox-dark">{t.gruvboxDark}</option>
                        <option value="sepia">{t.sepia}</option>
                        <option value="oled">{t.oled}</option>
                        </>}
                    </Select>
                </SettingRow>
                {thingsDesktop && showCloseBehavior && onCloseBehaviorChange && (
                    <SettingRow padded settingsKey="closeBehavior" title={thingsLabel('closeWindow')}>
                        <Select
                            aria-label={thingsLabel('closeWindow')}
                            value={closeBehavior}
                            onChange={(event) => onCloseBehaviorChange(event.target.value as 'ask' | 'tray' | 'quit')}
                            className={selectCls}
                        >
                            <option value="ask">{thingsLabel('ask')}</option>
                            <option value="tray">{thingsLabel('hide')}</option>
                            <option value="quit">{thingsLabel('quit')}</option>
                        </Select>
                    </SettingRow>
                )}
                {!thingsDesktop && <>
                <SettingRow padded settingsKey="density" title={t.density} description={t.densityDesc}>
                    <Select
                        aria-label={t.density}
                        value={densityMode}
                        onChange={(e) => onDensityChange(e.target.value as DensityMode)}
                        className={selectCls}
                    >
                        <option value="comfortable">{t.densityComfortable}</option>
                        <option value="compact">{t.densityCompact}</option>
                        <option value="condensed">{t.densityCondensed}</option>
                    </Select>
                </SettingRow>
                <SettingRow padded settingsKey="textSize" title={t.textSize} description={t.textSizeDesc}>
                    <Select
                        aria-label={t.textSize}
                        value={textSizeMode}
                        onChange={(e) => onTextSizeChange(e.target.value as TextSizeMode)}
                        className={selectCls}
                    >
                        <option value="small">{t.textSizeSmall}</option>
                        <option value="default">{t.textSizeDefault}</option>
                        <option value="large">{t.textSizeLarge}</option>
                        <option value="extra-large">{t.textSizeExtraLarge}</option>
                    </Select>
                </SettingRow>
                <SettingRow padded settingsKey="fontFamily" title={t.fontFamily} description={t.fontFamilyDesc}>
                    <FontFamilyControl t={t} value={fontFamily} onChange={onFontFamilyChange} />
                </SettingRow>
                <SettingRow padded settingsKey="showTaskAge" title={t.showTaskAge} description={t.showTaskAgeDesc}>
                    <Switch
                        checked={showTaskAge}
                        aria-label={t.showTaskAge}
                        onCheckedChange={() => onShowTaskAgeChange(!showTaskAge)}
                    />
                </SettingRow>
            {
                                                                                          }
            <div data-settings-key="sidebarViews" className="p-4 flex flex-col gap-3">
                    <button
                        type="button"
                        aria-expanded={sidebarViewsOpen}
                        onClick={() => setSidebarViewsOpen((prev) => !prev)}
                        className="flex w-full items-center justify-between gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-md"
                    >
                        <span>
                            <span className="block font-medium">{t.sidebarViews}</span>
                            <span className="block text-sm text-muted-foreground">{t.sidebarViewsDesc}</span>
                        </span>
                        <ChevronDown
                            className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', sidebarViewsOpen && 'rotate-180')}
                            aria-hidden="true"
                        />
                    </button>
                    {sidebarViewsOpen && (
                        <div className="flex flex-wrap gap-2">
                            {sidebarViewOptions.map(({ key, label, visible, toggle }) => {
                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        aria-pressed={visible}
                                        onClick={toggle}
                                        className={cn(
                                            'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm transition-colors',
                                            'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                                            visible
                                                ? 'border-primary/40 bg-primary/10 text-primary'
                                                : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground',
                                        )}
                                    >
                                        {visible && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                                        <span className="truncate">{label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
                </>}
            </SettingsCard>

            <SettingsSectionHeader>{t.localization}</SettingsSectionHeader>
            <SettingsDisclosureCard
                sectionKey="regionalFormats"
                settingsKey={null}
                title={t.regionalFormats}
                hint={`${weekStartDescription} · ${dateFormat === 'system' ? t.dateFormatSystem : dateFormat === 'dmy' ? t.dateFormatDmy : dateFormat === 'mdy' ? t.dateFormatMdy : t.dateFormatYmd} · ${timeFormat === 'system' ? t.timeFormatSystem : timeFormat === '12h' ? t.timeFormat12h : t.timeFormat24h}`}
                open={regionalFormatsOpen}
                onToggle={() => setRegionalFormatsOpen((open) => !open)}
            >
                <SettingRow padded
                    settingsKey="weekStart"
                    title={t.weekStart}
                    description={weekStartDescription}
                >
                    <Select
                        aria-label={t.weekStart}
                        value={weekStart}
                        onChange={(e) => onWeekStartChange(e.target.value as WeekStart)}
                        className={selectCls}
                    >
                        {

                                                                  }
                        <option value="system">{`${t.weekStartSystem} (${normalizeWeekStartSetting('system') === 'monday' ? t.weekStartMonday : normalizeWeekStartSetting('system') === 'saturday' ? t.weekStartSaturday : t.weekStartSunday})`}</option>
                        <option value="sunday">{t.weekStartSunday}</option>
                        <option value="monday">{t.weekStartMonday}</option>
                        <option value="saturday">{t.weekStartSaturday}</option>
                    </Select>
                </SettingRow>
                <SettingRow padded
                    settingsKey="dateFormat"
                    title={t.dateFormat}
                    description={
                        dateFormat === 'dmy'
                            ? t.dateFormatDmy
                            : dateFormat === 'mdy'
                                ? t.dateFormatMdy
                                : dateFormat === 'ymd'
                                    ? t.dateFormatYmd
                                : t.dateFormatSystem
                    }
                >
                    <Select
                        aria-label={t.dateFormat}
                        value={dateFormat}
                        onChange={(e) => onDateFormatChange(e.target.value as DateFormatSetting)}
                        className={selectCls}
                    >
                        {

                                                                 }
                        <option value="system">{`${t.dateFormatSystem} (${systemShortDateExample(new Date())})`}</option>
                        <option value="dmy">{t.dateFormatDmy}</option>
                        <option value="mdy">{t.dateFormatMdy}</option>
                        <option value="ymd">{t.dateFormatYmd}</option>
                    </Select>
                </SettingRow>
                <SettingRow padded
                    settingsKey="timeFormat"
                    title={t.timeFormat}
                    description={
                        timeFormat === '12h'
                            ? t.timeFormat12h
                            : timeFormat === '24h'
                                ? t.timeFormat24h
                                : t.timeFormatSystem
                    }
                >
                    <Select
                        aria-label={t.timeFormat}
                        value={timeFormat}
                        onChange={(e) => onTimeFormatChange(e.target.value as TimeFormatSetting)}
                        className={selectCls}
                    >
                        <option value="system">{t.timeFormatSystem}</option>
                        <option value="12h">{t.timeFormat12h}</option>
                        <option value="24h">{t.timeFormat24h}</option>
                    </Select>
                </SettingRow>
            </SettingsDisclosureCard>

            <SettingsSectionHeader>{t.input}</SettingsSectionHeader>
            <SettingsCard>
                <SettingRow padded
                    settingsKey="globalQuickAddShortcut"
                    title={t.globalQuickAddShortcut}
                    description={t.globalQuickAddShortcutDesc}
                >
                    <GlobalQuickAddShortcutControl
                        ariaLabel={t.globalQuickAddShortcut}
                        options={globalQuickAddOptions}
                        translate={translate}
                        value={quickAddShortcutValue}
                        onChange={onGlobalQuickAddShortcutChange}
                    />
                </SettingRow>
                <SettingRow padded settingsKey="undoNotifications" title={t.undoNotifications} description={t.undoNotificationsDesc}>
                    <Switch
                        checked={undoNotificationsEnabled}
                        aria-label={t.undoNotifications}
                        onCheckedChange={() => onUndoNotificationsChange(!undoNotificationsEnabled)}
                    />
                </SettingRow>
            </SettingsCard>
        </div>
    );
}

function FontFamilyControl({
    t,
    value,
    onChange,
}: {
    t: Labels;
    value: string;
    onChange: (value: string) => void;
}) {
    const [installedFonts, setInstalledFonts] = useState<string[] | null>(null);
    const [draft, setDraft] = useState(value);
    const pendingListFocus = useRef(false);
    useEffect(() => {
        setDraft(value);
    }, [value]);
    useEffect(() => {
        if (!canListInstalledFonts()) {
            setInstalledFonts([]);
            return;
        }
        let active = true;
        void loadInstalledFontFamilies().then((families) => {
            if (!active) return;
            setInstalledFonts(families);
            if (pendingListFocus.current && families.length > 0) setDraft('');
            pendingListFocus.current = false;
        });
        return () => {
            active = false;
        };
    }, []);

    const hasList = (installedFonts?.length ?? 0) > 0;
    const defaultLabel = t.fontFamilyDefault;
    const findInstalled = (name: string) => {
        const key = name.trim().toLowerCase();
        return installedFonts?.find((family) => family.toLowerCase() === key) ?? null;
    };
    const handleChange = (next: string) => {
        pendingListFocus.current = false;
        if (hasList && next === defaultLabel) {
            setDraft('');
            if (value !== '') onChange('');
            return;
        }
        setDraft(next);
        const installed = hasList ? findInstalled(next) : null;
        if (installed && installed !== value) onChange(installed);
    };
    const commitDraft = () => {
        const trimmed = draft.trim();
        if (!hasList) {
            if (trimmed !== value) onChange(trimmed);
            return;
        }
        const installed = trimmed ? findInstalled(trimmed) : null;
        if (installed && installed !== value) onChange(installed);
        else setDraft(value);
    };
    const previewFamily = (draft.trim() || value).replace(/"/g, '');

    return (
        <div className="w-56">
            <AutocompleteTextInput
                aria-label={t.fontFamily}
                placeholder={hasList ? (value || defaultLabel) : t.fontFamilyPlaceholder}
                value={draft}
                onChange={handleChange}
                suggestions={hasList ? [defaultLabel, ...(installedFonts ?? [])] : []}
                maxSuggestions={(installedFonts?.length ?? 0) + 1}
                showAllWhenEmpty
                style={previewFamily ? { fontFamily: `"${previewFamily}", ui-sans-serif, sans-serif` } : undefined}
                onFocus={() => {
                    if (hasList) {
                        setDraft('');
                    } else {
                        pendingListFocus.current = installedFonts === null && canListInstalledFonts();
                    }
                }}
                onBlur={() => {
                    pendingListFocus.current = false;
                    commitDraft();
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        commitDraft();
                    }
                }}
                className={cn(selectCls, 'w-full')}
            />
        </div>
    );
}

const RECORDER_PROBLEM_KEYS: Record<ShortcutRecorderProblem, string> = {
    needsModifier: 'settings.globalQuickAddShortcutNeedsModifier',
    needsSecondModifier: 'settings.globalQuickAddShortcutNeedsSecondModifier',
    typesText: 'settings.globalQuickAddShortcutTypesText',
    unsupportedKey: 'settings.globalQuickAddShortcutUnsupportedKey',
    systemShortcut: 'settings.globalQuickAddShortcutSystemShortcut',
};

function GlobalQuickAddShortcutControl({
    ariaLabel,
    options,
    translate,
    value,
    onChange,
}: {
    ariaLabel: string;
    options: Array<{ value: GlobalQuickAddShortcutSetting; label: string }>;
    translate: TranslateFn;
    value: GlobalQuickAddShortcutSetting;
    onChange: (shortcut: GlobalQuickAddShortcutSetting) => void;
}) {
    const [recording, setRecording] = useState(false);
    const [problem, setProblem] = useState<ShortcutRecorderProblem | null>(null);
    const hasCustomValue = !isPresetGlobalQuickAddShortcut(value);
    const customLabel = hasCustomValue
        ? formatI18nTemplate(translate('settings.globalQuickAddShortcutCustom'), {
            shortcut: formatGlobalQuickAddShortcutForDisplay(value, translate),
        })
        : null;
    const hint = (problem === 'needsModifier')
        ? translate('settings.globalQuickAddShortcutNeedsModifierMac')
        : problem
            ? translate(RECORDER_PROBLEM_KEYS[problem])
            : null;

    useEffect(() => {
        if (!recording) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            event.preventDefault();
            event.stopPropagation();

            if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
                setRecording(false);
                setProblem(null);
                return;
            }

            const recorded = recordGlobalQuickAddShortcut(event);
            if (!recorded) return;
            if ('problem' in recorded) {
                setProblem(recorded.problem);
                return;
            }

            setRecording(false);
            setProblem(null);
            onChange(recorded.shortcut);
        };

        const handleBlur = () => {
            setRecording(false);
            setProblem(null);
        };

        window.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('blur', handleBlur);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('blur', handleBlur);
        };
    }, [onChange, recording]);

    return (
        <div className="flex flex-col items-end gap-1">
            <div className="flex items-center gap-2">
                <Select
                    aria-label={ariaLabel}
                    value={value}
                    onChange={(e) => {
                        setRecording(false);
                        setProblem(null);
                        onChange(e.target.value as GlobalQuickAddShortcutSetting);
                    }}
                    className={selectCls}
                >
                    {customLabel && (
                        <option value={value}>
                            {customLabel}
                        </option>
                    )}
                    {options.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </Select>
                    <button
                        type="button"
                        onClick={() => {
                            setProblem(null);
                            setRecording((prev) => !prev);
                        }}
                        className={cn(
                            'text-[13px] rounded-md border px-2.5 py-1.5 transition-colors whitespace-nowrap',
                            'focus:outline-none focus:ring-2 focus:ring-primary/40',
                            recording
                                ? 'border-primary bg-primary/10 text-primary font-medium'
                                : 'border-border bg-muted/50 text-foreground hover:bg-muted',
                        )}
                    >
                        {recording
                            ? translate('settings.globalQuickAddShortcutRecording')
                            : translate('settings.globalQuickAddShortcutRecord')}
                    </button>
            </div>
            {hint && (
                <span role="status" className="text-xs text-muted-foreground">{hint}</span>
            )}
        </div>
    );
}
