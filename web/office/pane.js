// What the Word, Excel and PowerPoint editors have in common: the bar with buttons, menus, undo, saving, older versions,
// and the box at the bottom that asks the AI for a change.
import { ask } from "../server.js";
import { h, icon } from "../dom.js";
import { ICON } from "../words.js";
import { Package } from "./package.js";

const when = (at) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Read a file of a chat, or an older version of it. */
export async function fetchFile(chat, path, at) {
  const r = await fetch(`/api/paper?${new URLSearchParams({ chat, path, ...(at ? { at } : {}) })}`);
  if (!r.ok) { let t = await r.text(); try { t = JSON.parse(t).detail || t; } catch { /* a short text */ } throw new Error(t); }
  return { data: await r.arrayBuffer(), version: r.headers.get("etag") || "" };
}
export async function blank(end) { return (await fetch(`/office/blank.${end}`)).arrayBuffer(); }

export class OfficePane {
  /** kind: doc, sheet or deck. path is empty for a new file. */
  constructor(app, chat, kind, path, name) {
    Object.assign(this, { app, chat, kind, path, name, version: "", dirty: false, past: [], future: [] });
    this.bar = h("div", { className: "obar", role: "toolbar", ariaLabel: "Tools" });
    this.body = h("div", { className: "obody" });
    this.said = h("p", { className: "osaid", role: "status", hidden: true });
    this.list = h("div", { className: "olist" });
    this.wish = h("input", { className: "in", ariaLabel: "Tell Nijesho what to change", placeholder: "Tell Nijesho what to change", autocomplete: "off" });
    this.go = h("button", { className: "btn", textContent: "Change it" });
    this.foot = h("div", { className: "ofoot" }, this.list, this.said, h("form", { className: "oask", onsubmit: (e) => { e.preventDefault(); this.think(); } }, this.wish, this.go));
    this.node = h("div", { className: "pane office" }, this.bar, this.body, this.foot);
    this.saveBtn = h("button", { className: "btn2 osave", onclick: () => this.save() });
    this.node.addEventListener("keydown", (e) => {
      const key = e.key.toLowerCase();
      if (e.key === "Escape" && this.menu) { e.stopPropagation(); return this.shut(); }
      if (!e.ctrlKey && !e.metaKey || e.altKey) return;
      if (key === "s") { e.preventDefault(); this.save(); }
      if (this.wish === e.target) return;
      if (key === "z" || key === "y") { e.preventDefault(); key === "y" || e.shiftKey ? this.redo() : this.undo(); }
      if (key === "f" && this.find) { e.preventDefault(); this.find(); }
      if (key === "p") { e.preventDefault(); this.print(); }
    });
    this.extra = h("span", { className: "row2" });
    this.mark(false);
  }
  async start() {
    let f = { data: null, version: "" };
    if (this.path) f = await fetchFile(this.chat, this.path);
    else f.data = await blank({ doc: "docx", sheet: "xlsx", deck: "pptx" }[this.kind]);
    this.version = f.version;
    try { await this.load(f.data); } catch (e) {
      console.error(e);
      throw e instanceof TypeError || e instanceof RangeError ? new Error("This file could not be opened. A part of it is damaged or missing.") : e;
    }
    return this;
  }

