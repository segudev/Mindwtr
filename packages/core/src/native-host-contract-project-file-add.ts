import { type PreparedPickedAttachment } from './attachment-editor-model';
import type { NativeAttachmentDraftPicked } from './native-attachment-draft';
import { type NativeProjectAttachmentWriteResult, type NativeProjectAttachmentWriteToken } from './native-host-contract-project-attachments';
import type { PreparedProjectFileAddWrite } from './store-types';

type HistoricalProjectFileAddWriteRequest = {
    requestId: string; projectId: string; expected: NativeProjectAttachmentWriteToken;
    picked: NativeAttachmentDraftPicked; measuredSize: number; managedDirectoryURI: string;
};
export type NativeProjectFileAddWriteRequest = HistoricalProjectFileAddWriteRequest
    | (HistoricalProjectFileAddWriteRequest & { version: 2; sourceSha256: string });
export type NativeProjectFileAddWriteResult = NativeProjectAttachmentWriteResult;
export type NativePreparedProjectFileAddWrite = PreparedProjectFileAddWrite & {
    request: NativeProjectFileAddWriteRequest; result: NativeProjectFileAddWriteResult;
    prepared: PreparedPickedAttachment; targetURI: string;
};
export type NativeProjectFileAddWritePreparation =
    | { kind: 'blocked'; result: { blocked: '' } }
    | { kind: 'refused'; result: { message: string } }
    | { kind: 'prepared'; prepared: NativePreparedProjectFileAddWrite };

