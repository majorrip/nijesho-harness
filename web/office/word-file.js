// A Word document as a page that can be edited, and back. Everything that is not shown keeps its original XML: each
// paragraph, run and table remembers where it came from, and what was not touched is written back as it was.
import { kid, kids, deep, attr, place, escape, R } from "./package.js";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RPR = "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath".split(" ");
const PPR = "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange".split(" ");
const MARKS = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", blue: "#0000ff", red: "#ff0000", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0", black: "#000000" };
const val = (e, name) => attr(kid(e, name), "val");
const flag = (e, name) => { const k = kid(e, name); return k ? !["0", "false", "off", "none"].includes(attr(k, "val")) : null; };
const px = (twips) => Math.round(twips / 15 * 10) / 10;
const roman = (n) => [["m", 1000], ["cm", 900], ["d", 500], ["cd", 400], ["c", 100], ["xc", 90], ["l", 50], ["xl", 40], ["x", 10], ["ix", 9], ["v", 5], ["iv", 4], ["i", 1]].reduce((o, [s, v]) => { while (n >= v) { o += s; n -= v; } return o; }, "");
const letters = (n) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + (n - 1) % 26) + s; return s; };
const FORMATS = { lowerRoman: roman, upperRoman: (n) => roman(n).toUpperCase(), lowerLetter: letters, upperLetter: (n) => letters(n).toUpperCase(), decimalZero: (n) => String(n).padStart(2, "0"), none: () => "" };
const FALL = `"Anek Bangla", sans-serif`;
export const stamp = () => ({ by: "Nijesho", at: new Date().toISOString().slice(0, 19) + "Z" });

export class WordFile {
  constructor(pack) { Object.assign(this, { pack, P: [], S: [], R: [], X: [], T: [], main: "word/document.xml", notes: new Map(), nextId: 9000 + Math.floor(Math.random() * 1000) }); }

  async open() {
    const rels = await this.pack.rels("/");
    this.main = [...rels.values()].find((r) => r.type === "officeDocument")?.target || this.main;
    this.doc = await this.pack.xml(this.main);
    if (!this.doc) throw new Error("This file has no Word document in it.");
    this.links = await this.pack.rels(this.main);
    this.part = (type) => [...this.links.values()].find((r) => r.type === type)?.target;
    this.styles = new Map();
    const sx = this.part("styles") && await this.pack.xml(this.part("styles"));
    for (const s of sx ? kids(sx.documentElement, "style") : []) this.styles.set(attr(s, "styleId"), { id: attr(s, "styleId"), type: attr(s, "type"), name: val(s, "name") || "", based: val(s, "basedOn"), usual: attr(s, "default") === "1", rPr: kid(s, "rPr"), pPr: kid(s, "pPr"), tblPr: kid(s, "tblPr") });
    this.usual = [...this.styles.values()].find((s) => s.usual && s.type === "paragraph")?.id || "";
    const d = sx && kid(sx.documentElement, "docDefaults");
    this.base = { rPr: deep(d, "rPrDefault", "rPr"), pPr: deep(d, "pPrDefault", "pPr") };
    const th = this.part("theme") && await this.pack.xml(this.part("theme"));
    this.fonts = th ? Object.fromEntries(["major", "minor"].map((k) => [k, deep(th.documentElement, "themeElements", "fontScheme", `${k}Font`, "latin")?.getAttribute("typeface")])) : {};
    this.numbers = this.part("numbering") && await this.pack.xml(this.part("numbering"));
    const cx = this.part("comments") && await this.pack.xml(this.part("comments"));
    for (const c of cx ? kids(cx.documentElement, "comment") : []) this.notes.set(attr(c, "id"), { by: attr(c, "author") || "", text: [...c.getElementsByTagNameNS(W, "p")].map((p) => p.textContent).join("\n") });
    const fx = this.part("footnotes") && await this.pack.xml(this.part("footnotes"));
    this.foot = new Map((fx ? kids(fx.documentElement, "footnote") : []).map((f) => [attr(f, "id"), f.textContent.trim()]));
    this.pictures = new Map();
    for (const [id, r] of this.links) if (r.type === "image" && !r.away) this.pictures.set(id, await this.pack.picture(r.target));
    this.body = kid(this.doc.documentElement, "body");
    const size = deep(this.body, "sectPr", "pgSz"), mar = deep(this.body, "sectPr", "pgMar"), n = (e, k, d) => px(+(attr(e, k) || d));
    this.page = { w: n(size, "w", 11906), h: n(size, "h", 16838), left: n(mar, "left", 1440), right: n(mar, "right", 1440), top: n(mar, "top", 1440), bottom: n(mar, "bottom", 1440) };
    return this;
  }

