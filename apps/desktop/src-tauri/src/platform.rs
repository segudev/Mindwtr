use crate::*;
use std::path::Component;

fn ensure_local_attachment_path(path: &str) -> Result<(), String> {
    let normalized = path.replace('\\', "/");
    let windows_path = normalized
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphabetic)
        && normalized.as_bytes().get(1) == Some(&b':')
        && normalized.as_bytes().get(2) == Some(&b'/');
    let invalid_windows_component = windows_path
        && normalized[3..].split('/').any(|part| {
            let base = part
                .split('.')
                .next()
                .unwrap_or_default()
                .trim_end_matches(' ')
                .to_ascii_lowercase();
            let reserved = matches!(
                base.as_str(),
                "con" | "prn" | "aux" | "nul" | "clock$" | "conin$" | "conout$"
            ) || ["com", "lpt"].iter().any(|prefix| {
                base.strip_prefix(prefix).is_some_and(|suffix| {
                    matches!(
                        suffix,
                        "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                    )
                })
            });
            part.contains(':')
                || (!matches!(part, "." | "..") && (part.ends_with('.') || part.ends_with(' ')))
                || reserved
        });
    if normalized.starts_with("//")
        || path.starts_with('\\')
        || path.chars().any(|character| character.is_ascii_control())
        || invalid_windows_component
    {
        return Err("Only local file paths can be opened.".to_string());
    }
    Ok(())
}

fn strip_file_scheme(raw: &str) -> Result<String, String> {
    let path = if raw.to_ascii_lowercase().starts_with("file:") {
        if !raw.to_ascii_lowercase().starts_with("file://") {
            return Err("Only local file paths can be opened.".to_string());
        }
        ensure_local_attachment_path(
            &raw[7..]
                .to_ascii_lowercase()
                .replace("%2f", "/")
                .replace("%5c", "\\"),
        )?;
        let url = reqwest::Url::parse(raw)
            .map_err(|_| "Only local file paths can be opened.".to_string())?;
        if url.host_str().is_some() {
            return Err("Only local file paths can be opened.".to_string());
        }
        url.to_file_path()
            .map_err(|_| "Only local file paths can be opened.".to_string())?
            .into_os_string()
            .into_string()
            .map_err(|_| "Only local file paths can be opened.".to_string())?
    } else {
        raw.to_string()
    };
    ensure_local_attachment_path(&path)?;
    Ok(path)
}

const RELOCATED_MANAGED_DIR_NAMES: &[&str] = &["attachments", "audio-captures"];

fn rehomed_managed_path(candidate: &Path, managed_attachments_dir: &Path) -> Option<PathBuf> {
    let managed_data_dir = managed_attachments_dir.parent()?;
    let rest = candidate.strip_prefix(managed_data_dir.parent()?).ok()?;
    let mut components = rest.components();
    let dir_name = match components.next()? {
        Component::Normal(name) => name.to_str()?,
        _ => return None,
    };
    if !RELOCATED_MANAGED_DIR_NAMES.contains(&dir_name) {
        return None;
    }
    let mut rehomed = managed_data_dir.join(dir_name);
    let mut has_tail = false;
    for component in components {
        match component {
            Component::Normal(name) => rehomed.push(name),
            _ => return None,
        }
        has_tail = true;
    }
    (has_tail && rehomed != candidate).then_some(rehomed)
}

pub(crate) fn normalize_open_path(
    raw: &str,
    managed_attachments_dir: Option<&Path>,
    attachment_id: Option<&str>,
) -> Result<PathBuf, String> {
    normalize_open_path_with(raw, managed_attachments_dir, attachment_id, |path| {
        path.canonicalize()
    })
}

