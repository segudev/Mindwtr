import type { NativeReceiptSqliteAdapter } from './native-request-receipts';

import type { TaskLoadTemporalContext } from './task-status';

export type ReferenceBatchValidator = {  
    temporal?: TaskLoadTemporalContext };

export const referenceBatchModules: {
    shared?: { NativeReceiptSqliteAdapter: typeof NativeReceiptSqliteAdapter };

    move?: (input: unknown) => ReferenceBatchValidator;
    addTag?: (input: unknown) => ReferenceBatchValidator;
    removeTag?: (input: unknown) => ReferenceBatchValidator;
} = {};
