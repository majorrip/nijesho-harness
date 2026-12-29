// How Excel shows a number, and how text that a person types becomes a number or a date.
import { fromSerial, toSerial } from "./formula.js";

const MON = "January February March April May June July August September October November December".split(" "), DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
/** The formats that Excel knows by number. */
export const BUILT = { 0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: '"$"#,##0;-"$"#,##0', 6: '"$"#,##0;[Red]-"$"#,##0', 7: '"$"#,##0.00;-"$"#,##0.00', 8: '"$"#,##0.00;[Red]-"$"#,##0.00', 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??", 14: "d/m/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "d/m/yyyy h:mm", 37: "#,##0;(#,##0)", 38: "#,##0;[Red](#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)", 41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)', 43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)', 44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)', 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@" };
/** Taka with commas as they are written here: 12,34,567. */
export const TAKA = '[>=10000000]"৳ "##\\,##\\,##\\,##0;[>=100000]"৳ "##\\,##\\,##0;"৳ "#,##0';

const parsed = new Map();
function parts(code) {
  if (parsed.has(code)) return parsed.get(code);
  const out = [{ list: [] }];
  const re = /"([^"]*)"|\\(.)|_(.)|\*(.)|\[([^\]]*)\]|(AM\/PM|A\/P)|(General)|(y+|m+|d+|h+|s+(?:\.0+)?)|([0#?])|(E[+-])|([.,%@;\/])|([\s\S])/gi;
  for (const m of code.matchAll(re)) {
    const sec = out.at(-1), put = (k, v) => sec.list.push({ k, v });
    if (m[1] !== undefined) put("text", m[1]); else if (m[2] !== undefined) put("text", m[2]); else if (m[3] !== undefined) put("text", " "); else if (m[4] !== undefined) put("fill", m[4]);
    else if (m[5] !== undefined) {
      const x = m[5], c = /^(<=|>=|<>|=|<|>)(-?[\d.]+)$/.exec(x), money = /^\$([^-]*)/.exec(x);
      if (c) sec.if = [c[1], +c[2]]; else if (money) put("text", money[1]); else if (/^(h+|m+|s+)$/i.test(x)) { put("span", x[0].toLowerCase()); sec.date = true; } else if (/^(black|blue|cyan|green|magenta|red|white|yellow)$/i.test(x)) sec.color = x.toLowerCase();
    } else if (m[6]) { put("ampm", m[6]); sec.half = sec.date = true; } else if (m[7]) sec.general = put("general") || true; else if (m[8]) { put("date", m[8].toLowerCase()); sec.date = true; } else if (m[9]) put("digit", m[9]); else if (m[10]) { put("exp", m[10]); sec.exp = true; }
    else if (m[11]) { if (m[11] === ";") out.push({ list: [] }); else if (m[11] === "@") { put("at"); sec.text = true; } else { put(m[11], m[11]); if (m[11] === "%") sec.pct = (sec.pct || 0) + 1; } } else put("text", m[12]);
  }
  for (const s of out) { // "m" beside hours or seconds means minutes
    const d = s.list.filter((x) => x.k === "date" || x.k === "span" || x.k === "ampm");
    d.forEach((x, i) => { if (x.k === "date" && x.v[0] === "m" && x.v.length < 3 && (d[i - 1]?.v[0] === "h" || d[i + 1]?.k === "date" && d[i + 1].v[0] === "s")) x.v = x.v.replace(/m/g, "n"); });
    if (s.date) s.list.forEach((x) => { if (x.k === "digit" || ".,/%".includes(x.k)) x.v ??= x.k, x.k = "text"; });
  }
  parsed.set(code, out);
  return out;
}
export const isDate = (code) => !!parts(code)[0].date;
const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
export function general(n) {
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e11 || a < 1e-9)) return n.toExponential(5).replace(/\.?0+e/, "e").replace(/e([+-])(\d)$/, "e$10$2").toUpperCase();
  return String(+n.toPrecision(Math.max(1, a >= 1 ? 11 : 10)));
}
/** @returns {{text: string, color?: string}} */
export function format(v, code = "General") {
  if (v === null || v === undefined) return { text: "" };
  if (typeof v === "boolean") return { text: v ? "TRUE" : "FALSE" };
  if (typeof v === "object") return { text: String(v) };
  const all = parts(code || "General");
  if (typeof v === "string") { const s = all.length > 3 ? all[3] : all.find((x) => x.text); return s ? { text: s.list.map((x) => (x.k === "at" ? v : x.k === "text" ? x.v : "")).join(""), color: s.color } : { text: v }; }
  let s = all[0], n = v;
  const ok = ([op, x]) => ({ "<": n < x, ">": n > x, "<=": n <= x, ">=": n >= x, "=": n === x, "<>": n !== x })[op];
  if (all.some((x) => x.if)) s = all.find((x) => (x.if ? ok(x.if) : true)) || all.at(-1);
  else if (n < 0 && all.length > 1 && !all[1].text) { s = all[1]; n = -n; } else if (n === 0 && all.length > 2 && !all[2].text) s = all[2];
  if (!s.list.length) return { text: all.length > 1 ? "" : general(n) };
  if (s.date) return n < 0 ? { text: "#####" } : { text: dateText(n, s), color: s.color };
  const minus = n < 0 ? "-" : "";
  if (s.general) return { text: minus + s.list.map((x) => (x.k === "general" ? general(Math.abs(n)) : x.k === "text" ? x.v : "")).join(""), color: s.color };
  if (s.text) return { text: s.list.map((x) => (x.k === "at" ? general(n) : x.k === "text" ? x.v : "")).join("") };
  if (s.list.some((x) => x.k === "/") && s.list.some((x) => x.k === "digit")) return { text: minus + fraction(Math.abs(n), s), color: s.color };
  // a number: count the digits before and after the point
  const L = s.list, digits = L.map((x, i) => (x.k === "digit" ? i : -1)).filter((i) => i >= 0);
  if (!digits.length) return { text: minus + L.map((x) => (x.k === "text" || x.k === "%" ? x.v : "")).join(""), color: s.color };
  const dot = L.findIndex((x) => x.k === "."), ex = L.findIndex((x) => x.k === "exp"), end = ex < 0 ? L.length : ex, before = digits.filter((i) => (dot < 0 || i < dot) && i < end), after = digits.filter((i) => dot >= 0 && i > dot && i < end), last = before.at(-1) ?? dot;
  let scale = 0;
  for (let i = (after.at(-1) ?? (dot >= 0 ? dot : last)) + 1; L[i]?.k === ","; i++) scale++;
  const commas = L.some((x, i) => x.k === "," && i > before[0] && i < last);
  let x = Math.abs(n) * 100 ** (s.pct || 0) / 1000 ** scale, power = 0;
  if (ex >= 0 && x) { power = Math.floor(Math.log10(x)); x /= 10 ** power; if (+x.toFixed(after.length) >= 10) { x /= 10; power++; } }
  let t = (x >= 1e21 ? BigInt(Math.round(x)).toString() : (+(x).toPrecision(15)).toFixed(Math.min(100, after.length))); // toPrecision first: 1.005 becomes 1.01, as in Excel
  if (after.length && /5$/.test(+(x * 10 ** (after.length + 1)).toPrecision(15))) { const up = Math.round(+(x * 10 ** after.length).toPrecision(15)) / 10 ** after.length; t = up.toFixed(after.length); }
  let [whole, part = ""] = t.split(".");
  if (whole === "0" && !before.some((i) => L[i].v === "0")) whole = "";
  const least = before.length - Math.max(0, before.findIndex((i) => L[i].v === "0")), zeros = before.some((i) => L[i].v === "0") ? least : 0;
  whole = whole.padStart(zeros, "0");
  if (commas) whole = group(whole);
  let cut = part.length;
  while (cut > 0 && part[cut - 1] === "0" && L[after[cut - 1]].v !== "0") cut--;
  part = part.slice(0, cut);
  let out = "", w = 0;
  const plain = !commas && L.slice(before[0], last + 1).some((y) => y.k === "text"); // signs between the digits, such as 12-34 or lakh commas
  const spread = plain ? before.map((_, i) => (i === 0 ? whole.slice(0, Math.max(0, whole.length - before.length + 1)) : whole[whole.length - before.length + i] ?? "")) : null;
  L.forEach((y, i) => {
    if (y.k === "digit" && i < end) { if (before.includes(i)) { out += plain ? spread[w] : i === before[0] ? whole : ""; w++; } else { const p = after.indexOf(i); out += part[p] ?? (y.v === "?" ? " " : ""); } }
    else if (y.k === ".") { if (part || L[after[0]]?.v === "0" || !after.length) out += "."; }
    else if (y.k === "exp") out += `E${power < 0 ? "-" : y.v[1] === "+" ? "+" : ""}${String(Math.abs(power)).padStart(digits.filter((d) => d > ex).length, "0")}`;
    else if (y.k === "text") { if (!(plain && i > before[0] && i < last && !out.replace(/[^\d]/g, ""))) out += y.v; } else if (y.k === "%") out += "%";
  });
  const zero = !/[1-9]/.test(whole + part) && ex < 0;
  return { text: (zero ? "" : minus) + out, color: s.color };
}
function fraction(x, s) {
  const slash = s.list.findIndex((y) => y.k === "/"), q = s.list.slice(slash).filter((y) => y.k === "digit").length, whole = s.list.slice(0, slash).some((y, i) => y.k === "digit" && s.list[i + 1]?.k === "text"), W = whole ? Math.floor(x) : 0, f = x - W;
  let best = [0, 1], miss = f;
  for (let d = 1; d < 10 ** q; d++) { const n = Math.round(f * d), e = Math.abs(f - n / d); if (e < miss - 1e-12) { best = [n, d]; miss = e; } }
  if (best[0] === best[1]) return String(W + 1);
  return best[0] === 0 ? String(W) : `${W ? `${W} ` : ""}${best[0]}/${best[1]}`;
}
function dateText(n, s) {
  const fine = s.list.find((x) => x.k === "date" && x.v.includes(".")), step = fine ? 86400 * 10 ** (fine.v.split(".")[1].length) : 86400, t = Math.round(n * step) / step, day = Math.floor(t + 1e-9), { y, m, d, w } = fromSerial(day), sec = Math.max(0, (t - day) * 86400), S = +(sec).toFixed(3), H = Math.floor(S / 3600), M = Math.floor(S % 3600 / 60), hour = s.half ? H % 12 || 12 : H, p2 = (x, k) => (k > 1 ? String(x).padStart(2, "0") : String(x));
  return s.list.map((x) => {
    if (x.k === "text") return x.v;
    if (x.k === "ampm") return x.v.length > 3 ? (H < 12 ? "AM" : "PM") : H < 12 ? "A" : "P";
    if (x.k === "span") return String(Math.floor(+(t * { h: 24, m: 1440, s: 86400 }[x.v]).toFixed(6)));
    if (x.k !== "date") return "";
    const k = x.v.length;
    switch (x.v[0]) {
      case "y": return k > 2 ? String(y) : String(y % 100).padStart(2, "0");
      case "m": return k > 4 ? MON[m - 1][0] : k === 4 ? MON[m - 1] : k === 3 ? MON[m - 1].slice(0, 3) : p2(m, k);
      case "d": return k > 3 ? DAYS[w] : k === 3 ? DAYS[w].slice(0, 3) : p2(d, k);
      case "h": return p2(hour, k);
      case "n": return p2(M, k);
      default: { const [a, b] = x.v.split("."); return b ? (S % 60).toFixed(b.length).padStart(b.length + 1 + Math.min(2, a.length), "0") : p2(Math.floor(S % 60), k); }
    }
  }).join("");
}

