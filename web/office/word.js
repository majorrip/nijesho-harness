// The Word editor beside a chat.
import { h, icon } from "../dom.js";
import { ICON } from "../words.js";
import { OfficePane } from "./pane.js";
import { WordFile, stamp } from "./word-file.js";
import { diffWords } from "./diff.js";

const STYLES = [["Title", "Title", "font-size:24px"], ["Heading 1", "Heading", "font-size:20px;font-weight:600"], ["Heading 2", "Small heading", "font-size:17px;font-weight:600"], ["Heading 3", "Smaller heading", "font-size:15px;font-weight:600"], ["Normal", "Normal text", ""], ["Quote", "Quote", "font-style:italic"]];
const FONTS = ["Calibri", "Arial", "Times New Roman", "Georgia", "Verdana", "Nirmala UI", "Kalpurush", "SolaimanLipi", "Noto Sans Bengali"], SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];
const INKS = [["Black", "#000000"], ["Grey", "#595959"], ["Wine", "#6e0f2c"], ["Red", "#c00000"], ["Orange", "#c55a11"], ["Green", "#2e7d32"], ["Blue", "#1f4e9e"], ["Purple", "#6a329f"]], PENS = [["No colour", "transparent"], ["Yellow", "#fff2a8"], ["Green", "#c9f0cf"], ["Blue", "#cfe6fb"], ["Pink", "#fbd3dc"], ["Orange", "#ffdcb8"], ["Grey", "#e4e4e4"]];
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>").replace(/\n/g, "<br>");
let count = 0;

export class WordPane extends OfficePane {
  constructor(app, chat, path, name) {
    super(app, chat, "doc", path, name || "Untitled document.docx");
    this.id = `doc${++count}`;
    this.look = h("style");
    this.page = h("div", { className: "wpage", id: this.id, contentEditable: "true", spellcheck: false, role: "textbox", ariaLabel: "Document" });
    this.page.setAttribute("aria-multiline", "true");
    this.body.append(this.look, h("div", { className: "sheetpage" }, this.top = h("div", { className: "edge" }), this.page, this.low = h("div", { className: "edge" })));
    this.tools();
    this.watch();
    this.eye = new ResizeObserver(() => this.fit());
    this.eye.observe(this.body);
  }
  tools() {
    const T = (n, d, f) => this.tool(n, d, f), cmd = (c, v) => () => this.cmd(c, v);
    this.styleName = h("span", { textContent: "Normal text" });
    this.fontName = h("span", { textContent: "Font" });
    this.sizeName = h("span", { textContent: "11" });
    const drop = (label, name, title, items, w) => this.drop(h("button", { type: "button", className: "drop", ariaLabel: label, style: w }, name, icon("M7 10l5 5 5-5", 16)), title, items);
    const swatches = (list, f) => () => [h("div", { className: "swatches" }, ...list.map(([n, c]) => h("button", { type: "button", title: n, ariaLabel: n, style: `background:${c}`, onmousedown: (e) => e.preventDefault(), onclick: () => { this.shut(); f(c); } })))];
    this.bar.append(
      this.group(T("Undo", ICON.undo, () => this.undo()), T("Redo", ICON.redo, () => this.redo())), this.gap(),
      drop("Text style", this.styleName, "Text style", () => STYLES.filter(([n]) => this.file?.styleOf(n)).map(([n, label, look]) => ({ label, look: look || "font-size:16px", on: this.styleName.textContent === label, go: () => this.setStyle(n) }))),
      drop("Font", this.fontName, "Font", () => FONTS.map((f) => ({ label: f, look: `font-family:'${f}'`, on: this.fontName.textContent === f, go: () => this.setFont("fontName", f, "fontFamily", `'${f}'`) })), "width:120px"),
      drop("Text size", this.sizeName, "Text size", () => SIZES.map((n) => ({ label: String(n), look: "font-size:15px", on: this.sizeName.textContent === String(n), go: () => this.setFont("fontSize", 7, "fontSize", `${n}pt`) })), "width:70px"), this.gap(),
      this.group(this.b = T("Bold", ICON.bold, cmd("bold")), this.i = T("Italic", ICON.italic, cmd("italic")), this.u = T("Underline", ICON.under, cmd("underline")), T("Strike through", ICON.strike, cmd("strikeThrough"))),
      this.dropTool("Text colour", ICON.text, "Text colour", swatches(INKS, (c) => this.cmd("foreColor", c)), 220), this.dropTool("Marker", ICON.pen, "Marker", swatches(PENS, (c) => this.cmd("hiliteColor", c, true)), 220), this.gap(),
      this.group(T("Bullet list", ICON.bul, () => this.setList("bullet")), T("Numbered list", ICON.num, () => this.setList("decimal"))), this.gap(),
      this.group(...[["left", "Align left", "left"], ["mid", "Centre", "center"], ["right", "Align right", "right"], ["just", "Justify", "justify"]].map(([d, n, v]) => T(n, ICON[d], () => this.eachPara((p) => { p.style.textAlign = v; })))),
      this.dropTool("Space between lines", ICON.asc, "Space between lines", () => [1, 1.15, 1.5, 2].map((n) => ({ label: String(n), look: "font-size:15px", go: () => this.eachPara((p) => { p.style.lineHeight = String(Math.round(n * 122) / 100); }) })), 180), this.gap(),
      this.dropTool("Insert", ICON.add, "Insert", () => [
        { d: ICON.table, tone: "green", label: "Table", about: "Choose rows and columns", go: () => this.newTable() }, { d: ICON.pic, tone: "blue", label: "Picture", about: "From this PC", go: () => this.app.chooseFiles((f) => this.addPicture(f[0]), "image/png,image/jpeg,image/gif") },
        { d: ICON.link, tone: "navy", label: "Link", about: "On the selected text", go: () => this.addLink() }, { d: ICON.note, tone: "amber", label: "Comment", about: "On the selected text", go: () => this.addComment() },
        { d: ICON.foot, label: "Footnote", about: "A note at the end of the page", go: () => this.addFootnote() }, { d: ICON.brk, label: "Page break", about: "What follows starts on a new page", go: () => this.addBreak() },
        { d: ICON.toc, tone: "blue", label: "Contents", about: "A list of the headings", go: () => this.addContents() }, { d: ICON.head, tone: "green", label: "Header, footer and page number", about: "The same on every page", go: () => this.editEdges() }], 330),
      this.tableTools = this.dropTool("Table", ICON.table, "This table", () => [["rowadd", "Row below", () => this.tableAct("row")], ["rowadd", "Column on the right", () => this.tableAct("col")], ["rowdel", "Delete this row", () => this.tableAct("norow")], ["rowdel", "Delete this column", () => this.tableAct("nocol")], ["bin", "Delete the table", () => this.tableAct("none")]].map(([d, label, go]) => ({ d: ICON[d] || "M5 7h14M7 7l1 13h8l1-13", label, about: "", go }))),
      T("Find and replace", ICON.search, () => this.find()));
    this.extra.append(this.fileMenu([
        { d: ICON.doc, tone: "navy", label: "Fill in a template", about: "Every {Name} or [Name] in the text", go: () => this.fillIn() }, { d: ICON.clean, tone: "blue", label: "Save a clean copy", about: "Without marks and comments", go: () => this.cleanCopy() },
        { d: ICON.hash, tone: "amber", label: "Count the words", about: "", go: () => { const t = this.page.innerText.trim(); this.say(`${t ? t.split(/\s+/).length.toLocaleString("en-IN") : 0} words, ${t.length.toLocaleString("en-IN")} characters.`); } }]), this.saveBtn);
    this.tableTools.hidden = true;
  }
  async load(data) {
    this.file = await new WordFile(this.open(data)).open();
    this.look.textContent = this.file.css(`#${this.id}`);
    const g = this.file.page;
    this.page.style.cssText = `width:${g.w}px;min-height:${Math.min(g.h, 1100) - g.top - g.bottom}px;padding:0 ${g.right}px 0 ${g.left}px`;
    this.page.parentNode.style.width = `${g.w}px`;
    this.page.replaceChildren(this.file.render());
    if (!this.page.children.length) this.page.innerHTML = this.empty();
    this.file.label(this.page);
    this.past = []; this.future = [];
    await this.showEdges();
    this.fit();
    this.review();
    document.execCommand("defaultParagraphSeparator", false, "p");
  }
  fit() { const w = this.body.clientWidth; if (w && this.file) this.page.parentNode.style.zoom = Math.max(0.45, Math.min(1.1, (w - 28) / this.file.page.w)); }
  close() { super.close(); this.eye.disconnect(); clearTimeout(this.soon); document.removeEventListener("selectionchange", this.onSel); }
  async pack(path) { await this.file.write(this.page); return this.pack_.save(path); }
  state() { return this.page.innerHTML; }
  restore(html) { this.page.innerHTML = html; this.file.label(this.page); this.review(); }

