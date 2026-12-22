use crate::*;

const QUIT_WATCHDOG_SECONDS: u64 = 5;
const QUICK_ADD_WINDOW_WIDTH: f64 = 620.0;
const QUICK_ADD_WINDOW_HEIGHT: f64 = 420.0;

#[tauri::command]
pub(crate) fn consume_quick_add_pending(
    state: tauri::State<'_, QuickAddPending>,
    target: Option<String>,
) -> bool {
    let requested_target = target.as_deref();
    let Ok(mut pending_target) = state.0.lock() else {
        return false;
    };
    let Some(current_target) = pending_target.as_deref() else {
        return false;
    };
    if requested_target.is_some_and(|target| target != current_target) {
        return false;
    }
    *pending_target = None;
    true
}

#[tauri::command]
pub(crate) fn acknowledge_close_request(
    app: tauri::AppHandle,
    state: tauri::State<'_, CloseRequestHandled>,
) {
    crate::logging::append_native_log_line(
        &app,
        "Close trace: acknowledge_close_request command invoked",
    );
    state.0.store(true, Ordering::SeqCst);
}

fn is_function_key_code(code: tauri_plugin_global_shortcut::Code) -> bool {
    use tauri_plugin_global_shortcut::Code;
    matches!(
        code,
        Code::F1
            | Code::F2
            | Code::F3
            | Code::F4
            | Code::F5
            | Code::F6
            | Code::F7
            | Code::F8
            | Code::F9
            | Code::F10
            | Code::F11
            | Code::F12
            | Code::F13
            | Code::F14
            | Code::F15
            | Code::F16
            | Code::F17
            | Code::F18
            | Code::F19
            | Code::F20
            | Code::F21
            | Code::F22
            | Code::F23
            | Code::F24
    )
}

fn normalize_global_quick_add_shortcut(shortcut: Option<&str>) -> Result<Option<String>, String> {
    let trimmed = shortcut.map(str::trim).unwrap_or("");
    if trimmed.is_empty() {
        return Ok(Some(default_global_quick_add_shortcut().to_string()));
    }

    if trimmed.eq_ignore_ascii_case(GLOBAL_QUICK_ADD_SHORTCUT_DISABLED) {
        return Ok(None);
    }

    if is_preset_global_quick_add_shortcut(trimmed) {
        return Ok(Some(trimmed.to_string()));
    }

    let parsed = trimmed
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .map_err(|_| "Unsupported quick add shortcut".to_string())?;
    let has_primary_modifier = parsed.mods.intersects(
        tauri_plugin_global_shortcut::Modifiers::CONTROL
            | tauri_plugin_global_shortcut::Modifiers::ALT
            | tauri_plugin_global_shortcut::Modifiers::SUPER
            | tauri_plugin_global_shortcut::Modifiers::META,
    );
    if !has_primary_modifier && !is_function_key_code(parsed.key) {
        return Err("Unsupported quick add shortcut".to_string());
    }

    Ok(Some(trimmed.to_string()))
}

fn should_trigger_global_quick_add(state: tauri_plugin_global_shortcut::ShortcutState) -> bool {
    state == tauri_plugin_global_shortcut::ShortcutState::Pressed
}

pub(crate) fn apply_global_quick_add_shortcut(
    app: &tauri::AppHandle,
    state: &tauri::State<'_, GlobalQuickAddShortcutState>,
    shortcut: Option<&str>,
) -> Result<String, String> {
    let normalized = normalize_global_quick_add_shortcut(shortcut)?;
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "Shortcut state lock poisoned".to_string())?;

    replace_registered_shortcut(
        &mut guard,
        normalized,
        |next_shortcut| {
            app.global_shortcut()
                .on_shortcut(next_shortcut, move |app, _shortcut, event| {
                    if should_trigger_global_quick_add(event.state()) {
                        show_quick_add_window(app);
                    }
                })
                .map_err(|error| format!("Failed to register global quick add shortcut: {error}"))
        },
        |existing| {
            if let Err(error) = app.global_shortcut().unregister(existing) {
                log::warn!("Failed to unregister existing quick add shortcut: {error}");
            }
        },
    )?;
    Ok(guard
        .clone()
        .unwrap_or_else(|| GLOBAL_QUICK_ADD_SHORTCUT_DISABLED.to_string()))
}

