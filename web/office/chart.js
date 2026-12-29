// Charts of a sheet: read from Excel's own format, drawn here, and written as real Excel charts.
import { attr, deep, escape, kid, kids } from "./package.js";
import { format, general } from "./number.js";
import { tokens } from "./formula.js";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main", C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
/** Colours in a fixed order. They stay apart for people who see colours differently. */
export const INKS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

/** What a chart of the file shows, or its kind only if it can't be drawn here. */
export function chartSpec(doc) {
  const chart = kid(doc.documentElement, "chart"), area = kid(chart, "plotArea"), plots = [...area?.children || []].filter((x) => /Chart$/.test(x.localName)), p = plots[0], type = p?.localName;
  const title = [...kid(chart, "title")?.getElementsByTagNameNS(A, "t") || []].map((t) => t.textContent).join(""), kind = { barChart: attr(kid(p, "barDir"), "val") === "bar" ? "hbar" : "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", areaChart: "line", pieChart: "pie", pie3DChart: "pie", doughnutChart: "pie" }[type];
  if (!kind || plots.length > 1) return { kind: "other", title, series: [] };
  const ref = (e) => e && [...e.getElementsByTagNameNS(C, "f")][0]?.textContent, first = (e) => e && [...e.getElementsByTagNameNS(C, "v")][0]?.textContent;
  return { kind, title, stacked: ["stacked", "percentStacked"].includes(attr(kid(p, "grouping"), "val")), series: kids(p, "ser").map((s) => ({ name: first(kid(s, "tx")) || "", nameRef: ref(kid(s, "tx")) || "", cats: ref(kid(s, "cat")) || "", vals: ref(kid(s, "val")) || "" })) };
}
function read(book, f, sheet) {
  if (!f) return [];
  const t = tokens(f.replace(/^\(|\)$/g, "")).find((x) => x.kind === "ref"), a = t && book.calc.area(t, { sheet }), out = [];
  if (!a) return [];
  for (let r = a.r1; r <= Math.min(a.r2, a.r1 + 4999); r++) for (let c = a.c1; c <= Math.min(a.c2, a.c1 + 4999); c++) out.push({ v: book.calc.value(a.sheet, r, c), text: book.show(a.sheet, r, c).text, code: book.look(a.sheet.cells.get(r * 16384 + c)?.s || 0).code });
  return out;
}
/** The names and numbers of a chart as they are now. */
export function chartData(spec, book, sheet) {
  const safe = (f) => { try { return read(book, f, sheet); } catch { return []; } }, series = spec.series.map((s) => ({ name: safe(s.nameRef)[0]?.text || s.name, list: safe(s.vals) })), cats = safe(spec.series[0]?.cats), n = Math.max(0, ...series.map((s) => s.list.length));
  return { code: series[0]?.list.find((x) => typeof x.v === "number")?.code || "General", names: Array.from({ length: n }, (_, i) => cats[i]?.text ?? String(i + 1)), series: series.map((s) => ({ name: s.name, v: s.list.map((x) => (typeof x.v === "number" ? x.v : null)) })) };
}
const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
const short = (n, code) => { const a = Math.abs(n); return /%/.test(code) ? format(n, "0%").text : a >= 1e7 ? `${+(n / 1e7).toPrecision(3)} crore` : a >= 1e5 ? `${+(n / 1e5).toPrecision(3)} lakh` : a >= 1e4 ? `${+(n / 1e3).toPrecision(3)}k` : general(+n.toPrecision(6)); };
/** The chart as SVG text, w by h pixels. */
export function drawChart(spec, data, w, h) {
  const inks = spec.inks || INKS;
  const t = (x, y, s, more = "") => `<text x="${x}" y="${y}" ${more}>${escape(s)}</text>`, cut = (s, px) => { const n = Math.max(2, Math.floor(px / 6.4)); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }, say = (n) => format(n, data.code).text.trim();
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-size="12" fill="#444" role="img" aria-label="${escape(spec.title || "Chart")}">`, top = 14;
  if (spec.title) { out += t(14, 24, cut(spec.title, (w - 24) * 0.8), `font-size="15" font-weight="600" fill="#191919"`); top = 40; }
  const n = data.names.length, k = data.series.length;
  if (spec.kind === "other" || !n || !k) return `${out}${t(w / 2, h / 2, spec.kind === "other" ? "This kind of chart shows in Excel" : "No numbers to show yet", `text-anchor="middle"`)}</svg>`;
  if (spec.kind === "pie") {
    let list = data.series[0].v.map((v, i) => ({ v: Math.max(0, v || 0), name: data.names[i] })).filter((x) => x.v || x.name);
    if (list.length > 8) { list = [...list].sort((a, b) => b.v - a.v); list = [...list.slice(0, 7), { v: list.slice(7).reduce((s, x) => s + x.v, 0), name: "Others" }]; }
    const all = list.reduce((s, x) => s + x.v, 0), side = w > h * 1.2, rad = Math.max(20, Math.min((h - top - 14) / 2, side ? w * 0.27 : w / 2 - 14)), cx = rad + 16, cy = top + (h - top - 8) / 2;
    let a = -Math.PI / 2;
    if (!all) return `${out}${t(w / 2, h / 2, "No numbers to show yet", `text-anchor="middle"`)}</svg>`;
    list.forEach((x, i) => { const b = a + x.v / all * Math.PI * 2, p = (q) => `${(cx + rad * Math.cos(q)).toFixed(1)} ${(cy + rad * Math.sin(q)).toFixed(1)}`; if (x.v) out += `<path d="${x.v === all ? `M${cx - rad} ${cy}a${rad} ${rad} 0 1 0 ${rad * 2} 0a${rad} ${rad} 0 1 0 ${-rad * 2} 0` : `M${cx} ${cy}L${p(a)}A${rad} ${rad} 0 ${b - a > Math.PI ? 1 : 0} 1 ${p(b)}Z`}" fill="${inks[i]}" stroke="#fff" stroke-width="2"><title>${escape(`${x.name}: ${say(x.v)} (${Math.round(x.v / all * 100)}%)`)}</title></path>`; a = b; });
    if (side) list.forEach((x, i) => { const y = cy + (i - (list.length - 1) / 2) * 21; out += `<rect x="${cx + rad + 20}" y="${y - 9}" width="11" height="11" rx="2" fill="${inks[i]}"/>${t(cx + rad + 37, y + 1, `${cut(x.name, w - cx - rad - 90)}  ${Math.round(x.v / all * 100)}%`)}`; });
    return `${out}</svg>`;
  }
  if (k > 1) { let x = 14; data.series.slice(0, 8).forEach((s, i) => { const name = cut(s.name || `Row ${i + 1}`, 130); if (x + name.length * 6.6 + 30 > w && x > 14) { x = 14; top += 18; } out += `<rect x="${x}" y="${top - 6}" width="11" height="11" rx="2" fill="${inks[i]}"/>${t(x + 16, top + 4, name)}`; x += name.length * 6.6 + 34; }); top += 20; }
  const flatList = data.series.slice(0, 8), sums = data.names.map((_, i) => flatList.reduce((s, x) => [s[0] + Math.max(0, x.v[i] || 0), s[1] + Math.min(0, x.v[i] || 0)], [0, 0])), vals = spec.stacked ? sums.flat() : flatList.flatMap((s) => s.v.filter((v) => v !== null));
  let hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  if (hi === lo) hi = lo + 1;
  const step = nice((hi - lo) / 4); hi = Math.ceil(hi / step - 1e-9) * step; lo = Math.floor(lo / step + 1e-9) * step;
  const ticks = []; for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toPrecision(12));
  const flat = spec.kind === "hbar", labels = ticks.map((v) => short(v, data.code)), left = flat ? Math.min(w * 0.35, 14 + 6.6 * Math.max(...data.names.map((s) => s.length))) : 18 + 6.6 * Math.max(...labels.map((s) => s.length)), right = w - 16, bottom = h - 28, X = right - left, Y = bottom - top, pos = (v) => (flat ? left + (v - lo) / (hi - lo) * X : bottom - (v - lo) / (hi - lo) * Y), slot = (flat ? Y : X) / n;
  ticks.forEach((v, i) => { const q = pos(v).toFixed(1); out += `<path d="${flat ? `M${q} ${top}V${bottom}` : `M${left} ${q}H${right}`}" stroke="${v === 0 ? "#999" : "#e6e6e6"}"/>${flat ? t(q, h - 11, labels[i], `text-anchor="middle"`) : t(left - 7, +q + 4, labels[i], `text-anchor="end"`)}`; });
  const every = Math.max(1, Math.ceil(flat ? 15 / slot : Math.min(90, 8 + 6.6 * Math.max(...data.names.map((s) => s.length))) / slot));
  data.names.forEach((s, i) => { if (i % every) return; const m = (i + 0.5) * slot; out += flat ? t(left - 7, top + m + 4, cut(s, left - 14), `text-anchor="end"`) : t(left + m, h - 11, cut(s, slot * every - 4), `text-anchor="middle"`); });
  const title = (i, s, v) => `<title>${escape(`${data.names[i]}${s.name ? `, ${s.name}` : ""}: ${say(v)}`)}</title>`;
  if (spec.kind === "line") flatList.forEach((s, j) => {
    let d = "", pen = false;
    s.v.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${(left + (i + 0.5) * slot).toFixed(1)} ${pos(v).toFixed(1)}`; pen = true; });
    out += `<path d="${d}" fill="none" stroke="${inks[j]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (n <= 60) s.v.forEach((v, i) => { if (v !== null) out += `<circle cx="${(left + (i + 0.5) * slot).toFixed(1)}" cy="${pos(v).toFixed(1)}" r="4" fill="${inks[j]}" stroke="#fff" stroke-width="2">${title(i, s, v)}</circle>`; });
  }); else {
    const thick = Math.min(slot * 0.72, spec.stacked ? 44 : 44 * k), one = spec.stacked ? thick : thick / k;
    data.names.forEach((_, i) => { let up = 0, down = 0; flatList.forEach((s, j) => {
      const v = s.v[i];
      if (!v) return;
      const from = spec.stacked ? (v > 0 ? up : down) : 0, to = from + v; if (spec.stacked) v > 0 ? up = to : down = to;
      const a = Math.min(pos(from), pos(to)), len = Math.max(1, Math.abs(pos(to) - pos(from))), at = (flat ? top : left) + (i + 0.5) * slot - thick / 2 + (spec.stacked ? 0 : j * one), size = Math.max(1, one - (k > 1 && !spec.stacked ? 2 : 0)), rr = Math.min(4, size / 2, len);
      out += flat ? `<path d="${v > 0 ? `M${a} ${at}h${len - rr}q${rr} 0 ${rr} ${rr}v${size - 2 * rr}q0 ${rr} ${-rr} ${rr}h${-(len - rr)}z` : `M${a + len} ${at}h${-(len - rr)}q${-rr} 0 ${-rr} ${rr}v${size - 2 * rr}q0 ${rr} ${rr} ${rr}h${len - rr}z`}" fill="${inks[j]}">${title(i, s, v)}</path>` : `<path d="${v > 0 ? `M${at} ${a + len}v${-(len - rr)}q0 ${-rr} ${rr} ${-rr}h${size - 2 * rr}q${rr} 0 ${rr} ${rr}v${len - rr}z` : `M${at} ${a}v${len - rr}q0 ${rr} ${rr} ${rr}h${size - 2 * rr}q${rr} 0 ${rr} ${-rr}v${-(len - rr)}z`}" fill="${inks[j]}"${spec.stacked ? ` stroke="#fff"` : ""}>${title(i, s, v)}</path>`;
    }); });
  }
  return `${out}</svg>`;
}

