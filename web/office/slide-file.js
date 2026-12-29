// A PowerPoint file: its slides, how each is drawn, and the changes that can be made to it. What this does not know stays
// in the file as it was.
import { chartSpec, drawChart } from "./chart.js";
import { attr, deep, escape, kid, kids, place, R, ink } from "./package.js";
import { bodyBox, chain, colorOf, css, EMU, fillKid, fontOf, NS, paint, paintCss, runCss, shapeSvg, textHtml } from "./slide-draw.js";

const TYPE = "application/vnd.openxmlformats-officedocument.", parse = (t) => new DOMParser().parseFromString(t, "application/xml"), string = (d) => new XMLSerializer().serializeToString(d), px = (n) => Math.round(n * 100) / 100, emu = (n) => Math.round(n * EMU);
const XMLNS = `xmlns:a="${NS.a}" xmlns:p="${NS.p}" xmlns:r="${NS.r}"`, INHERIT = { ctrTitle: "title", subTitle: "body", obj: "body", pic: "body", chart: "body", tbl: "body", dgm: "body", media: "body", clipArt: "body" }, SMALL = ["dt", "ftr", "sldNum", "hdr"];
export const RPR = ["ln", "noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill", "effectLst", "effectDag", "highlight", "uLnTx", "uLn", "uFillTx", "uFill", "latin", "ea", "cs", "sym", "hlinkClick", "hlinkMouseOver", "rtl", "extLst"];
export const PPR = ["lnSpc", "spcBef", "spcAft", "buClrTx", "buClr", "buSzTx", "buSzPct", "buSzPts", "buFontTx", "buFont", "buNone", "buAutoNum", "buChar", "buBlip", "tabLst", "defRPr", "extLst"];
const SPPR = ["xfrm", "custGeom", "prstGeom", "noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill", "ln", "effectLst", "effectDag", "scene3d", "sp3d", "extLst"];
/** An element from text such as `<a:t>…</a:t>`. */
export const make = (doc, t) => doc.importNode(parse(t.replace(/^<([\w:]+)/, `<$1 ${XMLNS}`)).documentElement, true);
const INNER = { ellipse: [0.146, 0.146, 0.146, 0.146], diamond: [0.25, 0.25, 0.25, 0.25], flowChartDecision: [0.25, 0.25, 0.25, 0.25], triangle: [0.25, 0.5, 0.25, 0], rtTriangle: [0.08, 0.58, 0.42, 0.08], star5: [0.31, 0.38, 0.31, 0.24], chevron: [0.2, 0, 0.2, 0], hexagon: [0.12, 0.12, 0.12, 0.12], octagon: [0.08, 0.08, 0.08, 0.08], heart: [0.17, 0.25, 0.17, 0.33], plus: [0.1, 0.25, 0.1, 0.25] };
const DRAWN = ["sp", "pic", "graphicFrame", "grpSp", "cxnSp", "AlternateContent"];
const phOf = (sp) => kid(deep([...sp.children].find((x) => /^nv/.test(x.localName)), "nvPr"), "ph"), nameOf = (sp) => kid([...sp.children].find((x) => /^nv/.test(x.localName)), "cNvPr");
const phType = (ph) => attr(ph, "type") || "obj", title = (t) => t === "title" || t === "ctrTitle";
export const plain = (body) => kids(body, "p").map((p) => [...p.children].map((r) => (r.localName === "br" ? "\n" : ["r", "fld"].includes(r.localName) ? kid(r, "t")?.textContent || "" : "")).join("")).join("\n");
export const PALETTES = [["Wine", "6E0F2C E2577B 2F6284 93651F 2D6A4F 6D4651", "4A0A1E", "FDEEF1"], ["Sea", "0B4F6C 01A7C2 F2A541 5B8E7D BC4B51 6B7A8F", "0A2E3D", "EAF6F9"], ["Forest", "2D6A4F 74A57F D4A373 9C6644 386FA4 6B705C", "1B4332", "EEF6F0"], ["Sun", "C8553D F28F3B 588B8B 93748A 2D728F 8A817C", "4A2419", "FFF4EA"], ["Night", "27374D 526D82 9A6FB0 D66853 3C9D9B 7D8597", "17202E", "EDF1F5"], ["Office", "4472C4 ED7D31 A5A5A5 FFC000 5B9BD5 70AD47", "44546A", "E7E6E6"]];

export class Deck {
  constructor(pack) { this.pack = pack; this.slides = []; this.every = new Set(); this.parts = new Map(); this.stash = new Map(); this.count = 0; }
  async open() {
    const main = [...(await this.pack.rels("/")).values()].find((r) => r.type === "officeDocument")?.target || "ppt/presentation.xml";
    this.main = main; this.doc = await this.pack.xml(main);
    if (!this.doc || this.doc.documentElement.localName !== "presentation") throw new Error("This is not a PowerPoint file.");
    const root = this.doc.documentElement, size = kid(root, "sldSz"), rels = await this.pack.rels(main);
    this.w = (+attr(size, "cx") || 12192000) / EMU; this.h = (+attr(size, "cy") || 6858000) / EMU;
    this.usual = kid(root, "defaultTextStyle");
    this.tables = await this.pack.xml([...rels.values()].find((r) => r.type === "tableStyles")?.target || "ppt/tableStyles.xml").catch(() => null);
    this.masters = [];
    for (const m of kids(kid(root, "sldMasterIdLst"), "sldMasterId")) { const r = rels.get(m.getAttributeNS(R, "id")); if (r) this.masters.push(await this.master(r.target)); }
    for (const item of kids(kid(root, "sldIdLst"), "sldId")) {
      const rid = item.getAttributeNS(R, "id"), r = rels.get(rid);
      if (r && this.pack.has(r.target)) this.slides.push(await this.slide(r.target, item, rid));
    }
    this.colors = this.masters[0]?.colors ? { ...this.masters[0].colors } : {};
    this.colorsSaved = JSON.stringify(this.colors);
    this.orderSaved = this.order();
    return this;
  }
  order() { return this.slides.map((s) => s.key).join(); }
  /** A master, a layout or a slide with its links and pictures. */
  async part(path) {
    if (this.parts.has(path)) return this.parts.get(path);
    const p = { path, doc: await this.pack.xml(path), rels: await this.pack.rels(path), urls: new Map() };
    this.parts.set(path, p);
    return p;
  }
  async pictures(p) {
    if (p.shown) return; p.shown = true;
    let n = 0;
    p.drawings = [];
    for (const [id, r] of p.rels) {
      if (r.type === "image" && !r.away && !p.urls.has(id)) p.urls.set(id, await this.pack.picture(r.target));
      if (r.type === "chart") p.urls.set(id, await this.pack.xml(r.target).catch(() => null));
      if (r.type === "diagramDrawing") p.drawings[n++] = await this.pack.xml(r.target).catch(() => null);
    }
  }
  async master(path) {
    const m = await this.part(path);
    if (m.layouts) return m;
    m.layouts = [];
    const theme = await this.pack.xml([...m.rels.values()].find((r) => r.type === "theme")?.target || "").catch(() => null), el = kid(theme?.documentElement, "themeElements"), fonts = kid(el, "fontScheme"), fmt = kid(el, "fmtScheme");
    m.themePath = [...m.rels.values()].find((r) => r.type === "theme")?.target;
    m.colors = Object.fromEntries([...kid(el, "clrScheme")?.children || []].map((c) => [c.localName, ink(attr(c.children[0], "lastClr") || attr(c.children[0], "val"))]));
    m.theme = { major: attr(deep(fonts, "majorFont", "latin"), "typeface") || "Calibri", minor: attr(deep(fonts, "minorFont", "latin"), "typeface") || "Calibri", fills: [...kid(fmt, "fillStyleLst")?.children || []], lines: [...kid(fmt, "lnStyleLst")?.children || []], bgs: [...kid(fmt, "bgFillStyleLst")?.children || []] };
    m.map = Object.fromEntries([...kid(m.doc.documentElement, "clrMap")?.attributes || []].map((a) => [a.localName, a.value]));
    await this.pictures(m);
    for (const l of kids(kid(m.doc.documentElement, "sldLayoutIdLst"), "sldLayoutId")) { const r = m.rels.get(l.getAttributeNS(R, "id")); if (r) { const p = await this.part(r.target); p.master = m; p.name = attr(kid(p.doc.documentElement, "cSld"), "name") || "Slide"; p.type = attr(p.doc.documentElement, "type"); await this.pictures(p); m.layouts.push(p); } }
    return m;
  }
  async slide(path, item, rid) {
    const p = await this.part(path), lay = [...p.rels.values()].find((r) => r.type === "slideLayout"), s = Object.assign(p, { key: ++this.count, item, rid });
    s.layout = lay && await this.part(lay.target);
    if (s.layout && !s.layout.master) { const m = [...s.layout.rels.values()].find((r) => r.type === "slideMaster"); await this.master(m.target); s.layout.master ||= await this.part(m.target); await this.pictures(s.layout); }
    s.notesPath = [...p.rels.values()].find((r) => r.type === "notesSlide")?.target || "";
    const n = s.notesPath && await this.pack.xml(s.notesPath).catch(() => null);
    s.note = s.noteSaved = n ? plain(kid(this.noteBox(n), "txBody")) : "";
    s.saved = this.text(s);
    this.every.add(s);
    return s;
  }
  noteBox(doc) { return kids(deep(doc.documentElement, "cSld", "spTree"), "sp").find((x) => phType(phOf(x) || x) === "body" && phOf(x)); }
  tree(s) { return deep(s.doc.documentElement, "cSld", "spTree"); }
  text(s) { return (s.now ||= string(s.doc)); }
  touch(s) { s.now = null; }

