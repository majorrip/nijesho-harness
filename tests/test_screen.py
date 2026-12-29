"""The page in a real browser (Chrome or Chromium): the main pages open without an error, and hostile documents stay documents."""
import os
import base64
import shutil

import pytest
from conftest import ROOT, App

play = pytest.importorskip("playwright.sync_api")
FILES = ROOT / "tests/files"


@pytest.fixture(scope="module")
def page(tmp_path_factory, model):
    app = App(tmp_path_factory.mktemp("screen"), model)
    app.post("settings", setup=True)
    with play.sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=shutil.which("google-chrome") or shutil.which("chromium"), args=["--no-sandbox"])
        p = b.new_page(viewport={"width": 1400, "height": 860})
        p.errors, p.app = [], app
        p.on("pageerror", lambda e: p.errors.append(str(e.stack)))
        p.goto(app.link)
        p.wait_for_function("window.nijesho?.state.open")
        yield p
        b.close()
    app.stop()


def test_email_and_calendar(page):
    from test_google import sign
    app = page.app
    page.evaluate("nijesho.openMail()")
    page.get_by_text("Your email, here").wait_for()
    app.connect()
    sign(app)
    page.get_by_text("New prices").click()
    page.get_by_text("(goes to evil.example)").wait_for()
    assert page.evaluate("[window.bad, document.querySelectorAll('.lbody img, .lbody script').length]") == [None, 0]
    page.get_by_role("button", name="Email", exact=True).last.click()
    page.get_by_text("Invoice 204").click()
    page.get_by_role("button", name="Reply to everyone").click()
    assert page.get_by_label("Cc").input_value() == "boss@traders.com" and "karim@traders.com" in page.get_by_label("To", exact=True).input_value()
    page.locator("#mailtext").fill("ধন্যবাদ")
    fits(page, "a reply")
    page.get_by_role("button", name="Send", exact=True).click()
    page.get_by_text("The email is sent").wait_for()
    page.evaluate("nijesho.openCalendar()")
    page.get_by_role("button", name="New event").click()
    page.get_by_label("Name", exact=True).fill("Dentist")
    fits(page, "a new event")
    page.get_by_role("button", name="Save", exact=True).click()
    page.locator(".evrow").get_by_text("Dentist").wait_for()


def fits(page, what):
    for width in [1400, 900, 420]:
        page.set_viewport_size({"width": width, "height": 860})
        page.wait_for_timeout(100)
        assert page.evaluate("Math.max(...[...document.querySelectorAll('main .page')].map((x) => x.scrollWidth - x.clientWidth))") <= 0, f"{what} is too wide for {width}"
    page.set_viewport_size({"width": 1400, "height": 860})


def test_every_page_at_every_width(page):
    for width in [1400, 900, 420]:
        page.set_viewport_size({"width": width, "height": 860})
        for view in ["chat", "skills", "import", "make", "agents", "plugins", "mail", "calendar", "ownplugin", "settings", "usage", "activity", "memory", "help"]:
            page.evaluate("(v) => nijesho.go(v)", view)
            for tab in ["you", "ai", "privacy", "jobs", "updates"] if view == "settings" else [""]:
                page.evaluate("(setTab) => setTab && nijesho.setState({ setTab })", tab)
                page.wait_for_timeout(120)
                wide = page.evaluate("document.documentElement.scrollWidth - innerWidth")
                assert wide <= 0, f"{view} {tab} is {wide} wider than a window of {width}"
    page.set_viewport_size({"width": 1400, "height": 860})
    page.evaluate("nijesho.go('chat')")
    assert not page.errors


HOSTILE = r"""async ([data, end, runs]) => {
  const { Package } = await import("/office/package.js"), [file, name] = { docx: ["word", "WordPane"], xlsx: ["sheet", "SheetPane"], pptx: ["slides", "SlidePane"] }[end];
  const Pane = (await import(`/office/${file}.js`))[name], bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer, real = Package.prototype.text;
  const traps = ["&quot;&gt;&lt;evil-x a=&quot;", "'&gt;&lt;evil-x a='", "&lt;evil-x&gt;", "&lt;/style&gt;&lt;evil-x&gt;", ";&quot; evil=&quot;1", "&amp;quot;&gt;&lt;evil-x&gt;"];
  let seed = 0, opened = 0; const found = [], chance = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, trap = () => traps[Math.floor(chance() * traps.length)];
  Package.prototype.text = async function (part) {
    const t = await real.call(this, part);
    if (t === null || /Content_Types|\.rels$/.test(part)) return t;
    return t.replace(/([\w:]+)="([^"]*)"/g, (all, k, v) => (/xmlns|encoding|version|standalone|^r:id$/.test(k) || chance() > 0.06 ? all : `${k}="${chance() < 0.5 ? v : ""}${trap()}"`))
      .replace(/>([^<>]{1,60})</g, (all, v) => (v.trim() && chance() < 0.06 ? `>${v}${trap()}<` : all));
  };
  try {
    for (let i = 1; i <= runs; i++) {
      seed = i * 7919;
      const box = document.createElement("div"); box.style.cssText = "position:fixed;inset:0 500px 0 0;z-index:99;background:#fff"; document.body.append(box);
      try { const p = new Pane(nijesho, nijesho.state.chat, "", `x.${end}`); box.append(p.node); await p.load(bytes.slice(0)); await new Promise((r) => setTimeout(r, 20)); opened++; } catch { /* too damaged to open is fine */ }
      const bad = document.querySelector("evil-x,[evil]"); if (bad) found.push(bad.parentElement.outerHTML.slice(0, 300));
      box.remove(); document.querySelectorAll("evil-x,[evil]").forEach((x) => x.remove());
    }
  } finally { Package.prototype.text = real; }
  return { opened, found };
}"""