fn is_preset_global_quick_add_shortcut(shortcut: &str) -> bool {
    [
        GLOBAL_QUICK_ADD_SHORTCUT_DEFAULT,
        GLOBAL_QUICK_ADD_SHORTCUT_ALTERNATE_N,
        GLOBAL_QUICK_ADD_SHORTCUT_ALTERNATE_Q,
        GLOBAL_QUICK_ADD_SHORTCUT_LEGACY,
    ]
    .contains(&shortcut)
}

fn custom_shortcut_shape(shortcut: &str) -> Option<(usize, &'static str)> {
    use tauri_plugin_global_shortcut::{Code, Modifiers};
    let trimmed = shortcut.trim();
    if is_preset_global_quick_add_shortcut(trimmed) {
        return None;
    }
    let parsed = trimmed
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .ok()?;
    let modifiers = [
        Modifiers::CONTROL,
        Modifiers::ALT,
        Modifiers::SHIFT,
        Modifiers::SUPER | Modifiers::META,
    ]
    .iter()
    .filter(|modifier| parsed.mods.intersects(**modifier))
    .count();
    let code_name = parsed.key.to_string();
    let class = if code_name.starts_with("Key") {
        "letter"
    } else if code_name.starts_with("Digit") {
        "digit"
    } else if is_function_key_code(parsed.key) {
        "function"
    } else if matches!(
        parsed.key,
        Code::Minus
            | Code::Equal
            | Code::BracketLeft
            | Code::BracketRight
            | Code::Backslash
            | Code::Semicolon
            | Code::Quote
            | Code::Backquote
            | Code::Comma
            | Code::Period
            | Code::Slash
    ) {
        "punctuation"
    } else {
        "named"
    };
    Some((modifiers, class))
}

fn kept_shortcut_kind(shortcut: &str) -> &'static str {
    if shortcut.eq_ignore_ascii_case(GLOBAL_QUICK_ADD_SHORTCUT_DISABLED) {
        "disabled"
    } else if is_preset_global_quick_add_shortcut(shortcut) {
        "preset"
    } else {
        "custom"
    }
}

fn replace_registered_shortcut(
    current: &mut Option<String>,
    next: Option<String>,
    mut register: impl FnMut(&str) -> Result<(), String>,
    mut unregister: impl FnMut(&str),
) -> Result<(), String> {
    if *current == next {
        return Ok(());
    }
    if let Some(existing) = current.as_deref() {
        unregister(existing);
    }
    if let Some(next_shortcut) = next.as_deref() {
        if let Err(error) = register(next_shortcut) {
            *current = current.take().filter(|previous| register(previous).is_ok());
            return Err(error);
        }
    }
    *current = next;
    Ok(())
}

#[tauri::command]
pub(crate) fn set_global_quick_add_shortcut(
    app: tauri::AppHandle,
    state: tauri::State<'_, GlobalQuickAddShortcutState>,
    shortcut: Option<String>,
) -> Result<GlobalQuickAddShortcutApplyResult, String> {

    let applied = apply_global_quick_add_shortcut(&app, &state, shortcut.as_deref());
    if let Some((modifiers, class)) = shortcut.as_deref().and_then(custom_shortcut_shape) {
        let outcome = if applied.is_ok() {
            "registered"
        } else {
            "refused"
        };
        let os = std::env::consts::OS;
        log::info!("Custom global quick add shortcut applied extra.releaseCheck=v1.4.0/global-shortcut-custom outcome={outcome} os={os} modifiers={modifiers} class={class}");
    }
    match applied {
        Ok(applied) => Ok(GlobalQuickAddShortcutApplyResult {
            shortcut: applied,
            warning: None,
        }),
        Err(_) => {
            let kept = state
                .0
                .lock()
                .map_err(|_| "Shortcut state lock poisoned".to_string())?
                .clone()
                .unwrap_or_else(|| GLOBAL_QUICK_ADD_SHORTCUT_DISABLED.to_string());
            let kept_kind = kept_shortcut_kind(&kept);
            log::warn!("Global quick add shortcut kept the previous one extra.releaseCheck=v1.4.0/global-shortcut-keep-previous kept={kept_kind}");
            Ok(GlobalQuickAddShortcutApplyResult {
                shortcut: kept,
                warning: Some(
                    "Mindwtr could not use that shortcut. The system or another app may already use it."
                        .to_string(),
                ),
            })
        }
    }
}

#[tauri::command]
pub(crate) fn quit_app(app: tauri::AppHandle) {
    crate::logging::append_native_log_line(
        &app,
        "Close trace: quit_app command invoked, calling app.exit(0)",
    );
    app.exit(0);

    let watchdog_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(QUIT_WATCHDOG_SECONDS));
        crate::logging::append_native_log_line(
            &watchdog_app,
            "Close trace: still running after app.exit(0); the exit did not terminate the process",
        );
    });
}

