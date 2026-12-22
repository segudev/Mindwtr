import { type NativeTaskDraftSaveRequest,
    type NativePreparedTaskDraftSaveV2 } from './native-host-contract-task-save';
import { type NativeAttachmentDraftLineageInput } from './native-attachment-draft';

import { type NativeTaskLinkHalf } from './native-host-contract-attachments';

const KIND = 'owned-file-add-save' as const;
export type OwnedFileAddSaveRequest = {
    version: 1; kind: typeof KIND;
    checkpoint: { version: 1; sessionID: string; taskID: string; generation: number; payloadJSON: string };
    ownedDraft: NativeAttachmentDraftLineageInput;
    saveRequest: Omit<NativeTaskDraftSaveRequest, 'base' | 'patch' | 'attachments' | 'recurrenceBase'> & { base: Record<string, never>; patch: Record<string, never>;
        attachments: NativeTaskLinkHalf };
};
export type PreparedOwnedFileAddSave = Omit<NativePreparedTaskDraftSaveV2, 'version' | 'request'> & {
    version: 1; kind: typeof KIND; request: OwnedFileAddSaveRequest;
};