fn normalize_open_path_with(
    raw: &str,
    managed_attachments_dir: Option<&Path>,
    attachment_id: Option<&str>,
    canonicalize: impl Fn(&Path) -> std::io::Result<PathBuf>,
) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Path is empty".to_string());
    }
    let without_file_scheme = strip_file_scheme(trimmed)?;
    let candidate = PathBuf::from(without_file_scheme);
    if !candidate.is_absolute() {
        return Err("Only absolute local file paths can be opened.".to_string());
    }
    if let Ok(resolved) = canonicalize(&candidate) {
        return require_local_resolved_path(resolved);
    }

    if let Some(resolved) = managed_attachments_dir
        .and_then(|dir| rehomed_managed_path(&candidate, dir))
        .and_then(|rehomed| canonicalize(&rehomed).ok())
    {
        return require_local_resolved_path(resolved);
    }
    let file_name_matches_attachment = candidate.file_name().is_some_and(|name| {
        attachment_id.is_some_and(|attachment_id| {
            let name = name.to_string_lossy();
            name == attachment_id
                || name
                    .strip_prefix(attachment_id)
                    .is_some_and(|suffix| suffix.starts_with('.'))
        })
    });
    file_name_matches_attachment
        .then_some(())
        .and(managed_attachments_dir)
        .zip(candidate.file_name())
        .map(|(dir, name)| dir.join(name))
        .and_then(|fallback| canonicalize(&fallback).ok())
        .ok_or_else(|| {
            format!(
                "File does not exist or cannot be accessed: {}",
                candidate.display()
            )
        })
        .and_then(require_local_resolved_path)
}

fn require_local_resolved_path(path: PathBuf) -> Result<PathBuf, String> {
    Ok(path)
}

const ATTACHMENT_DOCUMENT_EXTENSIONS: &[&str] = &[
    "pdf", "txt", "md", "markdown", "rst", "csv", "tsv", "log", "json", "yaml", "yml", "toml",
    "ini", "cfg", "conf", "xml", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods",
    "odp", "odg", "pages", "numbers", "key", "epub", "mobi", "png", "jpg", "jpeg", "gif", "webp",
    "bmp", "ico", "tif", "tiff", "heic", "heif", "avif", "m4a", "aac", "mp3", "wav", "caf", "ogg",
    "oga", "flac", "webm", "mp4", "m4v", "mov", "avi", "mkv", "mpg", "mpeg", "3gp", "3gpp", "zip",
    "gz", "bz2", "xz", "7z", "rar", "tar", "ics", "vcf",
];
const ATTACHMENT_BUNDLE_EXTENSIONS: &[&str] = &[
    "app",
    "bundle",
    "workflow",
    "scptd",
    "kext",
    "plugin",
    "prefpane",
    "framework",
    "component",
    "service",
    "action",
    "qlgenerator",
    "mdimporter",
    "saver",
    "appex",
    "xpc",
];

fn attachment_bundle_path(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| {
            ATTACHMENT_BUNDLE_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str())
        })
        || path
            .file_name()
            .is_some_and(|name| name.to_string_lossy().contains(".{"))
}

fn path_is_openable(path: &Path) -> Result<bool, String> {
    let metadata =
        fs::metadata(path).map_err(|_| "Path does not exist or cannot be opened.".to_string())?;
    if metadata.is_dir() {
        return Ok(!attachment_bundle_path(path));
    }
    if !metadata.is_file() {
        return Err("Only local files and folders can be opened.".to_string());
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !ATTACHMENT_DOCUMENT_EXTENSIONS.contains(&extension.as_str()) {
        return Ok(false);
    }
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 != 0 {
            return Ok(false);
        }
    }
    let mut file = fs::File::open(path).map_err(|_| "File cannot be read safely.".to_string())?;
    let mut header = [0u8; 512];
    let length = file
        .read(&mut header)
        .map_err(|_| "File cannot be read safely.".to_string())?;
    let header = &header[..length];
    let blocked = header.starts_with(b"MZ")
        || header.starts_with(b"\x7fELF")
        || header.starts_with(b"#!")
        || header.starts_with(b"\xef\xbb\xbf#!")
        || header
            .windows(b"[Desktop Entry]".len())
            .any(|part| part == b"[Desktop Entry]")
        || [
            [0xfe, 0xed, 0xfa, 0xce],
            [0xfe, 0xed, 0xfa, 0xcf],
            [0xce, 0xfa, 0xed, 0xfe],
            [0xcf, 0xfa, 0xed, 0xfe],
            [0xca, 0xfe, 0xba, 0xbe],
            [0xbe, 0xba, 0xfe, 0xca],
            [0xca, 0xfe, 0xba, 0xbf],
            [0xbf, 0xba, 0xfe, 0xca],
            [0x4c, 0x00, 0x00, 0x00],
        ]
        .iter()
        .any(|signature| header.starts_with(signature));
    Ok(!blocked)
}

