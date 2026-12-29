// An Office file is a zip with XML parts. A part that was not touched is written back byte for byte, so nothing is lost
// that these editors don't know.
const MAX = 400_000_000;
/** `most`: a part that unpacks to more than the file says is a trap to fill the memory, and stops there. */
const pump = async (bytes, stream, most = Infinity) => {
  let got = 0;
  const count = new TransformStream({ transform(b, to) { got += b.length; if (got > most) throw new Error("This file could not be opened. A part of it is damaged."); to.enqueue(b); } });
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream).pipeThrough(count)).arrayBuffer());
};
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (let i = 0; i < b.length; i++) c = (c >>> 8) ^ TABLE[(c ^ b[i]) & 255]; return ~c >>> 0; };
export const RELS = "http://schemas.openxmlformats.org/package/2006/relationships", R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export class Package {
  /** @param {ArrayBuffer} data */
  constructor(data) {
    const v = new DataView(data), all = new Uint8Array(data), text = new TextDecoder(), bad = () => { throw new Error("This file could not be opened. It may be damaged or password protected."); };
    let end = data.byteLength - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) bad();
    this.parts = new Map();
    this.docs = new Map();
    let at = v.getUint32(end + 16, true), total = 0;
    for (let n = v.getUint16(end + 10, true); n > 0; n--) {
      if (at + 46 > data.byteLength || v.getUint32(at, true) !== 0x02014b50) bad();
      const method = v.getUint16(at + 10, true), sum = v.getUint32(at + 16, true), packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true), nl = v.getUint16(at + 28, true), xl = v.getUint16(at + 30, true), cl = v.getUint16(at + 32, true), place = v.getUint32(at + 42, true);
      const name = text.decode(all.subarray(at + 46, at + 46 + nl)), from = place + 30 + v.getUint16(place + 26, true) + v.getUint16(place + 28, true);
      total += size;
      if (method !== 0 && method !== 8 || total > MAX) bad();
      if (!name.endsWith("/")) this.parts.set(name, { method, sum, size, packed: all.subarray(from, from + packed) });
      at += 46 + nl + xl + cl;
    }
    if (!this.parts.has("[Content_Types].xml")) bad();
  }
  has(name) { return this.parts.has(name); }
  async bytes(name) { const p = this.parts.get(name); return p?.fresh ? p.fresh : p ? p.method ? pump(p.packed, new DecompressionStream("deflate-raw"), p.size) : p.packed : null; }
  async text(name) { const b = await this.bytes(name); return b && new TextDecoder().decode(b); }
  /** The XML of a part. The same document comes back each time, and changes to it are saved after `touch`. */
  async xml(name) {
    if (this.docs.has(name)) return this.docs.get(name).doc;
    const t = await this.text(name);
    if (t === null) return null;
    const doc = new DOMParser().parseFromString(t.replace(/^\uFEFF/, ""), "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("This file could not be opened. A part of it is damaged.");
    this.docs.set(name, { doc, dirty: false });
    return doc;
  }
  touch(name) { const d = this.docs.get(name); if (d) d.dirty = true; }
  put(name, bytes) { this.docs.delete(name); this.parts.set(name, { fresh: typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes }); }
  putXml(name, text) { this.put(name, ""); const doc = new DOMParser().parseFromString(text, "application/xml"); this.docs.set(name, { doc, dirty: true }); return doc; }
  drop(name) { this.parts.delete(name); this.docs.delete(name); }

  // ---------- links between parts ----------
  relsOf(name) { if (name === "/") return "_rels/.rels"; const i = name.lastIndexOf("/"); return `${name.slice(0, i + 1)}_rels/${name.slice(i + 1)}.rels`; }
  async rels(name) {
    const file = this.relsOf(name), doc = await this.xml(file), base = name === "/" ? "" : name.slice(0, name.lastIndexOf("/") + 1), out = new Map();
    for (const r of doc ? doc.documentElement.children : []) {
      const to = r.getAttribute("Target"), away = r.getAttribute("TargetMode") === "External";
      out.set(r.getAttribute("Id"), { type: r.getAttribute("Type").split("/").pop(), away, target: away ? to : this.path(base, to) });
    }
    return out;
  }
  path(base, to) { if (to.startsWith("/")) return to.slice(1); const p = base.split("/").slice(0, -1); for (const x of to.split("/")) x === ".." ? p.pop() : x !== "." && p.push(x); return p.join("/"); }
  async link(name, type, target, away) {
    const file = this.relsOf(name), doc = await this.xml(file) || this.putXml(file, `<Relationships xmlns="${RELS}"/>`), used = new Set([...doc.documentElement.children].map((r) => r.getAttribute("Id")));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const r = doc.createElementNS(RELS, "Relationship");
    for (const [k, v] of Object.entries({ Id: `rId${n}`, Type: `${R}/${type}`, Target: target, ...(away ? { TargetMode: "External" } : {}) })) r.setAttribute(k, v);
    doc.documentElement.append(r);
    this.touch(file);
    return `rId${n}`;
  }
  async unlink(name, id) { const file = this.relsOf(name), doc = await this.xml(file); [...doc?.documentElement.children || []].find((r) => r.getAttribute("Id") === id)?.remove(); this.touch(file); }
  async kind(name, type) { // say what a new part is
    const doc = await this.xml("[Content_Types].xml"), root = doc.documentElement, ns = root.namespaceURI, end = name.split(".").pop().toLowerCase();
    if (type.startsWith("image/")) {
      if (![...root.children].some((x) => x.localName === "Default" && x.getAttribute("Extension").toLowerCase() === end)) { const d = doc.createElementNS(ns, "Default"); d.setAttribute("Extension", end); d.setAttribute("ContentType", type); root.prepend(d); }
    } else if (![...root.children].some((x) => x.getAttribute("PartName") === `/${name}`)) { const o = doc.createElementNS(ns, "Override"); o.setAttribute("PartName", `/${name}`); o.setAttribute("ContentType", type); root.append(o); }
    this.touch("[Content_Types].xml");
  }
  async unkind(name) { const doc = await this.xml("[Content_Types].xml"); [...doc.documentElement.children].find((x) => x.getAttribute("PartName") === `/${name}`)?.remove(); this.touch("[Content_Types].xml"); }
  free(pattern) { for (let n = 1; ; n++) if (!this.parts.has(pattern.replace("#", n))) return pattern.replace("#", n); }
  /** A picture of the file as an address that the page can show. */
  async picture(name) {
    const b = await this.bytes(name), end = name.split(".").pop().toLowerCase(), type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml" }[end];
    if (!b || !type) return ""; // EMF and WMF drawings of Windows can't be shown. They stay in the file
    const url = URL.createObjectURL(new Blob([b], { type }));
    (this.urls ||= []).push(url);
    return url;
  }
  close() { this.urls?.forEach((u) => URL.revokeObjectURL(u)); }

  async save() {
    for (const [name, d] of this.docs) if (d.dirty) {
      const t = new XMLSerializer().serializeToString(d.doc);
      this.parts.set(name, { fresh: new TextEncoder().encode(t.startsWith("<?xml") ? t : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${t}`) });
      d.dirty = false;
    }
    const out = [], list = [], enc = new TextEncoder();
    let at = 0;
    const names = [...this.parts.keys()].sort((a, b) => (b === "[Content_Types].xml") - (a === "[Content_Types].xml"));
    for (const name of names) {
      const p = this.parts.get(name);
      if (p.fresh) { const b = p.fresh; Object.assign(p, { method: 8, sum: crc(b), size: b.length, packed: await pump(b, new CompressionStream("deflate-raw")) }); delete p.fresh; }
      const n = enc.encode(name), head = new Uint8Array(30 + n.length), v = new DataView(head.buffer);
      const rest = (o) => { v2(o, 0, 0x0800); v2(o, 2, p.method); v2(o, 4, 0); v2(o, 6, 0x21); v4(o, 8, p.sum); v4(o, 12, p.packed.length); v4(o, 16, p.size); v2(o, 20, n.length); v2(o, 22, 0); };
      let view = v;
      const v2 = (o, i, x) => view.setUint16(o + i, x, true), v4 = (o, i, x) => view.setUint32(o + i, x, true);
      v4(0, 0, 0x04034b50); v2(0, 4, 20); rest(6); head.set(n, 30);
      const dir = new Uint8Array(46 + n.length);
      view = new DataView(dir.buffer);
      v4(0, 0, 0x02014b50); v2(0, 4, 20); v2(0, 6, 20); rest(8); v4(0, 42, at); dir.set(n, 46);
      out.push(head, p.packed); list.push(dir);
      at += head.length + p.packed.length;
    }
    const size = list.reduce((s, d) => s + d.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, list.length, true); v.setUint16(10, list.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
    return new Blob([...out, ...list, end]);
  }
}

/** Short ways to work with XML: children by name, attributes, new elements. */
export const kid = (e, name) => { for (const x of e?.children || []) if (x.localName === name) return x; return null; };
export const kids = (e, name) => [...e?.children || []].filter((x) => x.localName === name);
/** A colour from a file, never anything else that stands there. */
export const ink = (v) => (/^[0-9a-f]{6}$/i.test(v || "") ? v : "000000");
export const deep = (e, ...names) => names.reduce((x, n) => x && kid(x, n), e);
export const attr = (e, name) => { if (!e) return null; for (const a of e.attributes) if (a.localName === name) return a.value; return null; };
/** Put a child at its place: Office wants the children of some elements in a fixed order. */
export function place(parent, child, order) {
  const at = order.indexOf(child.localName), next = [...parent.children].find((x) => order.indexOf(x.localName) > at && order.includes(x.localName));
  kid(parent, child.localName)?.remove();
  parent.insertBefore(child, next?.parentNode === parent ? next : null);
  return child;
}
export const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
