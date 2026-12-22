import type { CloudProvider } from './sync-client-helpers';
import { noteSyncBackendActivated } from './sync-activation-history';
import type { SyncBackend } from './sync-service-utils';

export type SyncConfigurationCandidate = {
    backend: SyncBackend;
    syncPath?: string;

    syncPathBookmark?: string | null;
    cloudProvider?: CloudProvider;
    cloud?: CandidateCloudConfiguration;

};

export type CandidateCloudConfiguration = {
    url: string;
    token: string;
    allowInsecureHttp?: boolean;
    rememberToken?: boolean;
};

export type SecretAuthority = 'known' | 'opaque';

export type PersistedCloudConfiguration = Omit<CandidateCloudConfiguration, 'token'> & {
    token: string | null;
    tokenAuthority: SecretAuthority;
    allowInsecureHttp: boolean;
    rememberToken: boolean;
};

type WritableCloudConfiguration = Omit<PersistedCloudConfiguration, 'token' | 'tokenAuthority'> & {
    token: string;
};

export type SyncConfigurationSecretRequirements = {
    requireCloudToken?: boolean;
};

export type PersistedSyncConfiguration = {
    backend: SyncBackend;
    syncPath: string;

    syncPathBookmark?: string | null;
    cloudProvider: CloudProvider;
    cloud: PersistedCloudConfiguration;
};

export type SyncConfigurationPort = {
    beforeActivation?: (backend: SyncConfigurationCandidate['backend']) => Promise<void>;
    readConfiguration: (
        requirements?: SyncConfigurationSecretRequirements,
    ) => Promise<PersistedSyncConfiguration>;
    writeBackend: (backend: SyncBackend) => Promise<void>;
    writeSyncPath: (
        path: string,
        bookmark?: string | null,
    ) => Promise<{ success: boolean; path: string; error?: string }>;
    clearSyncPath: () => Promise<void>;
    writeCloud: (config: WritableCloudConfiguration) => Promise<void>;
    writeCloudProvider: (provider: CloudProvider) => Promise<void>;
};

export class SyncConfigurationDisabledError extends Error {
    readonly syncRemainsDisabled = true;

    constructor(message: string) {
        super(message);
        this.name = 'SyncConfigurationDisabledError';
    }
}

const errorMessage = (error: unknown): string => {
    if (error instanceof Error && error.message.trim()) return error.message.trim();
    const text = String(error ?? '').trim();
    return text || 'Unknown sync configuration error';
};

type TouchedTransportFields = {
    syncPath: boolean;
    cloud: boolean;
    cloudProvider: boolean;
};

const createTouchedTransportFields = (): TouchedTransportFields => ({
    syncPath: false,
    cloud: false,
    cloudProvider: false,
});

const getCandidateSecretRequirements = (
    candidate: SyncConfigurationCandidate,
    previous: PersistedSyncConfiguration,
): SyncConfigurationSecretRequirements => ({
    requireCloudToken: (candidate.backend === 'cloud')
        && !candidate.cloud?.token?.trim()
        && (
            (previous.backend === 'cloud')
            || Boolean(previous.cloud.url.trim())
            || previous.cloud.rememberToken
            || (
                previous.cloud.tokenAuthority === 'known'
                && Boolean(previous.cloud.token?.trim())
            )
        ),
});

const cloudSecretMatches = (
    actual: PersistedCloudConfiguration,
    expected: PersistedCloudConfiguration,
): boolean => {
    if (expected.tokenAuthority === 'opaque') return true;
    return actual.tokenAuthority === 'known'
        && actual.token === expected.token;
};

const markChangedTransportFields = (
    actual: PersistedSyncConfiguration,
    expected: PersistedSyncConfiguration,
    touched: TouchedTransportFields,
): void => {
    if (
        actual.syncPath !== expected.syncPath
        || (actual.syncPathBookmark ?? null) !== (expected.syncPathBookmark ?? null)
    ) {
        touched.syncPath = true;
    }
    if (
        actual.cloud.url !== expected.cloud.url
        || !cloudSecretMatches(actual.cloud, expected.cloud)
        || actual.cloud.allowInsecureHttp !== expected.cloud.allowInsecureHttp
        || actual.cloud.rememberToken !== expected.cloud.rememberToken
    ) {
        touched.cloud = true;
    }
    if (actual.cloudProvider !== expected.cloudProvider) touched.cloudProvider = true;
};