fn open_local_attachment(
    path: &Path,
    opener: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<bool, String> {
    let openable = path_is_openable(path)?;
    let mut target = path;
    if !openable {
        loop {
            target = target
                .parent()
                .ok_or_else(|| "The attachment folder cannot be opened.".to_string())?;
            if !attachment_bundle_path(target) {
                break;
            }
        }
    }
    opener(target).map_err(|_| "Path does not exist or cannot be opened.".to_string())?;
    let outcome = if openable {
        "opened-local"
    } else {
        "revealed-folder"
    };
    log::info!("Attachment launch policy applied extra.releaseCheck=v1.3.9/attachment-open-policy outcome={outcome}");
    Ok(true)
}

fn parse_macos_eventkit_json(raw: *mut c_char) -> Result<Value, String> {
    if raw.is_null() {
        return Err("EventKit bridge returned null output".to_string());
    }

    let text = unsafe { CStr::from_ptr(raw) }
        .to_string_lossy()
        .into_owned();
    unsafe { mindwtr_macos_calendar_free_string(raw) };
    serde_json::from_str::<Value>(&text)
        .map_err(|error| format!("Failed to parse EventKit bridge output: {error}"))
}

#[tauri::command(async)]
pub(crate) fn get_macos_calendar_permission_status() -> Result<String, String> {
    {
        let value =
            parse_macos_eventkit_json(unsafe { mindwtr_macos_calendar_permission_status_json() })?;
        let status = value
            .get("status")
            .and_then(|item| item.as_str())
            .unwrap_or("denied");
        return Ok(status.to_string());
    }
}

#[tauri::command]
pub(crate) async fn request_macos_calendar_permission() -> Result<String, String> {
    {
        let value = tauri::async_runtime::spawn_blocking(|| {
            parse_macos_eventkit_json(unsafe { mindwtr_macos_calendar_request_permission_json() })
        })
        .await
        .map_err(|error| format!("EventKit permission request task failed: {error}"))??;
        let status = value
            .get("status")
            .and_then(|item| item.as_str())
            .unwrap_or("denied");
        return Ok(status.to_string());
    }
}

#[tauri::command(async)]
pub(crate) fn get_macos_calendar_events(
    range_start: String,
    range_end: String,
) -> Result<MacOsCalendarReadResult, String> {
    {
        let start = CString::new(range_start.as_str())
            .map_err(|error| format!("Invalid calendar range start: {error}"))?;
        let end = CString::new(range_end.as_str())
            .map_err(|error| format!("Invalid calendar range end: {error}"))?;
        let value = parse_macos_eventkit_json(unsafe {
            mindwtr_macos_calendar_events_json(start.as_ptr(), end.as_ptr())
        })?;
        let parsed = serde_json::from_value::<MacOsCalendarReadResult>(value)
            .map_err(|error| format!("Failed to decode EventKit payload: {error}"))?;
        return Ok(parsed);
    }
}

#[tauri::command(async)]
pub(crate) fn get_macos_writable_calendars() -> Result<Vec<MacOsCalendarPushTarget>, String> {
    {
        let value = parse_macos_eventkit_json(unsafe { mindwtr_macos_writable_calendars_json() })?;
        let parsed = serde_json::from_value::<Vec<MacOsCalendarPushTarget>>(value)
            .map_err(|error| format!("Failed to decode writable EventKit calendars: {error}"))?;
        return Ok(parsed);
    }
}

#[tauri::command(async)]
pub(crate) fn ensure_macos_mindwtr_calendar(
    stored_calendar_id: Option<String>,
) -> Result<Option<MacOsCalendarPushTarget>, String> {
    {
        let stored = CString::new(stored_calendar_id.unwrap_or_default())
            .map_err(|error| format!("Invalid stored calendar ID: {error}"))?;
        let value = parse_macos_eventkit_json(unsafe {
            mindwtr_macos_ensure_mindwtr_calendar_json(stored.as_ptr())
        })?;
        if value.is_null() {
            return Ok(None);
        }
        let parsed = serde_json::from_value::<MacOsCalendarPushTarget>(value)
            .map_err(|error| format!("Failed to decode Mindwtr EventKit calendar: {error}"))?;
        return Ok(Some(parsed));
    }
}

fn encode_macos_calendar_event_payload(
    details: &MacOsCalendarEventPayload,
) -> Result<CString, String> {
    let raw = serde_json::to_string(details)
        .map_err(|error| format!("Failed to encode EventKit event payload: {error}"))?;
    CString::new(raw).map_err(|error| format!("Invalid EventKit event payload: {error}"))
}

#[tauri::command(async)]
pub(crate) fn create_macos_calendar_event(
    details: MacOsCalendarEventPayload,
) -> Result<MacOsCalendarEventWriteResult, String> {
    {
        let event_json = encode_macos_calendar_event_payload(&details)?;
        let value = parse_macos_eventkit_json(unsafe {
            mindwtr_macos_create_calendar_event_json(event_json.as_ptr())
        })?;
        let parsed = serde_json::from_value::<MacOsCalendarEventWriteResult>(value)
            .map_err(|error| format!("Failed to decode EventKit create result: {error}"))?;
        return Ok(parsed);
    }
}

#[tauri::command(async)]
pub(crate) fn update_macos_calendar_event(
    event_id: String,
    details: MacOsCalendarEventPayload,
) -> Result<MacOsCalendarEventWriteResult, String> {
    {
        let event_id = CString::new(event_id.as_str())
            .map_err(|error| format!("Invalid EventKit event ID: {error}"))?;
        let event_json = encode_macos_calendar_event_payload(&details)?;
        let value = parse_macos_eventkit_json(unsafe {
            mindwtr_macos_update_calendar_event_json(event_id.as_ptr(), event_json.as_ptr())
        })?;
        let parsed = serde_json::from_value::<MacOsCalendarEventWriteResult>(value)
            .map_err(|error| format!("Failed to decode EventKit update result: {error}"))?;
        return Ok(parsed);
    }
}

#[tauri::command(async)]
pub(crate) fn delete_macos_calendar_event(
    event_id: String,
) -> Result<MacOsCalendarEventWriteResult, String> {
    {
        let event_id = CString::new(event_id.as_str())
            .map_err(|error| format!("Invalid EventKit event ID: {error}"))?;
        let value = parse_macos_eventkit_json(unsafe {
            mindwtr_macos_delete_calendar_event_json(event_id.as_ptr())
        })?;
        let parsed = serde_json::from_value::<MacOsCalendarEventWriteResult>(value)
            .map_err(|error| format!("Failed to decode EventKit delete result: {error}"))?;
        return Ok(parsed);
    }
}

pub(crate) const ATTACHMENT_IMPORT_TOO_LARGE: &str = "file_too_large";

fn sanitize_attachment_file_name(raw: &str) -> Result<&str, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err("Invalid attachment file name.".to_string());
    }
    Ok(trimmed)
}

