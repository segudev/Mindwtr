use crate::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

const KEYRING_FALLBACK_WARNING_EVENT: &str = "keyring-fallback-warning";
const CONFIG_CREDENTIAL_STATE_FILE_NAME: &str = "config-credential-state.json";
const CONFIG_CREDENTIAL_STATE_VERSION: u8 = 1;

pub(crate) fn emit_keyring_fallback_warning(app: &tauri::AppHandle, secret_name: &str) {
    let message =
        format!("{secret_name} stored in plaintext because the system keyring is unavailable.");
    if let Err(error) = app.emit(KEYRING_FALLBACK_WARNING_EVENT, message) {
        log::warn!("Failed to emit keyring fallback warning: {error}");
    }
}

fn calendar_file_url_to_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if !trimmed
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("file://"))
    {
        return None;
    }

    let path = &trimmed[7..];
    let candidate = PathBuf::from(percent_decode_file_path(path)?);
    if !candidate.is_absolute() {
        return None;
    }
    let has_ics_extension = candidate
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("ics"));
    if !has_ics_extension {
        return None;
    }
    Some(candidate)
}

fn percent_decode_file_path(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hi = bytes.get(index + 1).and_then(|value| hex_value(*value))?;
            let lo = bytes.get(index + 2).and_then(|value| hex_value(*value))?;
            decoded.push((hi << 4) | lo);
            index += 3;
            continue;
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(decoded).ok()
}

fn hex_value(value: u8) -> Option<u8> {
    match value {
        b'0'..=b'9' => Some(value - b'0'),
        b'a'..=b'f' => Some(value - b'a' + 10),
        b'A'..=b'F' => Some(value - b'A' + 10),
        _ => None,
    }
}

fn is_valid_calendar_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("webcal://")
        || calendar_file_url_to_path(trimmed).is_some()
}

fn configured_calendar_file_path(raw: Option<&str>, url: &str) -> Option<PathBuf> {
    let trimmed = url.trim();
    let calendars = serde_json::from_str::<Vec<ExternalCalendarSubscription>>(raw?).ok()?;
    if !calendars
        .iter()
        .any(|calendar| calendar.url.trim() == trimmed)
    {
        return None;
    }
    calendar_file_url_to_path(trimmed)
}

#[cfg(test)]
pub(crate) fn read_config_toml(path: &Path) -> AppConfigToml {
    let Ok(content) = fs::read_to_string(path) else {
        return AppConfigToml::default();
    };

    toml::from_str(&content).unwrap_or_default()
}

#[cfg(test)]
fn write_config_toml(path: &Path, config: &AppConfigToml) -> Result<(), String> {
    write_config_toml_with_header(path, config, "# Mindwtr desktop config")
}

pub(crate) fn restrict_to_owner(path: &Path, mode: u32) -> Result<(), String> {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).map_err(|e| e.to_string())
}

#[cfg(test)]
fn write_secrets_toml_with_restrict<F>(
    path: &Path,
    config: &AppConfigToml,
    restrict: F,
) -> Result<(), String>
where
    F: FnMut(&Path, u32) -> Result<(), String>,
{
    write_secrets_toml_with_hooks(path, config, restrict, |temp_file, destination| {
        temp_file
            .persist(destination)
            .map(|_| ())
            .map_err(|error| error.error.to_string())
    })
}

fn sync_config_parent_directory(parent: &Path) -> Result<(), String> {
    fs::File::open(parent)
        .and_then(|directory| directory.sync_all())
        .map_err(|e| e.to_string())
}

fn publish_atomic_temp_file(
    temp_file: tempfile::NamedTempFile,
    destination: &Path,
) -> Result<(), String> {
    temp_file
        .persist(destination)
        .map(|_| ())
        .map_err(|error| error.error.to_string())
}

fn sync_backend_state_path_from_secrets_path(secrets_path: &Path) -> PathBuf {
    sync_backend_state_path_in(secrets_path.parent().unwrap_or_else(|| Path::new(".")))
}

fn sync_backend_state_path_in(dir: &Path) -> PathBuf {
    let path = dir.join(SYNC_BACKEND_STATE_FILE_NAME);
    let legacy = dir.join(LEGACY_SYNC_BACKEND_STATE_FILE_NAME);
    if legacy.exists() {
        migrate_legacy_sync_backend_state(&legacy, &path);
    }
    path
}

