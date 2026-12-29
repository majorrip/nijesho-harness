// Text from an AI becomes page elements one by one, so nothing in it can run as code.
const el = (tag, ...kids) => { const e = document.createElement(tag); e.append(...kids); return e; };

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s](?:[^*]*[^*\s])?)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)"']*[^\s<>)"'.,;:!?])/g;

function inline(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    out.push(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) out.push(el("code", m[1]));
    else if (m[2] || m[3]) out.push(el("b", ...inline(m[2] || m[3])));
    else if (m[4]) out.push(el("i", ...inline(m[4])));
    else out.push(link(m[5] || m[7], m[6] || m[7]));
  }
  out.push(text.slice(last));
  return out.filter((x) => x !== "");
}

function link(text, address) {
  const a = el("a", text);
  a.href = address;
  a.title = address; // an answer can name one place and link to another
  a.addEventListener("click", (e) => { e.preventDefault(); dispatchEvent(new CustomEvent("page", { detail: address })); });
  return a;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const LIST = /^(\s*)([-*•]|\d+[.)]|[০-৯]+[.)।])\s+(.*)/;

export function markdown(text) {
  const box = el("div"), lines = text.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length;) {
    const line = lines[i], fence = line.match(/^\s*(```+|~~~+)(.*)/);
    if (fence) {
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
      i++;
      box.append(codeBox(code.join("\n"), fence[2].trim()));
    } else if (!line.trim()) i++;
    else if (/^#{1,6}\s/.test(line)) { const n = line.match(/^#+/)[0].length; box.append(el(`h${Math.min(6, n + 2)}`, ...inline(line.slice(n).trim()))); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { box.append(el("hr")); i++; }
    else if (line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || "") && lines[i + 1].includes("-")) {
      const head = cells(line), right = cells(lines[i + 1]).map((c) => /-:$/.test(c)), rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      const number = head.map((_, c) => right[c] || rows.length > 0 && rows.every((r) => /^[\s৳$€£+\-\d০-৯.,%]*$/.test(r[c] || "")));
      const row = (tag, list) => el("tr", ...head.map((_, c) => { const x = el(tag, ...inline(list[c] || "")); if (number[c]) x.className = "n"; return x; }));
      const wrap = el("div", el("table", el("thead", row("th", head)), el("tbody", ...rows.map((r) => row("td", r)))));
      wrap.className = "wide";
      box.append(wrap);
    } else if (LIST.test(line)) i = list(lines, i, box);
    else if (/^\s*>/.test(line)) {
      const part = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) part.push(lines[i].replace(/^\s*>\s?/, ""));
      box.append(el("blockquote", ...markdown(part.join("\n")).childNodes));
    } else {
      const p = el("p");
      for (let first = true; i < lines.length && lines[i].trim() && (first || !/^\s*(```|~~~|#{1,6}\s|>)/.test(lines[i]) && !LIST.test(lines[i]) && !(lines[i].includes("|") && /^[\s|:-]+$/.test(lines[i + 1] || "") && lines[i + 1])); i++, first = false) p.append(...(first ? [] : [el("br")]), ...inline(lines[i].trim()));
      box.append(p);
    }
  }
  return box;
}

function list(lines, i, box) {
  const [, indent, mark] = lines[i].match(LIST), depth = indent.length, ordered = /[\d০-৯]/.test(mark), out = el(ordered ? "ol" : "ul");
  if (ordered && /^\d/.test(mark)) out.start = parseInt(mark);
  let item = null;
  for (; i < lines.length; i++) {
    const m = lines[i].match(LIST);
    if (!m) {
      if (!lines[i].trim()) { const next = lines[i + 1]?.match(LIST); if (!next || next[1].length < depth) break; continue; }
      if (item && /^\s/.test(lines[i])) { item.append(el("br"), ...inline(lines[i].trim())); continue; }
      break;
    }
    if (m[1].length > depth + 1 && item) { i = list(lines, i, item) - 1; continue; }
    if (m[1].length < depth || ordered !== /[\d০-৯]/.test(m[2])) break;
    item = el("li", ...inline(m[3]));
    out.append(item);
  }
  box.append(out);
  return i;
}

function codeBox(code, kind) {
  const copy = el("button", "Copy"), top = el("div", el("span", kind || "Code"), copy), box = el("div", top, el("pre", el("code", code)));
  copy.type = "button";
  copy.className = "mini";
  copy.addEventListener("click", async () => { await navigator.clipboard.writeText(code); copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy"; }, 1500); });
  box.className = "code";
  return box;
}

/** What is taken out and what is put in, line by line, with a little of the text around it. */
export function difference(before, after) {
  const a = before == null ? [] : before.split("\n"), b = (after ?? "").split("\n"), box = el("div");
  let from = 0, end = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const rows = changes(a.slice(from, a.length - end), b.slice(from, b.length - end));
  const all = [...a.slice(Math.max(0, from - 2), from).map((t) => ["", t]), ...rows, ...a.slice(a.length - end, a.length - end + 2).map((t) => ["", t])];
  for (const [kind, t] of all.slice(0, 300)) { const line = el(kind === "+" ? "ins" : kind === "-" ? "del" : "span", t || " "); box.append(line); }
  if (all.length > 300) box.append(el("span", `… and ${all.length - 300} more lines`));
  if (!rows.length) box.append(el("span", "The text is the same."));
  return box;
}

function changes(a, b) {
  if (a.length * b.length > 1e6) return [...a.map((t) => ["-", t]), ...b.map((t) => ["+", t])];
  const same = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push(["", a[i++]]); j++; }
    else if (j >= b.length || i < a.length && same[i + 1][j] >= same[i][j + 1]) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  return out;
}
