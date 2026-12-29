//! Reading the web: what an address means, and how the AI sees and uses the page in the browser beside the chat.
use std::time::Duration;

use serde::Deserialize;

use crate::shell::{self, Act};

/// Something on the page that can be used: a link, a button or a field.
#[derive(Deserialize, Clone, Debug)]
pub struct Item {
    pub n: usize,
    pub kind: String, // link, button, field
    pub name: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub secret: bool, // a password or card number, which the AI may not touch
}

#[derive(Deserialize, Clone, Debug, Default)]
pub struct Page {
    pub url: String,
    pub title: String,
    pub text: String,
    pub items: Vec<Item>,
}

impl Page {
    /// What the AI gets to see.
    pub fn show(&self) -> String {
        let list = |kind: &str, most: usize| -> Vec<String> {
            self.items.iter().filter(|i| i.kind == kind && !i.secret).take(most).map(|i| if i.url.is_empty() { format!("[{}] {}", i.n, i.name) } else { format!("[{}] {} ({})", i.n, i.name, i.url.chars().take(140).collect::<String>()) }).collect()
        };
        let mut out = format!("Page: {}\nAddress: {}\n\n{}", self.title, self.url, self.text);
        for (title, kind, most) in [("Fields", "field", 30), ("Buttons", "button", 25), ("Links", "link", 45)] {
            let l = list(kind, most);
            if !l.is_empty() {
                out += &format!("\n\n{title}:\n{}", l.join("\n"));
            }
        }
        if self.items.iter().any(|i| i.secret) {
            out += "\n\nThe page also asks for a password or card number. Only the user may fill that in.";
        }
        out
    }
}

/// Reads the page as a person sees it, and gives each thing that can be used a number.
const LOOK: &str = r#"(() => {
  const seen = (e) => { const b = e.getBoundingClientRect(), c = getComputedStyle(e); return b.width > 1 && b.height > 1 && c.visibility !== "hidden" && c.opacity !== "0"; };
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim().slice(0, 100);
  const items = []; let n = 0;
  document.querySelectorAll("[data-nijesho]").forEach((e) => e.removeAttribute("data-nijesho"));
  for (const e of document.querySelectorAll("a[href],button,input,textarea,select,[role=button],[contenteditable=true]")) {
    if (items.length > 400 || !seen(e) || e.disabled || e.type === "hidden") continue;
    const link = e.tagName === "A", button = !link && (e.tagName === "BUTTON" || e.getAttribute("role") === "button" || /^(submit|button|image|reset)$/.test(e.type));
    const label = e.labels && e.labels[0] ? e.labels[0].innerText : "";
    let name = clean(link || button ? e.innerText || e.value || e.getAttribute("aria-label") || e.title : label || e.getAttribute("aria-label") || e.placeholder || e.name);
    if (!name) continue;
    if (link && !/^https?:/.test(e.href)) continue;
    const secret = e.type === "password" || /^cc-|one-time-code|password/.test(e.autocomplete || "") || /card.?number|cvv|cvc|\bpin\b|password/i.test(`${e.name} ${e.id} ${name}`) && !link && !button;
    if (!link && !button) name += e.type === "checkbox" || e.type === "radio" ? (e.checked ? " (chosen)" : " (not chosen)") : e.tagName === "SELECT" ? ` (one of: ${[...e.options].slice(0, 12).map((o) => clean(o.text)).join(", ")}; now: ${clean(e.selectedOptions[0]?.text)})` : e.value && !secret ? ` (now: ${clean(e.value)})` : "";
    e.setAttribute("data-nijesho", ++n);
    items.push({ n, kind: link ? "link" : button ? "button" : "field", name, url: link ? e.href : "", secret });
  }
  return JSON.stringify({ ready: document.readyState === "complete" && !window.__nijeshoLeft, url: location.href, title: document.title, text: (document.body ? document.body.innerText : "").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim().slice(0, 9000), items });
})()"#;

async fn run<T: serde::de::DeserializeOwned>(id: &str, script: &str) -> Result<T, String> {
    let v = shell::run_in(id, script.into()).await?;
    serde_json::from_str(v.as_str().ok_or("The page gave no answer.")?).map_err(|_| "The page gave no answer.".into())
}

/// The page as it is now.
pub async fn look(id: &str) -> Result<Page, String> {
    run(id, LOOK).await
}

