#![recursion_limit = "256"]

use keyring::{Entry, Error as KeyringError};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::env;
use std::ffi::{CStr, CString};
use std::fs;
use std::fs::OpenOptions;
use std::io::{self, Read, Write};
use std::os::raw::c_char;
use std::path::Path;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::image::Image;
use tauri::menu::HELP_SUBMENU_ID;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use time::OffsetDateTime;

mod attachment_installer;
mod autostart;
mod config;
mod file_sync_attachment_publication;
mod link_title;
mod system_fonts;
mod local_api;
mod mcp_server;
mod mcp_tools;
mod local_query;
mod logging;
mod macos_widget;
mod os_version;
mod platform;
mod stale_task_merge;
mod storage;
mod storage_layout;
mod sync;
mod sync_crypto;
mod sync_encryption;
mod ui;
mod window_state;

use attachment_installer::install_attachment_download;
use autostart::{get_launch_at_startup_enabled, set_launch_at_startup_enabled};
use config::{
    get_cloud_config, get_external_calendars, get_sync_backend,
    get_sync_configuration_snapshot,
    read_external_calendar_file,
    set_cloud_config, set_external_calendars, set_network_proxy,
    set_sync_backend,
};
use system_fonts::list_system_fonts;
use local_api::{
    get_local_api_server_status, set_local_api_server_config, start_configured_local_api_server,
    LocalApiServerState,
};
use mcp_server::{
    get_mcp_server_status, set_mcp_server_config, start_configured_mcp_server, stop_mcp_server,
    McpServerState,
};
use logging::{diagnostics_enabled, append_log_line, append_native_log_line, clear_log_file, get_log_file_path};
use macos_widget::write_macos_widget_payload;
use platform::{
    create_macos_calendar_event,
    delete_macos_calendar_event, ensure_macos_mindwtr_calendar, get_device_managed_data_dir,
    get_macos_calendar_events, get_macos_calendar_permission_status, get_macos_writable_calendars,
    get_managed_data_dir, import_attachment_file,  open_path,
     request_macos_calendar_permission, set_macos_activation_policy,
    update_macos_calendar_event,
};
use storage::{
    create_data_snapshot, delete_calendar_sync_entry, get_all_calendar_sync_entries,
    get_calendar_sync_entry, get_data, get_data_path_cmd, get_db_path_cmd,
     get_sqlite_data_version, list_data_snapshots, query_tasks,
    read_data_json, read_data_snapshot, read_sync_encryption_trusted_local,
    remove_unreferenced_managed_attachment, save_data, save_task, search_fts,
    upsert_calendar_sync_entry,
};
use sync::{
    acquire_file_sync_lease, clear_sync_path, cloud_get_json, cloud_put_json,
    get_sync_path,
    read_sync_file, read_sync_file_versioned,
    release_file_sync_lease, release_file_sync_leases_for_page_load,
    release_file_sync_leases_for_window, set_sync_path,
    sync_fs_abandon_attachment_generation, sync_fs_create_dir, sync_fs_exists,
    sync_fs_publish_attachment_generation, sync_fs_remove_file, sync_fs_rename,
    sync_fs_reserve_attachment_generation, sync_fs_stat, test_sync_path,
    write_sync_file,
    FileSyncLeaseState,
};
use sync::{
    change_sync_encryption_passphrase, disable_sync_encryption, enable_sync_encryption,
    file_sync_encryption_artifact, provide_sync_encryption_passphrase,
};
use sync_encryption::{
    clear_sync_encryption_key_material, derive_sync_encryption_key,
    get_sync_encryption_key_material, get_sync_encryption_status,
    mark_sync_encryption_remote_discovered, mark_sync_encryption_remote_plaintext,
    restore_sync_encryption_verified_remote,
    mark_sync_encryption_transition_incomplete, set_sync_encryption_key_material,
};
use ui::{
    acknowledge_close_request, apply_global_quick_add_shortcut, build_tray_menu,
    consume_quick_add_pending, create_quick_add_window,
    hide_quick_add_window, hide_quick_add_window_for_app, notify_ui_ready, quit_app,
    reveal_main_window_after_timeout, set_global_quick_add_shortcut, set_tray_labels,
    set_tray_tooltip, set_tray_visible, set_window_decorations, show_macos_widget_quick_add_window,
    show_main, show_quick_add_window, MainWindowReveal,
};

pub(crate) use config::{
     lock_config_read_modify_write,
     read_config,  write_config_files,
};
pub(crate) use storage::{ensure_data_file, get_config_path, get_data_dir, get_secrets_path};
pub(crate) use sync::expand_tauri_fs_scope;
use sync::resolve_sync_path_bookmark;

