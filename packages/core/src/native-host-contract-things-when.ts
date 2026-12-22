import type { NativeHostResult } from './native-host-contract';
import { fail, isObjectRecord } from './native-host-contract-menu-views';
import { type NativeRequestReceipts, settleWrite } from './native-request-receipts';
import { useTaskStore } from './store';

const id = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= 500;

export function createThingsWhenMethods(deps: {
    readiness: () => NativeHostResult<null>;
    receipts: NativeRequestReceipts;
    requestIdPattern: RegExp;
    revision: () => string;
}) {
    return {
        async archiveThingsHeading(input: {
            kind: 'sectionArchive'; requestId: string; projectId: string; sectionId: string; revision: string;
        }) {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || Object.keys(input).length !== 5 || input.kind !== 'sectionArchive'
                || !id(input.requestId) || !deps.requestIdPattern.test(input.requestId)
                || !id(input.projectId) || !id(input.sectionId) || !id(input.revision)) {
                return fail('INVALID_INPUT', 'A project, heading, revision and request UUID are required');
            }
            const { requestId, projectId, sectionId, revision } = input;
            return deps.receipts.run(requestId, JSON.stringify(['sectionArchive', projectId, sectionId, revision]), async () => {
                if (revision !== deps.revision()) return fail('STALE_REVISION', 'The project changed since the headings were shown');
                const result = await useTaskStore.getState().transferSection(projectId, sectionId, { kind: 'archive' });
                const value = { id: projectId, kind: input.kind, outcome: 'saved' };
                if (result.success) return { ok: true, value };
                if (result.reason === 'save-failed') return settleWrite(fail('SAVE_FAILED', 'Could not save the archived heading'), value);
                return fail('STALE_REVISION', 'The heading is no longer available for archiving');
            });
        },
    };
}