pub(crate) fn build_tray_menu(
    app: &tauri::AppHandle,
    quick_add: &str,
    show: &str,
    quit: &str,
) -> tauri::Result<Menu<tauri::Wry>> {
    let quick_add_item = MenuItem::with_id(app, "quick_add", quick_add, true, None::<&str>)?;
    let show_item = MenuItem::with_id(app, "show", show, true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", quit, true, None::<&str>)?;
    Menu::with_items(app, &[&quick_add_item, &show_item, &quit_item])
}

#[tauri::command]
pub(crate) fn set_tray_labels(
    app: tauri::AppHandle,
    quick_add: String,
    show: String,
    quit: String,
) -> Result<(), String> {
    let Some(tray) = app.tray_by_id("main") else {
        return Ok(());
    };
    let menu = build_tray_menu(&app, &quick_add, &show, &quit)
        .map_err(|e| e.to_string())?;
    tray.set_menu(Some(menu)).map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn set_tray_visible(app: tauri::AppHandle, visible: bool) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_visible(visible).map_err(|e| e.to_string())
    } else {
        log::warn!("set_tray_visible called but no tray icon exists");
        Ok(())
    }
}

#[tauri::command]
pub(crate) fn set_tray_tooltip(
    app: tauri::AppHandle,
    tooltip: Option<String>,
) -> Result<(), String> {
    {
        let Some(tray) = app.tray_by_id("main") else {
            return Ok(());
        };
        tray.set_tooltip(tooltip.as_deref())
            .map_err(|e| e.to_string())
    }
}

const MAIN_WINDOW_REVEAL_TIMEOUT_SECONDS: u64 = 4;

#[derive(Default)]
pub(crate) struct MainWindowReveal {
    suppressed: AtomicBool,
    shown: AtomicBool,
}

impl MainWindowReveal {
    pub(crate) fn suppress(&self) {
        self.suppressed.store(true, Ordering::SeqCst);
    }
}

pub(crate) fn reveal_main_window(app: &tauri::AppHandle) {
    let state = app.state::<MainWindowReveal>();
    if state.suppressed.load(Ordering::SeqCst) {
        return;
    }
    if state.shown.swap(true, Ordering::SeqCst) {
        return;
    }
    show_main(app);
}

#[tauri::command]
pub(crate) fn notify_ui_ready(app: tauri::AppHandle) {
    reveal_main_window(&app);
}

pub(crate) fn reveal_main_window_after_timeout(app: &tauri::AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(MAIN_WINDOW_REVEAL_TIMEOUT_SECONDS));
        let _ = handle
            .clone()
            .run_on_main_thread(move || reveal_main_window(&handle));
    });
}

pub(crate) fn nudge_wayland_csd_after_show(_window: &tauri::WebviewWindow) {}

pub(crate) fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = crate::platform::apply_macos_activation_policy(app, false);
        let _ = window.set_skip_taskbar(false);
        let _ = window.unminimize();
        let _ = window.show();
        nudge_wayland_csd_after_show(&window);
        let _ = window.set_focus();
    }
}

pub(crate) fn show_main_and_emit(app: &tauri::AppHandle) {
    show_main(app);
    if let Ok(mut pending_target) = app.state::<QuickAddPending>().0.lock() {
        *pending_target = Some(QUICK_ADD_TARGET_MAIN.to_string());
    }
    let payload = QuickAddEventPayload {
        target: QUICK_ADD_TARGET_MAIN.to_string(),
    };
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("quick-add", payload);
    } else {
        let _ = app.emit("quick-add", payload);
    }
}

fn convert_quick_add_window_to_panel(window: &tauri::WebviewWindow) {
    let converted = window
        .ns_window()
        .ok()
        .is_some_and(|ns_window| unsafe { mindwtr_macos_make_quick_add_panel(ns_window) });
    if !converted {
        log::warn!(
            "Quick add window could not become a non-activating panel; \
             falling back to the activating focus path."
        );
    }
}

fn present_quick_add_panel(window: &tauri::WebviewWindow) -> bool {
    window
        .ns_window()
        .ok()
        .is_some_and(|ns_window| unsafe { mindwtr_macos_present_quick_add_panel(ns_window) })
}

fn quick_add_show_needs_focus_call(os: &str, panel_presented: bool) -> bool {
    !(os == "macos" && panel_presented)
}

