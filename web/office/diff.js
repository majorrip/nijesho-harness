/** What to do to get from list a to list b: [0, n] keep n, [-1, n] leave out n, [1, n] add n. */
export function diffWords(a, b) {
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), out = [], push = (k, n) => { if (!n) return; const l = out.at(-1); if (l && l[0] === k) l[1] += n; else out.push([k, n]); };
  push(0, s);
  if (x.length * y.length > 4_000_000 || !x.length || !y.length) { push(-1, x.length); push(1, y.length); } else {
    const w = y.length + 1, t = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { push(0, 1); i++; j++; } else if (j >= y.length || i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1]) { push(-1, 1); i++; } else { push(1, 1); j++; }
    }
  }
  push(0, e);
  return out;
}
