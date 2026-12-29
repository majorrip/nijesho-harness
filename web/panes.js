// The programs beside a chat: the web browser and the editors. Each is a class with a page element of its own.
import { ask } from "./server.js";
import { ICON } from "./words.js";
import { WebPane } from "./pane-web.js";
import { MeetPane } from "./meet.js";
import { OldPane } from "./old.js";
import { CodePane } from "./term.js";

const WIDE = "M4 10V4h6M20 14v6h-6M4 4l6 6M20 20l-6-6", NARROW = "M10 4v6H4M14 20v-6h6M10 10L4 4M14 14l6 6";

/** Name, icon, colour and what it is for. */
export const PANES = {
  web: ["Web browser", ICON.web, "blue", "Look things up on a website"],
  sheet: ["Excel sheet", ICON.sheet, "green", "Numbers, formulas and charts"],
  doc: ["Word document", ICON.doc, "navy", "Write, or change a document you have"],
  deck: ["PowerPoint slides", ICON.deck, "amber", "Make slides and show them"],
  old: ["Old Bangla document", ICON.scan, "blue", "Make a scan or a Bijoy file into normal text"],
  code: ["Claude Code", "M4 5h16v14H4zM7 9l3 3-3 3M12 15h5", "", "Use your own Claude plan in Anthropic’s program"],
  meet: ["Meeting notes", ICON.meet, "", "Record, and get a summary and the tasks"],
};
/** The editors, loaded when one is first opened. */
const EDITORS = { sheet: () => import("./office/sheet.js").then((m) => m.SheetPane), doc: () => import("./office/word.js").then((m) => m.WordPane), deck: () => import("./office/slides.js").then((m) => m.SlidePane) };
const ENDS = { xlsx: "sheet", xlsm: "sheet", csv: "sheet", docx: "doc", pptx: "deck" };
/** The editor for a file, if there is one. */
export const editorOf = (path) => { const t = ENDS[path.split(".").pop().toLowerCase()]; return EDITORS[t] ? t : null; };
let made = 0;