const configurationMatches = (
    actual: PersistedSyncConfiguration,
    expected: PersistedSyncConfiguration,
): boolean => (
    actual.backend === expected.backend
    && actual.syncPath === expected.syncPath
    && (actual.syncPathBookmark ?? null) === (expected.syncPathBookmark ?? null)
    && actual.cloudProvider === expected.cloudProvider
    && actual.cloud.url === expected.cloud.url
    && cloudSecretMatches(actual.cloud, expected.cloud)
    && actual.cloud.allowInsecureHttp === expected.cloud.allowInsecureHttp
    && actual.cloud.rememberToken === expected.cloud.rememberToken
);

const ensureBackendDisabled = async (
    dependencies: SyncConfigurationPort,
    requirements: SyncConfigurationSecretRequirements,
): Promise<PersistedSyncConfiguration> => {
    await dependencies.writeBackend('off');
    const disabled = await dependencies.readConfiguration(requirements);
    if (disabled.backend !== 'off') {
        throw new Error('Sync backend is not durably disabled');
    }
    return disabled;
};

const restoreLastProvenConfiguration = async (
    previous: PersistedSyncConfiguration,
    dependencies: SyncConfigurationPort,
    options: {
        requirements: SyncConfigurationSecretRequirements;
        touched: TouchedTransportFields;
    },
): Promise<void> => {
    const failures: string[] = [];
    const attempt = async (label: string, operation: () => Promise<unknown>) => {
        try {
            await operation();
        } catch (error) {
            failures.push(`${label}: ${errorMessage(error)}`);
        }
    };

    try {
        await ensureBackendDisabled(dependencies, {});
    } catch (error) {
        await attempt('keep sync disabled', () => dependencies.writeBackend('off'));
        throw new SyncConfigurationDisabledError(
            `Previous sync settings were not restored because sync could not be durably disabled. ${errorMessage(error)}`,
        );
    }

    if (options.touched.syncPath) {
        if (previous.syncPath) {
            await attempt('restore file path', async () => {
                const result = await dependencies.writeSyncPath(previous.syncPath, previous.syncPathBookmark);
                if (!result.success) {
                    throw new Error(result.error || 'Failed to restore sync path');
                }
            });
        } else {
            await attempt('clear file path', () => dependencies.clearSyncPath());
        }
    }
    if (options.touched.cloud) {
        if (previous.cloud.tokenAuthority !== 'known' || previous.cloud.token === null) {
            const cleanOpaquePrior = !(
                previous.backend === 'cloud'
            )
                && !previous.cloud.url.trim()
                && !previous.cloud.rememberToken;
            if (!cleanOpaquePrior) {
                failures.push('restore cloud config: previous token is opaque');
            } else {
                await attempt('restore empty cloud config', () => dependencies.writeCloud({
                    ...previous.cloud,
                    token: '',
                }));
            }
        } else {
            const previousToken = previous.cloud.token;
            await attempt('restore cloud config', () => dependencies.writeCloud({
                ...previous.cloud,
                token: previousToken,
            }));
        }
    }
    if (options.touched.cloudProvider) {
        await attempt('restore cloud provider', () => dependencies.writeCloudProvider(previous.cloudProvider));
    }

    if (failures.length === 0) {
        await attempt('verify restored transports', async () => {
            const restored = await dependencies.readConfiguration(options.requirements);
            const expectedDisabled = { ...previous, backend: 'off' as const };
            if (!configurationMatches(restored, expectedDisabled)) {
                throw new Error('restored transport values do not match the last proven configuration');
            }
        });
    }

    if (
        failures.length === 0
        && previous.backend !== 'off'
    ) {
        await attempt('reactivate previous backend', () => dependencies.writeBackend(previous.backend));
        await attempt('verify previous backend', async () => {
            const restored = await dependencies.readConfiguration(options.requirements);
            if (!configurationMatches(restored, previous)) {
                throw new Error('reactivated configuration does not match the last proven configuration');
            }
        });
    }

    if (failures.length > 0) {

        await attempt('keep sync disabled', () => dependencies.writeBackend('off'));
        throw new SyncConfigurationDisabledError(`Previous sync settings could not be fully restored; sync remains disabled. ${failures.join('; ')}`);
    }
};