/// Do something that opens another page, and read that page when it is there.
async fn after(id: &str, act: Act) -> Result<Page, String> {
    #[derive(Deserialize)]
    struct Ready {
        ready: bool,
    }
    let _ = tokio::time::timeout(Duration::from_secs(3), shell::run_in(id, "window.__nijeshoLeft = 1, '1'".into())).await;
    shell::web(id, act);
    for _ in 0..60 {
        tokio::time::sleep(Duration::from_millis(300)).await;
        let state = run::<Ready>(id, "JSON.stringify({ ready: document.readyState === 'complete' && !window.__nijeshoLeft && location.href !== 'about:blank' })").await;
        if state.is_ok_and(|r| r.ready) {
            tokio::time::sleep(Duration::from_millis(500)).await; // many pages fill themselves after loading
            break;
        }
    }
    let page = look(id).await?;
    if page.url == "about:blank" {
        return Err("The page did not open. Check the address, or the internet connection.".into());
    }
    Ok(page)
}

pub async fn open(id: &str, url: String) -> Result<Page, String> {
    after(id, Act::Go(url)).await
}

/// Press a button, or put something in a field.
pub async fn touch(id: &str, n: usize, value: Option<&str>) -> Result<Page, String> {
    let script = match value {
        None => format!(r#"(() => {{ const e = document.querySelector('[data-nijesho="{n}"]'); if (!e) return '{{"ok":false}}'; e.scrollIntoView({{block:"center"}}); e.click(); return '{{"ok":true}}'; }})()"#),
        Some(v) => format!(r#"(() => {{ const e = document.querySelector('[data-nijesho="{n}"]'), v = {}; if (!e || e.type === "password") return '{{"ok":false}}';
  e.scrollIntoView({{block:"center"}}); e.focus();
  if (e.type === "checkbox" || e.type === "radio") {{ if (e.checked !== /^(yes|true|on|1)$/i.test(v)) e.click(); }}
  else if (e.tagName === "SELECT") {{ const o = [...e.options].find((o) => o.text.trim().toLowerCase() === v.trim().toLowerCase() || o.value === v); if (!o) return '{{"ok":false}}'; e.value = o.value; }}
  else if (e.isContentEditable) e.innerText = v;
  else {{ const p = e.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p, "value").set.call(e, v); }}
  e.dispatchEvent(new Event("input", {{ bubbles: true }})); e.dispatchEvent(new Event("change", {{ bubbles: true }})); return '{{"ok":true}}'; }})()"#, serde_json::to_string(v).unwrap_or_default()),
    };
    #[derive(Deserialize)]
    struct Did {
        ok: bool,
    }
    if !run::<Did>(id, &script).await?.ok {
        return Err("This is no longer on the page, or it can't take that value. Look at the page again.".into());
    }
    tokio::time::sleep(Duration::from_millis(if value.is_some() { 150 } else { 1500 })).await;
    for _ in 0..25 {
        if let Ok(p) = look(id).await {
            return Ok(p);
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
    Err("The page did not answer.".into())
}

/// What someone typed in the address bar. Words that are no address become a search.
pub fn address(typed: &str) -> Option<String> {
    let t = typed.trim();
    if t.is_empty() {
        return None;
    }
    let (start, rest) = t.split_once("://").map_or(("", t), |(a, b)| (a, b));
    if !start.is_empty() {
        return (matches!(start.to_lowercase().as_str(), "http" | "https") && !rest.is_empty() && !t.contains(char::is_whitespace)).then(|| t.to_string());
    }
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let name = host.split(':').next().unwrap_or("");
    let local = name == "localhost" || name.parse::<std::net::IpAddr>().is_ok();
    let looks = !t.contains(char::is_whitespace) && !t.contains('@') && name.contains('.') && !name.starts_with('.') && !name.ends_with('.') && name.rsplit('.').next().is_some_and(|end| end.chars().count() > 1 && !end.chars().all(|c| c.is_ascii_digit()));
    if local && !t.contains(char::is_whitespace) {
        return Some(format!("http://{t}"));
    }
    if looks {
        return Some(format!("https://{t}"));
    }
    reqwest::Url::parse_with_params("https://www.google.com/search", [("q", t)]).ok().map(Into::into)
}

#[cfg(test)]
mod tests {
    use super::address;

    #[test]
    fn typed_addresses() {
        let is = |a: &str, b: &str| assert_eq!(address(a).as_deref(), Some(b), "{a}");
        is("example.com/a?b=1", "https://example.com/a?b=1");
        is(" http://example.com ", "http://example.com");
        is("localhost:3000", "http://localhost:3000");
        is("192.168.0.1", "http://192.168.0.1");
        is("3.5", "https://www.google.com/search?q=3.5");
        is("price of paper", "https://www.google.com/search?q=price+of+paper");
        is("কাগজের দাম", "https://www.google.com/search?q=%E0%A6%95%E0%A6%BE%E0%A6%97%E0%A6%9C%E0%A7%87%E0%A6%B0+%E0%A6%A6%E0%A6%BE%E0%A6%AE");
        assert_eq!(address("file:///c:/secret.txt"), None);
        assert_eq!(address("javascript://x"), None);
        assert_eq!(address("  "), None);
    }
}
