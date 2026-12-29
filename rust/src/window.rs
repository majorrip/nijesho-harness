//! What belongs to the system: the app's own window, the folder chooser and message boxes.
use std::path::PathBuf;
use std::process::{Child, Command};

/// Where the app keeps its own things. On Windows it is not the folder that follows people to other computers, because
/// the keys can only be opened on this one.
pub fn data_folder() -> PathBuf {
    let var = |n: &str| std::env::var_os(n).filter(|v| !v.is_empty()).map(PathBuf::from);
    if let Some(p) = var("NIJESHO_DATA") {
        return p;
    }
    let home = var("HOME").unwrap_or_default();
    let base = if cfg!(windows) {
        var("LOCALAPPDATA").unwrap_or_default()
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        var("XDG_DATA_HOME").unwrap_or(home.join(".local/share"))
    };
    base.join("Nijesho Harness")
}

/// Documents/Nijesho, for chats without a folder of their own.
pub fn own_folder() -> PathBuf {
    if let Some(p) = std::env::var_os("NIJESHO_DOCUMENTS").filter(|v| !v.is_empty()) {
        return PathBuf::from(p).join("Nijesho");
    }
    documents().join("Nijesho")
}

#[cfg(windows)]
fn documents() -> PathBuf {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{FOLDERID_Documents, SHGetKnownFolderPath};
    let mut p: *mut u16 = std::ptr::null_mut();
    // The folder may have been moved, for example into OneDrive, so Windows is asked for it.
    let ok = unsafe { SHGetKnownFolderPath(&FOLDERID_Documents, 0, std::ptr::null_mut(), &mut p) };
    if ok != 0 || p.is_null() {
        return PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default()).join("Documents");
    }
    let path = unsafe {
        let n = (0..).take_while(|i| *p.add(*i) != 0).count();
        std::ffi::OsString::from_wide(std::slice::from_raw_parts(p, n)).into()
    };
    unsafe { CoTaskMemFree(p.cast()) };
    path
}

#[cfg(not(windows))]
fn documents() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Documents")
}

/// Open a document in its own program, or show it in its folder.
pub fn show(path: &std::path::Path, open: bool) -> Result<(), String> {
    if std::env::var_os("NIJESHO_NO_WINDOW").is_some() {
        return Ok(()); // the tests
    }
    let text = path.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let folder = path.is_dir();
    let run = if cfg!(windows) {
        let mut c = Command::new("explorer");
        if open || folder { c.arg(&text) } else { c.arg("/select,").arg(&text) };
        c.spawn()
    } else if cfg!(target_os = "macos") {
        let mut c = Command::new("open");
        if !open && !folder {
            c.arg("-R");
        }
        c.arg(&text).spawn()
    } else {
        Command::new("xdg-open").arg(if open || folder { path } else { path.parent().unwrap_or(path) }).spawn()
    };
    run.map(|_| ()).map_err(|_| "This could not be opened.".into())
}

/// A page in the user's own browser, for signing in.
pub fn browse(address: &str) {
    if std::env::var_os("NIJESHO_NO_WINDOW").is_some() {
        return;
    }
    let _ = if cfg!(windows) {
        Command::new("rundll32").args(["url.dll,FileProtocolHandler", address]).spawn()
    } else {
        Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(address).spawn()
    };
}

fn browsers() -> Vec<PathBuf> {
    if let Some(custom) = std::env::var_os("NIJESHO_BROWSER").filter(|v| !v.is_empty()) {
        return vec![custom.into()];
    }
    if cfg!(windows) {
        let mut found = Vec::new();
        for program in [r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"] {
            for root in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
                found.extend(std::env::var_os(root).map(|r| PathBuf::from(r).join(program)).filter(|p| p.exists()));
            }
        }
        found
    } else if cfg!(target_os = "macos") {
        ["Google Chrome", "Microsoft Edge", "Chromium"].iter().map(|n| PathBuf::from(format!("/Applications/{n}.app/Contents/MacOS/{n}"))).filter(|p| p.exists()).collect()
    } else {
        let path = std::env::var_os("PATH").unwrap_or_default();
        ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].iter().flat_map(|n| std::env::split_paths(&path).map(move |d| d.join(n))).filter(|p| p.exists()).collect()
    }
}

pub fn downloads() -> PathBuf {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
    PathBuf::from(home).join("Downloads")
}