#[cfg(feature = "qa-profile")]
const DESKTOP_SCRIPT: &str = "window.__MINDWTR_THINGS_DESKTOP__ = true; window.__MINDWTR_QA_DESKTOP__ = true;";
#[cfg(not(feature = "qa-profile"))]
const DESKTOP_SCRIPT: &str = "window.__MINDWTR_THINGS_DESKTOP__ = true;";

const APP_NAME: &str = if cfg!(feature = "qa-profile") {
    "mindwtr-qa"
} else {
    "mindwtr"
};
const CONFIG_FILE_NAME: &str = "config.toml";
const SECRETS_FILE_NAME: &str = "secrets.toml";
const SYNC_BACKEND_STATE_FILE_NAME: &str = "sync-backend-state.json";

const LEGACY_SYNC_BACKEND_STATE_FILE_NAME: &str = "dropbox-credential-state.json";
const SYNC_BACKEND_STATE_VERSION: u8 = 1;
const DATA_FILE_NAME: &str = "data.json";
const DB_FILE_NAME: &str = "mindwtr.db";
const KEYRING_CLOUD_TOKEN: &str = "cloud_token";
const QUICK_ADD_CLI_FLAG: &str = "--quick-add";
const WIDGET_QUICK_ADD_CLI_FLAG: &str = "--widget-quick-add";
pub(crate) const QUICK_CAPTURE_URL: &str = "mindwtr://capture";

const STARTUP_LAUNCH_CLI_FLAG: &str = "--startup";
const QUICK_ADD_WINDOW_LABEL: &str = "quick-add";

static RENDERER_RECOVERY_APP: OnceLock<tauri::AppHandle> = OnceLock::new();
const QUICK_ADD_WINDOW_URL: &str = "index.html?quickAddWindow=1";
const QUICK_ADD_TARGET_MAIN: &str = "main";
const QUICK_ADD_TARGET_WINDOW: &str = "quick-add-window";
const GLOBAL_QUICK_ADD_SHORTCUT_DEFAULT: &str = "Control+Alt+M";
const GLOBAL_QUICK_ADD_SHORTCUT_ALTERNATE_N: &str = "Control+Alt+N";
const GLOBAL_QUICK_ADD_SHORTCUT_ALTERNATE_Q: &str = "Control+Alt+Q";
const GLOBAL_QUICK_ADD_SHORTCUT_LEGACY: &str = "CommandOrControl+Shift+A";
const GLOBAL_QUICK_ADD_SHORTCUT_DISABLED: &str = "disabled";

#[tauri::command]
async fn send_replacing_notification(
    title: String,
    body: Option<String>,
    tag: String,
) -> Result<(), String> {
    let trimmed_title = title.trim();
    let trimmed_tag = tag.trim();
    if trimmed_title.is_empty() || trimmed_tag.is_empty() {
        return Err("A title and a tag are required".to_string());
    }
    let to_c =
        |value: &str| CString::new(value).map_err(|_| "Notification text holds a NUL".to_string());
    let title_c = to_c(trimmed_title)?;
    let tag_c = to_c(trimmed_tag)?;
    let body_c = body
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(to_c)
        .transpose()?;
    tauri::async_runtime::spawn_blocking(move || {
        let error = unsafe {
            mindwtr_macos_send_replacing_notification(
                title_c.as_ptr(),
                body_c
                    .as_ref()
                    .map_or(std::ptr::null(), |body| body.as_ptr()),
                tag_c.as_ptr(),
            )
        };
        if error.is_null() {
            log::info!("macOS replacing reminder accepted extra.releaseCheck=v1.3.5/macos-replacing-reminder");
            Ok(())
        } else {
            let message = unsafe { CStr::from_ptr(error).to_string_lossy().into_owned() };
            unsafe { libc::free(error.cast()) };
            Err(message)
        }
    })
    .await
    .map_err(|_| "Notification worker failed".to_string())?
}

const MENU_SETTINGS_ID: &str = "app_settings";
const MENU_HELP_DOCS_ID: &str = "help_docs";
const MENU_HELP_ISSUES_ID: &str = "help_report_issue";

