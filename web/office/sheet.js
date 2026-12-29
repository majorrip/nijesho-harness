// The Excel editor beside a chat.
import { h, icon } from "../dom.js";
import { ICON } from "../words.js";
import { OfficePane, blank } from "./pane.js";
import { Book, parseRange, rangeName, rowsOf } from "./sheet-file.js";
import { Err, cellName, colName, colNum, key, mapRefs, moved, readable, sheetName } from "./formula.js";
import { TAKA, general, isDate, readDate, readNumber } from "./number.js";
import { chartData, drawChart } from "./chart.js";
import { Package, escape } from "./package.js";

const HW = 48, HH = 26, MAXR = 1048575, MAXC = 16383;
const FILLS = [["No colour", ""], ["Yellow", "#fff2a8"], ["Green", "#d5f0da"], ["Blue", "#d6e8fa"], ["Pink", "#fbdce3"], ["Orange", "#ffe0c2"], ["Grey", "#e6e6e6"], ["Wine", "#6e0f2c"]], INKS = [["Black", ""], ["White", "#ffffff"], ["Grey", "#595959"], ["Wine", "#6e0f2c"], ["Red", "#c00000"], ["Green", "#2e7d32"], ["Blue", "#1f4e9e"], ["Orange", "#c55a11"]];
const FORMATS = [["As it is", "General", "1234.5"], ["Number", "#,##0.00", "1,234.50"], ["Whole number", "#,##0", "1,235"], ["Taka", TAKA, "৳ 1,234"], ["Percent", "0%", "12%"], ["Date", "dd/mm/yyyy", "31/12/2026"], ["Long date", "d mmmm yyyy", "31 December 2026"], ["Time", "h:mm AM/PM", "3:30 PM"], ["Text", "@", "0171"]];
const HELP = [["SUM", "Adds numbers", "SUM(B2:B9)"], ["AVERAGE", "The average", "AVERAGE(B2:B9)"], ["COUNT", "How many numbers", "COUNT(B2:B9)"], ["MAX", "The largest", "MAX(B2:B9)"], ["MIN", "The smallest", "MIN(B2:B9)"], ["IF", "One thing or another", 'IF(B2>100,"High","Low")'], ["SUMIF", "Adds only what fits", 'SUMIF(A2:A9,"Rice",B2:B9)'], ["COUNTIF", "Counts only what fits", 'COUNTIF(C2:C9,"Paid")'], ["VLOOKUP", "Finds a row and takes a value from it", "VLOOKUP(A2,F2:H9,3,FALSE)"], ["ROUND", "Rounds a number", "ROUND(B2,2)"], ["TODAY", "The date of today", "TODAY()"], ["IFERROR", "Something else when there is an error", 'IFERROR(B2/C2,"")']];
const clean = (g) => ({ r1: Math.min(g.r1, g.r2), c1: Math.min(g.c1, g.c2), r2: Math.max(g.r1, g.r2), c2: Math.max(g.c1, g.c2) });
const inside = (g, r, c) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;