fn focus_quick_add_window(window: &tauri::WebviewWindow) {
    let _ = window.set_focus();
}

#[derive(Debug, PartialEq, Eq)]
struct WindowChrome {
    decorations: bool,
    title_bar_contents_hidden: bool,
}

fn window_chrome_for(os: &str, decorations_enabled: bool) -> WindowChrome {
    if os == "macos" {
        return WindowChrome {
            decorations: true,
            title_bar_contents_hidden: !decorations_enabled,
        };
    }
    WindowChrome {
        decorations: decorations_enabled,
        title_bar_contents_hidden: false,
    }
}

fn set_title_bar_contents_hidden(window: &tauri::WebviewWindow, hidden: bool) {
    let applied = window.ns_window().ok().is_some_and(|ns_window| unsafe {
        mindwtr_macos_set_title_bar_contents_hidden(ns_window, hidden)
    });
    if !applied {
        log::warn!("Could not change the macOS title bar buttons");
    }
}

#[tauri::command]
pub(crate) fn set_window_decorations(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    let chrome = window_chrome_for(std::env::consts::OS, enabled);
    window
        .set_decorations(chrome.decorations)
        .map_err(|error| format!("Failed to set window decorations: {error}"))?;
    set_title_bar_contents_hidden(&window, chrome.title_bar_contents_hidden);
    Ok(())
}

pub(crate) fn create_quick_add_window(app: &tauri::AppHandle) -> Result<(), String> {
    if app.get_webview_window(QUICK_ADD_WINDOW_LABEL).is_some() {
        return Ok(());
    }

    #[cfg_attr(not(feature = "qa-profile"), allow(unused_mut))]
    let mut builder = tauri::WebviewWindowBuilder::new(
        app,
        QUICK_ADD_WINDOW_LABEL,
        tauri::WebviewUrl::App(QUICK_ADD_WINDOW_URL.into()),
    );

    #[cfg(all(target_os = "macos", feature = "qa-profile"))]
    {
        builder = builder.initialization_script("window.__MINDWTR_QA_DESKTOP__ = true;");
    }
    builder
        .title("Quick Add")
        .inner_size(QUICK_ADD_WINDOW_WIDTH, QUICK_ADD_WINDOW_HEIGHT)
        .resizable(false)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()
        .map(|window| {
            crate::install_renderer_recovery(&window);
            convert_quick_add_window_to_panel(&window);
        })
        .map_err(|error| format!("Failed to create quick add window: {error}"))
}

fn quick_add_window_physical_size(scale_factor: f64) -> tauri::PhysicalSize<u32> {
    tauri::LogicalSize::new(QUICK_ADD_WINDOW_WIDTH, QUICK_ADD_WINDOW_HEIGHT)
        .to_physical(scale_factor)
}

fn quick_add_window_position(
    work_area: &tauri::PhysicalRect<i32, u32>,
    window_size: &tauri::PhysicalSize<u32>,
) -> tauri::PhysicalPosition<i32> {
    let x_offset = work_area.size.width.saturating_sub(window_size.width) / 2;
    let y_offset = work_area.size.height.saturating_sub(window_size.height) / 3;
    tauri::PhysicalPosition::new(
        work_area.position.x + x_offset as i32,
        work_area.position.y + y_offset as i32,
    )
}

