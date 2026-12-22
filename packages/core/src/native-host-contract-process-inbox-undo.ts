import { type NativeInboxWriteRequest, type NativePreparedInboxWrite } from './native-host-contract-process-inbox';

export type NativeInboxDecisionEnvelope = { request: NativeInboxWriteRequest; prepared: NativePreparedInboxWrite };

export type NativeInboxUndoOffer = { taskId: string; decisionRequestId: string; kind: 'filed' | 'completed' | 'discarded' };

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const canonicalInboxJSON = (value: unknown): string => JSON.stringify(value, (_name, item) => record(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) : item);

export const nativeInboxDecisionPayload = (decision: NativeInboxDecisionEnvelope): string => canonicalInboxJSON(['inboxPreparedCommit', decision]);