const writeCandidateTransport = async (
    candidate: SyncConfigurationCandidate,
    previous: PersistedSyncConfiguration,
    dependencies: SyncConfigurationPort,
    touched: TouchedTransportFields,
): Promise<PersistedSyncConfiguration> => {
    if (candidate.backend === 'file') {
        touched.syncPath = true;
        const bookmark = candidate.syncPathBookmark ?? null;
        const result = await dependencies.writeSyncPath(candidate.syncPath ?? '', bookmark);
        if (!result.success) {
            throw new Error(result.error || 'Failed to save sync path');
        }
        return { ...previous, backend: 'off', syncPath: result.path, syncPathBookmark: bookmark };
    }

    if (candidate.backend === 'cloud') {
        const provider = candidate.cloudProvider ?? 'selfhosted';
        if (!candidate.cloud) throw new Error('Self-hosted configuration is required');
const candidateToken = candidate.cloud.token?.trim();
if (
                previous.cloud.tokenAuthority === 'opaque'
                && !candidateToken
            ) {
                throw new Error('A self-hosted token is required because no prior token is available');
            }
const token = candidateToken
                || (previous.cloud.tokenAuthority === 'known' ? previous.cloud.token : '')
                || '';
const cloud: PersistedCloudConfiguration = {
                ...candidate.cloud,
                token,
                tokenAuthority: 'known',
                allowInsecureHttp: candidate.cloud.allowInsecureHttp
                    ?? previous.cloud.allowInsecureHttp,
                rememberToken: candidate.cloud.rememberToken
                    ?? previous.cloud.rememberToken,
            };
touched.cloud = true;
await dependencies.writeCloud({ ...cloud, token });
touched.cloudProvider = true;
await dependencies.writeCloudProvider(provider);
return { ...previous, backend: 'off', cloudProvider: provider, cloud };
    }

    if (candidate.cloudProvider) {
        touched.cloudProvider = true;
        await dependencies.writeCloudProvider(candidate.cloudProvider);
        return { ...previous, backend: 'off', cloudProvider: candidate.cloudProvider };
    }
    return { ...previous, backend: 'off' };
};

export async function commitProvenSyncConfiguration(
    candidate: SyncConfigurationCandidate,
    dependencies: SyncConfigurationPort,
): Promise<void> {
    const tolerantPrevious = await dependencies.readConfiguration();
    const requirements = getCandidateSecretRequirements(candidate, tolerantPrevious);
    const previous = requirements.requireCloudToken
        ? await dependencies.readConfiguration(requirements)
        : tolerantPrevious;
    const touched = createTouchedTransportFields();
    let verificationRequirements = requirements;
    try {
        const initialDisabled = await ensureBackendDisabled(dependencies, requirements);
        const expectedInitialDisabled = { ...previous, backend: 'off' as const };
        if (!configurationMatches(initialDisabled, expectedInitialDisabled)) {
            markChangedTransportFields(initialDisabled, expectedInitialDisabled, touched);
            throw new Error('Disabling sync changed the persisted transport configuration');
        }
        const expectedDisabled = await writeCandidateTransport(candidate, previous, dependencies, touched);
        verificationRequirements = {
            requireCloudToken: requirements.requireCloudToken || touched.cloud,
        };
        const persistedDisabled = await dependencies.readConfiguration(verificationRequirements);
        if (!configurationMatches(persistedDisabled, expectedDisabled)) {
            throw new Error('Persisted sync settings did not match the proven candidate');
        }

        await dependencies.beforeActivation?.(candidate.backend);
        await dependencies.writeBackend(candidate.backend);
        noteSyncBackendActivated(candidate.backend);
        const expectedActive = { ...expectedDisabled, backend: candidate.backend };
        const persistedActive = await dependencies.readConfiguration(verificationRequirements);
        if (!configurationMatches(persistedActive, expectedActive)) {
            throw new Error('Activated sync settings did not match the proven candidate');
        }

    } catch (commitError) {

        let rollbackDisableError: unknown = null;
        try {
            await ensureBackendDisabled(dependencies, {});
        } catch (disableError) {
            rollbackDisableError = disableError;

            try {
                await dependencies.writeBackend('off');
            } catch (bestEffortDisableError) {
                rollbackDisableError = new Error(
                    `${errorMessage(disableError)}. ${errorMessage(bestEffortDisableError)}`,
                );
            }
        }

        if (rollbackDisableError) {
            throw new SyncConfigurationDisabledError(
                `${errorMessage(commitError)}. Sync could not be durably disabled for transport rollback; no further transport changes were attempted. ${errorMessage(rollbackDisableError)}`,
            );
        }

        try {
            await restoreLastProvenConfiguration(previous, dependencies, {
                requirements,
                touched,
            });
        } catch (rollbackError) {
            throw new SyncConfigurationDisabledError(
                `${errorMessage(commitError)}. ${errorMessage(rollbackError)}`,
            );
        }

        throw commitError;
    }

}