  // ---------- undo ----------
  state() { return { list: this.slides.map((s) => [s, this.text(s), s.note]), colors: { ...this.colors } }; }
  restore(st) {
    this.slides = st.list.map(([s, text, note]) => { if (this.text(s) !== text) { s.doc = parse(text); s.now = text; } s.note = note; return s; });
    this.setColors(st.colors);
  }

  // ---------- drawing ----------
  ctx(p, s) {
    const m = s.layout?.master || this.masters[0], own = [s, s.layout].filter((x) => x).map((x) => deep(x.doc.documentElement, "clrMapOvr", "overrideClrMapping")).find(Boolean);
    return { colors: { ...m?.colors, ...this.colors }, map: own ? Object.fromEntries([...own.attributes].map((a) => [a.localName, a.value])) : m?.map || {}, theme: m?.theme || { major: "Calibri", minor: "Calibri", fills: [], lines: [], bgs: [] }, picture: (id) => { const u = p.urls.get(id); return typeof u === "string" ? u : ""; }, part: p, slide: s };
  }
  async ready(s) { await this.pictures(s); }
  back(s) {
    for (const p of [s, s.layout, s.layout?.master]) {
      const bg = p && deep(p.doc.documentElement, "cSld", "bg");
      if (!bg) continue;
      const ctx = this.ctx(p, s), own = kid(bg, "bgPr"), ref = kid(bg, "bgRef"), i = +attr(ref, "idx") || 0;
      return paintCss(own ? paint(fillKid(own), ctx) : i > 1000 ? paint(ctx.theme.bgs[i - 1001], ctx, colorOf(ref, ctx)) : { color: css(colorOf(ref, ctx)) || "#fff" });
    }
    return "background:#fff;";
  }
  /** The slide as HTML. With `edit`, the boxes can be found again through `s.boxes[data-s]`. */
  draw(s, edit) {
    s.boxes = [];
    let out = "";
    const lay = s.layout, m = lay?.master, hide = (p) => attr(p?.doc.documentElement, "showMasterSp") === "0", under = (p) => { const ctx = this.ctx(p, s); for (const e of deep(p.doc.documentElement, "cSld", "spTree")?.children || []) if (DRAWN.includes(e.localName) && !phOf(e)) out += this.shape(e, ctx, { s }); };
    if (m && !hide(s) && !hide(lay)) under(m);
    if (lay && !hide(s)) under(lay);
    const ctx = this.ctx(s, s);
    ctx.drawn = 0;
    for (const e of this.tree(s)?.children || []) if (DRAWN.includes(e.localName)) out += this.shape(e, ctx, { s, edit, own: true });
    return `<div class="slide" style="width:${px(this.w)}px;height:${px(this.h)}px;${escape(this.back(s))}">${out}</div>`;
  }
  /** The boxes of the layout and the master that a box of a slide takes its place and style from. */
  parents(sp, s) {
    const ph = phOf(sp);
    if (!ph) return [];
    const t = phType(ph), idx = attr(ph, "idx"), find = (p, f) => p && kids(deep(p.doc.documentElement, "cSld", "spTree"), "sp").find((x) => { const q = phOf(x); return q && f(phType(q), attr(q, "idx"), q); }), base = (x) => INHERIT[x] || x;
    const a = (idx !== null && find(s.layout, (y, i) => i === idx && (base(y) === base(t) || !attr(ph, "type")))) || find(s.layout, (y) => y === t) || find(s.layout, (y) => title(t) && title(y)), u = base(a ? phType(phOf(a)) : t), b = find(s.layout?.master, (y) => base(y) === u);
    return [a, b].filter(Boolean);
  }
  frame(sp, up = []) {
    for (const e of [sp, ...up]) {
      const x = kid(e, "xfrm") || kid(kid(e, "spPr") || kid(e, "grpSpPr"), "xfrm"), off = kid(x, "off"), ext = kid(x, "ext");
      if (off && ext) return { x: +attr(off, "x") / EMU, y: +attr(off, "y") / EMU, w: +attr(ext, "cx") / EMU, h: +attr(ext, "cy") / EMU, rot: (+attr(x, "rot") || 0) / 60000, fh: attr(x, "flipH") === "1", fv: attr(x, "flipV") === "1", el: x };
    }
    return { x: 0, y: 0, w: 100, h: 60, rot: 0 };
  }
  styles(sp, s, up) {
    const ph = phOf(sp), t = ph && (INHERIT[phType(ph)] || phType(ph)), tx = kid(s.layout?.master?.doc.documentElement, "txStyles");
    return [sp, ...up].map((e) => kid(kid(e, "txBody"), "lstStyle")).concat(kid(tx, t === "title" ? "titleStyle" : t === "body" ? "bodyStyle" : "otherStyle"), this.usual).filter(Boolean);
  }
  shape(e, ctx, o, fit = { x: 0, y: 0, sx: 1, sy: 1 }) {
    if (e.localName === "AlternateContent") { const x = kid(e, "Fallback")?.children.length ? kid(e, "Fallback") : kid(e, "Choice"); return [...x?.children || []].filter((y) => DRAWN.includes(y.localName)).map((y) => this.shape(y, ctx, { ...o, edit: false, own: false }, fit)).join(""); }
    if (attr(nameOf(e), "hidden") === "1") return "";
    const s = o.s, up = e.localName === "sp" || e.localName === "pic" ? this.parents(e, s) : [], f = this.frame(e, up), x = fit.x + f.x * fit.sx, y = fit.y + f.y * fit.sy, w = f.w * fit.sx, h = f.h * fit.sy;
    const n = o.own ? s.boxes.push({ el: e, up, f, kind: e.localName, inside: !!o.inside }) - 1 : -1, box = n >= 0 ? s.boxes[n] : {}, flip = f.fh || f.fv ? `transform:scale(${f.fh ? -1 : 1},${f.fv ? -1 : 1});` : "";
    const wrap = (inner, cls = "") => `<div class="sb${cls}"${n >= 0 ? ` data-s="${n}"` : ""} style="left:${px(x)}px;top:${px(y)}px;width:${px(w)}px;height:${px(h)}px;${f.rot ? `transform:rotate(${f.rot}deg);` : ""}">${inner}</div>`, flat = (t) => (flip && t ? `<div class="sf" style="${flip}">${t}</div>` : t);
    if (e.localName === "grpSp") {
      const t = kid(kid(e, "grpSpPr"), "xfrm"), co = kid(t, "chOff"), ce = kid(t, "chExt"), sx = w / ((+attr(ce, "cx") || f.w * EMU) / EMU || 1), sy = h / ((+attr(ce, "cy") || f.h * EMU) / EMU || 1), g = { x: -(+attr(co, "x") || 0) / EMU * sx, y: -(+attr(co, "y") || 0) / EMU * sy, sx, sy }, gf = fillKid(kid(e, "grpSpPr"));
      const inner = [...e.children].filter((c) => DRAWN.includes(c.localName)).map((c) => this.shape(c, { ...ctx, group: gf ? paint(gf, ctx) : ctx.group }, { ...o, inside: true }, g)).join("");
      return wrap(flat(inner));
    }
    if (e.localName === "graphicFrame") return wrap(this.graphic(e, w, h, ctx, box, o));
    const c = { ...ctx, fillFrom: up.map((q) => kid(q, "spPr")).filter(Boolean) };
    if (e.localName === "pic") {
      const bf = kid(e, "blipFill"), crop = kid(bf, "srcRect"), k = (a) => (+attr(crop, a) || 0) / 100000, u = ctx.picture(attr(kid(bf, "blip"), "embed")), g = attr(deep(e, "spPr", "prstGeom"), "prst"), iw = 1 - k("l") - k("r"), ih = 1 - k("t") - k("b"), alpha = attr(deep(bf, "blip", "alphaModFix"), "amt");
      const img = u ? `<img src="${u}" alt="${escape(attr(nameOf(e), "descr") || "")}" draggable="false" style="position:absolute;width:${px(100 / iw)}%;height:${px(100 / ih)}%;left:${px(-k("l") / iw * 100)}%;top:${px(-k("t") / ih * 100)}%;${alpha ? `opacity:${alpha / 100000};` : ""}">` : `<span class="snope">A picture that can’t be shown here. It stays in the file.</span>`;
      const line = kid(kid(e, "spPr"), "ln") ? shapeSvg(e, w, h, c).replace(/fill="(?!none)[^"]*"/, 'fill="none"') : "";
      return wrap(flat(`<div class="si" style="border-radius:${g === "ellipse" ? "50%" : g === "roundRect" ? `${Math.min(w, h) * 0.16667}px` : 0}">${img}</div>${line}`));
    }
    const svg = shapeSvg(e, w, h, c), body = kid(e, "txBody");
    if (!body || e.localName === "cxnSp") return wrap(flat(svg), e.localName === "cxnSp" || w < 1 || h < 1 ? " thin" : "");
    return wrap(flat(svg) + this.textBox(e, body, w, h, ctx, box, o, up));
  }
  textBox(e, body, w, h, ctx, box, o, up) {
    const b = bodyBox([body, ...up.map((q) => kid(q, "txBody"))].map((q) => kid(q, "bodyPr")).filter(Boolean)), ref = colorOf(deep(e, "style", "fontRef"), ctx), st = this.styles(e, o.s, up), ph = phOf(e), empty = !plain(body);
    Object.assign(box, { body, styles: st, src: { p: [], r: [] }, text: b, color: ref && css(ref) });
    const number = (type, t) => (type === "slidenum" ? String(this.slides.indexOf(o.s) + 1) : t), html = textHtml(body, st, ctx, { src: box.src, scale: b.scale, less: b.less, color: ref && css(ref), own: kid(body, "lstStyle") ? 1 : 0, field: number, show: !o.edit }), turn = { vert: 90, vert270: -90, eaVert: 90 }[b.vert];
    const hint = empty && ph && o.edit && !SMALL.includes(phType(ph)) ? { title: "Click to write a title", ctrTitle: "Click to write a title", subTitle: "Click to write a subtitle", pic: "Put a picture here from the Insert menu" }[phType(ph)] || "Click to write" : "";
    const inset = INNER[attr(deep(e, "spPr", "prstGeom"), "prst")]; // round and pointed shapes have less room for text
    if (inset) { b.l += w * inset[0]; b.t += h * inset[1]; b.r += w * inset[2]; b.b += h * inset[3]; }
    const ends = { t: "flex-start", ctr: "center", b: "flex-end" }[b.anchor] || "flex-start", size = turn ? `width:${px(h)}px;height:${px(w)}px;left:${px((w - h) / 2)}px;top:${px((h - w) / 2)}px;transform:rotate(${turn}deg);` : "";
    return `<div class="st" style="padding:${px(b.t)}px ${px(b.r)}px ${px(b.b)}px ${px(b.l)}px;justify-content:${ends};${size}"><div class="sx${b.wrap ? "" : " nowrap"}"${hint ? ` data-hint="${hint}"` : ""} style="${b.cols > 1 ? `columns:${b.cols};` : ""}">${html}</div></div>`;
  }
  graphic(e, w, h, ctx, box, o) {
    const data = deep(e, "graphic", "graphicData"), tbl = kid(data, "tbl"), ch = kid(data, "chart"), pic = [...data?.getElementsByTagNameNS(NS.p, "pic") || []][0];
    if (tbl) return this.table(tbl, w, h, ctx, box, o);
    const doc = ch && ctx.part.urls.get(attr(ch, "id"));
    if (doc) {
      const spec = chartSpec(doc), val = (x) => { const list = []; for (const p of [...x?.getElementsByTagName("*") || []].filter((y) => y.localName === "pt")) list[+attr(p, "idx")] = kid(p, "v")?.textContent ?? ""; return list; }, sers = [...doc.getElementsByTagName("*")].filter((y) => y.localName === "ser"), cats = val(kid(sers[0], "cat")), series = sers.map((x) => ({ name: val(kid(x, "tx"))[0] || "", v: Array.from(val(kid(x, "val")), (y) => (y === undefined || y === "" ? null : +y)) })), len = Math.max(0, ...series.map((x) => x.v.length));
      const inks = sers.map((x, i) => css(colorOf(kid(kid(x, "spPr"), "solidFill"), ctx)) || `#${ctx.colors[`accent${i % 6 + 1}`] || "4472C4"}`), pie = Array.from({ length: Math.max(len, 1) }, (_, i) => css(colorOf(kid(kid(kids(sers[0], "dPt").find((d) => +attr(kid(d, "idx"), "val") === i), "spPr"), "solidFill"), ctx)) || `#${ctx.colors[`accent${i % 6 + 1}`] || "4472C4"}`), z = 1.7; // letters as large as on a slide
      if (spec.kind !== "other" && len) return `<div class="schart">${drawChart({ ...spec, inks: spec.kind === "pie" ? pie : inks }, { code: [...doc.getElementsByTagName("*")].find((y) => y.localName === "formatCode")?.textContent || "General", names: Array.from({ length: len }, (_, i) => cats[i] || String(i + 1)), series }, w / z, h / z)}</div>`;
      return `<span class="snope">A chart that can’t be shown here. It stays in the file.</span>`;
    }
    if (attr(data, "uri")?.endsWith("/diagram")) { const d = ctx.part.drawings?.[ctx.drawn++], t = d && deep(d.documentElement, "spTree"); if (t) return [...t.children].filter((x) => x.localName === "sp").map((x) => this.shape(x, ctx, { s: o.s })).join(""); }
    if (pic) { const u = ctx.picture(attr(deep(pic, "blipFill", "blip"), "embed")); if (u) return `<img src="${u}" alt="" draggable="false" style="width:100%;height:100%">`; }
    return `<span class="snope">Something that can’t be shown here. It stays in the file.</span>`;
  }
  table(tbl, w, h, ctx, box, o) {
    const pr = kid(tbl, "tblPr"), on = (k) => ["1", "true"].includes(attr(pr, k)), id = kid(pr, "tableStyleId")?.textContent || "", st = kids(this.tables?.documentElement, "tblStyle").find((x) => attr(x, "styleId") === id), cols = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => +attr(c, "w") / EMU), rows = kids(tbl, "tr"), all = cols.reduce((a, b) => a + b, 0) || 1;
    const accent = ctx.colors.accent1 || "4472C4", ACC = `<a:schemeClr val="accent1"/>`, none = id === "{2D5ABB26-0587-4C30-8999-92F81FD0307C}", grid = id === "{5940675A-B579-460E-94D1-54222C63F5DA}", tint = (v) => css(colorOf(make(this.doc, `<a:solidFill>${ACC.replace("/>", `><a:tint val="${v}"/></a:schemeClr>`)}</a:solidFill>`), ctx));
    box.cells = [];
    const parts = (r, c) => [on("firstRow") && r === 0 && "firstRow", on("lastRow") && r === rows.length - 1 && "lastRow", on("firstCol") && c === 0 && "firstCol", on("lastCol") && c === cols.length - 1 && "lastCol", on("bandRow") && (r - (on("firstRow") ? 1 : 0)) % 2 === 0 && !(on("firstRow") && r === 0) && "band1H", on("bandCol") && c % 2 === 0 && "band1V", "wholeTbl"].filter(Boolean);
    const line = (ln) => { const p = ln && fillKid(ln) && paint(fillKid(ln), ctx); return p ? p.none ? "0" : `${Math.max(1, (+attr(ln, "w") || 12700) / EMU)}px solid ${p.color || "#000"}` : null; };
    return `<table class="stable" style="width:${px(all)}px"><colgroup>${cols.map((c) => `<col style="width:${px(c)}px">`).join("")}</colgroup>${rows.map((tr, r) => `<tr style="height:${px((+attr(tr, "h") || 0) / EMU)}px">${kids(tr, "tc").map((tc, c) => {
      if (attr(tc, "hMerge") === "1" || attr(tc, "vMerge") === "1") return "";
      const tp = kid(tc, "tcPr"), ps = parts(r, c), own = fillKid(tp), sty = ps.map((k) => kid(st, k)).filter(Boolean), sf = sty.map((x) => { const y = kid(x, "tcStyle"), f = kid(y, "fill"); return f ? fillKid(f) : null; }).find(Boolean), tx = sty.map((x) => kid(x, "tcTxStyle")).filter(Boolean);
      let bg = own ? paint(own, ctx) : sf ? paint(sf, ctx) : { none: true }, color = css(colorOf(tx.find((x) => colorOf(x, ctx)), ctx)) || "", bold = tx.some((x) => attr(x, "b") === "on"), edge = "0";
      if (!st && !none) { const dark = ps.some((k) => /^(first|last)/.test(k)); if (!own && !grid) bg = { color: dark ? `#${accent}` : tint(ps.includes("band1H") ? 40000 : 20000) }; if (dark && !grid) { color = css([...["FF", "FF", "FF"].map((x) => parseInt(x, 16)), 1]); bold = true; } edge = grid ? "1px solid #000" : "1px solid #fff"; }
      const border = ["L", "R", "T", "B"].map((k) => { const name = { L: "left", R: "right", T: "top", B: "bottom" }[k], y = line(kid(tp, `ln${k}`)) ?? (st ? sty.map((x) => line(kid(deep(x, "tcStyle", "tcBdr", name) || deep(x, "tcStyle", "tcBdr", /L|R/.test(k) ? "insideV" : "insideH"), "ln"))).find((v) => v !== null && v !== undefined) : null) ?? edge; return `border-${name}:${y};`; }).join("");
      const body = kid(tc, "txBody"), src = { p: [], r: [] }, m = (k, d) => (+(attr(tp, k) ?? d)) / EMU, n = box.cells.push({ body, tc, tr, r, c, src, styles: [this.usual].filter(Boolean), color: color || undefined, text: { scale: 1, less: 0 } }) - 1;
      return `<td data-c="${n}"${attr(tc, "gridSpan") ? ` colspan="${attr(tc, "gridSpan")}"` : ""}${attr(tc, "rowSpan") ? ` rowspan="${attr(tc, "rowSpan")}"` : ""} style="${escape(`${paintCss(bg)}${border}padding:${px(m("marT", 45720))}px ${px(m("marR", 91440))}px ${px(m("marB", 45720))}px ${px(m("marL", 91440))}px;vertical-align:${{ ctr: "middle", b: "bottom" }[attr(tp, "anchor")] || "top"};${bold ? "font-weight:700;" : ""}`)}"><div class="sx">${body ? textHtml(body, box.cells[n].styles, ctx, { src, color: color || undefined }) : ""}</div></td>`;
    }).join("")}</tr>`).join("")}</table>`;
  }
  /** The text of one box or cell again, after its style was changed. */
  redraw(s, box) { box.src.p.length = box.src.r.length = 0; return textHtml(box.body, box.styles, this.ctx(s, s), { src: box.src, scale: box.text.scale, less: box.text.less, color: box.color, own: box.tc || !kid(box.body, "lstStyle") ? 0 : 1, field: (type, t) => (type === "slidenum" ? String(this.slides.indexOf(s) + 1) : t) }); }
  /** What the text at a place looks like, for the tools. */
  lookAt(s, box, r, p) { const defs = chain(p, box.styles).map((x) => kid(x, "defRPr")).filter(Boolean); return runCss(kid(r, "rPr") || kid(p, "endParaRPr"), defs, this.ctx(s, s)); }

  // ---------- text ----------
  /** Take over what was typed. `root` is the page element with the paragraphs of the box. */
  typed(s, box, root) {
    const doc = box.body.ownerDocument, A = NS.a, src = box.src, el = (n) => doc.createElementNS(A, `a:${n}`), copy = (e) => e && e.cloneNode(true), out = [];
    let last = null;
    const blocks = [], loose = [];
    for (const n of [...root.childNodes]) if (n.nodeType === 1 && /^(P|DIV)$/.test(n.tagName)) blocks.push(n); else if (n.nodeType === 3 && n.data || n.nodeType === 1) loose.push(n);
    if (loose.length || !blocks.length) blocks.push({ dataset: {}, childNodes: loose });
    for (const b of blocks) {
      const from = src.p[b.dataset.p] || last || src.p[0], p = from ? from.cloneNode(false) : el("p"), pr = copy(kid(from, "pPr")), first = [...from?.children || []].find((x) => x.localName === "r"), end = kid(from, "endParaRPr"), bits = [];
      let style = kid(first, "rPr") || end;
      const walk = (n, r) => {
        if (n.nodeType === 3) { const t = n.data.replace(/[\u200b\ufeff]/g, "").replace(/\r?\n/g, " "); if (t) { const l = bits.at(-1); if (l && l.t !== undefined && l.r === r) l.t += t; else bits.push({ t, r }); } return; }
        if (n.nodeType !== 1) return;
        const own = src.r[n.dataset?.r] || r;
        if (n.dataset?.f) return void bits.push({ fld: own });
        if (n.tagName === "BR") return void bits.push({ br: own, given: n.dataset.r !== undefined });
        for (const c of n.childNodes) walk(c, own);
      };
      for (const n of b.childNodes) walk(n, null);
      if (bits.at(-1)?.br !== undefined && !bits.at(-1).given) bits.pop(); // the page needs a last line break to show an empty line
      if (pr) p.append(pr);
      for (const x of bits) {
        if (x.fld) { p.append(copy(x.fld)); continue; }
        const st = kid(x.r || x.br, "rPr") || (x.r || x.br ? null : style), e = el(x.t === undefined ? "br" : "r");
        if (st) { style = st; const c = el("rPr"); for (const a of st.attributes) if (a.name !== "err" && a.name !== "dirty" && !a.name.startsWith("xmlns")) c.setAttributeNS(a.namespaceURI, a.name, a.value); for (const k of st.children) c.append(copy(k)); e.append(c); }
        if (x.t !== undefined) { const t = el("t"); t.textContent = x.t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""); e.append(t); }
        p.append(e);
      }
      if (end || !bits.length && style) { const c = el("endParaRPr"); for (const a of (end || style).attributes) if (!a.name.startsWith("xmlns")) c.setAttributeNS(a.namespaceURI, a.name, a.value); for (const k of (end || style).children) if (!/^hlink/.test(k.localName)) c.append(copy(k)); p.append(c); }
      out.push(p); last = from;
    }
    for (const p of kids(box.body, "p")) p.remove();
    box.body.append(...out);
    this.touch(s);
  }
  /** Write new text in a box. Each line is a paragraph, which keeps the style of the one that stood there. */
  setText(s, body, text) {
    const old = kids(body, "p"), A = NS.a, doc = body.ownerDocument;
    const lines = text.split("\n"), list = lines.map((t, i) => {
      const like = old[lines.length === old.length ? i : 0], p = like ? like.cloneNode(false) : doc.createElementNS(A, "a:p"), pr = kid(like, "pPr"), run = kids(like, "r")[0], rp = kid(run, "rPr") || kid(like, "endParaRPr");
      if (pr) p.append(pr.cloneNode(true));
      if (t) { const r = doc.createElementNS(A, "a:r"), x = doc.createElementNS(A, "a:t"); if (rp) { const c = doc.createElementNS(A, "a:rPr"); for (const a of rp.attributes) if (!a.name.startsWith("xmlns")) c.setAttributeNS(a.namespaceURI, a.name, a.value); for (const k of rp.children) if (!/^hlink/.test(k.localName)) c.append(k.cloneNode(true)); r.append(c); } x.textContent = t; r.append(x); p.append(r); }
      return p;
    });
    old.forEach((p) => p.remove());
    body.append(...list);
    this.touch(s);
  }
  /** Change the look of letters from..to of the paragraphs. ranges: [[paragraph, from, to]]. f gets each rPr. */
  format(s, body, ranges, f) {
    const A = NS.a, doc = body.ownerDocument, all = kids(body, "p"), rpr = (e, n = "rPr") => { let r = kid(e, n); if (!r) { r = doc.createElementNS(A, `a:${n}`); n === "rPr" ? e.prepend(r) : e.append(r); } return r; };
    for (const [i, from, to] of ranges) {
      const p = all[i]; let at = 0;
      if (!p) continue;
      for (const r of [...p.children]) {
        if (!["r", "br", "fld"].includes(r.localName)) continue;
        const t = kid(r, "t"), len = r.localName === "br" ? 1 : t?.textContent.length || 0, a = Math.max(from, at) - at, b = Math.min(to, at + len) - at;
        at += len;
        if (a >= b) continue;
        let e = r;
        if (r.localName === "r" && t) {
          const x = t.textContent, cut = (v) => { const c = r.cloneNode(true); kid(c, "t").textContent = v; return c; };
          if (a > 0) r.before(cut(x.slice(0, a)));
          if (b < len) r.after(cut(x.slice(b)));
          t.textContent = x.slice(a, b); e = r;
        }
        f(rpr(e));
      }
      if (from === 0 && to >= at) f(rpr(p, "endParaRPr"));
    }
    this.touch(s);
  }
  paragraphs(s, body, list, f) { const all = kids(body, "p"); for (const i of list) { const p = all[i]; if (!p) continue; let pr = kid(p, "pPr"); if (!pr) { pr = body.ownerDocument.createElementNS(NS.a, "a:pPr"); p.prepend(pr); } f(pr); } this.touch(s); }
  child(parent, t, order) { return place(parent, make(parent.ownerDocument, t), order); }

  // ---------- boxes ----------
  nextId(s) { let n = 1; for (const e of s.doc.getElementsByTagName("*")) if (e.localName === "cNvPr") n = Math.max(n, +attr(e, "id") || 0); return n + 1; }
  /** Put a box at another place or in another size (in pixels). */
  move(s, box, f) {
    const e = box.el;
    let x = box.kind === "graphicFrame" ? kid(e, "xfrm") : kid(kid(e, "spPr") || kid(e, "grpSpPr"), "xfrm");
    if (!x) { // it had its place from the layout
      const pr = kid(e, "spPr"); x = this.child(pr, `<a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm>`, SPPR);
    }
    const set = (n, a, b, v, w) => { const k = kid(x, n); k.setAttribute(a, v); k.setAttribute(b, w); };
    set("off", "x", "y", emu(f.x), emu(f.y));
    if (box.kind === "graphicFrame" && kid(deep(e, "graphic", "graphicData"), "tbl")) { // a table is as big as its columns and rows
      const t = deep(e, "graphic", "graphicData", "tbl"), kx = f.w / box.f.w, ky = f.h / box.f.h;
      if (Math.abs(kx - 1) > 0.001) for (const c of kids(kid(t, "tblGrid"), "gridCol")) c.setAttribute("w", Math.round(+attr(c, "w") * kx));
      if (Math.abs(ky - 1) > 0.001) for (const r of kids(t, "tr")) r.setAttribute("h", Math.round(+attr(r, "h") * ky));
    }
    set("ext", "cx", "cy", Math.max(0, emu(f.w)), Math.max(0, emu(f.h)));
    if (f.rot !== undefined) f.rot ? x.setAttribute("rot", Math.round(((f.rot % 360) + 360) % 360 * 60000)) : x.removeAttribute("rot");
    this.touch(s);
  }
  removeBox(s, e) {
    const id = attr(nameOf(e), "id"), all = [...s.doc.getElementsByTagName("*")];
    for (const t of all.filter((x) => x.localName === "spTgt" && attr(x, "spid") === id)) { // its animation goes with it
      let p = t; while (p && !(p.localName === "par" && attr(p.parentNode?.parentNode, "nodeType") === "mainSeq")) p = p.parentNode?.nodeType === 1 ? p.parentNode : null;
      const home = p?.parentNode; p?.remove();
      if (home && !home.children.length) kid(s.doc.documentElement, "timing")?.remove();
    }
    for (const b of all.filter((x) => /^bld/.test(x.localName) && attr(x, "spid") === id)) { const l = b.parentNode; b.remove(); if (l && !l.children.length) l.remove(); }
    e.remove(); this.touch(s);
  }
  addBox(s, xml) { const e = make(s.doc, xml), t = this.tree(s), ext = kid(t, "extLst"); ext ? ext.before(e) : t.append(e); this.touch(s); return e; }
  place(w, h, n) { const d = (n % 6) * 16; return `<a:off x="${emu((this.w - w) / 2 + d)}" y="${emu((this.h - h) / 2 + d)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/>`; }
  addText(s) { const id = this.nextId(s); return this.addBox(s, `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${this.place(this.w * 0.4, 48, id)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr><a:lstStyle/><a:p><a:endParaRPr lang="en-US" sz="2000"/></a:p></p:txBody></p:sp>`); }
  addShape(s, prst) {
    const id = this.nextId(s);
    if (prst === "line" || prst === "arrow") return this.addBox(s, `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm>${this.place(this.w * 0.3, 0, id)}</a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="28575"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill>${prst === "arrow" ? `<a:tailEnd type="triangle"/>` : ""}</a:ln></p:spPr></p:cxnSp>`);
    return this.addBox(s, `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${this.place(prst === "rightArrow" ? 220 : 200, prst === "rightArrow" ? 110 : prst === "ellipse" || prst === "star5" ? 200 : 130, id)}</a:xfrm><a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:endParaRPr lang="en-US" sz="2000"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:endParaRPr></a:p></p:txBody></p:sp>`);
  }
  async addPicture(s, bytes, end, w, h, about = "") {
    const name = this.pack.free(`ppt/media/image#.${end}`), id = this.nextId(s), k = Math.min(1, this.w * 0.6 / w, this.h * 0.7 / h);
    this.pack.put(name, bytes); await this.pack.kind(name, { png: "image/png", jpg: "image/jpeg", gif: "image/gif" }[end]);
    const rid = await this.link(s, "image", name);
    s.urls.set(rid, await this.pack.picture(name));
    const hole = kids(this.tree(s), "sp").find((x) => { const ph = phOf(x); return ph && ["pic", "obj"].includes(phType(ph)) && !plain(kid(x, "txBody")); });
    let spot = this.place(w * k, h * k, id);
    if (hole) { const f = this.frame(hole, this.parents(hole, s)), z = Math.min(f.w / w, f.h / h); spot = `<a:off x="${emu(f.x + (f.w - w * z) / 2)}" y="${emu(f.y + (f.h - h * z) / 2)}"/><a:ext cx="${emu(w * z)}" cy="${emu(h * z)}"/>`; hole.remove(); }
    return this.addBox(s, `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}" descr="${escape(about)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm>${spot}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
  }
  addTable(s, rows, cols, data) {
    const id = this.nextId(s), w = this.w * 0.84, cell = (t) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${t ? `<a:r><a:rPr lang="en-US"/><a:t>${escape(t)}</a:t></a:r>` : `<a:endParaRPr lang="en-US"/>`}</a:p></a:txBody><a:tcPr/></a:tc>`;
    return this.addBox(s, `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${this.place(w, rows * 40, 0)}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${`<a:gridCol w="${emu(w / cols)}"/>`.repeat(cols)}</a:tblGrid>${Array.from({ length: rows }, (_, r) => `<a:tr h="${emu(40)}">${Array.from({ length: cols }, (_, c) => cell(data?.[r]?.[c])).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
  }
  /** Change the rows and columns of a table: row, col, norow, nocol, at cell (r, c). */
  tableAct(s, box, what, r, c) {
    const t = deep(box.el, "graphic", "graphicData", "tbl"), rows = kids(t, "tr"), grid = kid(t, "tblGrid"), g = kids(grid, "gridCol"), clear = (e) => { for (const b of [...e.getElementsByTagNameNS(NS.a, "txBody")]) this.setText(s, b, ""); return e; }, fresh = (e) => { [...e.getElementsByTagNameNS(NS.a, "extLst")].forEach((x) => x.remove()); return e; };
    if ([...t.getElementsByTagNameNS(NS.a, "tc")].some((x) => ["gridSpan", "rowSpan", "hMerge", "vMerge"].some((k) => attr(x, k)))) return "This table has joined cells. Change its rows and columns in PowerPoint.";
    if (what === "row") rows[r].after(fresh(clear(rows[r].cloneNode(true))));
    else if (what === "norow") { if (rows.length < 2) return "The last row can’t be deleted. Delete the table instead."; rows[r].remove(); } else if (what === "nocol") { if (g.length < 2) return "The last column can’t be deleted. Delete the table instead."; const w = +attr(g[c], "w"); g[c].remove(); kids(grid, "gridCol").forEach((x) => x.setAttribute("w", Math.round(+attr(x, "w") + w / (g.length - 1)))); rows.forEach((x) => kids(x, "tc")[c].remove()); } else { const k = g.length / (g.length + 1); g[c].after(fresh(g[c].cloneNode(true))); kids(grid, "gridCol").forEach((x) => x.setAttribute("w", Math.round(+attr(x, "w") * k))); rows.forEach((x) => { const y = kids(x, "tc")[c]; y.after(clear(y.cloneNode(true))); }); }
    this.touch(s);
    return "";
  }
  async link(s, type, target, away) {
    const base = s.path.split("/").slice(0, -1), to = target.split("/"), rid = await this.pack.link(s.path, type, away ? target : [...base.map(() => "..").slice(0, base.length - (to[0] === base[0] ? 1 : 0)), ...(to[0] === base[0] ? to.slice(1) : to)].join("/"), away);
    s.rels.set(rid, { type, away: !!away, target });
    return rid;
  }
  setBack(s, color) {
    const c = kid(s.doc.documentElement, "cSld"); kid(c, "bg")?.remove();
    if (color) c.prepend(make(s.doc, `<p:bg><p:bgPr><a:solidFill>${color}</a:solidFill><a:effectLst/></p:bgPr></p:bg>`));
    this.touch(s);
  }
  setFill(s, box, color) { const pr = kid(box.el, "spPr"); if (!pr) return; for (const x of [...pr.children]) if (fillKid({ children: [x] })) x.remove(); this.child(pr, color ? `<a:solidFill>${color}</a:solidFill>` : "<a:noFill/>", SPPR); this.touch(s); }
  setLine(s, box, color) {
    const pr = kid(box.el, "spPr"); if (!pr) return;
    let ln = kid(pr, "ln"); if (!ln) ln = this.child(pr, `<a:ln w="19050"/>`, SPPR);
    fillKid(ln)?.remove(); ln.prepend(make(s.doc, color ? `<a:solidFill>${color}</a:solidFill>` : "<a:noFill/>")); this.touch(s);
  }
  setColors(c) { this.colors = { ...c }; }

  // ---------- slides ----------
  layouts() { return [...new Map(this.masters.flatMap((m) => m.layouts).map((l) => [l.path, l])).values()]; }
  /** A new slide of this layout, after slide i. */
  async addSlide(lay, i, texts = []) {
    const path = this.pack.free("ppt/slides/slide#.xml"); let id = 1;
    const boxes = kids(deep(lay.doc.documentElement, "cSld", "spTree"), "sp").filter((x) => phOf(x) && !SMALL.includes(phType(phOf(x)))).map((x) => { const ph = phOf(x); id++; return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escape(attr(nameOf(x), "name") || `Box ${id}`)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${[...ph.attributes].filter((a) => ["type", "idx", "orient", "sz"].includes(a.name)).map((a) => ` ${a.name}="${escape(a.value)}"`).join("")}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`; });
    this.pack.putXml(path, `<p:sld ${XMLNS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${boxes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    await this.link({ path, rels: new Map() }, "slideLayout", lay.path);
    const s = await this.enter(path, i), all = kids(this.tree(s), "sp"), head = all.find((x) => title(phType(phOf(x)))), rest = all.filter((x) => x !== head);
    if (texts[0] && head) this.setText(s, kid(head, "txBody"), texts[0]);
    texts.slice(1).forEach((t, k) => { if (t && rest[k]) this.setText(s, kid(rest[k], "txBody"), t); });
    return s;
  }
  async enter(path, i) {
    await this.pack.kind(path, `${TYPE}presentationml.slide+xml`);
    const s = await this.slide(path, null, null);
    await this.pictures(s);
    this.slides.splice(i + 1, 0, s);
    return s;
  }
  /** Copy a part that belongs to one slide only, such as a chart, with what hangs on it. */
  async twin(name) {
    const dot = name.lastIndexOf("."), copy = this.pack.free(`${name.slice(0, dot).replace(/\d+$/, "")}#${name.slice(dot)}`), types = await this.pack.xml("[Content_Types].xml"), type = [...types.documentElement.children].find((x) => attr(x, "PartName") === `/${name}`);
    const live = this.pack.docs.get(name);
    live ? this.pack.putXml(copy, string(live.doc)) : this.pack.put(copy, await this.pack.bytes(name));
    if (type) { await this.pack.kind(copy, attr(type, "ContentType")); }
    if (this.pack.has(this.pack.relsOf(name)) || this.pack.docs.has(this.pack.relsOf(name))) { const rels = parse(string(await this.pack.xml(this.pack.relsOf(name)))); await this.own(name, rels); this.pack.putXml(this.pack.relsOf(copy), string(rels)); }
    return copy;
  }
  async own(name, rels) {
    const known = await this.pack.rels(name);
    for (const r of [...rels.documentElement.children]) {
      const k = known.get(attr(r, "Id"));
      if (["notesSlide", "comments", "comment"].includes(k.type)) r.remove(); else if (/^(chart|diagram|package|themeOverride|chartStyle|chartColorStyle|chartUserShapes|oleObject|tags|vmlDrawing)/.test(k.type) && !k.away && this.pack.has(k.target)) r.setAttribute("Target", `/${await this.twin(k.target)}`);
    }
  }
  async copySlide(s) {
    const path = this.pack.free("ppt/slides/slide#.xml"), rels = parse(string(await this.pack.xml(this.pack.relsOf(s.path)))), i = this.slides.indexOf(s);
    await this.own(s.path, rels);
    this.pack.putXml(path, this.text(s));
    this.pack.putXml(this.pack.relsOf(path), string(rels));
    const n = await this.enter(path, i);
    n.note = s.note; n.noteSaved = "";
    return n;
  }

  // ---------- writing ----------
  async writeNote(s) {
    if (s.note === s.noteSaved) return;
    if (!s.notesPath) {
      const rels = await this.pack.rels(this.main);
      let nm = [...rels.values()].find((r) => r.type === "notesMaster")?.target;
      if (!nm) { // the page that notes are printed on, for files that had no notes yet
        nm = this.pack.free("ppt/notesMasters/notesMaster#.xml");
        const theme = this.pack.free("ppt/theme/theme#.xml"), box = (id, name, ph, x, y, w, h, t = "") => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${t ? "" : ` noRot="1" noChangeAspect="1"`}/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${t ? "" : `<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln>`}</p:spPr>${t}</p:sp>`;
        this.pack.put(theme, await this.pack.bytes(this.masters[0].themePath)); await this.pack.kind(theme, `${TYPE}theme+xml`);
        this.pack.putXml(nm, `<p:notesMaster ${XMLNS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${box(2, "Slide Image", `type="sldImg" idx="2"`, 685800, 1143000, 5486400, 3086100)}${box(3, "Notes", `type="body" sz="quarter" idx="3"`, 685800, 4400550, 5486400, 3600450, `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Notes</a:t></a:r></a:p></p:txBody>`)}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`);
        await this.pack.kind(nm, `${TYPE}presentationml.notesMaster+xml`);
        await this.link({ path: nm, rels: new Map() }, "theme", theme);
        const id = await this.link({ path: this.main, rels: new Map() }, "notesMaster", nm);
        kid(this.doc.documentElement, "sldMasterIdLst").after(make(this.doc, `<p:notesMasterIdLst><p:notesMasterId r:id="${id}"/></p:notesMasterIdLst>`));
        this.pack.touch(this.main);
      }
      s.notesPath = this.pack.free("ppt/notesSlides/notesSlide#.xml");
      this.pack.putXml(s.notesPath, `<p:notes ${XMLNS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`);
      await this.pack.kind(s.notesPath, `${TYPE}presentationml.notesSlide+xml`);
      await this.link({ path: s.notesPath, rels: new Map() }, "notesMaster", nm); await this.link({ path: s.notesPath, rels: new Map() }, "slide", s.path);
      await this.link(s, "notesSlide", s.notesPath);
    }
    const doc = await this.pack.xml(s.notesPath), body = kid(this.noteBox(doc), "txBody");
    if (!body) return;
    this.setText({}, body, s.note);
    this.pack.touch(s.notesPath);
    s.noteSaved = s.note;
  }
  /** Every part that can be reached from this one through links. */
  async reach(name, seen = new Set()) {
    for (const r of (await this.pack.rels(name)).values()) if (!r.away && !seen.has(r.target) && this.pack.has(r.target)) { seen.add(r.target); await this.reach(r.target, seen); }
    return seen;
  }
  /** Take deleted slides out of the file, with the charts and pictures that only they use. They are kept for undo. */
  async park(gone) {
    const theirs = new Set();
    for (const s of gone) { theirs.add(s.path); await this.reach(s.path, theirs); if (s.rid) { await this.pack.unlink(this.main, s.rid); s.rid = null; } s.parked = true; }
    const used = await this.reach("/"), types = await this.pack.xml("[Content_Types].xml");
    for (const n of theirs) {
      if (used.has(n)) continue;
      const type = attr([...types.documentElement.children].find((x) => attr(x, "PartName") === `/${n}`), "ContentType");
      for (const x of [n, this.pack.relsOf(n)]) if (this.pack.parts.has(x)) { this.stash.set(x, { part: this.pack.parts.get(x), doc: this.pack.docs.get(x), type: x === n ? type : null }); this.pack.drop(x); }
      if (type) await this.pack.unkind(n);
    }
  }
  async unpark(name) {
    for (const n of [name, this.pack.relsOf(name)]) { const x = this.stash.get(n); if (!x) continue; this.stash.delete(n); this.pack.parts.set(n, x.part); if (x.doc) this.pack.docs.set(n, x.doc); if (x.type) await this.pack.kind(n, x.type); }
    for (const r of (await this.pack.rels(name)).values()) if (!r.away && this.stash.has(r.target)) await this.unpark(r.target);
  }
  async write() {
    const root = this.doc.documentElement, live = new Set(this.slides);
    for (const s of this.slides) if (s.parked) { await this.unpark(s.path); s.parked = false; }
    for (const s of this.slides) { const t = this.text(s); if (t !== s.saved) { this.pack.docs.set(s.path, { doc: s.doc, dirty: true }); s.saved = t; } await this.writeNote(s); }
    if (this.order() !== this.orderSaved) {
      const gone = [...this.every].filter((s) => !live.has(s) && !s.parked), lost = new Set(gone.map((s) => s.path));
      for (const s of this.slides) for (const [id, r] of s.rels) if (r.type === "slide" && lost.has(r.target)) { for (const e of [...s.doc.getElementsByTagName("*")]) if (/^hlink/.test(e.localName) && e.getAttributeNS(R, "id") === id) e.remove(); await this.pack.unlink(s.path, id); s.rels.delete(id); this.pack.docs.set(s.path, { doc: s.doc, dirty: true }); s.now = null; s.saved = this.text(s); }
      if (gone.length) await this.park(gone);
      let list = kid(root, "sldIdLst"); if (!list) { list = make(this.doc, "<p:sldIdLst/>"); const after = kid(root, "handoutMasterIdLst") || kid(root, "notesMasterIdLst") || kid(root, "sldMasterIdLst"); after.after(list); }
      let next = Math.max(255, ...[...this.every].map((s) => +attr(s.item, "id") || 0)) + 1;
      for (const s of this.slides) {
        if (!s.rid) s.rid = await this.link({ path: this.main, rels: new Map() }, "slide", s.path);
        if (!s.item) s.item = make(this.doc, `<p:sldId id="${next++}"/>`);
        s.item.setAttributeNS(R, "r:id", s.rid);
      }
      list.replaceChildren(...this.slides.map((s) => s.item));
      const all = [...root.getElementsByTagName("*")], secs = all.filter((x) => x.localName === "section").map((x) => kid(x, "sldIdLst")).filter(Boolean), rids = new Set(this.slides.map((s) => s.rid));
      for (const l of all.filter((x) => x.localName === "sld" && x.parentNode.localName === "sldLst")) if (!rids.has(l.getAttributeNS(R, "id"))) l.remove();
      if (secs.length) { // sections name their slides: keep that in step with the order
        const home = new Map(secs.flatMap((l, i) => [...l.children].map((x) => [attr(x, "id"), i]))); let now = 0;
        const sorted = secs.map(() => []);
        for (const s of this.slides) { const id = attr(s.item, "id"); now = Math.max(now, home.get(id) ?? now); sorted[now].push(id); }
        secs.forEach((l, i) => { const e = l.namespaceURI, pre = l.prefix; l.replaceChildren(...sorted[i].map((id) => { const x = this.doc.createElementNS(e, `${pre}:sldId`); x.setAttribute("id", id); return x; })); });
      }
      this.pack.touch(this.main);
      this.orderSaved = this.order();
    }
    const c = JSON.stringify(this.colors);
    if (c !== this.colorsSaved) {
      for (const m of this.masters) if (m.themePath) { const doc = await this.pack.xml(m.themePath), sch = deep(doc.documentElement, "themeElements", "clrScheme"); for (const e of sch?.children || []) { const v = this.colors[e.localName]; if (v && v !== m.colors[e.localName]) e.replaceChildren(make(doc, `<a:srgbClr val="${v}"/>`)); } m.colors = { ...m.colors, ...this.colors }; this.pack.touch(m.themePath); }
      this.colorsSaved = c;
    }
  }

  // ---------- reading ----------
  /** The boxes with text of a slide, with a number that the AI can use. */
  words(s) {
    const out = [], look = (list) => { for (const e of list) { if (e.localName === "grpSp") look(e.children); else if (e.localName === "sp" && kid(e, "txBody")) { const ph = phOf(e); if (ph && SMALL.includes(phType(ph))) continue; out.push({ el: e, body: kid(e, "txBody"), kind: ph ? title(phType(ph)) ? "title" : "text" : "box", text: plain(kid(e, "txBody")) }); } else if (e.localName === "graphicFrame") { const t = deep(e, "graphic", "graphicData", "tbl"); for (const tr of kids(t, "tr")) for (const tc of kids(tr, "tc")) if (kid(tc, "txBody")) out.push({ el: e, body: kid(tc, "txBody"), kind: "cell", text: plain(kid(tc, "txBody")) }); } } };
    look(this.tree(s).children);
    return out;
  }
  titleOf(s) { const w = this.words(s); return ((w.find((x) => x.kind === "title" && x.text) || w.find((x) => x.text))?.text || "").replace(/\s+/g, " ").slice(0, 80); }
}
export { fontOf, phOf, phType, nameOf };
