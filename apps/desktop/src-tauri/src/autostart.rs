use crate::bool_setting_enabled;
use crate::config::{read_config, write_config_files};
use crate::storage::{get_config_path, get_secrets_path};
use tauri_plugin_autostart::ManagerExt;

const AUTOSTART_MIGRATION_COMPLETE: &str = "true";

fn autostart_error(error: tauri_plugin_autostart::Error) -> String {
    error.to_string()
}

#[tauri::command]
pub(crate) async fn get_launch_at_startup_enabled(app: tauri::AppHandle) -> Result<bool, String> {

    app.autolaunch().is_enabled().map_err(autostart_error)
}

#[tauri::command]
pub(crate) async fn set_launch_at_startup_enabled(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<bool, String> {

    let autostart = app.autolaunch();
    if enabled {
        autostart.enable().map_err(autostart_error)?;
    } else {
        autostart.disable().map_err(autostart_error)?;
    }
    autostart.is_enabled().map_err(autostart_error)
}

fn migrate_autostart_entry_with(
    already_migrated: bool,
    mut is_enabled: impl FnMut() -> Option<bool>,
    mut enable: impl FnMut() -> bool,
    mut persist_state: impl FnMut(&'static str) -> bool,
) -> bool {
    if already_migrated {
        return true;
    }

    if is_enabled() != Some(true) {
        return false;
    }
    if !enable() {
        return false;
    }
    persist_state(AUTOSTART_MIGRATION_COMPLETE)
}

pub(crate) fn migrate_autostart_entry_if_pending(app: &tauri::AppHandle) {
    let mut config = read_config(app);
    let already_migrated = bool_setting_enabled(config.autostart_startup_flag_migrated.as_deref());
    let autostart = app.autolaunch();
    let config_path = get_config_path(app);
    let secrets_path = get_secrets_path(app);
    let _ = migrate_autostart_entry_with(
        already_migrated,
        || autostart.is_enabled().ok(),
        || autostart.enable().is_ok(),
        |value| {
            config.autostart_startup_flag_migrated = Some(value.to_string());
            write_config_files(&config_path, &secrets_path, &config).is_ok()
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_never_turns_on_an_entry_that_was_already_disabled() {
        let completed = migrate_autostart_entry_with(
            false,
            || Some(false),
            || panic!("disabled entry must not be enabled"),
            |_| panic!("disabled entry must not start a migration"),
        );

        assert!(!completed);
    }

    #[test]
    fn migration_retries_after_enable_failure_without_disabling_the_entry() {
        let mut enable_calls = 0;
        let mut persisted = Vec::new();
        let first_completed = migrate_autostart_entry_with(
            false,
            || Some(true),
            || {
                enable_calls += 1;
                false
            },
            |value| {
                persisted.push(value);
                true
            },
        );

        assert!(!first_completed);
        assert_eq!(enable_calls, 1);
        assert!(persisted.is_empty());

        let mut retry_enable_calls = 0;
        let mut retry_persisted = Vec::new();
        let retry_completed = migrate_autostart_entry_with(
            false,
            || Some(true),
            || {
                retry_enable_calls += 1;
                true
            },
            |value| {
                retry_persisted.push(value);
                true
            },
        );

        assert!(retry_completed);
        assert_eq!(retry_enable_calls, 1);
        assert_eq!(retry_persisted, [AUTOSTART_MIGRATION_COMPLETE]);
    }

    #[test]
    fn migration_marks_complete_only_after_enable_succeeds() {
        let mut enable_calls = 0;
        let completed = migrate_autostart_entry_with(
            false,
            || Some(true),
            || {
                enable_calls += 1;
                true
            },
            |_| false,
        );

        assert!(!completed);
        assert_eq!(enable_calls, 1);
    }
}
