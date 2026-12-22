import { type ManageConfirm } from './manage-settings-model';
import type { PreparedPersonDelete } from './store-types';
import type { Person } from './types';

export type NativePersonDeleteRequest = { requestId: string; personId: string; expected: Person };
export type NativePersonDeleteResult = { personId: string };
export type NativePersonDeleteOptions = { personId: string; name: string; expected: Person; confirm: ManageConfirm };
export type NativePreparedPersonDelete = PreparedPersonDelete & { version: 1; request: NativePersonDeleteRequest;
    result: NativePersonDeleteResult };