/** The chart as Excel keeps it, with the numbers of now inside. */
export function chartXml(spec, book) {
  const d = chartData(spec, book, book.sheet), fill = (c) => `<a:solidFill><a:srgbClr val="${c.slice(1).toUpperCase()}"/></a:solidFill>`, text = (list) => `<c:strCache><c:ptCount val="${list.length}"/>${list.map((v, i) => `<c:pt idx="${i}"><c:v>${escape(v)}</c:v></c:pt>`).join("")}</c:strCache>`;
  const ser = spec.series.map((s, i) => {
    const ink = INKS[i % INKS.length], look = spec.kind === "line" ? `<c:spPr><a:ln w="28575" cap="rnd">${fill(ink)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(ink)}</c:spPr></c:marker>` : spec.kind === "pie" ? d.names.map((_, j) => `<c:dPt><c:idx val="${j}"/><c:bubble3D val="0"/><c:spPr>${fill(INKS[j % INKS.length])}<a:ln w="19050">${fill("#ffffff")}</a:ln></c:spPr></c:dPt>`).join("") : `<c:spPr>${fill(ink)}</c:spPr><c:invertIfNegative val="0"/>`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${s.nameRef ? `<c:tx><c:strRef><c:f>${escape(s.nameRef)}</c:f>${text([d.series[i].name])}</c:strRef></c:tx>` : s.name ? `<c:tx><c:v>${escape(s.name)}</c:v></c:tx>` : ""}${look}${spec.kind === "pie" ? `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/></c:dLbls>` : ""}${s.cats ? `<c:cat><c:strRef><c:f>${escape(s.cats)}</c:f>${text(d.names)}</c:strRef></c:cat>` : ""}<c:val><c:numRef><c:f>${escape(s.vals)}</c:f><c:numCache><c:formatCode>${escape(d.code)}</c:formatCode><c:ptCount val="${d.series[i].v.length}"/>${d.series[i].v.map((v, j) => (v === null ? "" : `<c:pt idx="${j}"><c:v>${v}</c:v></c:pt>`)).join("")}</c:numCache></c:numRef></c:val>${spec.kind === "line" ? `<c:smooth val="0"/>` : ""}</c:ser>`;
  }).join("");
  const axes = `<c:axId val="111"/><c:axId val="222"/>`, bar = spec.kind === "hbar", plot = spec.kind === "pie" ? `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>` : spec.kind === "line" ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axes}</c:lineChart>` : `<c:barChart><c:barDir val="${bar ? "bar" : "col"}"/><c:grouping val="${spec.stacked ? "stacked" : "clustered"}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="60"/>${spec.stacked ? `<c:overlap val="100"/>` : ""}${axes}</c:barChart>`;
  const ax = spec.kind === "pie" ? "" : `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${bar ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${bar ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:crossAx val="222"/><c:crosses val="autoZero"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${bar ? "b" : "l"}"/><c:majorGridlines><c:spPr><a:ln w="9525">${fill("#e6e6e6")}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${escape(d.code)}" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="111"/><c:crosses val="${bar ? "max" : "autoZero"}"/></c:valAx>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${C}" xmlns:a="${A}"><c:roundedCorners val="0"/><c:chart>${spec.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1"/><a:t>${escape(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : ""}<c:autoTitleDeleted val="${spec.title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}${ax}</c:plotArea>${spec.kind === "pie" || spec.series.length > 1 ? `<c:legend><c:legendPos val="${spec.kind === "pie" ? "r" : "t"}"/><c:overlay val="0"/></c:legend>` : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}