// ---------- what a person types ----------
const plainDigits = (s) => s.replace(/[০-৯]/g, (c) => "০১২৩৪৫৬৭৮৯".indexOf(c));
/** The number in a text such as "1,20,000", "12%", "৳ 500" or "(300)", or null. */
export function readNumber(s) {
  if (typeof s !== "string") return typeof s === "number" ? s : null;
  let t = plainDigits(s).trim(), k = 1;
  if (/^\(.*\)$/.test(t)) { t = t.slice(1, -1); k = -1; }
  t = t.replace(/^([+-]?)\s*(?:৳|tk\.?|taka|bdt|\$|€|£|₹)\s*/i, "$1").replace(/\s*(?:৳|tk\.?|taka|bdt|\/-)$/i, "");
  if (/%$/.test(t)) { t = t.slice(0, -1).trim(); k /= 100; }
  if (!/^[+-]?(\d+|\d{1,3}(,\d{2,3})*,\d{3})(\.\d*)?(e[+-]?\d+)?$/i.test(t) && !/^[+-]?\.\d+$/.test(t)) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? +(n * k).toPrecision(15) : null;
}
/** A date or a time in a text, day before month: {v, code}. */
export function readDate(s) {
  if (typeof s !== "string") return null;
  const t = plainDigits(s).trim(), hm = "(?:[ ,T]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?)?$";
  const clock = (h, m, x, ap) => { h = +h; if (h > 23 || m > 59 || x > 59 || ap && h > 12) return null; if (ap) h = h % 12 + (ap.toLowerCase() === "pm" ? 12 : 0); return (h * 3600 + m * 60 + +(x || 0)) / 86400; };
  let m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(t);
  if (m) { const v = clock(m[1], m[2], m[3], m[4]); return v === null ? null : { v, code: m[4] ? "h:mm AM/PM" : m[3] ? "h:mm:ss" : "h:mm" }; }
  let y, mo, d, code, rest;
  if (m = new RegExp(`^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})${hm}`, "i").exec(t)) [, y, mo, d, ...rest] = m, code = "yyyy-mm-dd";
  else if (m = new RegExp(`^(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4}|\\d{2})${hm}`, "i").exec(t)) { [, d, mo, y, ...rest] = m; code = "dd/mm/yyyy"; if (+mo > 12 && +d <= 12) [d, mo] = [mo, d]; }
  else if (m = new RegExp(`^(\\d{1,2})[- ]([a-z]{3,9})\\.?(?:[-, ]+(\\d{4}|\\d{2}))?${hm}`, "i").exec(t)) [, d, mo, y, ...rest] = m, code = "d mmm yyyy";
  else if (m = new RegExp(`^([a-z]{3,9})\\.? (\\d{1,2})(?:,? +(\\d{4}))?${hm}`, "i").exec(t)) [, mo, d, y, ...rest] = m, code = "d mmm yyyy";
  else return null;
  if (/\D/.test(mo)) { mo = MON.findIndex((x) => x.toLowerCase().startsWith(mo.toLowerCase())) + 1; if (!mo) return null; }
  if (y === undefined) y = new Date().getFullYear();
  if (String(y).length === 2) y = +y + (+y < 50 ? 2000 : 1900);
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > new Date(Date.UTC(+y, +mo, 0)).getUTCDate() || +y < 1900) return null;
  let v = toSerial(+y, +mo, +d);
  if (rest[0] !== undefined) { const c = clock(...rest); if (c === null) return null; v += c; code += rest[3] ? " h:mm AM/PM" : " h:mm"; }
  return { v, code };
}
