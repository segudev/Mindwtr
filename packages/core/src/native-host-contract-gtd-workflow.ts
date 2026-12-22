import { type GtdSettingsEdit } from './gtd-settings-model';
import type { PomodoroDurations } from './pomodoro';
import {
    type GtdWorkflowPomodoroBooleanType,
    type GtdWorkflowType,
    type GtdWorkflowDirectType,
    type GtdWorkflowReviewType,
    type GtdWorkflowInboxType,
    type GtdWorkflowCaptureParseType,
    type GtdWorkflowTaskEditorSection,
    type GtdWorkflowTaskEditorSelected,
    type GtdWorkflowPresetSelected,
    type GtdWorkflowWitness,
    type GtdWorkflowTargetArea,
    type GtdArchiveEffect,
} from './store-settings';
import type { TaskEditorFieldId, TaskEditorSectionId } from './types';

export type { GtdWorkflowType, GtdWorkflowWitness } from './store-settings';
export type GtdWorkflowEdit = Extract<GtdSettingsEdit,
    { type: GtdWorkflowDirectType | 'defaultArea' | 'taskEditorSectionOpen'
        | 'taskEditorPreset' | 'taskEditorFieldVisible' | 'taskEditorFieldSection' | 'taskEditorReset' }>
    | { type: 'taskEditorOrder'; field: TaskEditorFieldId; value: TaskEditorFieldId[] }
    | { type: 'focusIncludeStartDates'; value: boolean }
    | { type: GtdWorkflowReviewType | GtdWorkflowInboxType | GtdWorkflowCaptureParseType | 'saveAudioAttachments'; value: boolean }
    | { type: GtdWorkflowPomodoroBooleanType; value: boolean }
    | { type: 'pomodoroDurations'; value: PomodoroDurations };
export type NativeGtdWorkflowRequest = { requestId: string; edit: GtdWorkflowEdit;
    expected: GtdWorkflowWitness };
export type NativeGtdWorkflowResult = { type: Exclude<GtdWorkflowType,
    'taskEditorSectionOpen' | 'taskEditorFieldVisible' | 'taskEditorFieldSection' | 'taskEditorOrder'
        | 'taskEditorReset' | 'pomodoroDurations'>;
    value: string | number | boolean; changed: boolean }
    | { type: 'taskEditorSectionOpen'; section: GtdWorkflowTaskEditorSection; value: boolean; changed: boolean }
    | { type: 'taskEditorFieldVisible'; field: TaskEditorFieldId; value: boolean; changed: boolean }
    | { type: 'taskEditorFieldSection'; field: TaskEditorFieldId; value: TaskEditorSectionId; changed: boolean }
    | { type: 'taskEditorOrder'; field: TaskEditorFieldId; value: TaskEditorFieldId[]; changed: boolean }
    | { type: 'taskEditorReset'; changed: boolean }
    | { type: 'pomodoroDurations'; value: PomodoroDurations; changed: boolean };
export type NativePreparedGtdWorkflow = { version: 1; request: NativeGtdWorkflowRequest;
    preparedAt: string; deviceIdBefore: string | null; deviceIdToInitialize: string | null;
    after: { value?: string | number | boolean | TaskEditorFieldId[] | PomodoroDurations; stamp: string;
        selected?: GtdWorkflowTaskEditorSelected | GtdWorkflowPresetSelected }; result: NativeGtdWorkflowResult;
    targetArea?: GtdWorkflowTargetArea | null; archiveEffects?: GtdArchiveEffect[] };

