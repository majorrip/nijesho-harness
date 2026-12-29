// Working out Excel formulas. A value is a number, a text, true or false, null for an empty cell, an Err, or a List of rows.
import { format, readDate, readNumber } from "./number.js";

export class Err { constructor(name) { this.name = name; } toString() { return this.name; } }
const E = Object.fromEntries(["#N/A", "#VALUE!", "#REF!", "#DIV/0!", "#NUM!", "#NAME?", "#NULL!", "#CYCLE!"].map((n) => [n, new Err(n)]));
export const errorOf = (name) => E[name] || new Err(name);
const NA = E["#N/A"], VAL = E["#VALUE!"], REF = E["#REF!"], DIV = E["#DIV/0!"], NUM = E["#NUM!"];
/** Thrown for a formula that is not known here. The cell then shows the last result that Excel saved. */
export class Unknown extends Error {}

export const colName = (n) => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
export const colNum = (s) => { let n = 0; for (const c of s.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
export const cellName = (r, c) => colName(c) + (r + 1);
export const sheetName = (n) => (/^[A-Za-z_\u0080-\uffff][\w.\u0080-\uffff]*$/.test(n) && !/^[A-Za-z]{1,3}\d+$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);

// ---------- reading ----------
const SHEET = `(?:'(?:[^']|'')+'|[A-Za-z_\\u0080-\\uffff][\\w.\\u0080-\\uffff]*)!`, CELL = "\\$?[A-Za-z]{1,3}\\$?[1-9]\\d{0,6}(?![\\w(])";
const TOKEN = new RegExp([`(?<space>[ \\n\\r]+)`, `(?<text>"(?:[^"]|"")*")`, `(?<err>#(?:N/A|VALUE!|REF!|DIV/0!|NUM!|NAME\\?|NULL!))`,
  `(?<ref>(?:${SHEET})?(?:${CELL}(?::${CELL})?|\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3}(?![\\w(])|\\$?\\d+:\\$?\\d+))`, `(?<num>(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)`,
  `(?<fn>[A-Za-z_][\\w.]*)\\(`, `(?<name>(?:${SHEET})?[A-Za-z_\\\\\\u0080-\\uffff][\\w.\\\\\\u0080-\\uffff]*(?:\\[[^\\]]*(?:\\[[^\\]]*\\][^\\]]*)*\\])?)`, `(?<op><>|<=|>=|[-+*/^&=<>%(),;{}])`].join("|"), "guy");
const reading = new Map();
/** The pieces of a formula, with the place of every reference in it. */
export function tokens(f) {
  const seen = reading.get(f);
  if (seen) return seen;
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < f.length) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(f);
    if (!m) throw new Unknown(f.slice(at));
    const kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
    out.push({ kind, text: m[0], at, ...(kind === "fn" ? { name: m.groups.fn.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, "") } : {}), ...(kind === "ref" ? refOf(m[0]) : {}) });
  }
  if (reading.size > 20000) reading.clear();
  reading.set(f, out);
  return out;
}
const END = { r: 1048575, c: 16383 };
function refOf(t) {
  const i = t.lastIndexOf("!"), sheet = i < 0 ? null : t[0] === "'" ? t.slice(1, i - 1).replace(/''/g, "'") : t.slice(0, i), [a, b] = t.slice(i + 1).split(":");
  const one = (x, last) => { const m = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(x), col = m[2] !== "", row = m[4] !== "", abs = col ? [m[1] === "$", m[3] === "$"] : [false, m[1] === "$" || m[3] === "$"]; return { c: col ? colNum(m[2]) : last ? END.c : 0, r: row ? m[4] - 1 : last ? END.r : 0, ca: abs[0] || !col, ra: abs[1] || !row, col, row }; };
  return { sheet, a: one(a), b: b ? one(b, true) : null };
}
const pointText = (p) => (p.col ? (p.ca ? "$" : "") + colName(p.c) : "") + (p.row ? (p.ra ? "$" : "") + (p.r + 1) : "");
const refText = (t) => (t.sheet === null ? "" : `${sheetName(t.sheet)}!`) + pointText(t.a) + (t.b ? `:${pointText(t.b)}` : "");
/** Change the references of a formula. `f` gets a copy of each and gives it back, or null when the cells are gone. */
export function mapRefs(formula, f) {
  let list;
  try { list = tokens(formula); } catch { return formula; }
  return list.map((t) => { if (t.kind !== "ref") return t.text; const x = f({ ...t, a: { ...t.a }, b: t.b && { ...t.b } }); return x ? refText(x) : `${t.sheet === null ? "" : `${sheetName(t.sheet)}!`}#REF!`; }).join("");
}
/** The formula as it is after copying it dr rows down and dc columns to the right. */
export const moved = (formula, dr, dc) => dr || dc ? mapRefs(formula, (t) => { for (const p of [t.a, t.b]) if (p) { if (!p.ra) p.r += dr; if (!p.ca) p.c += dc; if (p.r < 0 || p.c < 0 || p.r > END.r || p.c > END.c) return null; } return t; }) : formula;
/** What becomes of rows (or columns) a to b when `n` are put in before `at` (n > 0) or taken out from `at` on (n < 0). Null: they are gone. */
export function slide(a, b, at, n) {
  if (n > 0) return [a >= at ? a + n : a, b >= at ? b + n : b];
  const end = at - n;
  if (a >= at && b < end) return null;
  return [a >= end ? a + n : Math.min(a, at), b >= end ? b + n : Math.min(b, at - 1)];
}
/** The formula after rows or columns were put in or taken out in a sheet. */
export const slid = (formula, own, sheet, by, at, n) => mapRefs(formula, (t) => {
  if ((t.sheet ?? own).toLowerCase() !== sheet.toLowerCase()) return t;
  const k = by === "row" ? "r" : "c", there = by === "row" ? "row" : "col", last = END[k];
  if (!t.a[there]) return t;
  const to = slide(t.a[k], (t.b || t.a)[k], at, n);
  if (!to || to[0] > last) return null;
  t.a[k] = to[0]; if (t.b) t.b[k] = Math.min(to[1], last);
  return t;
});
export const renamed = (formula, from, to) => mapRefs(formula, (t) => { if (t.sheet !== null && t.sheet.toLowerCase() === from.toLowerCase()) t.sheet = to; return t; });

