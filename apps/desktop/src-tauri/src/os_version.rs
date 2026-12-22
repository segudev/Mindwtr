
#[tauri::command(async)]
pub(crate) fn get_os_major() -> Option<String> {
    read_os_major()
}

fn read_os_major() -> Option<String> {
    let mut buffer = [0u8; 64];
    let mut length = buffer.len();
    let status = unsafe {
        libc::sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            buffer.as_mut_ptr().cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    if status != 0 {
        return None;
    }
    let text = std::ffi::CStr::from_bytes_until_nul(&buffer[..length.min(buffer.len())])
        .ok()?
        .to_str()
        .ok()?;
    macos_os_major(text)
}

pub(crate) fn macos_os_major(product_version: &str) -> Option<String> {
    let major: u32 = product_version.trim().split('.').next()?.parse().ok()?;
    Some(format!("macos-{major}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_product_version_gives_major() {
        assert_eq!(macos_os_major("14.6.1").as_deref(), Some("macos-14"));
        assert_eq!(macos_os_major("26.0").as_deref(), Some("macos-26"));
        assert_eq!(macos_os_major("10.15.7").as_deref(), Some("macos-10"));
        assert_eq!(macos_os_major(" 15 ").as_deref(), Some("macos-15"));
        assert_eq!(macos_os_major(""), None);
        assert_eq!(macos_os_major("abc"), None);
    }
}