fn migrate_legacy_sync_backend_state(legacy: &Path, path: &Path) {
    let legacy_state = read_sync_backend_state_file(legacy).ok().flatten();
    let current_state = read_sync_backend_state_file(path).ok().flatten();
    let outcome = match (&legacy_state, &current_state) {
        (Some(legacy_state), Some(current_state))
            if legacy_state.generation <= current_state.generation =>
        {
            remove_file_durably(legacy)
        }
        (Some(_), _) => fs::rename(legacy, path).map_err(|error| error.to_string()),
        (None, Some(_)) => remove_file_durably(legacy),

        (None, None) => return,
    };
    if let Err(error) = outcome {
        if legacy.exists() {
            log::warn!(
                "Failed to migrate {} to {}: {error}",
                legacy.display(),
                path.display()
            );
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConfigPublicationPending {
    generation: u64,
    config_fingerprint: Option<String>,
    secrets_fingerprint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CredentialBinding {
    generation: u64,
    endpoint_fingerprint: String,
    credential_fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CredentialBindingPending {
    service: String,
    generation: u64,
    endpoint_fingerprint: String,
    credential_fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConfigCredentialStateFile {
    version: u8,
    config_generation: u64,
    config_fingerprint: Option<String>,
    secrets_fingerprint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pending_config: Option<ConfigPublicationPending>,
    #[serde(default)]
    credential_generation: u64,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    bindings: BTreeMap<String, CredentialBinding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pending_credential: Option<CredentialBindingPending>,
}

impl ConfigCredentialStateFile {
    fn from_current_files(config_path: &Path, secrets_path: &Path) -> Result<Self, String> {
        Ok(Self {
            version: CONFIG_CREDENTIAL_STATE_VERSION,
            config_generation: 0,
            config_fingerprint: fingerprint_optional_file(config_path)?,
            secrets_fingerprint: fingerprint_optional_file(secrets_path)?,
            pending_config: None,
            credential_generation: 0,
            bindings: BTreeMap::new(),
            pending_credential: None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ConfigPublicationStage {
    PendingState,
    PublicConfig,
    SecretConfig,
    ReadBack,
    CommittedState,
}

impl ConfigPublicationStage {
    #[cfg(test)]
    const ALL: [Self; 5] = [
        Self::PendingState,
        Self::PublicConfig,
        Self::SecretConfig,
        Self::ReadBack,
        Self::CommittedState,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CredentialService {
    Cloud,
}

impl CredentialService {
    fn from_state_key(value: &str) -> Option<Self> {
        match value {
            "cloud" => Some(Self::Cloud),
            _ => None,
        }
    }

    fn state_key(self) -> &'static str {
        match self {
            Self::Cloud => "cloud",
        }
    }

    fn keyring_key(self) -> &'static str {
        match self {
            Self::Cloud => KEYRING_CLOUD_TOKEN,
        }
    }

    fn fallback<'a>(self, config: &'a AppConfigToml) -> Option<&'a str> {
        match self {
            Self::Cloud => config.cloud_token.as_deref(),
        }
    }

    fn set_fallback(self, config: &mut AppConfigToml, value: Option<String>) {
        match self {
            Self::Cloud => config.cloud_token = value,
        }
    }

    fn endpoint_identity(self, config: &AppConfigToml) -> Value {
        match self {
            Self::Cloud => serde_json::json!({
                "url": config.cloud_url.as_deref().unwrap_or("").trim(),
                "allowInsecureHttp": config.cloud_allow_insecure_http.as_deref() == Some("true"),
            }),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum CredentialSecretUpdate {
    #[cfg_attr(not(test), allow(dead_code))]
    Keep,
    Replace(Option<String>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CredentialPublicationStage {
    PendingState,
    SecretStore,
    ConfigPair,
    ReadBack,
    CommittedState,
}

impl CredentialPublicationStage {
    #[cfg(test)]
    const ALL: [Self; 5] = [
        Self::PendingState,
        Self::SecretStore,
        Self::ConfigPair,
        Self::ReadBack,
        Self::CommittedState,
    ];
}

fn config_credential_state_path_from_secrets_path(secrets_path: &Path) -> PathBuf {
    secrets_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(CONFIG_CREDENTIAL_STATE_FILE_NAME)
}

fn config_rollback_path(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("config");
    path.parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!(".{name}.mindwtr-rollback"))
}

fn fingerprint_bytes(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn fingerprint_optional_file(path: &Path) -> Result<Option<String>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(fingerprint_bytes(&bytes))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Failed to fingerprint {}: {error}", path.display())),
    }
}

pub(crate) fn get_sync_backend_state_path(app: &tauri::AppHandle) -> PathBuf {
    sync_backend_state_path_in(&crate::storage::get_config_dir(app))
}

fn write_owner_only_atomic_text(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Failed to resolve private state directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    restrict_to_owner(parent, 0o700)?;
    if path.exists() {
        restrict_to_owner(path, 0o600)?;
    }
    write_atomic_text_with_hooks(
        path,
        content,
        true,
        publish_atomic_temp_file,
        sync_config_parent_directory,
    )
}

pub(crate) fn write_atomic_text(
    path: &Path,
    content: &str,
    owner_only: bool,
) -> Result<(), String> {
    write_atomic_text_with_hooks(
        path,
        content,
        owner_only,
        publish_atomic_temp_file,
        sync_config_parent_directory,
    )
}

fn write_atomic_text_with_hooks<Publish, SyncParent>(
    path: &Path,
    content: &str,
    owner_only: bool,
    publish: Publish,
    sync_parent: SyncParent,
) -> Result<(), String>
where
    Publish: FnOnce(tempfile::NamedTempFile, &Path) -> Result<(), String>,
    SyncParent: FnOnce(&Path) -> Result<(), String>,
{
    let parent = path
        .parent()
        .ok_or_else(|| "Failed to resolve config directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp_file = tempfile::Builder::new()
        .prefix(".mindwtr-config-")
        .suffix(".tmp")
        .tempfile_in(parent)
        .map_err(|e| e.to_string())?;
    if owner_only {
        restrict_to_owner(temp_file.path(), 0o600)?;
    }
    temp_file
        .write_all(content.as_bytes())
        .and_then(|_| temp_file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    publish(temp_file, path)?;
    if owner_only {
        restrict_to_owner(path, 0o600)?;
    }
    sync_parent(parent)
}

fn remove_config_file_for_platform(path: &Path) -> Result<bool, String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.to_string()),
    }
}

fn remove_file_durably(path: &Path) -> Result<(), String> {
    remove_file_durably_with_hooks(
        path,
        remove_config_file_for_platform,
        sync_config_parent_directory,
    )
}

fn remove_file_durably_with_hooks<Remove, SyncParent>(
    path: &Path,
    remove: Remove,
    sync_parent: SyncParent,
) -> Result<(), String>
where
    Remove: FnOnce(&Path) -> Result<bool, String>,
    SyncParent: FnOnce(&Path) -> Result<(), String>,
{
    if !remove(path)? {
        return Ok(());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "Failed to resolve config directory".to_string())?;
    sync_parent(parent)
}

fn read_config_credential_state_file(
    path: &Path,
) -> Result<Option<ConfigCredentialStateFile>, String> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Failed to inspect config credential state".to_string()),
    };
    let state: ConfigCredentialStateFile =
        serde_json::from_str(&raw).map_err(|_| "Config credential state is invalid".to_string())?;
    if state.version != CONFIG_CREDENTIAL_STATE_VERSION {
        return Err("Config credential state has an unsupported version".to_string());
    }
    Ok(Some(state))
}

fn write_config_credential_state_file(
    path: &Path,
    state: &ConfigCredentialStateFile,
) -> Result<(), String> {
    if state.version != CONFIG_CREDENTIAL_STATE_VERSION {
        return Err("Config credential state has an unsupported version".to_string());
    }
    let payload = serde_json::to_string(state)
        .map_err(|_| "Failed to serialize config credential state".to_string())?;
    write_owner_only_atomic_text(path, &payload)?;
    let persisted = read_config_credential_state_file(path)?
        .ok_or_else(|| "Config credential state is missing after write".to_string())?;
    if persisted != *state {
        return Err("Config credential state failed durable read-back verification".to_string());
    }
    Ok(())
}

fn read_optional_bytes(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Failed to read {}: {error}", path.display())),
    }
}

fn restore_optional_file(
    path: &Path,
    bytes: Option<&[u8]>,
    owner_only: bool,
) -> Result<(), String> {
    match bytes {
        Some(bytes) => {
            let content = std::str::from_utf8(bytes)
                .map_err(|_| format!("Failed to restore {}", path.display()))?;
            write_atomic_text(path, content, owner_only)
        }
        None => remove_file_durably(path),
    }
}

fn cleanup_config_rollback_files(config_path: &Path, secrets_path: &Path) {
    let _ = remove_file_durably(&config_rollback_path(config_path));
    let _ = remove_file_durably(&config_rollback_path(secrets_path));
}

fn read_sync_backend_state_file(
    path: &Path,
) -> Result<Option<SyncBackendStateFile>, String> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Failed to inspect the sync backend state".to_string()),
    };
    let state: SyncBackendStateFile = serde_json::from_str(&raw)
        .map_err(|_| "Sync backend state is invalid".to_string())?;
    validate_sync_backend_state(&state)?;
    Ok(Some(state))
}

fn validate_sync_backend_state(state: &SyncBackendStateFile) -> Result<(), String> {
    if state.version != SYNC_BACKEND_STATE_VERSION {
        return Err("Sync backend state has an unsupported version".to_string());
    }
    if normalize_backend(state.sync_backend_marker.trim()).is_none() {
        return Err("Sync backend state has an invalid backend marker".to_string());
    }
    Ok(())
}

fn write_sync_backend_state_file(
    path: &Path,
    state: &SyncBackendStateFile,
) -> Result<(), String> {
    validate_sync_backend_state(state)?;
    let payload = serde_json::to_string(state)
        .map_err(|_| "Failed to serialize the sync backend state".to_string())?;
    write_owner_only_atomic_text(path, &payload)?;
    let persisted = read_sync_backend_state_file(path)?
        .ok_or_else(|| "Sync backend state is missing after write".to_string())?;
    if persisted != *state {
        return Err("Sync backend state failed durable read-back verification".to_string());
    }
    Ok(())
}

#[cfg(test)]
fn write_secrets_toml_with_hooks<F, P>(
    path: &Path,
    config: &AppConfigToml,
    mut restrict: F,
    publish: P,
) -> Result<(), String>
where
    F: FnMut(&Path, u32) -> Result<(), String>,
    P: FnOnce(tempfile::NamedTempFile, &Path) -> Result<(), String>,
{
    let parent = path
        .parent()
        .ok_or_else(|| "Failed to resolve secrets directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    restrict(parent, 0o700)?;
    if path.exists() {
        restrict(path, 0o600)?;
    }
    let content = serialize_config_toml_with_header(path, config, "# Mindwtr desktop secrets")?;
    let mut temp_file = tempfile::Builder::new()
        .prefix(".mindwtr-secrets-")
        .suffix(".tmp")
        .tempfile_in(parent)
        .map_err(|e| e.to_string())?;

    restrict(temp_file.path(), 0o600)?;
    temp_file
        .write_all(content.as_bytes())
        .and_then(|_| temp_file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    publish(temp_file, path)?;
    restrict(path, 0o600)?;
    sync_config_parent_directory(parent)
}

fn preflight_existing_config_toml(path: &Path) -> Result<(), String> {
    match fs::read_to_string(path) {
        Ok(existing) => {
            if !existing.trim().is_empty() && toml::from_str::<AppConfigToml>(&existing).is_err() {
                return Err(format!(
                    "Refusing to overwrite {}: its current contents could not be parsed. \
                     Fix or remove the file by hand, then retry.",
                    path.display()
                ));
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(format!(
                "Refusing to overwrite {} because it could not be read: {error}",
                path.display()
            ));
        }
    }
    Ok(())
}

fn serialize_config_toml_with_header(
    path: &Path,
    config: &AppConfigToml,
    header: &str,
) -> Result<String, String> {
    preflight_existing_config_toml(path)?;
    let body = toml::to_string(config).map_err(|e| e.to_string())?;
    Ok(format!("{header}\n{body}"))
}

#[cfg(test)]
fn write_config_toml_with_header(
    path: &Path,
    config: &AppConfigToml,
    header: &str,
) -> Result<(), String> {
    let content = serialize_config_toml_with_header(path, config, header)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, content).map_err(|e| e.to_string())
}

fn config_as_object(config: &AppConfigToml) -> Map<String, Value> {
    match serde_json::to_value(config).expect("AppConfigToml serializes infallibly") {
        Value::Object(map) => map,
        _ => unreachable!("AppConfigToml always serializes to a JSON object"),
    }
}

fn object_as_config(map: Map<String, Value>) -> AppConfigToml {
    serde_json::from_value(Value::Object(map))
        .expect("a subset of AppConfigToml's own fields always deserializes")
}

fn merge_config(base: &mut AppConfigToml, overrides: AppConfigToml) {
    let mut merged = config_as_object(base);
    for (key, value) in config_as_object(&overrides) {
        if !value.is_null() {
            merged.insert(key, value);
        }
    }
    *base = object_as_config(merged);
}

fn read_config_before_legacy_secret_migration(
    app: &tauri::AppHandle,
) -> Result<AppConfigToml, String> {
    let config_path = get_config_path(app);
    let secrets_path = get_secrets_path(app);
    read_config_files_verified(&config_path, &secrets_path)
}

pub(crate) fn read_config_verified(app: &tauri::AppHandle) -> Result<AppConfigToml, String> {
    let mut config = read_config_before_legacy_secret_migration(app)?;
    migrate_legacy_secrets(app, &mut config)?;
    Ok(config)
}

pub(crate) fn read_config(app: &tauri::AppHandle) -> AppConfigToml {
    let mut config = match read_config_before_legacy_secret_migration(app) {
        Ok(config) => config,
        Err(error) => {
            log::error!("Config generation verification failed: {error}");
            return AppConfigToml::default();
        }
    };
    if let Err(error) = migrate_legacy_secrets(app, &mut config) {
        log::warn!("Failed to clear migrated plaintext secrets from config.toml: {error}");
        emit_keyring_fallback_warning(app, "Migrated secrets");
    }
    config
}

const SECRET_FIELDS: &[&str] = &[
    "cloud_token",
    "external_calendars",
    "local_api_token",
    "mcp_token",
];

fn split_config_for_secrets(config: &AppConfigToml) -> (AppConfigToml, AppConfigToml) {
    let mut public_map = config_as_object(config);
    let mut secrets_map = Map::new();
    for &field in SECRET_FIELDS {
        if let Some(value) = public_map.remove(field).filter(|value| !value.is_null()) {
            secrets_map.insert(field.to_string(), value);
        }
    }
    (object_as_config(public_map), object_as_config(secrets_map))
}

fn config_has_values(config: &AppConfigToml) -> bool {
    *config != AppConfigToml::default()
}

fn config_pair_matches_state(
    config_path: &Path,
    secrets_path: &Path,
    config_fingerprint: &Option<String>,
    secrets_fingerprint: &Option<String>,
) -> Result<bool, String> {
    Ok(
        fingerprint_optional_file(config_path)? == *config_fingerprint
            && fingerprint_optional_file(secrets_path)? == *secrets_fingerprint,
    )
}

fn recover_config_publication_unlocked(
    config_path: &Path,
    secrets_path: &Path,
) -> Result<Option<ConfigCredentialStateFile>, String> {
    let state_path = config_credential_state_path_from_secrets_path(secrets_path);
    let Some(mut state) = read_config_credential_state_file(&state_path)? else {
        return Ok(None);
    };

    if let Some(pending) = state.pending_config.clone() {
        let committed_matches = config_pair_matches_state(
            config_path,
            secrets_path,
            &state.config_fingerprint,
            &state.secrets_fingerprint,
        )?;
        let target_matches = config_pair_matches_state(
            config_path,
            secrets_path,
            &pending.config_fingerprint,
            &pending.secrets_fingerprint,
        )?;
        if target_matches {
            state.config_generation = pending.generation;
            state.config_fingerprint = pending.config_fingerprint;
            state.secrets_fingerprint = pending.secrets_fingerprint;
        } else if !committed_matches {
            let config_backup = read_optional_bytes(&config_rollback_path(config_path))?;
            let secrets_backup = read_optional_bytes(&config_rollback_path(secrets_path))?;
            if state.config_fingerprint.is_some() && config_backup.is_none() {
                return Err("Config transaction rollback file is missing".to_string());
            }
            if state.secrets_fingerprint.is_some() && secrets_backup.is_none() {
                return Err("Secrets transaction rollback file is missing".to_string());
            }
            restore_optional_file(config_path, config_backup.as_deref(), false)?;
            restore_optional_file(secrets_path, secrets_backup.as_deref(), true)?;
            if !config_pair_matches_state(
                config_path,
                secrets_path,
                &state.config_fingerprint,
                &state.secrets_fingerprint,
            )? {
                return Err("Config transaction rollback verification failed".to_string());
            }
        }
        state.pending_config = None;
        write_config_credential_state_file(&state_path, &state)?;
        cleanup_config_rollback_files(config_path, secrets_path);
    }

    if !config_pair_matches_state(
        config_path,
        secrets_path,
        &state.config_fingerprint,
        &state.secrets_fingerprint,
    )? {
        read_config_toml_optional_strict(config_path).map_err(|error| {
            format!(
                "Config file {} was modified outside the app and no longer reads: {error}",
                config_path.display()
            )
        })?;
        read_config_toml_optional_strict(secrets_path).map_err(|error| {
            format!(
                "Secrets file {} was modified outside the app and no longer reads: {error}",
                secrets_path.display()
            )
        })?;
        state.config_generation += 1;
        state.config_fingerprint = fingerprint_optional_file(config_path)?;
        state.secrets_fingerprint = fingerprint_optional_file(secrets_path)?;
        write_config_credential_state_file(&state_path, &state)?;
    }
    cleanup_config_rollback_files(config_path, secrets_path);
    Ok(Some(state))
}

fn read_config_files_verified_unlocked(
    config_path: &Path,
    secrets_path: &Path,
) -> Result<AppConfigToml, String> {
    recover_config_publication_unlocked(config_path, secrets_path)?;
    read_config_files_unlocked(config_path, secrets_path)
}

pub(crate) fn read_config_files_verified(
    config_path: &Path,
    secrets_path: &Path,
) -> Result<AppConfigToml, String> {
    let _credential_guard = lock_sync_backend_state()?;
    read_config_files_verified_unlocked(config_path, secrets_path)
}

fn rollback_config_publication(
    config_path: &Path,
    secrets_path: &Path,
    previous_config: Option<&[u8]>,
    previous_secrets: Option<&[u8]>,
    state_path: &Path,
) -> Result<(), String> {
    restore_optional_file(config_path, previous_config, false)?;
    restore_optional_file(secrets_path, previous_secrets, true)?;
    let mut state = read_config_credential_state_file(state_path)?
        .ok_or_else(|| "Config credential state is missing during rollback".to_string())?;
    state.config_generation = state
        .config_generation
        .checked_add(1)
        .ok_or_else(|| "Config generation overflowed".to_string())?;
    state.config_fingerprint = previous_config.map(fingerprint_bytes);
    state.secrets_fingerprint = previous_secrets.map(fingerprint_bytes);
    state.pending_config = None;
    write_config_credential_state_file(state_path, &state)?;
    if !config_pair_matches_state(
        config_path,
        secrets_path,
        &state.config_fingerprint,
        &state.secrets_fingerprint,
    )? {
        return Err("Config rollback read-back verification failed".to_string());
    }
    cleanup_config_rollback_files(config_path, secrets_path);
    Ok(())
}

fn publish_config_pair_unlocked<AfterStage>(
    config_path: &Path,
    secrets_path: &Path,
    public_content: &str,
    secrets_content: Option<&str>,
    mut after_stage: AfterStage,
) -> Result<(), String>
where
    AfterStage: FnMut(ConfigPublicationStage) -> Result<(), String>,
{
    let state_path = config_credential_state_path_from_secrets_path(secrets_path);
    let recovered_state = recover_config_publication_unlocked(config_path, secrets_path)?;
    let previous_config = read_optional_bytes(config_path)?;
    let previous_secrets = read_optional_bytes(secrets_path)?;
    restore_optional_file(
        &config_rollback_path(config_path),
        previous_config.as_deref(),
        true,
    )?;
    restore_optional_file(
        &config_rollback_path(secrets_path),
        previous_secrets.as_deref(),
        true,
    )?;

    let mut state = recovered_state.unwrap_or(ConfigCredentialStateFile::from_current_files(
        config_path,
        secrets_path,
    )?);
    let next_generation = state
        .config_generation
        .checked_add(1)
        .ok_or_else(|| "Config generation overflowed".to_string())?;
    state.pending_config = Some(ConfigPublicationPending {
        generation: next_generation,
        config_fingerprint: Some(fingerprint_bytes(public_content.as_bytes())),
        secrets_fingerprint: secrets_content.map(|content| fingerprint_bytes(content.as_bytes())),
    });
    write_config_credential_state_file(&state_path, &state)?;

    let publication = (|| -> Result<(), String> {
        after_stage(ConfigPublicationStage::PendingState)?;
        write_atomic_text(config_path, public_content, false)?;
        after_stage(ConfigPublicationStage::PublicConfig)?;
        if let Some(content) = secrets_content {
            write_atomic_text(secrets_path, content, true)?;
        } else {
            remove_file_durably(secrets_path)?;
        }
        after_stage(ConfigPublicationStage::SecretConfig)?;

        let pending = state
            .pending_config
            .as_ref()
            .expect("pending config publication exists");
        if !config_pair_matches_state(
            config_path,
            secrets_path,
            &pending.config_fingerprint,
            &pending.secrets_fingerprint,
        )? {
            return Err("Config publication failed durable read-back verification".to_string());
        }
        after_stage(ConfigPublicationStage::ReadBack)?;
        state.config_generation = pending.generation;
        state.config_fingerprint = pending.config_fingerprint.clone();
        state.secrets_fingerprint = pending.secrets_fingerprint.clone();
        state.pending_config = None;
        write_config_credential_state_file(&state_path, &state)?;
        after_stage(ConfigPublicationStage::CommittedState)?;
        cleanup_config_rollback_files(config_path, secrets_path);
        Ok(())
    })();

    if let Err(error) = publication {
        if let Err(rollback_error) = rollback_config_publication(
            config_path,
            secrets_path,
            previous_config.as_deref(),
            previous_secrets.as_deref(),
            &state_path,
        ) {
            return Err(format!(
                "{error}; rollback failed and credentials remain fail-closed: {rollback_error}"
            ));
        }
        return Err(error);
    }
    Ok(())
}

fn lock_sync_backend_state() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    Ok(SYNC_BACKEND_STATE_MUTEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()))
}

fn config_read_modify_write_lock() -> &'static std::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| std::sync::Mutex::new(()))
}

pub(crate) fn lock_config_read_modify_write() -> Result<std::sync::MutexGuard<'static, ()>, String>
{
    Ok(config_read_modify_write_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()))
}

pub(crate) fn write_config_files(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
) -> Result<(), String> {
    let _credential_guard = lock_sync_backend_state()?;
    write_config_files_unlocked(config_path, secrets_path, config)
}

#[cfg(test)]
fn write_config_files_with_stage_hook<AfterStage>(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
    after_stage: AfterStage,
) -> Result<(), String>
where
    AfterStage: FnMut(ConfigPublicationStage) -> Result<(), String>,
{
    let _credential_guard = lock_sync_backend_state()?;
    write_config_files_with_backend_authority_unlocked_with_hook(
        config_path,
        secrets_path,
        config,
        true,
        after_stage,
    )
}

fn write_config_files_unlocked(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
) -> Result<(), String> {
    write_config_files_with_backend_authority_unlocked(config_path, secrets_path, config, true)
}

fn write_config_files_with_backend_authority_unlocked(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
    preserve_dedicated_backend: bool,
) -> Result<(), String> {
    write_config_files_with_backend_authority_unlocked_with_hook(
        config_path,
        secrets_path,
        config,
        preserve_dedicated_backend,
        |_| Ok(()),
    )
}

fn write_config_files_with_backend_authority_unlocked_with_hook<AfterStage>(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
    preserve_dedicated_backend: bool,
    after_stage: AfterStage,
) -> Result<(), String>
where
    AfterStage: FnMut(ConfigPublicationStage) -> Result<(), String>,
{
    preflight_existing_config_toml(config_path)?;
    preflight_existing_config_toml(secrets_path)?;
    let mut sanitized = config.clone();
    let state_path = sync_backend_state_path_from_secrets_path(secrets_path);
    if let Some(state) = read_sync_backend_state_file(&state_path)? {
        if preserve_dedicated_backend {
            let marker = normalize_backend(state.sync_backend_marker.trim())
                .expect("validated sync backend marker");
            sanitized.sync_backend = Some(marker.to_string());
        }
    }
    let (public_config, secrets_config) = split_config_for_secrets(&sanitized);
    let public_content =
        serialize_config_toml_with_header(config_path, &public_config, "# Mindwtr desktop config")?;
    let secrets_content = if config_has_values(&secrets_config) {
        Some(serialize_config_toml_with_header(
            secrets_path,
            &secrets_config,
            "# Mindwtr desktop secrets",
        )?)
    } else {
        None
    };
    publish_config_pair_unlocked(
        config_path,
        secrets_path,
        &public_content,
        secrets_content.as_deref(),
        after_stage,
    )?;
    Ok(())
}

fn endpoint_fingerprint(service: CredentialService, config: &AppConfigToml) -> String {
    let encoded = serde_json::to_vec(&service.endpoint_identity(config))
        .expect("credential endpoint identity serializes infallibly");
    fingerprint_bytes(&encoded)
}

fn credential_fingerprint(secret: Option<&str>) -> String {
    let mut digest = Sha256::new();
    match secret {
        Some(secret) => {
            digest.update(b"mindwtr-credential-present\0");
            digest.update(secret.as_bytes());
        }
        None => digest.update(b"mindwtr-credential-absent\0"),
    }
    format!("{:x}", digest.finalize())
}

fn load_config_credential_state_unlocked(
    config_path: &Path,
    secrets_path: &Path,
) -> Result<ConfigCredentialStateFile, String> {
    let state_path = config_credential_state_path_from_secrets_path(secrets_path);
    if let Some(state) = recover_config_publication_unlocked(config_path, secrets_path)? {
        return Ok(state);
    }
    let state = ConfigCredentialStateFile::from_current_files(config_path, secrets_path)?;
    write_config_credential_state_file(&state_path, &state)?;
    Ok(state)
}

fn select_secret_for_fingerprint(
    expected_fingerprint: &str,
    keyring: Result<Option<String>, String>,
    fallback: Option<String>,
) -> Result<Option<String>, String> {
    if expected_fingerprint == credential_fingerprint(None) {
        return Ok(None);
    }
    if let Ok(Some(secret)) = &keyring {
        if credential_fingerprint(Some(secret)) == expected_fingerprint {
            return Ok(Some(secret.clone()));
        }
    }
    if let Some(secret) = fallback {
        if credential_fingerprint(Some(&secret)) == expected_fingerprint {
            return Ok(Some(secret));
        }
    }
    Err("Credential binding does not match any available secret authority".to_string())
}

fn select_exact_secret_for_fingerprint(
    expected_fingerprint: &str,
    keyring: &Result<Option<String>, String>,
    fallback: Option<String>,
) -> Result<Option<String>, String> {
    if expected_fingerprint == credential_fingerprint(None) {
        return match (keyring, fallback) {
            (Ok(None), None) => Ok(None),
            _ => Err("Pending credential authorities do not prove absence".to_string()),
        };
    }

    let mut matched: Option<String> = None;
    if let Ok(Some(secret)) = keyring {
        if credential_fingerprint(Some(secret)) != expected_fingerprint {
            return Err("Pending keyring credential does not match its target".to_string());
        }
        matched = Some(secret.clone());
    }
    if let Some(secret) = fallback {
        if credential_fingerprint(Some(&secret)) != expected_fingerprint {
            return Err("Pending fallback credential does not match its target".to_string());
        }
        matched = Some(secret);
    }
    matched
        .map(Some)
        .ok_or_else(|| "Pending credential target has no exact available authority".to_string())
}

enum PendingCredentialResolution {
    NotApplicable,
    Resolved(Option<String>),
}

fn next_credential_generation_for_service(
    state: &ConfigCredentialStateFile,
    service: CredentialService,
) -> Result<u64, String> {
    state
        .bindings
        .get(service.state_key())
        .map(|binding| binding.generation)
        .unwrap_or(0)
        .checked_add(1)
        .ok_or_else(|| format!("{} credential generation overflowed", service.state_key()))
}

fn reconcile_pending_credential_unlocked(
    state_path: &Path,
    state: &mut ConfigCredentialStateFile,
    config: &AppConfigToml,
    service: CredentialService,
    keyring: &Result<Option<String>, String>,
) -> Result<PendingCredentialResolution, String> {
    let Some(pending) = state.pending_credential.clone() else {
        return Ok(PendingCredentialResolution::NotApplicable);
    };
    if pending.service != service.state_key() {
        return Ok(PendingCredentialResolution::NotApplicable);
    }
    CredentialService::from_state_key(&pending.service)
        .ok_or_else(|| "Credential pending marker names an invalid service".to_string())?;

    let service_key = service.state_key();
    let binding = state
        .bindings
        .get(service_key)
        .cloned()
        .ok_or_else(|| format!("{service_key} pending credential has no committed binding"))?;
    let current_endpoint_fingerprint = endpoint_fingerprint(service, config);
    let fallback = service.fallback(config).map(str::to_string);

    if binding.endpoint_fingerprint == current_endpoint_fingerprint {
        if let Ok(secret) = select_exact_secret_for_fingerprint(
            &binding.credential_fingerprint,
            keyring,
            fallback.clone(),
        ) {
            state.pending_credential = None;
            write_config_credential_state_file(state_path, state)?;
            return Ok(PendingCredentialResolution::Resolved(secret));
        }
    }

    let expected_generation = next_credential_generation_for_service(state, service)?;
    if pending.generation == expected_generation
        && pending.endpoint_fingerprint == current_endpoint_fingerprint
    {
        if let Ok(secret) =
            select_exact_secret_for_fingerprint(&pending.credential_fingerprint, keyring, fallback)
        {
            state.credential_generation = pending.generation;
            state.bindings.insert(
                service_key.to_string(),
                CredentialBinding {
                    generation: pending.generation,
                    endpoint_fingerprint: pending.endpoint_fingerprint,
                    credential_fingerprint: pending.credential_fingerprint,
                },
            );
            state.pending_credential = None;
            write_config_credential_state_file(state_path, state)?;
            return Ok(PendingCredentialResolution::Resolved(secret));
        }
    }

    Err(format!(
        "{service_key} credential update was interrupted and remains fail-closed"
    ))
}

fn resolve_bound_credential_unlocked(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
    service: CredentialService,
    keyring: Result<Option<String>, String>,
) -> Result<Option<String>, String> {
    let state_path = config_credential_state_path_from_secrets_path(secrets_path);
    let mut state = load_config_credential_state_unlocked(config_path, secrets_path)?;
    if let PendingCredentialResolution::Resolved(secret) =
        reconcile_pending_credential_unlocked(&state_path, &mut state, config, service, &keyring)?
    {
        return Ok(secret);
    }
    let service_key = service.state_key();
    let current_endpoint_fingerprint = endpoint_fingerprint(service, config);
    if let Some(binding) = state.bindings.get(service_key) {
        if binding.endpoint_fingerprint != current_endpoint_fingerprint {
            return Err(format!(
                "{} endpoint does not match its committed credential binding",
                service_key
            ));
        }
        return select_secret_for_fingerprint(
            &binding.credential_fingerprint,
            keyring,
            service.fallback(config).map(str::to_string),
        );
    }

    let fallback = service.fallback(config).map(str::to_string);
    let effective = match keyring {
        Ok(Some(secret)) => Some(secret),
        Ok(None) => fallback,
        Err(_) if fallback.is_some() => fallback,
        Err(_) => {
            return Err(format!(
                "{} credential authority is unavailable",
                service_key
            ))
        }
    };
    let service_generation = next_credential_generation_for_service(&state, service)?;
    state.credential_generation = state.credential_generation.max(service_generation);
    state.bindings.insert(
        service_key.to_string(),
        CredentialBinding {
            generation: service_generation,
            endpoint_fingerprint: current_endpoint_fingerprint,
            credential_fingerprint: credential_fingerprint(effective.as_deref()),
        },
    );
    write_config_credential_state_file(&state_path, &state)?;
    Ok(effective)
}

fn resolve_sync_snapshot_secret_unlocked(
    config_path: &Path,
    secrets_path: &Path,
    config: &AppConfigToml,
    service: CredentialService,
    keyring: Result<Option<String>, String>,
    required: bool,
) -> Result<SyncSnapshotSecret, String> {
    match resolve_bound_credential_unlocked(config_path, secrets_path, config, service, keyring) {
        Ok(secret) => Ok(SyncSnapshotSecret::Known(secret.unwrap_or_default())),
        Err(error)
            if error
                == format!(
                    "{} credential authority is unavailable",
                    service.state_key()
                )
                || error == "Credential binding does not match any available secret authority" =>
        {
            Ok(SyncSnapshotSecret::Opaque)
        }
        Err(error)
            if !required
                && error
                    == format!(
                        "{} endpoint does not match its committed credential binding",
                        service.state_key()
                    ) =>
        {
            log::info!(
                "Inactive sync credential remains opaque extra.releaseCheck=v1.3.5/inactive-sync-credential service={} outcome=opaque",
                service.state_key()
            );
            Ok(SyncSnapshotSecret::Opaque)
        }
        Err(error) => Err(error),
    }
}

fn sync_snapshot_credential_required(
    config: &AppConfigToml,
    service: CredentialService,
    explicitly_required: bool,
) -> bool {
    let backend = config
        .sync_backend
        .as_deref()
        .and_then(|value| normalize_backend(value.trim()));
    explicitly_required
        || match service {
            CredentialService::Cloud => backend == Some("cloud"),
        }
}

fn read_bound_credential_paths_with<ReadSecret>(
    config_path: &Path,
    secrets_path: &Path,
    service: CredentialService,
    mut read_secret: ReadSecret,
) -> Result<(AppConfigToml, Option<String>), String>
where
    ReadSecret: FnMut() -> Result<Option<String>, String>,
{
    let _credential_guard = lock_sync_backend_state()?;
    let config = read_config_files_verified_unlocked(config_path, secrets_path)?;
    let secret = resolve_bound_credential_unlocked(
        config_path,
        secrets_path,
        &config,
        service,
        read_secret(),
    )?;
    Ok((config, secret))
}

fn restore_credential_transaction<WriteSecret>(
    config_path: &Path,
    secrets_path: &Path,
    previous_config: &AppConfigToml,
    previous_keyring: &Result<Option<String>, String>,
    secret_store_changed: bool,
    previous_credential_generation: u64,
    previous_bindings: &BTreeMap<String, CredentialBinding>,
    write_secret: &mut WriteSecret,
) -> Result<(), String>
where
    WriteSecret: FnMut(Option<String>) -> Result<(), String>,
{
    if secret_store_changed {
        let previous = previous_keyring.as_ref().map_err(|_| {
            "Previous keyring value was opaque, so rollback cannot be verified".to_string()
        })?;
        write_secret(previous.clone())?;
    }
    write_config_files_unlocked(config_path, secrets_path, previous_config)?;
    let state_path = config_credential_state_path_from_secrets_path(secrets_path);
    let mut state = load_config_credential_state_unlocked(config_path, secrets_path)?;
    state.credential_generation = previous_credential_generation;
    state.bindings = previous_bindings.clone();
    state.pending_credential = None;
    write_config_credential_state_file(&state_path, &state)
}

fn update_bound_credential_paths_with<MutateConfig, ReadSecret, WriteSecret, AfterStage>(
    config_path: &Path,
    secrets_path: &Path,
    service: CredentialService,
    secret_update: CredentialSecretUpdate,
    mutate_config: MutateConfig,
    mut read_secret: ReadSecret,
    mut write_secret: WriteSecret,
    mut after_stage: AfterStage,
) -> Result<AppConfigToml, String>
where
    MutateConfig: FnOnce(&mut AppConfigToml),
    ReadSecret: FnMut() -> Result<Option<String>, String>,
    WriteSecret: FnMut(Option<String>) -> Result<(), String>,
    AfterStage: FnMut(CredentialPublicationStage) -> Result<(), String>,
{
    let _credential_guard = lock_sync_backend_state()?;
    let previous_config = read_config_files_verified_unlocked(config_path, secrets_path)?;
    let previous_keyring = read_secret();
    let previous_effective_result = resolve_bound_credential_unlocked(
        config_path,
        secrets_path,
        &previous_config,
        service,
        previous_keyring.clone(),
    );
    let previous_effective = match previous_effective_result {
        Ok(secret) => secret,
        Err(_) if matches!(&secret_update, CredentialSecretUpdate::Replace(_)) => None,
        Err(error) => return Err(error),
    };
    let previous_state = load_config_credential_state_unlocked(config_path, secrets_path)?;
    if let Some(pending) = &previous_state.pending_credential {
        if pending.service != service.state_key() {
            return Err(format!(
                "{} credential update is still pending",
                pending.service
            ));
        }
    }
    let mut next_config = previous_config.clone();
    mutate_config(&mut next_config);
    let next_secret = match &secret_update {
        CredentialSecretUpdate::Keep => previous_effective,
        CredentialSecretUpdate::Replace(secret) => secret.clone(),
    };
    let target_endpoint_fingerprint = endpoint_fingerprint(service, &next_config);
    let target_credential_fingerprint = credential_fingerprint(next_secret.as_deref());
    let state_path = config_credential_state_path_from_secrets_path(secrets_path);
    let mut state = previous_state.clone();
    let next_generation = next_credential_generation_for_service(&state, service)?;
    state.pending_credential = Some(CredentialBindingPending {
        service: service.state_key().to_string(),
        generation: next_generation,
        endpoint_fingerprint: target_endpoint_fingerprint.clone(),
        credential_fingerprint: target_credential_fingerprint.clone(),
    });
    write_config_credential_state_file(&state_path, &state)?;

    let mut secret_store_changed = false;
    let transaction = (|| -> Result<AppConfigToml, String> {
        after_stage(CredentialPublicationStage::PendingState)?;
        if matches!(&secret_update, CredentialSecretUpdate::Replace(_)) {
            match write_secret(next_secret.clone()) {
                Ok(()) => {
                    secret_store_changed = true;
                    service.set_fallback(&mut next_config, None);
                }
                Err(_) => service.set_fallback(&mut next_config, next_secret.clone()),
            }
        }
        after_stage(CredentialPublicationStage::SecretStore)?;
        write_config_files_unlocked(config_path, secrets_path, &next_config)?;
        after_stage(CredentialPublicationStage::ConfigPair)?;

        let readback_config = read_config_files_verified_unlocked(config_path, secrets_path)?;
        if endpoint_fingerprint(service, &readback_config) != target_endpoint_fingerprint {
            return Err("Credential endpoint failed durable read-back verification".to_string());
        }
        select_secret_for_fingerprint(
            &target_credential_fingerprint,
            read_secret(),
            service.fallback(&readback_config).map(str::to_string),
        )?;
        after_stage(CredentialPublicationStage::ReadBack)?;

        let mut committed_state = load_config_credential_state_unlocked(config_path, secrets_path)?;
        let pending = committed_state
            .pending_credential
            .as_ref()
            .ok_or_else(|| "Credential pending marker disappeared before commit".to_string())?;
        if pending.service != service.state_key()
            || pending.generation != next_generation
            || pending.endpoint_fingerprint != target_endpoint_fingerprint
            || pending.credential_fingerprint != target_credential_fingerprint
        {
            return Err("Credential pending marker changed before commit".to_string());
        }
        committed_state.credential_generation =
            committed_state.credential_generation.max(next_generation);
        committed_state.bindings.insert(
            service.state_key().to_string(),
            CredentialBinding {
                generation: next_generation,
                endpoint_fingerprint: target_endpoint_fingerprint,
                credential_fingerprint: target_credential_fingerprint,
            },
        );
        committed_state.pending_credential = None;
        write_config_credential_state_file(&state_path, &committed_state)?;
        after_stage(CredentialPublicationStage::CommittedState)?;
        Ok(readback_config)
    })();

    match transaction {
        Ok(config) => Ok(config),
        Err(error) => {
            if let Err(rollback_error) = restore_credential_transaction(
                config_path,
                secrets_path,
                &previous_config,
                &previous_keyring,
                secret_store_changed,
                previous_state.credential_generation,
                &previous_state.bindings,
                &mut write_secret,
            ) {
                return Err(format!(
                    "{error}; rollback failed and credentials remain fail-closed: {rollback_error}"
                ));
            }
            Err(error)
        }
    }
}

pub(crate) fn read_bound_credential(
    app: &tauri::AppHandle,
    service: CredentialService,
) -> Result<(AppConfigToml, Option<String>), String> {
    read_bound_credential_paths_with(
        &get_config_path(app),
        &get_secrets_path(app),
        service,
        || get_keyring_secret(app, service.keyring_key()),
    )
}

pub(crate) fn update_bound_credential<MutateConfig>(
    app: &tauri::AppHandle,
    service: CredentialService,
    secret_update: CredentialSecretUpdate,
    mutate_config: MutateConfig,
) -> Result<AppConfigToml, String>
where
    MutateConfig: FnOnce(&mut AppConfigToml),
{
    update_bound_credential_paths_with(
        &get_config_path(app),
        &get_secrets_path(app),
        service,
        secret_update,
        mutate_config,
        || get_keyring_secret(app, service.keyring_key()),
        |secret| set_keyring_secret(app, service.keyring_key(), secret),
        |_| Ok(()),
    )
}

pub(crate) fn read_config_toml_optional_strict(path: &Path) -> Result<AppConfigToml, String> {
    match fs::read_to_string(path) {
        Ok(raw) => {
            if raw.trim().is_empty() {
                Ok(AppConfigToml::default())
            } else {
                toml::from_str(&raw).map_err(|_| {
                    format!(
                        "Failed to inspect {} while migrating Sync backend state",
                        path.display()
                    )
                })
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(AppConfigToml::default()),
        Err(_) => Err(format!(
            "Failed to inspect {} while migrating Sync backend state",
            path.display()
        )),
    }
}

fn read_config_files_unlocked(
    config_path: &Path,
    secrets_path: &Path,
) -> Result<AppConfigToml, String> {
    let mut config = read_config_toml_optional_strict(config_path)?;
    let secrets = read_config_toml_optional_strict(secrets_path)?;
    merge_config(&mut config, secrets);
    Ok(config)
}

pub(crate) fn load_or_migrate_sync_backend_state_paths_unlocked(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
) -> Result<SyncBackendStateFile, String> {
    recover_config_publication_unlocked(config_path, secrets_path)?;
    if let Some(state) = read_sync_backend_state_file(state_path)? {
        return Ok(state);
    }

    let mut config = read_config_toml_optional_strict(config_path)?;
    let secrets = read_config_toml_optional_strict(secrets_path)?;
    merge_config(&mut config, secrets);

    let backend = config
        .sync_backend
        .as_deref()
        .map(str::trim)
        .and_then(normalize_backend)
        .unwrap_or("off")
        .to_string();
    let state = SyncBackendStateFile {
        sync_backend_marker: backend,
        ..SyncBackendStateFile::default()
    };

    write_sync_backend_state_file(state_path, &state)?;
    write_config_files_unlocked(config_path, secrets_path, &config)?;
    Ok(state)
}

fn update_sync_backend_state_paths_unlocked<F>(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
    update: F,
) -> Result<SyncBackendStateFile, String>
where
    F: FnOnce(&mut SyncBackendStateFile) -> Result<(), String>,
{
    let mut state = load_or_migrate_sync_backend_state_paths_unlocked(
        config_path,
        secrets_path,
        state_path,
    )?;
    update(&mut state)?;
    state.generation = state
        .generation
        .checked_add(1)
        .ok_or_else(|| "Sync backend state generation overflowed".to_string())?;
    write_sync_backend_state_file(state_path, &state)?;
    Ok(state)
}

fn migrate_legacy_secrets(
    app: &tauri::AppHandle,
    config: &mut AppConfigToml,
) -> Result<(), String> {
    let mut migrated = false;
    if let Some(value) = config.cloud_token.clone() {
        if set_keyring_secret(app, KEYRING_CLOUD_TOKEN, Some(value)).is_ok() {
            config.cloud_token = None;
            migrated = true;
        }
    }
    if migrated {
        write_config_files(&get_config_path(app), &get_secrets_path(app), config)?;
    }
    Ok(())
}

fn keyring_service(app: &tauri::AppHandle) -> String {
    format!("{}:secrets", app.config().identifier)
}

fn keyring_entry(app: &tauri::AppHandle, key: &str) -> Result<Entry, String> {
    Entry::new(&keyring_service(app), key).map_err(|e| e.to_string())
}

pub(crate) fn get_keyring_secret(
    app: &tauri::AppHandle,
    key: &str,
) -> Result<Option<String>, String> {
    let entry = keyring_entry(app, key)?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn set_keyring_secret(
    app: &tauri::AppHandle,
    key: &str,
    value: Option<String>,
) -> Result<(), String> {
    let entry = keyring_entry(app, key)?;
    match value {
        Some(value) if !value.trim().is_empty() => {
            entry.set_password(value.trim()).map_err(|e| e.to_string())
        }
        _ => match entry.delete_password() {
            Ok(_) => Ok(()),
            Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        },
    }
}

fn normalize_backend(value: &str) -> Option<&str> {
    match value {
        "off" | "file" | "cloud" => Some(value),
        _ => None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(dead_code)]
enum SyncSnapshotSecret {
    Known(String),
    Opaque,
}

impl SyncSnapshotSecret {
    fn value(&self) -> Option<&str> {
        match self {
            Self::Known(value) => Some(value),
            Self::Opaque => None,
        }
    }

    fn authority(&self) -> &'static str {
        match self {
            Self::Known(_) => "known",
            Self::Opaque => "opaque",
        }
    }
}

fn sync_configuration_snapshot_value(
    config: &AppConfigToml,
    cloud_token: SyncSnapshotSecret,
) -> Value {
    serde_json::json!({
        "backend": config
            .sync_backend
            .as_deref()
            .and_then(|value| normalize_backend(value.trim()))
            .unwrap_or("off"),

        "syncPath": config.sync_path.clone().unwrap_or_default(),
        "cloud": {
            "url": config.cloud_url.clone().unwrap_or_default(),
            "token": cloud_token.value(),
            "tokenAuthority": cloud_token.authority(),
            "allowInsecureHttp": config.cloud_allow_insecure_http.as_deref() == Some("true"),
            "rememberToken": false,
        },
    })
}

#[cfg(test)]
fn sync_snapshot_secret_with(
    keyring: Result<Option<String>, String>,
    fallback: Result<Option<String>, String>,
) -> SyncSnapshotSecret {
    match (keyring, fallback) {
        (Ok(Some(secret)), _) | (Ok(None), Ok(Some(secret))) | (Err(_), Ok(Some(secret))) => {
            SyncSnapshotSecret::Known(secret)
        }
        (Ok(None), Ok(None)) => SyncSnapshotSecret::Known(String::new()),
        (Ok(None), Err(_)) | (Err(_), Ok(None)) | (Err(_), Err(_)) => SyncSnapshotSecret::Opaque,
    }
}

#[cfg(test)]
fn read_snapshot_config_paths(
    config_path: &Path,
    secrets_path: &Path,
) -> Result<
    (
        AppConfigToml,
        Result<Option<String>, String>,
    ),
    String,
> {
    let mut config = read_config_toml_optional_strict(config_path)?;
    let public_cloud_token = config.cloud_token.clone();
    let secrets = read_config_toml_optional_strict(secrets_path);
    match secrets {
        Ok(secrets) => {
            let cloud_token = Ok(secrets.cloud_token.clone().or(public_cloud_token));
            merge_config(&mut config, secrets);
            Ok((config, cloud_token))
        }
        Err(error) => Ok((config, Err(error))),
    }
}

#[cfg(test)]
fn read_sync_configuration_pair_paths_with<AfterStateRead>(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
    after_state_read: AfterStateRead,
) -> Result<
    (
        (
            AppConfigToml,
            Result<Option<String>, String>,
        ),
        SyncBackendStateFile,
    ),
    String,
>
where
    AfterStateRead: FnOnce(),
{
    let _credential_guard = lock_sync_backend_state()?;
    let (_, state) = read_sync_backend_publication_state_paths_unlocked_with(
        config_path,
        secrets_path,
        state_path,
        after_state_read,
    )?;
    let (mut config, cloud_fallback) =
        read_snapshot_config_paths(config_path, secrets_path)?;

    config.sync_backend = Some(
        normalize_backend(state.sync_backend_marker.trim())
            .expect("validated sync backend marker")
            .to_string(),
    );
    let configs = (config, cloud_fallback);
    Ok((configs, state))
}

fn read_sync_configuration_pair(
    app: &tauri::AppHandle,
    require_cloud_token: bool,
) -> Result<
    (
        AppConfigToml,
        SyncSnapshotSecret,
    ),
    String,
> {
    let config_path = get_config_path(app);
    let secrets_path = get_secrets_path(app);
    let state_path = get_sync_backend_state_path(app);
    let _credential_guard = lock_sync_backend_state()?;
    let (_, backend_state) = read_sync_backend_publication_state_paths_unlocked_with(
        &config_path,
        &secrets_path,
        &state_path,
        || {},
    )?;
    let mut config = read_config_files_verified_unlocked(&config_path, &secrets_path)?;
    config.sync_backend = Some(
        normalize_backend(backend_state.sync_backend_marker.trim())
            .expect("validated sync backend marker")
            .to_string(),
    );
    let cloud_token = resolve_sync_snapshot_secret_unlocked(
        &config_path,
        &secrets_path,
        &config,
        CredentialService::Cloud,
        get_keyring_secret(app, KEYRING_CLOUD_TOKEN),
        sync_snapshot_credential_required(
            &config,
            CredentialService::Cloud,
            require_cloud_token,
        ),
    )?;
    Ok((config, cloud_token))
}

fn read_raw_sync_backend_path_unlocked(config_path: &Path) -> Result<String, String> {
    Ok(read_config_toml_optional_strict(config_path)?
        .sync_backend
        .unwrap_or_else(|| "off".to_string()))
}

fn read_sync_backend_publication_state_paths_unlocked_with<AfterRawRead>(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
    after_raw_read: AfterRawRead,
) -> Result<(String, SyncBackendStateFile), String>
where
    AfterRawRead: FnOnce(),
{
    let state = load_or_migrate_sync_backend_state_paths_unlocked(
        config_path,
        secrets_path,
        state_path,
    )?;
    let mut raw_backend = read_raw_sync_backend_path_unlocked(config_path)?;
    after_raw_read();
    let marker = normalize_backend(state.sync_backend_marker.trim())
        .expect("validated sync backend marker");
    if raw_backend.trim() != marker {
        let mut config = read_config_files_verified_unlocked(config_path, secrets_path)?;
        config.sync_backend = Some(marker.to_string());
        write_config_files_with_backend_authority_unlocked(
            config_path,
            secrets_path,
            &config,
            false,
        )?;
        raw_backend = read_raw_sync_backend_path_unlocked(config_path)?;
        if raw_backend.trim() != marker {
            return Err(
                "Sync backend failed torn-publication reconciliation read-back verification"
                    .to_string(),
            );
        }
    }
    Ok((raw_backend, state))
}

pub(crate) fn read_sync_backend_publication_state_paths_with<AfterRawRead>(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
    after_raw_read: AfterRawRead,
) -> Result<(String, SyncBackendStateFile), String>
where
    AfterRawRead: FnOnce(),
{
    let _credential_guard = lock_sync_backend_state()?;
    read_sync_backend_publication_state_paths_unlocked_with(
        config_path,
        secrets_path,
        state_path,
        after_raw_read,
    )
}

pub(crate) fn read_sync_backend_publication_state(
    app: &tauri::AppHandle,
) -> Result<(String, SyncBackendStateFile), String> {
    read_sync_backend_publication_state_paths_with(
        &get_config_path(app),
        &get_secrets_path(app),
        &get_sync_backend_state_path(app),
        || {},
    )
}

fn publish_sync_backend_paths_unlocked_with<AfterRawReadback>(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
    backend: &str,
    after_raw_readback: AfterRawReadback,
) -> Result<(), String>
where
    AfterRawReadback: FnOnce() -> Result<(), String>,
{
    let normalized =
        normalize_backend(backend.trim()).ok_or_else(|| "Invalid sync backend".to_string())?;

    load_or_migrate_sync_backend_state_paths_unlocked(config_path, secrets_path, state_path)?;
    let mut config = read_config_files_verified_unlocked(config_path, secrets_path)?;
    config.sync_backend = Some(normalized.to_string());
    write_config_files_with_backend_authority_unlocked(config_path, secrets_path, &config, false)?;
    if read_raw_sync_backend_path_unlocked(config_path)?.trim() != normalized {
        return Err("Sync backend failed durable config read-back verification".to_string());
    }
    after_raw_readback()?;

    update_sync_backend_state_paths_unlocked(
        config_path,
        secrets_path,
        state_path,
        |state| {
            state.sync_backend_marker = normalized.to_string();
            Ok(())
        },
    )?;
    let marker_readback = read_sync_backend_state_file(state_path)?
        .ok_or_else(|| "Sync backend marker disappeared after publication".to_string())?;
    if marker_readback.sync_backend_marker.trim() != normalized {
        return Err("Sync backend failed durable marker read-back verification".to_string());
    }

    let (final_raw, final_state) = read_sync_backend_publication_state_paths_unlocked_with(
        config_path,
        secrets_path,
        state_path,
        || {},
    )?;
    if final_raw.trim() != normalized || final_state.sync_backend_marker.trim() != normalized {
        return Err("Sync backend failed final durable pair verification".to_string());
    }
    Ok(())
}

fn publish_sync_backend_paths_with<AfterRawReadback>(
    config_path: &Path,
    secrets_path: &Path,
    state_path: &Path,
    backend: &str,
    after_raw_readback: AfterRawReadback,
) -> Result<(), String>
where
    AfterRawReadback: FnOnce() -> Result<(), String>,
{
    let _credential_guard = lock_sync_backend_state()?;
    publish_sync_backend_paths_unlocked_with(
        config_path,
        secrets_path,
        state_path,
        backend,
        after_raw_readback,
    )
}

#[tauri::command(async)]
pub(crate) fn get_sync_backend(app: tauri::AppHandle) -> Result<String, String> {
    let _config_guard = lock_config_read_modify_write()?;
    let (raw, state) = read_sync_backend_publication_state(&app)?;
    let marker = normalize_backend(state.sync_backend_marker.trim())
        .expect("validated sync backend marker");
    if raw.trim() != marker {
        return Err("Sync backend reconciliation returned an inconsistent pair".to_string());
    }
    Ok(marker.to_string())
}

#[tauri::command(async)]
pub(crate) fn get_sync_configuration_snapshot(
    app: tauri::AppHandle,
    require_cloud_token: Option<bool>,
) -> Result<Value, String> {
    let _config_guard = lock_config_read_modify_write()?;
    let (config, cloud_token) = read_sync_configuration_pair(
        &app,
        require_cloud_token.unwrap_or(false),
    )?;
    if require_cloud_token.unwrap_or(false) && matches!(cloud_token, SyncSnapshotSecret::Opaque) {
        return Err("Self-hosted cloud token authority is unavailable".to_string());
    }
    Ok(sync_configuration_snapshot_value(
        &config,
        cloud_token,
    ))
}

#[tauri::command(async)]
pub(crate) fn set_sync_backend(app: tauri::AppHandle, backend: String) -> Result<bool, String> {
    let _config_guard = lock_config_read_modify_write()?;
    let Some(normalized) = normalize_backend(backend.trim()) else {
        return Err("Invalid sync backend".to_string());
    };

    publish_sync_backend_paths_with(
        &get_config_path(&app),
        &get_secrets_path(&app),
        &get_sync_backend_state_path(&app),
        normalized,
        || Ok(()),
    )?;
    Ok(true)
}

#[tauri::command(async)]
pub(crate) fn get_cloud_config(app: tauri::AppHandle) -> Result<Value, String> {
    let (config, token) = read_bound_credential(&app, CredentialService::Cloud)?;
    Ok(serde_json::json!({
        "url": config.cloud_url.unwrap_or_default(),
        "token": token.unwrap_or_default(),
        "allowInsecureHttp": config.cloud_allow_insecure_http.as_deref() == Some("true")
    }))
}

#[tauri::command(async)]
pub(crate) fn set_cloud_config(
    app: tauri::AppHandle,
    url: String,
    token: String,
    allow_insecure_http: Option<bool>,
) -> Result<bool, String> {
    let _config_guard = lock_config_read_modify_write()?;
    let url = url.trim().to_string();
    let next_token = {
        let trimmed = token.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    };

    let allow_insecure_http = allow_insecure_http.unwrap_or(false);
    let persisted = update_bound_credential(
        &app,
        CredentialService::Cloud,
        CredentialSecretUpdate::Replace(if url.is_empty() {
            None
        } else {
            next_token.clone()
        }),
        |config| {
            if url.is_empty() {
                config.cloud_url = None;
                config.cloud_allow_insecure_http = None;
            } else {
                config.cloud_url = Some(url);
                config.cloud_allow_insecure_http = Some(if allow_insecure_http {
                    "true".to_string()
                } else {
                    "false".to_string()
                });
            }
        },
    )?;
    if persisted.cloud_token.is_some() && next_token.is_some() {
        emit_keyring_fallback_warning(&app, "Cloud token");
    }
    Ok(true)
}

#[tauri::command(async)]
pub(crate) fn set_network_proxy(app: tauri::AppHandle, proxy_url: String) -> Result<bool, String> {
    let _config_guard = lock_config_read_modify_write()?;
    let trimmed = proxy_url.trim().to_string();
    if !trimmed.is_empty() {
        let parsed =
            reqwest::Url::parse(&trimmed).map_err(|error| format!("Invalid proxy URL: {error}"))?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err("Proxy URL must use http:// or https://".to_string());
        }
    }
    let next = if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    };
    let config_path = get_config_path(&app);
    let mut config = read_config(&app);
    if config.proxy_url == next {
        return Ok(true);
    }
    config.proxy_url = next;
    write_config_files(&config_path, &get_secrets_path(&app), &config)?;
    Ok(true)
}

#[tauri::command(async)]
pub(crate) fn get_external_calendars(
    app: tauri::AppHandle,
) -> Result<Vec<ExternalCalendarSubscription>, String> {
    let config = read_config(&app);
    let raw = config
        .external_calendars
        .unwrap_or_else(|| "[]".to_string());
    let parsed: Vec<ExternalCalendarSubscription> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(parsed
        .into_iter()
        .filter(|c| !c.url.trim().is_empty())
        .map(|mut c| {
            c.url = c.url.trim().to_string();
            c.name = c.name.trim().to_string();
            if c.name.is_empty() {
                c.name = "Calendar".to_string();
            }
            c
        })
        .collect())
}

#[tauri::command(async)]
pub(crate) fn set_external_calendars(
    app: tauri::AppHandle,
    calendars: Vec<ExternalCalendarSubscription>,
) -> Result<bool, String> {
    let _config_guard = lock_config_read_modify_write()?;
    let config_path = get_config_path(&app);
    let mut config = read_config(&app);
    let sanitized: Vec<ExternalCalendarSubscription> = calendars
        .into_iter()
        .filter(|c| is_valid_calendar_url(&c.url))
        .map(|mut c| {
            c.url = c.url.trim().to_string();
            c.name = c.name.trim().to_string();
            if c.name.is_empty() {
                c.name = "Calendar".to_string();
            }
            c
        })
        .collect();

    config.external_calendars = Some(serde_json::to_string(&sanitized).map_err(|e| e.to_string())?);
    write_config_files(&config_path, &get_secrets_path(&app), &config)?;
    Ok(true)
}

#[tauri::command(async)]
pub(crate) fn read_external_calendar_file(
    app: tauri::AppHandle,
    url: String,
) -> Result<String, String> {
    let config = read_config(&app);
    let path = configured_calendar_file_path(config.external_calendars.as_deref(), &url)
        .ok_or_else(|| format!("Not a subscribed calendar file: {}", url.trim()))?;
    fs::read_to_string(&path).map_err(|error| format!("Failed to read {}: {error}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_network_calendar_urls() {
        assert!(is_valid_calendar_url("https://calendar.example/work.ics"));
        assert!(is_valid_calendar_url("http://calendar.example/work.ics"));
        assert!(is_valid_calendar_url("webcal://calendar.example/work.ics"));
    }

    #[test]
    fn accepts_absolute_file_calendar_urls() {
        let path = calendar_file_url_to_path("file:///tmp/My%20Calendar.ICS").unwrap();
        assert!(path.is_absolute());
        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some("My Calendar.ICS")
        );
        assert!(is_valid_calendar_url("file:///tmp/My%20Calendar.ICS"));
    }

    #[test]
    fn reads_only_subscribed_calendar_files() {
        let raw = r#"[{"id":"a","name":"Work","url":"file:///tmp/agenda.ics","enabled":true,"color":null}]"#;
        assert_eq!(
            configured_calendar_file_path(Some(raw), " file:///tmp/agenda.ics "),
            Some(PathBuf::from("/tmp/agenda.ics"))
        );
        assert_eq!(
            configured_calendar_file_path(Some(raw), "file:///etc/shadow.ics"),
            None
        );
        assert_eq!(
            configured_calendar_file_path(None, "file:///tmp/agenda.ics"),
            None
        );
    }

    #[test]
    fn rejects_invalid_file_calendar_urls() {
        assert!(!is_valid_calendar_url("file://agenda.ics"));
        assert!(!is_valid_calendar_url("file:///tmp/agenda.txt"));
        assert!(!is_valid_calendar_url("file:///tmp/bad%ZZ.ics"));
    }

    fn fully_populated_config() -> AppConfigToml {
        AppConfigToml {
            sync_path: Some("/home/user/Sync".to_string()),
            sync_path_bookmark: Some("bookmark-data".to_string()),
            sync_backend: Some("cloud".to_string()),
            cloud_url: Some("https://cloud.example.com".to_string()),
            cloud_token: Some("cloud-token-value".to_string()),
            cloud_allow_insecure_http: Some("false".to_string()),
            proxy_url: Some("http://proxy.example.com:8080".to_string()),
            external_calendars: Some("[{\"url\":\"https://cal.example.com/a.ics\"}]".to_string()),
            local_api_enabled: Some("true".to_string()),
            local_api_port: Some("3456".to_string()),
            local_api_token: Some("local-api-token-value".to_string()),
            autostart_startup_flag_migrated: Some("true".to_string()),
            mcp_enabled: Some("true".to_string()),
            mcp_allow_write: Some("false".to_string()),
            mcp_allow_archive: Some("true".to_string()),
            mcp_allow_delete: Some("false".to_string()),
            mcp_port: Some("9123".to_string()),
            mcp_token: Some("managed-mcp-token-value".to_string()),
        }
    }

    #[test]
    fn config_toml_write_then_read_is_identity_for_every_field() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let path = dir.path().join("config.toml");
        let original = fully_populated_config();

        write_config_toml(&path, &original).expect("should write config.toml");
        let read_back = read_config_toml(&path);

        assert_eq!(read_back, original);
    }

    #[test]
    fn config_toml_written_by_a_shipped_version_still_parses() {
        let legacy_config = concat!(
            "# Mindwtr desktop config\n",
            "sync_path = \"/home/user/Sync\"\n",
            "sync_backend = \"cloud\"\n",
            "cloud_url = \"https://cloud.example.com/mindwtr\"\n",
            "cloud_allow_insecure_http = \"false\"\n",
            "local_api_port = \"3456\"\n",
            "webdav_url = \"https://dav.example.com\"\n",
            "disable_hardware_acceleration = \"true\"\n",
        );
        let dir = tempfile::tempdir().expect("should create temp dir");
        let path = dir.path().join("config.toml");
        fs::write(&path, legacy_config).expect("should write legacy config.toml");

        let config = read_config_toml(&path);

        assert_eq!(config.sync_path.as_deref(), Some("/home/user/Sync"));
        assert_eq!(config.sync_backend.as_deref(), Some("cloud"));
        assert_eq!(config.local_api_port.as_deref(), Some("3456"));

        assert_eq!(
            config.cloud_url.as_deref(),
            Some("https://cloud.example.com/mindwtr")
        );
        assert_eq!(config.local_api_token, None);
    }

    #[test]
    fn write_config_files_never_leaks_a_secret_field_into_the_public_config() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let original = fully_populated_config();

        write_config_files(&config_path, &secrets_path, &original)
            .expect("should write config and secrets files");

        let public_config = read_config_toml(&config_path);
        let secrets_config = read_config_toml(&secrets_path);
        let public_raw = fs::read_to_string(&config_path).expect("should read public config");

        for &field in SECRET_FIELDS {
            let secret_value = config_as_object(&original)
                .remove(field)
                .and_then(|value| value.as_str().map(str::to_string))
                .expect("fully populated config sets every secret field");

            assert!(
                config_as_object(&public_config).get(field).is_none(),
                "{field} must not be present in the public config"
            );

            assert!(
                !public_raw.contains(&secret_value),
                "{field}'s value leaked into the public config.toml text"
            );

            assert_eq!(
                config_as_object(&secrets_config)
                    .get(field)
                    .and_then(Value::as_str),
                Some(secret_value.as_str()),
                "{field} should have moved to secrets.toml"
            );
        }

        assert_eq!(public_config.sync_backend, original.sync_backend);
        assert_eq!(public_config.local_api_port, original.local_api_port);
    }

    #[test]
    fn sync_configuration_snapshot_keeps_empty_and_dormant_transport_values() {
        let mut config = AppConfigToml::default();
        config.sync_backend = Some("cloud".to_string());
        config.sync_path = None;
        config.cloud_url = Some("https://active-cloud.example.com".to_string());
        config.cloud_allow_insecure_http = Some("true".to_string());

        let snapshot = sync_configuration_snapshot_value(
            &config,
            SyncSnapshotSecret::Known("cloud-secret".to_string()),
        );

        assert_eq!(snapshot["backend"], "cloud");
        assert_eq!(snapshot["syncPath"], "");
        assert_eq!(snapshot["cloud"]["url"], "https://active-cloud.example.com");
        assert_eq!(snapshot["cloud"]["token"], "cloud-secret");
        assert_eq!(snapshot["cloud"]["tokenAuthority"], "known");
        assert_eq!(snapshot["cloud"]["allowInsecureHttp"], true);
    }

    #[test]
    fn sync_snapshot_distinguishes_known_empty_from_opaque_secrets() {
        assert_eq!(
            sync_snapshot_secret_with(Ok(None), Ok(None)),
            SyncSnapshotSecret::Known(String::new())
        );
        assert_eq!(
            sync_snapshot_secret_with(
                Err("keyring unavailable".to_string()),
                Ok(Some("fallback-secret".to_string())),
            ),
            SyncSnapshotSecret::Known("fallback-secret".to_string())
        );
        assert_eq!(
            sync_snapshot_secret_with(Err("keyring unavailable".to_string()), Ok(None)),
            SyncSnapshotSecret::Opaque
        );
        assert_eq!(
            sync_snapshot_secret_with(Ok(None), Err("corrupt fallback".to_string())),
            SyncSnapshotSecret::Opaque
        );

        let snapshot = sync_configuration_snapshot_value(
            &AppConfigToml::default(),
            SyncSnapshotSecret::Opaque,
        );
        assert!(snapshot["cloud"]["token"].is_null());
        assert_eq!(snapshot["cloud"]["tokenAuthority"], "opaque");
    }

    #[test]
    fn out_of_band_config_edit_is_adopted_instead_of_bricking_startup() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        read_config_files_verified(&config_path, &secrets_path).expect("read committed config");

        let mut secrets = fs::read_to_string(&secrets_path).unwrap_or_default();
        secrets.push_str("\n# hand-edited outside the app\n");
        fs::write(&secrets_path, secrets).expect("hand-edit secrets");

        read_config_files_verified(&config_path, &secrets_path)
            .expect("adopt the out-of-band edit");

        read_config_files_verified(&config_path, &secrets_path)
            .expect("second read after adoption");

        fs::write(&secrets_path, "not = [valid").expect("corrupt secrets");
        let error = read_config_files_verified(&config_path, &secrets_path)
            .expect_err("unparseable secrets must fail");
        assert!(error.contains("secrets.toml"), "error should name the file: {error}");
    }

    #[test]
    fn sync_snapshot_tolerates_unavailable_authorities_but_not_endpoint_mismatches() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        let initial =
            read_config_files_verified(&config_path, &secrets_path).expect("read initial config");

        assert_eq!(
            resolve_sync_snapshot_secret_unlocked(
                &config_path,
                &secrets_path,
                &initial,
                CredentialService::Cloud,
                Err("keyring unavailable".to_string()),
                true,
            )
            .expect("an unrelated unavailable authority stays opaque"),
            SyncSnapshotSecret::Opaque,
        );

        let keyring = std::cell::RefCell::new(None::<String>);
        let committed = update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("cloud-token".to_string())),
            |config| config.cloud_url = Some("https://trusted.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("commit bound cloud credential");
        assert_eq!(
            resolve_sync_snapshot_secret_unlocked(
                &config_path,
                &secrets_path,
                &committed,
                CredentialService::Cloud,
                Err("keyring unavailable".to_string()),
                true,
            )
            .expect("a matching but unavailable bound authority stays opaque"),
            SyncSnapshotSecret::Opaque,
        );

        let mut changed_endpoint = committed;
        changed_endpoint.cloud_url = Some("https://wrong.example".to_string());
        write_config_files(&config_path, &secrets_path, &changed_endpoint)
            .expect("publish changed endpoint");
        let error = resolve_sync_snapshot_secret_unlocked(
            &config_path,
            &secrets_path,
            &changed_endpoint,
            CredentialService::Cloud,
            Err("keyring unavailable".to_string()),
            true,
        )
        .expect_err("an endpoint mismatch must remain fail-closed");
        assert!(error.contains("endpoint does not match"));
    }

    #[test]
    fn secrets_publication_failure_preserves_the_existing_file() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let secrets_path = dir.path().join("secrets.toml");
        let original = b"# Mindwtr desktop secrets\nlocal_api_token = \"old-token\"\n";
        fs::write(&secrets_path, original).expect("write existing secrets");
        let mut replacement = AppConfigToml::default();
        replacement.local_api_token = Some("new-token".to_string());

        let result = write_secrets_toml_with_hooks(
            &secrets_path,
            &replacement,
            restrict_to_owner,
            |temp_file, _destination| {
                drop(temp_file);
                Err("injected secrets publication failure".to_string())
            },
        );

        assert_eq!(
            result.expect_err("publication must fail"),
            "injected secrets publication failure"
        );
        assert_eq!(
            fs::read(&secrets_path).expect("existing secrets remain"),
            original,
            "atomic publication failure must not truncate credentials"
        );
        assert_eq!(
            fs::read_dir(dir.path())
                .expect("read secrets directory")
                .count(),
            1,
            "the failed temporary file is cleaned up"
        );
    }

    #[test]
    fn secrets_toml_is_owner_only() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let secrets_path = dir.path().join("secrets.toml");

        write_config_files(
            &dir.path().join("config.toml"),
            &secrets_path,
            &fully_populated_config(),
        )
        .expect("should write config and secrets files");

        let mode = fs::metadata(&secrets_path)
            .expect("secrets.toml should exist")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(
            mode, 0o600,
            "secrets.toml must not be readable by other users"
        );
    }

    #[test]
    fn secrets_toml_stays_owner_only_on_overwrite() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let config = fully_populated_config();

        write_config_files(&config_path, &secrets_path, &config).expect("should write first time");

        fs::set_permissions(&secrets_path, fs::Permissions::from_mode(0o644))
            .expect("should loosen secrets.toml");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755))
            .expect("should loosen the containing dir");

        write_config_files(&config_path, &secrets_path, &config).expect("should write second time");

        let file_mode = fs::metadata(&secrets_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            file_mode, 0o600,
            "an overwrite must restore owner-only access on secrets.toml"
        );
        let dir_mode = fs::metadata(dir.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            dir_mode, 0o700,
            "the directory holding secrets.toml must not be traversable by other users"
        );
    }

    #[test]
    fn secrets_toml_is_restricted_before_plaintext_is_written() {
        let dir = tempfile::tempdir().expect("tempdir");
        let secrets_path = dir.path().join("secrets.toml");
        let mut saw_empty_secret_file = false;

        write_secrets_toml_with_restrict(&secrets_path, &fully_populated_config(), |path, mode| {
            if path.is_file() && path != secrets_path {
                assert_eq!(mode, 0o600);
                assert_eq!(fs::metadata(path).expect("temp metadata").len(), 0);
                saw_empty_secret_file = true;
            }
            restrict_to_owner(path, mode)
        })
        .expect("secure write");

        assert!(
            saw_empty_secret_file,
            "the empty file is protected before content is written"
        );
        assert!(
            fs::read_to_string(&secrets_path)
                .expect("secrets content")
                .contains("local-api-token-value"),
            "the protected file receives the serialized secrets"
        );
    }

    #[test]
    fn secrets_toml_prewrite_permission_failure_leaves_no_plaintext_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let secrets_path = dir.path().join("secrets.toml");

        let result = write_secrets_toml_with_restrict(
            &secrets_path,
            &fully_populated_config(),
            |path, mode| {
                if path.is_file() {
                    assert_eq!(mode, 0o600);
                    assert_eq!(fs::metadata(path).expect("temp metadata").len(), 0);
                    return Err("injected chmod failure".to_string());
                }
                restrict_to_owner(path, mode)
            },
        );

        assert_eq!(
            result.expect_err("write must fail"),
            "injected chmod failure"
        );
        assert!(!secrets_path.exists(), "no destination file is published");
        assert_eq!(
            fs::read_dir(dir.path())
                .expect("read secrets directory")
                .count(),
            0,
            "the empty temporary file is cleaned up"
        );
    }

    #[test]
    fn write_config_files_refuses_to_overwrite_an_unparseable_config_toml() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");

        let corrupt = "# Mindwtr desktop config\nsync_backend = webdav\n";
        fs::write(&config_path, corrupt).expect("should write corrupt config.toml");

        let mut config = read_config_toml(&config_path);
        assert_eq!(config.sync_backend, None, "corrupt file reads as empty");
        config.local_api_port = Some("3456".to_string());

        let result = write_config_files(&config_path, &secrets_path, &config);

        assert!(result.is_err(), "write must refuse, not silently succeed");
        let on_disk = fs::read_to_string(&config_path).expect("config.toml should still exist");
        assert_eq!(
            on_disk, corrupt,
            "the original corrupt file must survive completely untouched"
        );
    }

    #[test]
    fn public_setting_write_preserves_both_files_when_secrets_are_unparseable() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let public = b"# Mindwtr desktop config\nsync_backend = \"off\"\n";
        let corrupt_secrets = b"# Mindwtr desktop secrets\nlocal_api_token = truncated-token\n";
        fs::write(&config_path, public).expect("write public config");
        fs::write(&secrets_path, corrupt_secrets).expect("write corrupt secrets");

        let mut config = read_config_toml(&config_path);
        merge_config(&mut config, read_config_toml(&secrets_path));
        config.local_api_port = Some("3456".to_string());

        let result = write_config_files(&config_path, &secrets_path, &config);

        assert!(
            result.is_err(),
            "the two-file write must fail before mutation"
        );
        assert_eq!(
            fs::read(&config_path).expect("public config remains"),
            public,
            "config.toml must remain byte-identical"
        );
        assert_eq!(
            fs::read(&secrets_path).expect("secrets remain"),
            corrupt_secrets,
            "recoverable secret bytes must never be removed"
        );
    }

    #[test]
    fn atomic_config_publication_does_not_acknowledge_a_namespace_barrier_failure() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");

        let error = write_atomic_text_with_hooks(
            &config_path,
            "sync_backend = \"off\"\n",
            false,
            |temp_file, destination| {
                temp_file
                    .persist(destination)
                    .map(|_| ())
                    .map_err(|error| error.error.to_string())
            },
            |parent| {
                assert_eq!(parent, dir.path());
                Err("injected namespace durability failure".to_string())
            },
        )
        .expect_err("a failed namespace barrier must not acknowledge publication");

        assert_eq!(error, "injected namespace durability failure");
        assert_eq!(
            fs::read_to_string(&config_path).expect("rename completed before the barrier"),
            "sync_backend = \"off\"\n"
        );
    }

    #[test]
    fn config_deletion_does_not_acknowledge_a_namespace_barrier_failure() {
        let dir = tempfile::tempdir().expect("tempdir");
        let secrets_path = dir.path().join("secrets.toml");
        fs::write(&secrets_path, "local_api_token = \"secret\"\n").expect("seed secret");

        let error = remove_file_durably_with_hooks(
            &secrets_path,
            |path| match fs::remove_file(path) {
                Ok(()) => Ok(true),
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
                Err(error) => Err(error.to_string()),
            },
            |parent| {
                assert_eq!(parent, dir.path());
                Err("injected deletion durability failure".to_string())
            },
        )
        .expect_err("a failed namespace barrier must not acknowledge deletion");

        assert_eq!(error, "injected deletion durability failure");
        assert!(
            !secrets_path.exists(),
            "delete completed before the barrier"
        );
    }

    #[test]
    fn config_pair_publication_rolls_back_every_failed_stage() {
        for failed_stage in ConfigPublicationStage::ALL {
            let dir = tempfile::tempdir().expect("tempdir");
            let config_path = dir.path().join("config.toml");
            let secrets_path = dir.path().join("secrets.toml");
            let previous = AppConfigToml {
                local_api_port: Some("1111".to_string()),
                local_api_token: Some("old-secret".to_string()),
                ..AppConfigToml::default()
            };
            write_config_files(&config_path, &secrets_path, &previous).expect("seed config");
            let replacement = AppConfigToml {
                local_api_port: Some("2222".to_string()),
                local_api_token: Some("new-secret".to_string()),
                ..AppConfigToml::default()
            };

            let result = write_config_files_with_stage_hook(
                &config_path,
                &secrets_path,
                &replacement,
                |stage| {
                    if stage == failed_stage {
                        Err(format!("injected {stage:?} failure"))
                    } else {
                        Ok(())
                    }
                },
            );

            assert!(
                result.is_err(),
                "{failed_stage:?} must not acknowledge success"
            );
            let recovered = read_config_files_verified(&config_path, &secrets_path)
                .expect("ordinary publication failure rolls back or recovers");
            assert_eq!(recovered, previous, "{failed_stage:?} exposed a torn pair");
        }
    }

    #[test]
    fn config_pair_reader_recovers_a_crash_between_file_publications() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let previous = AppConfigToml {
            local_api_port: Some("1111".to_string()),
            local_api_token: Some("old-secret".to_string()),
            ..AppConfigToml::default()
        };
        write_config_files(&config_path, &secrets_path, &previous).expect("seed config");
        let replacement = AppConfigToml {
            local_api_port: Some("2222".to_string()),
            local_api_token: Some("new-secret".to_string()),
            ..AppConfigToml::default()
        };
        let (public, private) = split_config_for_secrets(&replacement);
        let public_content =
            serialize_config_toml_with_header(&config_path, &public, "# Mindwtr desktop config")
                .expect("serialize public");
        let private_content =
            serialize_config_toml_with_header(&secrets_path, &private, "# Mindwtr desktop secrets")
                .expect("serialize private");
        restore_optional_file(
            &config_rollback_path(&config_path),
            read_optional_bytes(&config_path).unwrap().as_deref(),
            true,
        )
        .unwrap();
        restore_optional_file(
            &config_rollback_path(&secrets_path),
            read_optional_bytes(&secrets_path).unwrap().as_deref(),
            true,
        )
        .unwrap();
        let state_path = config_credential_state_path_from_secrets_path(&secrets_path);
        let mut state = read_config_credential_state_file(&state_path)
            .unwrap()
            .expect("state exists");
        state.pending_config = Some(ConfigPublicationPending {
            generation: state.config_generation + 1,
            config_fingerprint: Some(fingerprint_bytes(public_content.as_bytes())),
            secrets_fingerprint: Some(fingerprint_bytes(private_content.as_bytes())),
        });
        write_config_credential_state_file(&state_path, &state).unwrap();
        write_atomic_text(&config_path, &public_content, false).unwrap();

        let recovered = read_config_files_verified(&config_path, &secrets_path)
            .expect("partial generation recovers from durable backups");
        assert_eq!(recovered, previous);
    }

    #[test]
    fn sync_backend_reader_recovers_config_pair_before_reconciling_marker() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let dropbox_state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        let previous = AppConfigToml {
            sync_backend: Some("off".to_string()),
            local_api_port: Some("1111".to_string()),
            local_api_token: Some("old-secret".to_string()),
            ..AppConfigToml::default()
        };
        write_config_files(&config_path, &secrets_path, &previous).expect("seed config");
        write_sync_backend_state_file(
            &dropbox_state_path,
            &SyncBackendStateFile::default(),
        )
        .expect("seed backend marker");

        let replacement = AppConfigToml {
            sync_backend: Some("cloud".to_string()),
            local_api_port: Some("2222".to_string()),
            local_api_token: Some("new-secret".to_string()),
            ..AppConfigToml::default()
        };
        let (public, private) = split_config_for_secrets(&replacement);
        let public_content =
            serialize_config_toml_with_header(&config_path, &public, "# Mindwtr desktop config")
                .expect("serialize public");
        let private_content =
            serialize_config_toml_with_header(&secrets_path, &private, "# Mindwtr desktop secrets")
                .expect("serialize private");
        restore_optional_file(
            &config_rollback_path(&config_path),
            read_optional_bytes(&config_path).unwrap().as_deref(),
            true,
        )
        .unwrap();
        restore_optional_file(
            &config_rollback_path(&secrets_path),
            read_optional_bytes(&secrets_path).unwrap().as_deref(),
            true,
        )
        .unwrap();
        let config_state_path = config_credential_state_path_from_secrets_path(&secrets_path);
        let mut config_state = read_config_credential_state_file(&config_state_path)
            .unwrap()
            .expect("state exists");
        config_state.pending_config = Some(ConfigPublicationPending {
            generation: config_state.config_generation + 1,
            config_fingerprint: Some(fingerprint_bytes(public_content.as_bytes())),
            secrets_fingerprint: Some(fingerprint_bytes(private_content.as_bytes())),
        });
        write_config_credential_state_file(&config_state_path, &config_state).unwrap();
        write_atomic_text(&config_path, &public_content, false).unwrap();

        let (raw_backend, _) = read_sync_backend_publication_state_paths_with(
            &config_path,
            &secrets_path,
            &dropbox_state_path,
            || {},
        )
        .expect("backend reader recovers config transaction first");
        let recovered = read_config_files_verified(&config_path, &secrets_path)
            .expect("recovered config remains readable");

        assert_eq!(raw_backend, "off");
        assert_eq!(recovered, previous);
    }

    #[test]
    fn bound_credential_update_never_exposes_a_mixed_endpoint_and_secret() {
        for failed_stage in CredentialPublicationStage::ALL {
            let dir = tempfile::tempdir().expect("tempdir");
            let config_path = dir.path().join("config.toml");
            let secrets_path = dir.path().join("secrets.toml");
            let keyring = std::cell::RefCell::new(None::<String>);
            write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
                .expect("seed config");
            update_bound_credential_paths_with(
                &config_path,
                &secrets_path,
                CredentialService::Cloud,
                CredentialSecretUpdate::Replace(Some("old-password".to_string())),
                |config| {
                    config.cloud_url = Some("https://old.example/dav".to_string());
                },
                || Ok(keyring.borrow().clone()),
                |secret| {
                    *keyring.borrow_mut() = secret;
                    Ok(())
                },
                |_| Ok(()),
            )
            .expect("seed bound credential");

            let result = update_bound_credential_paths_with(
                &config_path,
                &secrets_path,
                CredentialService::Cloud,
                CredentialSecretUpdate::Replace(Some("new-password".to_string())),
                |config| {
                    config.cloud_url = Some("https://new.example/dav".to_string());
                },
                || Ok(keyring.borrow().clone()),
                |secret| {
                    *keyring.borrow_mut() = secret;
                    Ok(())
                },
                |stage| {
                    if stage == failed_stage {
                        Err(format!("injected {stage:?} failure"))
                    } else {
                        Ok(())
                    }
                },
            );
            assert!(
                result.is_err(),
                "{failed_stage:?} must not acknowledge success"
            );

            if let Ok((config, password)) = read_bound_credential_paths_with(
                &config_path,
                &secrets_path,
                CredentialService::Cloud,
                || Ok(keyring.borrow().clone()),
            ) {
                assert_eq!(
                    config.cloud_url.as_deref(),
                    Some("https://old.example/dav")
                );
                assert_eq!(password.as_deref(), Some("old-password"));
            }
        }
    }

    #[test]
    fn bound_credential_uses_private_fallback_when_keyring_is_unavailable() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");

        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("fallback-token".to_string())),
            |config| config.cloud_url = Some("https://cloud.example".to_string()),
            || Err("keyring unavailable".to_string()),
            |_| Err("keyring unavailable".to_string()),
            |_| Ok(()),
        )
        .expect("plaintext fallback remains a supported transaction");

        let (config, token) = read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            || Err("keyring unavailable".to_string()),
        )
        .expect("committed fallback binding is readable");
        assert_eq!(config.cloud_url.as_deref(), Some("https://cloud.example"));
        assert_eq!(token.as_deref(), Some("fallback-token"));
        assert!(read_config_toml(&config_path).cloud_token.is_none());
        assert_eq!(
            read_config_toml(&secrets_path).cloud_token.as_deref(),
            Some("fallback-token")
        );
    }

    #[test]
    fn bound_credential_keeps_then_clears_without_trusting_a_stale_keyring_value() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let keyring = std::cell::RefCell::new(None::<String>);
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("kept-password".to_string())),
            |config| config.cloud_url = Some("https://old.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("seed binding");
        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Keep,
            |config| config.cloud_url = Some("https://new.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("rebind kept password to new endpoint");
        let (kept_config, kept_password) = read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            || Ok(keyring.borrow().clone()),
        )
        .expect("kept binding reads");
        assert_eq!(
            kept_config.cloud_url.as_deref(),
            Some("https://new.example")
        );
        assert_eq!(kept_password.as_deref(), Some("kept-password"));

        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(None),
            |config| config.cloud_url = None,
            || Ok(keyring.borrow().clone()),
            |secret| {
                if secret.is_none() {
                    return Err("injected keyring delete failure".to_string());
                }
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("clear commits an absent credential binding");
        assert_eq!(
            keyring.borrow().as_deref(),
            Some("kept-password"),
            "the test keeps a stale keyring value to prove it is non-authoritative"
        );
        let (cleared_config, cleared_password) = read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            || Ok(keyring.borrow().clone()),
        )
        .expect("cleared binding reads");
        assert!(cleared_config.cloud_url.is_none());
        assert!(cleared_password.is_none());
    }

    #[test]
    fn rmw_holder_gap_loses_a_cred_only_writers_update_without_the_outer_rmw_lock() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");

        let (read_done_tx, read_done_rx) = std::sync::mpsc::channel::<()>();
        let (proceed_tx, proceed_rx) = std::sync::mpsc::channel::<()>();
        let (rmw_config_path, rmw_secrets_path) = (config_path.clone(), secrets_path.clone());
        let rmw_writer = std::thread::spawn(move || {
            let _guard = lock_config_read_modify_write().expect("rmw lock");
            let mut config =
                read_config_files_verified(&rmw_config_path, &rmw_secrets_path).expect("read");
            read_done_tx.send(()).expect("signal read done");
            proceed_rx
                .recv()
                .expect("wait for the cred-only writer to finish");
            config.proxy_url = Some("https://rmw-writer.example".to_string());
            write_config_files(&rmw_config_path, &rmw_secrets_path, &config).expect("write");
        });

        read_done_rx.recv().expect("wait for the rmw writer's read");
        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(None),
            |config| config.cloud_url = Some("https://cred-writer.example".to_string()),
            || Ok(None),
            |_| Ok(()),
            |_| Ok(()),
        )
        .expect("cred-only writer completes");
        proceed_tx.send(()).expect("let the rmw writer proceed");

        rmw_writer.join().expect("rmw writer thread");

        let final_config = read_config_toml(&config_path);
        assert_eq!(
            final_config.proxy_url.as_deref(),
            Some("https://rmw-writer.example")
        );
        assert_eq!(
            final_config.cloud_url, None,
            "demonstrates the bug: the CRED-only writer's change is gone, \
             reverted by the RMW holder's stale-snapshot write"
        );
    }

    #[test]
    fn outer_rmw_lock_on_both_sides_prevents_the_lost_update() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");

        let (rmw_config_path, rmw_secrets_path) = (config_path.clone(), secrets_path.clone());
        let rmw_writer = std::thread::spawn(move || {
            let _guard = lock_config_read_modify_write().expect("rmw lock");
            let mut config =
                read_config_files_verified(&rmw_config_path, &rmw_secrets_path).expect("read");
            config.proxy_url = Some("https://rmw-writer.example".to_string());
            write_config_files(&rmw_config_path, &rmw_secrets_path, &config).expect("write");
        });

        let (cred_config_path, cred_secrets_path) = (config_path.clone(), secrets_path.clone());
        let cred_writer = std::thread::spawn(move || {
            let _guard = lock_config_read_modify_write().expect("rmw lock");
            update_bound_credential_paths_with(
                &cred_config_path,
                &cred_secrets_path,
                CredentialService::Cloud,
                CredentialSecretUpdate::Replace(None),
                |config| config.cloud_url = Some("https://cred-writer.example".to_string()),
                || Ok(None),
                |_| Ok(()),
                |_| Ok(()),
            )
        });

        rmw_writer.join().expect("rmw writer thread");
        cred_writer
            .join()
            .expect("cred writer thread")
            .expect("cred-only writer completes");

        let final_config = read_config_toml(&config_path);
        assert_eq!(
            final_config.proxy_url.as_deref(),
            Some("https://rmw-writer.example")
        );
        assert_eq!(
            final_config.cloud_url.as_deref(),
            Some("https://cred-writer.example"),
            "both writers' changes must survive once both take the outer RMW lock"
        );
    }

    #[test]
    fn credential_binding_state_is_owner_only_and_contains_no_endpoint_or_secret_bytes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let keyring = std::cell::RefCell::new(None::<String>);
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("never-persist-this-token".to_string())),
            |config| config.cloud_url = Some("https://private-endpoint.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("commit binding");

        let state_path = config_credential_state_path_from_secrets_path(&secrets_path);
        let raw = fs::read_to_string(&state_path).expect("read state");
        assert!(!raw.contains("never-persist-this-token"));
        assert!(!raw.contains("private-endpoint.example"));
        assert_eq!(
            fs::metadata(&state_path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(dir.path()).unwrap().permissions().mode() & 0o777,
            0o700
        );
    }

    #[test]
    fn bound_credential_reader_fails_closed_after_endpoint_only_change() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let keyring = std::cell::RefCell::new(None::<String>);
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        let mut committed = update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("cloud-token".to_string())),
            |config| config.cloud_url = Some("https://trusted.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("commit binding");
        committed.cloud_url = Some("https://wrong.example".to_string());
        write_config_files(&config_path, &secrets_path, &committed)
            .expect("publish unrelated whole-config snapshot");

        let result = read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            || Ok(keyring.borrow().clone()),
        );
        assert!(
            result.is_err(),
            "a stale token must never reach the changed endpoint"
        );
    }

    #[test]
    fn bound_credential_reader_rejects_an_interrupted_pending_generation() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let keyring = std::cell::RefCell::new(None::<String>);
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        let committed = update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("old-token".to_string())),
            |config| config.cloud_url = Some("https://old.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("commit binding");
        let mut interrupted = committed;
        interrupted.cloud_url = Some("https://new.example".to_string());
        let state_path = config_credential_state_path_from_secrets_path(&secrets_path);
        let mut state = read_config_credential_state_file(&state_path)
            .unwrap()
            .expect("state exists");
        state.pending_credential = Some(CredentialBindingPending {
            service: CredentialService::Cloud.state_key().to_string(),
            generation: state.credential_generation + 1,
            endpoint_fingerprint: endpoint_fingerprint(CredentialService::Cloud, &interrupted),
            credential_fingerprint: credential_fingerprint(Some("new-token")),
        });
        write_config_credential_state_file(&state_path, &state).unwrap();
        *keyring.borrow_mut() = Some("new-token".to_string());

        assert!(read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            || Ok(keyring.borrow().clone()),
        )
        .is_err());
    }

    #[test]
    fn bound_credential_reader_reconciles_exact_crash_stages() {
        for old_password in [Some("old-password"), None] {
            for crash_stage in CredentialPublicationStage::ALL {
                let dir = tempfile::tempdir().expect("tempdir");
                let config_path = dir.path().join("config.toml");
                let secrets_path = dir.path().join("secrets.toml");
                let keyring = std::cell::RefCell::new(None::<String>);
                write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
                    .expect("seed config");
                let committed = update_bound_credential_paths_with(
                    &config_path,
                    &secrets_path,
                    CredentialService::Cloud,
                    CredentialSecretUpdate::Replace(old_password.map(str::to_string)),
                    |config| config.cloud_url = Some("https://old.example/dav".to_string()),
                    || Ok(keyring.borrow().clone()),
                    |secret| {
                        *keyring.borrow_mut() = secret;
                        Ok(())
                    },
                    |_| Ok(()),
                )
                .expect("seed committed binding");
                let mut target = committed;
                target.cloud_url = Some("https://new.example/dav".to_string());
                let target_endpoint = endpoint_fingerprint(CredentialService::Cloud, &target);
                let target_credential = credential_fingerprint(Some("new-password"));
                let state_path = config_credential_state_path_from_secrets_path(&secrets_path);
                let mut state = read_config_credential_state_file(&state_path)
                    .unwrap()
                    .expect("state exists");
                let target_generation = state.credential_generation + 1;
                state.pending_credential = Some(CredentialBindingPending {
                    service: CredentialService::Cloud.state_key().to_string(),
                    generation: target_generation,
                    endpoint_fingerprint: target_endpoint.clone(),
                    credential_fingerprint: target_credential.clone(),
                });
                write_config_credential_state_file(&state_path, &state).unwrap();

                if crash_stage != CredentialPublicationStage::PendingState {
                    *keyring.borrow_mut() = Some("new-password".to_string());
                }
                if matches!(
                    crash_stage,
                    CredentialPublicationStage::ConfigPair
                        | CredentialPublicationStage::ReadBack
                        | CredentialPublicationStage::CommittedState
                ) {
                    write_config_files(&config_path, &secrets_path, &target)
                        .expect("publish target config pair");
                }
                if crash_stage == CredentialPublicationStage::CommittedState {
                    let mut state = read_config_credential_state_file(&state_path)
                        .unwrap()
                        .expect("state exists");
                    state.credential_generation = target_generation;
                    state.bindings.insert(
                        CredentialService::Cloud.state_key().to_string(),
                        CredentialBinding {
                            generation: target_generation,
                            endpoint_fingerprint: target_endpoint,
                            credential_fingerprint: target_credential,
                        },
                    );
                    state.pending_credential = None;
                    write_config_credential_state_file(&state_path, &state).unwrap();
                }

                let result = read_bound_credential_paths_with(
                    &config_path,
                    &secrets_path,
                    CredentialService::Cloud,
                    || Ok(keyring.borrow().clone()),
                );
                if crash_stage == CredentialPublicationStage::SecretStore {
                    assert!(result.is_err(), "{crash_stage:?} must remain fail-closed");
                } else {
                    let (config, password) = result.expect("exact generation reconciles");
                    let expected_endpoint =
                        if crash_stage == CredentialPublicationStage::PendingState {
                            "https://old.example/dav"
                        } else {
                            "https://new.example/dav"
                        };
                    let expected_password =
                        if crash_stage == CredentialPublicationStage::PendingState {
                            old_password
                        } else {
                            Some("new-password")
                        };
                    assert_eq!(config.cloud_url.as_deref(), Some(expected_endpoint));
                    assert_eq!(password.as_deref(), expected_password);
                }

                let recovered_state = read_config_credential_state_file(&state_path)
                    .unwrap()
                    .expect("state exists");
                assert_eq!(
                    recovered_state.pending_credential.is_some(),
                    crash_stage == CredentialPublicationStage::SecretStore,
                    "{crash_stage:?} pending state"
                );
            }
        }
    }

    fn sync_backend_state_with_generation(generation: u64) -> SyncBackendStateFile {
        SyncBackendStateFile {
            sync_backend_marker: "cloud".to_string(),
            generation,
            ..SyncBackendStateFile::default()
        }
    }

    #[test]
    fn legacy_sync_backend_state_file_name_migrates_on_first_path_resolution() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let legacy_path = dir.path().join(LEGACY_SYNC_BACKEND_STATE_FILE_NAME);
        let legacy = sync_backend_state_with_generation(4);
        write_sync_backend_state_file(&legacy_path, &legacy).expect("write legacy state");

        let resolved = sync_backend_state_path_in(dir.path());

        assert_eq!(resolved, dir.path().join(SYNC_BACKEND_STATE_FILE_NAME));
        assert!(
            !legacy_path.exists(),
            "the legacy name must not survive its own migration"
        );
        assert_eq!(
            read_sync_backend_state_file(&resolved)
                .expect("read migrated state")
                .expect("migrated state exists"),
            legacy,
            "migration must move the bytes, not re-derive them"
        );
    }

    #[test]
    fn both_sync_backend_state_file_names_resolve_to_the_newest_valid_generation() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let legacy_path = dir.path().join(LEGACY_SYNC_BACKEND_STATE_FILE_NAME);
        let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        let newer_legacy = sync_backend_state_with_generation(9);
        write_sync_backend_state_file(&legacy_path, &newer_legacy)
            .expect("write legacy state");
        write_sync_backend_state_file(
            &state_path,
            &sync_backend_state_with_generation(3),
        )
        .expect("write current state");

        sync_backend_state_path_in(dir.path());

        assert!(!legacy_path.exists());
        assert_eq!(
            read_sync_backend_state_file(&state_path)
                .expect("read resolved state")
                .expect("resolved state exists"),
            newer_legacy
        );

        let dir = tempfile::tempdir().expect("should create temp dir");
        let legacy_path = dir.path().join(LEGACY_SYNC_BACKEND_STATE_FILE_NAME);
        let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        let current = sync_backend_state_with_generation(9);
        write_sync_backend_state_file(
            &legacy_path,
            &sync_backend_state_with_generation(3),
        )
        .expect("write legacy state");
        write_sync_backend_state_file(&state_path, &current).expect("write current state");

        sync_backend_state_path_in(dir.path());

        assert!(!legacy_path.exists());
        assert_eq!(
            read_sync_backend_state_file(&state_path)
                .expect("read resolved state")
                .expect("resolved state exists"),
            current
        );

        let dir = tempfile::tempdir().expect("should create temp dir");
        let legacy_path = dir.path().join(LEGACY_SYNC_BACKEND_STATE_FILE_NAME);
        let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        let valid_legacy = sync_backend_state_with_generation(1);
        write_sync_backend_state_file(&legacy_path, &valid_legacy)
            .expect("write legacy state");
        fs::write(&state_path, b"{ not json").expect("write corrupt current state");

        sync_backend_state_path_in(dir.path());

        assert!(!legacy_path.exists());
        assert_eq!(
            read_sync_backend_state_file(&state_path)
                .expect("read resolved state")
                .expect("resolved state exists"),
            valid_legacy
        );
    }

    #[test]
    fn sync_backend_state_path_creates_nothing_when_no_state_file_exists() {
        let dir = tempfile::tempdir().expect("should create temp dir");

        let resolved = sync_backend_state_path_in(dir.path());

        assert_eq!(resolved, dir.path().join(SYNC_BACKEND_STATE_FILE_NAME));
        assert!(!resolved.exists());
        assert!(!dir
            .path()
            .join(LEGACY_SYNC_BACKEND_STATE_FILE_NAME)
            .exists());
        assert_eq!(
            fs::read_dir(dir.path()).expect("read profile dir").count(),
            0,
            "resolving the path on a fresh profile must not write anything"
        );
    }

    #[test]
    fn backend_publication_excludes_stale_whole_config_writes_from_the_raw_marker_gap() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        let initial = AppConfigToml {
            sync_backend: Some("off".to_string()),
            local_api_port: Some("3456".to_string()),
            ..AppConfigToml::default()
        };
        write_config_toml(&config_path, &initial).expect("write initial config");
        write_sync_backend_state_file(&state_path, &SyncBackendStateFile::default())
            .expect("write initial marker");

        let (raw_ready_tx, raw_ready_rx) = std::sync::mpsc::channel();
        let (finish_publication_tx, finish_publication_rx) = std::sync::mpsc::channel();
        let publication_config_path = config_path.clone();
        let publication_secrets_path = secrets_path.clone();
        let publication_state_path = state_path.clone();
        let publisher = std::thread::spawn(move || {
            publish_sync_backend_paths_with(
                &publication_config_path,
                &publication_secrets_path,
                &publication_state_path,
                "cloud",
                || {
                    raw_ready_tx.send(()).expect("signal raw publication");
                    finish_publication_rx
                        .recv()
                        .expect("resume marker publication");
                    Ok(())
                },
            )
        });

        raw_ready_rx.recv().expect("raw backend reached disk");
        assert_eq!(
            read_config_toml_optional_strict(&config_path)
                .expect("read raw config")
                .sync_backend
                .as_deref(),
            Some("cloud")
        );
        assert_eq!(
            read_sync_backend_state_file(&state_path)
                .expect("read marker")
                .expect("marker exists")
                .sync_backend_marker,
            "off",
            "the hook pauses in the former raw/marker gap"
        );
        assert!(matches!(
            SYNC_BACKEND_STATE_MUTEX.try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        ));

        let stale_config_path = config_path.clone();
        let stale_secrets_path = secrets_path.clone();
        let stale_writer = std::thread::spawn(move || {
            let stale = AppConfigToml {
                sync_backend: Some("off".to_string()),
                local_api_port: Some("4567".to_string()),
                ..AppConfigToml::default()
            };
            write_config_files(&stale_config_path, &stale_secrets_path, &stale)
        });

        finish_publication_tx
            .send(())
            .expect("finish backend publication");
        publisher
            .join()
            .expect("publisher thread should not panic")
            .expect("backend publication should succeed");
        stale_writer
            .join()
            .expect("stale writer thread should not panic")
            .expect("stale whole-config write should succeed after publication");

        let persisted = read_config_toml_optional_strict(&config_path).expect("read final config");
        let marker = read_sync_backend_state_file(&state_path)
            .expect("read final marker")
            .expect("final marker exists");
        assert_eq!(persisted.sync_backend.as_deref(), Some("cloud"));
        assert_eq!(marker.sync_backend_marker, "cloud");
        assert_eq!(persisted.local_api_port.as_deref(), Some("4567"));
    }

    #[test]
    fn torn_backend_publication_reconciles_to_the_committed_marker() {
        for (committed, attempted) in [("off", "cloud"), ("cloud", "off")] {
            let dir = tempfile::tempdir().expect("should create temp dir");
            let config_path = dir.path().join("config.toml");
            let secrets_path = dir.path().join("secrets.toml");
            let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
            write_config_toml(
                &config_path,
                &AppConfigToml {
                    sync_backend: Some(committed.to_string()),
                    local_api_port: Some("3456".to_string()),
                    ..AppConfigToml::default()
                },
            )
            .expect("write committed config");
            let committed_state = SyncBackendStateFile {
                sync_backend_marker: committed.to_string(),
                ..SyncBackendStateFile::default()
            };
            write_sync_backend_state_file(&state_path, &committed_state)
                .expect("write committed marker");

            let error = publish_sync_backend_paths_with(
                &config_path,
                &secrets_path,
                &state_path,
                attempted,
                || Err("injected process stop after raw read-back".to_string()),
            )
            .expect_err("injected stop prevents marker publication");
            assert!(error.contains("injected process stop"));
            assert_eq!(
                read_raw_sync_backend_path_unlocked(&config_path)
                    .expect("raw attempted backend remains after stop"),
                attempted
            );
            assert_eq!(
                read_sync_backend_state_file(&state_path)
                    .expect("read committed marker")
                    .expect("committed marker exists")
                    .sync_backend_marker,
                committed
            );

            let (raw, reconciled_state) = read_sync_backend_publication_state_paths_with(
                &config_path,
                &secrets_path,
                &state_path,
                || {},
            )
            .expect("the next backend read reconciles the torn publication");
            assert_eq!(raw, committed);
            assert_eq!(reconciled_state.sync_backend_marker, committed);

            let ((snapshot, _), snapshot_state) = read_sync_configuration_pair_paths_with(
                &config_path,
                &secrets_path,
                &state_path,
                || {},
            )
            .expect("snapshot observes the stable committed pair");
            assert_eq!(snapshot.sync_backend.as_deref(), Some(committed));
            assert_eq!(snapshot_state.sync_backend_marker, committed);
            assert_eq!(
                snapshot.local_api_port.as_deref(),
                Some("3456"),
                "field-level reconciliation preserves unrelated config"
            );
        }
    }

    #[test]
    fn sync_configuration_snapshot_reads_one_atomic_raw_marker_pair() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        write_config_toml(
            &config_path,
            &AppConfigToml {
                sync_backend: Some("off".to_string()),
                ..AppConfigToml::default()
            },
        )
        .expect("write initial config");
        write_sync_backend_state_file(&state_path, &SyncBackendStateFile::default())
            .expect("write initial marker");

        let (marker_read_tx, marker_read_rx) = std::sync::mpsc::channel();
        let (finish_snapshot_tx, finish_snapshot_rx) = std::sync::mpsc::channel();
        let snapshot_config_path = config_path.clone();
        let snapshot_secrets_path = secrets_path.clone();
        let snapshot_state_path = state_path.clone();
        let reader = std::thread::spawn(move || {
            read_sync_configuration_pair_paths_with(
                &snapshot_config_path,
                &snapshot_secrets_path,
                &snapshot_state_path,
                || {
                    marker_read_tx.send(()).expect("signal marker read");
                    finish_snapshot_rx.recv().expect("resume snapshot read");
                },
            )
        });

        marker_read_rx.recv().expect("snapshot read marker");
        let writer_config_path = config_path.clone();
        let writer_secrets_path = secrets_path.clone();
        let writer_state_path = state_path.clone();
        let writer = std::thread::spawn(move || {
            publish_sync_backend_paths_with(
                &writer_config_path,
                &writer_secrets_path,
                &writer_state_path,
                "cloud",
                || Ok(()),
            )
        });
        assert!(matches!(
            SYNC_BACKEND_STATE_MUTEX.try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        ));
        finish_snapshot_tx.send(()).expect("finish snapshot read");

        let ((config, _), state) = reader
            .join()
            .expect("reader thread should not panic")
            .expect("snapshot pair should read");
        writer
            .join()
            .expect("writer thread should not panic")
            .expect("backend publication should finish");
        assert_eq!(config.sync_backend.as_deref(), Some("off"));
        assert_eq!(state.sync_backend_marker, "off");
    }

    #[test]
    fn dropbox_commit_state_reads_one_atomic_raw_marker_pair() {
        let dir = tempfile::tempdir().expect("should create temp dir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let state_path = dir.path().join(SYNC_BACKEND_STATE_FILE_NAME);
        write_config_toml(
            &config_path,
            &AppConfigToml {
                sync_backend: Some("off".to_string()),
                ..AppConfigToml::default()
            },
        )
        .expect("write initial config");
        write_sync_backend_state_file(&state_path, &SyncBackendStateFile::default())
            .expect("write initial marker");

        let (raw_read_tx, raw_read_rx) = std::sync::mpsc::channel();
        let (finish_commit_read_tx, finish_commit_read_rx) = std::sync::mpsc::channel();
        let read_config_path = config_path.clone();
        let read_secrets_path = secrets_path.clone();
        let read_state_path = state_path.clone();
        let reader = std::thread::spawn(move || {
            read_sync_backend_publication_state_paths_with(
                &read_config_path,
                &read_secrets_path,
                &read_state_path,
                || {
                    raw_read_tx.send(()).expect("signal raw read");
                    finish_commit_read_rx
                        .recv()
                        .expect("resume commit-state read");
                },
            )
        });

        raw_read_rx.recv().expect("commit state read raw backend");
        let writer_config_path = config_path.clone();
        let writer_secrets_path = secrets_path.clone();
        let writer_state_path = state_path.clone();
        let writer = std::thread::spawn(move || {
            publish_sync_backend_paths_with(
                &writer_config_path,
                &writer_secrets_path,
                &writer_state_path,
                "cloud",
                || Ok(()),
            )
        });
        assert!(matches!(
            SYNC_BACKEND_STATE_MUTEX.try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        ));
        finish_commit_read_tx
            .send(())
            .expect("finish commit-state read");

        let (raw_backend, state) = reader
            .join()
            .expect("reader thread should not panic")
            .expect("commit-state pair should read");
        writer
            .join()
            .expect("writer thread should not panic")
            .expect("backend publication should finish");
        assert_eq!(raw_backend, "off");
        assert_eq!(state.sync_backend_marker, "off");
    }

    #[test]
    fn reentered_secret_recommits_a_binding_whose_authority_disappeared() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config_path = dir.path().join("config.toml");
        let secrets_path = dir.path().join("secrets.toml");
        let keyring = std::cell::RefCell::new(None::<String>);
        write_config_files(&config_path, &secrets_path, &AppConfigToml::default())
            .expect("seed config");
        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("first-token".to_string())),
            |config| config.cloud_url = Some("https://cloud.example".to_string()),
            || Ok(keyring.borrow().clone()),
            |secret| {
                *keyring.borrow_mut() = secret;
                Ok(())
            },
            |_| Ok(()),
        )
        .expect("seed a keyring-backed binding");
        assert!(read_config_toml(&secrets_path).cloud_token.is_none());

        let dead_keyring = || Err("keyring unavailable".to_string());
        let config = read_config_files_verified(&config_path, &secrets_path).expect("read config");
        assert_eq!(
            resolve_sync_snapshot_secret_unlocked(
                &config_path,
                &secrets_path,
                &config,
                CredentialService::Cloud,
                dead_keyring(),
                true,
            )
            .expect("an unreadable authority stays opaque"),
            SyncSnapshotSecret::Opaque,
        );
        assert!(read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            dead_keyring,
        )
        .is_err());

        update_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            CredentialSecretUpdate::Replace(Some("re-entered-token".to_string())),
            |config| config.cloud_url = Some("https://cloud.example".to_string()),
            dead_keyring,
            |_| Err("keyring unavailable".to_string()),
            |_| Ok(()),
        )
        .expect("a re-entered secret replaces an unreadable binding");

        let (config, token) = read_bound_credential_paths_with(
            &config_path,
            &secrets_path,
            CredentialService::Cloud,
            dead_keyring,
        )
        .expect("the re-entered credential resolves");
        assert_eq!(config.cloud_url.as_deref(), Some("https://cloud.example"));
        assert_eq!(token.as_deref(), Some("re-entered-token"));
    }
}