fn import_attachment_into(
    dest_dir: &Path,
    source: &Path,
    file_name: &str,
    max_bytes: Option<u64>,
) -> Result<(PathBuf, u64), String> {
    if !source.is_absolute() {
        return Err("Only absolute local file paths can be attached.".to_string());
    }
    let metadata = std::fs::metadata(source)
        .map_err(|_| "File does not exist or cannot be accessed.".to_string())?;
    if !metadata.is_file() {
        return Err("Only regular files can be attached.".to_string());
    }
    let size = metadata.len();
    if let Some(max) = max_bytes {
        if size > max {
            return Err(ATTACHMENT_IMPORT_TOO_LARGE.to_string());
        }
    }
    let file_name = sanitize_attachment_file_name(file_name)?;
    std::fs::create_dir_all(dest_dir)
        .map_err(|error| format!("Failed to create attachments directory: {error}"))?;
    let final_path = dest_dir.join(file_name);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let temp_path = dest_dir.join(format!("{file_name}.tmp-{}-{nanos:x}", std::process::id()));
    std::fs::copy(source, &temp_path)
        .map_err(|error| format!("Failed to copy attachment: {error}"))?;
    if let Err(rename_error) = std::fs::rename(&temp_path, &final_path) {
        let copy_result = std::fs::copy(&temp_path, &final_path);
        let _ = std::fs::remove_file(&temp_path);
        copy_result.map_err(|_| format!("Failed to store attachment: {rename_error}"))?;
    }
    Ok((final_path, size))
}

#[derive(Serialize)]
pub(crate) struct ImportedAttachmentFile {
    uri: String,
    size: u64,
}

#[tauri::command(async)]
pub(crate) fn import_attachment_file(
    app: tauri::AppHandle,
    path: String,
    file_name: String,
    max_bytes: Option<u64>,
) -> Result<ImportedAttachmentFile, String> {
    let source = PathBuf::from(strip_file_scheme(path.trim())?);

    let dest_dir = get_data_dir(&app).join("attachments");
    let (final_path, size) = import_attachment_into(&dest_dir, &source, &file_name, max_bytes)?;
    Ok(ImportedAttachmentFile {
        uri: final_path.to_string_lossy().into_owned(),
        size,
    })
}

