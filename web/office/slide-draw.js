// Draws the parts of a PowerPoint slide: colours of the theme, fills, lines, shapes and text with the styles that a box
// gets from its layout and the master. Sizes in the file are EMU; here everything is pixels of a 96 dpi page.
import { attr, deep, escape, kid, kids } from "./package.js";

export const EMU = 9525, NS = { a: "http://schemas.openxmlformats.org/drawingml/2006/main", p: "http://schemas.openxmlformats.org/presentationml/2006/main", r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships" };
const num = (e, name, d = 0) => { const v = attr(e, name); return v === null || v === "" || Number.isNaN(+v) ? d : +v; }, levelOf = (pr) => Math.max(0, Math.min(8, Math.floor(num(pr, "lvl")))), f1 = (n) => Math.round(n * 100) / 100;

// ---------- colours ----------
const NAMED = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080", orange: "FFA500", purple: "800080", navy: "000080", teal: "008080", silver: "C0C0C0", maroon: "800000", lime: "00FF00", cyan: "00FFFF", magenta: "FF00FF", pink: "FFC0CB", brown: "A52A2A", gold: "FFD700" };
const COLORS = ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"];
const toHsl = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const x = Math.max(r, g, b), n = Math.min(r, g, b), l = (x + n) / 2, d = x - n; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)); return [(x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6, s, l]; };
const toRgb = ([h, s, l]) => { const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h * 12) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return [f(0), f(8), f(4)]; };
const hold = (x) => Math.max(0, Math.min(1, x)), linear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }, curved = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** The colour inside an element such as solidFill, as [r, g, b, alpha], or null. ctx knows the theme; ph is the colour a style was asked with. */
export function colorOf(e, ctx, ph) {
  const c = e && (COLORS.includes(e.localName) ? e : [...e.children].find((x) => COLORS.includes(x.localName)));
  if (!c) return null;
  const val = attr(c, "val"), hex = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);
  let rgb, a = 1;
  if (c.localName === "srgbClr") rgb = hex(val || "000000");
  else if (c.localName === "sysClr") rgb = hex(attr(c, "lastClr") || (val === "window" ? "FFFFFF" : "000000"));
  else if (c.localName === "prstClr") rgb = hex(NAMED[val] || NAMED[(val || "").replace(/^(dk|dark|lt|light|med|medium)/, "").toLowerCase()] || "000000");
  else if (c.localName === "scrgbClr") rgb = ["r", "g", "b"].map((k) => curved(num(c, k) / 100000));
  else if (c.localName === "hslClr") rgb = toRgb([num(c, "hue") / 21600000, num(c, "sat") / 100000, num(c, "lum") / 100000]);
  else if (val === "phClr") { if (!ph) return null; rgb = ph.slice(0, 3); a = ph[3] ?? 1; } else { const t = ctx.colors[ctx.map[val] || val]; if (!t) return null; rgb = hex(t); }
  for (const m of c.children) {
    const v = num(m, "val") / 100000, k = m.localName;
    if (k === "alpha") a = v; else if (k === "alphaMod") a *= v;
    else if (k === "tint") rgb = rgb.map((x) => curved(1 - (1 - linear(x)) * v)); else if (k === "shade") rgb = rgb.map((x) => curved(linear(x) * v));
    else if (/^(lum|sat|hue)(Mod|Off)?$/.test(k)) { const h = toHsl(rgb), i = { hue: 0, sat: 1, lum: 2 }[k.slice(0, 3)]; if (k === "hueOff") h[0] = (h[0] + num(m, "val") / 21600000 + 1) % 1; else h[i] = k.endsWith("Mod") ? h[i] * v : k.endsWith("Off") ? h[i] + v : v; h[1] = hold(h[1]); h[2] = hold(h[2]); rgb = toRgb(h); } else if (k === "inv") rgb = rgb.map((x) => 255 - x); else if (k === "gray") { const y = 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]; rgb = [y, y, y]; }
  }
  return [...rgb.map((x) => Math.max(0, Math.min(255, Math.round(x)))), a];
}
export const css = (c) => (c ? c[3] < 1 ? `rgba(${c.slice(0, 3).join(",")},${f1(c[3])})` : `#${c.slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join("")}` : "");
const FILLS = ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
export const fillKid = (e) => [...e?.children || []].find((x) => FILLS.includes(x.localName)) || null;
/** A fill as {none} | {color} | {stops, angle, path} | {image, crop}. */
export function paint(e, ctx, ph) {
  if (!e || e.localName === "noFill") return { none: true };
  if (e.localName === "solidFill") { const c = colorOf(e, ctx, ph); return c ? { color: css(c) } : { none: true }; }
  if (e.localName === "gradFill") { const stops = kids(kid(e, "gsLst"), "gs").map((g) => [num(g, "pos") / 1000, css(colorOf(g, ctx, ph))]).filter((x) => x[1]).sort((a, b) => a[0] - b[0]); return stops.length ? { stops, angle: num(kid(e, "lin"), "ang") / 60000, path: !!kid(e, "path") } : { none: true }; }
  if (e.localName === "blipFill") { const u = ctx.picture(attr(kid(e, "blip"), "embed")); return u ? { image: u, tile: !!kid(e, "tile") } : { none: true }; }
  if (e.localName === "pattFill") return { color: css(colorOf(kid(e, "fgClr"), ctx, ph) || [128, 128, 128, 1]) };
  if (e.localName === "grpFill") return ctx.group || { none: true };
  return { none: true };
}
export const paintCss = (p) => (p.none ? "" : p.color ? `background:${p.color};` : p.stops ? `background:${p.path ? "radial-gradient(circle," : `linear-gradient(${p.angle + 90}deg,`}${p.stops.map(([at, c]) => `${c} ${f1(at)}%`).join(",")});` : `background:url("${p.image}") ${p.tile ? "" : "center/100% 100%"};`);

// ---------- shapes ----------
/** The outline of a ready-made shape. Shapes that are not known are drawn as a box. */
export function outline(name, w, h, adj) {
  const m = Math.min(w, h), A = (i, d) => (adj[i] ?? d) / 100000, poly = (...p) => `M${p.map(([x, y]) => `${f1(x * w)} ${f1(y * h)}`).join("L")}Z`, px = (...p) => `M${p.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L")}Z`;
  const star = (n, inner) => px(...Array.from({ length: n * 2 }, (_, i) => { const t = (i / n - 0.5) * Math.PI, r = i % 2 ? inner : 1; return [w / 2 + (w / 2) * r * Math.cos(t), h / 2 + (h / 2) * r * Math.sin(t)]; }));
  const round = (r, c = [1, 1, 1, 1]) => { const q = c.map((x) => x * r); return `M${q[0]} 0L${w - q[1]} 0Q${w} 0 ${w} ${q[1]}L${w} ${h - q[2]}Q${w} ${h} ${w - q[2]} ${h}L${q[3]} ${h}Q0 ${h} 0 ${h - q[3]}L0 ${q[0]}Q0 0 ${q[0]} 0Z`; };
  const oval = `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`;
  const arrow = (len, wide, a, b) => { const y1 = (wide * (1 - a)) / 2, y2 = (wide * (1 + a)) / 2; return [[0, y1], [len - b, y1], [len - b, 0], [len, wide / 2], [len - b, wide], [len - b, y2], [0, y2]]; };
  const at = (deg) => [w / 2 + (w / 2) * Math.cos(deg * Math.PI / 180), h / 2 + (h / 2) * Math.sin(deg * Math.PI / 180)], turn = (a, b, d) => { const v = (adj[a] ?? b) / 60000; return Number.isFinite(v) ? v : d; };
  switch (name) {
    case "roundRect": case "flowChartAlternateProcess": return round(m * Math.min(0.5, A(0, 16667)));
    case "round1Rect": return round(m * Math.min(0.5, A(0, 16667)), [0, 1, 0, 0]);
    case "round2SameRect": return round(m * Math.min(0.5, A(0, 16667)), [1, 1, 0, 0]);
    case "round2DiagRect": return round(m * Math.min(0.5, A(0, 16667)), [1, 0, 1, 0]);
    case "snip1Rect": { const d = m * A(0, 16667); return px([0, 0], [w - d, 0], [w, d], [w, h], [0, h]); }
    case "snip2SameRect": { const d = m * A(0, 16667); return px([d, 0], [w - d, 0], [w, d], [w, h], [0, h], [0, d]); }
    case "ellipse": case "flowChartConnector": return oval;
    case "flowChartTerminator": return round(m / 2);
    case "triangle": case "flowChartExtract": return poly([A(0, 50000), 0], [1, 1], [0, 1]);
    case "flowChartMerge": return poly([0, 0], [1, 0], [0.5, 1]);
    case "rtTriangle": return poly([0, 0], [1, 1], [0, 1]);
    case "diamond": case "flowChartDecision": return poly([0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]);
    case "parallelogram": case "flowChartInputOutput": { const d = m * A(0, 25000); return px([d, 0], [w, 0], [w - d, h], [0, h]); }
    case "trapezoid": { const d = m * A(0, 25000); return px([d, 0], [w - d, 0], [w, h], [0, h]); }
    case "hexagon": case "flowChartPreparation": { const d = m * A(0, 25000); return px([d, 0], [w - d, 0], [w, h / 2], [w - d, h], [d, h], [0, h / 2]); }
    case "octagon": { const d = m * A(0, 29289); return px([d, 0], [w - d, 0], [w, d], [w, h - d], [w - d, h], [d, h], [0, h - d], [0, d]); }
    case "pentagon": return poly([0.5, 0], [1, 0.382], [0.809, 1], [0.191, 1], [0, 0.382]);
    case "homePlate": { const d = m * A(0, 50000); return px([0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]); }
    case "chevron": { const d = m * A(0, 50000); return px([0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]); }
    case "rightArrow": return px(...arrow(w, h, A(0, 50000), m * A(1, 50000)));
    case "leftArrow": return px(...arrow(w, h, A(0, 50000), m * A(1, 50000)).map(([x, y]) => [w - x, y]));
    case "downArrow": return px(...arrow(h, w, A(0, 50000), m * A(1, 50000)).map(([x, y]) => [y, x]));
    case "upArrow": return px(...arrow(h, w, A(0, 50000), m * A(1, 50000)).map(([x, y]) => [y, h - x]));
    case "leftRightArrow": { const a = A(0, 50000), b = m * A(1, 50000), y1 = (h * (1 - a)) / 2, y2 = (h * (1 + a)) / 2; return px([0, h / 2], [b, 0], [b, y1], [w - b, y1], [w - b, 0], [w, h / 2], [w - b, h], [w - b, y2], [b, y2], [b, h]); }
    case "plus": case "mathPlus": { const d = name === "plus" ? m * A(0, 25000) : m * 0.38; return px([d, 0], [w - d, 0], [w - d, d], [w, d], [w, h - d], [w - d, h - d], [w - d, h], [d, h], [d, h - d], [0, h - d], [0, d], [d, d]); }
    case "star4": return star(4, A(0, 12500) * 2); case "star5": return star(5, 0.382); case "star6": return star(6, 0.577); case "star8": return star(8, A(0, 37500) * 2); case "star10": return star(10, 0.85); case "star12": return star(12, A(0, 37500) * 2);
    case "donut": { const d = m * A(0, 25000), a = w / 2 - d, b = h / 2 - d; return `${oval}M${d} ${h / 2}A${a} ${b} 0 1 0 ${w - d} ${h / 2}A${a} ${b} 0 1 0 ${d} ${h / 2}Z`; }
    case "frame": { const d = m * A(0, 12500); return `${px([0, 0], [w, 0], [w, h], [0, h])}${px([d, d], [d, h - d], [w - d, h - d], [w - d, d])}`; }
    case "pie": case "arc": case "chord": { const a = turn(0, name === "arc" ? 16200000 : 0, 0), b = turn(1, name === "arc" ? 0 : 16200000, 270), big = ((b - a + 360) % 360) > 180 ? 1 : 0, p = at(a), q = at(b); return `M${p.map(f1).join(" ")}A${w / 2} ${h / 2} 0 ${big} 1 ${q.map(f1).join(" ")}${name === "pie" ? `L${w / 2} ${h / 2}Z` : name === "chord" ? "Z" : ""}`; }
    case "wedgeRectCallout": case "wedgeRoundRectCallout": case "wedgeEllipseCallout": { const x = w / 2 + w * A(0, -20833), y = h / 2 + h * A(1, 62500), s = m * 0.12; return `${name === "wedgeRectCallout" ? px([0, 0], [w, 0], [w, h], [0, h]) : name === "wedgeEllipseCallout" ? oval : round(m * 0.166)}${Math.abs(y - h / 2) / h > Math.abs(x - w / 2) / w ? px([w * (x < w / 2 ? 0.2 : 0.62), h / 2], [w * (x < w / 2 ? 0.2 : 0.62) + s * 2, h / 2], [x, y]) : px([w / 2, h / 2 - s], [w / 2, h / 2 + s], [x, y])}`; }
    case "can": case "flowChartMagneticDisk": { const d = m * A(0, 25000) / 2; return `M0 ${d}A${w / 2} ${d} 0 0 1 ${w} ${d}L${w} ${h - d}A${w / 2} ${d} 0 0 1 0 ${h - d}ZM0 ${d}A${w / 2} ${d} 0 0 0 ${w} ${d}`; }
    case "heart": return `M${w / 2} ${h / 4}C${w * 0.7} ${-h / 3} ${w * 1.5} ${h / 4} ${w / 2} ${h}C${-w / 2} ${h / 4} ${w * 0.3} ${-h / 3} ${w / 2} ${h / 4}Z`;
    case "flowChartDocument": return `M0 0L${w} 0L${w} ${h * 0.8}C${w / 2} ${h * 0.8} ${w / 2} ${h * 1.1} 0 ${h * 0.93}Z`;
    case "line": case "straightConnector1": return `M0 0L${w} ${h}`;
    case "bentConnector2": return `M0 0L${w} 0L${w} ${h}`;
    case "bentConnector3": { const x = w * A(0, 50000); return `M0 0L${x} 0L${x} ${h}L${w} ${h}`; }
    case "curvedConnector3": { const x = w * A(0, 50000); return `M0 0C${x} 0 ${x} ${h} ${w} ${h}`; }
    case "leftBracket": return `M${w} 0Q0 0 0 ${m * 0.08}L0 ${h - m * 0.08}Q0 ${h} ${w} ${h}`; case "rightBracket": return `M0 0Q${w} 0 ${w} ${m * 0.08}L${w} ${h - m * 0.08}Q${w} ${h} 0 ${h}`;
    case "leftBrace": return `M${w} 0Q${w / 2} 0 ${w / 2} ${w / 2}L${w / 2} ${h / 2 - w / 2}Q${w / 2} ${h / 2} 0 ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h / 2 + w / 2}L${w / 2} ${h - w / 2}Q${w / 2} ${h} ${w} ${h}`;
    case "rightBrace": return `M0 0Q${w / 2} 0 ${w / 2} ${w / 2}L${w / 2} ${h / 2 - w / 2}Q${w / 2} ${h / 2} ${w} ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h / 2 + w / 2}L${w / 2} ${h - w / 2}Q${w / 2} ${h} 0 ${h}`;
    default: return `M0 0L${w} 0L${w} ${h}L0 ${h}Z`;
  }
}
const OPEN = /^(line|straightConnector1|bentConnector\d|curvedConnector\d|arc|left(Bracket|Brace)|right(Bracket|Brace))$/;
/** A shape that somebody drew by hand. Points with a formula are left out, which is rare in real files. */
function freehand(e, w, h) {
  let out = "";
  for (const p of kids(kid(e, "pathLst"), "path")) {
    const sx = num(p, "w") ? w / num(p, "w") : 1 / EMU, sy = num(p, "h") ? h / num(p, "h") : 1 / EMU, pt = (q) => [num(q, "x") * sx, num(q, "y") * sy], all = (c) => kids(c, "pt").map((q) => pt(q).map(f1).join(" ")).join(" ");
    let now = [0, 0];
    for (const c of p.children) {
      if (c.localName === "arcTo") {
        const rx = num(c, "wR") * sx, ry = num(c, "hR") * sy, a = num(c, "stAng") / 60000 * Math.PI / 180, s = num(c, "swAng") / 60000 * Math.PI / 180, cx = now[0] - rx * Math.cos(a), cy = now[1] - ry * Math.sin(a), steps = Math.max(1, Math.ceil(Math.abs(s) / 1.5));
        for (let i = 1; i <= steps; i++) { now = [cx + rx * Math.cos(a + s * i / steps), cy + ry * Math.sin(a + s * i / steps)]; out += `A${f1(rx)} ${f1(ry)} 0 0 ${s > 0 ? 1 : 0} ${now.map(f1).join(" ")}`; }
        continue;
      }
      const sign = { moveTo: "M", lnTo: "L", cubicBezTo: "C", quadBezTo: "Q", close: "Z" }[c.localName];
      if (!sign) continue;
      const list = all(c); out += sign + list;
      const last = kids(c, "pt").at(-1); if (last) now = pt(last);
    }
  }
  return out && !out.includes("NaN") ? out : null;
}
let count = 0;
/** The SVG of a shape: its fill, its line and the ends of the line. */
export function shapeSvg(sp, w, h, ctx) {
  const pr = kid(sp, "spPr"), style = kid(sp, "style"), prst = kid(pr, "prstGeom"), cust = kid(pr, "custGeom"), name = attr(prst, "prst") || "rect", adj = kids(kid(prst, "avLst"), "gd").map((g) => +(attr(g, "fmla") || "").replace("val ", ""));
  const ref = (n) => { const r = kid(style, n); return r && { i: num(r, "idx"), c: colorOf(r, ctx) }; }, own = fillKid(pr) || (ctx.fillFrom || []).map(fillKid).find(Boolean), fr = ref("fillRef");
  let fill = own ? paint(own, ctx) : fr?.i ? paint(ctx.theme.fills[(fr.i > 1000 ? fr.i - 1001 : fr.i - 1)] || null, ctx, fr.c) : { none: true };
  if (fr?.i > 0 && fill.none && !own && fr.c) fill = { color: css(fr.c) };
  const ln = kid(pr, "ln") || (ctx.fillFrom || []).map((x) => kid(x, "ln")).find(Boolean), lr = ref("lnRef"), base = lr?.i ? ctx.theme.lines[lr.i - 1] : null, lf = fillKid(ln) || fillKid(base), stroke = lf ? paint(lf, ctx, lr?.c) : { none: true };
  const width = num(ln, "w", num(base, "w", 9525)) / EMU, dash = attr(kid(ln, "prstDash") || kid(base, "prstDash"), "val"), d = cust ? freehand(cust, w, h) || outline("rect", w, h, []) : outline(name, w, h, adj);
  const color = stroke.color || stroke.stops?.[0]?.[1] || "", id = `s${++count}`, open = !cust && OPEN.test(name);
  let defs = "", ink = "none";
  if (!open && !fill.none) {
    if (fill.color) ink = fill.color;
    else if (fill.stops) { const t = fill.angle * Math.PI / 180, x = Math.cos(t) / 2, y = Math.sin(t) / 2; defs += `<${fill.path ? "radialGradient" : "linearGradient"} id="${id}g"${fill.path ? "" : ` x1="${f1(0.5 - x)}" y1="${f1(0.5 - y)}" x2="${f1(0.5 + x)}" y2="${f1(0.5 + y)}"`}>${fill.stops.map(([at, c]) => `<stop offset="${f1(at)}%" stop-color="${c}"/>`).join("")}</${fill.path ? "radialGradient" : "linearGradient"}>`; ink = `url(#${id}g)`; } else if (fill.image) { defs += `<pattern id="${id}p" width="1" height="1"><image href="${fill.image}" width="${f1(w)}" height="${f1(h)}" preserveAspectRatio="none"/></pattern>`; ink = `url(#${id}p)`; }
  }
  const end = (n) => { const e = kid(ln, n), t = attr(e, "type"); if (!e || !t || t === "none" || !color) return ""; const s = { sm: 2.2, lg: 5 }[attr(e, "len")] || 3.2; defs += `<marker id="${id}${n}" viewBox="0 0 10 10" refX="${t === "oval" || t === "diamond" ? 5 : 9}" refY="5" markerWidth="${s}" markerHeight="${s}" orient="auto-start-reverse">${t === "oval" ? `<circle cx="5" cy="5" r="5" fill="${color}"/>` : t === "diamond" ? `<path d="M5 0L10 5L5 10L0 5Z" fill="${color}"/>` : t === "arrow" ? `<path d="M1 1L9 5L1 9" fill="none" stroke="${color}" stroke-width="2"/>` : `<path d="M0 0L10 5L0 10Z" fill="${color}"/>`}</marker>`; return ` marker-${n === "headEnd" ? "start" : "end"}="url(#${id}${n})"`; };
  const ends = end("headEnd") + end("tailEnd"), sh = kid(kid(pr, "effectLst"), "outerShdw");
  if (ink === "none" && !color) return "";
  const unit = Math.max(1, width), dashes = { dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dot: [1, 3], sysDot: [1, 1], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3] }[dash];
  const away = sh && `filter:drop-shadow(${f1(Math.cos(num(sh, "dir") / 60000 * Math.PI / 180) * num(sh, "dist") / EMU)}px ${f1(Math.sin(num(sh, "dir") / 60000 * Math.PI / 180) * num(sh, "dist") / EMU)}px ${f1(num(sh, "blurRad") / EMU / 2)}px ${css(colorOf(sh, ctx)) || "#0006"})`;
  return `<svg class="shape" width="${f1(w)}" height="${f1(h)}" aria-hidden="true"${away ? ` style="${away}"` : ""}>${defs ? `<defs>${defs}</defs>` : ""}<path d="${d}" fill="${ink}" fill-rule="evenodd"${color ? ` stroke="${color}" stroke-width="${f1(width)}"${dashes ? ` stroke-dasharray="${dashes.map((x) => f1(x * unit)).join(" ")}"` : ""} stroke-linejoin="round"${ends}` : ""}/></svg>`;
}