fn quick_add_target_monitor(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Option<tauri::Monitor> {
    app.cursor_position()
        .ok()
        .and_then(|position| {
            app.monitor_from_point(position.x, position.y)
                .ok()
                .flatten()
        })
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
}

fn place_quick_add_window(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let Some(monitor) = quick_add_target_monitor(app, window) else {
        if let Err(error) = window.center() {
            log::warn!("Failed to center quick add window: {error}");
        }
        return;
    };
    let window_size = quick_add_window_physical_size(monitor.scale_factor());
    let position = quick_add_window_position(monitor.work_area(), &window_size);
    if let Err(error) = window.set_position(position) {
        log::warn!("Failed to position quick add window: {error}");
    }
}

pub(crate) fn hide_quick_add_window_for_app(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(QUICK_ADD_WINDOW_LABEL) {
        window
            .hide()
            .map_err(|error| format!("Failed to hide quick add window: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn hide_quick_add_window(app: tauri::AppHandle) -> Result<(), String> {
    hide_quick_add_window_for_app(&app)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum QuickAddRequestSource {
    Standard,
    MacosWidget,
}

fn quick_add_unavailable_reveals_main(source: QuickAddRequestSource) -> bool {
    source == QuickAddRequestSource::Standard
}

fn quick_add_requires_nonactivating_panel(source: QuickAddRequestSource, os: &str) -> bool {
    source == QuickAddRequestSource::MacosWidget && os == "macos"
}

fn show_quick_add_window_for_source(app: &tauri::AppHandle, source: QuickAddRequestSource) {
    if let Ok(mut pending_target) = app.state::<QuickAddPending>().0.lock() {
        *pending_target = Some(QUICK_ADD_TARGET_WINDOW.to_string());
    }

    if let Some(window) = app.get_webview_window(QUICK_ADD_WINDOW_LABEL) {
        let _ = window.set_skip_taskbar(true);
        let _ = window.unminimize();
        place_quick_add_window(app, &window);
        let _ = window.show();
        let panel_presented = present_quick_add_panel(&window);
        if quick_add_requires_nonactivating_panel(source, std::env::consts::OS) && !panel_presented
        {
            let _ = window.hide();
            log::warn!(
                "macOS widget capture could not present the non-activating quick add panel; \
                 keeping the main window hidden"
            );
            return;
        }
        if quick_add_show_needs_focus_call(std::env::consts::OS, panel_presented) {
            focus_quick_add_window(&window);
        }
        let payload = QuickAddEventPayload {
            target: QUICK_ADD_TARGET_WINDOW.to_string(),
        };
        let _ = window.emit("quick-add", payload);
        return;
    }

    if quick_add_unavailable_reveals_main(source) {
        log::warn!("Quick add window unavailable; falling back to the main window.");
        show_main_and_emit(app);
    } else {
        log::warn!(
            "macOS widget capture could not find the quick add panel; keeping the main window hidden"
        );
    }
}

pub(crate) fn show_quick_add_window(app: &tauri::AppHandle) {
    show_quick_add_window_for_source(app, QuickAddRequestSource::Standard);
}

pub(crate) fn show_macos_widget_quick_add_window(app: &tauri::AppHandle) {
    show_quick_add_window_for_source(app, QuickAddRequestSource::MacosWidget);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_hides_title_bar_contents_instead_of_removing_decorations() {
        assert_eq!(
            window_chrome_for("macos", false),
            WindowChrome {
                decorations: true,
                title_bar_contents_hidden: true,
            }
        );
        assert_eq!(
            window_chrome_for("macos", true),
            WindowChrome {
                decorations: true,
                title_bar_contents_hidden: false,
            }
        );
    }

    #[test]
    fn quick_add_position_sits_in_upper_third_of_monitor_work_area() {
        let work_area = tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(100, -20),
            size: tauri::PhysicalSize::new(1200, 800),
        };
        let window_size = tauri::PhysicalSize::new(620, 420);

        assert_eq!(
            quick_add_window_position(&work_area, &window_size),
            tauri::PhysicalPosition::new(390, 106)
        );
    }

    #[test]
    fn quick_add_position_clamps_to_work_area_when_window_is_larger() {
        let work_area = tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(-1280, 0),
            size: tauri::PhysicalSize::new(500, 300),
        };
        let window_size = tauri::PhysicalSize::new(620, 420);

        assert_eq!(
            quick_add_window_position(&work_area, &window_size),
            tauri::PhysicalPosition::new(-1280, 0)
        );
    }

    #[test]
    fn quick_add_window_physical_size_uses_monitor_scale_factor() {
        assert_eq!(
            quick_add_window_physical_size(2.0),
            tauri::PhysicalSize::new(1240, 840)
        );
    }

    #[test]
    fn macos_panel_show_skips_the_activating_focus_call() {
        assert!(!quick_add_show_needs_focus_call("macos", true));

        assert!(quick_add_show_needs_focus_call("macos", false));
    }

    #[test]
    fn macos_widget_capture_requires_panel_and_never_reveals_main() {
        assert!(quick_add_requires_nonactivating_panel(
            QuickAddRequestSource::MacosWidget,
            "macos"
        ));
        assert!(!quick_add_unavailable_reveals_main(
            QuickAddRequestSource::MacosWidget
        ));
        assert!(quick_add_unavailable_reveals_main(
            QuickAddRequestSource::Standard
        ));
    }

    #[test]
    fn custom_shortcut_shape_reports_only_modifier_count_and_key_class() {
        assert_eq!(custom_shortcut_shape("Shift+Super+K"), Some((2, "letter")));
        assert_eq!(
            custom_shortcut_shape("Control+Alt+Shift+7"),
            Some((3, "digit"))
        );
        assert_eq!(custom_shortcut_shape("F13"), Some((0, "function")));
        assert_eq!(custom_shortcut_shape("Alt+Space"), Some((1, "named")));
        assert_eq!(
            custom_shortcut_shape("Control+Alt+Minus"),
            Some((2, "punctuation"))
        );
        assert_eq!(custom_shortcut_shape("Control+Alt+M"), None);
        assert_eq!(custom_shortcut_shape("CommandOrControl+Shift+A"), None);
        assert_eq!(custom_shortcut_shape("disabled"), None);
        assert_eq!(custom_shortcut_shape(""), None);
    }

    #[test]
    fn kept_shortcut_kind_hides_custom_combinations() {
        assert_eq!(kept_shortcut_kind("disabled"), "disabled");
        assert_eq!(kept_shortcut_kind("Control+Alt+N"), "preset");
        assert_eq!(kept_shortcut_kind("Shift+Super+K"), "custom");
    }

    #[test]
    fn failed_shortcut_registration_keeps_the_previous_shortcut_registered() {
        let mut current = Some("Control+Alt+M".to_string());
        let mut registered = vec!["Control+Alt+M".to_string()];
        let result = {
            let registered = std::cell::RefCell::new(&mut registered);
            replace_registered_shortcut(
                &mut current,
                Some("Super+Space".to_string()),
                |shortcut| {
                    if shortcut == "Super+Space" {
                        return Err("taken".to_string());
                    }
                    registered.borrow_mut().push(shortcut.to_string());
                    Ok(())
                },
                |shortcut| registered.borrow_mut().retain(|value| value != shortcut),
            )
        };
        assert!(result.is_err());
        assert_eq!(current.as_deref(), Some("Control+Alt+M"));
        assert_eq!(registered, vec!["Control+Alt+M".to_string()]);
    }

    #[test]
    fn failed_shortcut_restore_leaves_no_stale_shortcut_state() {
        let mut current = Some("Control+Alt+M".to_string());
        let result = replace_registered_shortcut(
            &mut current,
            Some("Super+Space".to_string()),
            |_| Err("taken".to_string()),
            |_| {},
        );
        assert!(result.is_err());
        assert_eq!(current, None);
    }

    #[test]
    fn shortcut_replacement_swaps_the_registered_shortcut() {
        let mut current = Some("Control+Alt+M".to_string());
        let mut calls = Vec::new();
        let result = {
            let calls = std::cell::RefCell::new(&mut calls);
            replace_registered_shortcut(
                &mut current,
                Some("Super+Space".to_string()),
                |shortcut| {
                    calls.borrow_mut().push(format!("register {shortcut}"));
                    Ok(())
                },
                |shortcut| calls.borrow_mut().push(format!("unregister {shortcut}")),
            )
        };
        assert!(result.is_ok());
        assert_eq!(current.as_deref(), Some("Super+Space"));
        assert_eq!(
            calls,
            vec![
                "unregister Control+Alt+M".to_string(),
                "register Super+Space".to_string()
            ]
        );
    }

    #[test]
    fn normalizes_preset_and_custom_global_quick_add_shortcuts() {
        assert_eq!(
            normalize_global_quick_add_shortcut(Some("disabled")).unwrap(),
            None
        );
        assert_eq!(
            normalize_global_quick_add_shortcut(Some("Control+Alt+M")).unwrap(),
            Some("Control+Alt+M".to_string())
        );
        assert_eq!(
            normalize_global_quick_add_shortcut(Some("Super+Shift+Space")).unwrap(),
            Some("Super+Shift+Space".to_string())
        );
        assert_eq!(
            normalize_global_quick_add_shortcut(Some("Alt+Space")).unwrap(),
            Some("Alt+Space".to_string())
        );
        assert_eq!(
            normalize_global_quick_add_shortcut(Some("F13")).unwrap(),
            Some("F13".to_string())
        );
        assert!(normalize_global_quick_add_shortcut(Some("A")).is_err());
        assert!(normalize_global_quick_add_shortcut(Some("Shift+A")).is_err());
        assert!(normalize_global_quick_add_shortcut(Some("bad-value")).is_err());
    }

    #[test]
    fn global_quick_add_triggers_only_on_press() {
        assert!(should_trigger_global_quick_add(
            tauri_plugin_global_shortcut::ShortcutState::Pressed
        ));
        assert!(!should_trigger_global_quick_add(
            tauri_plugin_global_shortcut::ShortcutState::Released
        ));
    }
}