  // ---------- typing ----------
  watch() {
    const page = this.page;
    page.addEventListener("beforeinput", (e) => {
      if (e.inputType === "historyUndo") { e.preventDefault(); return this.undo(); }
      if (e.inputType === "historyRedo") { e.preventDefault(); return this.redo(); }
      this.snap(e.inputType === "insertText" || e.inputType.startsWith("delete") ? e.inputType.slice(0, 6) : "");
    });
    page.addEventListener("input", () => { this.mark(true); this.mend(); clearTimeout(this.soon); this.soon = setTimeout(() => { this.file.label(page); this.review(); }, 300); });
    page.addEventListener("keydown", (e) => {
      const p = this.para();
      if (e.key === "Tab") {
        e.preventDefault();
        const td = p?.closest("td");
        if (td) { const all = [...td.closest("table").querySelectorAll("td:not([hidden])")], to = all[all.indexOf(td) + (e.shiftKey ? -1 : 1)]; if (to) return this.caret(to, true); return e.shiftKey ? undefined : this.tableAct("row"); }
        if (p?.dataset.num) return this.eachPara((x) => { const [n, l] = x.dataset.num.split(":"); if (l !== undefined) { x.dataset.num = `${n}:${Math.max(0, Math.min(8, +l + (e.shiftKey ? -1 : 1)))}`; x.style.marginLeft = x.style.textIndent = ""; const pl = this.file.level(n, x.dataset.num.split(":")[1]); if (pl) x.style.cssText += this.file.paraCss(pl.pPr); } });
        document.execCommand("insertText", false, "\t");
      }
      if (e.key === "Enter" && !e.shiftKey && p?.dataset.num && !p.textContent.trim()) { e.preventDefault(); this.eachPara((x) => this.noList(x)); } // an empty point ends the list
      if (e.key === "Enter" && !e.shiftKey && p && /^(heading|title)/i.test(this.file.styles.get(p.dataset.s)?.name || "")) this.after = true;
      if (e.key === "Backspace" && p?.dataset.num && this.atStart(p)) { e.preventDefault(); this.eachPara((x) => this.noList(x)); }
    });
    page.addEventListener("paste", (e) => { e.preventDefault(); const d = e.clipboardData, pic = [...d.files].find((f) => f.type.startsWith("image/")); if (pic) return this.addPicture(pic); this.paste(d.getData("text/html"), d.getData("text/plain")); });
    page.addEventListener("drop", (e) => { const pic = [...e.dataTransfer.files].find((f) => f.type.startsWith("image/")); e.preventDefault(); if (pic) this.addPicture(pic); });
    page.addEventListener("click", (e) => { const a = e.target.closest("a"); if (a && (e.ctrlKey || e.metaKey) && a.getAttribute("href") !== "#") this.app.page(a.href); });
    this.onSel = () => { if (page.contains(getSelection().anchorNode)) { this.range = getSelection().getRangeAt(0).cloneRange(); this.where(); } };
    document.addEventListener("selectionchange", this.onSel);
  }
  /** After typing: text outside a paragraph gets one, and the line after a heading is normal text. */
  mend() {
    if (!this.page.firstElementChild) { this.page.innerHTML = this.empty(); this.caret(this.page.firstElementChild); }
    if (this.after) { this.after = false; const p = this.para(); if (p && !p.textContent.trim()) this.putStyle(p, this.file.usual); }
  }
  para() { const n = getSelection().anchorNode, e = n?.nodeType === 1 ? n : n?.parentElement, p = e?.closest?.("p"); return p && this.page.contains(p) ? p : null; }
  atStart(p) { const r = getSelection().getRangeAt(0); if (!r.collapsed) return false; const t = document.createRange(); t.selectNodeContents(p); t.setEnd(r.startContainer, r.startOffset); return !t.toString(); }
  caret(el, all) { const r = document.createRange(); r.selectNodeContents(el); if (!all) r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  back() { if (this.range && !this.page.contains(getSelection().anchorNode)) { this.page.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(this.range); } else if (!this.range) { this.page.focus(); this.caret(this.page.lastElementChild || this.page); } }
  paras() { this.back(); const r = getSelection().getRangeAt(0), all = [...this.page.querySelectorAll("p")].filter((p) => !p.closest(".keep") && r.intersectsNode(p)); return all.length ? all : [this.para()].filter(Boolean); }
  eachPara(f) { const list = this.paras(); this.snap(); list.forEach(f); this.file.label(this.page); this.mark(true); this.where(); }
  cmd(name, value, css) { this.back(); this.snap(); document.execCommand("styleWithCSS", false, !!css); document.execCommand(name, false, value); this.where(); }
  /** The bar shows how the text at the cursor looks. */
  where() {
    const p = this.para();
    if (!p) return;
    const name = this.file.styles.get(p.dataset.s)?.name || "Normal", n = getSelection().anchorNode, css = getComputedStyle(n.nodeType === 1 ? n : n.parentElement);
    this.styleName.textContent = STYLES.find((s) => s[0].toLowerCase() === name.toLowerCase())?.[1] || name;
    this.fontName.textContent = css.fontFamily.split(",")[0].replace(/["']/g, "");
    this.sizeName.textContent = String(Math.round(parseFloat(css.fontSize) * 0.75 * 2) / 2);
    for (const [b, c] of [[this.b, "bold"], [this.i, "italic"], [this.u, "underline"]]) b.classList.toggle("on", document.queryCommandState(c));
    this.tableTools.hidden = !p.closest("table");
  }
  putStyle(p, id) { p.className = this.file.cls(id); p.dataset.s = id; const n = this.file.chain(id).map((x) => [...x.pPr?.children || []].find((y) => y.localName === "numPr")).filter(Boolean).length; if (!n) this.noList(p); p.style.cssText = p.style.textAlign ? `text-align:${p.style.textAlign}` : ""; }
  setStyle(name) { const id = this.file.styleOf(name); this.eachPara((p) => this.putStyle(p, id)); }
  setFont(cmd, value, prop, real) {
    this.cmd(cmd, value);
    for (const f of this.page.querySelectorAll(cmd === "fontSize" ? "font[size='7']" : `font[face]`)) { f.removeAttribute(cmd === "fontSize" ? "size" : "face"); f.style[prop] = real; f.querySelectorAll("[style]").forEach((x) => { x.style[prop] = real; }); }
    this.where();
  }
  noList(p) { delete p.dataset.num; delete p.dataset.n; p.style.marginLeft = p.style.textIndent = ""; }
  async setList(format) {
    const list = this.paras(), num = await this.file.listFor(format), has = list.every((p) => p.dataset.num && (this.file.level(...p.dataset.num.split(":"))?.format === "bullet") === (format === "bullet"));
    this.eachPara((p) => { if (has) return this.noList(p); const l = p.dataset.num?.split(":")[1] || "0"; p.dataset.num = `${num}:${l}`; p.style.marginLeft = p.style.textIndent = ""; p.style.cssText += this.file.paraCss(this.file.level(num, l).pPr); });
  }
  paste(html, text) {
    this.snap();
    const p = this.para(), fresh = (inner, s, num) => `<p class="${this.file.cls(s)}" data-s="${s}"${num ? ` data-num="${num}"` : ""}>${inner || "<br>"}</p>`, out = [];
    if (html) {
      const doc = new DOMParser().parseFromString(html, "text/html"), inline = (n) => { let t = ""; for (const x of n.childNodes) { if (x.nodeType === 3) t += esc(x.data.replace(/\s+/g, " ")); else if (x.nodeType === 1 && !/^(STYLE|SCRIPT|META|LINK|TITLE)$/.test(x.tagName)) { const css = x.style, b = /^(B|STRONG)$/.test(x.tagName) && css.fontWeight !== "normal" || +css.fontWeight >= 600 || css.fontWeight === "bold", i = /^(I|EM)$/.test(x.tagName) || css.fontStyle === "italic"; let s = x.tagName === "BR" ? "<br>" : inline(x); if (b) s = `<b>${s}</b>`; if (i) s = `<i>${s}</i>`; if (x.tagName === "A" && /^https?:/i.test(x.href)) s = `<a href="${esc(x.href)}">${s}</a>`; t += s; } } return t; };
      const walk = (n, li) => { let line = ""; const flush = () => { if (line.replace(/<br>/g, "").trim()) out.push([line, li ? "li" : ""]); line = ""; }; for (const x of n.childNodes) { const t = x.tagName; if (/^(P|DIV|H[1-6]|LI|UL|OL|SECTION|ARTICLE|BLOCKQUOTE|PRE|BODY)$/.test(t || "")) { flush(); if (/^H/.test(t)) out.push([inline(x), `Heading ${Math.min(3, t[1])}`]); else if (x.querySelector("p,div,h1,h2,h3,h4,li,ul,ol,table")) walk(x, t === "LI" || li); else { const s = inline(x); if (s.trim()) out.push([s, t === "LI" || li ? "li" : ""]); } } else if (t === "TABLE") { flush(); out.push([[...x.rows].map((r) => [...r.cells].map((c) => c.textContent.trim())), "table"]); } else { const y = document.createElement("i"); y.append(x.cloneNode(true)); line += inline(y); } } flush(); };
      walk(doc.body);
    } else for (const l of text.replace(/\r/g, "").split("\n")) out.push([esc(l), ""]);
    if (!out.length) return;
    if (out.length === 1 && !["table", "li"].includes(out[0][1])) return void document.execCommand("insertHTML", false, out[0][0]);
    const list = this.file.lists?.bullet;
    (async () => {
      const num = list || (out.some((o) => o[1] === "li") ? await this.file.listFor("bullet") : "");
      const made = out.map(([x, k]) => (k === "table" ? this.tableHtml(x) : fresh(x, k.startsWith("Heading") ? this.file.styleOf(k) ?? this.file.usual : this.file.usual, k === "li" ? `${num}:0` : ""))).join(""), t = document.createElement("template");
      t.innerHTML = made;
      t.content.querySelectorAll("[data-num]").forEach((x) => { x.style.cssText = this.file.paraCss(this.file.level(num, "0").pPr); });
      const last = t.content.lastElementChild;
      getSelection().getRangeAt(0).deleteContents();
      const here = this.para() || p || this.page.lastElementChild;
      here.after(t.content);
      if (!here.textContent.trim() && !here.querySelector("img")) here.remove();
      this.caret(last.querySelector("td") || last);
      this.file.label(this.page);
      this.mark(true);
    })();
  }

  // ---------- inserting ----------
  tableHtml(rows, mark = "") { const w = Math.max(...rows.map((r) => r.length)), s = this.file.usual; return `<table class="lines"${mark}><tbody>${rows.map((r, i) => `<tr>${Array.from({ length: w }, (_, c) => `<td><p class="${this.file.cls(s)}" data-s="${s}" style="margin-bottom: 0px;">${i ? rich(String(r[c] ?? "")) || "<br>" : `<b>${rich(String(r[c] ?? "")) || "<br>"}</b>`}</p></td>`).join("")}</tr>`).join("")}</tbody></table>`; }
  insert(node) { this.back(); this.snap(); const r = getSelection().getRangeAt(0); r.deleteContents(); r.insertNode(node); r.setStartAfter(node); r.collapse(true); this.mark(true); this.review(); }
  /** Put blocks after the paragraph, or after the whole table, where the cursor is. */
  below(html) { this.back(); this.snap(); const p = this.para(), at = p?.closest("table") || p || this.page.lastElementChild, t = document.createElement("template"); t.innerHTML = html; const last = t.content.lastElementChild; at.after(t.content); if (p && at === p && !p.textContent.trim() && !p.querySelector("img,.pgbr")) p.remove(); this.mark(true); return last; }
  empty() { return `<p class="${this.file.cls("")}" data-s="${this.file.usual}"><br></p>`; }
  async newTable() { const r = await this.form("New table", [["Rows", "3"], ["Columns", "3"]], "Insert"); if (!r) return; const n = (x) => Math.max(1, Math.min(60, parseInt(x) || 3)), rows = Array.from({ length: n(r[0]) }, () => Array(Math.min(12, n(r[1]))).fill("")), last = this.below(this.tableHtml(rows) + this.empty()); this.caret(last.previousElementSibling.querySelector("td p")); }
  tableAct(what) {
    this.back();
    const td = this.para()?.closest("td"), tr = td?.parentNode, t = td?.closest("table");
    if (!t) return;
    this.snap();
    const clean = (c) => { const x = c.cloneNode(true), p = x.querySelector("p"); x.replaceChildren(p || document.createElement("p")); x.firstChild.innerHTML = "<br>"; delete x.firstChild.dataset.p; x.hidden = false; x.rowSpan = 1; return x; };
    if (what === "row") { const n = tr.cloneNode(false); delete n.dataset.new; n.append(...[...tr.cells].map(clean)); tr.after(n); this.caret(n.cells[0].firstChild); }
    if (what === "col") for (const r of t.rows) { const c = r.cells[Math.min(td.cellIndex, r.cells.length - 1)]; const x = clean(c); x.colSpan = 1; c.after(x); }
    if (what === "norow") t.rows.length > 1 ? tr.remove() : t.remove();
    if (what === "nocol") { const i = td.cellIndex; for (const r of [...t.rows]) if (r.cells.length > 1) r.cells[Math.min(i, r.cells.length - 1)].remove(); else return t.remove(); }
    if (what === "none") t.remove();
    if (what.endsWith("col")) t.querySelector("colgroup")?.remove();
    this.mark(true);
    this.mend();
  }
  async addPicture(f) {
    if (!f) return;
    const url = URL.createObjectURL(f), img = new Image();
    img.src = url;
    try { await img.decode(); } catch { return this.app.say("This picture could not be opened."); }
    let bytes = new Uint8Array(await f.arrayBuffer()), end = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif" }[f.type];
    if (!end) { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d").drawImage(img, 0, 0); bytes = new Uint8Array(await (await new Promise((d) => c.toBlob(d, "image/png"))).arrayBuffer()); end = "png"; }
    URL.revokeObjectURL(url);
    this.insert(await this.file.image(bytes, end, img.naturalWidth, img.naturalHeight));
  }
  async addLink() {
    const text = this.range?.toString() || "", r = await this.form("Link", [["Address", "", "https://"], ...(text ? [] : [["Text", ""]])], "Insert");
    if (!r?.[0]) return;
    const url = /^(https?:|mailto:)/i.test(r[0]) ? r[0] : r[0].includes("@") ? `mailto:${r[0]}` : `https://${r[0]}`;
    if (!URL.canParse(url)) return this.say("This address does not look right.");
    this.back();
    if (text) return this.cmd("createLink", url);
    this.insert(h("a", { href: url, textContent: r[1] || r[0] }));
  }
  async addComment() {
    const range = this.range;
    if (!range || range.collapsed) return this.say("Select the text first, then add the comment.");
    const r = await this.form("Comment", [["What do you want to say?", ""]], "Add");
    if (r?.[0]) await this.putComment(range, r[0], this.app.state.settings.profile?.name || "You");
  }
  async putComment(range, text, who) {
    const c = await this.file.comment(text, who), a = document.createRange(), b = document.createRange();
    this.snap();
    a.setStart(range.startContainer, range.startOffset); b.setStart(range.endContainer, range.endOffset);
    b.insertNode(c.sign); c.sign.before(c.to); a.insertNode(c.from);
    this.mark(true); this.review();
  }
  async addFootnote() { const r = await this.form("Footnote", [["Text of the note", ""]], "Add"); if (r?.[0]) { const n = await this.file.footnote(r[0]); if (this.range) this.range.collapse(false); this.insert(n); } }
  addBreak() { const last = this.below(this.empty()); last.dataset.brk = "1"; this.caret(last); }
  addContents() {
    const heads = [...this.page.querySelectorAll("p")].map((p) => [p, /^heading ([123])$/i.exec(this.file.styles.get(p.dataset.s)?.name || "")]).filter((x) => x[1] && x[0].textContent.trim());
    if (!heads.length) return this.say("There are no headings yet. Give a line the style Heading first.");
    const w = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`, f = (t) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
    const rows = heads.map(([p, m], i) => `<w:p><w:pPr><w:ind w:left="${(m[1] - 1) * 300}"/></w:pPr>${i ? "" : `${f("begin")}<w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\n \\h \\z </w:instrText></w:r>${f("separate")}`}<w:r><w:t xml:space="preserve">${esc(p.innerText.trim())}</w:t></w:r>${i === heads.length - 1 ? f("end") : ""}</w:p>`).join("");
    const x = new DOMParser().parseFromString(`<w:sdt ${w}><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>${rows}</w:sdtContent></w:sdt>`, "application/xml").documentElement;
    this.back(); this.snap();
    const at = this.para()?.closest("table") || this.para(), old = [...this.page.querySelectorAll(".keep")].find((k) => this.file.X[k.dataset.x][0].textContent.includes("TOC \\")), box = this.file.block(x);
    if (old) old.replaceWith(box); else (at || this.page.firstElementChild).before(box);
    this.mark(true);
    this.say(old ? "The contents are up to date." : "The contents are in. Choose this again when the headings have changed.");
  }
  async editEdges() { const e = await this.file.edges(), r = await this.form("On every page", [["Header", e.header.text], ["Footer", e.footer.text.replace(/\s*\d+$/, "")], ["Page number at the bottom", e.footer.page]], "Save"); if (!r) return; await this.file.setEdge("header", r[0], false); await this.file.setEdge("footer", r[1], r[2]); this.mark(true); await this.showEdges(); }
  async showEdges() { const e = await this.file.edges(); this.top.textContent = e.header.text; this.low.textContent = [e.footer.text, e.footer.page && !/\d$/.test(e.footer.text) ? "1" : ""].filter(Boolean).join("\n"); }

  // ---------- marks: changes and comments ----------
  marks() {
    const out = new Map(), add = (key, o) => { const x = out.get(key); x ? x.list.push(o) : out.set(key, { key, list: [o] }); };
    let run = null; // changes beside each other are one
    for (const e of this.page.querySelectorAll("ins,del,p[data-new],p[data-gone],table[data-new],tr[data-new],tr[data-gone]")) {
      if (e.closest(".keep") || e.tagName === "TR" && e.closest("table").dataset.new) continue;
      const own = e.closest("[data-ch]")?.dataset.ch, block = e.closest("p,table");
      if (own) add(`c${own}`, e); else { if (!run || run.block !== block) run = { block, key: `r${out.size}` }; add(run.key, e); }
    }
    return [...out.values()];
  }
  review() {
    const all = this.marks(), notes = [...this.page.querySelectorAll("[data-x].none")].flatMap((e) => this.file.idsOf(e).map((id) => ({ e, id }))).filter((x) => x.e.dataset.x !== undefined && this.file.X[x.e.dataset.x].some((y) => y.localName === "commentRangeStart" || y.localName === "r")), ids = [...new Set(notes.map((x) => x.id))].filter((id) => this.file.notes.has(id));
    const cut = (t) => (t.length > 90 ? `${t.slice(0, 90)}…` : t), say = (g) => {
      const tab = g.list.find((e) => /^(TABLE|TR)$/.test(e.tagName));
      if (tab) return [h("ins", { textContent: `Table: ${cut(tab.textContent)}` })];
      const parts = g.list.filter((e) => /^(INS|DEL)$/.test(e.tagName) && e.textContent.trim()).slice(0, 12).flatMap((e) => [h(e.tagName.toLowerCase(), { textContent: cut(e.textContent.trim()) }), " "]);
      return parts.length ? parts : ["An empty line"];
    };
    const small = (label, d, f) => h("button", { type: "button", className: "tool", ariaLabel: label, onclick: f }, icon(d));
    this.list.replaceChildren(...(all.length ? [h("div", { className: "row2 orow" }, h("b", { style: "flex:1", textContent: all.length === 1 ? "1 change to look at" : `${all.length} changes to look at` }), all.length > 1 ? h("button", { className: "btn2", textContent: "Reject all", onclick: () => this.settle(all, false) }) : null, all.length > 1 ? h("button", { className: "btn", textContent: "Accept all", onclick: () => this.settle(all, true) }) : null),
      ...all.slice(0, 40).map((g) => h("div", { className: "orow", onmouseenter: () => this.show(g.list[0]) }, h("span", { className: "owhat" }, ...say(g).filter(Boolean)), small("Reject", ICON.x, () => this.settle([g], false)), small("Accept", ICON.ok, () => this.settle([g], true))))] : []),
    ...ids.map((id) => { const n = this.file.notes.get(id); return h("div", { className: "orow", onmouseenter: () => this.show(notes.find((x) => x.id === id).e.nextElementSibling) }, icon(ICON.note, 18), h("span", { className: "owhat" }, h("b", { textContent: `${n.by}: ` }), cut(n.text)), small("Remove this comment", ICON.x, () => this.dropComment(id))); }));
    this.list.hidden = !this.list.children.length;
  }
  show(e) { e?.scrollIntoView?.({ block: "nearest" }); }
  settle(groups, yes) {
    this.snap();
    const open = (e) => e.replaceWith(...e.childNodes);
    for (const g of groups) for (const e of g.list) {
      if (!e.isConnected) continue;
      const block = /^(P|TABLE|TR)$/.test(e.tagName);
      if (block) { const goes = e.dataset.new ? !yes : yes; if (goes && e.tagName === "P" && e.dataset.gone && e.textContent.trim() && ![...e.querySelectorAll("del")].length) { delete e.dataset.gone; continue; } if (goes) e.remove(); else { delete e.dataset.new; delete e.dataset.gone; } } else if ((e.tagName === "INS") === yes) open(e); else e.remove();
    }
    this.page.querySelectorAll("[data-ch]").forEach((e) => { if (!e.querySelector("ins,del") && !e.dataset.new && !e.dataset.gone) delete e.dataset.ch; });
    this.page.querySelectorAll("p").forEach((p) => { if (!p.childNodes.length) p.append(document.createElement("br")); });
    this.mend(); this.file.label(this.page); this.mark(true); this.review();
  }
  dropComment(id) { this.snap(); for (const e of this.page.querySelectorAll("[data-x].none")) if (this.file.idsOf(e).includes(id)) e.remove(); this.page.querySelectorAll(`[data-c="${id}"]`).forEach((e) => { e.classList.remove("cm"); delete e.dataset.c; }); this.mark(true); this.review(); }
  async cleanCopy() {
    const keep = this.state();
    this.settle(this.marks(), true);
    for (const id of this.file.notes.keys()) this.dropComment(id);
    try { await this.copy(await this.pack(), this.beside(" (clean)")); } finally { this.restore(keep); await this.file.write(this.page); }
  }
  /** Show what is different from an older version as changes that can be accepted or rejected. */
  async compare(data, when) {
    const { Package } = await import("./package.js"), old = await new WordFile(new Package(data)).open(), box = document.createElement("div");
    box.append(old.render());
    this.snap();
    const text = (p) => p.textContent, a = [...box.querySelectorAll("p")].filter((p) => !p.closest(".keep")), b = [...this.page.querySelectorAll("p")].filter((p) => !p.closest(".keep")), who = `Since ${when}|${stamp().at}`;
    const ops = diffWords(a.map(text), b.map(text));
    let at = null, i = 0, j = 0, n = 0;
    while (ops.length) {
      const [k, len] = ops.shift();
      if (k === 0) { i += len; j += len; at = b[j - 1]; continue; }
      const del = k < 0 ? len : 0, ins = k > 0 ? len : ops[0]?.[0] > 0 ? ops.shift()[1] : 0;
      for (let q = 0; q < Math.max(del, ins); q++) {
        n++;
        if (q < del && q < ins) { const now = b[j + q], t = text(now); this.rewrite(now, text(a[i + q]), who, true); void t; at = now; }
        else if (q < ins) { this.whole(b[j + q], "INS", who); at = b[j + q]; }
        else { const p = document.createElement("p"); p.className = this.file.cls(""); p.dataset.s = this.file.usual; p.append(text(a[i + q])); this.whole(p, "DEL", who); if (at?.closest("td")) at = at.closest("table"); at ? at.after(p) : this.page.prepend(p); at = p; }
      }
      i += del; j += ins;
    }
    this.review(); this.mark(true);
    this.say(n ? `${n} places are different from the version of ${when}. Accept keeps the text of now, Reject brings the older text back.` : `There is no difference from the version of ${when}.`);
  }
  whole(p, tag, who, ch) { const e = document.createElement(tag); e.dataset.who = who; e.append(...p.childNodes); p.append(e); p.dataset[tag === "INS" ? "new" : "gone"] = who; if (ch) p.dataset.ch = ch; }
  /** Change the text of a paragraph word by word, with marks, so that the look of what stays is kept. */
  rewrite(p, text, who, back) {
    const pieces = [], walk = (n) => { for (const x of n.childNodes) if (x.nodeType === 3) pieces.push(x); else if (x.nodeType === 1 && x.tagName !== "DEL" && x.dataset.x === undefined || x.tagName === "A") walk(x); };
    walk(p);
    const cut = (s) => s.match(/[\p{L}\p{M}\p{N}_]+|\s+|[^\p{L}\p{M}\p{N}_\s]/gu) || [], fat = [], plain = text.replace(/\*\*(.+?)\*\*/g, (_, t, at) => { fat.push([at - fat.length * 4, t.length]); return t; }), old = pieces.map((x) => x.data).join(""), A = cut(old), B = cut(plain);
    const ops = diffWords(A, B), plan = [];
    let i = 0, j = 0, at = 0, to = 0;
    for (const [k, len] of ops) { const take = (list, from) => list.slice(from, from + len).join(""); if (k === 0) { const t = take(A, i); at += t.length; to += t.length; i += len; j += len; } else if (k < 0) { const t = take(A, i); plan.push({ del: true, at, len: t.length }); at += t.length; i += len; } else { const t = take(B, j); plan.push({ at, text: t, fat: fat.some(([s, l]) => to < s + l && to + t.length > s) }); to += t.length; j += len; } }
    const wrap = (tag) => { const e = document.createElement(tag); e.dataset.who = who; return e; };
    for (const o of plan.reverse()) { // from the end, so that the places before stay right
      let pos = 0;
      if (o.del) {
        for (const x of pieces) { const from = Math.max(o.at, pos), end = Math.min(o.at + o.len, pos + x.data.length); pos += x.data.length; if (from >= end) continue; const start = from - (pos - x.data.length), rest = x.splitText(start); rest.splitText(end - from); const e = wrap(back ? "INS" : "DEL"); rest.replaceWith(e); e.append(rest); const n = e.nextSibling; pieces.splice(pieces.indexOf(x) + 1, 0, rest, n); pos = end; }
      } else {
        const e = wrap(back ? "DEL" : "INS"), inner = o.fat ? document.createElement("b") : e;
        inner.append(o.text);
        if (inner !== e) e.append(inner);
        let done = false;
        for (const x of pieces) { if (o.at <= pos + x.data.length && (x.data.length || pieces.length === 1)) { const rest = x.splitText(o.at - pos); rest.before(e); pieces.splice(pieces.indexOf(x) + 1, 0, rest); done = true; break; } pos += x.data.length; }
        if (!done) { if (p.lastChild?.tagName === "BR") p.lastChild.remove(); p.append(e); }
      }
    }
    if (p.childNodes.length > 1 && p.lastChild?.tagName === "BR") p.lastChild.remove();
  }

  // ---------- find, template, print ----------
  find() {
    if (this.finder) { this.finder.remove(); this.finder = null; return; }
    const what = h("input", { className: "in", placeholder: "Find", ariaLabel: "Find" }), by = h("input", { className: "in", placeholder: "Replace with", ariaLabel: "Replace with" }), n = h("span", { className: "mute", role: "status" });
    const hits = () => { const out = [], q = what.value.toLowerCase(); if (!q) return out; const w = document.createTreeWalker(this.page, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode, low = t.data.toLowerCase(); if (t.parentElement.closest(".keep,del,.field")) continue; for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) out.push([t, i]); } return out; };
    let at = -1;
    const next = () => { const all = hits(); if (!all.length) return void (n.textContent = what.value ? "Not found" : ""); at = (at + 1) % all.length; const [t, i] = all[at], r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + what.value.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); t.parentElement.scrollIntoView({ block: "center" }); n.textContent = `${at + 1} of ${all.length}`; };
    const all = () => { const list = hits(); if (!list.length) return void (n.textContent = "Not found"); this.snap(); for (const [t, i] of list.reverse()) t.replaceData(i, what.value.length, by.value); this.mark(true); n.textContent = `${list.length} replaced`; };
    what.addEventListener("input", () => { at = -1; const c = hits().length; n.textContent = what.value ? `${c} found` : ""; });
    this.finder = h("form", { className: "ofind", onsubmit: (e) => { e.preventDefault(); next(); }, onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); this.find(); } } }, what, h("button", { className: "btn2", textContent: "Next" }), by, h("button", { type: "button", className: "btn2", textContent: "Replace all", onclick: all }), n, this.tool("Close", ICON.x, () => this.find(), true));
    this.bar.after(this.finder);
    what.focus();
  }
  async fillIn() {
    const pat = /\{\{?\s*([^{}\n]{1,40}?)\s*\}?\}|\[([\p{L}][^\[\]\n]{0,40})\]|«([^»\n]{1,40})»/gu, names = [...new Set([...this.page.innerText.matchAll(pat)].map((m) => m[1] || m[2] || m[3]))];
    if (!names.length) return this.say("There is nothing to fill in. Write {Name} where something should go.");
    const r = await this.form("Fill in", names.slice(0, 20).map((n) => [n, ""]), "Fill in");
    if (!r) return;
    this.snap();
    let n = 0;
    for (const p of this.page.querySelectorAll("p")) {
      if (!pat.test(p.textContent)) continue;
      pat.lastIndex = 0;
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT), text = [];
      while (w.nextNode()) text.push(w.currentNode);
      for (const m of [...text.map((x) => x.data).join("").matchAll(pat)].reverse()) { // the name may lie over several pieces of text
        const value = r[names.indexOf(m[1] || m[2] || m[3])];
        if (!value) continue;
        let pos = 0, first = true;
        for (const x of text) { const len = x.data.length, a = Math.max(m.index - pos, 0), b = Math.min(m.index + m[0].length - pos, len); if (a < b) { x.replaceData(a, b - a, first ? value : ""); first = false; } pos += len; }
        n++;
      }
    }
    this.mark(true);
    this.say(`${n} ${n === 1 ? "place is" : "places are"} filled in. Use “Save” to keep this file, or give it a new name with a clean copy.`);
  }
  print() {
    const g = this.file.page, node = this.page.cloneNode(true), mm = (x) => `${x / 96 * 25.4}mm`;
    node.removeAttribute("contenteditable"); node.style.cssText = "width:auto;padding:0";
    node.querySelectorAll("del").forEach((e) => e.remove());
    this.printNode(node, `${this.look.textContent}@page{size:${mm(g.w)} ${mm(g.h)};margin:${mm(g.top)} ${mm(g.right)} ${mm(g.bottom)} ${mm(g.left)}}`);
  }

  // ---------- the AI ----------
  telling() {
    this.told = [null]; this.tables = [];
    const out = [], name = (p) => this.file.styles.get(p.dataset.s)?.name || "Normal", text = (e) => { const c = e.cloneNode(true); c.querySelectorAll("del").forEach((d) => d.remove()); return c.textContent.replace(/\s+/g, " ").trim(); };
    for (const e of this.page.children) {
      if (e.tagName === "P") { this.told.push(e); out.push(`[${this.told.length - 1}|${e.dataset.num ? "List " : ""}${name(e)}] ${text(e)}`); }
      else if (e.tagName === "TABLE") { this.tables.push(e); this.told.push(e); out.push(`[${this.told.length - 1}|table t${this.tables.length}]`, ...[...e.rows].map((r, i) => `[t${this.tables.length}.r${i + 1}] ${[...r.cells].map(text).join(" | ")}`)); }
    }
    const pick = this.range && !this.range.collapsed && this.page.contains(this.range.startContainer) ? `\n\nThe user has selected: ${this.range.toString().slice(0, 1500)}` : "";
    let all = out.join("\n");
    if (all.length > 28000) { // the part around the cursor, and all headings
      const p = this.para()?.closest("#" + this.id + " > *"), at = Math.max(0, out.findIndex((l) => l.startsWith(`[${this.told.indexOf(p)}|`))), heads = out.filter((l) => /^\[\d+\|heading/i.test(l));
      let a = at, b = at, size = 0;
      while (size < 24000 && (a > 0 || b < out.length)) { if (b < out.length) size += out[b++].length; if (a > 0) size += out[--a].length; }
      all = `(This document is long. These are its headings:)\n${heads.join("\n").slice(0, 3000)}\n(And this is the part around the cursor:)\n${out.slice(a, b).join("\n")}`;
    }
    return all + pick;
  }
  async apply(list) {
    this.snap();
    const { by, at } = stamp(), who = `${by}|${at}`;
    let done = 0;
    const ends = new Map(), after = (n, node) => { const e = +n > 0 ? this.told[n] : null; if (+n > 0 && !e?.isConnected) return false; const prev = ends.get(n) || e; prev ? prev.after(node) : this.page.prepend(node); ends.set(n, node); return true; };
    for (const c of list) {
      const ch = `${Date.now() % 1e7}${done}`, p = this.told[c.at], isP = p?.tagName === "P" && p.isConnected;
      if (c.do === "replace" && isP && typeof c.text === "string") { p.dataset.ch = ch; this.rewrite(p, c.text, who); }
      else if (c.do === "delete" && p?.isConnected) { if (isP) this.whole(p, "DEL", who, ch); else { p.dataset.ch = ch; for (const r of p.rows) r.dataset.gone = who; } }
      else if (c.do === "insert" && typeof c.text === "string") {
        const kind = String(c.style || "Normal"), list_ = /list bullet/i.test(kind) ? "bullet" : /list number/i.test(kind) ? "decimal" : "", s = list_ ? this.file.usual : this.file.styleOf(kind) ?? this.file.usual, x = document.createElement("p");
        x.className = this.file.cls(s); x.dataset.s = s; x.innerHTML = rich(c.text);
        if (list_) { const num = await this.file.listFor(list_); x.dataset.num = `${num}:0`; x.style.cssText = this.file.paraCss(this.file.level(num, "0").pPr); }
        this.whole(x, "INS", who, ch);
        if (!after(c.after ?? this.told.length - 1, x)) continue;
      } else if (c.do === "table" && Array.isArray(c.rows) && c.rows.every(Array.isArray) && c.rows.length) { const t = document.createElement("template"); t.innerHTML = this.tableHtml(c.rows); const x = t.content.firstChild; x.dataset.new = who; x.dataset.ch = ch; if (!after(c.after ?? this.told.length - 1, x)) continue; }
      else if (c.do === "cell") { const m = /t(\d+)\.r(\d+)/.exec(c.at || ""), td = m && this.tables[m[1] - 1]?.rows[m[2] - 1]?.cells[(c.col || 1) - 1], x = td?.querySelector("p"); if (!x) continue; x.dataset.ch = ch; this.rewrite(x, String(c.text ?? ""), who); }
      else if (c.do === "note" && isP && c.text) { const r = document.createRange(); r.selectNodeContents(p); await this.putComment(r, String(c.text), by); }
      else continue;
      done++;
    }
    this.file.label(this.page); this.mark(true); this.review();
    this.show(this.marks()[0]?.list[0]);
    return done;
  }
}
