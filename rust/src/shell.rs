//! The app's own windows: the main one, the small "quick ask" box, and the web browser beside a chat.
//!
//! All of them use the web view that is part of the system (WebView2 on Windows), so the app does not bring a browser of
//! its own. Windows belong to the main thread. Everything else sends it an [`Ask`].
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{Value, json};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
use tao::window::{Window, WindowBuilder};
use tokio::sync::oneshot;
use wry::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder};

use crate::web::Shared;
use crate::window;

type Reply = oneshot::Sender<Result<Value, String>>;

pub enum Ask {
    Front,
    Quick(bool),
    /// Fill the whole screen, for showing slides.
    Whole(bool),
    Attention,
    #[cfg_attr(not(windows), allow(dead_code))]
    Quit,
    Web { id: String, act: Act, reply: Option<Reply> },
}

/// What the browser beside a chat can be asked to do.
pub enum Act {
    Go(String),
    /// Where the page goes, as parts of the window, so that the zoom of the app's own page does not matter.
    Place { x: f64, y: f64, w: f64, h: f64 },
    Hide,
    Back,
    Forward,
    Reload,
    Close,
    /// Run a script in the page. Its result has to be a text.
    Run(String),
}

static ALONE: AtomicBool = AtomicBool::new(false);
static LINK: OnceLock<EventLoopProxy<Ask>> = OnceLock::new();

/// Is there a window of our own? Without one the page is shown by a browser, and has no browser beside the chat.
pub fn here() -> bool {
    LINK.get().is_some() && !ALONE.load(Ordering::Relaxed)
}

pub fn send(ask: Ask) {
    if let Some(link) = LINK.get() {
        let _ = link.send_event(ask);
    }
}

pub fn web(id: &str, act: Act) {
    send(Ask::Web { id: id.into(), act, reply: None });
}

/// Run a script in a page of the browser and wait for its answer.
pub async fn run_in(id: &str, script: String) -> Result<Value, String> {
    let (tx, rx) = oneshot::channel();
    send(Ask::Web { id: id.into(), act: Act::Run(script), reply: Some(tx) });
    tokio::time::timeout(Duration::from_secs(20), rx).await.map_err(|_| "The page did not answer.")?.map_err(|_| "The page was closed.")?
}

/// A page the browser may open: the web, but never this app itself.
pub fn allowed(url: &str, port: u16) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    if url == "about:blank" {
        return true;
    }
    let own = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "0.0.0.0")) && u.port_or_known_default() == Some(port);
    matches!(u.scheme(), "http" | "https") && !own
}

struct Shell {
    app: Shared,
    address: String,
    main: Window,
    view: WebView,
    quick: Option<(Window, WebView)>,
    quick_used: bool, // it had the keys, so losing them means the person went elsewhere
    pages: HashMap<String, WebView>,
    pages_kept: WebContext, // the browser's cookies, apart from the app's own
}

fn size_file() -> PathBuf {
    window::data_folder().join("window.json")
}

fn permission(kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone | PermissionKind::Notifications | PermissionKind::ClipboardRead => PermissionResponse::Allow,
        _ => PermissionResponse::Deny,
    }
}

/// The app's own page. Links to other places open in the user's browser.
fn own_view<'a>(context: &'a mut WebContext, address: &str, port: u16) -> WebViewBuilder<'a> {
    let home = format!("http://localhost:{port}/");
    let start = home.clone();
    WebViewBuilder::new_with_web_context(context)
        .with_url(address)
        .with_background_color((255, 248, 248, 255))
        .with_hotkeys_zoom(true)
        .with_clipboard(true)
        .with_permission_handler(permission)
        .with_navigation_handler(move |url| {
            let own = url.starts_with(&start) || url.starts_with("about:") || url.starts_with("blob:");
            if !own && url.starts_with("https://") {
                window::browse(&url);
            }
            own
        })
        .with_new_window_req_handler(|url, _| {
            if url.starts_with("https://") {
                window::browse(&url);
            }
            NewWindowResponse::Deny
        })
}

fn whole(w: &Window) -> Rect {
    let s = w.inner_size();
    Rect { position: tao::dpi::PhysicalPosition::new(0, 0).into(), size: tao::dpi::PhysicalSize::new(s.width, s.height).into() }
}

fn icon() -> Option<tao::window::Icon> {
    #[cfg(windows)]
    {
        use tao::platform::windows::IconExtWindows;
        tao::window::Icon::from_resource(1, None).ok()
    }
    #[cfg(not(windows))]
    None
}

