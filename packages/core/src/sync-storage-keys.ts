export const SYNC_PATH_KEY = '@mindwtr_sync_path';
export const SYNC_PATH_BOOKMARK_KEY = '@mindwtr_sync_path_bookmark';
export const SYNC_BACKEND_KEY = '@mindwtr_sync_backend';
export const CLOUD_URL_KEY = '@mindwtr_cloud_url';
export const CLOUD_TOKEN_KEY = '@mindwtr_cloud_token';
export const CLOUD_PROVIDER_KEY = '@mindwtr_cloud_provider';
export const CLOUD_ALLOW_INSECURE_HTTP_KEY = '@mindwtr_cloud_allow_insecure_http';
export const FAST_SYNC_STATE_KEY = '@mindwtr_fast_sync_state_v1';
export const ATTACHMENT_PRESENCE_RECONCILE_KEY = '@mindwtr_attachment_presence_reconcile_v1';

export const SYNC_ENCRYPTION_STATE_KEY = '@mindwtr_sync_encryption_state_v1';

export const SYNC_ENCRYPTION_KEY_KEY = '@mindwtr_sync_encryption_key_v1';

export const BACKGROUND_SYNC_LAST_REGISTERED_INTERVAL_KEY = '@mindwtr_background_sync_last_registered_interval';

export const BACKGROUND_SYNC_FAILURE_STATE_KEY = '@mindwtr_background_sync_failure_state_v1';

export type LegacyBackgroundSyncInterval = 'off' | '15m' | '1h' | '6h';

export type SyncKeyValueStoragePort = {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
};