#[tauri::command]
pub(crate) fn get_managed_data_dir(app: tauri::AppHandle) -> String {
    get_data_dir(&app).to_string_lossy().into_owned()
}

#[tauri::command(async)]
pub(crate) fn get_device_managed_data_dir(app: tauri::AppHandle) -> String {
    crate::storage::get_device_data_dir(&app)
        .to_string_lossy()
        .into_owned()
}

#[tauri::command(async)]
pub(crate) fn open_path(
    app: tauri::AppHandle,
    path: String,
    attachment_id: Option<String>,
) -> Result<bool, String> {
    if let Err(error) = strip_file_scheme(path.trim()) {
        log::warn!("Attachment path refused extra.releaseCheck=v1.3.9/attachment-open-policy outcome=refused-path");
        return Err(error);
    }
    let managed_attachments_dir = get_data_dir(&app).join("attachments");
    let normalized = normalize_open_path(
        &path,
        Some(&managed_attachments_dir),
        attachment_id.as_deref(),
    )?;
    open_local_attachment(&normalized, |target| open::that_detached(target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_open_path_rejects_urls_and_relative_paths() {
        assert!(normalize_open_path("https://example.com/file.txt", None, None).is_err());
        assert!(normalize_open_path("../notes.txt", None, None).is_err());
    }

    #[test]
    fn normalize_open_path_falls_back_to_the_current_managed_attachments_dir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let managed_dir = dir.path().join("new-profile").join("attachments");
        std::fs::create_dir_all(&managed_dir).expect("create managed dir");
        let managed_file = managed_dir.join("id-1.txt");
        std::fs::write(&managed_file, b"attachment").expect("write attachment");
        let stale = dir
            .path()
            .join("old-profile")
            .join("attachments")
            .join("id-1.txt");

        let resolved =
            normalize_open_path(&stale.to_string_lossy(), Some(&managed_dir), Some("id-1"))
                .expect("stale portable path resolves against the current profile");
        assert_eq!(resolved, managed_file.canonicalize().expect("canonicalize"));

        let missing = dir.path().join("elsewhere").join("report.pdf");
        let error =
            normalize_open_path(&missing.to_string_lossy(), Some(&managed_dir), Some("id-1"))
                .expect_err("unrelated missing file must not resolve");
        assert!(error.contains(&missing.display().to_string()), "{error}");

        let mismatched = normalize_open_path(
            &stale.to_string_lossy(),
            Some(&managed_dir),
            Some("different-id"),
        )
        .expect_err("fallback must stay bound to its attachment id");
        assert!(
            mismatched.contains(&stale.display().to_string()),
            "{mismatched}"
        );

        assert!(normalize_open_path(&stale.to_string_lossy(), Some(&managed_dir), None,).is_err());
    }

    #[test]
    fn normalize_open_path_rehomes_a_flat_root_path_into_the_data_subfolder() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path().join("mindwtr");
        let managed_dir = root.join("data").join("attachments");
        let capture_dir = root.join("data").join("audio-captures");
        std::fs::create_dir_all(&managed_dir).expect("create managed dir");
        std::fs::create_dir_all(&capture_dir).expect("create capture dir");

        let capture = capture_dir.join("mindwtr-audio-1756-abc.wav");
        std::fs::write(&capture, b"riff").expect("write capture");
        let stale_capture = root.join("audio-captures").join("mindwtr-audio-1756-abc.wav");
        let resolved = normalize_open_path(
            &stale_capture.to_string_lossy(),
            Some(&managed_dir),
            Some("attachment-uuid"),
        )
        .expect("a capture recorded at the flat root resolves under data/");
        assert_eq!(resolved, capture.canonicalize().expect("canonicalize"));

        let report = managed_dir.join("report.pdf");
        std::fs::write(&report, b"pdf").expect("write report");
        let stale_report = root.join("attachments").join("report.pdf");
        let resolved = normalize_open_path(&stale_report.to_string_lossy(), Some(&managed_dir), None)
            .expect("a flat-root attachment resolves under data/");
        assert_eq!(resolved, report.canonicalize().expect("canonicalize"));

        let pasted = root.join("quick-add-images").join("pasted-1.png");
        std::fs::create_dir_all(root.join("data").join("quick-add-images")).expect("create dir");
        std::fs::write(
            root.join("data").join("quick-add-images").join("pasted-1.png"),
            b"png",
        )
        .expect("write pasted");
        assert!(
            normalize_open_path(&pasted.to_string_lossy(), Some(&managed_dir), None).is_err(),
            "quick-add-images did not move, so its recorded paths must not be re-homed"
        );
    }

    #[test]
    fn normalize_open_path_refuses_to_rehome_outside_the_managed_data_dir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path().join("mindwtr");
        let managed_dir = root.join("data").join("attachments");
        std::fs::create_dir_all(&managed_dir).expect("create managed dir");

        let outside = root.join("outside");
        std::fs::create_dir_all(&outside).expect("create outside dir");
        std::fs::write(outside.join("secrets.toml"), b"token").expect("write secret");

        let hostile = root
            .join("attachments")
            .join("..")
            .join("..")
            .join("outside")
            .join("secrets.toml");
        assert!(
            normalize_open_path(&hostile.to_string_lossy(), Some(&managed_dir), None).is_err(),
            "a traversal segment must never be re-homed"
        );
    }

    #[test]
    fn import_attachment_into_copies_file_and_keeps_original() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("original.txt");
        std::fs::write(&source, b"hello attachment").expect("write source");
        let dest_dir = dir.path().join("managed");

        let (copied, size) =
            import_attachment_into(&dest_dir, &source, "id-1.txt", Some(1024)).expect("import");

        assert_eq!(size, 16);
        assert_eq!(copied, dest_dir.join("id-1.txt"));
        assert_eq!(
            std::fs::read(&copied).expect("read copy"),
            b"hello attachment"
        );
        assert!(source.exists(), "original must stay untouched");
        let leftovers: Vec<_> = std::fs::read_dir(&dest_dir)
            .expect("read dest dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "no temp files may remain");
    }

    #[test]
    fn import_attachment_into_rejects_oversized_missing_and_bad_names() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("big.bin");
        std::fs::write(&source, vec![0u8; 32]).expect("write source");
        let dest_dir = dir.path().join("managed");

        let too_large = import_attachment_into(&dest_dir, &source, "id.bin", Some(16));
        assert_eq!(too_large.unwrap_err(), ATTACHMENT_IMPORT_TOO_LARGE);

        let missing =
            import_attachment_into(&dest_dir, &dir.path().join("nope.bin"), "id.bin", None);
        assert!(missing.is_err());

        let relative = import_attachment_into(&dest_dir, Path::new("relative.bin"), "id.bin", None);
        assert!(relative.is_err());

        let traversal = import_attachment_into(&dest_dir, &source, "../escape.bin", None);
        assert!(traversal.is_err());
    }

    #[test]
    fn path_is_openable_allows_existing_user_selected_files() {
        let temp = tempfile::tempdir().expect("should create temp dir");
        let attachment_path = temp.path().join("notes.md");
        fs::write(&attachment_path, "notes").expect("should write attachment");

        assert!(path_is_openable(&attachment_path).expect("policy"));
    }

    #[test]
    fn path_is_openable_refuses_to_launch_script_and_shortcut_attachments() {
        let temp = tempfile::tempdir().expect("temp dir");
        for name in [
            "report.cmd",
            "report.exe",
            "report.bat",
            "report.ps1",
            "report.sh",
            "report.lnk",
            "report.url",
            "report.hta",
            "report.msi",
            "report.msc",
            "report.jar",
            "report.desktop",
            "report.search-ms",
            "report.library-ms",
            "report",
            "report.custom",
        ] {
            let path = temp.path().join(name);
            fs::write(&path, b"attachment").expect("attachment");
            assert!(!path_is_openable(&path).expect("policy"), "{name}");
            open_local_attachment(&path, |target| {
                assert_eq!(target, temp.path(), "{name}");
                Ok(())
            })
            .expect("reveal folder");
        }
    }

    #[test]
    fn attachment_open_policy_inspects_bytes_instead_of_document_extensions() {
        let temp = tempfile::tempdir().expect("temp dir");
        let path = temp.path().join("report.pdf");
        for bytes in [
            b"MZpayload".as_slice(),
            b"\x7fELFpayload",
            b"#!/bin/sh",
            b"\xef\xbb\xbf#!/bin/sh",
            b"\xfe\xed\xfa\xce",
            b"\xcf\xfa\xed\xfe",
            b"\xca\xfe\xba\xbe",
            b"\xca\xfe\xba\xbf",
            b"\x4c\x00\x00\x00",
            b"[Desktop Entry]\nType=Application",
        ] {
            fs::write(&path, bytes).expect("file");
            open_local_attachment(&path, |target| {
                assert_eq!(target, temp.path());
                Ok(())
            })
            .expect("reveal");
        }
        for name in [
            "report.pdf",
            "notes.md",
            "photo.png",
            "recording.wav",
            "archive.zip",
        ] {
            let path = temp.path().join(name);
            fs::write(&path, b"document").expect("file");
            open_local_attachment(&path, |target| {
                assert_eq!(target, path);
                Ok(())
            })
            .expect("document open");
        }
    }

    #[test]
    fn attachment_open_policy_reveals_app_bundles_without_launching_their_parent_bundle() {
        let temp = tempfile::tempdir().expect("temp dir");
        let bundle = temp.path().join("Example.app");
        fs::create_dir(&bundle).expect("bundle");
        let nested = bundle.join("Nested.app");
        fs::create_dir(&nested).expect("nested bundle");
        for path in [&bundle, &nested] {
            open_local_attachment(path, |target| {
                assert_eq!(target, temp.path());
                Ok(())
            })
            .expect("reveal");
        }
    }

    #[test]
    fn attachment_open_policy_rejects_remote_and_device_paths_before_filesystem_access() {
        for raw in [
            r"\\host\share\report.pdf",
            "//host/share/report.pdf",
            r"\\?\UNC\host\share\report.pdf",
            r"\\?\C:\report.pdf",
            r"\\.\C:\report.pdf",
            r"\??\C:\report.pdf",
            "file://host/share/report.pdf",
            "file:////host/share/report.pdf",
            "file:///%5c%5chost/share/report.pdf",
            "file:///%2fhost/share/report.pdf",
            r"C:\report.pdf:payload.cmd",
            r"C:\NUL.pdf",
            r"C:\CON .txt",
            r"C:\COM1.txt",
            r"C:\report.cmd.\safe.pdf",
        ] {
            let result =
                normalize_open_path_with(raw, None, None, |_| panic!("filesystem probe: {raw}"));
            assert_eq!(
                result.unwrap_err(),
                "Only local file paths can be opened.",
                "{raw}"
            );
        }
    }

    #[test]
    fn attachment_open_policy_reveals_executable_documents_and_resolved_script_symlinks() {
        use std::os::unix::{fs::symlink, fs::PermissionsExt};
        let temp = tempfile::tempdir().expect("temp dir");
        let path = temp.path().join("report.pdf");
        fs::write(&path, b"document").expect("file");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("permissions");
        open_local_attachment(&path, |target| {
            assert_eq!(target, temp.path());
            Ok(())
        })
        .expect("reveal");
        let script = temp.path().join("payload.sh");
        fs::write(&script, b"payload").expect("script");
        let link = temp.path().join("linked.pdf");
        symlink(&script, &link).expect("symlink");
        let resolved =
            normalize_open_path(link.to_str().expect("path"), None, None).expect("resolve");
        open_local_attachment(&resolved, |target| {
            assert_eq!(
                target,
                fs::canonicalize(temp.path()).expect("canonical temp dir")
            );
            Ok(())
        })
        .expect("reveal");
    }

    #[test]
    fn path_is_openable_allows_existing_user_linked_directories() {
        let temp = tempfile::tempdir().expect("should create temp dir");

        assert!(path_is_openable(temp.path()).expect("policy"));
    }

    #[test]
    fn path_is_openable_rejects_missing_paths() {
        let temp = tempfile::tempdir().expect("should create temp dir");

        assert!(path_is_openable(&temp.path().join("does-not-exist")).is_err());
    }
}

pub(crate) fn apply_macos_activation_policy(
    app: &tauri::AppHandle,
    accessory: bool,
) -> Result<(), String> {
    {
        let policy = if accessory {
            tauri::ActivationPolicy::Accessory
        } else {
            tauri::ActivationPolicy::Regular
        };
        app.set_activation_policy(policy)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn set_macos_activation_policy(
    app: tauri::AppHandle,
    accessory: bool,
) -> Result<(), String> {
    apply_macos_activation_policy(&app, accessory)
}