#[derive(Debug, Serialize, Deserialize, Default)]
struct LegacyAppConfigJson {
    data_file_path: Option<String>,
    sync_path: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
struct AppConfigToml {
    #[serde(skip_serializing_if = "Option::is_none")]
    sync_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sync_path_bookmark: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sync_backend: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cloud_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cloud_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cloud_allow_insecure_http: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    proxy_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    external_calendars: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    local_api_enabled: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    local_api_port: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    local_api_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    autostart_startup_flag_migrated: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_enabled: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_allow_write: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_allow_archive: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_allow_delete: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_port: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_token: Option<String>,
}

static SYNC_BACKEND_STATE_MUTEX: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncBackendStateFile {
    version: u8,
    #[serde(default = "default_sync_backend_marker")]
    sync_backend_marker: String,
    #[serde(default)]
    generation: u64,
}

impl Default for SyncBackendStateFile {
    fn default() -> Self {
        Self {
            version: SYNC_BACKEND_STATE_VERSION,
            sync_backend_marker: default_sync_backend_marker(),
            generation: 0,
        }
    }
}

fn default_sync_backend_marker() -> String {
    "off".to_string()
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct ExternalCalendarSubscription {
    id: String,
    name: String,
    url: String,
    enabled: bool,
    color: Option<String>,
    #[serde(rename = "areaIds", skip_serializing_if = "Option::is_none")]
    area_ids: Option<Vec<String>>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExternalCalendarEventRecord {
    id: String,
    source_id: String,
    title: String,
    start: String,
    end: String,
    all_day: bool,
    description: Option<String>,
    location: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MacOsCalendarReadResult {
    permission: String,
    calendars: Vec<ExternalCalendarSubscription>,
    events: Vec<ExternalCalendarEventRecord>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MacOsCalendarPushTarget {
    id: String,
    name: String,
    source_name: Option<String>,
    color: Option<String>,
    is_mindwtr_dedicated: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MacOsCalendarEventPayload {
    calendar_id: String,
    title: String,
    start: String,
    end: String,
    start_date: Option<String>,
    end_date: Option<String>,
    all_day: bool,
    notes: Option<String>,
    location: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct MacOsCalendarEventWriteResult {
    #[serde(default)]
    ok: bool,
    event_id: Option<String>,
    error: Option<String>,
}

unsafe extern "C" {
    fn mindwtr_macos_calendar_permission_status_json() -> *mut c_char;
    fn mindwtr_macos_calendar_request_permission_json() -> *mut c_char;
    fn mindwtr_macos_calendar_events_json(
        range_start: *const c_char,
        range_end: *const c_char,
    ) -> *mut c_char;
    fn mindwtr_macos_writable_calendars_json() -> *mut c_char;
    fn mindwtr_macos_ensure_mindwtr_calendar_json(stored_calendar_id: *const c_char)
        -> *mut c_char;
    fn mindwtr_macos_create_calendar_event_json(event_json: *const c_char) -> *mut c_char;
    fn mindwtr_macos_update_calendar_event_json(
        event_id: *const c_char,
        event_json: *const c_char,
    ) -> *mut c_char;
    fn mindwtr_macos_delete_calendar_event_json(event_id: *const c_char) -> *mut c_char;
    fn mindwtr_macos_calendar_free_string(value: *mut c_char);
    fn mindwtr_macos_create_security_bookmark(path_cstr: *const c_char) -> *mut c_char;
    fn mindwtr_macos_resolve_security_bookmark(base64_cstr: *const c_char) -> *mut c_char;
    fn mindwtr_macos_free_bookmark_string(ptr: *mut c_char);
    fn mindwtr_macos_make_quick_add_panel(ns_window: *mut std::ffi::c_void) -> bool;
    fn mindwtr_macos_present_quick_add_panel(ns_window: *mut std::ffi::c_void) -> bool;
    fn mindwtr_macos_set_title_bar_contents_hidden(
        ns_window: *mut std::ffi::c_void,
        hidden: bool,
    ) -> bool;
    fn mindwtr_macos_send_replacing_notification(
        title: *const c_char,
        body: *const c_char,
        identifier: *const c_char,
    ) -> *mut c_char;
}

struct QuickAddPending(Mutex<Option<String>>);
struct CloseRequestHandled(AtomicBool);
struct GlobalQuickAddShortcutState(Mutex<Option<String>>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GlobalQuickAddShortcutApplyResult {
    shortcut: String,
    warning: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickAddEventPayload {
    target: String,
}

fn default_global_quick_add_shortcut() -> &'static str {
    GLOBAL_QUICK_ADD_SHORTCUT_DEFAULT
}

fn is_quick_capture_link(arg: &str) -> bool {
    let arg = arg.trim();
    arg.strip_suffix('/')
        .unwrap_or(arg)
        .eq_ignore_ascii_case(QUICK_CAPTURE_URL)
}

fn record_quick_capture_link_opened(app: &tauri::AppHandle, launch: &str) {
    let diagnostic = format!(
        "Quick capture link opened Quick Add \
         extra.releaseCheck=v1.4.0/quick-capture-link source=link launch={launch}"
    );
    append_native_log_line(app, &diagnostic);
}

fn launch_requests_quick_add<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|arg| {
        arg.as_ref().eq_ignore_ascii_case(QUICK_ADD_CLI_FLAG) || is_quick_capture_link(arg.as_ref())
    })
}

#[derive(Debug, PartialEq, Eq)]
enum SecondInstanceRequest {
    WidgetQuickAdd,
    QuickAdd,
    QuickCaptureLink,
    Main,
}

fn second_instance_request(args: &[String]) -> SecondInstanceRequest {
    if launch_requests_widget_quick_add(args) {
        SecondInstanceRequest::WidgetQuickAdd
    } else if args.iter().any(|arg| is_quick_capture_link(arg)) {
        SecondInstanceRequest::QuickCaptureLink
    } else if launch_requests_quick_add(args) {
        SecondInstanceRequest::QuickAdd
    } else {
        SecondInstanceRequest::Main
    }
}

fn launch_requests_widget_quick_add<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .any(|arg| arg.as_ref().eq_ignore_ascii_case(WIDGET_QUICK_ADD_CLI_FLAG))
}

fn launch_requests_startup<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .any(|arg| arg.as_ref().eq_ignore_ascii_case(STARTUP_LAUNCH_CLI_FLAG))
}

fn should_suppress_initial_main_reveal(
    start_hidden: bool,
    initial_launch_requests_quick_add: bool,
) -> bool {
    start_hidden || initial_launch_requests_quick_add
}

fn bool_setting_enabled(value: Option<&str>) -> bool {
    value
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

fn should_start_hidden(launched_via_startup: bool, tray_icon_available: bool) -> bool {
    launched_via_startup && tray_icon_available
}

fn resolve_tray_icon(handle: &tauri::AppHandle) -> Option<Image<'_>> {
    let bytes = include_bytes!("../icons/tray-template.png").as_slice();
    Image::from_bytes(bytes)
        .ok()
        .or_else(|| handle.default_window_icon().cloned())
}

extern "C" {
    fn mindwtr_macos_install_renderer_recovery(
        webview: *mut std::ffi::c_void,
        window_kind: i32,
        callback: extern "C" fn(i32, i32),
    ) -> bool;
}

extern "C" fn renderer_recovery_event(window_kind: i32, event: i32) {
    let window = match window_kind {
        0 => "main",
        1 => "quick-add",
        _ => return,
    };
    let outcome = match event {
        0 => "installed",
        1 => "auto-reload-started",
        2 => "reload-finished",
        3 => "reload-unavailable",
        4 => "manual-reload-required",
        5 => "manual-reload-started",
        6 => "fallback-dismissed",
        7 => "reload-failed",
        8 => "fallback-unavailable",
        9 => "install-unavailable",
        _ => return,
    };
    let Some(app) = RENDERER_RECOVERY_APP.get() else {
        return;
    };
    let line = serde_json::json!({
        "ts": OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default(),
        "level": if event == 2 || event == 0 { "info" } else { "warn" },
        "scope": "webkit",
        "message": "WebKit renderer recovery",
        "context": {
            "source": "native",
            "releaseCheck": "v1.3.4/webkit-renderer-recovery",
            "window": window,
            "outcome": outcome,
        },
    });
    if let Err(error) = append_log_line(app.clone(), format!("{line}\n")) {
        log::warn!("WebKit renderer recovery diagnostic write failed: {error}");
    }
    if event == 0 || event == 2 {
        log::info!(
            "WebKit renderer recovery window={window} outcome={outcome} extra.releaseCheck=v1.3.4/webkit-renderer-recovery"
        );
    } else {
        log::warn!(
            "WebKit renderer recovery window={window} outcome={outcome} extra.releaseCheck=v1.3.4/webkit-renderer-recovery"
        );
    }
}

pub(crate) fn install_renderer_recovery(window: &tauri::WebviewWindow) {
    let window_kind = if window.label() == QUICK_ADD_WINDOW_LABEL {
        1
    } else {
        0
    };
    if window
        .with_webview(move |webview| {
            if !unsafe {
                mindwtr_macos_install_renderer_recovery(
                    webview.inner(),
                    window_kind,
                    renderer_recovery_event,
                )
            } {
                renderer_recovery_event(window_kind, 9);
            }
        })
        .is_err()
    {
        renderer_recovery_event(window_kind, 9);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let launch_args = env::args().collect::<Vec<_>>();
    let initial_launch_requests_widget_quick_add =
        launch_requests_widget_quick_add(launch_args.iter());
    let initial_launch_requests_quick_add =
        initial_launch_requests_widget_quick_add || launch_requests_quick_add(launch_args.iter());
    let initial_launch_opens_quick_capture_link =
        launch_args.iter().any(|arg| is_quick_capture_link(arg));
    let initial_launch_requests_startup = launch_requests_startup(launch_args.iter());

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(
            |app, args, _cwd| match second_instance_request(&args) {
                SecondInstanceRequest::WidgetQuickAdd => show_macos_widget_quick_add_window(app),
                SecondInstanceRequest::QuickAdd => show_quick_add_window(app),
                SecondInstanceRequest::QuickCaptureLink => {}
                SecondInstanceRequest::Main => show_main(app),
            },
        ))
        .plugin(tauri_plugin_deep_link::init())
        .manage(QuickAddPending(Mutex::new(None)))
        .manage(CloseRequestHandled(AtomicBool::new(false)))
        .manage(GlobalQuickAddShortcutState(Mutex::new(None)))
        .manage(MainWindowReveal::default())
        .manage(LocalApiServerState::default())
        .manage(McpServerState::default())
        .manage(FileSyncLeaseState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(if cfg!(feature = "qa-profile") { "Mindwtr QA" } else { "Mindwtr" })
                .args([STARTUP_LAUNCH_CLI_FLAG])
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    let builder = builder
        .menu(|handle| {
            let menu = Menu::default(handle)?;
            if let Some(app_submenu) = menu.items()?.first().and_then(|item| item.as_submenu()) {
                let settings_item =
                    MenuItem::with_id(handle, MENU_SETTINGS_ID, "Settings…", true, Some("Cmd+,"))?;
                app_submenu.insert(&settings_item, 2)?;
            }
            #[cfg(feature = "qa-profile")]
            {
                use tauri::menu::{PredefinedMenuItem, Submenu};
                let go = Submenu::new(handle, "Go", true)?;
                for (id, label, shortcut) in [
                    ("qa:inbox", "Inbox", "Cmd+1"),
                    ("qa:agenda", "Today", "Cmd+2"),
                    ("qa:calendar", "Upcoming", "Cmd+3"),
                    ("qa:next", "Anytime", "Cmd+4"),
                    ("qa:someday", "Someday", "Cmd+5"),
                    ("qa:history", "Logbook", "Cmd+6"),
                    ("qa:trash", "Trash", "Cmd+7"),
                ] {
                    go.append(&MenuItem::with_id(handle, id, label, true, Some(shortcut))?)?;
                }
                go.append(&PredefinedMenuItem::separator(handle)?)?;
                for (id, label, shortcut) in [
                    ("qa:sidebar", "Toggle Sidebar", "Cmd+/"),
                    ("qa:toolbar", "Toggle Toolbar", "Cmd+Alt+T"),
                ] {
                    go.append(&MenuItem::with_id(handle, id, label, true, Some(shortcut))?)?;
                }
                menu.insert(&go, 4)?;
            }
            if let Some(help_submenu) = menu
                .get(HELP_SUBMENU_ID)
                .and_then(|item| item.as_submenu().cloned())
            {
                let docs_item = MenuItem::with_id(
                    handle,
                    MENU_HELP_DOCS_ID,
                    "Mindwtr Help",
                    true,
                    None::<&str>,
                )?;
                let issues_item = MenuItem::with_id(
                    handle,
                    MENU_HELP_ISSUES_ID,
                    "Report an Issue",
                    true,
                    None::<&str>,
                )?;
                help_submenu.append_items(&[&docs_item, &issues_item])?;
                let _ = help_submenu.set_as_help_menu_for_nsapp();
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            #[cfg(feature = "qa-profile")]
            id if id.starts_with("qa:") => {
                show_main(app);
                let _ = app.emit_to("main", "qa-navigation", &id[3..]);
            }
            MENU_SETTINGS_ID => {
                show_main(app);
                let _ = app.emit_to("main", "open-settings", ());
            }
            MENU_HELP_DOCS_ID => {
                let _ = open::that_detached("https://github.com/dongdongbh/Mindwtr#readme");
            }
            MENU_HELP_ISSUES_ID => {
                let _ = open::that_detached("https://github.com/dongdongbh/Mindwtr/issues");
            }
            _ => {}
        });
    builder
        .on_page_load(|webview, payload| {
            let lease_state = webview.app_handle().state::<FileSyncLeaseState>();
            if let Err(error) = release_file_sync_leases_for_page_load(
                &lease_state,
                webview.label(),
                payload.event(),
            ) {
                log::warn!(
                    "Failed to release File Sync leases for reloaded page {}: {error}",
                    webview.label()
                );
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let lease_state = window.app_handle().state::<FileSyncLeaseState>();
                if let Err(error) =
                    release_file_sync_leases_for_window(&lease_state, window.label())
                {
                    log::warn!(
                        "Failed to release File Sync leases for destroyed window {}: {error}",
                        window.label()
                    );
                }
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == QUICK_ADD_WINDOW_LABEL {
                    let _ = hide_quick_add_window_for_app(window.app_handle());
                    return;
                }
                append_native_log_line(
                    window.app_handle(),
                    "Close trace: native main-window close request received",
                );

                crate::window_state::save(window.app_handle());
                window
                    .app_handle()
                    .state::<CloseRequestHandled>()
                    .0
                    .store(false, Ordering::SeqCst);
                let emit_ok = window.emit("close-requested", ()).is_ok();
                append_native_log_line(
                    window.app_handle(),
                    if emit_ok {
                        "Close trace: native close-requested event emitted"
                    } else {
                        "Close trace: native close-requested event emission failed"
                    },
                );
                if !emit_ok {
                    let _ = window.set_skip_taskbar(true);
                    let _ = window.hide();
                } else {
                    let handle = window.app_handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_secs(5));
                        if handle
                            .state::<CloseRequestHandled>()
                            .0
                            .load(Ordering::SeqCst)
                        {
                            return;
                        }
                        append_native_log_line(
                            &handle,
                            "Close trace: native close fallback timed out waiting for acknowledgement",
                        );

                        let reveal = handle.clone();
                        let _ = handle.run_on_main_thread(move || {
                            if let Some(w) = reveal.get_webview_window("main") {
                                if !w.is_visible().unwrap_or(true) {

                                    show_main(&reveal);
                                }
                                let _ = w.set_focus();
                            }
                        });
                    });
                }
            }
        })
        .setup(move |app| {
            let diagnostics_enabled = diagnostics_enabled();
            let plugin_logger = if cfg!(debug_assertions) || diagnostics_enabled {
                let (plugin, _, logger) = tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .split(app.handle())?;
                app.handle().plugin(plugin)?;
                Some(logger)
            } else {
                None
            };
            crate::logging::install_release_check_forwarder(app.handle(), plugin_logger);

            let link_app = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                if event
                    .urls()
                    .iter()
                    .any(|url| is_quick_capture_link(url.as_str()))
                {
                    record_quick_capture_link_opened(&link_app, "running");
                    show_quick_add_window(&link_app);
                } else {
                    show_main(&link_app);
                }
            });
            let _ = RENDERER_RECOVERY_APP.set(app.handle().clone());
            ensure_data_file(&app.handle()).ok();

            let config = read_config(&app.handle());

            autostart::migrate_autostart_entry_if_pending(&app.handle());

            let tray_icon_available = resolve_tray_icon(&app.handle()).is_some();
            let start_hidden =
                should_start_hidden(initial_launch_requests_startup, tray_icon_available);
            if should_suppress_initial_main_reveal(
                start_hidden,
                initial_launch_requests_quick_add,
            ) {

                app.state::<MainWindowReveal>().suppress();
            }
            if start_hidden {

                let _ = crate::platform::apply_macos_activation_policy(&app.handle(), true);
            }

            let handle = app.handle();
            let shortcut_state = app.state::<GlobalQuickAddShortcutState>();
            let default_shortcut = default_global_quick_add_shortcut();
            if let Err(error) =
                apply_global_quick_add_shortcut(&handle, &shortcut_state, Some(default_shortcut))
            {
                log::warn!("Failed to register global quick add shortcut: {error}");
            }

            {
                let main_window_config = app
                    .config()
                    .app
                    .windows
                    .iter()
                    .find(|window| window.label == "main")
                    .cloned()
                    .ok_or("main window config missing")?;

                #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
                let mut main_window_builder =
                    tauri::WebviewWindowBuilder::from_config(app.handle(), &main_window_config)?
                        .enable_clipboard_access();
                #[cfg(target_os = "macos")]
                {
                    main_window_builder = main_window_builder
                        .title_bar_style(tauri::TitleBarStyle::Overlay)
                        .hidden_title(true)
                        .traffic_light_position(tauri::LogicalPosition::new(12.0, 17.0))
                        .title(app.package_info().name.clone())
                        .initialization_script(DESKTOP_SCRIPT);
                }
                let main_window = main_window_builder.visible(false).build()?;
                install_renderer_recovery(&main_window);
                crate::window_state::restore(&main_window);
                reveal_main_window_after_timeout(&app.handle());
            }

            {
                if let Some(ref bookmark) = config.sync_path_bookmark {
                    if let Some(resolved) = resolve_sync_path_bookmark(bookmark) {
                        expand_tauri_fs_scope(&app.handle(), &resolved);
                    }
                }

                if let Some(ref sp) = config.sync_path {
                    let p = PathBuf::from(sp);
                    if p.exists() {
                        expand_tauri_fs_scope(&app.handle(), &p);
                    }
                }
            }

            let handle = app.handle();
            if let Err(error) = create_quick_add_window(&handle) {
                log::warn!("{error}");
            }
            macos_widget::install_macos_widget_capture_listener(&handle);
            let tray_init_result: tauri::Result<()> = (|| {
                let tray_menu =
                    build_tray_menu(handle, "Quick Add", &format!("Show {}", handle.package_info().name), "Quit")?;

                let tray_icon = resolve_tray_icon(handle);

                if let Some(tray_icon) = tray_icon {
                    let mut tray_builder = TrayIconBuilder::with_id("main")
                        .icon(tray_icon)
                        .menu(&tray_menu)
                        .show_menu_on_left_click(false);

                    {
                        tray_builder = tray_builder.icon_as_template(true);
                    }

                    let _ = tray_builder
                        .on_menu_event(move |app, event| match event.id().as_ref() {
                            "quick_add" => {
                                show_quick_add_window(app);
                            }
                            "show" => {
                                show_main(app);
                            }
                            "quit" => {
                                app.exit(0);
                            }
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, event| {
                            if let TrayIconEvent::Click {
                                button,
                                button_state,
                                ..
                            } = event
                            {
                                if button == MouseButton::Left
                                    && button_state == MouseButtonState::Up
                                {
                                    show_main(tray.app_handle());
                                }
                            }
                        })
                        .build(handle)?;
                } else {
                    log::warn!("No tray icon available; skipping tray initialization.");
                }

                Ok(())
            })();

            if let Err(error) = tray_init_result {
                log::warn!("Failed to initialize tray support: {error}");
                if start_hidden {

                    show_main(&handle);
                }
            }

            if initial_launch_requests_quick_add {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_skip_taskbar(true);
                    let _ = window.hide();
                }
                if initial_launch_requests_widget_quick_add {
                    show_macos_widget_quick_add_window(&handle);
                } else {
                    if initial_launch_opens_quick_capture_link {
                        record_quick_capture_link_opened(&handle, "cold");
                    }
                    show_quick_add_window(&handle);
                }
            }

            {
                let local_api_state = app.state::<LocalApiServerState>();
                start_configured_local_api_server(&handle, &local_api_state);
            }

            log::info!(
                "macOS native startup reached after runtime loading extra.releaseCheck=v1.3.0/macos-swift-runtime"
            );

            crate::storage_layout::log_layout_migration();
            let mcp_app = handle.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let state = mcp_app.state::<McpServerState>();
                let local_api = mcp_app.state::<LocalApiServerState>();
                start_configured_mcp_server(&mcp_app, &state, &local_api);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            notify_ui_ready,
            set_window_decorations,
            list_system_fonts,
            get_data,
            read_sync_encryption_trusted_local,
            remove_unreferenced_managed_attachment,
            read_data_json,
            save_data,
            save_task,
            create_data_snapshot,
            list_data_snapshots,
            read_data_snapshot,
            query_tasks,
            search_fts,
            get_data_path_cmd,
            get_db_path_cmd,
            get_sqlite_data_version,
            acknowledge_close_request,
            get_sync_path,
            clear_sync_path,
            set_sync_path,
            test_sync_path,
            get_sync_backend,
            get_sync_configuration_snapshot,
            set_sync_backend,
            get_cloud_config,
            set_cloud_config,
            set_network_proxy,
            cloud_get_json,
            cloud_put_json,
            get_sync_encryption_status,
            get_sync_encryption_key_material,
            set_sync_encryption_key_material,
            clear_sync_encryption_key_material,
            derive_sync_encryption_key,
            mark_sync_encryption_remote_discovered,
            mark_sync_encryption_remote_plaintext,
            restore_sync_encryption_verified_remote,
            mark_sync_encryption_transition_incomplete,
            enable_sync_encryption,
            file_sync_encryption_artifact,
            disable_sync_encryption,
            change_sync_encryption_passphrase,
            provide_sync_encryption_passphrase,
            get_external_calendars,
            set_external_calendars,
            read_external_calendar_file,
            get_macos_calendar_permission_status,
            request_macos_calendar_permission,
            get_macos_calendar_events,
            get_macos_writable_calendars,
            ensure_macos_mindwtr_calendar,
            create_macos_calendar_event,
            update_macos_calendar_event,
            delete_macos_calendar_event,
            get_calendar_sync_entry,
            upsert_calendar_sync_entry,
            delete_calendar_sync_entry,
            get_all_calendar_sync_entries,
            get_managed_data_dir,
            get_device_managed_data_dir,
            import_attachment_file,
            open_path,
            read_sync_file,
            read_sync_file_versioned,
            write_sync_file,
            acquire_file_sync_lease,
            release_file_sync_lease,
            sync_fs_exists,
            sync_fs_create_dir,
            sync_fs_remove_file,
            sync_fs_rename,
            sync_fs_stat,
            sync_fs_reserve_attachment_generation,
            sync_fs_publish_attachment_generation,
            sync_fs_abandon_attachment_generation,
            install_attachment_download,
            set_tray_visible,
            set_tray_tooltip,
            set_tray_labels,
            set_macos_activation_policy,
            append_log_line,
            clear_log_file,
            get_log_file_path,
            consume_quick_add_pending,
            os_version::get_os_major,
            set_global_quick_add_shortcut,
            hide_quick_add_window,
            get_launch_at_startup_enabled,
            set_launch_at_startup_enabled,
            send_replacing_notification,
            get_local_api_server_status,
            set_local_api_server_config,
            get_mcp_server_status,
            set_mcp_server_config,
            link_title::load_public_link_html,
            write_macos_widget_payload,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Reopen { .. }) {
                show_main(app);
                log::info!("macOS Dock reopen handled extra.releaseCheck=v1.3.5/macos-dock-reopen");
            }
            if matches!(event, tauri::RunEvent::Exit) {

                stop_mcp_server(&app.state::<McpServerState>());
                crate::window_state::save(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_requests_startup_matches_flag() {
        assert!(launch_requests_startup(["mindwtr", "--startup"]));
        assert!(launch_requests_startup(["mindwtr", "--STARTUP"]));
        assert!(!launch_requests_startup(["mindwtr"]));
        assert!(!launch_requests_startup(["mindwtr", "--quick-add"]));

        assert!(launch_requests_startup(["mindwtr", "--foo", "--startup"]));
    }

    #[test]
    fn should_start_hidden_requires_both_conditions() {
        assert!(should_start_hidden(true, true));
        assert!(!should_start_hidden(false, true));
        assert!(!should_start_hidden(true, false));
        assert!(!should_start_hidden(false, false));
    }

    #[test]
    fn launch_requests_quick_add_matches_flag() {
        assert!(launch_requests_quick_add(["mindwtr", "--quick-add"]));
        assert!(launch_requests_quick_add(["mindwtr", "--QUICK-ADD"]));
        assert!(!launch_requests_quick_add(["mindwtr"]));
        assert!(!launch_requests_quick_add(["mindwtr", "--foo"]));
    }

    #[test]
    fn quick_capture_link_requests_quick_add() {
        assert!(launch_requests_quick_add(["mindwtr", "mindwtr://capture"]));
        assert!(launch_requests_quick_add(["mindwtr", "mindwtr://capture/"]));
        assert!(launch_requests_quick_add(["mindwtr", "MINDWTR://Capture"]));
        assert!(!launch_requests_quick_add([
            "mindwtr",
            "mindwtr://capture?title=Milk"
        ]));
        assert!(!launch_requests_quick_add([
            "mindwtr",
            "mindwtr://open?task=capture"
        ]));
    }

    #[test]
    fn second_instance_leaves_the_quick_capture_link_to_the_deep_link_handler() {
        let request = |args: &[&str]| {
            second_instance_request(&args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>())
        };
        assert_eq!(
            request(&["mindwtr", "mindwtr://capture"]),
            SecondInstanceRequest::QuickCaptureLink
        );
        assert_eq!(
            request(&["mindwtr", "--quick-add"]),
            SecondInstanceRequest::QuickAdd
        );
        assert_eq!(
            request(&["mindwtr", "--quick-add", "--widget-quick-add"]),
            SecondInstanceRequest::WidgetQuickAdd
        );
        assert_eq!(
            request(&["mindwtr", "mindwtr://open?task=a"]),
            SecondInstanceRequest::Main
        );
    }

    #[test]
    fn launch_requests_widget_quick_add_matches_only_the_widget_marker() {
        assert!(launch_requests_widget_quick_add([
            "mindwtr",
            "--quick-add",
            "--widget-quick-add"
        ]));
        assert!(launch_requests_widget_quick_add([
            "mindwtr",
            "--WIDGET-QUICK-ADD"
        ]));
        assert!(!launch_requests_widget_quick_add([
            "mindwtr",
            "--quick-add"
        ]));
    }

    #[test]
    fn widget_quick_add_launch_suppresses_the_initial_main_window() {
        let args = ["mindwtr", "--quick-add", "--widget-quick-add"];
        let widget_requested = launch_requests_widget_quick_add(args);
        let quick_add_requested = widget_requested || launch_requests_quick_add(args);
        assert!(widget_requested);
        assert!(quick_add_requested);
        assert!(should_suppress_initial_main_reveal(
            false,
            quick_add_requested
        ));
        assert!(!should_suppress_initial_main_reveal(false, false));
    }
}
