export class NativeAttachmentCleanupUnconfirmedError extends Error {
    constructor() {
        super('Attachment cleanup could not be confirmed; retry the retained request');
        this.name = 'NativeAttachmentCleanupUnconfirmedError';
    }
}

