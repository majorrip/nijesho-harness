// Runs Python for a job, in a worker that is thrown away when it hangs.
let worker = null, loaded, fail, jobs = new Map(), next = 1, rest;

function start() {
  clearTimeout(rest);
  if (worker) return;
  worker = new Worker(new URL("./py/worker.js", import.meta.url), { type: "module" });
  loaded = new Promise((ok, no) => {
    fail = no;
    worker.onmessage = ({ data }) => {
      if (data.ready !== undefined) return data.ready ? ok() : no(new Error("Python could not start."));
      const job = jobs.get(data.id);
      if (!job) return;
      jobs.delete(data.id);
      clearTimeout(job.timer);
      data.error ? job.no(new Error(data.error)) : job.ok(data.value);
    };
  });
  loaded.catch(() => {});
  worker.onerror = () => stop("Python could not start.");
}

function stop(reason) {
  fail?.(new Error(reason));
  worker?.terminate();
  worker = null;
  for (const j of jobs.values()) { clearTimeout(j.timer); j.no(new Error(reason)); }
  jobs.clear();
}

async function call(op, args, seconds) {
  start();
  await loaded;
  try {
    return await new Promise((ok, no) => {
      const id = next++;
      jobs.set(id, { ok, no, timer: setTimeout(() => stop(`Stopped after ${seconds} seconds. The code may have an endless loop.`), seconds * 1000) });
      worker.postMessage({ id, op, args });
    });
  } finally {
    clearTimeout(rest);
    rest = setTimeout(() => jobs.size || stop("Python was closed."), 120000); // give its memory back
  }
}

const cache = new Map(); // files that did not change are not sent again

export async function run({ chat, code, name, files }) {
  try {
    const got = await Promise.all(files.map(async ([path, version]) => {
      const key = `${chat}\n${path}\n${version}`;
      if (!cache.has(key)) {
        const r = await fetch(`/api/raw?${new URLSearchParams({ chat, path })}`);
        if (!r.ok) throw new Error(`${path} could not be read.`);
        cache.set(key, new Uint8Array(await r.arrayBuffer()));
      }
      return [path, cache.get(key)];
    }));
    const now = new Set(files.map(([path, version]) => `${chat}\n${path}\n${version}`));
    for (const k of cache.keys()) if (!now.has(k)) cache.delete(k);
    const { out, ok, changed } = await call("run", { code, files: new Map(got), name: name || "script.py" }, 90);
    return { out, ok, changed: changed.map(([path, data]) => [path, base64(data)]) };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

function base64(data) {
  let text = "";
  for (let i = 0; i < data.length; i += 32768) text += String.fromCharCode(...data.subarray(i, i + 32768));
  return btoa(text);
}
