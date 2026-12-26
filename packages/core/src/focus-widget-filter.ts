import { DEFAULT_FOCUS_SORT_BY } from './focus-sections';
import type { FilterCriteria, SortField } from './types';

export interface FocusWidgetFilter {
    criteria: FilterCriteria;
    sortBy: SortField;

    sortOrder?: 'asc' | 'desc';
}

export const NO_FOCUS_WIDGET_FILTER: FocusWidgetFilter = { criteria: {}, sortBy: DEFAULT_FOCUS_SORT_BY };
