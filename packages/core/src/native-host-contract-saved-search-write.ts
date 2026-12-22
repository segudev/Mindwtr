import type { PreparedSavedSearchWrite, SavedSearchWriteRequest, SavedSearchWriteResult } from './store-types';

export type NativeSavedSearchWriteRequest = SavedSearchWriteRequest;
export type NativePreparedSavedSearchWrite = PreparedSavedSearchWrite;
export type NativeSavedSearchWritePreparation = { kind: 'noop'; result: SavedSearchWriteResult }
    | { kind: 'prepared'; prepared: PreparedSavedSearchWrite };

