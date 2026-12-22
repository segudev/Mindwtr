import { type ManageEditorDraft } from './manage-settings-model';
import { type PersonEditResult } from './person-edit';
import type { PreparedPersonEdit } from './store-types';
import type { Person } from './types';

export type NativePersonEditRequest = PreparedPersonEdit['request'];
export type NativePersonEditResult = PersonEditResult;
export type NativePersonEditOptions = { personId: string; expected: Person; draft: ManageEditorDraft };
export type NativePreparedPersonEdit = PreparedPersonEdit & { version: 1 };
export type NativePersonEditPreparation = { kind: 'noop'; result: NativePersonEditResult }
    | { kind: 'prepared'; prepared: NativePreparedPersonEdit };