const POWER = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };
const trees = new Map();
function parse(formula) {
  const seen = trees.get(formula);
  if (seen) return seen;
  const list = tokens(formula).filter((t) => t.kind !== "space");
  let i = 0;
  const is = (op) => list[i]?.kind === "op" && list[i].text === op, need = (op) => { if (!is(op)) throw new Unknown(op); i++; };
  const expr = (min) => {
    let left = unary();
    for (;;) {
      const t = list[i], p = t?.kind === "op" && POWER[t.text];
      if (!p || p < min) return left;
      i++;
      left = { op: t.text, left, right: expr(p + 1) };
    }
  };
  const unary = () => { if (is("-")) { i++; return after({ op: "neg", left: unary() }); } if (is("+")) { i++; return unary(); } return after(atom()); };
  const after = (x) => { while (is("%")) { i++; x = { op: "%", left: x }; } return x; };
  const atom = () => {
    const t = list[i++];
    if (!t) throw new Unknown("end");
    if (t.kind === "num") return { v: +t.text };
    if (t.kind === "text") return { v: t.text.slice(1, -1).replace(/""/g, '"') };
    if (t.kind === "err") return { v: E[t.text] };
    if (t.kind === "ref") return { ref: t };
    if (t.kind === "name") { const up = t.text.toUpperCase(); return up === "TRUE" || up === "FALSE" ? { v: up === "TRUE" } : { name: t.text }; }
    if (t.kind === "fn") {
      const args = [];
      if (!is(")")) for (;;) { args.push(is(",") || is(")") ? { v: null, gap: true } : expr(1)); if (is(",") || is(";")) i++; else break; }
      need(")");
      return { fn: t.name, args };
    }
    if (t.text === "(") { const x = expr(1); need(")"); return x; }
    if (t.text === "{") {
      const rows = [[]];
      while (!is("}")) { if (is(",")) i++; else if (is(";")) { i++; rows.push([]); } else { const s = is("-") ? (i++, -1) : 1, x = atom(); rows.at(-1).push(s < 0 ? -x.v : x.v); } }
      i++;
      return { v: new List(rows) };
    }
    throw new Unknown(t.text);
  };
  const tree = expr(1);
  if (i < list.length) throw new Unknown(list[i].text);
  if (trees.size > 20000) trees.clear();
  trees.set(formula, tree);
  return tree;
}

/** Whether this can be read as a formula. */
export const readable = (f) => { try { parse(f); return true; } catch { return false; } };

// ---------- values ----------
export class List { constructor(rows, area) { this.rows = rows; this.area = area; } get h() { return this.rows.length; } get w() { return this.rows[0]?.length || 0; } flat() { return this.rows.flat(); } }
const one = (v) => (v instanceof List ? v.rows[0]?.[0] ?? null : v);
const num = (v) => { v = one(v); if (v instanceof Err) throw v; if (typeof v === "number") return v; if (v === null || v === "") { if (v === "") throw VAL; return 0; } if (typeof v === "boolean") return +v; const n = readNumber(v) ?? readDate(v)?.v; if (n === undefined || n === null) throw VAL; return n; };
const str = (v) => { v = one(v); if (v instanceof Err) throw v; return v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? String(+v.toPrecision(15)) : v; };
const bool = (v) => { v = one(v); if (v instanceof Err) throw v; if (typeof v === "string") { const u = v.toUpperCase(); if (u === "TRUE") return true; if (u === "FALSE") return false; throw VAL; } return !!v; };
const flat = (v) => (v instanceof List ? v.flat() : [v]);
const rank = (v) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
function compare(a, b) {
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === "string") { a = a.toLowerCase(); b = b.toLowerCase(); }
  return a < b ? -1 : a > b ? 1 : 0;
}
const tidy = (n) => (Number.isFinite(n) ? n : NUM);
const OPS = {
  "+": (a, b) => add(num(a), num(b)), "-": (a, b) => add(num(a), -num(b)), "*": (a, b) => num(a) * num(b), "/": (a, b) => { const x = num(a), d = num(b); return d === 0 ? DIV : x / d; }, "^": (a, b) => tidy(num(a) ** num(b)), "&": (a, b) => str(a) + str(b),
  "=": (a, b) => compare(a, b) === 0, "<>": (a, b) => compare(a, b) !== 0, "<": (a, b) => compare(a, b) < 0, ">": (a, b) => compare(a, b) > 0, "<=": (a, b) => compare(a, b) <= 0, ">=": (a, b) => compare(a, b) >= 0,
};
const add = (a, b) => { const s = a + b; return Math.abs(s) < Math.max(Math.abs(a), Math.abs(b)) * 1e-15 ? 0 : s; }; // 0.3 - 0.1 - 0.2 is 0, as in Excel
const safe = (f) => { try { return f(); } catch (e) { if (e instanceof Err) return e; throw e; } };
const pair = (op, a, b) => safe(() => { if (a instanceof Err) return a; if (b instanceof Err) return b; return OPS[op](a, b); });
/** Do it for one value, or for each value of lists. */
function each(f, ...all) {
  const lists = all.filter((x) => x instanceof List);
  if (!lists.length) return f(...all);
  const h = Math.max(...lists.map((l) => l.h)), w = Math.max(...lists.map((l) => l.w)), get = (x, r, c) => { if (!(x instanceof List)) return x; const row = x.rows[x.h === 1 ? 0 : r]; const v = row?.[x.w === 1 ? 0 : c]; return v === undefined ? NA : v; };
  return new List(Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => f(...all.map((x) => get(x, r, c))))));
}
/** What a condition such as ">=5" or "Kar*" means. */
function test(rule) {
  rule = one(rule);
  if (rule instanceof Err) return (v) => v === rule;
  if (typeof rule !== "string") return rule === null ? (v) => v === 0 : (v) => v === rule || typeof rule === "number" && typeof v === "string" && readNumber(v) === rule;
  const [, op, rest] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(rule), n = rest === "" ? null : readNumber(rest) ?? readDate(rest)?.v ?? null;
  if (n !== null) { const f = OPS[op || "="]; return (v) => (typeof v === "number" ? f(v, n) : typeof v === "string" && (op || "=") === "=" ? readNumber(v) === n : op === "<>"); }
  if (rest === "" && op) return op === "=" ? (v) => v === null : op === "<>" ? (v) => v !== null : () => false;
  if (op && op !== "=" && op !== "<>") return (v) => typeof v === "string" && OPS[op](v, rest);
  const re = wild(rest), hit = rest === "" ? (v) => v === null || v === "" : (v) => typeof v === "string" && re.test(v) || typeof v === "boolean" && re.test(String(v));
  return op === "<>" ? (v) => !hit(v) : hit;
}
const wild = (s) => new RegExp(`^${s.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\])/g, (_, k, w, x) => (k ? `\\${k}` : w ? (w === "*" ? "[\\s\\S]*" : "[\\s\\S]") : `\\${x}`))}$`, "i");

