// The web browser beside a chat. The page itself is a window of the system that lies over this column, so this part has the
// bar above it, and keeps the window in its place.
import { ask } from "./server.js";
import { h, icon } from "./dom.js";

const D = { back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", again: "M20 12a8 8 0 1 1-2.500-5.800M20 4v5h-5", out: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" };

export class WebPane {
  constructor(app, chat) {
    this.app = app;
    this.id = chat;
    this.url = "";
    const act = (name) => () => this.act({ act: name });
    this.box = h("input", { ariaLabel: "Web address", placeholder: "Search or type an address", spellcheck: false, autocomplete: "off" });
    this.box.addEventListener("focus", () => this.box.select());
    const button = (label, d, f) => h("button", { type: "button", className: "ico tip down", ariaLabel: label, onclick: f }, icon(d));
    const bar = h("form", { className: "webbar", onsubmit: (e) => { e.preventDefault(); this.go(this.box.value); } }, button("Back", D.back, act("back")), button("Forward", D.next, act("forward")), button("Load again", D.again, act("reload")), this.box, button("Open in your own browser", D.out, () => this.url && app.page(this.url)));
    this.area = h("div", { className: "webarea" }, h("div", { className: "webhome" }, h("h2", { textContent: "Where do you want to go?" }), h("p", { textContent: "Type an address or a question in the bar above. Or ask Nijesho in the chat to look something up." }), this.note = h("p", { className: "warn", hidden: true })));
    this.node = h("div", { className: "pane" }, bar, this.area);
    this.eye = new ResizeObserver(() => this.place());
    this.eye.observe(this.area);
  }
  act(o) { return this.app.act(() => ask("web", { id: this.id, ...o })); }
  async go(url) { if (url.trim() && await this.act({ act: "go", url })) this.opened(); }
  opened(url) { this.open = true; if (url) this.at(url); this.last = ""; this.place(); }
  at(url) { this.url = url; if (document.activeElement !== this.box) this.box.value = url; }
  /** Called after every change on the screen. The page is hidden when something of the app has to lie over it. */
  show(on) { if (on !== this.on) { this.on = on; this.place(); } }
  place() {
    if (!this.open) return;
    const b = this.area.getBoundingClientRect(), at = [b.left / innerWidth, b.top / innerHeight, b.width / innerWidth, b.height / innerHeight], seen = this.on && this.area.isConnected && b.width > 40;
    const now = seen ? at.join() : "hide";
    if (now === this.last) return;
    this.last = now;
    ask("web", seen ? { id: this.id, act: "place", at } : { id: this.id, act: "hide" }).catch(() => {});
  }
  heard(e) {
    if (e.url) this.at(e.url);
    if (e.title) this.title = e.title;
    if (e.busy !== undefined) this.node.classList.toggle("busy", e.busy);
    const t = e.blocked ? `This address can't be opened here: ${e.blocked}` : e.trouble;
    if (t) { this.note.textContent = t; this.note.hidden = false; }
  }
  close() { this.eye.disconnect(); this.open = false; ask("web", { id: this.id, act: "close" }).catch(() => {}); }
}