// ---------- text ----------
const lvl = (e, n) => kid(e, `lvl${n + 1}pPr`), PT = 96 / 72;
const count26 = (n) => { let s = ""; while (n > 0) { n--; s = String.fromCharCode(97 + n % 26) + s; n = Math.floor(n / 26); } return s; }, roman = (n) => [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]].reduce((s, [v, t]) => { while (n >= v) { s += t; n -= v; } return s; }, "");
const numbered = (type, n) => { const t = /^alphaLc/.test(type) ? count26(n) : /^alphaUc/.test(type) ? count26(n).toUpperCase() : /^romanLc/.test(type) ? roman(n) : /^romanUc/.test(type) ? roman(n).toUpperCase() : String(n); return /ParenBoth$/.test(type) ? `(${t})` : /ParenR$/.test(type) ? `${t})` : /Plain$/.test(type) ? t : `${t}.`; };
/** Signs of the Wingdings font, which is not on every PC. */
const WING = { "\u00a7": "▪", "\uf0a7": "▪", "\u00d8": "➢", "\uf0d8": "➢", "\u00fc": "✓", "\uf0fc": "✓", "\u0076": "❖", "\uf076": "❖", "\u0071": "❑", "\uf071": "❑", "\uf0b7": "•", "\u00b7": "•", "\u00e0": "➔", "\uf0e0": "➔", "l": "●", "\uf06c": "●", "n": "■", "\uf06e": "■", "o": "o" };
export function fontOf(face, ctx) { const f = { "+mj-lt": ctx.theme.major, "+mn-lt": ctx.theme.minor, "+mj-ea": ctx.theme.major, "+mn-ea": ctx.theme.minor, "+mj-cs": ctx.theme.major, "+mn-cs": ctx.theme.minor }[face] || face; return f ? `font-family:'${f.replace(/['"\\;<>]/g, "")}','Anek Bangla',sans-serif;` : ""; }
/** The styles a paragraph gets, the strongest first: itself, then its box, layout, master. */
export function chain(p, styles) { const pr = kid(p, "pPr"), n = levelOf(pr); return [pr, ...styles.map((s) => s.localName === "defPPr" ? s : lvl(s, n) || (n ? null : kid(s, "defPPr")))].filter(Boolean); }
const found = (list, name) => { for (const e of list) { const v = attr(e, name); if (v !== null) return v; } return null; }, foundKid = (list, ...names) => { for (const e of list) for (const x of e.children) if (names.includes(x.localName)) return x; return null; };
export function runCss(rPr, defs, ctx, scale = 1, more = {}) {
  const all = [rPr, ...defs].filter(Boolean), strong = more.strong === undefined ? all : all.slice(0, more.strong - (rPr ? 0 : 1)), sz = +(found(all, "sz") || 1800) / 100 * PT * scale, fill = foundKid(strong, "solidFill", "gradFill", "noFill"), link = kid(rPr, "hlinkClick");
  const c = link && !kid(rPr, "solidFill") ? ctx.colors[ctx.map.hlink || "hlink"] && `#${ctx.colors[ctx.map.hlink || "hlink"]}` : fill ? fill.localName === "gradFill" ? paint(fill, ctx).stops?.[0]?.[1] : css(colorOf(fill, ctx)) : more.color || css(colorOf(foundKid(all, "solidFill"), ctx)), face = attr(foundKid(all, "latin"), "typeface") || "+mn-lt", u = found(all, "u"), st = found(all, "strike"), up = +(found(all, "baseline") || 0), hl = kid(rPr, "highlight"), cap = found(all, "cap"), sp = +(found(all, "spc") || 0);
  return { size: sz, css: `font-size:${f1(up ? sz * 0.65 : sz)}px;${c ? `color:${c};` : ""}${fontOf(face, ctx)}${found(all, "b") === "1" || found(all, "b") === "true" ? "font-weight:700;" : ""}${found(all, "i") === "1" || found(all, "i") === "true" ? "font-style:italic;" : ""}${u && u !== "none" || link || st && st !== "noStrike" ? `text-decoration:${u && u !== "none" || link ? "underline " : ""}${st && st !== "noStrike" ? "line-through" : ""};` : ""}${up ? `vertical-align:${up > 0 ? "super" : "sub"};line-height:0;` : ""}${hl ? `background:${css(colorOf(hl, ctx))};` : ""}${cap === "all" ? "text-transform:uppercase;" : cap === "small" ? "font-variant:small-caps;" : ""}${sp ? `letter-spacing:${f1(sp / 100 * PT)}px;` : ""}` };
}
/** The paragraphs of a text body as HTML. Every piece keeps a number that leads back to its element in the file. */
export function textHtml(body, styles, ctx, o = {}) {
  const src = (o.src ||= { p: [], r: [] }), scale = o.scale || 1, counts = [];
  let out = "", first = true;
  for (const p of kids(body, "p")) {
    const ch = chain(p, styles), pr = kid(p, "pPr"), level = levelOf(pr), defs = ch.map((x) => kid(x, "defRPr")).filter((x) => x && x.parentNode !== pr), marL = +(found(ch, "marL") || 0) / EMU, indent = +(found(ch, "indent") || 0) / EMU, algn = found(ch, "algn") || "l";
    const more = { color: o.color, strong: o.color ? 1 + (o.own && defs[0] && styles[0]?.contains(defs[0]) ? 1 : 0) : undefined }, runs = [...p.children].filter((x) => ["r", "br", "fld"].includes(x.localName));
    const bu = foundKid(ch, "buNone", "buChar", "buAutoNum", "buBlip"), lead = runCss(kid(runs[0], "rPr") || kid(p, "endParaRPr"), defs, ctx, scale, more), empty = !runs.some((r) => r.localName === "br" || kid(r, "t")?.textContent);
    let mark = "", bcss = "";
    if (bu && bu.localName !== "buNone") {
      const f = attr(foundKid(ch, "buFont"), "typeface") || "", c = foundKid(ch, "buClr"), s = foundKid(ch, "buSzPct", "buSzPts"), size = s?.localName === "buSzPct" ? lead.size * num(s, "val", 100000) / 100000 : s ? num(s, "val") / 100 * PT * scale : lead.size;
      if (bu.localName === "buAutoNum") { if (!empty) { const n = counts[level] = counts[level] === undefined ? num(bu, "startAt", 1) : counts[level] + 1; counts.length = level + 1; mark = numbered(attr(bu, "type") || "arabicPeriod", n); } } else mark = bu.localName === "buBlip" ? "•" : /wingdings|symbol/i.test(f) ? WING[attr(bu, "char")] || "•" : attr(bu, "char") || "•";
      bcss = `--bl:${f1(marL + indent)}px;--bs:${f1(size)}px;${c ? `--bc:${css(colorOf(c, ctx))};` : lead.css.match(/(?:^|;)color:([^;]+)/) ? `--bc:${lead.css.match(/(?:^|;)color:([^;]+)/)[1]};` : ""}`;
    }
    if (!mark) counts.length = Math.min(counts.length, level);
    const gap = (e) => { const s = kid(e, "spcPts"), q = kid(e, "spcPct"); return s ? num(s, "val") / 100 * PT * scale : q ? num(q, "val") / 100000 * lead.size * 1.2 : 0; }, ls = foundKid(ch, "lnSpc"), lp = kid(ls, "spcPts"), lh = lp ? `${f1(num(lp, "val") / 100 * PT * scale)}px` : f1(Math.max(0.6, num(kid(ls, "spcPct"), "val", 100000) / 100000 - (o.less || 0)) * 1.2);
    const inner = runs.map((r) => {
      const i = src.r.push(r) - 1;
      if (r.localName === "br") return `<br data-r="${i}">`;
      const t = r.localName === "fld" && o.field ? o.field(attr(r, "type"), kid(r, "t")?.textContent || "") : kid(r, "t")?.textContent || "";
      return t === "" ? "" : `<span data-r="${i}"${r.localName === "fld" ? ' data-f="1" contenteditable="false"' : ""} style="${escape(runCss(kid(r, "rPr"), defs, ctx, scale, more).css)}">${escape(t)}</span>`;
    }).join("");
    out += `<p data-p="${src.p.push(p) - 1}"${mark && !(empty && o.show) ? ` data-b="${escape(mark)}"` : ""} style="${escape(`${lead.css}text-align:${{ ctr: "center", r: "right", just: "justify", dist: "justify" }[algn] || "left"};line-height:${lh};padding-left:${f1(marL)}px;${!mark && indent ? `text-indent:${f1(indent)}px;` : ""}margin:${first ? 0 : f1(gap(foundKid(ch, "spcBef")))}px 0 ${f1(gap(foundKid(ch, "spcAft")))}px;${bcss}`)}">${inner || "<br>"}${runs.at(-1)?.localName === "br" ? "<br>" : ""}</p>`;
    first = false;
  }
  return out;
}
/** Where the text stands in its box. */
export function bodyBox(list) { // list: bodyPr elements, the strongest first
  const g = (n, d) => { const v = found(list, n); return v === null ? d : v; }, fit = foundKid(list, "normAutofit", "spAutoFit", "noAutofit");
  return { l: +g("lIns", 91440) / EMU, t: +g("tIns", 45720) / EMU, r: +g("rIns", 91440) / EMU, b: +g("bIns", 45720) / EMU, anchor: g("anchor", "t"), wrap: g("wrap", "square") !== "none", vert: g("vert", "horz"), cols: +g("numCol", 1), fit: fit?.localName || "", scale: num(fit, "fontScale", 100000) / 100000, less: num(fit, "lnSpcReduction") / 100000 };
}
export { deep };
