import { 
    type NativeTaskDraftSaveRequest,
    type NativePreparedTaskDraftSaveV2 } from './native-host-contract-task-save';
import { type NativeAttachmentDraftLineageInputV2 } from './native-attachment-draft';
import type { NativeTaskLinkHalf } from './native-host-contract-attachments';

export type OwnedEditorFileAddSaveRequest = {
    version: 1; kind: 'owned-editor-file-add-save';
    checkpoint: { version: 1; sessionID: string; taskID: string; generation: number; payloadJSON: string };
    ownedDraft: NativeAttachmentDraftLineageInputV2;
    saveRequest: NativeTaskDraftSaveRequest & { attachments: NativeTaskLinkHalf };
};
export type PreparedOwnedEditorFileAddSave = Omit<NativePreparedTaskDraftSaveV2, 'version' | 'request'> & {
    version: 1; kind: 'owned-editor-file-add-save'; request: OwnedEditorFileAddSaveRequest;
};

