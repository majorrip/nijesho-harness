// Draws the screen (screen.js) and changes only what is different since the last time.
const SVG = "http://www.w3.org/2000/svg";
const EVENTS = { onDoubleClick: "dblclick", onMouseEnter: "mouseenter", onMouseLeave: "mouseleave" };

const look = (path, scope) => {
  let v = path[0] in scope ? scope[path[0]] : undefined;
  for (let i = 1; i < path.length && v != null; i++) v = v[path[i]];
  return v;
};
const show = (v) => (v == null || v === false || v === true ? "" : String(v));
const read = (x, scope) => (typeof x === "string" ? x : x.v ? look(x.v, scope) : x.p.map((p) => (typeof p === "string" ? p : show(look(p.v, scope)))).join(""));

// Every piece is an object with nodes() and update(scope), and remove().
function make(n, scope, svg) {
  if (typeof n === "string") return still(document.createTextNode(n));
  if (n.v || n.p) return text(n, scope);
  if (n.i) return choice(n, scope, svg);
  if (n.f) return loop(n, scope, svg);
  return element(n, scope, svg);
}
const still = (node) => ({ nodes: () => [node], update() {}, remove: () => node.remove() });

function text(n, scope) {
  let last = show(read(n, scope));
  const node = document.createTextNode(last);
  return { nodes: () => [node], remove: () => node.remove(), update(s) { const now = show(read(n, s)); if (now !== last) node.data = last = now; } };
}

function choice(n, scope, svg) {
  const mark = document.createComment("");
  let kids = look(n.i, scope) ? n.k.map((k) => make(k, scope, svg)) : null;
  return {
    nodes: () => [...(kids ? kids.flatMap((k) => k.nodes()) : []), mark],
    remove() { kids?.forEach((k) => k.remove()); mark.remove(); },
    update(s) {
      const on = !!look(n.i, s);
      if (on && kids) kids.forEach((k) => k.update(s));
      else if (on) { kids = n.k.map((k) => make(k, s, svg)); mark.before(...kids.flatMap((k) => k.nodes())); }
      else if (kids) { kids.forEach((k) => k.remove()); kids = null; }
    },
  };
}

function loop(n, scope, svg) {
  const mark = document.createComment("");
  const inner = (s, item) => { const o = Object.create(s); o[n.a] = item; return o; };
  const row = (s, item, key) => ({ key, kids: n.k.map((k) => make(k, inner(s, item), svg)) });
  const keys = (list) => { const seen = new Set(); return list.map((x, i) => { let k = x?.key ?? i; if (seen.has(k)) k = `${k}#${i}`; seen.add(k); return k; }); };
  const list = (s) => look(n.f, s) || [];
  const first = list(scope), names = keys(first);
  let rows = first.map((x, i) => row(scope, x, names[i]));
  const nodesOf = (r) => r.kids.flatMap((k) => k.nodes());
  return {
    nodes: () => [...rows.flatMap(nodesOf), mark],
    remove() { rows.forEach((r) => r.kids.forEach((k) => k.remove())); mark.remove(); },
    update(s) {
      const items = list(s), now = keys(items), old = new Map(rows.map((r) => [r.key, r])), keep = new Set(now);
      for (const r of rows) if (!keep.has(r.key)) r.kids.forEach((k) => k.remove());
      const same = rows.length === now.length && rows.every((r, i) => r.key === now[i]);
      const next = items.map((x, i) => {
        const r = old.get(now[i]);
        if (!r) return row(s, x, now[i]);
        const o = inner(s, x);
        r.kids.forEach((k) => k.update(o));
        return r;
      });
      if (!same) {
        let after = mark;
        for (let i = next.length - 1; i >= 0; i--) {
          const nodes = nodesOf(next[i]);
          if (nodes.length && nodes[nodes.length - 1].nextSibling !== after) after.before(...nodes);
          if (nodes.length) after = nodes[0];
        }
      }
      rows = next;
    },
  };
}

function element(n, scope, svg) {
  svg ||= n.t === "svg";
  const el = svg ? document.createElementNS(SVG, n.t) : document.createElement(n.t);
  const live = [], on = {};
  for (const [name, value] of Object.entries(n.a || {})) {
    if (/^on[A-Z]/.test(name)) {
      const kind = name === "onChange" ? (n.t === "select" || /checkbox|radio|file/.test(n.a.type) ? "change" : "input") : EVENTS[name] || name.slice(2).toLowerCase();
      on[name] = look(value.v, scope);
      el.addEventListener(kind, (e) => on[name]?.(e));
      live.push((s) => { on[name] = look(value.v, s); });
    } else if (typeof value === "string") set(el, name, value);
    else {
      let last = read(value, scope);
      set(el, name, last);
      live.push((s) => { const now = read(value, s); if (now !== last || name === "value" || name === "checked") set(el, name, (last = now)); });
    }
  }
  const kids = n.k.map((k) => make(k, scope, svg));
  el.append(...kids.flatMap((k) => k.nodes()));
  if (n.t === "select" && n.a?.value) set(el, "value", read(n.a.value, scope));
  return { nodes: () => [el], remove: () => el.remove(), update(s) { for (const f of live) f(s); for (const k of kids) k.update(s); } };
}

let composing = null; // a Bangla keyboard builds letters step by step, and must not be interrupted
addEventListener("compositionstart", (e) => { composing = e.target; }, true);
addEventListener("compositionend", () => { composing = null; }, true);

function set(el, name, v) {
  if (name === "value" && "value" in el && el.tagName !== "BUTTON" && el.tagName !== "LI") { const t = show(v); if (el !== composing && el.value !== t) el.value = t; }
  else if (name === "checked" || name === "disabled" || name === "open") el[name] = v === "" || !!v;
  else if (name === "html") { if (v instanceof Node ? el.firstChild !== v : el.innerHTML !== v) el.replaceChildren(v instanceof Node ? v : document.createTextNode(show(v))); }
  else if (v == null || v === false && !name.startsWith("aria-")) el.removeAttribute(name);
  else el.setAttribute(name, v === true && !name.startsWith("aria-") ? "" : String(v));
}

export class Screen {
  state = {};
  #waiting = false;
  #parts = null;
  setState(change) {
    this.state = { ...this.state, ...(typeof change === "function" ? change(this.state) : change) };
    if (!this.#waiting) { this.#waiting = true; queueMicrotask(() => this.draw()); }
  }
  mount(place, screen) {
    const s = this.renderVals();
    this.#parts = screen.map((n) => make(n, s, false));
    place.replaceChildren(...this.#parts.flatMap((p) => p.nodes()));
    this.componentDidMount?.();
  }
  draw() {
    this.#waiting = false;
    if (!this.#parts) return;
    const s = this.renderVals();
    for (const p of this.#parts) p.update(s);
    this.drawn?.();
  }
}

/** A page element with its properties and children, for the parts that are not made from ui/screen.html. */
export function h(tag, o = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(o)) {
    if (k === "style") e.style.cssText = v;
    else if (k === "ariaLabel") e.setAttribute("aria-label", v);
    else if (k.startsWith("data-") || k === "role") e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...kids.filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}

export function icon(d, size = 20) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  p.setAttribute("d", d);
  s.append(p);
  return s;
}
