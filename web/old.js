// Old Bangla documents: files typed in Bijoy, and pages that are only a picture. Both become normal text that can be edited.
import { ask } from "./server.js";
import { h, icon } from "./dom.js";
import { ICON } from "./words.js";

const D = { turn: "M20 11a8 8 0 1 0-2 6M20 5v6h-6", prev: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", copy: "M9 9h11v11H9zM5 15H4V4h11v1" };
const mark = (d) => { const i = icon(d); i.setAttribute("class", "i"); return i; };
const bytes = async (path, body, query) => { const r = await fetch(`/api/${path}${query ? `?${new URLSearchParams(query)}` : ""}`, { method: "POST", body }); if (!r.ok) { const t = await r.text(); let d; try { d = JSON.parse(t).detail; } catch { /* a short text */ } throw new Error(d || t); } return r; };

export class OldPane {
  constructor(app, chat) {
    Object.assign(this, { app, chat, name: "Old Bangla document", tab: "scan" });
    this.seg = h("div", { className: "seg", role: "group", ariaLabel: "Kind of document" });
    this.tools = h("span", { className: "row2 oldtools" });
    this.body = h("div", { className: "meet" });
    this.node = h("div", { className: "pane" }, h("div", { className: "row2 oldbar" }, this.seg, h("span", { style: "flex:1" }), this.tools), this.body);
    this.node.addEventListener("dragover", (e) => e.preventDefault());
    this.node.addEventListener("drop", (e) => { const f = e.dataTransfer?.files?.[0]; if (f) { e.preventDefault(); e.stopPropagation(); this.take(f); } });
    this.show2(this.tab);
  }
  button(label, d, f, main) { return h("button", { type: "button", className: main ? "btn" : "btn2", onclick: f }, d && mark(d), label); }
  tip(label, d, f, off) { return h("button", { type: "button", className: "ico tip down", ariaLabel: label, onclick: f, disabled: !!off }, icon(d)); }
  show2(tab) {
    this.tab = tab;
    this.seg.replaceChildren(...[["scan", "Scanned page"], ["bijoy", "Bijoy file"]].map(([id, label]) => { const b = h("button", { type: "button", className: tab === id ? "on" : "", textContent: label, onclick: () => tab === id || this.show2(id) }); b.setAttribute("aria-pressed", String(tab === id)); return b; }));
    if (tab === "bijoy") this.bijoy(); else this.scan();
  }
  /** Any file that lands here: what it is decides what happens. */
  take(f) {
    if (/\.(docx|txt)$/i.test(f.name)) { if (this.tab !== "bijoy") this.show2("bijoy"); return this.convert(f); }
    if (/\.doc$/i.test(f.name)) return this.app.say("This is a Word file of the old kind (.doc). Open it in Word, save it as .docx, and choose that one.");
    if (this.tab !== "scan") this.show2("scan");
    return this.look(f);
  }
  first(title, about, label, accept, ...more) { return h("div", { className: "meethome" }, h("h2", { textContent: title }), h("p", { textContent: about }), h("div", { className: "row2" }, this.button(label, ICON.file, () => this.app.chooseFiles(([f]) => f && this.take(f), accept), true)), ...more); }

  // ---------- Bijoy ----------
  bijoy() {
    this.old ||= h("textarea", { className: "in oldtext", ariaLabel: "Text in Bijoy", placeholder: "Or paste Bijoy text here. It looks like this: Avgvi †mvbvi evsjv", spellcheck: false, oninput: () => { clearTimeout(this.wait); this.wait = setTimeout(() => this.turn(), 250); } });
    this.fresh ||= h("textarea", { className: "in oldtext", ariaLabel: "Normal Bangla", placeholder: "The normal Bangla appears here, and you can edit it" });
    this.tools.replaceChildren(this.button("Copy", D.copy, () => this.copy(this.fresh.value)), this.button("Save as Word", ICON.doc, () => this.word("Bangla text", this.fresh.value), true));
    this.body.replaceChildren(this.first("Make old Bangla new", "A Word file typed in a Bijoy font, such as SutonnyMJ, becomes a new file in normal Bangla. Its look stays the same, and the old file is not changed.", "Choose a file", ".docx,.doc,.txt"), h("div", { className: "oldtwo" }, this.old, this.fresh));
  }
  async turn() { const r = await this.app.act(() => ask("old/text", new TextEncoder().encode(this.old.value).buffer)); if (r) this.fresh.value = r.text; }
  convert(f) {
    return this.app.act(async () => {
      if (/\.txt$/i.test(f.name)) { this.fresh.value = (await ask("old/text", await f.arrayBuffer())).text; this.old.value = ""; return; }
      const data = await (await bytes("old/word", f)).arrayBuffer();
      const { path } = await ask("paper", data, { chat: this.chat, path: `${f.name.replace(/\.docx$/i, "")} (normal Bangla).docx` });
      this.app.lookFiles();
      await this.app.openFile(path, this.chat);
      this.app.say(`Saved as ${path}. Compare it once with the old one, mostly names and numbers.`);
    });
  }

  // ---------- pages that are a picture ----------
  scan() {
    if (!this.file) {
      this.tools.replaceChildren();
      this.body.replaceChildren(this.first("Read a scanned page", "Choose a photo or a scanned PDF, in Bangla or English. It is read on this PC. Lay the page flat and take the photo straight from above, in good light.", "Choose a page", "image/*,.pdf"));
      return;
    }
    const p = this.pages[this.at];
    this.tools.replaceChildren(this.button("Another page", ICON.file, () => this.app.chooseFiles(([f]) => f && this.take(f), "image/*,.pdf")), this.button("Save as Word", ICON.doc, () => this.save(), true));
    const many = this.count > 1, bar = h("div", { className: "row2 oldpages" }, many && this.tip("Page before", D.prev, () => this.go(this.at - 1), this.at === 0), many && h("span", { textContent: `Page ${this.at + 1} of ${this.count}` }), many && this.tip("Next page", D.next, () => this.go(this.at + 1), this.at === this.count - 1), this.tip("Turn the page", D.turn, () => { this.turns = (this.turns + 1) % 4; this.pages = {}; this.read(); }), many && Object.keys(this.pages).length < this.count && (this.all ? this.button("Stop", "", () => { this.all = false; }) : this.button("Read all pages", "", () => this.readAll())), this.note = h("span", { className: "mute", style: "flex:1 1 180px" }), this.nextBtn = this.button("Next word", "", () => this.nextWord()));
    this.body.replaceChildren(bar, p ? h("div", { className: "oldtwo" }, h("section", {}, h("h2", { className: "meeth", textContent: "The page" }), h("img", { src: p.picture, alt: "The scanned page" })), h("section", {}, h("h2", { className: "meeth", textContent: "Text you can edit" }), p.text)) : h("p", { className: "meetwait", textContent: "Reading the page…" }));
    this.tell();
  }
  tell() {
    const p = this.pages?.[this.at], n = p ? p.text.querySelectorAll(".unsure").length : 0, any = p && p.text.textContent.trim();
    if (!this.note) return;
    this.nextBtn.hidden = !n;
    this.note.textContent = !p ? "" : !any ? "No text was found. Turn the page, or take a sharper photo." : n ? `${n} ${n === 1 ? "word" : "words"} to check. Click one when it is right.` : "Check names and numbers once before you use it.";
  }
  nextWord() { const all = [...this.pages[this.at].text.querySelectorAll(".unsure")], i = all.findIndex((x) => x.classList.contains("at")), w = all[(i + 1) % all.length]; all.forEach((x) => x.classList.toggle("at", x === w)); w.scrollIntoView({ block: "center", behavior: "smooth" }); }
  async look(f) { this.file = await f.arrayBuffer(); this.title = f.name.replace(/\.\w+$/, ""); this.pages = {}; this.at = this.turns = 0; this.count = 1; this.all = false; this.read(); }
  go(n) { this.at = n; if (this.pages[n]) this.scan(); else this.read(); }
  async read(n = this.at) {
    const file = this.file, turns = this.turns;
    if (n === this.at) this.scan();
    const r = await this.app.act(() => ask("old/page", file, { n, turn: turns }));
    if (file !== this.file || turns !== this.turns) return false;
    if (!r) { if (n === this.at && !this.pages[n]) { if (!Object.keys(this.pages).length) this.file = null; else this.at = +Object.keys(this.pages)[0]; this.scan(); } return false; }
    this.count = r.pages;
    this.pages[n] = { picture: r.picture, text: this.text(r.lines) };
    if (this.tab === "scan") this.scan();
    return true;
  }
  async readAll() { this.all = true; for (let i = 0; i < this.count && this.all; i++) if (!this.pages[i] && !await this.read(i)) break; this.all = false; if (this.tab === "scan" && this.file) this.scan(); }
  /** The words, in paragraphs. A line that is much shorter than the others ends one. */
  text(lines) {
    const size = (l) => l.reduce((n, [t]) => n + t.length + 1, 0), wide = Math.max(1, ...lines.map(size)), e = h("div", { className: "oldread", role: "textbox", ariaLabel: "Text of the page", spellcheck: false });
    e.setAttribute("aria-multiline", "true");
    let p = null;
    for (const l of lines) {
      if (!l.length) { p = null; continue; }
      if (!p) e.append(p = h("p"));
      for (const [t, sure] of l) p.append(sure ? t : h("span", { className: "unsure", title: "Not sure about this word. Compare it with the page", textContent: t }), " ");
      if (size(l) < wide * 0.72) p = null;
    }
    if (!e.childNodes.length) e.append(h("p"));
    e.setAttribute("contenteditable", "true");
    e.addEventListener("click", (x) => { const w = x.target.closest?.(".unsure"); if (w) { w.classList.remove("unsure", "at"); w.removeAttribute("title"); this.tell(); } });
    e.addEventListener("input", () => { const w = getSelection().anchorNode?.parentElement?.closest(".unsure"); if (w) { w.classList.remove("unsure", "at"); this.tell(); } this.tell(); });
    e.addEventListener("paste", (x) => { x.preventDefault(); document.execCommand("insertText", false, x.clipboardData.getData("text/plain")); });
    return e;
  }
  plain(e) { return [...e.childNodes].map((p) => p.textContent.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"); }
  async save() {
    const have = Object.keys(this.pages).map(Number).sort((a, b) => a - b), left = have.reduce((n, i) => n + this.pages[i].text.querySelectorAll(".unsure").length, 0);
    if (have.length < this.count && !await this.app.sure("Save only the pages that are read?", `${have.length} of ${this.count} pages are read so far. Press Read all pages first to have the whole document.`, "Save these")) return;
    await this.word(this.title, have.map((i) => this.plain(this.pages[i].text)).join("\n\n"));
    if (left) this.app.say(`Saved. ${left} ${left === 1 ? "word was" : "words were"} not checked yet.`);
  }
  word(name, text) { return text.trim() ? this.app.saveWord(this.chat, name, text) : this.app.say("There is no text to save yet."); }
  async copy(t) { if (!t) return; await this.app.act(() => navigator.clipboard.writeText(t)); this.app.say("Copied"); }
  close() { this.all = false; clearTimeout(this.wait); this.file = null; }
}