  // ---------- small parts ----------
  tool(name, d, f, end) { const b = h("button", { type: "button", className: `tool${end ? " end" : ""}`, ariaLabel: name, onmousedown: (e) => e.preventDefault(), onclick: () => { this.shut(); f(); } }, icon(d)); return b; }
  gap() { return h("span", { className: "gap", ariaHidden: "true" }); }
  group(...x) { return h("span", { className: "ogroup" }, ...x); }
  /** A button that opens a menu. `items` gives [{label, about, d, tone, on, go}] or a page element. */
  drop(button, title, items, wide) {
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("mousedown", (e) => e.preventDefault());
    button.addEventListener("click", () => {
      if (this.menuOf === button) return this.shut();
      this.shut();
      const what = items(), menu = h("div", { className: "menu omenu", style: `width:${wide || 300}px` }, title && h("p", { className: "mt", textContent: title }));
      menu.append(...(Array.isArray(what) ? what.map((x) => x instanceof Node ? x : h("button", { type: "button", className: `mi${x.on ? " on" : ""}`, onmousedown: (e) => e.preventDefault(), onclick: () => { this.shut(); x.go(); } }, x.look ? h("span", { style: x.look, textContent: x.label }) : null, x.look ? null : h("span", { className: `tile ${x.tone || ""}` }, icon(x.d)), x.look ? null : h("span", { style: "min-width:0" }, h("b", { textContent: x.label }), h("small", { textContent: x.about || "" })))) : [what]));
      this.node.append(menu);
      menu.addEventListener("keydown", (e) => { const all = [...menu.querySelectorAll("button.mi")], i = all.indexOf(document.activeElement), to = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (e.key === "Escape") { e.stopPropagation(); this.shut(); } else if (to && i >= 0) { e.preventDefault(); e.stopPropagation(); all[(i + to + all.length) % all.length].focus(); } });
      const b = button.getBoundingClientRect(), a = this.node.getBoundingClientRect(), w = menu.offsetWidth;
      menu.style.left = `${Math.max(8, Math.min(b.left - a.left, a.width - w - 8))}px`;
      menu.style.top = `${b.bottom - a.top + 6}px`;
      menu.style.maxHeight = `${a.bottom - b.bottom - 20}px`;
      this.menu = menu; this.menuOf = button; button.setAttribute("aria-expanded", "true");
      this.away = (e) => { if (!menu.contains(e.target) && !button.contains(e.target)) this.shut(); };
      setTimeout(() => this.menu === menu && document.addEventListener("pointerdown", this.away, true));
    });
    return button;
  }
  shut() { if (!this.menu) return; this.menu.remove(); this.menuOf.setAttribute("aria-expanded", "false"); this.menu = this.menuOf = null; document.removeEventListener("pointerdown", this.away, true); }
  dropTool(name, d, title, items, wide) { return this.drop(h("button", { type: "button", className: "tool", ariaLabel: name, style: "width:46px" }, icon(d), icon("M7 10l5 5 5-5", 14)), title, items, wide); }
  /** Ask for a few texts. Gives them back, or null. */
  form(title, fields, yes = "OK") {
    return new Promise((done) => {
      this.shut();
      const boxes = fields.map(([label, value = "", hint = ""]) => typeof value === "boolean" ? h("input", { type: "checkbox", checked: value }) : h("input", { className: "in", value, placeholder: hint })), end = (v) => { d.remove(); done(v); };
      const d = h("form", { className: "oform", role: "dialog", ariaLabel: title, onsubmit: (e) => { e.preventDefault(); end(boxes.map((b) => (b.type === "checkbox" ? b.checked : b.value))); }, onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); end(null); } } }, h("b", { textContent: title }),
        ...fields.map(([label], i) => boxes[i].type === "checkbox" ? h("label", { className: "ocheck" }, boxes[i], label) : h("label", {}, h("span", { textContent: label }), boxes[i])), h("div", { className: "row2" }, h("button", { type: "button", className: "btn2", textContent: "Cancel", onclick: () => end(null) }), h("button", { className: "btn", textContent: yes })));
      this.node.append(d);
      (boxes[0] || d.querySelector(".btn")).focus();
      boxes[0]?.select?.();
    });
  }
  say(text) { this.said.textContent = text; this.said.hidden = !text; }

  // ---------- undo ----------
  /** Keep how it is now, before a change. Changes that follow each other quickly count as one. */
  snap(kind = "") {
    const t = Date.now();
    if (kind && kind === this.lastKind && t - this.lastAt < 900) { this.lastAt = t; return; }
    this.lastKind = kind; this.lastAt = t;
    this.past.push(this.state());
    if (this.past.length > 80) this.past.shift();
    this.future = [];
    this.mark(true);
  }
  undo() { if (this.past.length) { this.future.push(this.state()); this.restore(this.past.pop()); this.lastKind = ""; this.mark(true); } }
  redo() { if (this.future.length) { this.past.push(this.state()); this.restore(this.future.pop()); this.lastKind = ""; this.mark(true); } }

  // ---------- files ----------
  mark(dirty) { if (dirty) this.say(""); this.dirty = dirty; this.edits = (this.edits || 0) + 1; this.saveBtn.textContent = dirty ? "Save" : this.path ? "Saved" : "Save"; this.saveBtn.classList.toggle("off", !dirty && !!this.path); }
  async write(path, blob, seen, force) { return ask("paper", blob, { chat: this.chat, path, seen, ...(force ? { force: "true" } : {}) }); }
  async save(force) {
    if (this.saving) return false;
    this.saving = true;
    try {
      const end = { doc: ".docx", sheet: ".xlsx", deck: ".pptx" }[this.kind];
      let path = this.path;
      if (!path) {
        const got = await this.form("Save as", [["Name of the file", this.name]], "Save");
        if (!got || !got[0].trim()) return false;
        path = got[0].trim().replace(/[\\/:*?"<>|]/g, "-");
        if (!path.toLowerCase().endsWith(end) && !(this.kind === "sheet" && /\.csv$/i.test(path))) path += end;
      }
      const edits = this.edits, r = await this.write(path, await this.pack(path), this.version, force);
      if (r.changed) {
        this.saving = false;
        return await this.app.sure("This file was changed by something else", `${path} is not the same as when you opened it here. If you save now, your version replaces it. The other one stays under Older versions.`, "Save mine") ? this.save(true) : false;
      }
      this.path = r.path; this.version = r.version;
      this.name = r.path.split("/").pop();
      this.app.namePane(this);
      if (edits === this.edits) this.mark(false); else this.saveBtn.textContent = "Save"; // typed on while it was saving
      return true;
    } catch (e) { this.app.say(e.message); return false; } finally { this.saving = false; }
  }
  /** Save a changed copy under another name, and leave this file as it is. */
  async copy(blob, path) { const r = await this.app.act(() => this.write(path, blob, "")); if (r) this.app.say(`Saved as ${r.path}.`); return r; }
  beside(more, end) { const name = this.path || this.name, i = name.lastIndexOf("."); return `${i > 0 ? name.slice(0, i) : name}${more}${end || (i > 0 ? name.slice(i) : "")}`; }
  async leave() {
    if (!this.dirty) return true;
    const a = await new Promise((done) => {
      const pick = (label, cls, v) => h("button", { type: "button", className: cls, textContent: label, onclick: () => { d.remove(); done(v); } }), d = h("div", { className: "oform", role: "dialog", ariaLabel: "Save your changes?", onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); d.remove(); done("stay"); } } }, h("b", { textContent: "Save your changes?" }), h("p", { textContent: `If you don't save, what you changed in ${this.name} is lost.` }), h("div", { className: "row2" }, pick("Stay here", "btn2", "stay"), pick("Don't save", "btn2", "drop"), pick("Save", "btn", "save")));
      this.node.append(d);
      d.querySelector(".btn").focus();
    });
    return a === "save" ? this.save() : a === "drop";
  }
  close() { this.shut(); clearTimeout(this.later); this.pack_?.close(); this.gone = true; }
  changed() { clearTimeout(this.later); this.later = setTimeout(() => this.heard().catch((e) => this.say(e.message)), 150); }
  /** The file was changed by the AI in the chat, or by another program. */
  async heard() {
    if (!this.path || this.saving) return;
    const f = await fetchFile(this.chat, this.path).catch(() => null);
    if (!f || f.version === this.version || this.gone) return;
    if (this.dirty) return this.say("This file was also changed outside this editor. Save to keep yours, or close and open it again to see the other one.");
    this.version = f.version;
    await this.load(f.data);
    this.mark(false);
    this.say("Shown again, because the file was changed.");
  }
  async older() {
    if (!this.path) return this.app.say("Save this file first. Older versions are kept from then on.");
    const all = await this.app.act(() => ask("paper/versions", undefined, { chat: this.chat, path: this.path }));
    if (!all) return;
    const list = h("div", { className: "oform", role: "dialog", ariaLabel: "Older versions" }, h("b", { textContent: "Older versions" }), all.length < 2 ? h("p", { textContent: "There is no older version yet. One is kept each time you save." }) : null,
      ...all.slice(1).map((v) => h("div", { className: "row2 overs" }, h("span", { style: "flex:1", textContent: when(v.at) }), this.compare ? h("button", { className: "btn2", textContent: "Compare", onclick: () => { list.remove(); this.withOld(v.at, (d) => this.compare(d, when(v.at))); } }) : null, h("button", { className: "btn2", textContent: "Go back to it", onclick: () => { list.remove(); this.withOld(v.at, async (d) => { await this.load(d); this.mark(true); this.say(`This is the version of ${when(v.at)}. Press Save to keep it.`); }); } }))),
      h("button", { className: "btn2", textContent: "Close", onclick: () => list.remove() }));
    this.node.append(list);
  }
  withOld(at, f) { return this.app.act(async () => f((await fetchFile(this.chat, this.path, at)).data)); }
  open(data) { this.pack_?.close(); return (this.pack_ = new Package(data)); }
  fileMenu(more = []) {
    const b = h("button", { type: "button", className: "btn2" }, icon(ICON.file, 18), "File");
    return this.drop(b, { doc: "This document", sheet: "This sheet", deck: "These slides" }[this.kind], () => [
      { d: ICON.clock, label: "Older versions", about: "Go back to an earlier version", go: () => this.older() }, ...more,
      { d: ICON.down, tone: "green", label: "Print or save as PDF", about: "Choose “Save as PDF” as the printer", go: () => this.print() },
      { d: ICON.up, tone: "navy", label: "Open in the other program", about: "Word, Excel or PowerPoint, if you have it", go: async () => { if ((!this.dirty && this.path) || await this.save()) this.app.act(() => ask("open", { chat: this.chat, path: this.path })); } },
    ]);
  }
  /** Print only this page element, with everything else hidden. */
  printNode(node, css) {
    const box = h("div", { id: "print" }, h("style", { textContent: css }), node);
    document.body.append(box);
    document.body.classList.add("printing");
    const done = () => { box.remove(); document.body.classList.remove("printing"); removeEventListener("afterprint", done); };
    addEventListener("afterprint", done);
    setTimeout(() => print(), 60);
  }

  // ---------- asking the AI ----------
  async think(wish = this.wish.value.trim()) {
    if (!wish || this.busy) return;
    this.busy = true;
    this.go.disabled = true;
    this.say("");
    const wait = h("div", { className: "busy", role: "status" }, h("i"), h("i"), h("i"), h("span", { textContent: "Nijesho is working on it" }));
    this.foot.prepend(wait);
    try {
      const r = await ask("paper/ask", { chat: this.chat, kind: this.kind, wish, text: this.telling() });
      if (this.gone) return;
      const list = Array.isArray(r.changes) ? r.changes : [], done = list.length ? await this.apply(list) : 0;
      this.say([r.say, list.length > done ? `${list.length - done} of ${list.length} changes did not fit and were left out.` : ""].filter(Boolean).join(" ") || "Nothing was changed.");
      this.wish.value = "";
    } catch (e) { this.say(e.message === "NO_AI" ? "Connect an AI first. Press the name of the AI in the message box." : e.message); } finally { this.busy = false; this.go.disabled = false; wait.remove(); }
  }
}
