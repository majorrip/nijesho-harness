// Claude Code beside a chat: Anthropic's own program in a terminal. See rust/src/term.rs.
import { ask } from "./server.js";
import { h } from "./dom.js";

let parts;
const load = () => (parts ||= (async () => {
  document.head.append(h("link", { rel: "stylesheet", href: "/term/xterm.css" }));
  const [{ Terminal }, { FitAddon }] = await Promise.all([import("./term/xterm.mjs"), import("./term/addon-fit.mjs")]);
  return { Terminal, FitAddon };
})());

export class CodePane {
  constructor(app, chat) {
    this.app = app;
    this.chat = chat;
    this.node = h("div", { className: "pane" });
    this.eye = new ResizeObserver(() => this.fit());
    this.home();
  }
  /** What it is, before anything starts. */
  async home(note = "") {
    const d = await this.app.act(() => ask("claude", undefined, { chat: this.chat }));
    if (!d || this.closed) return;
    const button = (label, job, first) => h("button", { type: "button", className: first ? "btn" : "btn2", onclick: () => this.start(job) }, label);
    const p = (textContent, className = "") => h("p", { textContent, className });
    this.node.replaceChildren(h("div", { className: "webarea" }, h("div", { className: "codehome" },
      h("h2", { textContent: "Claude Code" }),
      p("Use the Claude plan you already pay for. This is Anthropic's own program, and you sign in to it in your browser. It needs a Pro, Max, Team or Enterprise plan. The free plan does not include it."),
      ...(note ? [p(note, "warn")] : []),
      d.found ? "" : p("It is not on this PC yet. This downloads it from Anthropic and installs it for you only, with this line:"),
      d.found ? "" : h("code", { textContent: d.install }),
      h("div", { className: "row2" }, ...(d.found ? [button(d.again ? "Go on where you stopped" : "Start Claude Code", d.again ? "again" : "", true), ...(d.again ? [button("Start new", "")] : [])] : [button("Install Claude Code", "install", true)])),
      h("h3", { textContent: "Good to know" }),
      h("ul", {}, ...[
        `It works in ${d.folder || "this chat's own folder in Documents, Nijesho"}.`,
        "What you write there and the files it reads go to Anthropic. Nijesho does not hide names or numbers for it.",
        "It asks its own questions before it changes files or runs commands. Undo in Nijesho does not cover its changes.",
        "It works by itself. The chat beside it still uses the AI you chose for Nijesho, and the two do not see each other's messages.",
      ].map((t) => h("li", { textContent: t }))))));
  }
  async start(job) {
    if (this.busy) return;
    this.busy = true;
    const got = await this.app.act(load);
    if (!got || this.closed) { this.busy = false; return; }
    const css = getComputedStyle(document.documentElement), c = (n) => css.getPropertyValue(n).trim();
    const area = h("div", { className: "termarea" });
    this.node.replaceChildren(area);
    // Always dark, because Claude Code starts with colours for a dark terminal.
    const term = this.term = new got.Terminal({ fontFamily: 'Consolas, "Cascadia Mono", "DejaVu Sans Mono", "Noto Sans Bengali", monospace', fontSize: 13, scrollback: 5000, cursorBlink: true, minimumContrastRatio: 4.5, screenReaderMode: false, theme: { background: "#1b1b1d", foreground: "#e8e8ea", cursor: "#e8e8ea", selectionBackground: "#4a4a55" } });
    this.fitter = new got.FitAddon();
    term.loadAddon(this.fitter);
    term.open(area);
    this.fitter.fit();
    const ws = this.ws = new WebSocket(`ws://${location.host}/api/claude/open?${new URLSearchParams({ chat: this.chat, job, cols: term.cols, rows: term.rows })}`), send = (t) => { if (ws.readyState === 1) ws.send(new TextEncoder().encode(t)); };
    ws.binaryType = "arraybuffer";
    let end = null;
    ws.onmessage = (e) => { if (typeof e.data === "string") end = JSON.parse(e.data); else term.write(new Uint8Array(e.data)); };
    ws.onclose = async () => {
      this.busy = false;
      if (this.closed || this.ws !== ws) return;
      this.ws = null;
      if (job === "install") {
        const d = end?.end === 0 && await ask("claude", undefined, { chat: this.chat }).catch(() => null);
        if (d?.found) { this.stop(); return this.start(""); }
        this.failed("The installation did not finish. What it wrote is above.");
      } else if (!end || end.trouble) { this.stop(); this.home(end?.trouble || "Claude Code could not be opened on this PC."); }
      else if (end?.end) this.failed(job === "again" ? "Claude Code stopped. If there is no earlier talk here, go back and press Start new." : "Claude Code stopped. What it wrote is above.");
      else { this.stop(); this.home(); }
    };
    term.onData(send);
    term.onBinary((t) => { if (ws.readyState === 1) ws.send(Uint8Array.from(t, (x) => x.charCodeAt(0))); });
    term.onResize(({ cols, rows }) => { if (ws.readyState === 1) ws.send(JSON.stringify({ size: [cols, rows] })); });
    term.attachCustomKeyEventHandler((e) => {
      const key = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey;
      if (key === "enter" && e.shiftKey) { if (e.type === "keydown") { e.preventDefault(); send("\x1b\r"); } return false; } // a new line, not send
      if (ctrl && key === "v") return false; // the browser pastes, and the terminal hears of it
      if (ctrl && key === "c" && term.hasSelection()) { if (e.type === "keydown") { e.preventDefault(); navigator.clipboard.writeText(term.getSelection()).catch(() => {}); term.clearSelection(); } return false; }
      return true;
    });
    this.eye.observe(area);
    term.focus();
  }
  failed(text) { this.node.append(h("div", { className: "termend" }, h("span", { textContent: text }), h("button", { type: "button", className: "btn2", textContent: "Back", onclick: () => { this.stop(); this.home(); } }))); this.fit(); }
  stop() { this.eye.disconnect(); this.term?.dispose(); this.term = null; }
  fit() { if (this.term && this.on !== false && this.node.isConnected && this.node.clientWidth > 80) this.fitter.fit(); }
  show(on) { if (on !== this.on) { this.on = on; if (on) requestAnimationFrame(() => this.fit()); } }
  leave() { return this.ws ? this.app.sure("Close Claude Code?", "It stops what it is doing. You can go on with the same talk later.", "Close it") : true; }
  close() { this.closed = true; const ws = this.ws; this.ws = null; ws?.close(); this.stop(); }
}