@pytest.mark.parametrize("name", ["bijoy.docx", "invoices.xlsx", "slides.pptx"])
def test_hostile_documents(page, name):
    r = page.evaluate(HOSTILE, [base64.b64encode((FILES / name).read_bytes()).decode(), name.split(".")[-1], 30])
    assert r["opened"] > 15 and not r["found"] and not page.errors


def test_new_chats_keep_the_chosen_model_and_the_side_leaves_room(page):
    page.set_viewport_size({"width": 1145, "height": 860})
    page.evaluate("nijesho.save({ widths: { side: 900 }, picks: { x: { m: 'small', e: 'low' } } })")
    page.evaluate("nijesho.newChat()")
    page.evaluate("nijesho.setState({ rightOpen: true })")
    page.wait_for_function("nijesho.state.open.picks.x?.m === 'small'")
    page.wait_for_timeout(120)
    assert page.evaluate("document.querySelector('.right').getBoundingClientRect().width") < 400
    page.evaluate("nijesho.save({ widths: null, picks: null })")
    page.set_viewport_size({"width": 1400, "height": 860})


def test_an_older_chat_comes_in_with_the_hash_key(page):
    app = page.app
    app.connect()
    old = app.new()
    app.ask(old, [["write_file", {"path": "brought.txt", "content": "x"}]])
    page.evaluate("nijesho.newChat()")
    page.wait_for_function("nijesho.state.open.id !== '%s' && nijesho.state.chats.some((c) => c.id === '%s' && !c.empty)" % (old, old))
    page.locator("main textarea").first.press_sequentially("#")
    page.get_by_text("Bring in an older chat").wait_for()
    page.keyboard.press("Enter")
    page.locator(".right").get_by_text("brought.txt").wait_for()
    page.get_by_text("Take it out again").click()
    page.locator(".right").get_by_text("brought.txt").wait_for(state="detached")
    assert not page.errors


def test_a_new_chat_is_empty_on_the_screen(page):
    """An empty chat is used again. It must not keep a folder, an older chat or a file from before."""
    app = page.app
    app.connect()
    used = app.new()
    app.ask(used, [["write_file", {"path": "old test.txt", "content": "x"}]])
    (app.office / "Nijesho test.docx").write_text("x")
    app.post("folder")  # the folder of the first setup
    folder = app.get("start")["settings"]["folder"]
    page.evaluate("nijesho.newChat()")
    page.wait_for_function("nijesho.state.open?.empty !== false && nijesho.state.settings.folder")
    id = page.evaluate("nijesho.state.chat")
    for picks in [None, {"x": {"m": "small", "e": "low"}}]:
        page.evaluate("(picks) => nijesho.save({ picks })", picks)
        app.post("chat", id=id, folder=folder)  # as versions before 0.10.1 left it
        app.post("refer", chat=id, old=used)
        assert app.get("files", chat=id)["files"]
        page.evaluate("nijesho.refresh()")
        page.wait_for_timeout(300)
        page.get_by_text("New chat").first.click()
        page.locator(".right").get_by_text("No files yet").wait_for()
        assert page.evaluate("nijesho.state.chat") == id and page.locator(".right").get_by_text("test.").count() == 0
        chat = app.get("chat", id=id)
        assert chat["folder"] == "" and not chat["refs"]
    page.evaluate("nijesho.save({ picks: null })")


def test_the_workflow_can_be_dragged(page):
    where = lambda: page.evaluate("(() => { const n = document.querySelector('.flowbox .node').getBoundingClientRect(); return [n.x, n.y]; })()")
    page.evaluate("nijesho.go('agents')")
    page.get_by_text("New agent").first.click()
    page.get_by_text("Start with an empty workflow").click()
    page.locator(".flowbox .node").wait_for()
    page.wait_for_timeout(200)

    def drag(x, y, dx, dy):
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=3)
        page.mouse.up()
        page.wait_for_timeout(100)

    a = where()
    drag(a[0], a[1] + 200, 150, -90)  # the empty space moves everything
    b = where()
    assert [round(b[0] - a[0]), round(b[1] - a[1])] == [150, -90]
    drag(b[0] + 40, b[1] + 20, 60, 50)  # a step moves alone
    c = where()
    assert [round(c[0] - b[0]), round(c[1] - b[1])] == [60, 50]
    page.mouse.move(*c)
    page.keyboard.down("Control")
    page.mouse.wheel(0, -100)
    page.keyboard.up("Control")
    page.wait_for_timeout(200)
    assert page.evaluate("nijesho.state.zoom") > 1.1 and abs(where()[0] - c[0]) < 2  # bigger, around the mouse
    assert not page.errors


