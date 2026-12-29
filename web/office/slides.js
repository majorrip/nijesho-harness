// The PowerPoint editor: the slide in the middle, small slides below, notes, and full screen for showing them.
import { h, icon } from "../dom.js";
import { ICON } from "../words.js";
import { diffWords } from "./diff.js";
import { Package, attr, deep, escape, kid, kids } from "./package.js";
import { OfficePane } from "./pane.js";
import { chain, colorOf, css, EMU, NS } from "./slide-draw.js";
import { Deck, make, nameOf, PALETTES, phOf, plain, PPR, RPR } from "./slide-file.js";

const SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 54, 60, 72, 96], FONTS = ["Calibri", "Arial", "Georgia", "Times New Roman", "Verdana", "Trebuchet MS", "Nirmala UI", "SolaimanLipi", "Kalpurush", "Courier New"];
const STRONG = [["Black", "000000"], ["Grey", "7F7F7F"], ["White", "FFFFFF"], ["Red", "C00000"], ["Orange", "ED7D31"], ["Yellow", "FFC000"], ["Green", "2E7D32"], ["Blue", "1F4E9E"]], THEME = [["Text", "tx1"], ["Background", "bg1"], ["Second text", "tx2"], ["Second background", "bg2"], ...[1, 2, 3, 4, 5, 6].map((n) => [`Colour ${n}`, `accent${n}`])];
const SHAPES = [["rect", "Box"], ["roundRect", "Round box"], ["ellipse", "Circle"], ["triangle", "Triangle"], ["rightArrow", "Block arrow"], ["star5", "Star"], ["wedgeRoundRectCallout", "Speech bubble"], ["line", "Line"], ["arrow", "Arrow"]];
const I = { play: "M7 4l12 8-12 8z", copy: "M9 9h11v11H9zM5 15H4V4h11v1", notes: "M5 4h14v16H5zM8 9h8M8 13h8M8 17h5", front: "M4 4h10v10H4zM17 10v10H7", look: "M12 3a9 9 0 1 0 0 18c2 0 2-2 1-3s0-3 2-3h3a3 3 0 0 0 3-3c0-5-4-9-9-9M8 10h.01M12 7h.01M16 10h.01", shape: "M4 4h9v9H4zM15 11a5 5 0 1 1-5 5", box: "M4 6h16v12H4zM8 10h8M8 14h5", fill: "M5 13l7-8 7 8-7 7zM20 16v4" };
const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]], clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export class SlidePane extends OfficePane {
  constructor(app, chat, path, name) {
    super(app, chat, "deck", path, name || "New slides");
    this.at = 0; this.picked = []; this.edit = null;
    this.paper = h("div", { className: "dpaper" }); this.over = h("div", { className: "dover" });
    this.stage = h("div", { className: "dstage", tabIndex: 0, role: "group", ariaLabel: "Slide" }, h("div", { className: "dhold" }, this.paper, this.over));
    this.strip = h("div", { className: "dstrip", role: "tablist", ariaLabel: "Slides" });
    this.note = h("textarea", { className: "in dnote", rows: 2, ariaLabel: "Notes for the speaker", placeholder: "Notes for the speaker. They are not shown to the audience.", oninput: () => { this.snap("note"); this.slide.note = this.note.value; } });
    this.body.classList.add("dbody"); this.body.append(this.stage, this.strip, this.note);
    this.tools(); this.watch();
    this.eye = new ResizeObserver(() => this.fit()); this.eye.observe(this.stage);
    this.seen = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting && x.target.stale) this.thumb(x.target); }, { root: this.strip, rootMargin: "300px" });
  }
  get slide() { return this.deck?.slides[this.at]; }
  async load(data) {
    const at = this.deck ? this.at : 0;
    this.leaveText(true);
    this.deck = await new Deck(this.open(data)).open();
    this.at = clamp(at, 0, Math.max(0, this.deck.slides.length - 1)); this.picked = []; this.past = []; this.future = [];
    if (!this.deck.slides.length) { const l = this.deck.layouts(); if (l.length) await this.deck.addSlide(l[0], -1); }
    for (const s of this.deck.slides) s.drawn = null;
    await this.show();
    this.strips();
  }
  async pack(path) { this.takeText(); await this.deck.write(); void path; return this.pack_.save(); }
  close() { super.close(); this.eye.disconnect(); this.seen.disconnect(); clearTimeout(this.soon); document.removeEventListener("selectionchange", this.onSel); }

  // ---------- the tools ----------
  tools() {
    const T = (n, d, f) => this.tool(n, d, f), drop = (label, name, title, items, w) => this.drop(h("button", { type: "button", className: "drop", ariaLabel: label, style: w }, name, icon("M7 10l5 5 5-5", 16)), title, items);
    this.fontName = h("span", { textContent: "Font" }); this.sizeName = h("span", { textContent: "18" });
    this.bar.append(
      this.group(T("Undo", ICON.undo, () => this.undo()), T("Redo", ICON.redo, () => this.redo())), this.gap(),
      this.dropTool("Add slide", ICON.add, "Add a slide", () => this.deck.layouts().map((l) => ({ d: ICON.deck, tone: "amber", label: l.name, about: "", go: () => this.newSlide(l) })), 280),
      this.group(T("Copy this slide", I.copy, () => this.act("slides", async () => { const n = await this.deck.copySlide(this.slide); this.at = this.deck.slides.indexOf(n); })), T("Delete this slide", ICON.bin, () => this.dropSlide())), this.gap(),
      drop("Font", this.fontName, "Font", () => FONTS.map((f) => ({ label: f, look: `font-family:'${f}'`, on: this.fontName.textContent === f, go: () => this.style((r) => { this.deck.child(r, `<a:latin typeface="${f}"/>`, RPR); this.deck.child(r, `<a:cs typeface="${f}"/>`, RPR); }) })), "width:120px"),
      drop("Text size", this.sizeName, "Text size", () => SIZES.map((n) => ({ label: String(n), look: "font-size:15px", on: this.sizeName.textContent === String(n), go: () => this.style((r) => r.setAttribute("sz", n * 100)) })), "width:70px"), this.gap(),
      this.group(this.b = T("Bold", ICON.bold, () => this.toggle("b")), this.i = T("Italic", ICON.italic, () => this.toggle("i")), this.u = T("Underline", ICON.under, () => this.toggle("u"))),
      this.dropTool("Text colour", ICON.text, "Text colour", () => this.inks((c) => this.style((r) => { for (const x of [...r.children]) if (/Fill$/.test(x.localName)) x.remove(); this.deck.child(r, `<a:solidFill>${c}</a:solidFill>`, RPR); })), 240), this.gap(),
      this.group(T("Bullet list", ICON.bul, () => this.bullets("buChar")), T("Numbered list", ICON.num, () => this.bullets("buAutoNum"))),
      this.group(...[["left", "Align left", "l"], ["mid", "Centre", "ctr"], ["right", "Align right", "r"]].map(([d, n, v]) => T(n, ICON[d], () => this.paras((p) => p.setAttribute("algn", v))))), this.gap(),
      this.dropTool("Insert", I.shape, "Insert", () => [
        { d: I.box, tone: "navy", label: "Text", about: "A box to write in", go: () => this.addNow((s) => this.deck.addText(s), true) }, { d: ICON.pic, tone: "blue", label: "Picture", about: "From this PC", go: () => this.app.chooseFiles((f) => this.addPicture(f[0]), "image/png,image/jpeg,image/gif") },
        { d: ICON.table, tone: "green", label: "Table", about: "Choose rows and columns", go: () => this.newTable() }, h("div", { className: "dshapes" }, ...SHAPES.map(([p, label]) => h("button", { type: "button", title: label, ariaLabel: label, onclick: () => { this.shut(); this.addNow((s) => this.deck.addShape(s, p)); }, innerHTML: this.mini(p) })))], 300),
      this.fillTool = this.dropTool("Colour of the box", I.fill, "", () => [h("p", { className: "mt", textContent: "Inside" }), ...this.inks((c) => this.boxes((b) => this.deck.setFill(this.slide, b, c)), true), h("p", { className: "mt", textContent: "Line around it" }), ...this.inks((c) => this.boxes((b) => this.deck.setLine(this.slide, b, c)), true)], 240),
      this.arrange = this.dropTool("Arrange", I.front, "Arrange", () => [["To the front", () => this.order(1)], ["To the back", () => this.order(-1)], ["In the middle, side to side", () => this.line("x", 0.5)], ["In the middle, up and down", () => this.line("y", 0.5)], ["Same distance apart, side to side", () => this.spread("x", "w")], ["Same distance apart, up and down", () => this.spread("y", "h")], ["Delete", () => this.remove()]].map(([label, go]) => ({ d: label === "Delete" ? ICON.bin : I.front, label, about: "", go })), 300),
      this.tableTools = this.dropTool("Table", ICON.table, "This table", () => [["rowadd", "Row below", "row"], ["rowadd", "Column on the right", "col"], ["rowdel", "Delete this row", "norow"], ["rowdel", "Delete this column", "nocol"]].map(([d, label, what]) => ({ d: ICON[d], label, about: "", go: () => this.tableAct(what) }))), this.gap(),
      this.dropTool("Look", I.look, "Colours of all slides", () => [...PALETTES.map(([name, a, dk, lt]) => { const c = a.split(" "); return h("button", { type: "button", className: "mi dpal", onclick: () => { this.shut(); this.takeText(); this.snap(); const m = this.deck.colors; this.deck.setColors({ ...m, dk2: dk, lt2: lt, ...Object.fromEntries(c.map((x, i) => [`accent${i + 1}`, x])) }); this.all(); } }, h("b", { textContent: name }), ...c.map((x) => h("i", { style: `background:#${x}` }))); }), h("p", { className: "mt", textContent: "Background of this slide" }), ...this.inks((c) => this.act("back", () => this.deck.setBack(this.slide, c)), "As in the design")], 290),
      T("Find and replace", ICON.search, () => this.find()));
    this.playBtn = h("button", { type: "button", className: "btn2", onclick: () => this.present() }, icon(I.play, 18), "Show");
    this.extra.append(this.playBtn, this.fileMenu([{ d: I.notes, tone: "amber", label: "Print with notes", about: "One slide and its notes on a page", go: () => this.print(true) }]), this.saveBtn);
  }
  mini(p) { const q = this.deck, id = p === "line" || p === "arrow"; void q; return `<svg viewBox="0 0 24 24" width="26" height="26" fill="${id ? "none" : "currentColor"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="${{ rect: "M3 6h18v12H3z", roundRect: "M6 6h12a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z", ellipse: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z", triangle: "M12 4l9 16H3z", rightArrow: "M3 9h10V5l8 7-8 7v-4H3z", star5: "M12 3l2.700 6 6.300.600-4.800 4.200 1.500 6.200L12 16.700 6.300 20l1.500-6.200L3 9.600 9.300 9z", wedgeRoundRectCallout: "M4 4h16v11h-9l-4 5v-5H4z", line: "M4 19L20 5", arrow: "M4 19L20 5M12 5h8v8" }[p]}"/></svg>`; }
  /** Colours to choose from: those of the design first. `none` adds a way to have no colour. */
  inks(f, none) {
    const ctx = this.deck.ctx(this.slide, this.slide), one = (label, color, xml) => h("button", { type: "button", title: label, ariaLabel: label, style: `background:${color}`, onmousedown: (e) => e.preventDefault(), onclick: () => { this.shut(); f(xml); } });
    return [h("div", { className: "swatches" }, ...THEME.map(([n, v]) => { const xml = `<a:schemeClr val="${v}"/>`; return one(n, css(colorOf(make(this.deck.doc, `<a:solidFill>${xml}</a:solidFill>`), ctx)), xml); }), ...STRONG.map(([n, c]) => one(n, `#${c}`, `<a:srgbClr val="${c}"/>`))), ...(none ? [h("button", { type: "button", className: "mi", textContent: none === true ? "None" : none, onclick: () => { this.shut(); f(null); } })] : [])];
  }
  /** What is in the box, or the text that is selected, for the tools. */
  known() {
    const b = this.edit?.box || this.boxOf(this.picked[0]), on = !!b, tbl = on && this.cellBox();
    this.fillTool.disabled = !this.picked.length; this.arrange.disabled = !this.picked.length; this.tableTools.hidden = !tbl;
    const box = b?.cells ? b.cells[0] : b;
    if (!box?.body) return;
    const sel = this.edit && this.range(), p = kids(box.body, "p")[sel?.a[0] || 0]; if (!p) return;
    let at = sel?.a[1] || 0, run = null; for (const r of p.children) if (["r", "fld", "br"].includes(r.localName)) { run ||= r; const n = kid(r, "t")?.textContent.length || 1; if (at > 0 || !run) run = r; if (at <= n) break; at -= n; run = r; }
    const look = this.deck.lookAt(this.slide, box, run, p);
    this.sizeName.textContent = String(Math.round(look.size * 72 / 96 * 10) / 10); this.fontName.textContent = /font-family:'([^']+)'/.exec(look.css)?.[1] || "Font";
    for (const [k, re] of [["b", /font-weight:700/], ["i", /italic/], ["u", /underline/]]) { this[k].classList.toggle("on", re.test(look.css)); this[k].setAttribute("aria-pressed", re.test(look.css)); }
  }

  // ---------- drawing ----------
  async show() {
    const s = this.slide;
    if (!s) { this.paper.replaceChildren(); return; }
    await this.deck.ready(s);
    this.draw(); this.note.value = s.note;
  }
  draw() {
    const s = this.slide; if (!s) return;
    this.paper.innerHTML = this.deck.draw(s, true); s.stale = true;
    this.picked = this.picked.filter((e) => this.boxOf(e)); this.fit();
  }
  /** Something changed on this slide. */
  drawn() { this.draw(); this.known(); this.thumbs(); }
  all() { this.draw(); for (const s of this.deck.slides) if (s.thumb) s.thumb.stale = true; this.thumbs(true); }
  fit() {
    if (!this.deck) return;
    const w = this.stage.clientWidth - 28, ht = this.stage.clientHeight - 28; if (w < 20) return;
    this.k = Math.max(0.1, Math.min(w / this.deck.w, Math.max(ht, 120) / this.deck.h, 1.6));
    const hold = this.stage.firstChild; hold.style.width = `${this.deck.w * this.k}px`; hold.style.height = `${this.deck.h * this.k}px`; this.paper.style.transform = `scale(${this.k})`; this.frames();
  }
  boxOf(e) { return e && this.slide?.boxes?.find((b) => b.el === e); }
  nodeOf(e) { return this.paper.querySelector(`[data-s="${this.slide.boxes.findIndex((b) => b.el === e)}"]`); }
  frames(live) {
    const k = this.k, list = this.picked.map((e) => live?.get(e) || this.boxOf(e)?.f).filter(Boolean), one = list.length === 1;
    this.over.innerHTML = list.map((f) => `<div class="dframe${this.edit ? " text" : ""}" style="left:${f.x * k}px;top:${f.y * k}px;width:${f.w * k}px;height:${f.h * k}px;transform:rotate(${f.rot || 0}deg)">${one ? `${this.edit ? '<b class="dedge" data-move="1"></b>' : ""}${HANDLES.map(([x, y], i) => `<i data-h="${i}" style="left:${x * 100}%;top:${y * 100}%;cursor:${["nwse", "ns", "nesw", "ew", "nwse", "ns", "nesw", "ew"][i]}-resize"></i>`).join("")}<i data-h="r" class="dturn"></i>` : ""}</div>`).join("") + (this.guides || []).map(([d, at]) => `<u class="${d}" style="${d === "x" ? "left" : "top"}:${at * k}px"></u>`).join("");
  }
  strips() {
    const list = this.deck.slides;
    this.strip.replaceChildren(...list.map((s, i) => {
      const old = s.thumb, b = old || h("button", { type: "button", className: "dthumb", role: "tab", draggable: true }, h("span", { className: "dn" }), h("div", { className: "dmini" }));
      s.thumb = b; b.slide = s; b.firstChild.textContent = i + 1; if (!old) { b.stale = true; this.seen.observe(b); }
      const on = i === this.at; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; b.ariaLabel = `Slide ${i + 1}${this.deck.titleOf(s) ? `: ${this.deck.titleOf(s)}` : ""}`; b.classList.toggle("hid", attr(s.doc.documentElement, "show") === "0");
      return b;
    }), h("button", { type: "button", className: "dplus", ariaLabel: "Add a slide", title: "Add a slide", onclick: () => this.newSlide() }, icon(ICON.add, 22)));
    this.strip.children[this.at]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  async thumb(b) {
    b.stale = false; await this.deck.ready(b.slide); if (this.gone) return;
    const keep = b.slide.boxes; b.lastChild.innerHTML = this.deck.draw(b.slide); if (keep && b.slide === this.slide) b.slide.boxes = keep;
    b.lastChild.style.height = `${128 * this.deck.h / this.deck.w}px`; b.lastChild.firstChild.style.transform = `scale(${128 / this.deck.w})`;
  }
  thumbs(now) { clearTimeout(this.soon); const go = () => { const b = this.slide?.thumb; if (b) b.stale = true; const a = this.strip.getBoundingClientRect(); for (const { thumb: x } of this.deck.slides) if (x?.stale) { const r = x.getBoundingClientRect(); if (r.right > a.left - 300 && r.left < a.right + 300) this.thumb(x); } }; if (now) go(); else this.soon = setTimeout(go, 250); }
  async goSlide(i) { if (i < 0 || i >= this.deck.slides.length || i === this.at) return; this.leaveText(); this.at = i; this.picked = []; await this.show(); this.strips(); this.known(); }

  // ---------- changes ----------
  state() { return { ...this.deck.state(), at: this.at }; }
  restore(st) { this.leaveText(true); this.deck.restore(st); this.at = clamp(st.at, 0, this.deck.slides.length - 1); this.picked = []; for (const s of this.deck.slides) if (s.thumb) s.thumb.stale = true; this.show().then(() => { this.strips(); this.thumbs(true); this.known(); }); }
  async act(kind, f) { this.takeText(); this.snap(kind); const r = await f(); this.leaveText(); await this.show(); this.strips(); this.thumbs(true); this.known(); return r; }
  newSlide(l) { const all = this.deck.layouts(), now = this.slide?.layout, next = l || (this.at === 0 && all[1] && now === all[0] ? all[1] : now) || all[0]; if (!next) return this.say("This file has no layouts to make a slide from."); this.picked = []; return this.act("new", async () => { await this.deck.addSlide(next, this.at); this.at = Math.min(this.at + 1, this.deck.slides.length - 1); }); }
  dropSlide() { if (this.deck.slides.length < 2) return this.say("The last slide can’t be deleted."); this.picked = []; return this.act("gone", () => { this.deck.slides.splice(this.at, 1); this.at = Math.min(this.at, this.deck.slides.length - 1); }); }
  moveSlide(from, to) { if (from === to || to < 0 || to >= this.deck.slides.length) return; return this.act("order", () => { const now = this.slide, [s] = this.deck.slides.splice(from, 1); this.deck.slides.splice(to, 0, s); this.at = this.deck.slides.indexOf(now); }); }
  boxes(f) { if (!this.picked.length) return; this.leaveText(); this.snap(); this.picked.map((e) => this.boxOf(e)).filter(Boolean).forEach(f); this.drawn(); }
  addNow(f, write) { this.leaveText(); this.snap(); const e = f(this.slide); this.picked = [e]; this.drawn(); this.stage.focus(); if (write) this.enterText(this.boxOf(e), this.nodeOf(e).querySelector(".sx")); }
  async addPicture(f) {
    if (!f) return;
    const url = URL.createObjectURL(f), img = new Image(); img.src = url;
    try { await img.decode(); } catch { return this.say("This picture could not be opened."); }
    let bytes = new Uint8Array(await f.arrayBuffer()), end = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif" }[f.type];
    if (!end) { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d").drawImage(img, 0, 0); bytes = new Uint8Array(await (await new Promise((d) => c.toBlob(d, "image/png"))).arrayBuffer()); end = "png"; }
    URL.revokeObjectURL(url); this.leaveText(); this.snap();
    const e = await this.deck.addPicture(this.slide, bytes, end, img.naturalWidth, img.naturalHeight, f.name?.replace(/\.\w+$/, "") || "");
    this.picked = [e]; this.drawn(); this.stage.focus();
  }
  async newTable() { const got = await this.form("New table", [["Rows", "3"], ["Columns", "3"]], "Add"); if (got) this.addNow((s) => this.deck.addTable(s, clamp(parseInt(got[0]) || 3, 1, 30), clamp(parseInt(got[1]) || 3, 1, 15))); }
  cellBox() { const e = this.edit?.box.tc ? this.edit.of : this.picked[0], b = this.boxOf(e); return b?.cells ? b : null; }
  tableAct(what) { const b = this.cellBox(), c = this.edit?.box.tc ? this.edit.box : b?.cells.at(-1); if (!b) return; this.leaveText(); this.snap(); const said = this.deck.tableAct(this.slide, b, what, c.r, c.c); if (said) { this.past.pop(); this.say(said); } this.drawn(); this.grow(b.el); }
  /** A table is as high as its text needs. */
  grow(e) { const b = this.boxOf(e), n = b && this.nodeOf(e)?.querySelector("table"); if (n && Math.abs(n.offsetHeight - b.f.h) > 1) { const x = kid(e, "xfrm"); kid(x, "ext")?.setAttribute("cy", Math.round(n.offsetHeight * EMU)); this.deck.touch(this.slide); b.f = { ...b.f, h: n.offsetHeight }; this.frames(); } }
  remove() { if (!this.picked.length) return; this.leaveText(); this.snap(); this.picked.forEach((e) => this.deck.removeBox(this.slide, e)); this.picked = []; this.drawn(); }
  order(d) { this.boxes((b) => { const t = b.el.parentNode, ext = kid(t, "extLst"), first = [...t.children].find((x) => /^(sp|pic|graphicFrame|grpSp|cxnSp|AlternateContent)$/.test(x.localName)); d > 0 ? ext ? ext.before(b.el) : t.append(b.el) : first !== b.el && first.before(b.el); this.deck.touch(this.slide); }); }
  line(k, at) { const size = k === "x" ? "w" : "h"; this.boxes((b) => this.deck.move(this.slide, b, { ...b.f, [k]: this.deck[size] * at - b.f[size] * at })); }
  spread(k, size) {
    if (this.picked.length < 3) return this.say("Select three or more boxes first. Hold Shift and click them.");
    const l = this.picked.map((e) => this.boxOf(e)).sort((a, b) => a.f[k] - b.f[k]), room = l.at(-1).f[k] - l[0].f[k] - l.slice(0, -1).reduce((a, b) => a + b.f[size], 0), gap = room / (l.length - 1); let at = l[0].f[k];
    const to = new Map(l.map((b) => { const v = at; at += b.f[size] + gap; return [b.el, v]; })); this.boxes((b) => this.deck.move(this.slide, b, { ...b.f, [k]: to.get(b.el) }));
  }
  copyBoxes() {
    this.clip = this.picked.map((e) => ({ xml: new XMLSerializer().serializeToString(e), from: this.slide }));
    return this.clip.length;
  }
  async pasteBoxes() {
    if (!this.clip?.length) return;
    this.leaveText(); this.snap(); const s = this.slide, out = [];
    for (const { xml, from } of this.clip) {
      const e = s.doc.importNode(new DOMParser().parseFromString(xml, "application/xml").documentElement, true), all = [e, ...e.getElementsByTagName("*")]; let id = this.deck.nextId(s), ok = true;
      if (from !== s) for (const x of all) for (const a of [...x.attributes]) if (a.namespaceURI === NS.r && a.value) { const r = from.rels.get(a.value); if (r && (r.type === "image" || r.away)) { const rid = await this.deck.link(s, r.type, r.target, r.away); if (r.type === "image") s.urls.set(rid, from.urls.get(a.value)); a.value = rid; } else ok = false; }
      if (!ok || from === s && all.some((x) => x.localName === "chart" || x.localName === "relIds")) { this.say("Charts can’t be copied by themselves. Copy the whole slide instead."); continue; }
      for (const x of all) if (x.localName === "cNvPr") x.setAttribute("id", id++);
      const ext = kid(this.deck.tree(s), "extLst"); ext ? ext.before(e) : this.deck.tree(s).append(e); this.deck.touch(s); out.push(e);
    }
    this.draw();
    if (this.clip[0].from === s) for (const e of out) { const b = this.boxOf(e); if (b) this.deck.move(s, b, { ...b.f, x: b.f.x + 20, y: b.f.y + 20 }); }
    this.picked = out; this.drawn();
  }

  // ---------- pointing ----------
  watch() {
    this.onSel = () => { if (this.edit && this.edit.root.contains(getSelection().anchorNode)) { this.pending = null; this.known(); } };
    document.addEventListener("selectionchange", this.onSel);
    this.stage.addEventListener("pointerdown", (e) => this.down(e));
    this.stage.addEventListener("dblclick", (e) => { const t = this.textAt(e); if (t && !this.edit) this.enterText(t.box, t.root, e, t.of); });
    this.stage.addEventListener("keydown", (e) => this.key(e));
    this.stage.addEventListener("beforeinput", (e) => { if (!this.edit) return; if (/^history|^format/.test(e.inputType)) return e.preventDefault(); this.snap("text"); this.before = this.range()?.a; this.count = this.edit.root.children.length; });
    this.stage.addEventListener("input", (e) => this.input(e));
    this.stage.addEventListener("paste", (e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/")), t = e.clipboardData.getData("text/plain"); if (this.edit && t) { e.preventDefault(); t.replace(/\r/g, "").replace(/\n+$/, "").split("\n").forEach((x, i) => { if (i) document.execCommand("insertParagraph"); if (x) document.execCommand("insertText", false, x); }); } else if (f) { e.preventDefault(); this.addPicture(f); } else if (!this.edit && this.clip) { e.preventDefault(); this.pasteBoxes(); } });
    this.stage.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); e.stopPropagation(); } });
    this.stage.addEventListener("drop", (e) => { const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); e.stopPropagation(); this.addPicture(f); } });
    this.strip.addEventListener("click", (e) => { const b = e.target.closest(".dthumb"); if (b) this.goSlide(this.deck.slides.indexOf(b.slide)); });
    this.strip.addEventListener("keydown", (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); (e.altKey || e.ctrlKey ? Promise.resolve(this.moveSlide(this.at, this.at + d)) : this.goSlide(this.at + d)).then(() => this.slide.thumb.focus()); } if (e.key === "Delete") this.dropSlide(); });
    this.strip.addEventListener("dragstart", (e) => { this.held = e.target.closest?.(".dthumb"); e.dataTransfer.setData("text/x-slide", "1"); e.dataTransfer.effectAllowed = "move"; });
    const where = (e) => { const all = this.deck.slides; let i = all.findIndex((s) => { const r = s.thumb.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; }); if (i < 0) i = all.length; return i; }, clear = () => this.strip.querySelectorAll(".before,.after").forEach((x) => x.classList.remove("before", "after"));
    this.strip.addEventListener("dragover", (e) => { if (!this.held) return; e.preventDefault(); clear(); const i = where(e); i < this.deck.slides.length ? this.deck.slides[i].thumb.classList.add("before") : this.deck.slides.at(-1).thumb.classList.add("after"); });
    this.strip.addEventListener("drop", (e) => { if (!this.held) return; e.preventDefault(); clear(); const from = this.deck.slides.indexOf(this.held.slide), i = where(e); this.held = null; this.moveSlide(from, i > from ? i - 1 : i); });
    this.strip.addEventListener("dragend", () => { this.held = null; clear(); });
  }
  spot(e) { const a = this.paper.getBoundingClientRect(); return [(e.clientX - a.left) / this.k, (e.clientY - a.top) / this.k]; }
  /** The box on the slide itself under the pointer. A box in a group stands for the group. */
  top(e) { let n = e.target.closest?.("[data-s]"), out = null; while (n && this.paper.contains(n)) { out = n; n = n.parentNode.closest("[data-s]"); } return out && this.slide.boxes[+out.dataset.s]; }
  textAt(e) {
    const c = e.target.closest?.("[data-c]"), n = e.target.closest?.("[data-s]"), b = n && this.slide.boxes[+n.dataset.s];
    if (c && b?.cells) return { box: b.cells[+c.dataset.c], root: c.querySelector(".sx"), of: b.el };
    return b?.body ? { box: b, root: n.querySelector(":scope > .st > .sx"), of: b.el } : null;
  }
  down(e) {
    if (e.button || !this.slide) return;
    const grip = e.target.closest?.("[data-h]"), edge = e.target.closest?.("[data-move]");
    if (this.edit && this.edit.root.contains(e.target)) return;
    if (grip) return this.drag(e, grip.dataset.h);
    const b = edge ? this.boxOf(this.picked[0]) : this.top(e);
    if (!edge) {
      const t = this.textAt(e), was = this.picked.includes(b?.el), hint = t && !plain(t.box.body) && phOf(t.of);
      this.leaveText();
      if (!b) { this.picked = []; this.frames(); this.known(); return; }
      if (e.shiftKey || e.ctrlKey) this.picked = was ? this.picked.filter((x) => x !== b.el) : [...this.picked, b.el]; else if (!was) this.picked = [b.el];
      this.known(); this.frames();
      if (e.shiftKey || e.ctrlKey) return;
      if (t && (was && this.picked.length === 1 || hint || b.cells && was)) { this.drag(e, null, () => { const n = this.textAt({ target: document.elementFromPoint(e.clientX, e.clientY) || e.target }) || t; this.enterText(n.box, n.root, e, n.of); }); return; }
    }
    this.drag(e, null);
  }
  drag(e, grip, still) {
    e.preventDefault(); this.stage.focus({ preventScroll: true });
    const start = this.spot(e), list = this.picked.map((x) => this.boxOf(x)).filter(Boolean), live = new Map(list.map((b) => [b.el, { ...b.f }])), others = this.slide.boxes.filter((b) => !b.inside && !live.has(b.el) && b.f.w && b.kind !== "cxnSp").map((b) => b.f); let moved = false;
    const lines = (k, size) => [0, this.deck[size] / 2, this.deck[size], ...others.flatMap((f) => [f[k], f[k] + f[size] / 2, f[k] + f[size]])], near = (list2, at) => { let best = null; for (const x of list2) for (const a of at) if (Math.abs(x - a) < 6 / this.k && (!best || Math.abs(x - a) < Math.abs(best[1]))) best = [x, x - a]; return best; };
    const go = (ev) => {
      const [x, y] = this.spot(ev); let dx = x - start[0], dy = y - start[1];
      if (!moved && Math.hypot(dx, dy) * this.k < 4) return;
      moved = true; this.guides = [];
      if (grip === null) {
        if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        if (list.length === 1 && !ev.altKey) { const f = list[0].f, a = near(lines("x", "w"), [f.x + dx, f.x + dx + f.w / 2, f.x + dx + f.w]), b = near(lines("y", "h"), [f.y + dy, f.y + dy + f.h / 2, f.y + dy + f.h]); if (a) { dx += a[1]; this.guides.push(["x", a[0]]); } if (b) { dy += b[1]; this.guides.push(["y", b[0]]); } }
        for (const b of list) Object.assign(live.get(b.el), { x: b.f.x + dx, y: b.f.y + dy });
      } else {
        const b = list[0], f = b.f, o = live.get(b.el), cx = f.x + f.w / 2, cy = f.y + f.h / 2, t = (f.rot || 0) * Math.PI / 180;
        if (grip === "r") { let a = Math.atan2(y - cy, x - cx) * 180 / Math.PI + 90; if (!ev.altKey) { const r = Math.round(a / 15) * 15; if (ev.shiftKey || Math.abs(a - r) < 3) a = r; } o.rot = Math.round((a + 360) % 360); } else {
          const [hx, hy] = HANDLES[+grip], lx = dx * Math.cos(t) + dy * Math.sin(t), ly = -dx * Math.sin(t) + dy * Math.cos(t); let w = f.w + (hx === 1 ? lx : hx === 0 ? -lx : 0), ht = f.h + (hy === 1 ? ly : hy === 0 ? -ly : 0);
          if (hx !== 0.5 && hy !== 0.5 && (b.kind === "pic" || ev.shiftKey) && f.w && f.h) { const z = Math.max(w / f.w, ht / f.h, 0.02); w = f.w * z; ht = f.h * z; }
          w = Math.max(b.kind === "cxnSp" ? 0 : 8, w); ht = Math.max(b.kind === "cxnSp" ? 0 : 8, ht);
          const mx = (hx === 1 ? w - f.w : hx === 0 ? f.w - w : 0) / 2, my = (hy === 1 ? ht - f.h : hy === 0 ? f.h - ht : 0) / 2, nx = cx + mx * Math.cos(t) - my * Math.sin(t), ny = cy + mx * Math.sin(t) + my * Math.cos(t); Object.assign(o, { w, h: ht, x: nx - w / 2, y: ny - ht / 2 });
        }
      }
      for (const b of list) { const n = this.nodeOf(b.el), f = live.get(b.el); if (n) Object.assign(n.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px`, transform: f.rot ? `rotate(${f.rot}deg)` : "" }); }
      this.frames(live);
    }, end = () => {
      removeEventListener("pointermove", go); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); this.guides = [];
      if (!moved) { this.frames(); return still?.(); }
      this.takeText(); this.snap(); const at = this.edit; if (at) this.leaveText();
      for (const b of list) { const now = this.boxOf(b.el) || b, f = live.get(b.el); this.deck.move(this.slide, now, { ...f, rot: grip === "r" ? f.rot : undefined }); }
      this.drawn();
    };
    addEventListener("pointermove", go); addEventListener("pointerup", end); addEventListener("pointercancel", end);
  }
  key(e) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key, no = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === "F5") { no(); return this.present(); }
    if (this.edit) {
      if (k === "Escape") { no(); this.leaveText(); this.stage.focus(); } else if (k === "Tab") { no(); if (this.edit.box.tc) { const b = this.boxOf(this.edit.of), i = b.cells.indexOf(this.edit.box) + (e.shiftKey ? -1 : 1), root = this.nodeOf(b.el).querySelectorAll("td .sx")[i]; if (root) { this.takeText(); const el = b.el; this.enterText(b.cells[i], root, null, el); } } else this.level(e.shiftKey ? -1 : 1); } else if (ctrl && "biu".includes(k.toLowerCase())) { no(); this.toggle(k.toLowerCase()); }
      return;
    }
    const arrow = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k], n = this.picked.length;
    if (arrow && n) { no(); this.takeText(); this.snap("nudge"); const d = e.shiftKey ? 10 : 1; this.picked.forEach((x) => { const b = this.boxOf(x); this.deck.move(this.slide, b, { ...b.f, x: b.f.x + arrow[0] * d, y: b.f.y + arrow[1] * d }); }); this.drawn(); } else if (k === "PageDown" || arrow && (arrow[0] + arrow[1] > 0)) { no(); this.goSlide(this.at + 1); } else if (k === "PageUp" || arrow) { no(); this.goSlide(this.at - 1); } else if ((k === "Delete" || k === "Backspace") && n) { no(); this.remove(); } else if (k === "Escape" && n) { no(); this.picked = []; this.frames(); this.known(); } else if (k === "Enter" || k === "F2") { if (n) { no(); const b = this.boxOf(this.picked[0]), box = b.cells ? b.cells[0] : b, root = this.nodeOf(b.el)?.querySelector(".sx"); if (box?.body && root) this.enterText(box, root, null, b.el); } } else if (k === "Tab") { const l = this.slide.boxes.filter((b) => !b.inside); if (l.length) { const i = l.findIndex((b) => b.el === this.picked[0]) + (e.shiftKey ? -1 : 1); if (i >= 0 && i < l.length) { no(); this.picked = [l[i].el]; this.frames(); this.known(); } } } else if (ctrl && k.toLowerCase() === "a") { no(); this.picked = this.slide.boxes.filter((b) => !b.inside).map((b) => b.el); this.frames(); this.known(); } else if (ctrl && k.toLowerCase() === "c" && n) { no(); this.copyBoxes(); } else if (ctrl && k.toLowerCase() === "x" && n) { no(); this.copyBoxes(); this.remove(); } else if (ctrl && k.toLowerCase() === "d" && n) { no(); this.copyBoxes(); this.pasteBoxes(); } else if (ctrl && k.toLowerCase() === "v" && this.clip) { no(); this.pasteBoxes(); } else if (ctrl && "biu".includes(k.toLowerCase()) && n) { no(); this.toggle(k.toLowerCase()); }
  }

  // ---------- writing on a slide ----------
  enterText(box, root, e, of = box.el) {
    if (!box?.body || !root) return;
    if (this.edit) this.leaveText();
    if (!root.isConnected) { const n = this.nodeOf(of), b = this.boxOf(of); if (!b) return; if (box.tc) { const i = b.cells?.findIndex((c) => c.tc === box.tc); box = b.cells[i]; root = n.querySelectorAll("td .sx")[i]; } else { box = b; root = n.querySelector(":scope > .st > .sx"); } }
    const t = this.slide.boxes.find((b) => b.el === of); this.picked = [t && !t.inside ? of : this.slide.boxes.find((b) => !b.inside && b.el.contains(of))?.el || of];
    this.edit = { box, root, of }; root.contentEditable = "true"; root.spellcheck = false; root.setAttribute("role", "textbox"); root.ariaLabel = "Text on the slide"; root.focus({ preventScroll: true });
    document.execCommand("defaultParagraphSeparator", false, "p");
    const p = e && document.caretRangeFromPoint?.(e.clientX, e.clientY), s = getSelection();
    if (p && root.contains(p.startContainer)) s.setBaseAndExtent(p.startContainer, p.startOffset, p.startContainer, p.startOffset); else { s.selectAllChildren(root); if (!plain(box.body)) s.collapseToEnd(); }
    this.frames(); this.known();
  }
  /** Take over what was typed, but stay in the text. */
  takeText() { if (this.edit?.fresh) { this.edit.fresh = false; this.deck.typed(this.slide, this.edit.box, this.edit.root); } }
  leaveText(quiet) {
    const ed = this.edit; if (!ed) return;
    if (!quiet) this.takeText();
    this.edit = null; this.pending = null; ed.root.contentEditable = "false"; getSelection().removeAllRanges();
    if (quiet) return;
    const b = this.boxOf(ed.of), sp = b?.el;
    if (b && !b.tc && !ed.box.tc && attr(deep(sp, "nvSpPr", "cNvSpPr"), "txBox") === "1" && !plain(ed.box.body)) { this.deck.removeBox(this.slide, sp); this.picked = []; } // an empty text box is of no use
    this.draw(); if (ed.box.tc) this.grow(ed.of); this.thumbs();
  }
  input(e) {
    if (!this.edit) return;
    const ed = this.edit, now = this.range();
    ed.fresh = true; this.takeText();
    const many = ed.root.children.length !== this.count, loose = [...ed.root.childNodes].some((n) => n.nodeType === 3 || !n.dataset?.p) || ed.root.querySelector(":scope > p > font, :scope > p > b, span:not([data-r])");
    if (this.pending && now && this.before && e.inputType.startsWith("insert") && now.a[0] === this.before[0] && now.a[1] > this.before[1]) { this.deck.format(this.slide, ed.box.body, [[now.a[0], this.before[1], now.a[1]]], this.pending); this.again(now); } else if ((many || loose) && !e.isComposing) this.again(now);
    this.pending = null; this.squeeze(); this.thumbs();
  }
  /** Draw the text again and put the cursor back. */
  again(sel = this.range()) { const ed = this.edit; ed.root.innerHTML = this.deck.redraw(this.slide, ed.box); if (sel) this.setRange(sel); }
  /** Make the text smaller when it no longer fits, as PowerPoint does, or the box higher. */
  squeeze() {
    const ed = this.edit, b = ed?.box; if (!b) return;
    if (b.tc) return this.grow(ed.of);
    const st = ed.root.parentNode, room = st.clientHeight - b.text.t - b.text.b, own = kid(b.body, "bodyPr");
    if (b.text.fit === "spAutoFit") { const need = ed.root.offsetHeight + b.text.t + b.text.b; if (Math.abs(need - b.f.h) > 1 && kid(kid(b.el, "spPr"), "xfrm") && !b.inside) { const f = { ...b.f, h: need }; this.deck.move(this.slide, b, f); b.f = f; const n = this.nodeOf(b.el); n.style.height = `${need}px`; this.frames(); } return; }
    if (b.text.fit !== "normAutofit") return;
    const was = b.text.scale, sel = this.range(); let to = 1;
    for (const x of [1, 0.925, 0.85, 0.775, 0.7, 0.625, 0.55, 0.475, 0.4, 0.325, 0.25]) { to = x; b.text.scale = x; b.text.less = x < 1 ? Math.min(0.2, 1 - x) : 0; if (x !== was || ed.root.dataset.x !== String(x)) { ed.root.innerHTML = this.deck.redraw(this.slide, b); ed.root.dataset.x = x; } if (ed.root.offsetHeight <= room + 2) break; }
    if (to !== was || kid(own, "normAutofit")) { for (const n of ["normAutofit", "noAutofit", "spAutoFit"]) kid(own, n)?.remove(); const warp = kid(own, "prstTxWarp"), fit = make(this.slide.doc, `<a:normAutofit${to < 1 ? ` fontScale="${Math.round(to * 100000)}" lnSpcReduction="${Math.round(b.text.less * 100000)}"` : ""}/>`); warp ? warp.after(fit) : own.prepend(fit); this.deck.touch(this.slide); }
    if (sel) this.setRange(sel);
  }
  /** The selected text as {a: [paragraph, place], b: [paragraph, place]}. */
  range() {
    const s = getSelection(), root = this.edit?.root; if (!root || !s.rangeCount || !root.contains(s.anchorNode)) return null;
    const r = s.getRangeAt(0), ps = [...root.children], put = (node, off) => {
      if (node === root) return off >= ps.length ? [Math.max(0, ps.length - 1), this.len(ps.at(-1))] : [off, 0];
      let p = node; while (p.parentNode !== root) p = p.parentNode;
      const q = document.createRange(); q.setStart(p, 0); q.setEnd(node, off); const f = q.cloneContents(); return [Math.max(0, ps.indexOf(p)), f.textContent.replace(/[\u200b\ufeff]/g, "").length + f.querySelectorAll?.("br").length];
    };
    return { a: put(r.startContainer, r.startOffset), b: put(r.endContainer, r.endOffset) };
  }
  len(p) { return p ? p.textContent.length + p.querySelectorAll("br[data-r]").length : 0; }
  setRange({ a, b }) {
    const root = this.edit.root, find = ([i, at]) => {
      const p = root.children[Math.min(i, root.children.length - 1)]; if (!p) return [root, 0];
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let n, last = [p, 0];
      while ((n = w.nextNode())) { if (n.nodeType === 3) { if (at <= n.data.length) return [n, at]; at -= n.data.length; last = [n, n.data.length]; } else if (n.tagName === "BR") { const j = [...n.parentNode.childNodes].indexOf(n); if (at === 0) return [n.parentNode, j]; at--; last = [n.parentNode, j + 1]; } }
      return last;
    }, x = find(a), y = find(b);
    root.focus({ preventScroll: true }); getSelection().setBaseAndExtent(...x, ...y);
  }
  /** Give the selected text, or all text of the selected boxes, another look. */
  style(f) {
    if (this.edit) {
      this.takeText(); const r = this.range() || { a: [0, 0], b: [1e6, 1e9] }, body = this.edit.box.body, n = kids(body, "p").length;
      if (r.a[0] === r.b[0] && r.a[1] === r.b[1] && plain(body)) { const old = this.pending; this.pending = old ? (x) => { old(x); f(x); } : f; this.say("What you type next gets this look."); return; }
      this.snap(); const list = []; for (let i = r.a[0]; i <= Math.min(r.b[0], n - 1); i++) list.push([i, i === r.a[0] ? r.a[1] : 0, i === r.b[0] ? r.b[1] : 1e9]);
      this.deck.format(this.slide, body, list, f); this.again(r); this.squeeze(); this.known(); this.thumbs(); return;
    }
    if (!this.picked.length) return this.say("Select a box or some text first.");
    this.snap(); for (const b of this.bodies()) this.deck.format(this.slide, b, kids(b, "p").map((_, i) => [i, 0, 1e9]), f); this.drawn();
  }
  bodies() { return this.picked.flatMap((e) => [...(e.localName === "graphicFrame" ? [] : [kid(e, "txBody")]), ...(e.localName === "graphicFrame" ? e.getElementsByTagNameNS(NS.a, "txBody") : e.localName === "grpSp" ? e.getElementsByTagNameNS(NS.p, "txBody") : [])]).filter(Boolean); }
  toggle(k) { const on = !this[k].classList.contains("on"); this.style((r) => r.setAttribute(k, k === "u" ? on ? "sng" : "none" : on ? "1" : "0")); if (this.pending) this[k].classList.toggle("on", on); }
  paras(f) {
    if (this.edit) { this.takeText(); const r = this.range() || { a: [0, 0], b: [0, 0] }, list = []; for (let i = r.a[0]; i <= r.b[0]; i++) list.push(i); this.snap(); this.deck.paragraphs(this.slide, this.edit.box.body, list, f); this.again(r); this.squeeze(); this.thumbs(); return; }
    if (!this.picked.length) return this.say("Select a box or some text first.");
    this.snap(); for (const b of this.bodies()) this.deck.paragraphs(this.slide, b, kids(b, "p").map((_, i) => i), f); this.drawn();
  }
  bullets(kind) {
    const box = this.edit?.box || this.boxOf(this.picked[0]); if (!box?.body) return this.say("Select a box with text first.");
    const p = kids(box.body, "p")[this.range()?.a[0] || 0], list = chain(p, box.styles), now = (() => { for (const e of list) for (const x of e.children) if (/^bu(None|Char|AutoNum|Blip)$/.test(x.localName)) return x.localName; return "buNone"; })(), off = now === kind;
    this.paras((pr) => { for (const n of ["buNone", "buChar", "buAutoNum", "buBlip", "buFont"]) kid(pr, n)?.remove(); if (off) { this.deck.child(pr, "<a:buNone/>", PPR); pr.setAttribute("marL", 0); pr.setAttribute("indent", 0); return; } if (kind === "buChar") { this.deck.child(pr, `<a:buFont typeface="Arial"/>`, PPR); this.deck.child(pr, `<a:buChar char="•"/>`, PPR); } else this.deck.child(pr, `<a:buAutoNum type="arabicPeriod"/>`, PPR); if (now === "buNone") { const l = +attr(pr, "lvl") || 0; pr.setAttribute("marL", 342900 + l * 342900); pr.setAttribute("indent", -342900); } });
  }
  level(d) { this.paras((p) => { const l = clamp((+attr(p, "lvl") || 0) + d, 0, 8); l ? p.setAttribute("lvl", l) : p.removeAttribute("lvl"); if (attr(p, "marL") !== null && attr(p, "indent") !== "0") p.setAttribute("marL", 342900 * (l + 1)); }); }

  // ---------- find, compare, print, show ----------
  async find() {
    const got = await this.form("Find and replace", [["Find"], ["Replace with (leave empty to only find)"]], "Go"); if (!got || !got[0]) return;
    this.takeText(); const [a, b] = got, re = new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), D = this.deck; let n = 0, first = -1;
    if (b) this.snap();
    D.slides.forEach((s, i) => { let hit = false; for (const w of D.words(s)) { const m = w.text.match(re); if (!m) continue; hit = true; n += m.length; if (b) { for (const p of kids(w.body, "p")) for (const r of [...p.children]) { const t = kid(r, "t"); if (t) t.textContent = t.textContent.replace(re, () => b); } if (plain(w.body).match(re) && !re.test(b)) D.setText(s, w.body, plain(w.body).replace(re, () => b)); re.lastIndex = 0; D.touch(s); } } if (hit && first < 0 && (i >= this.at || !b)) first = first < 0 ? i : first; });
    this.leaveText(true); if (first >= 0) this.at = first; this.picked = []; await this.show(); this.strips(); this.all(); this.say(n ? `${n} ${b ? "replaced" : `found. The first one is on slide ${this.at + 1}`}${b ? "" : ""}.` : `“${a}” is not on any slide.`);
  }
  async compare(data, when) {
    this.takeText(); const old = await new Deck(new Package(data)).open(), D = this.deck, was = new Map(old.slides.map((s) => [s.path, s])), rows = [], ids = (d, s) => new Map(d.words(s).map((w, i) => [`${attr(nameOf(w.el), "id")}:${w.kind === "cell" ? i : 0}`, w.text]));
    const mark = (a, b) => { const x = a.split(/(\s+)/), y = b.split(/(\s+)/); let i = 0, j = 0; return diffWords(x, y).map(([k, n]) => { if (k === 0) { const t = y.slice(j, j + n).join(""); i += n; j += n; return t; } if (k < 0) { const t = x.slice(i, i + n).join(""); i += n; return h("del", { textContent: t }); } const t = y.slice(j, j + n).join(""); j += n; return h("ins", { textContent: t }); }); };
    const row = (i, ...x) => rows.push(h("button", { type: "button", className: "orow gdiff", onclick: () => i >= 0 && this.goSlide(i) }, h("span", {}, ...x)));
    D.slides.forEach((s, i) => { const o = was.get(s.path); if (!o) return row(i, h("b", { textContent: `Slide ${i + 1} ` }), "is new"); was.delete(s.path); const a = ids(old, o), b = ids(D, s); let same = true; for (const k of new Set([...a.keys(), ...b.keys()])) if ((a.get(k) || "") !== (b.get(k) || "")) { same = false; row(i, h("b", { textContent: `Slide ${i + 1} ` }), ...mark(a.get(k) || "", b.get(k) || "")); } if ((o.note || "") !== (s.note || "")) { same = false; row(i, h("b", { textContent: `Slide ${i + 1}, notes ` }), ...mark(o.note, s.note)); } if (same && old.text(o) !== D.text(s)) row(i, h("b", { textContent: `Slide ${i + 1} ` }), "looks different"); });
    for (const s of was.values()) row(-1, h("b", { textContent: "Deleted slide " }), h("del", { textContent: old.titleOf(s) || "without a title" }));
    this.list.replaceChildren(h("div", { className: "orow" }, h("b", { style: "flex:1", textContent: rows.length ? `${rows.length} ${rows.length === 1 ? "difference" : "differences"} from ${when}` : `Nothing is different from ${when}` }), h("button", { type: "button", className: "btn2", textContent: "Close", onclick: () => { this.list.replaceChildren(); this.list.hidden = true; } })), ...rows); this.list.hidden = false;
  }
  async print(notes) {
    this.takeText(); const box = h("div", { className: "dprint" }), D = this.deck;
    for (const s of D.slides) { await D.ready(s); const keep = s.boxes, k = notes ? 700 / D.w : 1, page = h("div", { className: "dpage", style: notes ? "" : `width:${D.w}px;height:${D.h}px` }); page.innerHTML = `<div style="width:${D.w * k}px;height:${D.h * k}px;overflow:hidden"><div style="transform:scale(${k});transform-origin:0 0">${D.draw(s)}</div></div>${notes ? `<p class="dpnote">${escape(s.note)}</p>` : ""}`; s.boxes = keep; box.append(page); }
    this.printNode(box, notes ? "@page{size:A4;margin:12mm}" : `@page{size:${D.w}px ${D.h}px;margin:0}`);
  }
  async present() {
    this.leaveText(); const D = this.deck, list = D.slides.filter((s) => attr(s.doc.documentElement, "show") !== "0" || s === this.slide); let i = Math.max(0, list.indexOf(this.slide)), n = 0;
    const screen = h("div", { className: "dshow", tabIndex: 0, role: "dialog", ariaLabel: "Slides on the full screen" }), hold = h("div"), tag = h("p", { role: "status" }); screen.append(hold, tag);
    const go = async (to) => { if (to < 0) return; const mine = ++n; if (to > list.length) return stop(); i = to; if (i === list.length) { hold.replaceChildren(); tag.textContent = "That was the last slide. Click or press Escape to close."; return; } const s = list[i]; await D.ready(s); if (mine !== n) return; const keep = s.boxes; hold.innerHTML = D.draw(s); s.boxes = keep; size(); tag.textContent = `${i + 1} of ${list.length}`; tag.classList.remove("off"); clearTimeout(this.hide); this.hide = setTimeout(() => tag.classList.add("off"), 1800); }, size = () => { const k = Math.min(innerWidth / D.w, innerHeight / D.h), e = hold.firstChild; if (e) e.style.cssText += `;transform:scale(${k});left:${(innerWidth - D.w * k) / 2}px;top:${(innerHeight - D.h * k) / 2}px`; };
    const stop = () => { removeEventListener("resize", size); document.removeEventListener("fullscreenchange", full); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); this.app.wholeScreen?.(false); screen.remove(); this.goSlide(D.slides.indexOf(list[Math.min(i, list.length - 1)])); this.stage.focus(); }, full = () => { if (!document.fullscreenElement && screen.isConnected) stop(); };
    screen.addEventListener("keydown", (e) => { e.stopPropagation(); const d = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": 1, Enter: 1, n: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1, p: -1 }[e.key]; if (d) { e.preventDefault(); go(i + d); } else if (e.key === "Home") go(0); else if (e.key === "End") go(list.length - 1); else if (e.key === "Escape") { e.preventDefault(); stop(); } });
    screen.addEventListener("click", (e) => go(i + (e.clientX < innerWidth * 0.2 ? -1 : 1)));
    (document.querySelector(".app") || document.body).append(screen); addEventListener("resize", size); screen.focus(); await go(i);
    if (this.app.wholeScreen?.(true)) return;
    await screen.requestFullscreen?.().then(() => document.addEventListener("fullscreenchange", full)).catch(() => {});
  }

  // ---------- asking the AI ----------
  telling() {
    this.takeText(); const D = this.deck; let out = `${D.slides.length} slides. The user is on slide ${this.at + 1}.\n`;
    D.slides.forEach((s, i) => { D.words(s).forEach((w, k) => { out += `[slide ${i + 1} box ${k + 1} ${w.kind}] ${w.text.replace(/\n/g, " / ")}\n`; }); if (s.note) out += `[slide ${i + 1} notes] ${s.note.replace(/\n/g, " / ")}\n`; });
    return out.slice(0, 60000);
  }
  async apply(list) {
    this.leaveText(); this.snap(); const D = this.deck, first = D.slides.slice(), at = (n) => first[(+n || 0) - 1], text = (t) => String(t ?? ""); let done = 0, show = null; const words = new Map(first.map((s) => [s, D.words(s)])), last = new Map();
    for (const c of list) {
      const s = at(c.slide), i = D.slides.indexOf(s); let ok = false;
      if (c.do === "text" && i >= 0) { const w = words.get(s)[(+c.box || 0) - 1]; if (w) { D.setText(s, w.body, text(c.text).replace(/ \/ /g, "\n")); ok = true; show ||= s; } } else if (c.do === "add") {
        const l = D.layouts(), points = Array.isArray(c.points) ? c.points.map(text).filter(Boolean) : [], lay = (points.length ? l.find((x) => x.type === "obj" || x.type === "tx") : l.find((x) => x.type === "titleOnly")) || l[1] || l[0], after = at(c.after), from = last.get(after) || after;
        if (lay && D.slides.length < 300) { const n = await D.addSlide(lay, c.after === 0 && !last.has(null) ? -1 : from ? D.slides.indexOf(from) : D.slides.length - 1, [text(c.title), points.join("\n")]); if (c.notes) n.note = text(c.notes); last.set(c.after === 0 ? null : after, n); if (c.after === 0) last.set(undefined, n); ok = true; show ||= n; }
      } else if (c.do === "delete" && i >= 0 && D.slides.length > 1) { D.slides.splice(i, 1); ok = true; } else if (c.do === "move" && i >= 0) { D.slides.splice(i, 1); D.slides.splice(clamp((+c.to || 1) - 1, 0, D.slides.length), 0, s); ok = true; show ||= s; } else if (c.do === "notes" && i >= 0) { s.note = text(c.text).replace(/ \/ /g, "\n"); ok = true; show ||= s; }
      if (ok) done++;
    }
    if (!done) { this.past.pop(); return 0; }
    this.at = show && D.slides.includes(show) ? D.slides.indexOf(show) : clamp(this.at, 0, D.slides.length - 1); this.picked = [];
    await this.show(); this.strips(); this.all(); return done;
  }
}
