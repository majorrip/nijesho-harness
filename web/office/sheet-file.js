// An Excel file as cells that can be changed, and back. Cells never change in place: a change puts a new cell in the map,
// so that an earlier state is only the earlier map. Parts of the file that are not known here stay as they were.
import { Calc, Err, errorOf, colName, colNum, cellName, key, moved, slid, slide, renamed, sheetName, tokens } from "./formula.js";
import { BUILT, TAKA, format, isDate, readDate, readNumber } from "./number.js";
import { chartSpec, chartXml } from "./chart.js";
import { attr, deep, escape, kid, kids, place, R, ink } from "./package.js";

export const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const XDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing", A = "http://schemas.openxmlformats.org/drawingml/2006/main", C = "http://schemas.openxmlformats.org/drawingml/2006/chart", EMU = 9525;
const ORDER = "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing legacyDrawingHF picture oleObjects controls webPublishItems tableParts extLst".split(" ");
const FONT = "b i strike condense extend outline shadow u vertAlign sz color name family charset scheme".split(" ");
const PALETTE = "000000FFFFFFFF000000FF000000FFFFFF00FF00FF00FFFF".repeat(2) + "8000000080000000808080008000800080 80C0C0C08080809999FF993366FFFFCCCCFFFF660066FF80800066CCCCCCFF000080FF00FFFFFF0000FFFF80008080000000808000 00FF00CCFFCCFFFFCCFFFF9999CCFFFF99CCCC99FFFFCC993366FF33CCCC99CC00FFCC00FF9900FF6600666699969696003366339966003300333300993300993366333399333333".replace(/ /g, "");
export const parseRange = (t) => { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(t.trim()); if (!m) return null; const a = [m[2] - 1, colNum(m[1])], b = m[3] ? [m[4] - 1, colNum(m[3])] : a; return { r1: Math.min(a[0], b[0]), c1: Math.min(a[1], b[1]), r2: Math.max(a[0], b[0]), c2: Math.max(a[1], b[1]) }; };
export const rangeName = (g) => (g.r1 === g.r2 && g.c1 === g.c2 ? cellName(g.r1, g.c1) : `${cellName(g.r1, g.c1)}:${cellName(g.r2, g.c2)}`);
const clash = (a, b) => a.r1 <= b.r2 && a.r2 >= b.r1 && a.c1 <= b.c2 && a.c2 >= b.c1;
const wide = (w) => Math.round(w * 7 + 5), number = (v, d) => (v === null || v === "" || Number.isNaN(+v) ? d : +v);

export class Book {
  constructor(pack) { Object.assign(this, { pack, sheets: [], names: [], active: 0, count: 0, looks: new Map(), made: new Map(), charts: [] }); this.calc = new Calc(this); }

  async open() {
    this.main = [...(await this.pack.rels("/")).values()].find((r) => r.type === "officeDocument")?.target || "xl/workbook.xml";
    this.doc = await this.pack.xml(this.main);
    if (!this.doc || this.doc.documentElement.localName !== "workbook") throw new Error("This file has no Excel sheets in it.");
    const root = this.doc.documentElement, rels = await this.pack.rels(this.main), part = (t) => [...rels.values()].find((r) => r.type === t)?.target;
    this.dates1904 = ["1", "true"].includes(attr(kid(root, "workbookPr"), "date1904"));
    await this.readStyles(part("styles"), part("theme"));
    this.strings = part("sharedStrings");
    const sst = this.strings && await this.pack.xml(this.strings);
    this.texts = sst ? kids(sst.documentElement, "si").map(plain) : [];
    this.places = new Map();
    this.fresh = [];
    for (const x of kids(kid(root, "sheets"), "sheet")) {
      const id = x.getAttributeNS(R, "id"), path = rels.get(id)?.target, kind = rels.get(id)?.type;
      const s = { id: ++this.count, name: attr(x, "name"), hidden: !!attr(x, "state") && attr(x, "state") !== "visible", rid: id, path, el: x, other: kind !== "worksheet" };
      await this.readSheet(s);
      this.sheets.push(s);
    }
    if (!this.sheets.some((s) => !s.other)) throw new Error("This file has no sheet with cells in it.");
    for (const n of kids(kid(root, "definedNames"), "definedName")) this.names.push({ name: attr(n, "name"), text: n.textContent, el: n, own: attr(n, "localSheetId") === null ? null : this.sheets[+attr(n, "localSheetId")] || null });
    const at = this.sheets[+attr(deep(root, "bookViews", "workbookView"), "activeTab") || 0];
    this.active = this.sheets.indexOf(at && !at.hidden && !at.other ? at : this.sheets.find((s) => !s.hidden && !s.other) || this.sheets.find((s) => !s.other));
    return this;
  }
  get sheet() { return this.sheets[this.active]; }
  nameOf(name, own) { const low = name.toLowerCase(), all = this.names.filter((n) => n.name.toLowerCase() === low); return (all.find((n) => n.own === own) || all.find((n) => !n.own))?.text; }
  size(s) { if (s.sized !== s.cells) { let r = 0, c = 0; for (const [k, x] of s.cells) if (x.v !== null || x.f !== undefined) { r = Math.max(r, Math.floor(k / 16384)); c = Math.max(c, k % 16384); } s.used = { r, c }; s.sized = s.cells; } return s.used; }

