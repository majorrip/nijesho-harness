// Requests to the app itself. A second argument makes it a change.
export async function ask(path, body, query) {
  const raw = body instanceof Blob || body instanceof ArrayBuffer;
  let r;
  try {
    r = await fetch(`/api/${path}${query ? `?${new URLSearchParams(query)}` : ""}`, body === undefined ? {} : { method: "POST", body: raw ? body : JSON.stringify(body), headers: raw ? {} : { "content-type": "application/json" } });
  } catch { throw new Error("Nijesho Harness does not answer. Close this window and open it again."); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* a short text */ }
  if (!r.ok) throw new Error(data?.detail || text || `Something went wrong (${r.status}).`);
  return data;
}
