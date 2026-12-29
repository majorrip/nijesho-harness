//! Nijesho Harness: an assistant that works on the files of this computer with any AI endpoint.
//!
//! The harness (this program) opens files, makes changes and talks to the AI. Its screen is a web page
//! in a window of its own, and the program stops when that window is closed.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod agents;
mod bijoy;
mod browse;
mod claude;
mod connect;
mod endpoint;
mod flow;
mod google;
mod guard;
mod harness;
mod history;
mod mcp;
mod models;
mod office;
mod papers;
mod pdf;
mod plugins;
mod prompt;
mod ready;
mod refer;
mod scan;
mod shell;
mod skills;
mod speech;
mod store;
mod term;
mod update;
mod vault;
mod voice;
mod web;
mod window;
mod workspace;

use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpListener;

/// Where a running app can be reached, for a second start. Only this user can read it.
fn session_file() -> std::path::PathBuf {
    window::data_folder().join("session")
}

/// Bring an app that is already open to the front.
async fn running() -> bool {
    let Ok(address) = std::fs::read_to_string(session_file()) else { return false };
    let Some((base, token)) = address.trim().split_once("/?k=") else { return false };
    let port = base.rsplit(':').next().unwrap_or_default();
    let Ok(client) = reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(8)).build() else { return false };
    let res = client.post(format!("{base}/api/front")).header("cookie", format!("nijesho{port}={token}")).json(&serde_json::json!({})).send().await;
    let Ok(res) = res else { return false };
    if !res.status().is_success() {
        return false;
    }
    if res.json::<serde_json::Value>().await.is_ok_and(|v| v["window"] != true) {
        window::open(address.trim());
    }
    true
}

fn start(runtime: &tokio::runtime::Runtime) -> Result<(), String> {
    let quiet = std::env::var_os("NIJESHO_NO_WINDOW").is_some();
    if !quiet && runtime.block_on(running()) {
        return Ok(());
    }
    let mut listener = None;
    for port in 8765..8785 {
        if let Ok(l) = runtime.block_on(TcpListener::bind(("127.0.0.1", port))) {
            listener = Some(l);
            break;
        }
    }
    let listener = listener.ok_or("Nijesho Harness could not start, because other programs use the ports it needs (8765 to 8784).")?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = web::random(24);
    let address = format!("http://localhost:{port}/?k={token}");
    let app = Arc::new(web::App::new(port, token));
    runtime.spawn(agents::watch(app.clone()));
    runtime.spawn(update::watch(app.clone()));
    let server = axum::serve(listener, web::router(app.clone()));
    if quiet {
        println!("{address}");
        return runtime.block_on(server.into_future()).map_err(|e| e.to_string());
    }
    let _ = store::write_private(&session_file(), address.as_bytes());
    runtime.spawn(server.into_future());
    let hidden = std::env::args().any(|a| a == "--background");
    // From here on the main thread belongs to the window. The rest of the app runs beside it.
    shell::run(app, address, hidden, || {
        let _ = std::fs::remove_file(session_file());
    })
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|a| a == "--speech") {
        let (folder, lang) = (args.next().unwrap_or_default(), args.next().unwrap_or_default());
        if speech::run(folder.as_ref(), &lang.to_string_lossy()).is_err() {
            std::process::exit(1);
        }
        return;
    }
    let runtime = tokio::runtime::Runtime::new().expect("the app could not start");
    if let Err(e) = start(&runtime) {
        window::tell(&e);
        std::process::exit(1);
    }
    runtime.shutdown_timeout(Duration::from_secs(2));
}