  async readSheet(s) {
    Object.assign(s, { cells: new Map(), rows: new Map(), cols: [], merges: [], refs: [], charts: [], filter: null, frozen: [0, 0], grid: true });
    if (s.other || !s.path) return;
    const doc = s.doc = await this.pack.xml(s.path), root = doc.documentElement, data = kid(root, "sheetData"), shared = new Map(), pr = kid(root, "sheetFormatPr");
    s.colW = attr(pr, "defaultColWidth") ? wide(+attr(pr, "defaultColWidth")) : 64;
    s.rowH = Math.round(number(attr(pr, "defaultRowHeight"), 15) * 4 / 3);
    let r = -1;
    for (const row of data?.children || []) {
      r = number(row.getAttribute("r"), r + 2) - 1;
      const more = {};
      for (const a of row.attributes) if (!["r", "spans"].includes(a.name) && !a.name.includes(":")) more[a.name] = a.value;
      if (Object.keys(more).length) s.rows.set(r, more);
      let c = -1;
      for (const x of row.children) {
        if (x.localName !== "c") continue;
        const name = x.getAttribute("r");
        c = name ? colNum(name.replace(/\d+/, "")) : c + 1;
        s.cells.set(key(r, c), this.readCell(x, r, c, shared));
      }
    }
    if (data) data.replaceChildren();
    for (const x of kids(kid(root, "cols"), "col")) { const o = {}; for (const a of x.attributes) o[a.name] = a.value; s.cols.push({ from: +o.min - 1, to: +o.max - 1, o }); }
    s.merges = kids(kid(root, "mergeCells"), "mergeCell").map((x) => parseRange(attr(x, "ref"))).filter(Boolean);
    const pane = deep(root, "sheetViews", "sheetView", "pane"), view = deep(root, "sheetViews", "sheetView");
    if (pane && /^frozen/.test(attr(pane, "state") || "")) s.frozen = [+attr(pane, "ySplit") || 0, +attr(pane, "xSplit") || 0];
    s.grid = !["0", "false"].includes(attr(view, "showGridLines"));
    const af = kid(root, "autoFilter");
    if (af) s.filter = { at: parseRange(attr(af, "ref")), picks: new Map(kids(af, "filterColumn").map((f) => [+attr(f, "colId"), { el: f, list: kids(kid(f, "filters"), "filter").map((y) => attr(y, "val")) }])) };
    // Places written in other parts of the sheet, which move along when rows or columns are put in or taken out.
    const list = (el, name) => s.refs.push({ el, name, v: attr(el, name), kind: "area" }), text = (el) => s.refs.push({ el, v: el.textContent, kind: "formula" });
    s.rules = [];
    for (const f of kids(root, "conditionalFormatting")) { list(f, "sqref"); const at = s.refs.at(-1); for (const q of kids(f, "cfRule")) { const fs = kids(q, "formula").map((y) => { text(y); return s.refs.at(-1); }); s.rules.push({ at, el: q, fs, rank: +attr(q, "priority") || 0 }); } }
    s.rules.sort((a, b) => a.rank - b.rank);
    s.choices = [];
    for (const v of kids(kid(root, "dataValidations"), "dataValidation")) { list(v, "sqref"); const at = s.refs.at(-1); for (const y of v.children) { text(y); if (y.localName === "formula1" && attr(v, "type") === "list") s.choices.push({ at, f: s.refs.at(-1) }); } }
    for (const x of kids(kid(root, "hyperlinks"), "hyperlink")) list(x, "ref");
    for (const x of kids(kid(root, "protectedRanges"), "protectedRange")) list(x, "sqref");
    const rels = await this.pack.rels(s.path);
    s.links = new Map(kids(kid(root, "hyperlinks"), "hyperlink").map((x) => [attr(x, "ref"), rels.get(x.getAttributeNS(R, "id"))?.target]).filter((x) => x[1]));
    s.tables = [];
    for (const rel of rels.values()) if (rel.type === "table") {
      const t = await this.pack.xml(rel.target);
      if (!t) continue;
      for (const el of [t.documentElement, kid(t.documentElement, "autoFilter")]) if (el) { s.refs.push({ el, name: "ref", v: attr(el, "ref"), kind: "area", path: rel.target }); if (el === t.documentElement) s.tables.push(s.refs.at(-1)); }
    }
    const dr = [...rels.values()].find((x) => x.type === "drawing");
    if (dr) await this.readDrawing(s, dr.target);
  }
  readCell(x, r, c, shared) {
    const t = x.getAttribute("t") || "n", s = +x.getAttribute("s") || 0, ve = kid(x, "v"), fe = kid(x, "f"), raw = ve ? ve.textContent : null, o = { v: null };
    if (s) o.s = s;
    if (t === "s") { if (raw !== null) { o.si = +raw; o.v = this.texts[o.si] ?? ""; } } else if (t === "inlineStr") o.v = plain(kid(x, "is")); else if (raw !== null) o.v = t === "b" ? raw === "1" || raw === "true" : t === "e" ? errorOf(raw) : t === "str" ? raw : t === "d" ? readDate(raw)?.v ?? raw : raw === "" ? null : +raw;
    if (fe) {
      const kind = attr(fe, "t"), si = attr(fe, "si"), text = fe.textContent;
      if (kind === "shared") { if (text) { shared.set(si, { text, r, c }); o.f = text; } else { const m = shared.get(si); if (m) o.f = moved(m.text, r - m.r, c - m.c); } } else if (kind !== "dataTable" && text) { o.f = text; if (kind === "array") o.arr = attr(fe, "ref"); }
    }
    return o;
  }
  async readDrawing(s, path) {
    const doc = await this.pack.xml(path), rels = await this.pack.rels(path);
    s.drawing = path;
    for (const el of doc ? [...doc.documentElement.children] : []) {
      const from = kid(el, "from"), to = kid(el, "to"), ext = kid(el, "ext"), pt = (e) => e && { c: +kid(e, "col").textContent, dx: Math.round(kid(e, "colOff").textContent / EMU), r: +kid(e, "row").textContent, dy: Math.round(kid(e, "rowOff").textContent / EMU) };
      if (!from) continue;
      const frame = kid(el, "graphicFrame"), chart = frame && [...frame.getElementsByTagNameNS(C, "chart")][0], blip = [...el.getElementsByTagNameNS(A, "blip")][0], d = { el, from: pt(from), to: pt(to), w: ext && Math.round(attr(ext, "cx") / EMU), h: ext && Math.round(attr(ext, "cy") / EMU) };
      const target = chart && rels.get(chart.getAttributeNS(R, "id"))?.target;
      if (target) { const cd = await this.pack.xml(target); d.part = target; if (cd) { d.spec = chartSpec(cd); for (const f of cd.getElementsByTagNameNS(C, "f")) this.charts.push({ el: f, v: f.textContent, path: target, s }); } }
      if (blip) d.picture = await this.pack.picture(rels.get(blip.getAttributeNS(R, "embed"))?.target || "");
      s.charts.push(d);
    }
  }

