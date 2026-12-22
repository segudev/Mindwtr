


import { SETTINGS_MOBILE_QUICK_ACCESS_VIEW_VALUE_SET } from './settings-options';
import type { MobileQuickAccessView, SavedSearch } from './types';

type Translate = (key: string) => string;

const DEFAULT_MOBILE_QUICK_ACCESS_VIEW: MobileQuickAccessView = 'review';


export function resolveMobileQuickAccessView(value: unknown): MobileQuickAccessView {
    return SETTINGS_MOBILE_QUICK_ACCESS_VIEW_VALUE_SET.has(value as MobileQuickAccessView)
        ? value as MobileQuickAccessView
        : DEFAULT_MOBILE_QUICK_ACCESS_VIEW;
}

export type MoreMenuItem = {
    id: string;
    label: string;
    icon: string;
    route: string;
};

export type MoreMenuModel = {
    quickAccessView: MobileQuickAccessView;
    lists: MoreMenuItem[];
    views: MoreMenuItem[];
    savedSearchesTitle: string;
    savedSearches: MoreMenuItem[];
    utilities: MoreMenuItem[];
};

const item = (id: string, label: string, icon: string, route = `/${id}`): MoreMenuItem => ({ id, label, icon, route });

export function buildMoreMenuModel({ quickAccessView, savedSearches, t }: {
    quickAccessView: unknown;
    savedSearches: readonly SavedSearch[] | undefined;
    t: Translate;
}): MoreMenuModel {
    return {
        quickAccessView: resolveMobileQuickAccessView(quickAccessView),
        lists: [
            item('inbox', t('things.inbox'), 'inbox'),
            item('today', t('things.agenda'), 'today'),
            item('upcoming', t('things.calendar'), 'upcoming'),
            item('anytime', t('things.anytime'), 'anytime'),
            item('someday', t('things.someday'), 'someday'),
            item('history', t('things.logbook'), 'logbook'),
        ],
        views: [
            item('focus', t('tab.next'), 'focus'),
            item('contexts', t('nav.contexts'), 'contexts'),
            item('waiting', t('nav.waiting'), 'waiting'),
            item('review', t('nav.review'), 'review'),
            item('reference', t('nav.reference'), 'reference'),
            item('calendar', t('nav.calendar'), 'calendar'),
            item('board', t('tab.board'), 'board'),
            item('projects', t('nav.projects'), 'projects', '/projects-screen'),
        ],
        savedSearchesTitle: t('search.savedSearches'),
        savedSearches: (savedSearches ?? []).map((search) => (
            item(search.id, search.name, 'search', `/saved-search/${search.id}`)
        )),
        utilities: [
            item('trash', t('nav.trash'), 'trash'),
            item('settings', t('nav.settings'), 'settings'),
        ],
    };
}