/// A name in a folder that is not taken yet, such as "prices (2).pdf".
pub fn free_name(folder: &std::path::Path, name: &str) -> PathBuf {
    let (stem, end) = name.rsplit_once('.').map_or((name, String::new()), |(a, b)| (a, format!(".{b}")));
    let mut path = folder.join(name);
    for n in 2..1000 {
        if !path.exists() {
            break;
        }
        path = folder.join(format!("{stem} ({n}){end}"));
    }
    path
}

/// For a PC without WebView2: the page in Edge or Chrome, until that window is closed.
pub fn open_and_wait(app: &crate::web::App, address: &str) {
    let began = std::time::Instant::now();
    if let Some(mut child) = open(address) {
        let _ = child.wait();
    }
    if began.elapsed().as_secs() < 5 {
        // Shown by a browser that was already open, so the app stops when the page has not been used for a while.
        while app.used.lock().unwrap().elapsed().as_secs() < 900 || app.stays() {
            std::thread::sleep(std::time::Duration::from_secs(5));
        }
    }
}

/// Edge (part of Windows) or Chrome, as a plain window without tabs and with its own profile.
pub fn open(address: &str) -> Option<Child> {
    for program in browsers() {
        let child = Command::new(program)
            .arg(format!("--app={address}"))
            .arg(format!("--user-data-dir={}", data_folder().join("window").display()))
            .args(["--window-size=1320,860", "--no-first-run", "--no-default-browser-check", "--disable-sync"])
            .spawn();
        if let Ok(child) = child {
            return Some(child);
        }
    }
    let _ = if cfg!(windows) {
        Command::new("explorer").arg(address).spawn()
    } else {
        Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(address).spawn()
    };
    None
}

pub fn pick_folder() -> Result<Option<PathBuf>, String> {
    if let Some(path) = std::env::var_os("NIJESHO_PICK") {
        return Ok(Some(path.into())); // used by the tests
    }
    choose()
}

#[cfg(windows)]
fn choose() -> Result<Option<PathBuf>, String> {
    use raw_window_handle::{DisplayHandle, HandleError, HasDisplayHandle, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle};
    /// The app's window, which is in front because its button was just pressed. With it as owner the chooser opens on top.
    struct Front(std::num::NonZeroIsize);
    impl HasWindowHandle for Front {
        fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
            Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(self.0))) })
        }
    }
    impl HasDisplayHandle for Front {
        fn display_handle(&self) -> Result<DisplayHandle<'_>, HandleError> {
            Ok(DisplayHandle::windows())
        }
    }
    let front = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as isize;
    // A thread of its own, because the chooser needs one that no other part of the app has set up.
    std::thread::spawn(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Choose the folder to work in");
        if let Some(h) = std::num::NonZeroIsize::new(front) {
            dialog = dialog.set_parent(&Front(h));
        }
        dialog.pick_folder()
    }).join().map_err(|_| "The window to choose a folder could not be opened.".into())
}

#[cfg(not(windows))]
fn choose() -> Result<Option<PathBuf>, String> {
    let tries: &[(&str, &[&str])] = if cfg!(target_os = "macos") {
        &[("osascript", &["-e", "POSIX path of (choose folder with prompt \"Choose the folder to work in\")"])]
    } else {
        &[("zenity", &["--file-selection", "--directory"]), ("kdialog", &["--getexistingdirectory"])]
    };
    for (program, args) in tries {
        if let Ok(out) = Command::new(program).args(*args).output() {
            let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok((out.status.success() && !path.is_empty()).then(|| path.into()));
        }
    }
    Err("Install the program zenity to choose a folder.".into())
}

#[cfg(windows)]
pub fn tell(text: &str) {
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide("Nijesho Harness").as_ptr(), 0x40) };
}

#[cfg(not(windows))]
pub fn tell(text: &str) {
    eprintln!("{text}");
}

/// Start with Windows, without a window, so that agents run on time.
#[cfg(windows)]
pub fn with_windows(on: bool) {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, REG_SZ, RegDeleteKeyValueW, RegSetKeyValueW};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (key, name) = (wide(r"Software\Microsoft\Windows\CurrentVersion\Run"), wide("Nijesho Harness"));
    let Ok(program) = std::env::current_exe() else { return };
    let line = wide(&format!("\"{}\" --background", program.display()));
    unsafe {
        if on {
            RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), REG_SZ, line.as_ptr().cast(), (line.len() * 2) as u32);
        } else {
            RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr());
        }
    }
}

#[cfg(not(windows))]
pub fn with_windows(_on: bool) {}
