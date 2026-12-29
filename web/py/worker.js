// Python in a separate thread of the browser. It has its own in-memory disk and is thrown away if it hangs.
import { loadPyodide } from "./pyodide.mjs";

const ready = (async () => {
  const py = await loadPyodide({ indexURL: new URL("./", import.meta.url).href });
  const get = async (name) => new Uint8Array(await (await fetch(new URL("./" + name, import.meta.url))).arrayBuffer());
  py.FS.mkdirTree("/lib/nijesho");
  for (const wheel of ["et_xmlfile-2.0.0-py3-none-any.whl", "openpyxl-3.1.5-py2.py3-none-any.whl"]) py.unpackArchive(await get(wheel), "wheel", { extractDir: "/lib/nijesho" });
  py.FS.writeFile("/lib/nijesho/helpers.py", await get("helpers.py"));
  py.runPython("import sys; sys.path.append('/lib/nijesho')");
  return py.pyimport("helpers");
})();
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ ready: false, error: String(e) }));

onmessage = async ({ data: { id, op, args } }) => {
  try {
    const h = await ready;
    if (op === "text") return postMessage({ id, value: h.to_text(args.path, toPy(h, args.data)) });
    if (op === "docx") {
      const out = h.to_docx(args.markdown);
      return postMessage({ id, value: out.toJs() });
    }
    if (op === "xlsx") return postMessage({ id, value: h.to_xlsx(args.csv).toJs() });
    const files = toPy(h, args.files);
    const [out, ok, changed] = h.run(args.code, files, args.name || "script.py").toJs({ dict_converter: (x) => new Map(x) });
    postMessage({ id, value: { out, ok, changed: [...changed] } });
  } catch (e) {
    postMessage({ id, error: String(e.message || e).split("\n").filter(Boolean).pop() });
  }
};

let convert;
function toPy(h, value) {
  convert ||= h.convert;
  return convert(value);
}