export const panes = {
  panesHere(min) { return this.state.panes.filter((p) => p.chat === this.state.chat && !!p.min === min); },
  pane() { const p = this.state.panes.find((x) => x.id === this.state.right && x.chat === this.state.chat && !x.min); return p || null; },
  showPane(id) { this.setState((s) => ({ panes: s.panes.map((p) => (p.id === id ? { ...p, min: false } : p)), right: id, rightOpen: true, plus: false })); },
  addPane(p) { this.setState((s) => ({ panes: [...s.panes, p] })); this.showPane(p.id); return p; },
  async closePane(id) {
    const p = this.state.panes.find((x) => x.id === id);
    if (!p || p.view.leave && !await p.view.leave()) return;
    p.view.close?.();
    this.setState((s) => ({ panes: s.panes.filter((x) => x.id !== id), right: s.right === id ? "context" : s.right, wide: s.right === id ? false : s.wide }));
  },
  paneMenu() {
    return Object.entries(PANES).filter(([type]) => type !== "web" || this.state.window).map(([type, [label, d, tone, about]]) => ({ label, about, d, tone, go: () => this.openPane(type) }));
  },
  openPane(type, chat = this.state.chat) {
    this.setState({ plus: false });
    if (type === "web") {
      const old = this.state.panes.find((p) => p.type === "web" && p.chat === chat);
      if (old) { this.showPane(old.id); return old; }
      return this.addPane({ id: `web-${chat}`, type, chat, name: PANES.web[0], view: new WebPane(this, chat) });
    }
    if (type === "old") return this.addPane({ id: `old-${++made}`, type, chat, name: PANES.old[0], view: new OldPane(this, chat) });
    if (type === "code") {
      const old = this.state.panes.find((p) => p.type === type && p.chat === chat);
      if (old) { this.showPane(old.id); return old; }
      return this.addPane({ id: `code-${++made}`, type, chat, name: PANES.code[0], view: new CodePane(this, chat) });
    }
    if (type === "meet") {
      const old = this.state.panes.find((p) => p.type === type); // one microphone, one meeting
      if (old && old.chat === chat) { this.showPane(old.id); return old; }
      if (old?.view.ears) return this.say("A meeting is being recorded beside another chat. Stop that first.");
      if (old) this.closePane(old.id);
      return this.addPane({ id: `meet-${++made}`, type, chat, name: PANES.meet[0], view: new MeetPane(this, chat) });
    }
    return this.openEditor(type, chat, "");
  },
  /** Make a Word file of a simple text, and open it. */
  saveWord(chat, name, text) {
    return this.act(async () => {
      const r = await fetch("/api/paper/make", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      if (!r.ok) throw new Error("The Word file could not be made.");
      const { path } = await ask("paper", await r.arrayBuffer(), { chat, path: `${name.replace(/[\\/:*?"<>|\n\r\t]+/g, " ").trim().slice(0, 80) || "Document"}.docx` });
      if (this.state.right === "context") this.lookFiles();
      await this.openFile(path, chat);
      this.say(`Saved as ${path}`);
    });
  },
  /** Open a file of the chat: in an editor here, or in the program Windows has for it. */
  openFile(path, chat = this.state.chat) {
    const type = editorOf(path);
    return type ? this.openEditor(type, chat, path) : this.act(() => ask("open", { chat, path }));
  },
  async openEditor(type, chat, path) {
    const old = path && this.state.panes.find((p) => p.type === type && p.chat === chat && p.view.path === path);
    if (old) { this.showPane(old.id); return old; }
    return this.act(async () => {
      const Editor = await EDITORS[type](), view = new Editor(this, chat, path, path.split("/").pop());
      try { await view.start(); } catch (e) { view.close(); throw e; }
      return this.addPane({ id: `${type}-${++made}`, type, chat, name: view.name, view });
    });
  },
  /** Let the window fill the screen, for showing slides. Not in a browser, which has a way of its own. */
  wholeScreen(whole) { if (!this.state.window) return false; ask("front", { whole }).catch(() => {}); return true; },
  /** A file got its name, or another one. */
  namePane(view) { this.setState((s) => ({ panes: s.panes.map((p) => (p.view === view ? { ...p, name: view.name } : p)) })); if (this.state.right === "context") this.lookFiles(); },
  filesHeard(e) { for (const p of this.state.panes) if (p.chat === e.chat && e.by !== "editor") p.view.changed?.(); },
  webHeard(e) {
    if (e.download !== undefined) return this.say(e.ok ? `Saved in Downloads: ${String(e.download || "").split(/[\\/]/).pop()}` : "The download did not finish.");
    let p = this.state.panes.find((x) => x.type === "web" && x.chat === e.id);
    if (e.show) { // the AI opened a page
      if (!p) { const right = this.state.right; p = { id: `web-${e.id}`, type: "web", chat: e.id, name: PANES.web[0], view: new WebPane(this, e.id) }; this.setState((s) => ({ panes: [...s.panes, p], right: s.chat === e.id ? p.id : right, rightOpen: s.chat === e.id && innerWidth > 1080 ? true : s.rightOpen })); }
      return p.view.opened(e.url);
    }
    p?.view.heard(e);
  },
  paneVals(p) {
    const s = this.state, covered = s.plus || s.setup || s.sure || s.pull || !s.rightOpen || s.view !== "chat" || s.left && innerWidth <= 760;
    for (const x of s.panes) x.view.show?.(x === p && !covered);
    return { isPane: !!p, paneNode: p?.view.node || null, paneTools: p?.view.extra || null, paneName: p?.name || "", wideIcon: s.wide ? NARROW : WIDE, wideLabel: s.wide ? "Show the chat" : "Full width", paneWide: () => this.setState({ wide: !s.wide }), paneMin: () => this.setState({ panes: s.panes.map((x) => (x.id === p.id ? { ...x, min: true } : x)), right: "context", wide: false }), paneClose: () => this.closePane(p.id) };
  },
};
