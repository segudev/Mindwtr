import type { PreparedPersonCreate } from './store-types';

export type NativePersonCreateRequest = { requestId: string; name: string; note: string; referenceLink: string; expectedPersonId: string };
export type NativePersonCreateResult = { id: string; created: boolean };
export type NativePreparedPersonCreate = PreparedPersonCreate & {
    version: 1;
    request: NativePersonCreateRequest;
    result: { id: string; created: true };
};
export type NativePersonCreatePreparation = { kind: 'existing'; result: NativePersonCreateResult }
    | { kind: 'prepared'; prepared: NativePreparedPersonCreate };