def test_claude_code_beside_a_chat(page):
    app = page.app
    page.evaluate("nijesho.newChat()")
    page.wait_for_function("nijesho.state.open?.id === nijesho.state.chat")
    id = page.evaluate("nijesho.state.chat")
    page.evaluate("nijesho.setState({ note: null })")  # a notice from another test lies over the button
    page.get_by_label("Open a thread or a program").click()
    page.get_by_text("Claude Code", exact=True).click()
    page.get_by_role("button", name="Start Claude Code").click()
    shown = lambda: page.evaluate("(() => { const b = nijesho.pane().view.term?.buffer.active; let t = ''; for (let i = 0; b && i < b.length; i++) t += b.getLine(i).translateToString(true) + '\\n'; return t; })()")

    def wait(words):
        app.until(lambda: words in shown() or page.wait_for_timeout(30))

    wait("HELLO")
    page.keyboard.type("বাংলা\n")
    wait("you said বাংলা")
    before = page.evaluate("[nijesho.pane().view.term.rows, nijesho.pane().view.term.cols].join(' ')")
    page.get_by_label("Full width").click()
    page.wait_for_timeout(300)
    page.locator(".termarea").click()
    page.keyboard.type("size\n")
    now = page.evaluate("[nijesho.pane().view.term.rows, nijesho.pane().view.term.cols].join(' ')")
    assert now != before
    wait(now)  # the program heard of the new size
    chat = app.get("chat", id=id)
    assert chat["title"] == "Claude Code" and [f["path"] for f in app.get("files", chat=id)["files"]] == ["made-বাংলা.txt"]
    # A new chat is another one, and does not get this folder.
    page.evaluate("nijesho.newChat()")
    page.wait_for_function("nijesho.state.chat !== '%s'" % id)
    page.evaluate("nijesho.goChat('%s').then(() => nijesho.showPane(nijesho.state.panes.find((p) => p.type === 'code').id))" % id)
    page.locator(".termarea").click()
    page.keyboard.type("crash\n")
    page.get_by_text("Claude Code stopped").wait_for()
    page.get_by_role("button", name="Back", exact=True).click()
    page.get_by_role("button", name="Go on where you stopped").click()
    wait("args=--continue")
    page.get_by_label("Close", exact=True).last.click()
    page.get_by_role("button", name="Close it").click()
    page.wait_for_function("!nijesho.state.panes.length")
    app.until(lambda: not any("fake_code" in line and str(app.tmp) in line for line in running()))
    assert not page.errors


def running():
    import subprocess
    out = []
    for p in subprocess.run(["pgrep", "-f", "fake_code.sh"], capture_output=True, text=True).stdout.split():
        try:
            out.append(f"fake_code {os.readlink(f'/proc/{p}/cwd')}")
        except OSError:
            pass
    return out


def test_no_other_page_can_type_into_claude_code(page):
    app = page.app
    head = {"Connection": "Upgrade", "Upgrade": "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="}
    for origin in ["http://evil.example", "http://localhost:1", ""]:
        r = app.web.get("/api/claude/open", params={"chat": app.new()}, headers={**head, "Origin": origin})
        assert r.status_code == 403
    import httpx
    r = httpx.get(f"{app.base}/api/claude/open", params={"chat": app.new()}, headers={**head, "Origin": app.base}, trust_env=False)
    assert r.status_code == 401  # the page's secret is missing


def test_connect_an_ai_is_a_normal_button(page):
    page.evaluate("nijesho.go('chat')")
    page.evaluate("nijesho.setState((s) => ({ ai: { ...s.ai, list: [] } }))")
    chip = page.get_by_label("Connect an AI")
    chip.wait_for()
    assert chip.bounding_box()["height"] <= 40


def test_a_claude_plan_is_offered_where_an_ai_is_connected(page):
    page.evaluate("nijesho.newChat()")
    page.wait_for_function("nijesho.state.open?.id === nijesho.state.chat")
    page.evaluate("nijesho.setState({ note: null, wide: false }); nijesho.go('email')")
    page.evaluate("nijesho.addAi()")
    page.get_by_role("button", name="Open Claude Code").click()
    page.get_by_role("button", name="Start Claude Code").wait_for()
    assert page.locator("main .box textarea").count() == 1  # the chat is there too
    assert not page.errors