export class SheetPane extends OfficePane {
  constructor(app, chat, path, name) {
    super(app, chat, "sheet", path, name || "Untitled sheet.xlsx");
    this.body.classList.add("gbody");
    this.nameBox = h("input", { className: "gname", ariaLabel: "Go to a cell", spellcheck: false, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); const a = this.placeOf(this.nameBox.value); if (a) { this.select(a); this.ed.focus(); } else this.say("There is no such cell. Write something like B12."); } } });
    this.fx = h("input", { className: "gfx", ariaLabel: "What is in the cell", spellcheck: false, autocomplete: "off", onfocus: () => { if (!this.edit) this.begin(null, true); }, oninput: () => { this.edit && (this.edit.text = this.ed.value = this.fx.value); this.hint(); }, onkeydown: (e) => this.editKey(e), onblur: () => setTimeout(() => { if (this.edit && !this.node.contains(document.activeElement)) this.commit(); }) });
    this.view = h("div", { className: "gview" });
    this.layer = h("div", { className: "gcells" });
    this.chartBox = h("div", { className: "gcharts" });
    this.ed = h("textarea", { className: "gedit idle", rows: 1, spellcheck: false, autocomplete: "off", wrap: "off", oninput: () => this.typedIn(), onkeydown: (e) => this.edit ? this.editKey(e) : this.key(e), onblur: () => setTimeout(() => { if (this.edit && !this.node.contains(document.activeElement)) this.commit(); }) });
    this.space = h("div", {});
    this.view.append(this.layer, this.chartBox, this.ed);
    this.scroll = h("div", { className: "gscroll", role: "application", ariaLabel: "Sheet" }, this.view, this.space);
    this.tabs = h("div", { className: "gtabs", role: "tablist", ariaLabel: "Sheets" });
    this.sums = h("span", { className: "gsums" });
    this.hintBox = h("div", { className: "ghint", hidden: true });
    this.body.append(h("div", { className: "gbar" }, this.nameBox, this.dropTool("Formulas", ICON.fx, "Put in a formula", () => HELP.map(([n, about, f]) => ({ d: ICON.fx, tone: "blue", label: n, about, go: () => { this.begin(`=${f}`); } })), 300), this.fx), this.hintBox, this.scroll, h("div", { className: "gfoot" }, this.tabs, this.sums));
    this.sel = { r1: 0, c1: 0, r2: 0, c2: 0 }; this.at = [0, 0]; // the selection, and the cell in it where typing goes
    this.lit = new Set();
    this.tools();
    this.hands();
    this.eye = new ResizeObserver(() => this.draw());
    this.eye.observe(this.scroll);
  }
  get s() { return this.book.sheet; }
  tools() {
    const T = (n, d, f) => this.tool(n, d, f), swatches = (list, k) => () => [h("div", { className: "swatches" }, ...list.map(([n, c]) => h("button", { type: "button", title: n, ariaLabel: n, style: `background:${c || (k === "color" ? "#000" : "#fff")}`, onmousedown: (e) => e.preventDefault(), onclick: () => { this.shut(); this.style({ [k]: c }); } })))];
    this.formName = h("span", { textContent: "As it is" });
    this.bar.append(this.group(T("Undo", ICON.undo, () => this.undo()), T("Redo", ICON.redo, () => this.redo())), this.gap(),
      this.group(this.b = T("Bold", ICON.bold, () => this.flip("b")), this.i = T("Italic", ICON.italic, () => this.flip("i")), this.u = T("Underline", ICON.under, () => this.flip("u"))),
      this.dropTool("Text colour", ICON.text, "Text colour", swatches(INKS, "color"), 220), this.dropTool("Fill colour", ICON.pen, "Fill colour", swatches(FILLS, "fill"), 220), this.gap(),
      this.group(T("Align left", ICON.left, () => this.style({ align: "left" })), T("Centre", ICON.mid, () => this.style({ align: "center" })), T("Align right", ICON.right, () => this.style({ align: "right" }))), this.gap(),
      this.drop(h("button", { type: "button", className: "drop", ariaLabel: "Number format" }, this.formName, icon("M7 10l5 5 5-5", 16)), "Show numbers as", () => FORMATS.map(([label, code, about]) => ({ d: ICON.hash, tone: "blue", label, about, on: this.look().code === code, go: () => this.style({ code }) })), 260),
      this.group(T("Fewer decimals", ICON.rowdel, () => this.decimals(-1)), T("More decimals", ICON.rowadd, () => this.decimals(1))), this.gap(),
      this.dropTool("Add up", ICON.sum, "Add up", () => [["SUM", "Sum"], ["AVERAGE", "Average"], ["COUNT", "How many numbers"], ["MAX", "Largest"], ["MIN", "Smallest"]].map(([f, label]) => ({ d: ICON.sum, tone: "green", label, about: "Of the numbers above or selected", go: () => this.total(f) })), 280),
      this.dropTool("Rows, columns and cells", ICON.table, "Rows, columns and cells", () => this.cellMenu(), 320),
      this.dropTool("Sort and filter", ICON.asc, "Sort and filter", () => [
        { d: ICON.asc, label: "Sort, smallest or A first", about: "By the column of the selected cell", go: () => this.sort(false) }, { d: ICON.desc, label: "Sort, largest or Z first", about: "By the column of the selected cell", go: () => this.sort(true) },
        { d: ICON.search, tone: "blue", label: this.s.filter ? "Take the filter off" : "Filter", about: "Show only the rows you choose", go: () => this.toggleFilter() }], 320),
      this.dropTool("Chart", ICON.chart, "Chart of the selected cells", () => [["bar", "Bars", "Compare amounts"], ["hbar", "Bars lying down", "For long names"], ["line", "Line", "How something changes"], ["pie", "Pie", "Parts of a whole"]].map(([kind, label, about]) => ({ d: ICON.chart, tone: "amber", label, about, go: () => this.addChart(kind) })), 280),
      T("Find and replace", ICON.search, () => this.find()));
    this.extra.append(this.fileMenu([
      { d: ICON.clean, tone: "blue", label: "Clean the data", about: "Spaces, double rows, numbers kept as text", go: () => this.cleanUp() }, { d: ICON.toc, tone: "amber", label: "Keep the first row in view", about: "While you scroll down. Press again to stop", go: () => { this.snap(); this.book.own(this.s); this.s.frozen = [this.s.frozen[0] ? 0 : 1, this.s.frozen[1]]; this.done(); } },
      { d: ICON.sheet, tone: "green", label: "Save a copy as CSV", about: "Only the values of this sheet", go: () => this.copy(new Blob([this.book.csv(this.s)]), this.beside("", ".csv")) }]), this.saveBtn);
  }
  cellMenu() {
    const g = this.sel, n = g.r2 - g.r1 + 1, m = g.c2 - g.c1 + 1, rows = n === 1 ? "row" : `${n} rows`, cols = m === 1 ? "column" : `${m} columns`, one = g.r1 === g.r2 && g.c1 === g.c2, merged = this.s.merges.some((x) => x.r1 === g.r1 && x.c1 === g.c1);
    return [{ d: ICON.rowadd, tone: "green", label: `Put in ${n === 1 ? "a row" : rows} above`, go: () => this.shift("row", g.r1, n) }, { d: ICON.rowadd, tone: "green", label: `Put in ${m === 1 ? "a column" : cols} on the left`, go: () => this.shift("col", g.c1, m) }, { d: ICON.rowdel, label: `Delete ${n === 1 ? "this row" : rows}`, go: () => this.shift("row", g.r1, -n) }, { d: ICON.rowdel, label: `Delete ${m === 1 ? "this column" : cols}`, go: () => this.shift("col", g.c1, -m) },
      { d: ICON.table, tone: "blue", label: "Lines around the cells", go: () => this.style({ border: true }) }, { d: ICON.clean, tone: "blue", label: "No lines", go: () => this.style({ border: false }) }, { d: ICON.just, tone: "blue", label: "Wrap long text", about: "Press again to stop", go: () => this.style({ wrap: !this.look().wrap }) }, ...(one && !merged ? [] : [{ d: ICON.mid, tone: "amber", label: merged ? "Split the cell again" : "Make one cell of them", go: () => this.merge(merged) }]), { d: ICON.clean, label: "Remove the colours and look", go: () => this.plain() }];
  }
  async load(data) {
    if (/\.csv$/i.test(this.path)) { this.isCsv = true; this.book = await new Book(this.open(await blank("xlsx"))).open(); this.s.name = this.name.replace(/\.csv$/i, "").replace(/[\\/?*[\]:']/g, " ").slice(0, 31).trim() || "Sheet1"; this.book.fromCsv(this.s, data); this.widths(); } else this.book = await new Book(this.open(data)).open();
    this.edit = null; this.lit.clear(); this.past = []; this.future = [];
    this.list.replaceChildren(); this.list.hidden = true;
    this.goSheet(this.book.active);
  }
  widths() { const s = this.s, z = this.book.size(s); for (let c = 0; c <= Math.min(z.c, 60); c++) this.fitCol(c, 300); s.dirty = false; }
  async pack(path) {
    if (/\.csv$/i.test(path)) return new Blob([this.book.csv(this.s)]);
    await this.book.write();
    return this.pack_.save();
  }
  async save(force) { if (this.edit) this.commit(); return super.save(force); }
  close() { super.close(); this.eye.disconnect(); }
  state() { return this.book.state(); }
  restore(x) { this.edit = null; this.book.restore(x); this.lit.clear(); this.done(true); }
  snap(kind) { super.snap(kind); const most = Math.max(5, Math.min(80, Math.floor(1.5e6 / (this.s.cells.size + 1)))); while (this.past.length > most) this.past.shift(); }
  /** After a change: work out again and draw. */
  done(quiet) { this.book.touched(); if (!quiet) this.mark(true); this.tabsDraw(); this.chartsNew = true; this.draw(); this.where(); }

  // ---------- places ----------
  placeOf(t) { const i = t.lastIndexOf("!"), g = parseRange(t.slice(i + 1)); if (i > 0) { const s = this.book.sheets.findIndex((x) => x.name.toLowerCase() === t.slice(0, i).replace(/^'|'$/g, "").toLowerCase()); if (s >= 0 && !this.book.sheets[s].other) this.goSheet(s); } return g || (/^[A-Za-z]{1,3}$/.test(t.trim()) ? { r1: 0, c1: colNum(t.trim()), r2: MAXR, c2: colNum(t.trim()) } : null); }
  /** The first pixel of each row and column. */
  measure() {
    const s = this.s, z = this.book.size(s), need = (n, most, min) => Math.min(most + 1, Math.max(n, min)), R = need(Math.max(z.r + 60, this.reachR || 0), MAXR, 120), C = need(Math.max(z.c + 12, this.reachC || 0), MAXC, 30);
    if (this.sized === s.rows && this.sizedC === s.cols && this.tops?.length === R + 1 && this.lefts?.length === C + 1 && this.sizedS === s) return;
    this.tops = new Float64Array(R + 1); this.lefts = new Float64Array(C + 1);
    for (let r = 0; r < R; r++) this.tops[r + 1] = this.tops[r] + this.book.rowHeight(s, r);
    for (let c = 0; c < C; c++) this.lefts[c + 1] = this.lefts[c] + this.book.colWidth(s, c);
    Object.assign(this, { sized: s.rows, sizedC: s.cols, sizedS: s });
    this.space.style.cssText = `width:${this.lefts[C] + HW}px;height:${Math.min(this.tops[R] + HH, 3e7)}px`;
  }
  find1(list, v) { let a = 0, b = list.length - 2; while (a < b) { const m = (a + b + 1) >> 1; list[m] <= v ? a = m : b = m - 1; } return a; }
  draw() { if (!this.due) this.due = requestAnimationFrame(() => { this.due = 0; if (this.book && !this.gone) this.paint(); }); }
  paint() {
    const s = this.s, W = this.scroll.clientWidth, H = this.scroll.clientHeight;
    if (!W || !H) return;
    this.measure();
    const T = this.tops, L = this.lefts, sx = this.scroll.scrollLeft, sy = this.scroll.scrollTop, R = T.length - 1, C = L.length - 1;
    if (sy + H > T[R] - 200 && R <= MAXR) { this.reachR = R + 200; this.draw(); }
    if (sx + W > L[C] - 200 && C <= MAXC) { this.reachC = C + 20; this.draw(); }
    this.view.style.width = `${W}px`; this.view.style.height = `${H}px`;
    const fr = Math.min(s.frozen[0], 50), fc = Math.min(s.frozen[1], 20), fh = T[fr], fw = L[fc];
    this.fix = { fr, fc, fh, fw, sx, sy };
    const span = (list, n, from, room) => { const a = Math.max(n, this.find1(list, from + list[n])), out = []; for (let i = a; i < list.length - 1 && list[i] - from - list[n] < room; i++) if (list[i + 1] > list[i]) out.push(i); return out; };
    const rows = span(T, fr, sy, H - HH - fh), cols = span(L, fc, sx, W - HW - fw), tr = [...Array(fr).keys()].filter((r) => T[r + 1] > T[r]), tc = [...Array(fc).keys()].filter((c) => L[c + 1] > L[c]);
    this.seen = { rows, cols };
    const g = this.sel, head = (list, pos, col, off, on) => list.map((i) => `<div class="gh${on(i) ? " on" : ""}" style="${col ? `left:${pos[i] - off}px;width:${pos[i + 1] - pos[i]}px` : `top:${pos[i] - off}px;height:${pos[i + 1] - pos[i]}px`}">${col ? colName(i) : i + 1}</div>`).join("");
    const zone = (cls, x, y, w, ht, html) => (w > 0 && ht > 0 ? `<div class="gz ${cls}" style="left:${x}px;top:${y}px;width:${w}px;height:${ht}px">${html}</div>` : "");
    const inC = (c) => c >= g.c1 && c <= g.c2, inR = (r) => r >= g.r1 && r <= g.r2;
    this.layer.innerHTML = zone("", HW + fw, HH + fh, W - HW - fw, H - HH - fh, this.cellsOf(rows, cols, sx + fw, sy + fh))
      + zone("top_", HW + fw, HH, W - HW - fw, fh, this.cellsOf(tr, cols, sx + fw, 0)) + zone("left_", HW, HH + fh, fw, H - HH - fh, this.cellsOf(rows, tc, 0, sy + fh)) + zone("top_ left_", HW, HH, fw, fh, this.cellsOf(tr, tc, 0, 0))
      + zone("heads", HW + fw, 0, W - HW - fw, HH, head(cols, L, true, sx + fw, inC)) + zone("heads", HW, 0, fw, HH, head(tc, L, true, 0, inC)) + zone("heads side", 0, HH + fh, HW, H - HH - fh, head(rows, T, false, sy + fh, inR)) + zone("heads side", 0, HH, HW, fh, head(tr, T, false, 0, inR)) + `<div class="gh gcorner"></div>`;
    this.chartBox.style.cssText = `left:${HW + fw}px;top:${HH + fh}px;width:${Math.max(0, W - HW - fw)}px;height:${Math.max(0, H - HH - fh)}px`;
    this.paintCharts(sx + fw, sy + fh);
    this.placeEditor();
  }
  cellsOf(rows, cols, ox, oy) {
    if (!rows.length || !cols.length) return "";
    const s = this.s, T = this.tops, L = this.lefts, B = this.book, out = [], covered = new Set(), r1 = rows[0], r2 = rows.at(-1), c1 = cols[0], c2 = cols.at(-1), big = [];
    for (const m of s.merges) if (m.r1 <= r2 && m.r2 >= r1 && m.c1 <= c2 && m.c2 >= c1) { big.push(m); for (let r = Math.max(m.r1, r1); r <= Math.min(m.r2, r2); r++) for (let c = Math.max(m.c1, c1); c <= Math.min(m.c2, c2); c++) covered.add(key(r, c)); }
    const cell = (r, c, w, ht) => {
      const x = s.cells.get(key(r, c)), look = x?.s ? B.look(x.s) : null, v = x ? B.value(s, r, c) : null, rule = s.rules.length ? B.ruled(s, r, c, v) : "";
      let t = "", css = "", cls = "gc", link = s.links.get(cellName(r, c));
      if (v !== null && v !== "") {
        const f = B.show(s, r, c), side = look?.align || (typeof v === "number" ? "right" : typeof v === "string" ? "" : "center"), px = (look?.size || 11) * 0.66 * (look?.b ? 1.07 : 1);
        t = f.text;
        if (typeof v === "number" && t.length * px > w - 4) { if ((look?.code || "General") === "General") { const n = Math.max(1, Math.floor((w - 6) / px)); let k = t; for (let p = n; p > 0; p--) { k = String(+v.toPrecision(p)); if (k.length <= n) break; } t = k.length <= n ? k : "#".repeat(n); } else t = "#".repeat(Math.max(1, Math.floor((w - 4) / px))); }
        else if (typeof v === "string" && !look?.wrap && t.length * px > w - 6) { // long text runs on over empty cells
          if (!side || side === "left") for (let c0 = c + 1, end = Math.min(c + 12, L.length - 1); c0 < end && t.length * px > w - 6 && !filled(s.cells.get(key(r, c0))) && !covered.has(key(r, c0)); c0++) { w += L[c0 + 1] - L[c0]; cls = "gc over"; }
        }
        if (side) css += `justify-content:${{ right: "flex-end", center: "center", left: "flex-start", justify: "flex-start" }[side]};text-align:${side};`;
        if (f.color) css += `color:${f.color};`;
        if (v instanceof Err) cls += " err";
        if (link) cls += " glink";
      }
      if (this.lit.has(`${s.id}!${key(r, c)}`)) cls += " new";
      const arrow = s.filter?.at && r === s.filter.at.r1 && c >= s.filter.at.c1 && c <= s.filter.at.c2 ? `<button class="gfil${s.filter.picks.has(c - s.filter.at.c1) ? " on" : ""}" data-fil="${c}" tabindex="-1" aria-label="Filter ${escape(t)}"></button>` : "";
      return `<div class="${cls}" data-c="${cellName(r, c)}" style="left:${L[c] - ox}px;top:${T[r] - oy}px;width:${w}px;height:${ht}px;${look?.css || ""}${css}${rule}">${t === "" ? "" : `<span>${escape(t)}</span>`}${arrow}</div>`;
    };
    if (s.grid) { for (const r of rows) out.push(`<i class="gl" style="top:${T[r + 1] - oy - 1}px;left:0;right:0;height:1px"></i>`); for (const c of cols) out.push(`<i class="gl" style="left:${L[c + 1] - ox - 1}px;top:0;bottom:0;width:1px"></i>`); }
    const first = Math.max(0, c1 - 8); // a long text that starts further to the left
    for (const r of rows) { for (let c = first; c < c1; c++) if (filled(s.cells.get(key(r, c))) && typeof s.cells.get(key(r, c)).v === "string" && !covered.has(key(r, c))) out.push(cell(r, c, L[c + 1] - L[c], T[r + 1] - T[r])); for (const c of cols) { const k = key(r, c); if (!covered.has(k) && (s.cells.has(k) || s.rules.length || s.filter?.at && r === s.filter.at.r1 || this.lit.has(`${s.id}!${k}`))) out.push(cell(r, c, L[c + 1] - L[c], T[r + 1] - T[r])); } }
    for (const m of big) out.push(cell(m.r1, m.c1, (L[m.c2 + 1] ?? L.at(-1)) - L[m.c1], (T[m.r2 + 1] ?? T.at(-1)) - T[m.r1]).replace('class="gc', 'class="gc big'));
    const box = (a, cls, more = "") => { const x1 = L[Math.min(a.c1, L.length - 1)], x2 = L[Math.min(a.c2 + 1, L.length - 1)], y1 = T[Math.min(a.r1, T.length - 1)], y2 = T[Math.min(a.r2 + 1, T.length - 1)]; return `<div class="${cls}" style="left:${x1 - ox}px;top:${y1 - oy}px;width:${x2 - x1 - 1}px;height:${y2 - y1 - 1}px">${more}</div>`; };
    const g = this.sel, m = this.merged(...this.at);
    out.push(box(g, "gsel", this.edit ? "" : `<b class="gdot" data-dot="1"></b>`));
    if (g.r1 !== g.r2 || g.c1 !== g.c2) out.push(box(m || { r1: this.at[0], c1: this.at[1], r2: this.at[0], c2: this.at[1] }, "gact"));
    if (!this.edit && s.choices.length && this.book.choicesAt(s, ...this.at)) { const [r, c] = this.at, x = (m ? L[m.c2 + 1] : L[c + 1]) ?? L.at(-1), y = T[r + 1] ?? T.at(-1); out.push(`<button class="gfil gpickone" data-choose="1" tabindex="-1" aria-label="Choose from the list" style="left:${x - ox - 21}px;top:${y - oy - 19}px"></button>`); }
    if (this.pull) out.push(box(this.pull, "gpull"));
    if (this.clip && this.clip.s === s && this.clip.live) out.push(box(this.clip.g, "gpull"));
    return out.join("");
  }
  merged(r, c) { return this.s.merges.find((m) => inside(m, r, c)); }
  xy(r, c) { const { fr, fc, sx, sy } = this.fix || { fr: 0, fc: 0, sx: 0, sy: 0 }; return [HW + this.lefts[Math.min(c, this.lefts.length - 1)] - (c < fc ? 0 : sx), HH + this.tops[Math.min(r, this.tops.length - 1)] - (r < fr ? 0 : sy)]; }
  placeEditor() {
    const [r, c] = this.edit ? [this.edit.r, this.edit.c] : this.at, m = this.merged(r, c) || { r1: r, c1: c, r2: r, c2: c }, [x, y] = this.xy(m.r1, m.c1), w = (this.lefts[m.c2 + 1] ?? 0) - this.lefts[m.c1], ht = (this.tops[m.r2 + 1] ?? 0) - this.tops[m.r1], look = this.look(r, c);
    const on = this.edit && this.edit.sheet === this.s, wide = on ? Math.max(w, Math.min(this.scroll.clientWidth - Math.max(x, HW) - 8, 14 + 8.2 * Math.max(...this.edit.text.split("\n").map((l) => l.length)))) : w, lines = on ? this.edit.text.split("\n").length : 1;
    this.ed.className = `gedit${on ? "" : " idle"}`;
    this.ed.style.cssText = `left:${Math.max(0, Math.min(x, this.scroll.clientWidth - 60))}px;top:${Math.max(0, Math.min(y, this.scroll.clientHeight - 24))}px;width:${Math.max(30, wide)}px;height:${Math.max(ht, lines * 19 + 4)}px;${on ? (look.b ? "font-weight:700;" : "") : ""}`;
  }
  hit(e) {
    const b = this.view.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, { fw, fh, sx, sy } = this.fix, L = this.lefts, T = this.tops;
    const px = x - HW < fw ? x - HW : x - HW + sx, py = y - HH < fh ? y - HH : y - HH + sy, c = this.find1(L, Math.max(0, px)), r = this.find1(T, Math.max(0, py)), o = { r, c, x, y };
    if (y < HH && x < HW) o.part = "all";
    else if (y < HH) { o.part = "col"; if (L[c + 1] - px < 5) o.size = c; else if (px - L[c] < 5 && c > 0) o.size = c - 1; } else if (x < HW) { o.part = "row"; if (T[r + 1] - py < 4) o.size = r; else if (py - T[r] < 4 && r > 0) o.size = r - 1; } else o.part = "cell";
    return o;
  }

  // ---------- the mouse ----------
  hands() {
    this.scroll.addEventListener("scroll", () => this.draw(), { passive: true });
    this.scroll.addEventListener("pointermove", (e) => { if (!this.book || !this.fix || e.buttons) return; const p = this.hit(e); this.view.style.cursor = e.target.dataset?.dot ? "crosshair" : p.size !== undefined ? (p.part === "col" ? "col-resize" : "row-resize") : e.target.closest?.(".gchart") ? "move" : e.target.closest?.(".glink") && e.ctrlKey ? "pointer" : "cell"; });
    this.scroll.addEventListener("pointerdown", (e) => {
      if (!this.fix || e.target === this.ed && this.edit || e.target === this.scroll || e.target === this.space) return;
      const chart = e.target.closest(".gchart");
      if (chart) return this.dragChart(e, chart);
      if (e.target.dataset.fil || e.target.dataset.choose) { e.preventDefault(); return; }
      if (e.button === 2) { const p = this.hit(e); if (p.part === "col" && !(p.c >= this.sel.c1 && p.c <= this.sel.c2)) this.pick({ r1: 0, c1: p.c, r2: MAXR, c2: p.c }); else if (p.part === "row" && !(p.r >= this.sel.r1 && p.r <= this.sel.r2)) this.pick({ r1: p.r, c1: 0, r2: p.r, c2: MAXC }); else if (p.part === "cell" && !inside(this.sel, p.r, p.c)) this.pick({ r1: p.r, c1: p.c, r2: p.r, c2: p.c }); return; }
      if (e.button) return;
      e.preventDefault();
      const p = this.hit(e);
      if (p.size !== undefined) return this.dragSize(e, p);
      if (this.edit && this.wantsRef()) return this.pointRef(e, p);
      if (this.edit && !this.commit()) return;
      this.ed.focus({ preventScroll: true });
      if (e.target.dataset.dot) return this.dragFill(e);
      if (p.part === "cell" && e.ctrlKey && e.target.closest(".glink")) { const u = this.s.links.get(e.target.closest(".gc").dataset.c); if (/^https?:/i.test(u)) return this.app.page(u); }
      const whole = { all: { r1: 0, c1: 0, r2: MAXR, c2: MAXC }, col: { r1: 0, c1: p.c, r2: MAXR, c2: p.c }, row: { r1: p.r, c1: 0, r2: p.r, c2: MAXC } }[p.part];
      const from = e.shiftKey ? this.at : [p.r, p.c], to = (q) => (p.part === "cell" ? { r1: from[0], c1: from[1], r2: q.r, c2: q.c } : p.part === "col" ? { r1: 0, c1: from[1], r2: MAXR, c2: q.c } : p.part === "row" ? { r1: from[0], c1: 0, r2: q.r, c2: MAXC } : whole);
      this.pick(to(p), from);
      this.drag(e, (q) => this.pick(to(q), from, true));
    });
    this.scroll.addEventListener("click", (e) => { if (e.target.dataset.fil) this.filterMenu(e.target, +e.target.dataset.fil); else if (e.target.dataset.choose) this.choose(); });
    this.scroll.addEventListener("dblclick", (e) => { if (e.target.closest(".gchart") || e.target === this.ed && this.edit || e.target.dataset.fil || e.target.dataset.choose) return; const p = this.hit(e); if (p.size !== undefined && p.part === "col") { this.snap(); for (let c = p.c >= this.sel.c1 && p.c <= this.sel.c2 && this.sel.r2 === MAXR ? this.sel.c1 : p.size, end = p.c >= this.sel.c1 && p.c <= this.sel.c2 && this.sel.r2 === MAXR ? this.sel.c2 : p.size; c <= Math.min(end, 200); c++) this.fitCol(c); this.done(); } else if (p.part === "cell") this.begin(null); });
    this.scroll.addEventListener("contextmenu", (e) => { e.preventDefault(); if (e.target.closest(".gchart")) return; const b = h("button", { type: "button", style: "position:absolute;width:0;height:0;padding:0;border:0;opacity:0" }), a = this.node.getBoundingClientRect(); b.style.left = `${e.clientX - a.left}px`; b.style.top = `${e.clientY - a.top}px`; this.node.append(b); this.drop(b, "", () => this.cellMenu(), 300); b.click(); setTimeout(() => b.remove()); });
    for (const type of ["copy", "cut", "paste"]) this.ed.addEventListener(type, (e) => { if (this.edit) return; e.preventDefault(); type === "paste" ? this.paste(e.clipboardData) : this.take(e.clipboardData, type === "cut"); });
  }
  drag(e, move, end) {
    let last = e, timer = setInterval(() => { const b = this.scroll.getBoundingClientRect(), dx = last.clientX > b.right - 16 ? 24 : last.clientX < b.left + HW && this.scroll.scrollLeft ? -24 : 0, dy = last.clientY > b.bottom - 16 ? 24 : last.clientY < b.top + HH && this.scroll.scrollTop ? -24 : 0; if (dx || dy) { this.scroll.scrollBy(dx, dy); move(this.hit(last), last); } }, 50);
    const go = (m) => { last = m; move(this.hit(m), m); }, up = (m) => { clearInterval(timer); removeEventListener("pointermove", go); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); end?.(m); };
    addEventListener("pointermove", go); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  }
  dragSize(e, p) {
    const col = p.part === "col", i = p.size, from = col ? e.clientX : e.clientY, was = col ? this.book.colWidth(this.s, i) : this.book.rowHeight(this.s, i), g = this.sel, many = col ? g.r1 === 0 && g.r2 === MAXR && i >= g.c1 && i <= g.c2 : g.c1 === 0 && g.c2 === MAXC && i >= g.r1 && i <= g.r2;
    this.snap();
    const set = (px) => { if (col) this.book.setWidth(this.s, many ? g.c1 : i, many ? g.c2 : i, px); else for (let r = many ? g.r1 : i; r <= (many ? Math.min(g.r2, g.r1 + 5000) : i); r++) this.book.setRow(this.s, r, { ht: String(px * 0.75), customHeight: "1", hidden: null }); this.sized = null; this.draw(); };
    this.drag(e, (_, m) => set(Math.max(col ? 12 : 8, was + (col ? m.clientX : m.clientY) - from)), () => { this.chartsNew = true; this.draw(); });
  }
  dragFill(e) {
    const g = this.sel;
    this.drag(e, (q) => { const down = q.r > g.r2 ? q.r - g.r2 : q.r < g.r1 ? q.r - g.r1 : 0, side = q.c > g.c2 ? q.c - g.c2 : q.c < g.c1 ? q.c - g.c1 : 0; this.pull = Math.abs(down) >= Math.abs(side) ? (down ? { ...g, r1: down < 0 ? q.r : g.r1, r2: down > 0 ? q.r : g.r2 } : null) : { ...g, c1: side < 0 ? q.c : g.c1, c2: side > 0 ? q.c : g.c2 }; this.draw(); }, () => { const to = this.pull; this.pull = null; if (to) { this.snap(); this.fill(g, to); this.pick(to, this.at); this.done(); } else this.draw(); });
  }
  dragChart(e, node) {
    const i = +node.dataset.i, d = this.s.charts[i];
    if (e.target.closest("button")) return;
    e.preventDefault();
    this.onChart = i; this.draw(); this.ed.focus({ preventScroll: true });
    const size = !!e.target.closest(".gsize"), x = e.clientX, y = e.clientY, b = this.chartBounds(d);
    let was = false;
    this.drag(e, (_, m) => {
      if (!was && Math.abs(m.clientX - x) + Math.abs(m.clientY - y) < 4) return;
      if (!was) { this.snap(); this.book.own(this.s); this.s.charts = [...this.s.charts]; was = true; }
      const nb = size ? { ...b, w: Math.max(160, b.w + m.clientX - x), h: Math.max(110, b.h + m.clientY - y) } : { ...b, x: Math.max(0, b.x + m.clientX - x), y: Math.max(0, b.y + m.clientY - y) };
      this.s.charts[i] = this.putChart(d, nb);
      if (size) this.chartsNew = true;
      this.draw();
    });
  }

  // ---------- selecting ----------
  /** Select cells. `at` is the cell where typing goes. */
  pick(g, at = [g.r1, g.c1], quiet) {
    let x = clean(g);
    for (let more = x.r2 < MAXR && x.c2 < MAXC; more;) { more = false; for (const m of this.s.merges) if (m.r1 <= x.r2 && m.r2 >= x.r1 && m.c1 <= x.c2 && m.c2 >= x.c1 && (m.r1 < x.r1 || m.r2 > x.r2 || m.c1 < x.c1 || m.c2 > x.c2)) { x = { r1: Math.min(x.r1, m.r1), r2: Math.max(x.r2, m.r2), c1: Math.min(x.c1, m.c1), c2: Math.max(x.c2, m.c2) }; more = true; } }
    this.sel = x; this.at = [Math.max(x.r1, Math.min(x.r2, at[0])), Math.max(x.c1, Math.min(x.c2, at[1]))];
    this.onChart = null;
    this.draw(); this.where(quiet);
  }
  select(g, at) { this.pick(g, at); this.follow(at || [g.r1, g.c1]); }
  follow([r, c]) {
    if (r >= (this.tops?.length || 0) - 2) this.reachR = Math.min(MAXR + 1, r + 100);
    if (c >= (this.lefts?.length || 0) - 2) this.reachC = Math.min(MAXC + 1, c + 20);
    this.sized = null; this.measure();
    const { fr, fc } = { fr: this.s.frozen[0], fc: this.s.frozen[1] }, fh = this.tops[fr], fw = this.lefts[fc], W = this.scroll.clientWidth - HW - fw, H = this.scroll.clientHeight - HH - fh, y = this.tops[r] - fh, x = this.lefts[c] - fw, S = this.scroll;
    if (r >= fr) { if (y < S.scrollTop) S.scrollTop = y; else if (this.tops[r + 1] - fh > S.scrollTop + H) S.scrollTop = this.tops[r + 1] - fh - H + 2; }
    if (c >= fc) { if (x < S.scrollLeft) S.scrollLeft = x; else if (this.lefts[c + 1] - fw > S.scrollLeft + W) S.scrollLeft = Math.min(x, this.lefts[c + 1] - fw - W + 2); }
  }
  look(r = this.at[0], c = this.at[1]) { return this.book.look(this.s.cells.get(key(r, c))?.s || 0); }
  /** The selected cells that can hold something: whole rows and columns end where the sheet ends. */
  used(g = this.sel) { const z = this.book.size(this.s); return { r1: g.r1, c1: g.c1, r2: g.r2 === MAXR ? Math.max(g.r1, z.r) : g.r2, c2: g.c2 === MAXC ? Math.max(g.c1, z.c) : g.c2 }; }
  where(quiet) {
    const [r, c] = this.at, l = this.look(), g = this.sel, raw = this.book.raw(this.s, r, c);
    this.nameBox.value = g.r1 === g.r2 && g.c1 === g.c2 || this.merged(r, c) ? cellName(r, c) : g.r2 === MAXR && g.c2 !== MAXC ? `${colName(g.c1)}:${colName(g.c2)}` : g.c2 === MAXC && g.r2 !== MAXR ? `${g.r1 + 1}:${g.r2 + 1}` : rangeName(g);
    if (!this.edit) this.fx.value = raw;
    for (const [b, k] of [[this.b, "b"], [this.i, "i"], [this.u, "u"]]) b.classList.toggle("on", !!l[k]);
    this.formName.textContent = FORMATS.find((f) => f[1] === l.code)?.[0] || (isDate(l.code) ? "Date" : /%/.test(l.code) ? "Percent" : /৳/.test(l.code) ? "Taka" : "Number");
    const shown = this.book.show(this.s, r, c).text;
    this.ed.ariaLabel = `${cellName(r, c)}${shown ? `, ${shown}` : ", empty"}`;
    clearTimeout(this.adding);
    this.adding = setTimeout(() => { if (!this.gone) this.addUp(); }, quiet ? 80 : 0);
  }
  addUp() {
    const g = this.used(), s = this.s, l = [];
    let n = 0;
    if (this.book.calc.isUnknown(s, ...this.at)) { this.sums.textContent = "Shown as Excel last saved it"; this.sums.title = "This formula is not known here. It is kept, and Excel works it out."; return; }
    this.sums.title = "";
    if (g.r1 !== g.r2 || g.c1 !== g.c2) { const each = (r, c) => { const v = this.book.value(s, r, c); if (v !== null && v !== "") n++; if (typeof v === "number") l.push(v); }; if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > s.cells.size * 2) { for (const k of s.cells.keys()) { const r = Math.floor(k / 16384), c = k % 16384; if (inside(g, r, c)) each(r, c); } } else for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) each(r, c); }
    const sum = l.reduce((a, b) => a + b, 0), say = (x) => { const t = Math.abs(x) < 1e11 ? (+x.toPrecision(12)).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : general(x); return t; };
    this.sums.textContent = l.length > 1 ? `Sum ${say(sum)}   Average ${say(sum / l.length)}   Count ${n}` : n > 1 ? `Count ${n}` : "";
  }

  // ---------- typing ----------
  begin(text, bar) {
    const [r, c] = this.at, at = this.merged(r, c);
    this.edit = { r: at?.r1 ?? r, c: at?.c1 ?? c, sheet: this.s, text: text ?? this.book.raw(this.s, r, c), quick: text !== null && !bar };
    this.ed.value = this.fx.value = this.edit.text;
    this.ed.className = "gedit";
    if (!bar) { this.ed.focus({ preventScroll: true }); this.ed.setSelectionRange(this.edit.text.length, this.edit.text.length); }
    this.follow([r, c]); this.draw(); this.hint();
  }
  typedIn() {
    if (!this.edit) { const t = this.ed.value; if (!t) return; const [r, c] = this.at, at = this.merged(r, c); this.edit = { r: at?.r1 ?? r, c: at?.c1 ?? c, sheet: this.s, text: t, quick: true }; this.ed.className = "gedit"; this.follow([r, c]); }
    this.edit.text = this.fx.value = this.ed.value;
    this.edit.point = null;
    this.draw(); this.hint();
  }
  /** While a formula is typed: the functions that start like this. */
  hint() {
    const t = this.edit?.text || "", box = document.activeElement === this.fx ? this.fx : this.ed, m = t[0] === "=" && /(?:^=|[-+*/^&=<>(,;: ])([A-Za-z]{2,})$/.exec(t.slice(0, box.selectionStart)), hits = m ? HELP.filter(([n]) => n.startsWith(m[1].toUpperCase())) : [], open = t[0] === "=" && !hits.length && HELP.find(([n]) => new RegExp(`(^=|[^A-Z.])${n}\\([^()]*$`, "i").test(t.slice(0, box.selectionStart)));
    this.hintBox.hidden = !hits.length && !open;
    this.hintBox.textContent = hits.length ? hits.slice(0, 4).map(([n, about]) => `${n}: ${about}`).join("   ") : open ? `Example: =${open[2]}` : "";
  }
  wantsRef() { const t = this.edit?.text || ""; if (t[0] !== "=") return false; if (this.edit.point) return true; const box = document.activeElement === this.fx ? this.fx : this.ed; return /[-+*/^&=<>(,;: ]$/.test(t.slice(0, box.selectionStart)); }
  /** Pressing a cell while a formula is typed puts its name in the formula. */
  pointRef(e, p) {
    const box = document.activeElement === this.fx ? this.fx : this.ed, o = this.edit.point || { at: box.selectionStart, len: 0 }, own = this.edit.sheet === this.s ? "" : `${sheetName(this.s.name)}!`, name = (q) => own + (p.part === "col" ? `${colName(Math.min(p.c, q.c))}:${colName(Math.max(p.c, q.c))}` : p.part === "row" ? `${Math.min(p.r, q.r) + 1}:${Math.max(p.r, q.r) + 1}` : rangeName(clean({ r1: p.r, c1: p.c, r2: q.r, c2: q.c })));
    if (p.part === "all") return;
    const put = (q) => { const t = name(q), x = this.edit.text; this.edit.text = x.slice(0, o.at) + t + x.slice(o.at + o.len); o.len = t.length; this.edit.point = o; this.ed.value = this.fx.value = this.edit.text; box.setSelectionRange(o.at + o.len, o.at + o.len); this.pull = clean({ r1: p.r, c1: p.c, r2: q.r, c2: q.c }); this.draw(); };
    put(p);
    this.drag(e, put, () => { box.focus({ preventScroll: true }); });
  }
  editKey(e) {
    if (!this.edit || e.isComposing) return;
    const go = { Enter: [e.shiftKey ? -1 : 1, 0], Tab: [0, e.shiftKey ? -1 : 1], ...(this.edit.quick && !(this.edit.text[0] === "=") ? { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } : {}) }[e.key];
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.stop(); this.ed.focus({ preventScroll: true }); return; }
    if (e.key === "Enter" && e.altKey && e.target === this.ed) { e.preventDefault(); this.ed.setRangeText("\n", this.ed.selectionStart, this.ed.selectionEnd, "end"); return this.typedIn(); }
    if (!go) return;
    e.preventDefault();
    if (this.commit()) { this.move(...go); this.ed.focus({ preventScroll: true }); }
  }
  stop() { const s = this.edit?.sheet; this.edit = null; this.pull = null; this.ed.value = ""; this.hintBox.hidden = true; if (s && s !== this.s) this.goSheet(this.book.sheets.indexOf(s), true); this.draw(); this.where(); }
  /** Put what was typed in the cell. Gives false when it can't be read. */
  commit() {
    const { r, c, sheet, text } = this.edit;
    if (text === this.book.raw(sheet, r, c)) { this.stop(); return true; }
    let x;
    if (text.length > 32767) { this.say("This text is too long for one cell."); return false; }
    x = this.book.typed(sheet, r, c, text);
    if (x?.f !== undefined && !readable(x.f)) { this.say("This formula is not complete, or has a sign in it that does not fit. Press Escape to leave the cell as it was."); return false; }
    this.stop();
    this.snap();
    this.book.put(this.s, r, c, x);
    this.done();
    return true;
  }
  move(dr, dc, extend, jump) {
    const g = this.sel, s = this.s, one = this.merged(...this.at);
    const step = (r, c) => { for (let n = 0; n < 5000; n++) { r += dr; c += dc; if (r < 0 || c < 0 || r > MAXR || c > MAXC) return [r - dr, c - dc]; if ((!dr || this.book.rowHeight(s, r) > 0) && (!dc || this.book.colWidth(s, c) > 0)) return [r, c]; } return [r, c]; };
    const far = (r, c) => { const full = (a, b) => filled(s.cells.get(key(a, b))), z = this.book.size(s); let [a, b] = step(r, c); if (full(r, c) && full(a, b)) { while (true) { const [p, q] = step(a, b); if (p === a && q === b || !full(p, q)) return [a, b]; [a, b] = [p, q]; } } while (!full(a, b)) { const [p, q] = step(a, b); if (p === a && q === b) return [a, b]; if (p > z.r + 1 || q > z.c + 1) return dr ? [z.r, c] : [r, z.c]; [a, b] = [p, q]; } return [a, b]; };
    if (extend) { const e = this.end && inside(g, ...this.end) ? this.end : [this.at[0] === g.r1 ? g.r2 : g.r1, this.at[1] === g.c1 ? g.c2 : g.c1], [r, c] = jump ? far(...e) : step(...e); this.pick({ r1: this.at[0], c1: this.at[1], r2: r, c2: c }, this.at); this.end = [r, c]; this.follow([r, c]); return; }
    let [r, c] = this.at;
    if (one) { if (dr > 0) r = one.r2; if (dc > 0) c = one.c2; }
    [r, c] = jump ? far(r, c) : step(r, c);
    this.end = null;
    this.select({ r1: r, c1: c, r2: r, c2: c });
  }
  /** Enter and Tab stay in a selection of many cells. */
  next(dr, dc) {
    const g = this.used(), one = g.r1 === g.r2 && g.c1 === g.c2 || this.merged(...this.at) && rangeName(this.merged(...this.at)) === rangeName(g);
    if (one) return this.move(dr, dc);
    const w = g.c2 - g.c1 + 1, ht = g.r2 - g.r1 + 1, n = w * ht, [r, c] = this.at;
    let i = dr ? (c - g.c1) * ht + r - g.r1 : (r - g.r1) * w + c - g.c1;
    i = (i + (dr || dc) + n) % n;
    this.at = dr ? [g.r1 + i % ht, g.c1 + Math.floor(i / ht)] : [g.r1 + Math.floor(i / w), g.c1 + i % w];
    this.follow(this.at); this.draw(); this.where();
  }
  key(e) {
    if (e.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key, no = () => { e.preventDefault(); e.stopPropagation(); }, arrow = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
    if (e.altKey && k === "ArrowDown" && this.book.choicesAt(this.s, ...this.at)) { no(); return this.choose(); }
    if (arrow) { no(); return this.move(...arrow, e.shiftKey, ctrl); }
    if (k === "Enter") { no(); return this.next(e.shiftKey ? -1 : 1, 0); }
    if (k === "Tab") { no(); return this.next(0, e.shiftKey ? -1 : 1); }
    if (k === "F2") { no(); return this.begin(null); }
    if (k === "Escape") { if (this.clip?.live) { no(); this.clip.live = false; this.draw(); } return; }
    if (k === "Delete" || k === "Backspace") { no(); if (this.onChart !== null && this.onChart !== undefined) return this.dropChart(this.onChart); return this.erase(); }
    if (k === "Home") { no(); return this.select({ r1: ctrl ? 0 : this.at[0], c1: 0, r2: ctrl ? 0 : this.at[0], c2: 0 }); }
    if (k === "End" && ctrl) { no(); const z = this.book.size(this.s); return this.select({ r1: z.r, c1: z.c, r2: z.r, c2: z.c }); }
    if (k === "PageDown" || k === "PageUp") { no(); const n = Math.max(1, this.seen.rows.length - 2), r = Math.max(0, Math.min(MAXR, this.at[0] + (k === "PageDown" ? n : -n))); this.scroll.scrollBy(0, (k === "PageDown" ? 1 : -1) * n * this.s.rowH); return this.select({ r1: r, c1: this.at[1], r2: r, c2: this.at[1] }); }
    if (!ctrl) return;
    const act = { b: () => this.flip("b"), i: () => this.flip("i"), u: () => this.flip("u"), a: () => { const z = this.region(); rangeName(z) === rangeName(this.sel) || !filled(this.s.cells.get(key(...this.at))) ? this.pick({ r1: 0, c1: 0, r2: MAXR, c2: MAXC }, this.at) : this.pick(z, this.at); }, d: () => { const g = this.used(); if (g.r2 > g.r1) { this.snap(); this.fill({ ...g, r2: g.r1 }, g, true); this.done(); } }, r: () => { const g = this.used(); if (g.c2 > g.c1) { this.snap(); this.fill({ ...g, c2: g.c1 }, g, true); this.done(); } }, ";": () => { this.snap(); this.book.put(this.s, ...this.at, this.book.typed(this.s, ...this.at, new Date().toLocaleDateString("en-GB"))); this.done(); } }[k.toLowerCase()];
    if (act) { no(); act(); }
  }
  erase() { const g = this.used(); this.snap(); for (const [k, x] of [...this.s.cells]) { const r = Math.floor(k / 16384), c = k % 16384; if (inside(g, r, c)) this.book.put(this.s, r, c, x.s ? { v: null, s: x.s } : null); } this.done(); }

  // ---------- copying ----------
  take(data, cut) {
    const g = this.used(), rows = [];
    if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > 2e6) return this.say("This is too much to copy at once.");
    for (let r = g.r1; r <= g.r2; r++) if (this.book.rowHeight(this.s, r) > 0) { const row = []; for (let c = g.c1; c <= g.c2; c++) row.push(this.book.show(this.s, r, c).text); rows.push(row); }
    const text = rows.map((r) => r.map((t) => (/["\t\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)).join("\t")).join("\n");
    data.setData("text/plain", text);
    data.setData("text/html", `<table>${rows.map((r) => `<tr>${r.map((t) => `<td>${escape(t)}</td>`).join("")}</tr>`).join("")}</table>`);
    this.clip = { text, g, s: this.s, cells: this.s.cells, cut, live: true, gaps: rows.length !== g.r2 - g.r1 + 1 };
    this.s.held = true; // keep the copied cells as they are now
    this.draw();
  }
  paste(data) {
    const text = data.getData("text/plain").replace(/\r\n/g, "\n"), own = this.clip && !this.clip.gaps && this.clip.text === text ? this.clip : null, g = this.used(), s = this.s, B = this.book;
    if (!own && !text) return this.say("There is nothing here that fits in a cell.");
    const rows = own ? null : rowsOf(text), hh = own ? own.g.r2 - own.g.r1 + 1 : rows.length, ww = own ? own.g.c2 - own.g.c1 + 1 : Math.max(...rows.map((r) => r.length));
    if (!hh || !ww) return;
    const timesR = own?.cut ? 1 : Math.max(1, Math.floor((g.r2 - g.r1 + 1) / hh)), timesC = own?.cut ? 1 : Math.max(1, Math.floor((g.c2 - g.c1 + 1) / ww)), to = { r1: g.r1, c1: g.c1, r2: g.r1 + hh * timesR - 1, c2: g.c1 + ww * timesC - 1 };
    if (to.r2 > MAXR || to.c2 > MAXC) return this.say("There is not enough room here.");
    this.snap();
    if (own?.cut) { // the cells move, and what points at them goes along
      const a = own.g, dr = g.r1 - a.r1, dc = g.c1 - a.c1, was = own.s;
      if (B.sheets.includes(was)) {
        B.own(was);
        const list = [];
        for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) { list.push([r, c, was.cells.get(key(r, c))]); B.put(was, r, c, null); }
        for (const [r, c, x] of list) B.put(s, r + dr, c + dc, x || null);
        B.everyFormula((f, t) => mapRefs(f, (q) => { const name = (q.sheet ?? t.name).toLowerCase(), b = q.b || q.a; if (name !== was.name.toLowerCase() || !q.a.col || !q.a.row || !inside(a, q.a.r, q.a.c) || !inside(a, b.r, b.c)) return q; q.a.r += dr; q.a.c += dc; if (q.b) { q.b.r += dr; q.b.c += dc; } if (was !== s) q.sheet = s.name; return q; }));
      }
      this.clip = null;
    } else for (let i = 0; i < timesR; i++) for (let j = 0; j < timesC; j++) for (let r = 0; r < hh; r++) for (let c = 0; c < ww; c++) {
      const R = g.r1 + i * hh + r, C = g.c1 + j * ww + c;
      if (own) { const x = own.cells.get(key(own.g.r1 + r, own.g.c1 + c)); B.put(s, R, C, x ? { ...x, arr: undefined, ...(x.f !== undefined ? { f: moved(x.f, R - own.g.r1 - r, C - own.g.c1 - c) } : {}) } : null); } else { const t = rows[r][c] ?? ""; B.put(s, R, C, B.typed(s, R, C, t[0] === "=" && !readable(t.slice(1)) ? `'${t}` : t)); }
    }
    this.pick(to); this.done();
  }
  /** Go on from the cells `g` into the cells of `to`: formulas move along, rows of numbers and dates go on counting. */
  fill(g, to, same) {
    const s = this.s, B = this.book, down = to.r1 < g.r1 || to.r2 > g.r2, src = clean(g), lines = down ? src.c2 - src.c1 + 1 : src.r2 - src.r1 + 1, n = down ? src.r2 - src.r1 + 1 : src.c2 - src.c1 + 1;
    for (let l = 0; l < lines; l++) {
      const cell = (i) => (down ? [src.r1 + i, src.c1 + l] : [src.r1 + l, src.c1 + i]), list = Array.from({ length: n }, (_, i) => s.cells.get(key(...cell(i)))), nums = list.every((x) => x && x.f === undefined && typeof x.v === "number") ? list.map((x) => x.v) : null, d = nums && n > 1 ? (nums[n - 1] - nums[0]) / (n - 1) : null, even = d !== null && nums.every((v, i) => Math.abs(v - nums[0] - d * i) < 1e-9 * Math.max(1, Math.abs(v))), date = n === 1 && nums && isDate(B.look(list[0].s || 0).code), tail = n === 1 && typeof list[0]?.v === "string" && list[0].f === undefined && /^(.*?)(\d+)$/.exec(list[0].v);
      const a = (down ? to.r1 - src.r1 : to.c1 - src.c1), b = (down ? to.r2 - src.r1 : to.c2 - src.c1);
      for (let i = a; i <= b; i++) {
        if (i >= 0 && i < n) continue;
        const k = ((i % n) + n) % n, x = list[k], [r, c] = cell(i), [r0, c0] = cell(k);
        let y = null;
        if (x) { y = { ...x, arr: undefined }; if (x.f !== undefined) y.f = moved(x.f, r - r0, c - c0); else if (!same && even) y.v = +(nums[0] + d * i).toPrecision(14); else if (!same && date) y.v = x.v + i; else if (!same && tail && +tail[2] + i >= 0) { y.v = tail[1] + String(+tail[2] + i).padStart(tail[2].length, "0"); delete y.si; } }
        B.put(s, r, c, y);
      }
    }
  }

  // ---------- looks ----------
  style(change) {
    const g = this.sel, s = this.s, B = this.book;
    this.snap();
    const whole = g.r2 === MAXR || g.c2 === MAXC, u = this.used();
    if (g.r2 === MAXR) B.setCols(s, g.c1, Math.min(g.c2, MAXC), {}), s.cols.forEach((k) => { if (k.from >= g.c1 && k.to <= g.c2) k.o.style = String(B.styled(+k.o.style || 0, change)); });
    else if (g.c2 === MAXC) for (let r = g.r1; r <= g.r2; r++) B.setRow(s, r, { s: String(B.styled(+(s.rows.get(r)?.s || 0), change)), customFormat: "1" });
    for (let r = u.r1; r <= u.r2; r++) for (let c = u.c1; c <= u.c2; c++) { const x = s.cells.get(key(r, c)); if (!x && whole) continue; let v = x?.v ?? null; const n = B.styled(x?.s ?? B.rowStyle(s, r) ?? B.colStyle(s, c) ?? 0, change); if (change.code === "@" && typeof v === "number" && x.f === undefined) v = general(v); else if (change.code && change.code !== "@" && typeof v === "string" && x.f === undefined) { const k = isDate(change.code) ? readDate(v)?.v ?? null : readNumber(v); if (k !== null) v = k; } B.put(s, r, c, { ...(x || {}), v, s: n }); }
    this.done();
  }
  flip(k) { this.style({ [k]: !this.look()[k] }); }
  plain() { const g = this.used(); this.snap(); for (const [k, x] of [...this.s.cells]) { const r = Math.floor(k / 16384), c = k % 16384; if (inside(g, r, c) && x.s) { this.book.put(this.s, r, c, { ...x, s: undefined }); } } this.done(); }
  decimals(d) { let code = this.look().code; if (code === "General") { const t = this.book.show(this.s, ...this.at).text, n = (t.split(".")[1] || "").length; code = n ? `0.${"0".repeat(n)}` : "0"; } if (isDate(code) || code === "@") return; const next = code.split(";").map((p) => { const m = /(\.)(0+)/.exec(p); if (d > 0) return m ? p.replace(m[0], `${m[0]}0`) : p.replace(/0(?=[^0]*$)/, "0.0"); return !m ? p : m[2].length === 1 ? p.replace(m[0], "") : p.replace(m[0], m[0].slice(0, -1)); }).join(";"); this.style({ code: next }); }
  fitCol(c, most = 420) { const s = this.s; let w = 0; for (const k of s.cells.keys()) if (k % 16384 === c) { const r = Math.floor(k / 16384); if (this.merged(r, c)) continue; const l = this.look(r, c), t = this.book.show(s, r, c).text; w = Math.max(w, ...t.split("\n").map((x) => x.length * (l.size || 11) * 0.62 * (l.b ? 1.08 : 1))); } if (w) this.book.setWidth(s, c, c, Math.max(36, Math.min(most, Math.ceil(w) + 14))); }
  merge(split) { const g = this.used(), s = this.s; if (!split && s.merges.some((m) => m.r1 <= g.r2 && m.r2 >= g.r1 && m.c1 <= g.c2 && m.c2 >= g.c1 && !(m.r1 >= g.r1 && m.r2 <= g.r2 && m.c1 >= g.c1 && m.c2 <= g.c2))) return; this.snap(); this.book.own(s); s.merges = s.merges.filter((m) => !(m.r1 >= g.r1 && m.r2 <= g.r2 && m.c1 >= g.c1 && m.c2 <= g.c2)); if (!split) { let lost = 0; for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) if ((r !== g.r1 || c !== g.c1) && filled(s.cells.get(key(r, c)))) { lost++; const x = s.cells.get(key(r, c)); this.book.put(s, r, c, x.s ? { v: null, s: x.s } : null); } s.merges.push(g); this.done(); if (lost) this.say("Only the first cell kept its text. Press Undo to go back."); return; } this.done(); }

  // ---------- rows, sorting, filter ----------
  async shift(by, at, n) {
    try {
      this.snap();
      this.book.shift(this.s, by, at, n);
      if (n < 0) this.pick(by === "row" ? { r1: at, c1: 0, r2: at, c2: 0 } : { r1: 0, c1: at, r2: 0, c2: at });
      this.done();
    } catch (e) { this.past.pop(); this.say(e.message); }
  }
  /** The block of filled cells around a cell. */
  region([r, c] = this.at) {
    const s = this.s, z = this.book.size(s), has = (r1, c1, r2, c2) => { for (let i = Math.max(0, r1); i <= Math.min(z.r, r2); i++) for (let j = Math.max(0, c1); j <= Math.min(z.c, c2); j++) if (filled(s.cells.get(key(i, j)))) return true; return false; };
    const g = { r1: r, c1: c, r2: r, c2: c };
    for (let more = true; more;) { more = false; if (g.r1 > 0 && has(g.r1 - 1, g.c1 - 1, g.r1 - 1, g.c2 + 1)) { g.r1--; more = true; } if (g.r2 < z.r && has(g.r2 + 1, g.c1 - 1, g.r2 + 1, g.c2 + 1)) { g.r2++; more = true; } if (g.c1 > 0 && has(g.r1 - 1, g.c1 - 1, g.r2 + 1, g.c1 - 1)) { g.c1--; more = true; } if (g.c2 < z.c && has(g.r1 - 1, g.c2 + 1, g.r2 + 1, g.c2 + 1)) { g.c2++; more = true; } }
    return g;
  }
  hasHead(g) { if (g.r2 <= g.r1) return false; const v = (r, c) => this.book.value(this.s, r, c); let bold = true, type = false; for (let c = g.c1; c <= g.c2; c++) { const a = v(g.r1, c); if (typeof a === "number" || a === null && c === g.c1) return false; if (!this.look(g.r1, c).b) bold = false; for (let r = g.r1 + 1; r <= Math.min(g.r2, g.r1 + 5); r++) if (typeof v(r, c) === "number") type = true; } return bold || type; }
  sort(down, area, by = this.at[1], head) {
    const s = this.s, g = area || (this.sel.r1 !== this.sel.r2 && this.sel.r2 !== MAXR ? this.used() : s.filter?.at && inside(s.filter.at, ...this.at) ? s.filter.at : this.region()), from = g.r1 + ((head ?? (this.hasHead(g) || s.filter?.at?.r1 === g.r1)) ? 1 : 0), B = this.book;
    if (from >= g.r2) return this.say("Choose a cell in the list you want to sort.");
    if (s.merges.some((m) => m.r1 <= g.r2 && m.r2 >= from && m.c1 <= g.c2 && m.c2 >= g.c1)) return this.say("Some of these cells were made into one. Split them first.");
    const type = (v) => (v === null || v === "" ? 9 : typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2), rows = [];
    for (let r = from; r <= g.r2; r++) rows.push({ r, v: B.value(s, r, by), row: Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => s.cells.get(key(r, g.c1 + i))) });
    const tongue = new Intl.Collator(["bn", "en"], { numeric: true, sensitivity: "base" });
    rows.sort((a, b) => { const x = type(a.v), y = type(b.v); if (x === 9 || y === 9) return x - y; const k = x !== y ? x - y : x === 1 ? tongue.compare(a.v, b.v) : x === 0 ? a.v - b.v : 0; return (down ? -k : k) || a.r - b.r; });
    this.snap();
    rows.forEach((o, i) => { const r = from + i; if (o.r !== r) o.row.forEach((x, j) => B.put(s, r, g.c1 + j, x?.f !== undefined ? { ...x, f: this.kept(x.f, o.r, r) } : x || null)); });
    if (s.filter) this.refilter();
    this.done();
    return true;
  }
  /** A formula in a sorted row: what points at its own row moves along, the rest stays. */
  kept(f, from, to) { return mapRefs(f, (t) => { for (const p of [t.a, t.b]) if (p && t.sheet === null && !p.ra && p.r === from) p.r = to; return t; }); }
  toggleFilter() {
    const s = this.s;
    this.snap(); this.book.own(s);
    if (s.filter) { for (let r = s.filter.at.r1 + 1; r <= s.filter.at.r2; r++) if (s.rows.get(r)?.hidden) this.book.setRow(s, r, { hidden: null }); s.filter = null; } else { const g = this.sel.r1 !== this.sel.r2 && this.sel.r2 !== MAXR ? this.used() : this.region(); if (g.r1 === g.r2) { this.past.pop(); return this.say("Choose a cell in the list you want to filter."); } s.filter = { at: g, picks: new Map() }; }
    this.sized = null; this.done();
  }
  /** The list to choose from in a cell that has one. */
  choose() {
    const s = this.s, [r, c] = this.at, list = this.book.choicesAt(s, r, c), button = this.view.querySelector("[data-choose]");
    if (!list || !button) return;
    const now = this.book.show(s, r, c).text;
    this.under(button, () => h("div", { className: "gpick", role: "listbox" }, ...list.slice(0, 500).map((t) => h("button", { type: "button", className: `mi${t === now ? " on" : ""}`, role: "option", textContent: t, onclick: () => { this.shut(); this.snap(); this.book.put(s, r, c, this.book.typed(s, r, c, t)); this.done(); this.ed.focus({ preventScroll: true }); } }))), 220);
    this.menu?.querySelector("button")?.focus();
  }
  /** Open a menu under something in the grid, which is drawn anew all the time. */
  under(target, items, wide) {
    const b = h("button", { type: "button", style: "position:absolute;width:0;height:0;padding:0;border:0;opacity:0" }), a = this.node.getBoundingClientRect(), p = target.getBoundingClientRect();
    b.style.left = `${p.left - a.left}px`; b.style.top = `${p.bottom - a.top}px`; this.node.append(b);
    this.drop(b, "", items, wide); b.click(); setTimeout(() => b.remove());
  }
  filterMenu(button, c) {
    const s = this.s, f = s.filter, k = c - f.at.c1, all = new Map(), now = f.picks.get(k)?.list;
    for (let r = f.at.r1 + 1; r <= f.at.r2; r++) { const others = [...f.picks].every(([j, p]) => j === k || !p.list.length || p.list.includes(this.book.show(s, r, f.at.c1 + j).text)); if (others) { const t = this.book.show(s, r, c).text; if (!all.has(t)) all.set(t, this.book.value(s, r, c)); } }
    const names = [...all].sort(([a, x], [b, y]) => (typeof x === "number" && typeof y === "number" ? x - y : a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "bn", { numeric: true }))).map((x) => x[0]), on = new Set(now?.length ? now : names);
    const search = h("input", { className: "in", placeholder: "Search", ariaLabel: "Search" }), list = h("div", { className: "gpick" }), fill = () => { const q = search.value.toLowerCase(), hits = names.filter((n) => n.toLowerCase().includes(q)); list.replaceChildren(...hits.slice(0, 300).map((n) => { const b = h("input", { type: "checkbox", checked: on.has(n), onchange: () => (b.checked ? on.add(n) : on.delete(n)) }); return h("label", { className: "ocheck" }, b, n || "(empty)"); }), hits.length > 300 ? h("p", { className: "mt", textContent: `and ${hits.length - 300} more. Search to find them.` }) : ""); };
    search.addEventListener("input", fill); fill();
    const tools = h("div", { className: "row2 gpickbar" }, h("button", { type: "button", className: "linky", textContent: "All", onclick: () => { names.forEach((n) => on.add(n)); fill(); } }), h("button", { type: "button", className: "linky", textContent: "None", onclick: () => { on.clear(); fill(); } }), h("span", { style: "flex:1" }), h("button", { type: "button", className: "btn", textContent: "Show these", onclick: () => { this.shut(); if (!on.size) return this.say("Choose at least one."); this.snap(); this.book.own(s); const picks = new Map(f.picks); on.size === names.length ? picks.delete(k) : picks.set(k, { list: [...on] }); s.filter = { at: f.at, picks }; this.refilter(); this.done(); } }));
    if (button.dataset.open) return;
    this.under(button, () => h("div", { className: "gfilter" }, search, list, tools), 280); search.focus();
  }
  refilter() { const s = this.s, f = s.filter; for (let r = f.at.r1 + 1; r <= f.at.r2; r++) { const ok = [...f.picks].every(([k, p]) => !p.list.length || p.list.includes(this.book.show(s, r, f.at.c1 + k).text)), hid = s.rows.get(r)?.hidden; if (ok ? hid : !hid) this.book.setRow(s, r, { hidden: ok ? null : "1" }); } this.sized = null; }
  total(f) {
    const s = this.s, g = this.used(), num = (r, c) => typeof this.book.value(s, r, c) === "number", put = (r, c, a) => this.book.put(s, r, c, { v: null, f: `${f}(${rangeName(a)})`, s: s.cells.get(key(r, c))?.s || s.cells.get(key(a.r2, a.c2))?.s });
    if (g.r1 !== g.r2 || g.c1 !== g.c2) { // under each selected column, or beside a selected row
      this.snap();
      if (g.r1 === g.r2) put(g.r1, g.c2 + 1, g); else { let end = g.r2, empty = true; for (let c = g.c1; c <= g.c2; c++) if (filled(s.cells.get(key(g.r2, c)))) empty = false; if (empty) end--; for (let c = g.c1; c <= g.c2; c++) if (Array.from({ length: end - g.r1 + 1 }, (_, i) => num(g.r1 + i, c)).some(Boolean)) put(end + 1, c, { r1: g.r1, c1: c, r2: end, c2: c }); }
      return this.done();
    }
    const [r, c] = this.at;
    let a = r - 1, b = c - 1;
    while (a >= 0 && num(a, c)) a--;
    while (b >= 0 && num(r, b)) b--;
    this.begin(a < r - 1 ? `=${f}(${rangeName({ r1: a + 1, c1: c, r2: r - 1, c2: c })})` : b < c - 1 ? `=${f}(${rangeName({ r1: r, c1: b + 1, r2: r, c2: c - 1 })})` : `=${f}(`);
  }
  async cleanUp() {
    const s = this.s, B = this.book, g = this.sel.r1 !== this.sel.r2 ? this.used() : this.region(), head = this.hasHead(g) ? 1 : 0;
    let spaces = 0, nums = 0;
    const seen = new Set(), twice = [];
    this.snap();
    for (let r = g.r1; r <= g.r2; r++) {
      const row = [];
      for (let c = g.c1; c <= g.c2; c++) {
        let x = s.cells.get(key(r, c));
        if (x && x.f === undefined && typeof x.v === "string") {
          const t = x.v.replace(/[\u00a0\u200b\ufeff]/g, " ").replace(/ +/g, " ").trim();
          if (t !== x.v) { spaces++; B.put(s, r, c, x = t ? { ...x, si: undefined, v: t } : x.s ? { v: null, s: x.s } : null); }
          const n = x?.v && r >= g.r1 + head && !/^[0০]\d/.test(x.v) && B.look(x.s || 0).code !== "@" ? readNumber(x.v) : null;
          if (n !== null) { nums++; B.put(s, r, c, x = { ...x, si: undefined, v: n }); }
        }
        row.push(x?.f !== undefined ? `=${this.kept(x.f, r, 0)}` : x?.v ?? "");
      }
      const id = JSON.stringify(row.map((v) => (typeof v === "string" ? v.toLowerCase() : v)));
      if (r >= g.r1 + head && row.some((v) => v !== "")) seen.has(id) ? twice.push(r) : seen.add(id);
    }
    B.touched();
    if (twice.length && await this.app.sure(`Delete ${twice.length} double ${twice.length === 1 ? "row" : "rows"}?`, `${twice.length === 1 ? "This row is" : "These rows are"} exactly the same as an earlier one: ${twice.slice(0, 8).map((r) => r + 1).join(", ")}${twice.length > 8 ? " and more" : ""}.`, "Delete them")) { try { for (const r of twice.reverse()) B.shift(s, "row", r, -1); } catch (e) { return this.say(e.message); } } else twice.length = 0;
    this.done();
    this.say(spaces + nums + twice.length ? `Cleaned: ${[spaces && `extra spaces in ${spaces} cells`, nums && `${nums} numbers that were kept as text`, twice.length && `${twice.length} double rows`].filter(Boolean).join(", ")}. Press Undo to go back.` : "Everything is clean already.");
  }

  // ---------- charts ----------
  chartBounds(d) { const x = this.lefts[Math.min(d.from.c, this.lefts.length - 1)] + d.from.dx, y = this.tops[Math.min(d.from.r, this.tops.length - 1)] + d.from.dy; return { x, y, w: d.to ? Math.max(40, this.lefts[Math.min(d.to.c, this.lefts.length - 1)] + d.to.dx - x) : d.w || 400, h: d.to ? Math.max(30, this.tops[Math.min(d.to.r, this.tops.length - 1)] + d.to.dy - y) : d.h || 260 }; }
  putChart(d, b) { const at = (x, y) => { const c = this.find1(this.lefts, x), r = this.find1(this.tops, y); return { c, dx: Math.round(x - this.lefts[c]), r, dy: Math.round(y - this.tops[r]) }; }; return { ...d, from: at(b.x, b.y), ...(d.to ? { to: at(b.x + b.w, b.y + b.h) } : { w: Math.round(b.w), h: Math.round(b.h) }) }; }
  paintCharts(sx, sy) {
    const all = this.s.charts, box = this.chartBox;
    if (this.chartsNew || this.chartsOf !== this.s || box.children.length !== all.length) {
      this.chartsNew = false; this.chartsOf = this.s;
      box.replaceChildren(...all.map((d, i) => { const b = this.chartBounds(d), n = h("div", { className: "gchart" }); n.dataset.i = i; if (d.picture !== undefined) n.append(h("img", { src: d.picture, alt: "", draggable: false })); else if (d.spec) n.innerHTML = drawChart(d.spec, chartData(d.spec, this.book, this.s), Math.round(b.w), Math.round(b.h)); if (d.spec) n.classList.add("card_"); n.append(h("button", { type: "button", className: "gdrop", ariaLabel: d.picture !== undefined ? "Remove this picture" : "Remove this chart", onclick: () => this.dropChart(i) }, icon(ICON.x, 16)), h("span", { className: "gsize" })); return n; }));
    }
    all.forEach((d, i) => { const b = this.chartBounds(d), n = box.children[i]; n.style.cssText = `transform:translate(${b.x - sx}px,${b.y - sy}px);width:${b.w}px;height:${b.h}px`; n.classList.toggle("on", this.onChart === i); });
  }
  dropChart(i) { this.snap(); this.book.own(this.s); this.s.charts = this.s.charts.filter((_, j) => j !== i); this.onChart = null; this.done(); }
  addChart(kind, names, values, title) {
    const s = this.s, own = `${sheetName(s.name)}!`, abs = (g) => `${own}$${colName(g.c1)}$${g.r1 + 1}${g.r1 === g.r2 && g.c1 === g.c2 ? "" : `:$${colName(g.c2)}$${g.r2 + 1}`}`, v = (r, c) => this.book.value(s, r, c);
    let spec, right, top;
    if (values) spec = { kind, title: title || "", series: [{ name: title || "", nameRef: "", cats: names ? abs(names) : "", vals: abs(values) }] }, right = Math.max(values.c2, names?.c2 || 0), top = values.r1;
    else {
      const g = this.sel.r1 !== this.sel.r2 || this.sel.c1 !== this.sel.c2 ? this.used() : this.region();
      let head = 0;
      for (let c = g.c1 + 1; c <= g.c2; c++) if (typeof v(g.r1, c) === "string" && typeof v(g.r1 + 1, c) === "number") head = 1;
      if (g.c1 === g.c2 && typeof v(g.r1, g.c1) === "string") head = 1;
      const isNum = (c) => { let n = 0, all = 0; for (let r = g.r1 + head; r <= g.r2; r++) { const x = v(r, c); if (x !== null && x !== "") all++; if (typeof x === "number") n++; } return n > 0 && n >= all / 2; };
      const first = g.c1 < g.c2 && (!isNum(g.c1) || isDate(this.look(g.r1 + head, g.c1).code) || typeof v(g.r1, g.c1) === "string" && /year|month|বছর|মাস|সাল|date|তারিখ/i.test(v(g.r1, g.c1))), cols = Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => g.c1 + i).filter((c) => !(first && c === g.c1) && isNum(c)).slice(0, kind === "pie" ? 1 : 8);
      let end = g.r2;
      while (end > g.r1 + head && /^(grand )?total|^sum\b|^মোট/i.test(String(v(end, g.c1) ?? "").trim())) end--; // a total would dwarf the rest
      if (!cols.length || end < g.r1 + head) return this.say("Select a list with names and numbers first.");
      const area = (c) => ({ r1: g.r1 + head, c1: c, r2: end, c2: c }), nameRow = head ? g.r1 : g.r1 > 0 && cols.every((c) => typeof v(g.r1 - 1, c) === "string") ? g.r1 - 1 : -1, named = (c) => (nameRow < 0 ? "" : String(v(nameRow, c) ?? ""));
      spec = { kind, title: cols.length === 1 ? named(cols[0]) : "", series: cols.map((c) => ({ name: named(c), nameRef: nameRow >= 0 ? abs({ r1: nameRow, c1: c, r2: nameRow, c2: c }) : "", cats: first ? abs(area(g.c1)) : "", vals: abs(area(c)) })) };
      right = g.c2; top = g.r1;
    }
    const near = this.region(); // not over the list itself
    if (top <= near.r2 && right >= near.c1 - 1) right = Math.max(right, near.c2);
    this.snap(); this.book.own(s); this.measure();
    const below = s.charts.filter((d) => d.spec && d.from.c === right + 1).length;
    s.charts = [...s.charts, { from: { c: right + 1, dx: 16, r: top + below * 14, dy: 4 }, to: null, w: 440, h: 264, spec }];
    this.onChart = s.charts.length - 1;
    this.done();
    const b = this.chartBounds(s.charts.at(-1)), W = this.scroll.clientWidth - HW;
    if (b.x + Math.min(b.w, W) > this.scroll.scrollLeft + W) this.scroll.scrollLeft = b.x + Math.min(b.w + 20, W) - W;
    this.scroll.scrollTop = Math.min(this.scroll.scrollTop, b.y);
  }

  // ---------- sheets ----------
  goSheet(i, quiet) { if (!quiet && this.edit && this.edit.text[0] !== "=" && !this.commit()) return; this.book.active = i; this.reachR = this.reachC = 0; this.sized = null; if (!this.edit) { this.sel = { r1: 0, c1: 0, r2: 0, c2: 0 }; this.at = [0, 0]; } this.scroll.scrollTo(0, 0); this.chartsNew = true; this.tabsDraw(); this.draw(); if (!this.edit) this.where(); }
  tabsDraw() {
    const B = this.book;
    this.tabs.replaceChildren(...B.sheets.map((s, i) => (s.hidden || s.other ? null : h("button", { type: "button", role: "tab", className: `gtab${i === B.active ? " on" : ""}`, ariaSelected: String(i === B.active), title: i === B.active ? "Press again to rename, copy or delete" : "", textContent: s.name, onmousedown: (e) => e.preventDefault(), onclick: (e) => (i === B.active ? this.tabMenu(e.currentTarget, s) : this.goSheet(i)) }))).filter(Boolean), this.tool("New sheet", ICON.add, () => { this.snap(); B.addSheet(); this.goSheet(B.active); this.done(); }));
  }
  tabMenu(b, s) {
    const B = this.book, i = B.sheets.indexOf(s), move = (d) => { let j = i + d; while (B.sheets[j]?.hidden) j += d; if (!B.sheets[j]) return; this.snap(); B.sheets = B.sheets.filter((x) => x !== s); B.sheets.splice(j, 0, s); B.active = j; this.done(); }, shown = B.sheets.filter((x) => !x.hidden && !x.other).length, hid = B.sheets.filter((x) => x.hidden && !x.other);
    const at = h("button", { type: "button", style: "position:absolute;width:0;height:0;padding:0;border:0;opacity:0" }), a = this.node.getBoundingClientRect(), p = b.getBoundingClientRect();
    at.style.left = `${p.left - a.left}px`; this.node.append(at);
    this.drop(at, s.name, () => [
      { d: ICON.pen, label: "Rename", go: async () => { const r = await this.form("Name of the sheet", [["Name", s.name]], "Rename"); if (!r || r[0].trim() === s.name) return; const bad = B.wrongName(r[0].trim(), s); if (bad) return this.say(bad); this.snap(); B.renameSheet(s, r[0].trim()); this.done(); } },
      { d: ICON.sheet, tone: "blue", label: "Copy", go: () => { this.snap(); B.addSheet(B.freeName(s.name.slice(0, 27)), s); this.goSheet(B.active); this.done(); } }, { d: ICON.left, tone: "blue", label: "Move to the left", go: () => move(-1) }, { d: ICON.right, tone: "blue", label: "Move to the right", go: () => move(1) },
      ...hid.map((x) => ({ d: ICON.toc, tone: "amber", label: `Show “${x.name}”`, go: () => { this.snap(); x.hidden = false; x.el?.removeAttribute("state"); this.goSheet(B.sheets.indexOf(x)); this.done(); } })),
      ...(shown > 1 ? [{ d: ICON.rowdel, label: "Delete", go: async () => { if (await this.app.sure(`Delete the sheet “${s.name}”?`, "Undo brings it back until you close this file.", "Delete it")) { this.snap(); B.dropSheet(s); this.goSheet(B.active, true); this.done(); } } }] : [])], 260);
    at.click();
    const m = this.menu, room = p.top - a.top - 14;
    m.style.maxHeight = `${room}px`; m.style.top = `${p.top - a.top - Math.min(m.offsetHeight, room) - 6}px`; // opens upwards
    setTimeout(() => at.remove());
  }

  // ---------- find, compare, print ----------
  find() {
    if (this.finder) { this.finder.remove(); this.finder = null; return; }
    const what = h("input", { className: "in", placeholder: "Find", ariaLabel: "Find" }), by = h("input", { className: "in", placeholder: "Replace with", ariaLabel: "Replace with" }), n = h("span", { className: "mute", role: "status" });
    const hits = () => { const q = what.value.toLowerCase(), s = this.s; if (!q) return []; return [...s.cells.keys()].sort((a, b) => a - b).map((k) => [Math.floor(k / 16384), k % 16384]).filter(([r, c]) => this.book.show(s, r, c).text.toLowerCase().includes(q) || s.cells.get(key(r, c)).f?.toLowerCase().includes(q)); };
    let at = -1;
    const next = () => { const all = hits(); if (!all.length) return void (n.textContent = what.value ? "Not found" : ""); at = (at + 1) % all.length; const [r, c] = all[at]; this.select({ r1: r, c1: c, r2: r, c2: c }); n.textContent = `${at + 1} of ${all.length}`; };
    const all = () => { const s = this.s, re = new RegExp(what.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), list = hits(); let k = 0; if (!what.value) return; this.snap(); for (const [r, c] of list) { const raw = this.book.raw(s, r, c), t = raw.replace(re, () => by.value); if (t !== raw && !(t[0] === "=" && !readable(t.slice(1)))) { this.book.put(s, r, c, this.book.typed(s, r, c, t)); k++; } } this.done(); n.textContent = `${k} replaced`; };
    what.addEventListener("input", () => { at = -1; const c = hits().length; n.textContent = what.value ? `${c} found` : ""; });
    this.finder = h("form", { className: "ofind", onsubmit: (e) => { e.preventDefault(); next(); }, onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); this.find(); } } }, what, h("button", { className: "btn2", textContent: "Next" }), by, h("button", { type: "button", className: "btn2", textContent: "Replace all", onclick: all }), n, this.tool("Close", ICON.x, () => this.find(), true));
    this.bar.after(this.finder);
    what.focus();
  }
  async compare(data, when) {
    let old;
    if (this.isCsv) { old = await new Book(new Package(await blank("xlsx"))).open(); old.fromCsv(old.sheet, data); old.sheet.name = this.s.name; } else old = await new Book(new Package(data)).open();
    this.lit.clear();
    const out = [];
    for (const s of this.book.sheets) {
      const o = old.sheets.find((x) => x.name === s.name);
      if (s.other) continue;
      if (!o) { out.push({ s, text: `The sheet ${s.name} is new` }); continue; }
      for (const k of new Set([...s.cells.keys(), ...o.cells.keys()])) { const r = Math.floor(k / 16384), c = k % 16384, a = o.cells.get(k), b = s.cells.get(k), t = (x) => (x?.f !== undefined ? `=${x.f}` : x?.v ?? ""); if (t(a) === t(b)) continue; this.lit.add(`${s.id}!${k}`); out.push({ s, r, c, was: old.raw(o, r, c), now: this.book.raw(s, r, c) }); }
    }
    for (const o of old.sheets) if (!this.book.sheets.some((s) => s.name === o.name)) out.push({ text: `The sheet ${o.name} was deleted` });
    out.sort((a, b) => (a.r ?? -1) - (b.r ?? -1) || a.c - b.c);
    this.list.replaceChildren(h("div", { className: "row2 orow" }, h("b", { style: "flex:1", textContent: out.length ? `${out.length} cells are different from ${when}` : `Nothing is different from ${when}` }), h("button", { className: "btn2", textContent: "Close", onclick: () => { this.lit.clear(); this.list.replaceChildren(); this.list.hidden = true; this.draw(); } })),
      ...out.slice(0, 200).map((x) => h("button", { type: "button", className: "orow gdiff", onclick: () => { if (x.r !== undefined) { this.goSheet(this.book.sheets.indexOf(x.s)); this.select({ r1: x.r, c1: x.c, r2: x.r, c2: x.c }); } } }, x.text ? h("span", { textContent: x.text }) : h("span", { className: "owhat" }, h("b", { textContent: `${this.book.sheets.length > 1 ? `${x.s.name}, ` : ""}${cellName(x.r, x.c)}  ` }), h("del", { textContent: x.was || "(empty)" }), " ", h("ins", { textContent: x.now || "(empty)" })))));
    this.list.hidden = false;
    this.draw();
  }
  print() {
    const s = this.s, z = this.book.size(s), cols = Array.from({ length: Math.min(z.c, 60) + 1 }, (_, c) => c).filter((c) => this.book.colWidth(s, c) > 0), skip = new Set(), t = h("table", { className: "gprint" }), body = h("tbody");
    for (const m of s.merges) for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) skip.add(key(r, c));
    for (let r = 0; r <= Math.min(z.r, 5000); r++) { if (!this.book.rowHeight(s, r)) continue; const tr = h("tr"); for (const c of cols) { if (skip.has(key(r, c))) continue; const x = s.cells.get(key(r, c)), l = x?.s ? this.book.look(x.s) : null, m = s.merges.find((y) => y.r1 === r && y.c1 === c), v = x ? this.book.value(s, r, c) : null, td = h("td", { textContent: this.book.show(s, r, c).text }); td.style.cssText = `${l?.css || ""}${/wrap:anywhere|pre-wrap/.test(l?.css) ? "white-space:normal;" : ""}text-align:${l?.align || (typeof v === "number" ? "right" : "left")}`; if (m) { td.colSpan = m.c2 - m.c1 + 1; td.rowSpan = m.r2 - m.r1 + 1; } tr.append(td); } body.append(tr); }
    t.append(h("colgroup", {}, ...cols.map((c) => h("col", { style: `width:${this.book.colWidth(s, c)}px` }))), body);
    const wide = cols.reduce((a, c) => a + this.book.colWidth(s, c), 0), node = h("div", {}, h("div", { style: `zoom:${Math.min(1, (wide > 700 ? 1040 : 700) / wide)}` }, t), ...s.charts.filter((d) => d.spec).map((d) => { const x = h("div", { className: "gprintc" }); x.innerHTML = drawChart(d.spec, chartData(d.spec, this.book, s), 640, 380); return x; }));
    this.printNode(node, `@page{margin:12mm;size:A4 ${wide > 700 ? "landscape" : "portrait"}}`);
  }

  // ---------- the AI ----------
  telling() {
    const s = this.s, z = this.book.size(s), B = this.book, lines = [];
    let size = 0, last = -1;
    const start = this.at[0] > 200 ? this.at[0] - 60 : 0, row = (r) => { const l = []; for (let c = 0; c <= Math.min(z.c, 60); c++) { const x = s.cells.get(key(r, c)); if (filled(x)) { const raw = B.raw(s, r, c); l.push(`${colName(c)}=${(raw.length > 200 ? `${raw.slice(0, 200)}…` : raw).replace(/\n/g, " ")}${x.f !== undefined ? ` (${B.show(s, r, c).text})` : ""}`); } } return l.length ? `${r + 1}: ${l.join("; ")}` : ""; };
    for (const r of [...(start ? [0, 1] : []), ...Array.from({ length: Math.max(0, z.r - start + 1) }, (_, i) => start + i)]) { const t = row(r); if (!t) continue; if (size + t.length > 24000) break; size += t.length; lines.push(t); last = r; }
    return `Sheet "${s.name}" (${z.r + 1} rows, ${z.c + 1} columns)${B.sheets.length > 1 ? `. Other sheets: ${B.sheets.filter((x) => x !== s && !x.other).map((x) => x.name).join(", ")}` : ""}\n${lines.join("\n") || "The sheet is empty."}${last < z.r ? `\n(The sheet goes on until row ${z.r + 1}.)` : ""}\nSelected: ${rangeName(this.used())}${s.charts.length ? `\nThere are ${s.charts.length} charts or pictures.` : ""}`;
  }
  async apply(list) {
    const s = this.s, B = this.book, area = (t) => { const g = typeof t === "string" && (parseRange(t.replace(/^.*!/, "")) || (/^[A-Za-z]{1,3}:[A-Za-z]{1,3}$/.test(t) ? { r1: 0, c1: colNum(t.split(":")[0]), r2: Math.max(B.size(s).r, 0), c2: colNum(t.split(":")[1]) } : null)); return g && (g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) <= 200000 ? g : null; }, text = (v) => (v === null || v === undefined ? "" : typeof v === "string" ? v : String(v));
    const past = this.past.length, value = (r, c, v) => { const x = B.typed(s, r, c, v); if (x?.f !== undefined && !readable(x.f)) return false; B.put(s, r, c, x); this.lit.add(`${s.id}!${key(r, c)}`); return true; };
    this.snap(); this.lit.clear();
    let done = 0, first = null;
    const keepSel = this.sel, keepAt = this.at;
    for (const c of list) {
      const g = area(c.cells || c.cell);
      let ok = false;
      try {
        if (c.do === "set" && g) ok = value(g.r1, g.c1, text(c.value));
        else if (c.do === "fill" && g) { const v = text(c.value); ok = value(g.r1, g.c1, v); const x = s.cells.get(key(g.r1, g.c1)); if (ok && x) for (let r = g.r1; r <= g.r2; r++) for (let k = g.c1; k <= g.c2; k++) if (r !== g.r1 || k !== g.c1) { const own = s.cells.get(key(r, k))?.s; B.put(s, r, k, { ...x, ...(x.f !== undefined ? { f: moved(x.f, r - g.r1, k - g.c1) } : {}), ...(own ? { s: own } : {}) }); this.lit.add(`${s.id}!${key(r, k)}`); } }
        else if (c.do === "clear" && g) { for (let r = g.r1; r <= g.r2; r++) for (let k = g.c1; k <= g.c2; k++) { const x = s.cells.get(key(r, k)); if (x) B.put(s, r, k, x.s ? { v: null, s: x.s } : null); } ok = true; }
        else if (c.do === "format" && g) {
          const code = { money: TAKA, number: "#,##0.00", percent: "0%", date: "dd/mm/yyyy", text: "@" }[c.number] || (typeof c.number === "string" && /[0#@]|[dmy]{2}/.test(c.number) && c.number.length < 60 ? c.number : null), fill = { yellow: "#fff2a8", green: "#d5f0da", red: "#fbdce3", pink: "#fbdce3", blue: "#d6e8fa", orange: "#ffe0c2", grey: "#e6e6e6", gray: "#e6e6e6", none: "" }[c.color], change = { ...(typeof c.bold === "boolean" ? { b: c.bold } : {}), ...(typeof c.italic === "boolean" ? { i: c.italic } : {}), ...(code ? { code } : {}), ...(fill !== undefined ? { fill } : {}), ...(["left", "center", "right"].includes(c.align) ? { align: c.align } : {}) };
          if (Object.keys(change).length) { for (let r = g.r1; r <= g.r2; r++) for (let k = g.c1; k <= g.c2; k++) { const x = s.cells.get(key(r, k)); B.put(s, r, k, { ...(x || { v: null }), s: B.styled(x?.s || 0, change) }); } ok = true; }
        } else if (c.do === "sort" && g) { B.touched(); const by = colNum(String(c.by || "A").replace(/[^A-Za-z]/g, "") || "A"), n = this.past.length; ok = !!this.sort(!!c.down, g, by >= g.c1 && by <= g.c2 ? by : g.c1); while (this.past.length > n) this.past.pop(); }
        else if (c.do === "chart" && area(c.values)) { B.touched(); const n = this.past.length, k = s.charts.length; this.addChart(["bar", "hbar", "line", "pie"].includes(c.kind) ? c.kind : "bar", area(c.names), area(c.values), text(c.title).slice(0, 120)); while (this.past.length > n) this.past.pop(); ok = s.charts.length > k; }
        else if ((c.do === "insert" || c.do === "delete") && (Number.isInteger(c.row) && c.row > 0 || typeof c.column === "string" && /^[A-Za-z]{1,3}$/.test(c.column))) { B.shift(s, c.row ? "row" : "col", c.row ? c.row - 1 : colNum(c.column), c.do === "insert" ? 1 : -1); ok = true; }
      } catch (e) { this.app.say(e.message); }
      if (ok) { done++; if (g) first ||= [g.r1, g.c1]; }
    }
    while (this.past.length > past + 1) this.past.pop();
    if (!done) this.past.length = past;
    this.sel = keepSel; this.at = keepAt;
    this.done();
    if (first) this.follow(first);
    return done;
  }
}
const filled = (x) => !!x && (x.v !== null && x.v !== "" || x.f !== undefined);
