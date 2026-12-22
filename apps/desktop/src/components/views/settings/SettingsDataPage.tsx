import { AttachmentsCleanupSection } from './sync/AttachmentsCleanupSection';
import { ArchiveRetentionSection } from './ArchiveRetentionSection';
import { BackupSection } from './sync/DataTransferSections';
import { DiagnosticsSection } from './sync/DiagnosticsSection';
import type { SettingsDataPageProps } from './sync/types';

export function SettingsDataPage(props: SettingsDataPageProps) {
    return (
        <div className="space-y-6">
            <BackupSection {...props} />
            <ArchiveRetentionSection t={props.t} />
            <AttachmentsCleanupSection {...props} />
            {props.isTauri && <DiagnosticsSection {...props} />}
        </div>
    );
}