  // ---------- looks ----------
  async readStyles(path, theme) {
    if (!path) {
      path = "xl/styles.xml";
      this.pack.putXml(path, `<styleSheet xmlns="${S}"><fonts><font><sz val="11"/><name val="Calibri"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`);
      await this.pack.link(this.main, "styles", "styles.xml");
      await this.pack.kind(path, "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml");
    }
    this.stylePath = path;
    const root = (this.styles = await this.pack.xml(path)).documentElement;
    this.codes = new Map(kids(kid(root, "numFmts"), "numFmt").map((n) => [+attr(n, "numFmtId"), attr(n, "formatCode")]));
    const colors = deep(root, "colors", "indexedColors");
    this.palette = colors ? kids(colors, "rgbColor").map((c) => ink(attr(c, "rgb")?.slice(-6))) : Array.from({ length: 64 }, (_, i) => PALETTE.slice(i * 6, i * 6 + 6));
    const th = theme && await this.pack.xml(theme), sch = th && deep(th.documentElement, "themeElements", "clrScheme");
    this.theme = sch ? ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].map((n) => { const c = kid(sch, n)?.firstElementChild; return ink(attr(c, "lastClr") || attr(c, "val")); }) : ["FFFFFF", "000000"];
    this.list = (n, one) => kids(kid(root, n), one);
    this.xfs = this.list("cellXfs", "xf"); this.fontEls = this.list("fonts", "font"); this.fillEls = this.list("fills", "fill"); this.borderEls = this.list("borders", "border"); this.dxfs = this.list("dxfs", "dxf");
  }
  color(e) {
    if (!e) return "";
    const rgb = attr(e, "rgb"), t = attr(e, "theme"), i = attr(e, "indexed"), tint = +attr(e, "tint") || 0;
    let c = rgb ? ink(rgb.slice(-6)) : t !== null ? this.theme[+t] : i !== null ? (+i === 64 ? "000000" : +i === 65 ? "FFFFFF" : this.palette[+i]) : "";
    if (!c || !tint) return c ? `#${c}` : "";
    return `#${[0, 2, 4].map((k) => { const x = parseInt(c.slice(k, k + 2), 16); return Math.round(tint < 0 ? x * (1 + tint) : x + (255 - x) * tint).toString(16).padStart(2, "0"); }).join("")}`;
  }
  fontOf(e) { const on = (n) => { const k = kid(e, n); return !!k && !["0", "false"].includes(attr(k, "val")) && attr(k, "val") !== "none"; }; return { b: on("b"), i: on("i"), u: on("u"), s: on("strike"), size: +attr(kid(e, "sz"), "val") || 0, font: attr(kid(e, "name"), "val") || "", color: this.color(kid(e, "color")) }; }
  fillOf(e) { const p = kid(e, "patternFill"), t = attr(p, "patternType"); return !p || !t || t === "none" ? "" : this.color(kid(p, "fgColor")) || this.color(kid(p, "bgColor")) || (t === "solid" ? "" : "#dddddd"); }
  edgesOf(e) { let css = ""; for (const k of ["left", "right", "top", "bottom"]) { const x = kid(e, k), t = attr(x, "style"); if (t && t !== "none") css += `border-${k}:${{ medium: "2px solid", thick: "3px solid", double: "3px double", dashed: "1px dashed", mediumDashed: "2px dashed", dotted: "1px dotted", hair: "1px dotted" }[t] || "1px solid"} ${this.color(kid(x, "color")) || "#000"};`; } return css; }
  /** How a cell with this style number looks: {css, code, align, wrap, ...font}. */
  look(n) {
    if (this.looks.has(n)) return this.looks.get(n);
    const x = this.xfs[n] || this.xfs[0], f = this.fontOf(this.fontEls[+attr(x, "fontId") || 0]), fill = this.fillOf(this.fillEls[+attr(x, "fillId") || 0]), al = kid(x, "alignment"), id = +attr(x, "numFmtId") || 0, v = attr(al, "vertical"), base = this.fontOf(this.fontEls[0]);
    const o = { ...f, fill, code: this.codes.get(id) ?? BUILT[id] ?? "General", align: { centerContinuous: "center", distributed: "center", fill: "left", general: "" }[attr(al, "horizontal")] ?? attr(al, "horizontal") ?? "", wrap: ["1", "true"].includes(attr(al, "wrapText")), v, pad: +attr(al, "indent") || 0, edges: this.edgesOf(this.borderEls[+attr(x, "borderId") || 0]) };
    let css = "";
    if (f.b) css += "font-weight:700;"; if (f.i) css += "font-style:italic;"; if (f.u || f.s) css += `text-decoration:${f.u ? "underline " : ""}${f.s ? "line-through" : ""};`;
    if (f.color && f.color !== "#000000") css += `color:${f.color};`;
    if (f.size && f.size !== base.size) css += `font-size:${Math.round(f.size * 4 / 3 * 10) / 10}px;`;
    if (f.font && f.font !== base.font) css += `font-family:'${f.font.replace(/['\\;]/g, "")}','Anek Bangla',sans-serif;`;
    if (fill) css += `background:${fill};`;
    if (o.wrap) css += "white-space:pre-wrap;overflow-wrap:anywhere;";
    if (v === "top") css += "align-items:flex-start;"; else if (v === "center") css += "align-items:center;";
    if (o.pad) css += `padding-left:${o.pad * 9 + 4}px;`;
    o.css = css + o.edges;
    this.looks.set(n, o);
    return o;
  }
  /** The number of a style that is like `n` with something changed: b i u s size font color fill code align wrap border. */
  styled(n, change) {
    const id = `${n}|${JSON.stringify(change)}`;
    if (this.made.has(id)) return this.made.get(id);
    const doc = this.styles, root = doc.documentElement, el = (name, o = {}) => { const e = doc.createElementNS(S, name); for (const [k, v] of Object.entries(o)) e.setAttribute(k, v); return e; };
    const x = (this.xfs[n] || this.xfs[0]).cloneNode(true), box = (name, list, one) => { kid(root, name).append(one); list.push(one); kid(root, name).setAttribute("count", list.length); return list.length - 1; }, same = (list, one) => { const t = new XMLSerializer().serializeToString(one), i = list.findIndex((y) => new XMLSerializer().serializeToString(y) === t); return i; }, use = (name, list, one) => { const i = same(list, one); return i >= 0 ? i : box(name, list, one); };
    if (["b", "i", "u", "s", "size", "font", "color"].some((k) => k in change)) {
      const f = this.fontEls[+attr(x, "fontId") || 0].cloneNode(true), put = (name, on, o) => (on ? place(f, el(name, o), FONT) : kid(f, name)?.remove());
      if ("b" in change) put("b", change.b); if ("i" in change) put("i", change.i); if ("u" in change) put("u", change.u); if ("s" in change) put("strike", change.s);
      if (change.size) put("sz", true, { val: change.size }); if ("color" in change) put("color", !!change.color, { rgb: `FF${change.color.slice(1).toUpperCase()}` });
      if (change.font) { put("name", true, { val: change.font }); kid(f, "scheme")?.remove(); }
      x.setAttribute("fontId", use("fonts", this.fontEls, f)); x.setAttribute("applyFont", "1");
    }
    if ("fill" in change) { let i = 0; if (change.fill) { const f = el("fill"), p = el("patternFill", { patternType: "solid" }); p.append(el("fgColor", { rgb: `FF${change.fill.slice(1).toUpperCase()}` }), el("bgColor", { indexed: "64" })); f.append(p); i = use("fills", this.fillEls, f); } x.setAttribute("fillId", i); x.setAttribute("applyFill", "1"); }
    if ("border" in change) { const b = el("border"); for (const k of ["left", "right", "top", "bottom"]) { const e = el(k, change.border ? { style: "thin" } : {}); if (change.border) e.append(el("color", { rgb: "FF8C8C8C" })); b.append(e); } b.append(el("diagonal")); x.setAttribute("borderId", use("borders", this.borderEls, b)); x.setAttribute("applyBorder", "1"); }
    if ("code" in change) {
      let i = Object.entries(BUILT).find(([k, c]) => c === change.code && ![5, 6, 7, 8, 14, 22, 42, 44].includes(+k))?.[0] ?? [...this.codes].find(([, c]) => c === change.code)?.[0];
      if (i === undefined) { i = Math.max(163, ...this.codes.keys()) + 1; let all = kid(root, "numFmts"); if (!all) root.prepend(all = el("numFmts")); all.append(el("numFmt", { numFmtId: i, formatCode: change.code })); this.codes.set(i, change.code); all.setAttribute("count", this.codes.size); }
      x.setAttribute("numFmtId", i); x.setAttribute("applyNumberFormat", "1");
    }
    if ("align" in change || "wrap" in change) { let a = kid(x, "alignment"); if (!a) x.prepend(a = el("alignment")); if ("align" in change) change.align ? a.setAttribute("horizontal", change.align) : a.removeAttribute("horizontal"); if ("wrap" in change) change.wrap ? a.setAttribute("wrapText", "1") : a.removeAttribute("wrapText"); x.setAttribute("applyAlignment", "1"); }
    const i = use("cellXfs", this.xfs, x);
    this.pack.touch(this.stylePath);
    this.made.set(id, i);
    return i;
  }
  /** What the rules of the file ("conditional formatting") add to the look of a cell. */
  ruled(s, r, c, v) {
    let css = "";
    for (const q of s.rules || []) {
      const areas = (q.at.areas = q.at.seen === q.at.v ? q.at.areas : q.at.v.split(/\s+/).map(parseRange).filter(Boolean)); q.at.seen = q.at.v;
      const a = areas.find((x) => r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2);
      if (!a) continue;
      const type = attr(q.el, "type"), f = (i) => { try { return this.calc.run(moved(q.fs[i].v, r - areas[0].r1, c - areas[0].c1), s, r, c); } catch { return null; } }, n = typeof v === "number" ? v : null, all = () => areas.flatMap((x) => this.numbers(s, x));
      let hit = false;
      if (type === "expression") { const x = f(0); hit = x === true || typeof x === "number" && x !== 0; }
      else if (type === "cellIs") { const op = attr(q.el, "operator"), x = f(0), y = q.fs[1] ? f(1) : null, low = (z) => (typeof z === "string" ? z.toLowerCase() : z ?? 0), V = low(v), X = low(x), Y = low(y); hit = typeof V === typeof X && { equal: V === X, notEqual: V !== X, greaterThan: V > X, lessThan: V < X, greaterThanOrEqual: V >= X, lessThanOrEqual: V <= X, between: V >= Math.min(X, Y) && V <= Math.max(X, Y), notBetween: V < Math.min(X, Y) || V > Math.max(X, Y) }[op]; if (v === null && op !== "equal") hit = false; }
      else if (type === "containsText") hit = String(v ?? "").toLowerCase().includes((attr(q.el, "text") || "").toLowerCase()); else if (type === "notContainsText") hit = !String(v ?? "").toLowerCase().includes((attr(q.el, "text") || "").toLowerCase()); else if (type === "containsBlanks") hit = v === null || v === ""; else if (type === "notContainsBlanks") hit = v !== null && v !== "";
      else if ((type === "duplicateValues" || type === "uniqueValues") && v !== null) { let k = 0; for (const x of areas) for (let i = x.r1; i <= Math.min(x.r2, this.size(s).r); i++) for (let j = x.c1; j <= x.c2; j++) { const w = this.calc.value(s, i, j); if (w === v || typeof w === "string" && typeof v === "string" && w.toLowerCase() === v.toLowerCase()) k++; } hit = type === "uniqueValues" ? k === 1 : k > 1; }
      else if (type === "top10" && n !== null) { const l = all().sort((x, y) => y - x), low = attr(q.el, "bottom") === "1", k = attr(q.el, "percent") === "1" ? Math.max(1, Math.floor(l.length * attr(q.el, "rank") / 100)) : +attr(q.el, "rank"); if (low) l.reverse(); hit = low ? n <= l[Math.min(k, l.length) - 1] : n >= l[Math.min(k, l.length) - 1]; }
      else if (type === "aboveAverage" && n !== null) { const l = all(), m = l.reduce((x, y) => x + y, 0) / l.length; hit = attr(q.el, "aboveAverage") === "0" ? n < m : n > m; }
      else if (type === "colorScale" && n !== null) {
        const sc = kid(q.el, "colorScale"), l = all().sort((x, y) => x - y), at = kids(sc, "cfvo").map((o) => { const t = attr(o, "type"), w = +attr(o, "val"); return t === "min" ? l[0] : t === "max" ? l.at(-1) : t === "num" ? w : t === "percent" ? l[0] + (l.at(-1) - l[0]) * w / 100 : l[Math.round((l.length - 1) * w / 100)]; }), cs = kids(sc, "color").map((x) => this.color(x)), i = Math.max(0, at.findIndex((x, j) => j && n <= x) - 1), k = Math.max(0, Math.min(1, (n - at[i]) / (at[i + 1] - at[i] || 1)));
        if (cs[i + 1]) css += `background:${mix(cs[i], cs[i + 1], n > at.at(-1) ? 1 : k)};`;
      } else if (type === "dataBar" && n !== null) { const l = all(), hi = Math.max(0, ...l), lo = Math.min(0, ...l), p = Math.round((n - lo) / (hi - lo || 1) * 100), col = this.color(kid(kid(q.el, "dataBar"), "color")) || "#638ec6"; css += `background:linear-gradient(90deg,${col}66 ${p}%,transparent ${p}%);`; }
      const d = hit && this.dxfs[+attr(q.el, "dxfId")];
      if (d) { const fo = this.fontOf(kid(d, "font")), p = deep(d, "fill", "patternFill"), bg = p && attr(p, "patternType") !== "none" && (this.color(kid(p, "bgColor")) || this.color(kid(p, "fgColor"))); if (fo.b) css += "font-weight:700;"; if (fo.i) css += "font-style:italic;"; if (fo.color) css += `color:${fo.color};`; if (bg) css += `background:${bg};`; }
      if (hit && attr(q.el, "stopIfTrue") === "1") break;
    }
    return css;
  }
  numbers(s, a) { const id = `${s.id}${rangeName(a)}`, m = (this.calc.lists ||= new Map()); if (m.has(id)) return m.get(id); const out = [], z = this.size(s); for (let r = a.r1; r <= Math.min(a.r2, z.r); r++) for (let c = a.c1; c <= Math.min(a.c2, z.c); c++) { const v = this.calc.value(s, r, c); if (typeof v === "number") out.push(v); } m.set(id, out); return out; }
  /** The choices of a cell that has a list to choose from. */
  choicesAt(s, r, c) {
    const q = (s.choices || []).find((x) => x.at.v.split(/\s+/).map(parseRange).some((a) => a && r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2));
    if (!q) return null;
    if (/^".*"$/.test(q.f.v)) return q.f.v.slice(1, -1).split(",").map((x) => x.trim());
    try { const f = tokens(q.f.v).length === 1 && tokens(q.f.v)[0].kind === "name" ? this.nameOf(q.f.v, s) : q.f.v, t = tokens(f)[0], a = this.calc.area(t, { sheet: s, r, c }), out = []; for (let i = a.r1; i <= Math.min(a.r2, this.size(a.sheet).r); i++) for (let j = a.c1; j <= a.c2; j++) { const v = this.calc.value(a.sheet, i, j); if (v !== null && v !== "") out.push(this.show(a.sheet, i, j).text); } return out; } catch { return null; }
  }

  // ---------- cells ----------
  touched() { this.calc.clear(); this.calc.lists = null; }
  /** Take over the map of a sheet before the first change after a snapshot. */
  own(s) { if (s.held) { s.cells = new Map(s.cells); s.rows = new Map(s.rows); s.cols = s.cols.map((c) => ({ ...c, o: { ...c.o } })); s.merges = [...s.merges]; s.held = false; } s.dirty = true; }
  put(s, r, c, x) { this.own(s); const old = s.cells.get(key(r, c)); if (!x || x.v === null && x.f === undefined && !x.s) s.cells.delete(key(r, c)); else s.cells.set(key(r, c), x); return old; }
  value(s, r, c) { return this.calc.value(s, r, c); }
  show(s, r, c) { const x = s.cells.get(key(r, c)); if (!x) return { text: "" }; const v = this.calc.value(s, r, c); return format(this.dates1904 && typeof v === "number" && isDate(this.look(x.s || 0).code) ? v + 1462 : v, this.look(x.s || 0).code); }
  /** The text to edit in a cell. */
  raw(s, r, c) {
    const x = s.cells.get(key(r, c));
    if (!x) return "";
    if (x.f !== undefined) return `=${x.f}`;
    if (typeof x.v === "number") { const code = this.look(x.s || 0).code; if (isDate(code)) return format(x.v + (this.dates1904 ? 1462 : 0), x.v < 1 ? "h:mm:ss" : x.v % 1 ? "dd/mm/yyyy h:mm" : "dd/mm/yyyy").text; if (/%/.test(code)) return `${+(x.v * 100).toPrecision(14)}%`; return String(x.v); }
    if (x.v === null) return "";
    if (typeof x.v === "boolean") return x.v ? "TRUE" : "FALSE";
    const t = String(x.v);
    return typeof x.v === "string" && (t[0] === "=" || readNumber(t) !== null || readDate(t)) ? `'${t}` : t;
  }
  /** What a person typed becomes a cell. */
  typed(s, r, c, text) {
    const old = s.cells.get(key(r, c)), st = old?.s ?? this.rowStyle(s, r) ?? this.colStyle(s, c), base = st ? { s: st } : {}, look = this.look(st || 0);
    if (text === "") return base.s ? { v: null, ...base } : null;
    if (text[0] === "'") return { v: text.slice(1), ...base };
    if (text[0] === "=" && text.length > 1) { const f = this.tidy(text.slice(1)); return { v: null, f, ...base }; }
    if (look.code === "@") return { v: text, ...base };
    const n = readNumber(text);
    if (n !== null) {
      if (/^0\d+$/.test(text.trim())) return { v: text.trim(), ...base }; // a phone number keeps its 0
      const code = look.code !== "General" ? null : /%$/.test(text.trim()) ? (/\./.test(text) ? "0.00%" : "0%") : /৳|\btk\b|taka|bdt/i.test(text) ? TAKA : /\d,\d/.test(text) ? (/\./.test(text) ? "#,##0.00" : "#,##0") : null;
      return { v: n, ...base, ...(code ? { s: this.styled(st || 0, { code }) } : {}) };
    }
    const d = readDate(text);
    if (d) return { v: d.v - (this.dates1904 ? 1462 : 0), ...base, ...(isDate(look.code) ? {} : { s: this.styled(st || 0, { code: d.code }) }) };
    if (/^(true|false)$/i.test(text)) return { v: text.toLowerCase() === "true", ...base };
    return { v: text, ...base };
  }
  tidy(f) { // close what was left open, and write names in capitals
    let t = f.trim(), open = 0, inText = false;
    for (const ch of t) { if (ch === '"') inText = !inText; else if (!inText) open += ch === "(" ? 1 : ch === ")" ? -1 : 0; }
    if (inText) t += '"';
    if (open > 0) t += ")".repeat(open);
    try { return tokens(t).map((x) => (x.kind === "fn" || x.kind === "ref" && x.sheet === null ? x.text.toUpperCase() : x.text)).join(""); } catch { return t; }
  }
  rowStyle(s, r) { const x = s.rows.get(r); return x?.customFormat && +x.s ? +x.s : undefined; }
  colStyle(s, c) { const x = s.cols.find((k) => c >= k.from && c <= k.to); return x && +x.o.style ? +x.o.style : undefined; }
  colWidth(s, c) { const x = s.cols.find((k) => c >= k.from && c <= k.to)?.o; return !x ? s.colW : ["1", "true"].includes(x.hidden) ? 0 : x.width ? wide(+x.width) : s.colW; }
  rowHeight(s, r) { const x = s.rows.get(r); return !x ? s.rowH : ["1", "true"].includes(x.hidden) ? 0 : x.ht ? Math.round(x.ht * 4 / 3) : s.rowH; }
  setCols(s, a, b, change) {
    this.own(s);
    const out = [];
    let at = a;
    for (const k of [...s.cols].sort((x, y) => x.from - y.from)) {
      if (k.to < a || k.from > b) { out.push(k); continue; }
      if (k.from < a) out.push({ from: k.from, to: a - 1, o: { ...k.o } });
      if (at < k.from) out.push({ from: at, to: k.from - 1, o: { width: String((s.colW - 5) / 7), ...change } });
      out.push({ from: Math.max(a, k.from), to: Math.min(b, k.to), o: { ...k.o, ...change } });
      if (k.to > b) out.push({ from: b + 1, to: k.to, o: { ...k.o } });
      at = k.to + 1;
    }
    if (at <= b) out.push({ from: at, to: b, o: { width: String((s.colW - 5) / 7), ...change } });
    s.cols = out.sort((x, y) => x.from - y.from);
  }
  setWidth(s, a, b, px) { this.setCols(s, a, b, { width: String(Math.max(0, Math.round((px - 5) / 7 * 100) / 100)), customWidth: "1", hidden: "0" }); }
  setRow(s, r, change) { this.own(s); const x = { ...s.rows.get(r), ...change }; for (const k in x) if (x[k] === null) delete x[k]; Object.keys(x).length ? s.rows.set(r, x) : s.rows.delete(r); }

  // ---------- rows and columns ----------
  /** Put in (n > 0) or take out (n < 0) rows or columns. Everything that points at the cells below or to the right moves along. */
  shift(s, by, at, n) {
    const row = by === "row", tables = s.tables.map((t) => parseRange(t.v)).filter(Boolean), end = n > 0 ? at : at - n - 1;
    for (const t of tables) {
      if (!row && end >= t.c1 && at <= t.c2 && !(n > 0 && at === t.c1)) throw new Error("These columns belong to a table that Excel made. Change its columns in Excel.");
      if (row && n < 0 && at <= t.r1 && end >= t.r1) throw new Error("The first row of a table that Excel made can't be deleted here.");
    }
    if (n > 0 && this.size(s)[row ? "r" : "c"] + n > (row ? 1048575 : 16383)) throw new Error("There is no room for more.");
    this.own(s);
    const cells = new Map(), gone = at - n;
    for (const [k, x] of s.cells) {
      let r = Math.floor(k / 16384), c = k % 16384;
      const p = row ? r : c;
      if (n < 0 && p >= at && p < gone) continue;
      if (p >= at) row ? r += n : c += n;
      cells.set(key(r, c), x.arr ? { ...x, arr: this.slideText(x.arr, by, at, n) || x.arr } : x);
    }
    if (n > 0 && at > 0) for (const [k, x] of s.cells) { const r = Math.floor(k / 16384), c = k % 16384; if ((row ? r : c) === at - 1 && x.s) for (let i = 0; i < n; i++) cells.set(row ? key(at + i, c) : key(r, at + i), { v: null, s: x.s }); }
    s.cells = cells;
    if (row) { const rows = new Map(); for (const [r, o] of s.rows) if (!(n < 0 && r >= at && r < gone)) rows.set(r >= at ? r + n : r, o); s.rows = rows; } else s.cols = s.cols.flatMap((k) => { const t = slide(k.from, k.to, at, n); return t && t[1] <= 16383 ? [{ from: t[0], to: t[1], o: k.o }] : []; });
    const box = (a) => { const t = row ? slide(a.r1, a.r2, at, n) : slide(a.c1, a.c2, at, n); return t && (row ? { ...a, r1: t[0], r2: t[1] } : { ...a, c1: t[0], c2: t[1] }); };
    s.merges = s.merges.map(box).filter((m) => m && (m.r1 !== m.r2 || m.c1 !== m.c2));
    if (s.filter?.at) { const a = box(s.filter.at); s.filter = a ? { at: a, picks: row ? s.filter.picks : new Map() } : null; }
    for (const q of s.refs) q.v = q.kind === "formula" ? slid(q.v, s.name, s.name, by, at, n) : this.slideText(q.v, by, at, n) || q.v;
    s.charts = s.charts.map((d) => { const f = (p) => { if (!p) return p; const k = row ? "r" : "c"; return p[k] >= at ? { ...p, [k]: n < 0 && p[k] < gone ? at : p[k] + n } : p; }; return { ...d, from: f(d.from), to: f(d.to), spec: d.spec && this.slideSpec(d.spec, s, by, at, n) }; });
    if (s.frozen[row ? 0 : 1] > at) s.frozen = row ? [Math.max(0, s.frozen[0] + n), s.frozen[1]] : [s.frozen[0], Math.max(0, s.frozen[1] + n)];
    this.everyFormula((f, t) => slid(f, t.name, s.name, by, at, n), s);
    this.touched();
  }
  slideText(v, by, at, n) { return v.split(/\s+/).map((t) => { const a = parseRange(t); if (!a) return t; const x = by === "row" ? slide(a.r1, a.r2, at, n) : slide(a.c1, a.c2, at, n); return x && rangeName(by === "row" ? { ...a, r1: x[0], r2: x[1] } : { ...a, c1: x[0], c2: x[1] }); }).filter(Boolean).join(" "); }
  slideSpec(p, s, by, at, n) { const f = (t) => t && slid(t, "", s.name, by, at, n); return { ...p, series: p.series.map((x) => ({ ...x, name: x.nameRef ? x.name : x.name, nameRef: f(x.nameRef), cats: f(x.cats), vals: f(x.vals) })) }; }
  /** Rewrite the formulas in all sheets, names and charts. `skip`: the charts of this sheet object are done already. */
  everyFormula(f, skip) {
    for (const t of this.sheets) {
      let cells = null;
      for (const [k, x] of t.cells) if (x.f !== undefined) { const g = f(x.f, t); if (g !== x.f) { if (!cells) { this.own(t); cells = t.cells; } cells.set(k, { ...x, f: g }); } }
      if (t !== skip) { for (const q of t.refs) if (q.kind === "formula") q.v = f(q.v, t); t.charts = t.charts.map((d) => (d.spec ? { ...d, spec: { ...d.spec, series: d.spec.series.map((x) => ({ ...x, nameRef: x.nameRef && f(x.nameRef, t), cats: x.cats && f(x.cats, t), vals: x.vals && f(x.vals, t) })) } } : d)); }
    }
    for (const n of this.names) n.text = f(n.text, n.own || { name: "" });
    for (const q of this.charts) q.v = f(q.v, { name: "" });
  }

  // ---------- sheets ----------
  freeName(base) { const has = (n) => this.sheets.some((s) => s.name.toLowerCase() === n.toLowerCase()); if (!has(base)) return base; for (let n = 2; ; n++) if (!has(`${base} ${n}`)) return `${base} ${n}`; }
  wrongName(n, own) { return !n.trim() ? "Give the sheet a name." : n.length > 31 ? "The name of a sheet can have 31 letters at most." : /[\\/?*[\]:]/.test(n) || /^'|'$/.test(n) ? "The name can't have \\ / ? * [ ] or : in it." : this.sheets.some((s) => s !== own && s.name.toLowerCase() === n.toLowerCase()) ? "There is already a sheet with this name." : ""; }
  addSheet(name = this.freeName(`Sheet${this.sheets.length + 1}`), like) {
    const doc = like ? like.doc.cloneNode(true) : new DOMParser().parseFromString(`<worksheet xmlns="${S}" xmlns:r="${R}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`, "application/xml");
    for (const n of ["drawing", "legacyDrawing", "legacyDrawingHF", "tableParts", "hyperlinks", "oleObjects", "controls", "picture", "conditionalFormatting", "dataValidations", "extLst", "pageSetup"]) kids(doc.documentElement, n).forEach((x) => x.remove());
    kids(kid(doc.documentElement, "sheetViews"), "sheetView").forEach((v) => v.removeAttribute("tabSelected"));
    const s = { id: ++this.count, name, hidden: false, doc, cells: new Map(like?.cells), rows: new Map(like?.rows), cols: like ? like.cols.map((c) => ({ ...c, o: { ...c.o } })) : [], merges: [...like?.merges || []], refs: [], charts: [], rules: [], choices: [], tables: [], links: new Map(), filter: null, frozen: like?.frozen || [0, 0], grid: like?.grid ?? true, colW: like?.colW || 64, rowH: like?.rowH || 20, dirty: true };
    this.sheets = [...this.sheets]; this.sheets.splice(this.active + 1, 0, s);
    this.active++;
    this.touched();
    return s;
  }
  renameSheet(s, name) { const old = s.name; this.everyFormula((f) => renamed(f, old, name)); s.name = name; this.touched(); }
  dropSheet(s) { this.everyFormula((f, t) => (t === s ? f : f.includes("!") ? this.lost(f, s.name) : f)); const i = this.sheets.indexOf(s); this.sheets = this.sheets.filter((x) => x !== s); this.names = this.names.filter((n) => n.own !== s); this.active = Math.min(Math.max(0, i - (i <= this.active && i > 0 ? 1 : 0)), this.sheets.length - 1); if (this.sheet.hidden || this.sheet.other) this.active = this.sheets.findIndex((x) => !x.hidden && !x.other); this.touched(); }
  lost(f, name) { try { return tokens(f).map((t) => (t.kind === "ref" && t.sheet !== null && t.sheet.toLowerCase() === name.toLowerCase() ? "#REF!" : t.text)).join(""); } catch { return f; } }

  // ---------- undo ----------
  state() { for (const s of this.sheets) s.held = true; return { sheets: this.sheets.map((s) => ({ s, name: s.name, cells: s.cells, rows: s.rows, cols: s.cols, merges: s.merges, charts: s.charts, filter: s.filter, frozen: s.frozen, refs: s.refs.map((q) => q.v) })), names: this.names.map((n) => ({ n, text: n.text })), charts: this.charts.map((q) => q.v), active: this.active }; }
  restore(o) { this.sheets = o.sheets.map(({ s, refs, ...x }) => { Object.assign(s, x, { held: true, dirty: true }); s.refs.forEach((q, i) => { q.v = refs[i]; }); return s; }); this.names = o.names.map(({ n, text }) => { n.text = text; return n; }); this.charts.forEach((q, i) => { q.v = o.charts[i]; }); this.active = Math.min(o.active, this.sheets.length - 1); this.touched(); }

  // ---------- back to the file ----------
  async write() {
    const root = this.doc.documentElement, rels = await this.pack.rels(this.main), box = kid(root, "sheets"), el = (n, o = {}) => { const e = this.doc.createElementNS(S, n); for (const [k, v] of Object.entries(o)) e.setAttribute(k, v); return e; };
    let id = Math.max(0, ...kids(box, "sheet").map((x) => +attr(x, "sheetId")));
    for (const x of kids(box, "sheet")) if (!this.sheets.some((s) => s.el === x)) { // a sheet that was deleted
      const r = x.getAttributeNS(R, "id"), path = rels.get(r)?.target;
      await this.pack.unlink(this.main, r);
      if (path) { this.pack.drop(path); this.pack.drop(this.pack.relsOf(path)); await this.pack.unkind(path); }
      x.remove();
    }
    for (const s of this.sheets) {
      if (!s.el) {
        s.path = this.pack.free("xl/worksheets/sheet#.xml");
        this.pack.put(s.path, "");
        await this.pack.kind(s.path, "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
        s.rid = await this.pack.link(this.main, "worksheet", `/${s.path}`);
        s.el = el("sheet", { sheetId: ++id });
        s.el.setAttributeNS(R, "r:id", s.rid);
      }
      s.el.setAttribute("name", s.name);
      box.append(s.el);
    }
    const names = kid(root, "definedNames");
    if (names) { names.replaceChildren(...this.names.map((n) => { n.el.textContent = n.text; n.own ? n.el.setAttribute("localSheetId", this.sheets.indexOf(n.own)) : n.el.removeAttribute("localSheetId"); return n.el; })); if (!this.names.length) names.remove(); }
    deep(root, "bookViews", "workbookView")?.setAttribute("activeTab", this.active);
    let calc = kid(root, "calcPr");
    if (!calc) { calc = el("calcPr"); const after = names?.isConnected ? names : box; after.after(calc); }
    calc.setAttribute("fullCalcOnLoad", "1");
    const chain = [...rels].find(([, r]) => r.type === "calcChain");
    if (chain) { await this.pack.unlink(this.main, chain[0]); this.pack.drop(chain[1].target); await this.pack.unkind(chain[1].target); }
    this.pack.touch(this.main);
    for (const q of this.charts) if (q.el.textContent !== q.v) { q.el.textContent = q.v; this.pack.touch(q.path); }
    for (const s of this.sheets) if (!s.other) await this.writeSheet(s);
    if (this.fresh.length) {
      if (!this.strings) { this.strings = "xl/sharedStrings.xml"; this.pack.putXml(this.strings, `<sst xmlns="${S}"/>`); await this.pack.link(this.main, "sharedStrings", "/xl/sharedStrings.xml"); await this.pack.kind(this.strings, "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"); }
      const doc = await this.pack.xml(this.strings);
      const more = new DOMParser().parseFromString(`<x xmlns="${S}">${this.fresh.map((t) => `<si><t xml:space="preserve">${escape(t)}</t></si>`).join("")}</x>`, "application/xml");
      doc.documentElement.append(...[...more.documentElement.children].map((x) => doc.importNode(x, true)));
      doc.documentElement.removeAttribute("count"); doc.documentElement.setAttribute("uniqueCount", this.texts.length);
      this.pack.touch(this.strings);
      this.fresh = [];
    }
  }
  textAt(t) { let i = this.places.get(t); if (i === undefined) { i = this.texts.push(t) - 1; this.fresh.push(t); this.places.set(t, i); } return i; }
  cellXml(s, r, c, x) {
    const at = `<c r="${cellName(r, c)}"${x.s ? ` s="${x.s}"` : ""}`, v = x.f !== undefined ? this.calc.value(s, r, c) : x.v;
    if (x.f === undefined) {
      if (v === null) return `${at}/>`;
      if (typeof v === "string") return `${at} t="s"><v>${x.si !== undefined && this.texts[x.si] === v ? x.si : this.textAt(v)}</v></c>`;
    }
    const f = x.f === undefined ? "" : `<f${x.arr ? ` t="array" ref="${x.arr}"` : ""}>${escape(x.f)}</f>`;
    return typeof v === "number" ? `${at}>${f}<v>${v}</v></c>` : typeof v === "boolean" ? `${at} t="b">${f}<v>${+v}</v></c>` : v instanceof Err ? (v.name === "#CYCLE!" ? `${at}>${f}</c>` : `${at} t="e">${f}<v>${v.name}</v></c>`) : `${at} t="str">${f}<v>${escape(v ?? "")}</v></c>`;
  }
  async writeSheet(s) {
    const root = s.doc.documentElement, el = (n, o = {}) => { const e = s.doc.createElementNS(S, n); for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) e.setAttribute(k, v); return e; }, put = (e) => place(root, e, ORDER);
    const size = this.size(s), lines = new Map();
    for (const [k, x] of s.cells) { const r = Math.floor(k / 16384); (lines.get(r) || lines.set(r, []).get(r)).push([k % 16384, x]); }
    for (const r of s.rows.keys()) if (!lines.has(r)) lines.set(r, []);
    const data = [...lines].sort((a, b) => a[0] - b[0]).map(([r, l]) => `<row r="${r + 1}"${Object.entries(s.rows.get(r) || {}).map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}>${l.sort((a, b) => a[0] - b[0]).map(([c, x]) => this.cellXml(s, r, c, x)).join("")}</row>`).join("");
    put(el("dimension", { ref: `A1:${cellName(size.r, size.c)}` }));
    kid(root, "cols")?.remove();
    if (s.cols.length) { const cols = el("cols"); cols.append(...s.cols.map((k) => el("col", { ...k.o, min: k.from + 1, max: k.to + 1 }))); put(cols); }
    kid(root, "mergeCells")?.remove();
    if (s.merges.length) { const m = el("mergeCells", { count: s.merges.length }); m.append(...s.merges.map((g) => el("mergeCell", { ref: rangeName(g) }))); put(m); }
    for (const q of s.refs) if (q.name ? attr(q.el, q.name) !== q.v : q.el.textContent !== q.v) { if (q.name) q.el.setAttribute(q.name, q.v); else q.el.textContent = q.v; if (q.path) this.pack.touch(q.path); }
    const af = kid(root, "autoFilter");
    if (!s.filter) af?.remove();
    else { const f = el("autoFilter", { ref: rangeName(s.filter.at) }); for (const [c, p] of [...s.filter.picks].sort((a, b) => a[0] - b[0])) { if (p.el) { f.append(p.el.cloneNode(true)); continue; } const x = el("filterColumn", { colId: c }), y = el("filters", { blank: p.list.includes("") ? "1" : null }); y.append(...p.list.filter(Boolean).map((v) => el("filter", { val: v }))); x.append(y); f.append(x); } put(f); }
    const view = deep(root, "sheetViews", "sheetView");
    if (view) {
      s === this.sheet ? view.setAttribute("tabSelected", "1") : view.removeAttribute("tabSelected");
      const [y, x] = s.frozen, had = kid(view, "pane"), [oy, ox] = had ? [+attr(had, "ySplit") || 0, +attr(had, "xSplit") || 0] : [0, 0];
      if (y !== oy || x !== ox) { had?.remove(); kids(view, "selection").forEach((q) => q.remove()); if (y || x) view.prepend(el("pane", { xSplit: x || null, ySplit: y || null, topLeftCell: cellName(y, x), activePane: x && y ? "bottomRight" : y ? "bottomLeft" : "topRight", state: "frozen" })); }
    }
    if (s.drawing || s.charts.length) await this.writeDrawing(s, put, el);
    const mark = el("sheetData");
    put(mark);
    const t = new XMLSerializer().serializeToString(s.doc).replace(/<sheetData(?: [^>]*)?(?:\/>|><\/sheetData>)/, () => `<sheetData>${data}</sheetData>`);
    this.pack.put(s.path, t.startsWith("<?xml") ? t : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${t}`);
  }
  async writeDrawing(s, put, el) {
    if (!s.drawing) {
      s.drawing = this.pack.free("xl/drawings/drawing#.xml");
      this.pack.putXml(s.drawing, `<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}"/>`);
      await this.pack.kind(s.drawing, "application/vnd.openxmlformats-officedocument.drawing+xml");
      const e = el("drawing");
      e.setAttributeNS(R, "r:id", await this.pack.link(s.path, "drawing", `/${s.drawing}`));
      put(e);
    }
    const doc = await this.pack.xml(s.drawing), root = doc.documentElement, all = [];
    for (const d of s.charts) {
      if (!d.el) {
        const part = this.pack.free("xl/charts/chart#.xml"), text = chartXml(d.spec, this);
        this.pack.put(part, text);
        await this.pack.kind(part, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
        const id = await this.pack.link(s.drawing, "chart", `/${part}`), n = root.children.length + all.length + 2, x = new DOMParser().parseFromString(`<xdr:oneCellAnchor xmlns:xdr="${XDR}" xmlns:a="${A}"><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${d.w * EMU}" cy="${d.h * EMU}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n}" name="Chart ${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${R}" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`, "application/xml").documentElement;
        d.el = doc.importNode(x, true); d.part = part;
        const cd = await this.pack.xml(part);
        for (const f of cd.getElementsByTagNameNS(C, "f")) this.charts.push({ el: f, v: f.textContent, path: part, s });
      }
      for (const [name, p] of [["from", d.from], ["to", d.to]]) if (p) { const e = kid(d.el, name); if (e) for (const [k, v] of [["col", p.c], ["colOff", p.dx * EMU], ["row", p.r], ["rowOff", p.dy * EMU]]) { const q = kid(e, k); if (k.endsWith("Off") ? Math.abs(q.textContent - v) >= EMU : q.textContent !== String(v)) q.textContent = v; } }
      all.push(d.el);
    }
    for (const x of [...root.children]) if (kid(x, "from") && !all.includes(x)) x.remove();
    root.append(...all.filter((x) => x.parentNode !== root));
    this.pack.touch(s.drawing);
  }
  // ---------- CSV ----------
  csv(s) { const z = this.size(s), out = []; for (let r = 0; r <= z.r; r++) { const row = []; for (let c = 0; c <= z.c; c++) { const v = this.calc.value(s, r, c), x = s.cells.get(key(r, c)); let t = typeof v === "number" && !isDate(this.look(x?.s || 0).code) && !/%/.test(this.look(x?.s || 0).code) ? String(+v.toPrecision(15)) : this.show(s, r, c).text; if (/^[=+@]|^-(?![\d.])/.test(t) && typeof v === "string") t = `'${t}`; row.push(/[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t); } out.push(row.join(",")); } return `\uFEFF${out.join("\r\n")}\r\n`; }
  fromCsv(s, data) {
    let t;
    try { t = new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { t = new TextDecoder(new Uint8Array(data)[0] === 0xff ? "utf-16le" : "windows-1252").decode(data); }
    t = t.replace(/^\uFEFF/, "");
    const head = t.slice(0, 5000).split("\n")[0], by = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0];
    rowsOf(t, by).forEach((row, r) => row.forEach((v, c) => { if (v !== "") { const x = this.typed(s, r, c, v[0] === "=" ? `'${v}` : v); if (x) s.cells.set(key(r, c), x); } }));
    s.dirty = false;
    this.touched();
  }
}
/** Rows of a text with a sign between the values, as in CSV or from the clipboard. */
export function rowsOf(t, by = "\t") {
  const rows = [[]];
  let v = "", quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else quoted = false; } else v += c; }
    else if (c === '"' && v === "") quoted = true; else if (c === by) { rows.at(-1).push(v); v = ""; } else if (c === "\n") { rows.at(-1).push(v); rows.push([]); v = ""; } else if (c !== "\r") v += c;
  }
  rows.at(-1).push(v);
  if (rows.at(-1).length === 1 && rows.at(-1)[0] === "") rows.pop();
  return rows;
}
const plain = (e) => { let t = ""; for (const x of e?.children || []) if (x.localName === "t") t += x.textContent; else if (x.localName === "r") t += kid(x, "t")?.textContent || ""; return t; };
const mix = (a, b, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("")}`;
export { colName, sheetName };