impl Shell {
    fn new(target: &EventLoopWindowTarget<Ask>, app: Shared, address: String, hidden: bool, context: &mut WebContext) -> Result<Self, String> {
        let was: Value = std::fs::read(size_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let n = |k: &str| was[k].as_f64();
        let mut b = WindowBuilder::new()
            .with_title("Nijesho Harness")
            .with_visible(!hidden)
            .with_window_icon(icon())
            .with_inner_size(LogicalSize::new(n("w").unwrap_or(1320.0).max(420.0), n("h").unwrap_or(860.0).max(420.0)))
            .with_min_inner_size(LogicalSize::new(400.0, 420.0))
            .with_maximized(was["max"] == json!(true));
        // Only at its old place when that is still on a screen.
        if let (Some(x), Some(y)) = (n("x"), n("y"))
            && target.available_monitors().any(|m| {
                let (p, s) = (m.position().to_logical::<f64>(m.scale_factor()), m.size().to_logical::<f64>(m.scale_factor()));
                x > p.x - 200.0 && x < p.x + s.width - 200.0 && y > p.y - 10.0 && y < p.y + s.height - 100.0
            })
        {
            b = b.with_position(LogicalPosition::new(x, y));
        }
        let main = b.build(target).map_err(|e| e.to_string())?;
        let own = own_view(context, &address, app.port);
        let view = if cfg!(windows) { own.build(&main) } else { own.with_bounds(whole(&main)).build_as_child(&main) }.map_err(|e| e.to_string())?;
        let pages_kept = WebContext::new(Some(window::data_folder().join("browser")));
        Ok(Shell { app, address, main, view, quick: None, quick_used: false, pages: HashMap::new(), pages_kept })
    }

    fn remember(&self) {
        let (s, f) = (self.main.inner_size(), self.main.scale_factor());
        if s.width < 100 {
            return;
        }
        let mut now = json!({"max": self.main.is_maximized()});
        if !self.main.is_maximized() && let Ok(p) = self.main.outer_position() {
            let (s, p) = (s.to_logical::<f64>(f), p.to_logical::<f64>(f));
            now = json!({"w": s.width, "h": s.height, "x": p.x, "y": p.y, "max": false});
        }
        let _ = std::fs::write(size_file(), now.to_string());
    }

    fn front(&self) {
        self.main.set_visible(true);
        self.main.set_minimized(false);
        self.main.set_focus();
        self.save_power(false);
    }

    /// A window nobody sees gives its memory back.
    fn save_power(&self, save: bool) {
        #[cfg(windows)]
        {
            use wry::{MemoryUsageLevel, WebViewExtWindows};
            let level = if save { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal };
            let _ = self.view.set_memory_usage_level(level);
            for p in self.pages.values() {
                let _ = p.set_memory_usage_level(level);
            }
        }
        #[cfg(not(windows))]
        let _ = save;
    }

    fn quick(&mut self, target: &EventLoopWindowTarget<Ask>, open: bool, context: &mut WebContext) {
        self.quick_used = false;
        if !open {
            if let Some((w, _)) = &self.quick {
                w.set_visible(false);
            }
            return;
        }
        if self.quick.is_none() {
            let made = WindowBuilder::new()
                .with_title("Nijesho, quick ask")
                .with_window_icon(icon())
                .with_visible(!cfg!(windows)) // GTK needs a window on the screen before a page can be put in it
                .with_decorations(false)
                .with_always_on_top(true)
                .with_resizable(false)
                .with_inner_size(LogicalSize::new(660.0, 380.0))
                .build(target);
            let w = match made {
                Ok(w) => w,
                Err(e) => return eprintln!("quick ask: {e}"),
            };
            #[cfg(windows)]
            {
                use tao::platform::windows::WindowExtWindows;
                let _ = w.set_skip_taskbar(true);
            }
            let page = self.address.replace("/?k=", "/quick?k=");
            let own = own_view(context, &page, self.app.port);
            let v = match if cfg!(windows) { own.build(&w) } else { own.with_bounds(whole(&w)).build_as_child(&w) } {
                Ok(v) => v,
                Err(e) => return eprintln!("quick ask: {e}"),
            };
            self.quick = Some((w, v));
        }
        let Some((w, v)) = &self.quick else { return };
        if let Some(m) = w.primary_monitor() {
            let (p, s, f) = (m.position(), m.size(), m.scale_factor());
            w.set_outer_position(tao::dpi::PhysicalPosition::new(p.x + (s.width as i32 - (660.0 * f) as i32) / 2, p.y + (s.height as f64 * 0.18) as i32));
        }
        w.set_visible(true);
        w.set_focus();
        let _ = v.focus();
        let _ = v.evaluate_script("window.opened && window.opened()");
    }

    fn page(&mut self, id: &str) -> Result<&WebView, String> {
        if !self.pages.contains_key(id) {
            let (app, port, name) = (self.app.clone(), self.app.port, id.to_string());
            let (app2, name2) = (app.clone(), name.clone());
            let (app3, name3) = (app.clone(), name.clone());
            let (app4, name5) = (app.clone(), name.clone());
            let folder = window::downloads();
            let view = WebViewBuilder::new_with_web_context(&mut self.pages_kept)
                .with_bounds(Rect { position: LogicalPosition::new(0.0, 0.0).into(), size: LogicalSize::new(10.0, 10.0).into() })
                .with_visible(!cfg!(windows)) // WebKit never paints a page that was made hidden
                .with_focused(false)
                .with_hotkeys_zoom(true)
                .with_permission_handler(|_| PermissionResponse::Deny)
                .with_navigation_handler(move |url| {
                    let ok = allowed(&url, port);
                    if !ok {
                        app.tell(json!({"t": "web", "id": name, "blocked": url.chars().take(200).collect::<String>()}));
                    }
                    ok
                })
                .with_new_window_req_handler(move |url, _| {
                    if allowed(&url, port) {
                        web(&name2, Act::Go(url)); // one page at a time, so a new window opens in its place
                    }
                    NewWindowResponse::Deny
                })
                .with_on_page_load_handler(move |e, url| app2.tell(json!({"t": "web", "id": name3, "url": url, "busy": matches!(e, PageLoadEvent::Started)})))
                .with_document_title_changed_handler(move |title| app3.tell(json!({"t": "web", "id": name5, "title": title.chars().take(120).collect::<String>()})))
                .with_download_started_handler(move |_, to| {
                    let name = to.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or("download".into());
                    *to = window::free_name(&folder, &name);
                    true
                })
                .with_download_completed_handler(move |_, path, ok| app4.tell(json!({"t": "web", "download": path.map(|p| p.display().to_string()), "ok": ok})))
                .build_as_child(&self.main)
                .map_err(|_| "The web browser could not be opened.")?;
            self.pages.insert(id.into(), view);
        }
        Ok(&self.pages[id])
    }

    fn web(&mut self, id: &str, act: Act, reply: Option<Reply>) {
        let port = self.app.port;
        if matches!(act, Act::Close) {
            self.pages.remove(id);
            return;
        }
        if !matches!(act, Act::Go(_)) && !self.pages.contains_key(id) {
            if let Some(r) = reply {
                let _ = r.send(Err("No web page is open.".into()));
            }
            return;
        }
        if matches!(act, Act::Place { .. }) {
            for (k, p) in &self.pages {
                if k != id {
                    let _ = p.set_visible(false);
                }
            }
        }
        let size = self.main.inner_size().to_logical::<f64>(self.main.scale_factor());
        let view = match self.page(id) {
            Ok(v) => v,
            Err(e) => {
                self.app.tell(json!({"t": "web", "id": id, "trouble": e}));
                return;
            }
        };
        let _ = match act {
            Act::Go(url) if allowed(&url, port) => view.load_url(&url),
            Act::Go(_) | Act::Close => Ok(()),
            Act::Place { x, y, w, h } => view.set_bounds(Rect { position: LogicalPosition::new(x * size.width, y * size.height).into(), size: LogicalSize::new(w * size.width, h * size.height).into() }).and_then(|()| view.set_visible(true)),
            Act::Hide => view.set_visible(false),
            Act::Back => view.go_back(),
            Act::Forward => view.go_forward(),
            Act::Reload => view.reload(),
            Act::Run(script) => {
                let cell = Mutex::new(reply);
                view.evaluate_script_with_callback(&script, move |out| {
                    if let Some(r) = cell.lock().unwrap().take() {
                        let _ = r.send(serde_json::from_str(&out).map_err(|_| "The page gave no answer.".into()));
                    }
                })
            }
        };
    }
}

/// Show the app's window. The program ends when this does.
pub fn run(app: Shared, address: String, hidden: bool, on_end: impl Fn() + 'static) -> ! {
    let events = EventLoopBuilder::<Ask>::with_user_event().build();
    let _ = LINK.set(events.create_proxy());
    let mut context = WebContext::new(Some(window::data_folder().join("window")));
    #[cfg(windows)]
    let _extras = extras::start(&app);
    let mut shell: Option<Shell> = None;
    events.run(move |event, target, flow| {
        *flow = ControlFlow::Wait;
        if shell.is_none() {
            match Shell::new(target, app.clone(), address.clone(), hidden, &mut context) {
                Ok(s) => shell = Some(s),
                Err(_) => {
                    // Without WebView2 the page opens in Edge or Chrome instead.
                    ALONE.store(true, Ordering::Relaxed);
                    window::open_and_wait(&app, &address);
                    on_end();
                    *flow = ControlFlow::Exit;
                    return;
                }
            }
        }
        let Some(s) = shell.as_mut() else { return };
        match event {
            Event::WindowEvent { event, window_id, .. } if window_id == s.main.id() => match event {
                WindowEvent::CloseRequested => {
                    s.remember();
                    if s.app.stays() {
                        s.main.set_visible(false);
                        s.save_power(true);
                        if !size_file().with_file_name("told").exists() {
                            let _ = std::fs::write(size_file().with_file_name("told"), "");
                            std::thread::spawn(|| window::tell("Nijesho keeps working in the background, because a job or an agent is on.\n\nIts icon is near the clock. Right-click it to stop Nijesho."));
                        }
                    } else {
                        on_end();
                        *flow = ControlFlow::Exit;
                    }
                }
                WindowEvent::Resized(size) => {
                    s.save_power(size.width == 0);
                    if !cfg!(windows) {
                        let _ = s.view.set_bounds(whole(&s.main));
                    }
                }
                WindowEvent::Focused(true) => s.save_power(false),
                _ => {}
            },
            Event::WindowEvent { event, .. } => {
                match event {
                    WindowEvent::Focused(true) => s.quick_used = true,
                    WindowEvent::Focused(false) if !s.quick_used => {}
                    WindowEvent::Focused(false) | WindowEvent::CloseRequested => s.quick(target, false, &mut context),
                    _ => {}
                }
            }
            Event::UserEvent(ask) => match ask {
                Ask::Front => {
                    s.quick(target, false, &mut context);
                    s.front();
                }
                Ask::Quick(open) => s.quick(target, open, &mut context),
                Ask::Whole(on) => s.main.set_fullscreen(on.then_some(tao::window::Fullscreen::Borderless(None))),
                Ask::Attention => {
                    if !s.main.is_visible() {
                        // A hidden window has no button in the taskbar, so it comes back there, but not in front of the user's work.
                        s.main.set_minimized(true);
                        s.main.set_visible(true);
                    }
                    if !s.main.is_focused() {
                        s.main.request_user_attention(Some(tao::window::UserAttentionType::Informational));
                    }
                }
                Ask::Quit => {
                    s.remember();
                    on_end();
                    *flow = ControlFlow::Exit;
                }
                Ask::Web { id, act, reply } => s.web(&id, act, reply),
            },
            _ => {}
        }
    })
}

/// The icon near the clock and the keys for quick ask.
#[cfg(windows)]
mod extras {
    use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState, hotkey::{Code, HotKey, Modifiers}};
    use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent, menu::{Menu, MenuEvent, MenuItem}};

    use super::{Ask, send};
    use crate::web::Shared;

    pub fn start(app: &Shared) -> (Option<TrayIcon>, Option<GlobalHotKeyManager>) {
        let (open, quick, quit) = (MenuItem::with_id("open", "Open Nijesho", true, None), MenuItem::with_id("quick", "Quick ask\tCtrl+Shift+Space", true, None), MenuItem::with_id("quit", "Stop Nijesho", true, None));
        let menu = Menu::new();
        let _ = menu.append_items(&[&open, &quick, &quit]);
        MenuEvent::set_event_handler(Some(std::sync::Arc::new(|e: MenuEvent| send(match e.id.as_ref() { "open" => Ask::Front, "quick" => Ask::Quick(true), _ => Ask::Quit }))));
        TrayIconEvent::set_event_handler(Some(|e| {
            if matches!(e, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                send(Ask::Front);
            }
        }));
        let tray = tray_icon::Icon::from_resource(1, None).ok().and_then(|i| TrayIconBuilder::new().with_tooltip("Nijesho Harness").with_icon(i).with_menu(Box::new(menu)).with_menu_on_left_click(false).build().ok());
        let keys = GlobalHotKeyManager::new().ok();
        let wanted = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
        let ok = keys.as_ref().is_some_and(|k| k.register(wanted).is_ok());
        app.quick_ready(ok); // another program may already use these keys
        GlobalHotKeyEvent::set_event_handler(Some(|e: GlobalHotKeyEvent| {
            if e.state == HotKeyState::Pressed {
                send(Ask::Quick(true));
            }
        }));
        (tray, keys)
    }
}