  // ---------- looks ----------
  chain(id) { const out = []; for (let s = this.styles.get(id), n = 0; s && n < 12; s = this.styles.get(s.based), n++) out.unshift(s); return out; }
  runCss(r) {
    if (!r) return "";
    let css = "";
    const f = kid(r, "rFonts"), theme = attr(f, "asciiTheme") || attr(f, "hAnsiTheme"), font = theme ? this.fonts[theme.startsWith("major") ? "major" : "minor"] : attr(f, "ascii") || attr(f, "hAnsi") || attr(f, "cs"), cs = attr(f, "cs");
    if (font) css += `font-family:"${font.replace(/"/g, "")}",${cs && cs !== font ? `"${cs.replace(/"/g, "")}",` : ""}${FALL.replace(/"/g, "'")};`.replace(/"/g, "'");
    const sz = val(r, "sz"), color = val(r, "color"), hi = val(r, "highlight"), shade = attr(kid(r, "shd"), "fill"), gap = val(r, "spacing"), v = val(r, "vertAlign");
    if (+sz) css += `font-size:${+sz / 2}pt;`;
    if (/^[0-9a-f]{6}$/i.test(color)) css += `color:#${color};`;
    if (MARKS[hi]) css += `background-color:${MARKS[hi]};`; else if (/^[0-9a-f]{6}$/i.test(shade)) css += `background-color:#${shade};`;
    if (flag(r, "caps")) css += "text-transform:uppercase;";
    if (flag(r, "smallCaps")) css += "font-variant:small-caps;";
    if (flag(r, "vanish")) css += "display:none;";
    if (+gap) css += `letter-spacing:${+gap / 20}pt;`;
    if (v === "superscript" || v === "subscript") css += `vertical-align:${v.slice(0, 3) === "sup" ? "super" : "sub"};font-size:.7em;`;
    return css;
  }
  boldCss(r) { let css = ""; const b = flag(r, "b"), i = flag(r, "i"), u = val(r, "u"), s = flag(r, "strike"); if (b !== null) css += `font-weight:${b ? 700 : 400};`; if (i !== null) css += `font-style:${i ? "italic" : "normal"};`; if (u || s) css += `text-decoration:${u && u !== "none" ? "underline " : ""}${s ? "line-through" : ""};`; return css; }
  paraCss(p, indent = true) {
    if (!p) return "";
    let css = "";
    const jc = val(p, "jc"), sp = kid(p, "spacing"), ind = kid(p, "ind"), line = attr(sp, "line"), rule = attr(sp, "lineRule"), left = attr(ind, "left") ?? attr(ind, "start"), right = attr(ind, "right") ?? attr(ind, "end"), hang = attr(ind, "hanging"), first = attr(ind, "firstLine"), shade = attr(kid(p, "shd"), "fill");
    if (jc) css += `text-align:${{ both: "justify", distribute: "justify", end: "right", start: "left" }[jc] || jc};`;
    if (attr(sp, "before") !== null) css += `margin-top:${px(attr(sp, "before"))}px;`;
    if (attr(sp, "after") !== null) css += `margin-bottom:${px(attr(sp, "after"))}px;`;
    if (line) css += `line-height:${rule === "exact" || rule === "atLeast" ? `${px(line)}px` : Math.round(line / 240 * 1.22 * 100) / 100};`;
    if (indent && left) css += `margin-left:${px(left)}px;`;
    if (indent && right) css += `margin-right:${px(right)}px;`;
    if (indent && (hang || first)) css += `text-indent:${hang ? -px(hang) : px(first)}px;`;
    if (/^[0-9a-f]{6}$/i.test(shade)) css += `background-color:#${shade};`;
    const bdr = kid(p, "pBdr");
    for (const side of ["top", "bottom", "left", "right"]) { const b = kid(bdr, side); if (b && attr(b, "val") !== "nil" && attr(b, "val") !== "none") css += `border-${side}:${Math.max(1, Math.round((attr(b, "sz") || 4) / 6))}px solid ${/^[0-9a-f]{6}$/i.test(attr(b, "color")) ? `#${attr(b, "color")}` : "currentColor"};`; }
    return css;
  }
  /** The style sheet of the document, for the page element with this class. */
  css(top) {
    const one = (sel, r, p) => `${sel}{${this.paraCss(p)}${this.runCss(r)}${this.boldCss(r)}}`;
    let out = `${top} p{margin:0;min-height:1.2em}${one(top, this.base.rPr, null)}${one(`${top} p`, null, this.base.pPr)}`;
    for (const s of this.styles.values()) if (s.type === "paragraph") {
      const sel = `${top} p.${this.cls(s.id)}`;
      out += this.chain(s.id).map((x) => one(sel, x.rPr, x.pPr)).join("");
      if (this.chain(s.id).some((x) => flag(x.pPr, "contextualSpacing"))) out += `${sel}:has(+ .${this.cls(s.id)}){margin-bottom:0}${sel} + .${this.cls(s.id)}{margin-top:0}`;
    } else if (s.type === "character") out += this.chain(s.id).map((x) => `${top} .${this.cls(s.id)}{${this.runCss(x.rPr)}${this.boldCss(x.rPr)}}`).join("");
    else if (s.type === "table") out += this.chain(s.id).filter((x) => x.pPr).map((x) => one(`${top} .t${this.cls(s.id)} p.${this.cls("")}`, null, x.pPr)).join("");
    return out;
  }
  cls(id) { return `s-${(id || this.usual || "none").replace(/[^\w-]/g, (c) => `_${c.charCodeAt(0)}`)}`; }
  /** The id of a style by its English name, such as "heading 1". */
  styleOf(name) { const low = name.toLowerCase(); return low === "normal" ? this.usual : [...this.styles.values()].find((s) => s.type === "paragraph" && s.name.toLowerCase() === low)?.id || null; }

  // ---------- numbers and bullets ----------
  level(num, lvl) {
    const n = this.numbers && kids(this.numbers.documentElement, "num").find((x) => attr(x, "numId") === num), a = n && kids(this.numbers.documentElement, "abstractNum").find((x) => attr(x, "abstractNumId") === val(n, "abstractNumId"));
    if (!a) return null;
    const over = kids(n, "lvlOverride").find((x) => attr(x, "ilvl") === lvl), l = kid(over, "lvl") || kids(a, "lvl").find((x) => attr(x, "ilvl") === lvl);
    return l && { list: val(n, "abstractNumId"), format: val(l, "numFmt") || "decimal", text: val(l, "lvlText") ?? "", from: +(val(kid(over, "startOverride") ? over : null, "startOverride") ?? val(l, "start") ?? 1), pPr: kid(l, "pPr") };
  }
  /** Write the number or the bullet in front of every paragraph of a list. */
  label(root) {
    const count = {};
    for (const p of root.querySelectorAll("p[data-num]")) {
      const [num, lvl] = p.dataset.num.split(":"), l = this.level(num, lvl);
      if (!l) { p.dataset.n = "•"; continue; }
      const c = (count[l.list] ||= []);
      c[lvl] = c[lvl] === undefined ? l.from : c[lvl] + 1;
      c.length = Math.max(0, Math.min(8, Math.floor(+lvl) || 0)) + 1;
      const t = l.format === "bullet" ? ({ "\uf0b7": "•", "\uf0a7": "▪", o: "○", "\uf0d8": "➢", "\uf0fc": "✓", "\uf0a8": "◆" }[l.text] || (/[\ue000-\uf8ff]/.test(l.text) ? "•" : l.text || "•")) : l.text.replace(/%(\d)/g, (_, k) => { const f = this.level(num, String(k - 1)); return (FORMATS[f?.format] || String)(c[k - 1] ?? f?.from ?? 1); });
      if (p.dataset.n !== t) p.dataset.n = t;
    }
  }
  /** A list to use for new points: "bullet" or "decimal". */
  async listFor(format) {
    this.lists ||= {};
    if (this.lists[format]) return this.lists[format];
    if (!this.numbers) {
      this.pack.putXml("word/numbering.xml", `<w:numbering xmlns:w="${W}"/>`);
      this.numbers = await this.pack.xml("word/numbering.xml");
      await this.pack.link(this.main, "numbering", "numbering.xml");
      await this.pack.kind("word/numbering.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml");
      this.links = await this.pack.rels(this.main);
    }
    const root = this.numbers.documentElement, most = (n, k) => Math.max(0, ...kids(root, n).map((x) => +attr(x, k))) + 1, a = most("abstractNum", "abstractNumId"), n = most("num", "numId");
    const lvl = [...Array(9).keys()].map((i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format === "bullet" ? "bullet" : ["decimal", "lowerLetter", "lowerRoman"][i % 3]}"/><w:lvlText w:val="${format === "bullet" ? ["•", "○", "▪"][i % 3] : `%${i + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
    const x = new DOMParser().parseFromString(`<x xmlns:w="${W}"><w:abstractNum w:abstractNumId="${a}"><w:multiLevelType w:val="hybridMultilevel"/>${lvl}</w:abstractNum><w:num w:numId="${n}"><w:abstractNumId w:val="${a}"/></w:num></x>`, "application/xml").documentElement;
    root.insertBefore(this.numbers.importNode(x.children[0], true), kid(root, "num"));
    root.insertBefore(this.numbers.importNode(x.children[1], true), kid(root, "numIdMacAtCleanup"));
    this.pack.touch(this.part("numbering"));
    return (this.lists[format] = String(n));
  }

  // ---------- from the file to the page ----------
  keep(list, x) { list.push(x); return list.length - 1; }
  el(tag, o = {}, ...inside) { const e = document.createElement(tag); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") k === "css" ? e.style.cssText = v : k === "cls" ? e.className = v : k === "text" ? e.textContent = v : k.startsWith("data") ? e.dataset[k.slice(4).toLowerCase()] = v : e.setAttribute(k, v); e.append(...inside); return e; }
  render() { const out = document.createDocumentFragment(); this.open_ = new Set(); for (const n of this.body.children) if (n.localName !== "sectPr") out.append(this.block(n)); return out; }
  block(n) {
    if (n.localName === "p") return this.para(n);
    if (n.localName === "tbl") return this.table(n);
    if (n.localName === "sdt" || n.localName === "customXml") { // such as a table of contents: shown, and kept as it is
      const box = this.el("div", { cls: "keep", contenteditable: "false", dataX: this.keep(this.X, [n]) });
      for (const x of (kid(n, "sdtContent") || n).children) if (x.localName === "p" || x.localName === "tbl") box.append(this.block(x));
      box.querySelectorAll("[data-p]").forEach((x) => x.removeAttribute("data-p"));
      return box;
    }
    return this.el("div", { cls: "none", contenteditable: "false", dataX: this.keep(this.X, [n]) });
  }
  sign(p) { return `${p.dataset.s}|${p.dataset.num || ""}|${p.dataset.gone || ""}|${p.dataset.new || ""}|${p.dataset.brk || ""}|${p.style.cssText}|${p.innerHTML}`; }
  para(n) {
    const pPr = kid(n, "pPr"), s = val(pPr, "pStyle") || this.usual, st = this.chain(s).map((x) => kid(x.pPr, "numPr")).filter(Boolean).pop(), np = kid(pPr, "numPr"), num = val(np, "numId") ?? val(st, "numId"), lvl = val(np, "ilvl") ?? val(st, "ilvl") ?? "0", marks = kid(pPr, "rPr"), k = this.keep(this.P, n);
    const l = num && num !== "0" ? this.level(num, lvl) : null;
    const p = this.el("p", { cls: this.cls(s), dataP: k, dataS: s, dataNum: l ? `${num}:${lvl}` : "", css: (l ? this.paraCss(l.pPr) : "") + this.paraCss(pPr), dataNew: kid(marks, "ins") && this.who(kid(marks, "ins")), dataGone: kid(marks, "del") && this.who(kid(marks, "del")), dataBrk: flag(pPr, "pageBreakBefore") ? "1" : "" });
    this.inline([...n.children].filter((x) => x !== pPr), p);
    if (!p.childNodes.length || [...p.childNodes].every((x) => x.nodeType === 1 && x.classList.contains("none"))) p.append(document.createElement("br"));
    this.S[k] = this.sign(p);
    return p;
  }
  who(e) { return `${attr(e, "author") || "Someone"}|${attr(e, "date") || ""}`; }
  atom(nodes, cls, text) { return this.el("span", { cls, contenteditable: "false", dataX: this.keep(this.X, nodes), text }); }
  inline(list, to) {
    for (let i = 0; i < list.length; i++) {
      const n = list[i], t = n.localName;
      if (t === "r") {
        const f = attr(kid(n, "fldChar"), "fldCharType");
        if (f === "begin") { // a field such as the page number: from its start to its end
          const end = list.findIndex((x, q) => { if (q < i) return false; let d = 0; for (let y = i; y <= q; y++) for (const c of kids(list[y], "fldChar")) d += { begin: 1, end: -1 }[attr(c, "fldCharType")] || 0; return d === 0; });
          if (end > i) {
            const nodes = list.slice(i, end + 1), at = nodes.findIndex((x) => attr(kid(x, "fldChar"), "fldCharType") === "separate"), shown = nodes.slice(at < 0 ? nodes.length : at).map((x) => x.textContent).join("");
            to.append(this.atom(nodes, "field", shown || "…"));
            i = end;
            continue;
          }
        }
        this.run(n, to);
      } else if (t === "hyperlink") {
        const r = this.links.get(n.getAttributeNS(R, "id")), a = this.el("a", { dataX: this.keep(this.X, [n]), href: r?.away && /^(https?|mailto):/i.test(r.target) ? r.target : "#" });
        this.inline([...n.children], a);
        to.append(a);
      } else if (t === "ins" || t === "del") {
        const e = this.el(t, { dataWho: this.who(n) });
        this.inline([...n.children], e);
        to.append(e);
      } else if (t === "commentRangeStart") { this.open_.add(attr(n, "id")); to.append(this.atom([n], "none")); }
      else if (t === "commentRangeEnd") { this.open_.delete(attr(n, "id")); to.append(this.atom([n], "none")); }
      else if (t === "proofErr") continue;
      else if (t === "smartTag") this.inline([...n.children], to);
      else if (t === "sdt" || t === "fldSimple" || t === "moveTo" || t === "moveFrom" || t.startsWith("oMath")) to.append(this.atom([n], "field", n.textContent));
      else to.append(this.atom([n], "none"));
    }
  }
  run(n, to) {
    const rPr = kid(n, "rPr"), st = val(rPr, "rStyle"), css = this.runCss(rPr) + this.boldCss(rPr);
    const span = () => this.el("span", { dataR: this.keep(this.R, rPr), css, cls: [st && this.styles.has(st) ? this.cls(st) : "", this.open_.size ? "cm" : ""].join(" ").trim(), dataC: this.open_.size ? [...this.open_].pop() : "" });
    let s = null, text = "";
    const flush = () => { if (text) { (s ||= span()).append(text); text = ""; } if (s) { to.append(s); s = null; } };
    for (const x of n.children) {
      const t = x.localName;
      if (t === "t" || t === "delText") text += x.textContent;
      else if (t === "tab") text += "\t";
      else if (t === "noBreakHyphen") text += "\u2011";
      else if (t === "br" && attr(x, "type") !== "page" && attr(x, "type") !== "column" || t === "cr") { if (text) (s ||= span()).append(text); text = ""; (s ||= span()).append(document.createElement("br")); }
      else if (t === "rPr" || t === "lastRenderedPageBreak") continue;
      else {
        flush();
        const one = n.cloneNode(false);
        if (rPr) one.append(rPr.cloneNode(true));
        one.append(x.cloneNode(true));
        if (t === "br") to.append(this.atom([one], "pgbr"));
        else if (t === "footnoteReference" || t === "endnoteReference") to.append(Object.assign(this.atom([one], "fn", "*"), { title: this.foot.get(attr(x, "id")) || "" }));
        else if (t === "drawing" || t === "pict" || t === "object" || t === "AlternateContent") to.append(this.drawing(x, one));
        else to.append(this.atom([one], t === "sym" ? "field" : "none", t === "sym" ? "•" : ""));
      }
    }
    flush();
  }
  drawing(x, one) {
    const blip = [...x.getElementsByTagName("*")].find((e) => e.localName === "blip" || e.localName === "imagedata"), id = blip && (blip.getAttributeNS(R, "embed") || blip.getAttributeNS(R, "id")), src = this.pictures.get(id), ext = [...x.getElementsByTagName("*")].find((e) => e.localName === "extent" || e.localName === "ext" && e.hasAttribute("cx"));
    const box = this.atom([one], src ? "pic" : "field", src ? "" : (x.textContent.trim() || "[drawing]"));
    if (src) box.append(this.el("img", { src, alt: "", css: ext ? `width:${Math.round(ext.getAttribute("cx") / 9525)}px;` : "" }));
    return box;
  }
  table(n) {
    const tPr = kid(n, "tblPr"), st = val(tPr, "tblStyle"), looks = [tPr, ...this.chain(st).map((s) => s.tblPr)], lines = looks.some((l) => kids(kid(l, "tblBorders"), "insideH").concat(kids(kid(l, "tblBorders"), "top")).some((b) => !["nil", "none"].includes(attr(b, "val"))));
    const rows = kids(n, "tr"), t = this.el("table", { dataT: this.keep(this.T, n), cls: `${lines ? "lines" : ""}${this.styles.has(st) ? ` t${this.cls(st)}` : ""}`.trim() }), grid = kids(kid(n, "tblGrid"), "gridCol").map((g) => +attr(g, "w")), all = grid.reduce((a, b) => a + b, 0), b = document.createElement("tbody"), above = {};
    if (all) t.append(this.el("colgroup", {}, ...grid.map((g) => this.el("col", { css: `width:${Math.round(g / all * 1000) / 10}%` }))));
    for (const r of rows) {
      const tr = this.el("tr", { dataTr: this.keep(this.T, r), dataNew: kid(kid(r, "trPr"), "ins") && this.who(deep(r, "trPr", "ins")), dataGone: kid(kid(r, "trPr"), "del") && this.who(deep(r, "trPr", "del")) });
      let at = 0;
      for (const c of kids(r, "tc")) {
        const cPr = kid(c, "tcPr"), span = +(val(cPr, "gridSpan") || 1), m = kid(cPr, "vMerge"), more = m && attr(m, "val") !== "restart", fill = attr(kid(cPr, "shd"), "fill");
        const td = this.el("td", { dataTc: this.keep(this.T, c), colspan: span > 1 ? span : "", css: `${/^[0-9a-f]{6}$/i.test(fill) ? `background-color:#${fill};` : ""}${val(cPr, "vAlign") === "center" ? "vertical-align:middle;" : ""}` });
        for (const x of c.children) if (x !== cPr) td.append(this.block(x));
        if (more && above[at]) { td.hidden = true; above[at].rowSpan += 1; } else if (m) above[at] = td; else delete above[at];
        tr.append(td);
        at += span;
      }
      b.append(tr);
    }
    t.append(b);
    return t;
  }

  // ---------- from the page to the file ----------
  w(name, o = {}) { const e = this.doc.createElementNS(W, `w:${name}`); for (const [k, v] of Object.entries(o)) e.setAttributeNS(W, `w:${k}`, v); return e; }
  copy(x) { return this.doc.importNode(x, true); }
  track(name, who) { const [by, at] = who.split("|"); return this.w(name, { id: this.nextId++, author: by || "Nijesho", ...(at ? { date: at } : {}) }); }
  /** Put the page back into the document. `root` is the page element. */
  async write(root) {
    for (const a of root.querySelectorAll("a:not([data-x])")) { // links that are new
      const shell = this.w("hyperlink");
      shell.setAttributeNS(R, "r:id", await this.pack.link(this.main, "hyperlink", a.href, true));
      a.dataset.x = this.keep(this.X, [shell]);
    }
    const left = new Map();
    for (const p of root.querySelectorAll("p[data-p]")) left.set(p.dataset.p, (left.get(p.dataset.p) || 0) + 1);
    this.left = left;
    const sect = kid(this.body, "sectPr"), out = this.blocks(root);
    if (!out.length || out.at(-1).localName === "tbl") out.push(this.w("p")); // Word wants a paragraph at the end
    this.body.replaceChildren(...out, ...(sect ? [sect] : []));
    await this.tidyNotes();
    this.pack.touch(this.main);
  }
  blocks(root) {
    const out = [];
    let loose = null;
    for (const e of root.childNodes) {
      if (e.nodeType === 3 && !e.data.trim()) continue;
      if (e.nodeType === 1 && /^(P|H[1-6]|TABLE|DIV|UL|OL|BLOCKQUOTE)$/.test(e.tagName)) {
        loose = null;
        if (e.tagName === "TABLE") out.push(this.writeTable(e));
        else if (e.dataset.x !== undefined) out.push(...this.X[e.dataset.x].map((x) => this.copy(x)));
        else if (e.tagName === "P" || /^H/.test(e.tagName)) out.push(this.writePara(e));
        else if (e.querySelector("p,div,table,li")) out.push(...this.blocks(e));
        else out.push(this.writePara(e));
      } else { if (!loose) out.push(loose = this.w("p")); this.inside(e, loose, {}); }
    }
    return out;
  }
  writePara(e) {
    const k = e.dataset.p, src = k !== undefined ? this.P[k] : null, last = !src || (this.left.set(k, this.left.get(k) - 1), this.left.get(k) <= 0), whole = src && last && this.sign(e) === this.S[k];
    if (whole) return this.copy(src);
    const p = this.w("p"), old = kid(src, "pPr"), pPr = old ? this.copy(old) : this.w("pPr"), put = (name, o) => (o ? place(pPr, this.w(name, o), PPR) : kid(pPr, name)?.remove());
    if (!last) kid(pPr, "sectPr")?.remove();
    const s = e.dataset.s;
    if (s !== undefined && s !== (val(old, "pStyle") || this.usual)) put("pStyle", s && s !== this.usual ? { val: s } : null);
    const css = e.style, was = src ? new Set(this.S[k].split("|")[5].split(";").map((x) => x.trim())) : new Set(), fresh = (name) => css[name] && ![...was].some((x) => x.startsWith(`${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:`) && x.split(":")[1].trim() === css[name]);
    if (fresh("textAlign")) put("jc", { val: css.textAlign === "justify" ? "both" : css.textAlign });
    if (fresh("lineHeight") && +css.lineHeight) { const sp = kid(pPr, "spacing") || place(pPr, this.w("spacing"), PPR); sp.setAttributeNS(W, "w:line", Math.round(css.lineHeight / 1.22 * 240)); sp.setAttributeNS(W, "w:lineRule", "auto"); }
    if (fresh("marginBottom")) (kid(pPr, "spacing") || place(pPr, this.w("spacing"), PPR)).setAttributeNS(W, "w:after", Math.round(parseFloat(css.marginBottom) * 15));
    const num = e.dataset.num || "", before = kid(old, "numPr") ? `${val(kid(old, "numPr"), "numId")}:${val(kid(old, "numPr"), "ilvl") ?? "0"}` : "", byStyle = !kid(old, "numPr") && src && this.S[k].split("|")[1] === num;
    if (num !== before && !byStyle) {
      if (num) { const [id, l] = num.split(":"), n = this.w("numPr"); n.append(this.w("ilvl", { val: l }), this.w("numId", { val: id })); place(pPr, n, PPR); kid(pPr, "ind")?.remove(); }
      else { kid(pPr, "numPr")?.remove(); if (src && this.S[k].split("|")[1] && !before) { const n = this.w("numPr"); n.append(this.w("numId", { val: "0" })); place(pPr, n, PPR); } }
    } else if (fresh("marginLeft")) { place(pPr, this.w("ind", { left: Math.round(parseFloat(css.marginLeft) * 15) }), PPR); }
    put("pageBreakBefore", e.dataset.brk ? {} : null);
    const r = kid(pPr, "rPr");
    kid(r, "ins")?.remove(); kid(r, "del")?.remove();
    for (const [name, who] of [["ins", e.dataset.new], ["del", e.dataset.gone]]) if (who) (kid(pPr, "rPr") || place(pPr, this.w("rPr"), PPR)).prepend(this.track(name, who));
    if (r && !r.children.length) r.remove();
    if (pPr.children.length) p.append(pPr);
    for (const c of e.childNodes) this.inside(c, p, {});
    return p;
  }
  /** One piece of a paragraph. `c` holds what the elements around it say about its look. */
  inside(n, to, c) {
    if (n.nodeType === 3) return void (n.data && to.append(this.writeRun(n.data, c)));
    if (n.nodeType !== 1) return;
    const t = n.tagName;
    if (t === "BR") { // the last one only holds an empty line open
      if (n.nextSibling || n.parentNode.tagName !== "P" && n.parentNode.nextSibling || c.r !== undefined && this.hadBreak(n)) to.append(this.writeRun("\n", c));
      return;
    }
    if (t === "A" && n.dataset.x !== undefined) { const shell = this.doc.importNode(this.X[n.dataset.x][0], false); for (const x of n.childNodes) this.inside(x, shell, c); return void to.append(shell); }
    if (n.dataset.x !== undefined) return void to.append(...this.X[n.dataset.x].map((x) => { const y = this.copy(x); if (c.del) for (const z of y.getElementsByTagNameNS(W, "t")) z.replaceWith(Object.assign(this.w("delText"), { textContent: z.textContent })); return y; }));
    if (t === "INS" || t === "DEL") {
      const shell = this.track(t.toLowerCase(), n.dataset.who || "Nijesho|");
      for (const x of n.childNodes) this.inside(x, shell, { ...c, del: c.del || t === "DEL" });
      if (shell.children.length) to.append(shell);
      return;
    }
    const o = { ...c }, css = n.style;
    if (n.dataset.r !== undefined) { o.r = n.dataset.r; for (const k of ["color", "back", "size", "font", "up"]) delete o[k]; }
    const base = n.dataset.r !== undefined ? this.plain(n.dataset.r) : null, set = (k, prop) => { if (css[prop] && css[prop] !== base?.[prop]) o[k] = css[prop]; };
    set("color", "color"); set("back", "backgroundColor"); set("size", "fontSize"); set("font", "fontFamily");
    if (css.fontWeight) o.b = css.fontWeight === "bold" || +css.fontWeight >= 600;
    if (css.fontStyle) o.i = css.fontStyle === "italic";
    const line = css.textDecorationLine || css.textDecoration;
    if (line) { o.u = line.includes("underline") || !line.includes("none") && o.u; o.s = line.includes("line-through") || !line.includes("none") && o.s; }
    if (t === "B" || t === "STRONG") o.b = true;
    if (t === "I" || t === "EM") o.i = true;
    if (t === "U") o.u = true;
    if (t === "S" || t === "STRIKE") o.s = true;
    if (t === "SUP" || t === "SUB") o.up = t === "SUP" ? "superscript" : "subscript";
    if (t === "FONT") { if (n.color) o.color = n.color; if (n.face) o.font = n.face; }
    for (const x of n.childNodes) this.inside(x, to, o);
  }
  hadBreak(n) { return n.parentNode.dataset?.r !== undefined && n.parentNode.childNodes.length === 1; }
  plain(k) { const e = document.createElement("span"); e.style.cssText = this.runCss(this.R[k]); return e.style; }
  writeRun(text, c) {
    const r = this.w("r"), old = c.r !== undefined ? this.R[c.r] : null, rPr = old ? this.copy(old) : this.w("rPr"), put = (name, o) => place(rPr, this.w(name, o), RPR);
    const both = (k, names, had) => { if (c[k] === undefined && had === null || c[k] === had) return; for (const n of names) c[k] === undefined ? kid(rPr, n)?.remove() : put(n, c[k] ? {} : { val: "0" }); };
    both("b", ["b", "bCs"], flag(old, "b")); both("i", ["i", "iCs"], flag(old, "i"));
    const u = val(old, "u"), hadU = !!u && u !== "none", s = flag(old, "strike");
    if (!!c.u !== hadU) c.u ? put("u", { val: "single" }) : c.u === undefined && !hadU || put("u", { val: "none" });
    if (!!c.s !== !!s) c.s ? put("strike") : kid(rPr, "strike")?.remove();
    if (c.color) put("color", { val: hex(c.color) });
    if (c.back) { kid(rPr, "highlight")?.remove(); /transparent|rgba\(0, 0, 0, 0\)|initial/.test(c.back) ? kid(rPr, "shd")?.remove() : put("shd", { val: "clear", color: "auto", fill: hex(c.back) }); }
    if (c.size) { const pt = c.size.endsWith("pt") ? parseFloat(c.size) : c.size.endsWith("px") ? parseFloat(c.size) * 0.75 : 0; if (pt) { put("sz", { val: Math.round(pt * 2) }); put("szCs", { val: Math.round(pt * 2) }); } }
    if (c.font) { const f = c.font.split(",")[0].replace(/["']/g, "").trim(); put("rFonts", { ascii: f, hAnsi: f, cs: f }); }
    if (c.up) put("vertAlign", { val: c.up });
    if (rPr.children.length) r.append(rPr);
    for (const part of text.replace(/\u200b/g, "").split(/(\t|\n|\u2011)/)) {
      if (part === "\t") r.append(this.w("tab")); else if (part === "\n") r.append(this.w("br")); else if (part === "\u2011") r.append(this.w("noBreakHyphen"));
      else if (part) { const t = this.w(c.del ? "delText" : "t"); t.setAttribute("xml:space", "preserve"); t.textContent = part.replace(/\u00a0/g, " ").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""); r.append(t); }
    }
    return r;
  }
  writeTable(e) {
    const src = this.T[e.dataset.t], t = this.w("tbl"), rows = [...e.rows], wide = Math.max(1, ...rows.map((r) => [...r.cells].reduce((n, c) => n + c.colSpan, 0)));
    if (src) t.append(this.copy(kid(src, "tblPr") || this.w("tblPr")));
    else {
      const x = new DOMParser().parseFromString(`<w:tblPr xmlns:w="${W}"><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`).join("")}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr>`, "application/xml");
      t.append(this.copy(x.documentElement));
    }
    const grid = kid(src, "tblGrid"), same = grid && kids(grid, "gridCol").length === wide, each = Math.round((this.page.w - this.page.left - this.page.right) * 15 / wide);
    if (same) t.append(this.copy(grid)); else { const g = this.w("tblGrid"); for (let i = 0; i < wide; i++) g.append(this.w("gridCol", { w: each })); t.append(g); }
    for (const row of rows) {
      const old = this.T[row.dataset.tr], tr = this.w("tr"), tp = kid(old, "trPr") ? this.copy(kid(old, "trPr")) : this.w("trPr");
      kid(tp, "ins")?.remove(); kid(tp, "del")?.remove();
      const fresh = row.dataset.new || e.dataset.new, gone = row.dataset.gone || e.dataset.gone;
      if (fresh) tp.append(this.track("ins", fresh));
      if (gone) tp.append(this.track("del", gone));
      if (tp.children.length) tr.append(tp);
      for (const cell of row.cells) {
        const o = this.T[cell.dataset.tc], tc = this.w("tc"), cp = kid(o, "tcPr") ? this.copy(kid(o, "tcPr")) : this.w("tcPr", {});
        if (!same) { kid(cp, "tcW")?.remove(); cp.prepend(this.w("tcW", { w: each * cell.colSpan, type: "dxa" })); }
        tc.append(cp, ...this.blocks(cell));
        if (tc.lastElementChild.localName !== "p") tc.append(this.w("p"));
        tr.append(tc);
      }
      t.append(tr);
    }
    return t;
  }

  // ---------- comments, notes and pictures ----------
  async commentPart() {
    if (!this.part("comments")) {
      this.pack.putXml("word/comments.xml", `<w:comments xmlns:w="${W}"/>`);
      await this.pack.link(this.main, "comments", "comments.xml");
      await this.pack.kind("word/comments.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml");
      this.links = await this.pack.rels(this.main);
    }
    return this.pack.xml(this.part("comments"));
  }
  /** A new comment: gives the two marks and the sign that go into the text. */
  async comment(text, who) {
    const doc = await this.commentPart(), id = String(Math.max(-1, ...kids(doc.documentElement, "comment").map((c) => +attr(c, "id"))) + 1), { at } = stamp();
    const x = new DOMParser().parseFromString(`<w:comment xmlns:w="${W}" w:id="${id}" w:author="${escape(who)}" w:date="${at}" w:initials="${escape(who.slice(0, 1))}">${text.split("\n").map((t) => `<w:p><w:r><w:t xml:space="preserve">${escape(t)}</w:t></w:r></w:p>`).join("")}</w:comment>`, "application/xml");
    doc.documentElement.append(doc.importNode(x.documentElement, true));
    this.pack.touch(this.part("comments"));
    this.notes.set(id, { by: who, text });
    const sign = this.w("r");
    sign.append(this.w("commentReference", { id }));
    return { id, from: this.atom([this.w("commentRangeStart", { id })], "none"), to: this.atom([this.w("commentRangeEnd", { id })], "none"), sign: this.atom([sign], "none") };
  }
  idsOf(e) { return (this.X[e.dataset.x] || []).flatMap((x) => [x, ...x.getElementsByTagName("*")]).filter((x) => /^comment(RangeStart|RangeEnd|Reference)$/.test(x.localName)).map((x) => attr(x, "id")); }
  async tidyNotes() { // a comment without its place in the text would make Word complain
    if (!this.part("comments")) return;
    const doc = await this.pack.xml(this.part("comments")), used = new Set([...this.body.getElementsByTagNameNS(W, "commentReference")].map((x) => attr(x, "id")));
    for (const c of kids(doc.documentElement, "comment")) if (!used.has(attr(c, "id"))) { c.remove(); this.pack.touch(this.part("comments")); }
  }
  async footnote(text) {
    if (!this.part("footnotes")) {
      this.pack.putXml("word/footnotes.xml", `<w:footnotes xmlns:w="${W}"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote></w:footnotes>`);
      await this.pack.link(this.main, "footnotes", "footnotes.xml");
      await this.pack.kind("word/footnotes.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml");
      this.links = await this.pack.rels(this.main);
    }
    const name = this.part("footnotes"), doc = await this.pack.xml(name), id = Math.max(0, ...kids(doc.documentElement, "footnote").map((c) => +attr(c, "id"))) + 1, up = `<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>`;
    const x = new DOMParser().parseFromString(`<w:footnote xmlns:w="${W}" w:id="${id}"><w:p><w:r>${up}<w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${escape(text)}</w:t></w:r></w:p></w:footnote>`, "application/xml");
    doc.documentElement.append(doc.importNode(x.documentElement, true));
    this.pack.touch(name);
    const r = new DOMParser().parseFromString(`<w:r xmlns:w="${W}">${up}<w:footnoteReference w:id="${id}"/></w:r>`, "application/xml").documentElement;
    return Object.assign(this.atom([r], "fn", "*"), { title: text });
  }
  async image(bytes, end, w, h) {
    const name = this.pack.free(`word/media/image#.${end}`), id = await (async () => { this.pack.put(name, bytes); await this.pack.kind(name, end === "png" ? "image/png" : end === "gif" ? "image/gif" : "image/jpeg"); return this.pack.link(this.main, "image", name.slice(5)); })();
    const most = this.page.w - this.page.left - this.page.right, k = Math.min(1, most / w), cx = Math.round(w * k * 9525), cy = Math.round(h * k * 9525), n = this.nextId++, A = "http://schemas.openxmlformats.org/drawingml/2006/main", PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
    const x = `<w:r xmlns:w="${W}" xmlns:r="${R}"><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="${n}" name="Picture ${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    this.pictures.set(id, await this.pack.picture(name));
    const r = new DOMParser().parseFromString(x, "application/xml").documentElement;
    return this.drawing(kid(r, "drawing"), r);
  }
  /** The text of the header and the footer of the last section, and whether the page has a number. */
  async edges() {
    const sect = kid(this.body, "sectPr"), out = {};
    for (const k of ["header", "footer"]) { const ref = kids(sect, `${k}Reference`).find((x) => attr(x, "type") === "default"), name = ref && this.links.get(ref.getAttributeNS(R, "id"))?.target, doc = name && await this.pack.xml(name); out[k] = { name, doc, text: doc ? kids(doc.documentElement, "p").map((p) => [...p.getElementsByTagNameNS(W, "t")].map((t) => t.textContent).join("")).join("\n").trim() : "", page: !!doc && [...doc.getElementsByTagNameNS(W, "instrText"), ...doc.getElementsByTagNameNS(W, "fldSimple")].some((f) => /\bPAGE\b/.test(f.textContent + (attr(f, "instr") || ""))) }; }
    return out;
  }
  async setEdge(k, text, page) {
    let sect = kid(this.body, "sectPr");
    if (!sect) this.body.append(sect = this.w("sectPr"));
    const tag = k === "header" ? "hdr" : "ftr", now = (await this.edges())[k], name = now.name || this.pack.free(`word/${k}#.xml`), num = page ? `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>` : "";
    this.pack.putXml(name, `<w:${tag} xmlns:w="${W}">${text.split("\n").filter((t) => t || !page).map((t) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">${escape(t)}</w:t></w:r></w:p>`).join("")}${page ? `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${num}</w:p>` : ""}</w:${tag}>`);
    if (!now.name) {
      const ref = this.w(`${k}Reference`, { type: "default" });
      ref.setAttributeNS(R, "r:id", await this.pack.link(this.main, k, name.slice(5)));
      sect.prepend(ref);
      await this.pack.kind(name, `application/vnd.openxmlformats-officedocument.wordprocessingml.${k}+xml`);
      this.links = await this.pack.rels(this.main);
    }
    this.pack.touch(this.main);
  }
}
/** A colour of the page as Word writes it. */
export function hex(c) { const m = c.match(/\d+/g); return c.startsWith("#") ? c.slice(1).toUpperCase().padStart(6, "0") : c.startsWith("rgb") ? m.slice(0, 3).map((x) => (+x).toString(16).padStart(2, "0")).join("").toUpperCase() : (() => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; return x.fillStyle.slice(1).toUpperCase(); })(); }
