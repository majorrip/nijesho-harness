//! Keys on the disk. On Windows they are encrypted by Windows itself (DPAPI), so that only this user on this computer can
//! open them. Elsewhere the file can only be read by this user.

#[cfg(windows)]
const MARK: &str = "dpapi:";

#[cfg(windows)]
fn turn(data: &[u8], lock: bool) -> Option<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let null = std::ptr::null_mut();
    let ok = unsafe {
        if lock {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), null, std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null.cast(), std::ptr::null(), null, std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
    };
    if ok == 0 || output.pbData.is_null() {
        return None;
    }
    let out = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe { LocalFree(output.pbData.cast()) };
    Some(out)
}

#[cfg(windows)]
pub fn close(key: &str) -> Result<String, String> {
    use base64::Engine;
    if key.is_empty() {
        return Ok(String::new());
    }
    let hidden = turn(key.as_bytes(), true).ok_or("Windows could not encrypt the key, so it was not saved.")?;
    Ok(format!("{MARK}{}", base64::engine::general_purpose::STANDARD.encode(hidden)))
}

#[cfg(windows)]
pub fn open(saved: &str) -> String {
    use base64::Engine;
    let read = || String::from_utf8(turn(&base64::engine::general_purpose::STANDARD.decode(saved.strip_prefix(MARK)?).ok()?, false)?).ok();
    read().unwrap_or_default()
}

#[cfg(not(windows))]
pub fn close(key: &str) -> Result<String, String> {
    Ok(key.into())
}

#[cfg(not(windows))]
pub fn open(saved: &str) -> String {
    saved.into()
}