// ---------- dates ----------
const DAY = 86400000, ZERO = Date.UTC(1899, 11, 30);
export const toSerial = (y, m, d) => { const n = Math.round((Date.UTC(y, m - 1, d) - ZERO) / DAY); return n < 61 ? n - 1 : n; };
export const fromSerial = (n) => { const d = new Date(ZERO + (Math.floor(n) < 60 ? Math.floor(n) + 1 : Math.floor(n)) * DAY); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: (Math.floor(n) + 6) % 7 }; };
export const nowSerial = () => { const d = new Date(); return toSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; };
const months = (n, k) => { const { y, m, d } = fromSerial(n), t = y * 12 + m - 1 + Math.trunc(k), Y = Math.floor(t / 12), M = t - Y * 12, last = new Date(Date.UTC(Y, M + 1, 0)).getUTCDate(); return { y: Y, m: M + 1, d: Math.min(d, last), last }; };

// ---------- functions ----------
const numbers = (args, all) => { const out = []; for (const a of args) if (a instanceof List) { for (const v of a.flat()) if (v instanceof Err) throw v; else if (typeof v === "number") out.push(v); else if (all && v !== null) out.push(typeof v === "boolean" ? +v : 0); } else if (a !== null) out.push(num(a)); return out; };
const sum = (l) => { let s = 0, c = 0; for (const x of l) { const y = x - c, t = s + y; c = t - s - y; s = t; } return s; };
const mean = (l) => { if (!l.length) throw DIV; return sum(l) / l.length; };
const spread = (l, all) => { if (l.length < (all ? 1 : 2)) throw DIV; const m = mean(l); return sum(l.map((x) => (x - m) ** 2)) / (l.length - (all ? 0 : 1)); };
const round = (x, d, f = Math.round) => { const k = 10 ** Math.trunc(d), s = Math.sign(x), y = Math.abs(x) * k; return s * f(+y.toPrecision(15)) / k; };
const pick = (args) => { const tests = []; for (let i = 0; i + 1 < args.length; i += 2) tests.push([args[i], test(args[i + 1])]); return tests; };
const chosen = (tests) => { const [first] = tests[0], out = []; for (let r = 0; r < first.h; r++) for (let c = 0; c < first.w; c++) if (tests.every(([l, f]) => f(l.rows[r]?.[c] ?? null))) out.push([r, c]); return out; };
const list = (v) => (v instanceof List ? v : new List([[v]]));
const lookup = (v, l, mode) => { // mode 0: the same, 1: the last that is not larger, -1: the last that is not smaller
  if (v instanceof Err) throw v;
  if (mode === 0) { const re = typeof v === "string" && /[*?~]/.test(v) ? wild(v) : null; const i = l.findIndex((x) => (x !== null || v === null) && !(x instanceof Err) && (re ? typeof x === "string" && re.test(x) : x !== null && rank(x) === rank(v ?? 0) && compare(x, v) === 0)); if (i < 0) throw NA; return i; }
  let best = -1;
  for (let i = 0; i < l.length; i++) { const x = l[i]; if (x === null || x instanceof Err || rank(x) !== rank(v ?? 0)) continue; const k = compare(x, v) * mode; if (k <= 0) best = i; else break; }
  if (best < 0) throw NA;
  return best;
};
const pmt = (r, n, pv, fv, t) => (r === 0 ? -(pv + fv) / n : -(pv * (1 + r) ** n + fv) * r / ((1 + r * t) * ((1 + r) ** n - 1)));
const fvOf = (r, n, p, pv, t) => (r === 0 ? -(pv + p * n) : -(pv * (1 + r) ** n + p * (1 + r * t) * ((1 + r) ** n - 1) / r));
const solve = (f, x) => { for (let i = 0; i < 100; i++) { const y = f(x), d = (f(x + 1e-6) - y) / 1e-6, z = x - y / d; if (!Number.isFinite(z)) break; if (Math.abs(z - x) < 1e-10) return z; x = z; } throw NUM; };
const off = (free) => new Set(free === undefined ? [] : flat(free).filter((x) => typeof x === "number").map(Math.floor));
const workday = (n) => { const w = (Math.floor(n) + 6) % 7; return w !== 0 && w !== 6; };
const m1 = (f) => (a) => each((x) => safe(() => tidy(f(num(x)))), a);
const t1 = (f) => (a) => each((x) => safe(() => f(str(x))), a);
const F = {
  SUM: (...a) => sum(numbers(a)), PRODUCT: (...a) => numbers(a).reduce((x, y) => x * y, 1), AVERAGE: (...a) => mean(numbers(a)), AVERAGEA: (...a) => mean(numbers(a, true)), MIN: (...a) => { const l = numbers(a); return l.length ? l.reduce((x, y) => Math.min(x, y)) : 0; }, MAX: (...a) => { const l = numbers(a); return l.length ? l.reduce((x, y) => Math.max(x, y)) : 0; },
  COUNT: (...a) => a.reduce((n, x) => n + (x instanceof List ? x.flat().filter((v) => typeof v === "number").length : typeof x === "number" || typeof x === "boolean" || typeof x === "string" && readNumber(x) !== null ? 1 : 0), 0), COUNTA: (...a) => a.reduce((n, x) => n + flat(x).filter((v) => v !== null).length, 0), COUNTBLANK: (a) => flat(a).filter((v) => v === null || v === "").length,
  MEDIAN: (...a) => { const l = numbers(a).sort((x, y) => x - y), m = l.length >> 1; if (!l.length) throw NUM; return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2; }, MODE: (...a) => { const n = new Map(); let best = null; for (const x of numbers(a)) { n.set(x, (n.get(x) || 0) + 1); } for (const [x, k] of n) if (k > 1 && (best === null || k > n.get(best))) best = x; if (best === null) throw NA; return best; },
  STDEV: (...a) => Math.sqrt(spread(numbers(a))), "STDEV.P": (...a) => Math.sqrt(spread(numbers(a), true)), VAR: (...a) => spread(numbers(a)), "VAR.P": (...a) => spread(numbers(a), true),
  LARGE: (a, k) => { const l = numbers([list(a)]).sort((x, y) => y - x); return l[Math.ceil(num(k)) - 1] ?? NUM; }, SMALL: (a, k) => { const l = numbers([list(a)]).sort((x, y) => x - y); return l[Math.ceil(num(k)) - 1] ?? NUM; },
  RANK: (v, a, up) => { const x = num(v), l = numbers([a]); if (!l.includes(x)) throw NA; return 1 + l.filter((y) => (up && num(up) ? y < x : y > x)).length; },
  PERCENTILE: (a, k) => { const l = numbers([a]).sort((x, y) => x - y), p = num(k) * (l.length - 1), i = Math.floor(p); if (!l.length || p < 0 || p > l.length - 1) throw NUM; return l[i] + (p - i) * ((l[i + 1] ?? l[i]) - l[i]); }, QUARTILE: (a, k) => F.PERCENTILE(a, num(k) / 4),
  SUMSQ: (...a) => sum(numbers(a).map((x) => x * x)), SUBTOTAL: (k, ...a) => { const n = num(k) % 100, f = ["", "AVERAGE", "COUNT", "COUNTA", "MAX", "MIN", "PRODUCT", "STDEV", "STDEV.P", "SUM", "VAR", "VAR.P"][n]; if (!f) throw VAL; return F[f](...a); },
  SUMPRODUCT: (...a) => { const l = a.map(list); if (l.some((x) => x.h !== l[0].h || x.w !== l[0].w)) throw VAL; let s = 0; for (let r = 0; r < l[0].h; r++) for (let c = 0; c < l[0].w; c++) s += l.reduce((p, x) => { const v = x.rows[r][c]; if (v instanceof Err) throw v; return p * (typeof v === "number" ? v : 0); }, 1); return s; },
  SUMIF: (l, rule, s) => { const from = s ?? l; return sum(chosen(pick([l, rule])).map(([r, c]) => from.rows[r]?.[c]).filter((x) => typeof x === "number")); }, SUMIFS: (s, ...a) => sum(chosen(pick(a)).map(([r, c]) => s.rows[r]?.[c]).filter((x) => typeof x === "number")),
  COUNTIF: (l, rule) => chosen(pick([l, rule])).length, COUNTIFS: (...a) => chosen(pick(a)).length, AVERAGEIF: (l, rule, s) => mean(chosen(pick([l, rule])).map(([r, c]) => (s ?? l).rows[r]?.[c]).filter((x) => typeof x === "number")), AVERAGEIFS: (s, ...a) => mean(chosen(pick(a)).map(([r, c]) => s.rows[r]?.[c]).filter((x) => typeof x === "number")),
  MAXIFS: (s, ...a) => Math.max(0, ...chosen(pick(a)).map(([r, c]) => s.rows[r]?.[c]).filter((x) => typeof x === "number")), MINIFS: (s, ...a) => { const l = chosen(pick(a)).map(([r, c]) => s.rows[r]?.[c]).filter((x) => typeof x === "number"); return l.length ? Math.min(...l) : 0; },
  ROUND: (a, d) => each((x, k) => safe(() => round(num(x), num(k))), a, d ?? 0), ROUNDUP: (a, d) => each((x, k) => safe(() => round(num(x), num(k), Math.ceil)), a, d ?? 0), ROUNDDOWN: (a, d) => each((x, k) => safe(() => round(num(x), num(k), Math.floor)), a, d ?? 0), TRUNC: (a, d) => round(num(a), num(d ?? 0), Math.floor), INT: m1(Math.floor), ABS: m1(Math.abs), SIGN: m1(Math.sign), SQRT: m1((x) => { if (x < 0) throw NUM; return Math.sqrt(x); }), EXP: m1(Math.exp), LN: m1((x) => { if (x <= 0) throw NUM; return Math.log(x); }), LOG10: m1((x) => { if (x <= 0) throw NUM; return Math.log10(x); }), LOG: (a, b) => { const x = num(a); if (x <= 0) throw NUM; return b === undefined ? Math.log10(x) : Math.log(x) / Math.log(num(b)); },
  POWER: (a, b) => tidy(num(a) ** num(b)), MOD: (a, b) => { const d = num(b), x = num(a); if (!d) throw DIV; return +(x - d * Math.floor(x / d)).toPrecision(15); }, QUOTIENT: (a, b) => { const d = num(b); if (!d) throw DIV; return Math.trunc(num(a) / d); }, PI: () => Math.PI, RAND: () => Math.random(), RANDBETWEEN: (a, b) => { const x = Math.ceil(num(a)); return x + Math.floor(Math.random() * (Math.floor(num(b)) - x + 1)); },
  CEILING: (a, b) => { const k = num(b ?? 1); return k ? +(Math.ceil(+(num(a) / k).toPrecision(14)) * k).toPrecision(15) : 0; }, FLOOR: (a, b) => { const k = num(b ?? 1); if (!k) throw DIV; return +(Math.floor(+(num(a) / k).toPrecision(14)) * k).toPrecision(15); }, MROUND: (a, b) => { const k = num(b); return k ? +(Math.round(num(a) / k) * k).toPrecision(15) : 0; }, EVEN: m1((x) => Math.sign(x) * Math.ceil(Math.abs(x) / 2) * 2), ODD: m1((x) => (x === 0 ? 1 : Math.sign(x) * (Math.ceil((Math.abs(x) - 1) / 2) * 2 + 1))),
  FACT: m1((x) => { let r = 1; for (let i = 2; i <= x; i++) r *= i; return r; }), COMBIN: (n, k) => { let r = 1; n = num(n); k = num(k); for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return Math.round(r); }, GCD: (...a) => numbers(a).reduce((x, y) => { while (y) [x, y] = [y, x % y]; return x; }), LCM: (...a) => numbers(a).reduce((x, y) => { let p = x, q = y; while (q) [p, q] = [q, p % q]; return p ? x * y / p : 0; }), SIN: m1(Math.sin), COS: m1(Math.cos), TAN: m1(Math.tan), ASIN: m1(Math.asin), ACOS: m1(Math.acos), ATAN: m1(Math.atan), ATAN2: (a, b) => Math.atan2(num(b), num(a)), RADIANS: m1((x) => x * Math.PI / 180), DEGREES: m1((x) => x * 180 / Math.PI),
  AND: (...a) => a.flatMap(flat).filter((x) => x !== null && typeof x !== "string").every(bool), OR: (...a) => a.flatMap(flat).filter((x) => x !== null && typeof x !== "string").some(bool), XOR: (...a) => a.flatMap(flat).filter(bool).length % 2 === 1, NOT: (a) => each((x) => safe(() => !bool(x)), a), TRUE: () => true, FALSE: () => false,
  CONCATENATE: (...a) => a.map(str).join(""), CONCAT: (...a) => a.flatMap(flat).map(str).join(""), TEXTJOIN: (d, skip, ...a) => a.flatMap(flat).map(str).filter((x) => x || !bool(skip)).join(str(d)),
  LEFT: (a, n) => each((x, k) => safe(() => [...str(x)].slice(0, num(k)).join("")), a, n ?? 1), RIGHT: (a, n) => each((x, k) => safe(() => { const s = [...str(x)], q = num(k); return q ? s.slice(-q).join("") : ""; }), a, n ?? 1), MID: (a, s, n) => { const f = num(s) - 1; if (f < 0) throw VAL; return [...str(a)].slice(f, f + num(n)).join(""); }, LEN: t1((s) => s.length), UPPER: t1((s) => s.toUpperCase()), LOWER: t1((s) => s.toLowerCase()), PROPER: t1((s) => s.toLowerCase().replace(/(^|[^\p{L}\p{M}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())), TRIM: t1((s) => s.replace(/ +/g, " ").replace(/^ | $/g, "")), CLEAN: t1((s) => s.replace(/[\x00-\x1f]/g, "")),
  SUBSTITUTE: (a, b, c, n) => { const s = str(a), x = str(b), y = str(c); if (!x) return s; if (n === undefined) return s.split(x).join(y); let i = -1; for (let k = num(n); k > 0; k--) { i = s.indexOf(x, i + 1); if (i < 0) return s; } return s.slice(0, i) + y + s.slice(i + x.length); }, REPLACE: (a, s, n, b) => { const t = str(a), i = num(s) - 1; return t.slice(0, i) + str(b) + t.slice(i + num(n)); },
  FIND: (x, a, s) => { const i = str(a).indexOf(str(x), num(s ?? 1) - 1); if (i < 0) throw VAL; return i + 1; }, SEARCH: (x, a, s) => { const from = num(s ?? 1) - 1, m = new RegExp(wild(str(x)).source.slice(1, -1), "i").exec(str(a).slice(from)); if (!m) throw VAL; return m.index + from + 1; }, REPT: (a, n) => { const s = str(a), k = Math.trunc(num(n)); if (k < 0 || s.length * k > 32767) throw VAL; return s.repeat(k); }, EXACT: (a, b) => str(a) === str(b), CHAR: (a) => String.fromCharCode(num(a)), UNICHAR: (a) => String.fromCodePoint(num(a)), CODE: (a) => { const s = str(a); if (!s) throw VAL; return s.charCodeAt(0); }, T: (a) => { const v = one(a); return typeof v === "string" ? v : ""; }, N: (a) => { const v = one(a); return typeof v === "number" ? v : v === true ? 1 : 0; },
  TEXT: (a, f) => each((x) => safe(() => { if (x instanceof Err) throw x; const n = typeof x === "string" ? readNumber(x) ?? readDate(x)?.v ?? x : x ?? 0; return format(n, str(f)).text; }), a), VALUE: (a) => num(typeof one(a) === "string" ? one(a) : num(a)), NUMBERVALUE: (a) => num(a), DOLLAR: (a, d) => format(num(a), `$#,##0${(d === undefined ? 2 : num(d)) > 0 ? `.${"0".repeat(d === undefined ? 2 : num(d))}` : ""}`).text, FIXED: (a, d, no) => { const k = d === undefined ? 2 : num(d); return format(round(num(a), k), `${no && bool(no) ? "0" : "#,##0"}${k > 0 ? `.${"0".repeat(k)}` : ""}`).text; },
  TODAY: () => Math.floor(nowSerial()), NOW: () => nowSerial(), DATE: (y, m, d) => { let Y = num(y); if (Y < 1900) Y += 1900; return toSerial(Y, Math.trunc(num(m)), Math.trunc(num(d))); }, YEAR: m1((n) => fromSerial(n).y), MONTH: m1((n) => fromSerial(n).m), DAY: m1((n) => fromSerial(n).d), WEEKDAY: (n, t) => { const w = fromSerial(num(n)).w, k = t === undefined ? 1 : num(t); return k === 2 ? (w + 6) % 7 + 1 : k === 3 ? (w + 6) % 7 : w + 1; }, HOUR: m1((n) => Math.floor((n % 1) * 24 + 1e-9)), MINUTE: m1((n) => Math.floor((n * 24 % 1) * 60 + 1e-7)), SECOND: m1((n) => Math.round((n * 1440 % 1) * 60) % 60), TIME: (h, m, s) => (num(h) * 3600 + num(m) * 60 + num(s)) / 86400 % 1,
  EDATE: (n, k) => { const x = months(num(n), num(k)); return toSerial(x.y, x.m, x.d); }, EOMONTH: (n, k) => { const x = months(num(n), num(k)); return toSerial(x.y, x.m, x.last); }, DAYS: (a, b) => Math.floor(num(a)) - Math.floor(num(b)), DAYS360: (a, b) => { const x = fromSerial(num(a)), y = fromSerial(num(b)), d = Math.min(x.d, 30); return (y.y - x.y) * 360 + (y.m - x.m) * 30 + (y.d === 31 && d === 30 ? 30 : y.d) - d; }, DATEVALUE: (a) => { const d = readDate(str(a)); if (!d) throw VAL; return Math.floor(d.v); }, TIMEVALUE: (a) => { const d = readDate(str(a)); if (!d) throw VAL; return d.v % 1; },
  DATEDIF: (a, b, k) => { const x = fromSerial(num(a)), y = fromSerial(num(b)), u = str(k).toUpperCase(); if (num(a) > num(b)) throw NUM; const m = (y.y - x.y) * 12 + y.m - x.m - (y.d < x.d ? 1 : 0); return u === "D" ? Math.floor(num(b)) - Math.floor(num(a)) : u === "M" ? m : u === "Y" ? Math.floor(m / 12) : u === "YM" ? m % 12 : u === "MD" ? (y.d >= x.d ? y.d - x.d : (() => { const p = months(num(a), m); return Math.floor(num(b)) - toSerial(p.y, p.m, p.d); })()) : u === "YD" ? (() => { const p = months(num(a), Math.floor(m / 12) * 12); return Math.floor(num(b)) - toSerial(p.y, p.m, p.d); })() : NUM; },
  NETWORKDAYS: (a, b, free) => { let x = Math.floor(num(a)), y = Math.floor(num(b)), n = 0; const o = off(free), s = x > y ? -1 : 1; if (s < 0) [x, y] = [y, x]; if (y - x > 200000) throw NUM; for (; x <= y; x++) if (workday(x) && !o.has(x)) n++; return n * s; }, WORKDAY: (a, k, free) => { let x = Math.floor(num(a)), n = Math.trunc(num(k)); const o = off(free), s = Math.sign(n); if (Math.abs(n) > 100000) throw NUM; while (n) { x += s; if (workday(x) && !o.has(x)) n -= s; } return x; }, WEEKNUM: (a, t) => { const n = Math.floor(num(a)), { y } = fromSerial(n), first = toSerial(y, 1, 1), start = t !== undefined && num(t) === 2 ? 1 : 0; return Math.floor((n - first + (fromSerial(first).w - start + 7) % 7) / 7) + 1; }, ISOWEEKNUM: (a) => { const n = Math.floor(num(a)), th = n - (fromSerial(n).w + 6) % 7 + 3; return Math.floor((th - toSerial(fromSerial(th).y, 1, 1)) / 7) + 1; }, YEARFRAC: (a, b, t) => { const k = t === undefined ? 0 : num(t), d = Math.abs(num(b) - num(a)); return k === 0 ? Math.abs(F.DAYS360(a, b)) / 360 : k === 2 ? d / 360 : k === 3 ? d / 365 : k === 1 ? d / 365.25 : NUM; },
  PMT: (r, n, pv, fv, t) => pmt(num(r), num(n), num(pv), num(fv ?? 0), num(t ?? 0)), FV: (r, n, p, pv, t) => fvOf(num(r), num(n), num(p), num(pv ?? 0), num(t ?? 0)), PV: (r, n, p, fv, t) => { r = num(r); n = num(n); p = num(p); fv = num(fv ?? 0); return r === 0 ? -(p * n + fv) : -(p * (1 + r * num(t ?? 0)) * ((1 + r) ** n - 1) / r + fv) / (1 + r) ** n; }, NPER: (r, p, pv, fv, t) => { r = num(r); p = num(p); pv = num(pv); fv = num(fv ?? 0); if (r === 0) return -(pv + fv) / p; const k = p * (1 + r * num(t ?? 0)) / r; return tidy(Math.log((k - fv) / (k + pv)) / Math.log(1 + r)); }, RATE: (n, p, pv, fv, t, g) => solve((r) => fvOf(r, num(n), num(p), num(pv), num(t ?? 0)) - num(fv ?? 0), num(g ?? 0.1)),
  IPMT: (r, k, n, pv, fv, t) => { r = num(r); k = num(k); const p = pmt(r, num(n), num(pv), num(fv ?? 0), num(t ?? 0)); return fvOf(r, k - 1, p, num(pv), num(t ?? 0)) * r / (num(t ?? 0) ? 1 + r : 1); }, PPMT: (r, k, n, pv, fv, t) => pmt(num(r), num(n), num(pv), num(fv ?? 0), num(t ?? 0)) - F.IPMT(r, k, n, pv, fv, t), NPV: (r, ...a) => { const x = num(r); return sum(numbers(a).map((v, i) => v / (1 + x) ** (i + 1))); }, IRR: (a, g) => { const l = numbers([a]); return solve((r) => sum(l.map((v, i) => v / (1 + r) ** i)), num(g ?? 0.1)); }, SLN: (c, s, n) => (num(c) - num(s)) / num(n), EFFECT: (r, n) => (1 + num(r) / num(n)) ** num(n) - 1, NOMINAL: (r, n) => num(n) * ((1 + num(r)) ** (1 / num(n)) - 1),
  VLOOKUP: (v, t, c, near) => { const k = Math.trunc(num(c)), i = lookup(one(v), t.rows.map((r) => r[0]), near === undefined || bool(near) ? 1 : 0); if (k < 1) throw VAL; if (k > t.w) throw REF; return t.rows[i][k - 1]; }, HLOOKUP: (v, t, c, near) => { const k = Math.trunc(num(c)), i = lookup(one(v), t.rows[0], near === undefined || bool(near) ? 1 : 0); if (k < 1) throw VAL; if (k > t.h) throw REF; return t.rows[k - 1][i]; }, MATCH: (v, l, m) => lookup(one(v), l.flat(), m === undefined ? 1 : Math.sign(num(m))) + 1, LOOKUP: (v, l, r) => (r ?? l).flat()[lookup(one(v), l.flat(), 1)] ?? NA,
  XLOOKUP: (v, l, r, none, m) => { const x = one(v), all = l.flat(), k = m === undefined ? 0 : num(m); let i = all.findIndex((y) => y !== null && !(y instanceof Err) && rank(y) === rank(x ?? 0) && (k === 2 && typeof x === "string" ? wild(x).test(y) : compare(y, x) === 0)); if (i < 0 && (k === 1 || k === -1)) { let best = null; all.forEach((y, q) => { if (y === null || rank(y) !== rank(x)) return; const d = compare(y, x) * k; if (d > 0 && (best === null || compare(y, best) * k < 0)) { best = y; i = q; } }); } if (i < 0) { if (none !== undefined && none !== null) return none; throw NA; } return l.w === 1 ? (r.w === 1 ? r.rows[i]?.[0] ?? null : new List([r.rows[i]])) : r.h === 1 ? r.rows[0][i] ?? null : new List(r.rows.map((q) => [q[i]])); },
  INDEX: (t, r, c) => { t = list(t); let i = num(r ?? 0), j = num(c ?? 0); if (c === undefined && t.h === 1) { j = i; i = 1; } if (i > t.h || j > t.w || i < 0 || j < 0) throw REF; if (!i && t.h > 1) return new List(t.rows.map((x) => [x[(j || 1) - 1]])); if (!j && t.w > 1) return new List([t.rows[(i || 1) - 1]]); return t.rows[(i || 1) - 1][(j || 1) - 1]; }, TRANSPOSE: (t) => { t = list(t); return new List(Array.from({ length: t.w }, (_, c) => t.rows.map((r) => r[c]))); },
  ISBLANK: (a) => one(a) === null, ISNUMBER: (a) => each((x) => typeof x === "number", a), ISTEXT: (a) => each((x) => typeof x === "string", a), ISNONTEXT: (a) => typeof one(a) !== "string", ISLOGICAL: (a) => typeof one(a) === "boolean", ISERROR: (a) => each((x) => x instanceof Err, a), ISERR: (a) => { const v = one(a); return v instanceof Err && v !== NA; }, ISNA: (a) => each((x) => x === NA, a), ISEVEN: (a) => Math.trunc(num(a)) % 2 === 0, ISODD: (a) => Math.trunc(num(a)) % 2 !== 0, NA: () => NA,
};
for (const [a, b] of Object.entries({ "STDEV.S": "STDEV", STDEVP: "STDEV.P", "VAR.S": "VAR", VARP: "VAR.P", "MODE.SNGL": "MODE", "RANK.EQ": "RANK", "PERCENTILE.INC": "PERCENTILE", "QUARTILE.INC": "QUARTILE", "CEILING.MATH": "CEILING", "FLOOR.MATH": "FLOOR" })) F[a] = F[b];
export const known = (name) => name in F || ["IF", "IFS", "IFERROR", "IFNA", "CHOOSE", "SWITCH", "ROW", "COLUMN", "ROWS", "COLUMNS", "OFFSET", "INDIRECT"].includes(name);
const TAKES_ERRORS = new Set(["ISERROR", "ISERR", "ISNA", "ISBLANK", "ISNUMBER", "ISTEXT", "ISNONTEXT", "ISLOGICAL", "COUNT", "COUNTA", "COUNTBLANK"]);

/** Works out the formulas of a workbook. `book` has: sheets [{name, cells}], names(name), size(sheet). `cells.get(key(r, c))` gives {v, f}. */
export const key = (r, c) => r * 16384 + c;
export class Calc {
  constructor(book) { this.book = book; this.done = new Map(); this.busy = new Set(); this.deep = 0; }
  clear() { this.done.clear(); this.unknown = new Set(); }
  sheet(name) { const low = name.toLowerCase(); return this.book.sheets.find((s) => s.name.toLowerCase() === low); }
  cell(sheet, r, c) {
    const x = sheet.cells.get(key(r, c));
    if (!x) return null;
    if (x.f === undefined) return x.v;
    const id = `${sheet.id}!${key(r, c)}`;
    if (this.done.has(id)) return this.done.get(id);
    if (this.busy.has(id)) return E["#CYCLE!"];
    if (this.deep > 700) { this.late = [sheet, r, c]; throw new RangeError("deep"); }
    this.busy.add(id); this.deep++;
    let v;
    try { v = this.run(x.f, sheet, r, c, x.arr); } catch (e) { if (e instanceof Err) v = e; else if (e instanceof Unknown) { v = x.v ?? E["#NAME?"]; (this.unknown ||= new Set()).add(id); } else { throw e; } } finally { this.busy.delete(id); this.deep--; }
    this.done.set(id, v);
    return v;
  }
  /** The value of a cell. Long chains, such as a running total over thousands of rows, are worked out from their far end. */
  value(sheet, r, c) {
    for (let n = 0; ; n++) try { return this.cell(sheet, r, c); } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      this.deep = 0; this.busy.clear();
      if (!this.late || n > 5000) return E["#NUM!"];
      const [s, a, b] = this.late; this.late = null;
      this.value(s, a, b);
    }
  }
  isUnknown(sheet, r, c) { return !!this.unknown?.has(`${sheet.id}!${key(r, c)}`); }
  run(f, sheet, r, c, whole) {
    const v = this.eval(parse(f), { sheet, r, c });
    if (!(v instanceof List)) return v === undefined ? null : v ?? 0;
    if (v.area && !whole) { const a = v.area; if (a.r1 === a.r2 && a.c1 === a.c2) return v.rows[0]?.[0] ?? 0; if (a.c1 === a.c2 && r >= a.r1 && r <= a.r2) return v.rows[r - a.r1]?.[0] ?? 0; if (a.r1 === a.r2 && c >= a.c1 && c <= a.c2) return v.rows[0]?.[c - a.c1] ?? 0; }
    return v.rows[0]?.[0] ?? 0;
  }
  area(t, at) {
    const s = t.sheet === null ? at.sheet : this.sheet(t.sheet);
    if (!s) throw REF;
    const b = t.b || t.a;
    return { sheet: s, r1: Math.min(t.a.r, b.r), c1: Math.min(t.a.c, b.c), r2: Math.max(t.a.r, b.r), c2: Math.max(t.a.c, b.c) };
  }
  read(a, seen) {
    const size = this.book.size(a.sheet), r2 = Math.min(a.r2, Math.max(size.r, a.r1)), c2 = Math.min(a.c2, Math.max(size.c, a.c1)), rows = [];
    for (let r = a.r1; r <= r2; r++) { if (seen && this.book.rowHeight(a.sheet, r) === 0) continue; const row = []; for (let c = a.c1; c <= c2; c++) row.push(this.cell(a.sheet, r, c)); rows.push(row); }
    return new List(rows, a);
  }
  eval(n, at) {
    if ("v" in n) return n.v;
    if (n.ref) { const a = this.area(n.ref, at); return n.ref.b ? this.read(a) : this.cell(a.sheet, a.r1, a.c1); }
    if (n.name) { const f = this.book.nameOf(n.name, at.sheet); if (f === undefined || f === null) throw new Unknown(n.name); return this.eval(parse(f), at); }
    if (n.op === "neg") return each((x) => safe(() => -num(x)), this.eval(n.left, at));
    if (n.op === "%") return each((x) => safe(() => num(x) / 100), this.eval(n.left, at));
    if (n.op) return each((a, b) => pair(n.op, a, b), this.eval(n.left, at), this.eval(n.right, at));
    const a = n.args, get = (i) => (a[i] === undefined ? undefined : this.eval(a[i], at)), yes = (i) => { const v = one(get(i)); if (v instanceof Err) throw v; return bool(v); };
    switch (n.fn) {
      case "IF": { const t = get(0); if (t instanceof List && t.h * t.w > 1) return each((x, p, q) => safe(() => (bool(x) ? p : q)), t, get(1) ?? true, a[2] ? get(2) : false); return yes(0) ? (a[1]?.gap ? 0 : get(1)) : a[2] ? get(2) : false; }
      case "IFS": for (let i = 0; i + 1 < a.length; i += 2) if (yes(i)) return get(i + 1); throw NA;
      case "IFERROR": { const v = safe(() => get(0)); return v instanceof List ? each((x, y) => (x instanceof Err ? y : x), v, get(1) ?? "") : v instanceof Err ? get(1) ?? 0 : v; }
      case "IFNA": { const v = safe(() => get(0)); return v === NA ? get(1) : v; }
      case "CHOOSE": { const i = Math.trunc(num(get(0))); if (i < 1 || i >= a.length) throw VAL; return get(i); }
      case "SWITCH": { const v = one(get(0)); let i = 1; for (; i + 1 < a.length; i += 2) if (compare(v, one(get(i))) === 0) return get(i + 1); if (i < a.length) return get(i); throw NA; }
      case "ROW": case "COLUMN": { if (!a[0]) return (n.fn === "ROW" ? at.r : at.c) + 1; const x = this.where(a[0], at); return (n.fn === "ROW" ? x.r1 : x.c1) + 1; }
      case "ROWS": case "COLUMNS": { if (a[0].ref) { const x = this.area(a[0].ref, at); return n.fn === "ROWS" ? x.r2 - x.r1 + 1 : x.c2 - x.c1 + 1; } const x = list(get(0)); return n.fn === "ROWS" ? x.h : x.w; }
      case "OFFSET": case "INDIRECT": { const x = this.where(n, at); return x.r1 === x.r2 && x.c1 === x.c2 ? this.cell(x.sheet, x.r1, x.c1) : this.read(x); }
    }
    if (n.fn === "SUBTOTAL") { const k = num(get(0)); return safe(() => F.SUBTOTAL(k, ...a.slice(1).map((x) => { const p = this.where(x, at); return this.read(p, k > 100 || !!p.sheet.filter); }))); } // rows that a filter hides don't count
    const f = F[n.fn];
    if (!f) throw new Unknown(n.fn);
    const vals = a.map((x) => (x.gap ? undefined : x.ref && !x.ref.b && NEEDS_LIST.has(n.fn) ? this.read(this.area(x.ref, at)) : TAKES_ERRORS.has(n.fn) ? safe(() => this.eval(x, at)) : this.eval(x, at)));
    if (!TAKES_ERRORS.has(n.fn)) for (const v of vals) if (v instanceof Err) return v;
    try { return f(...vals); } catch (e) { if (e instanceof TypeError) throw VAL; throw e; } // such as a missing list
  }
  /** The place that a reference, OFFSET or INDIRECT points at. */
  where(n, at) {
    if (n.ref) return this.area(n.ref, at);
    if (n.fn === "INDIRECT") { const t = str(this.eval(n.args[0], at)); let list; try { list = tokens(t); } catch { throw REF; } if (list.length !== 1 || list[0].kind !== "ref") { const f = this.book.nameOf(t, at.sheet); if (!f) throw REF; return this.where(parse(f), at); } return this.area(list[0], at); }
    if (n.fn === "OFFSET") { const x = this.where(n.args[0], at), k = n.args.slice(1).map((y) => (y.gap ? null : num(this.eval(y, at)))), r1 = x.r1 + Math.trunc(k[0] || 0), c1 = x.c1 + Math.trunc(k[1] || 0), h = k[2] ?? x.r2 - x.r1 + 1, w = k[3] ?? x.c2 - x.c1 + 1; if (r1 < 0 || c1 < 0 || h < 1 || w < 1) throw REF; return { sheet: x.sheet, r1, c1, r2: r1 + h - 1, c2: c1 + w - 1 }; }
    if (n.name) { const f = this.book.nameOf(n.name, at.sheet); if (f) return this.where(parse(f), at); }
    throw VAL;
  }
}
// A single cell given to these counts as a list: text in it is passed over, not an error.
const NEEDS_LIST = new Set(["SUM", "PRODUCT", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "COUNTBLANK", "MEDIAN", "MODE", "STDEV", "STDEV.S", "STDEV.P", "VAR", "VAR.S", "VAR.P", "SUMIF", "SUMIFS", "COUNTIF", "COUNTIFS", "AVERAGEIF", "AVERAGEIFS", "MAXIFS", "MINIFS", "SUBTOTAL", "RANK", "RANK.EQ", "MATCH", "VLOOKUP", "HLOOKUP", "XLOOKUP", "LOOKUP", "AND", "OR", "NPV", "IRR", "SUMSQ"]);
