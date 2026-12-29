// The small box on top of other programs. It asks in a chat of its own, which can be continued in the window.
import { ask } from "./server.js";
import { markdown } from "./text.js";

const [form, box, answer, more] = ["form", "input", "#answer", "#more"].map((q) => document.querySelector(q));
let chat = "", asked = false, busy = false;

const show = (text, wait) => { answer.replaceChildren(markdown(text)); answer.classList.toggle("wait", !!wait); };
const close = () => ask("front", { quick: false }).catch(() => {});

async function look() { // dark or light, like the window
  const { settings } = await ask("start");
  document.body.classList.toggle("dark", settings.mode === "dark" || settings.mode === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
}

window.opened = () => { look().catch(() => {}); if (!busy) { asked = false; chat = ""; box.value = ""; answer.replaceChildren(); more.hidden = true; } box.focus(); };

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = box.value.trim();
  if (!text || busy) return;
  busy = true;
  show("Thinking…", true);
  more.hidden = false;
  try {
    if (!asked) chat = (await ask("chat", {})).id;
    asked = true;
    await ask("send", { chat, text });
    box.value = "";
  } catch (x) { busy = false; show(x.message); }
});

new EventSource("/api/events").onmessage = async ({ data }) => {
  const e = JSON.parse(data);
  if (!chat || e.chat !== chat || e.thread) return;
  if (e.t === "live") {
    if (e.live.ask) show("Nijesho needs your answer. Continue in Nijesho Harness to see the question.");
    else if (e.live.text) show(e.live.text);
  } else if (e.t === "end") {
    busy = false;
    const { messages } = await ask("chat", undefined, { id: chat }), last = messages.at(-1);
    show(last?.more?.error === "NO_AI" ? "No AI is connected yet. Continue in Nijesho Harness to connect one." : last?.more?.error || last?.text || "Stopped.");
  }
};
more.querySelector("button").addEventListener("click", () => ask("front", { chat }).catch(() => {}));
addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
window.opened();
