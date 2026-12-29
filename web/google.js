// The Email and Calendar pages. The Rust part (rust/src/google.rs) talks to Google.
import { ask } from "./server.js";
import { h } from "./dom.js";

const FOLDERS = [["inbox", "Inbox"], ["unread", "Unread"], ["star", "Starred"], ["sent", "Sent"], ["draft", "Drafts"], ["all", "All mail"], ["trash", "Bin"]];
const LINKS = /\u0001([^\u0001]*)\u0002([^\u0001]*)\u0003|(https?:\/\/[^\s<>"'\u0001-\u0003]+[^\s<>"'.,;:!?)\]\u0001-\u0003])/g;
const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const date = (s) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
const plus = (s, n) => { const d = date(s); d.setDate(d.getDate() + n); return day(d); };
const near = (ms) => { const d = new Date(ms), now = new Date(); return d.toDateString() === now.toDateString() ? d.toTimeString().slice(0, 5) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }); };
const size = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);
const re = (s) => (/^re:/i.test(s) ? s : `Re: ${s}`);
const emails = (s) => (s || "").match(/[^\s@<>,;"]+@[^\s@<>,;"]+/g) || [];
const EMPTY = { to: "", cc: "", bcc: "", subject: "", text: "", reply: "", files: [] };

/** The words of a letter, with links that show where they go. Older quoted letters are folded. */
function body(text, open) {
  const put = (part) => {
    const box = h("div", { className: "mbody" }); let last = 0;
    for (const m of part.matchAll(LINKS)) {
      const url = m[2] || m[3], words = m[1] || m[3];
      let host = ""; try { host = new URL(url).host; } catch { /* shown as words */ }
      box.append(part.slice(last, m.index), host ? h("a", { href: "#", title: url, onclick: (e) => { e.preventDefault(); open(url); } }, words) : words);
      // A link that names another website than the one it opens says so.
      const says = words.match(/^(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})(?:[/?#]|$)/i)?.[1];
      if (host && says && !host.toLowerCase().endsWith(says.toLowerCase().replace(/^www\./, ""))) box.append(h("span", { className: "odd" }, ` (goes to ${host})`));
      last = m.index + m[0].length;
    }
    box.append(part.slice(last));
    return box;
  };
  const at = text.search(/^(?:On .{6,160}(?:\n.{0,120})?wrote:|-{2,} ?(?:Original|Forwarded) [Mm]essage ?-{2,}|_{20,})\s*$/m), cut = at > 0 ? at : text.search(/(?:^>.*(?:\n|$)){3,}\s*$/m);
  return cut > 0 ? h("div", {}, put(text.slice(0, cut).trim()), h("details", { className: "older" }, h("summary", {}, "Earlier messages"), put(text.slice(cut).trim()))) : put(text);
}

export const google = {
  googleHeard(google) { this.setState({ google }); if (!google.on) { this.bodies = null; this.setState({ mail: null, letter: null, writing: null, cal: null }); } },
  signedHeard(e) { this.setState({ gWait: null }); if (!e.ok) this.say(e.text); else { this.say("You are signed in to Google."); if (this.state.view === "mail") this.lookMail(); if (this.state.view === "calendar") this.lookDays(); } },
  async signGoogle(b = {}) { this.setState({ gBusy: true }); const r = await this.act(() => ask("google", b)); this.setState({ gBusy: false, ...(r?.address ? { gWait: r.address, gOwn: null } : {}) }); return r; },
  async outGoogle() { if (await this.sure("Sign out of Google?", "Nijesho forgets this account. Your emails and events stay in Google.", "Sign out")) await this.act(() => ask("google", { out: true })); },
  openMail() { this.go("mail", { letter: null, writing: null }); if (this.state.google?.on && !this.state.google.again) this.lookMail(); },
  openCalendar() { this.go("calendar", { evForm: null, calDay: this.state.calDay || day(new Date()) }); if (this.state.google?.on && !this.state.google.again) this.lookDays(); },

  // ---------- email ----------
  async lookMail(o = {}) {
    const was = this.state.mail || {}, m = { folder: "inbox", q: "", ...was, ...o, error: "" }, turn = this.mailTurn = (this.mailTurn || 0) + 1;
    this.setState({ mail: { ...m, busy: true, ...(o.more ? {} : "folder" in o || "q" in o ? { list: null } : {}) } });
    try {
      const r = await ask("mail", undefined, { folder: m.folder, q: m.q, page: o.more ? was.next || "" : "" });
      if (turn !== this.mailTurn) return;
      const old = o.more ? was.list || [] : [], have = new Set(old.map((x) => x.id));
      this.setState((s) => ({ mail: { ...s.mail, list: [...old, ...r.list.filter((x) => !have.has(x.id))], next: r.next, unread: r.unread, busy: false } }));
    } catch (e) { if (turn === this.mailTurn) this.setState((s) => ({ mail: { ...s.mail, busy: false, error: e.message, list: s.mail.list || [] } })); }
  },
  async openLetter(id) {
    this.setState({ letter: { id }, writing: null, mailSaid: null });
    document.querySelector("main .page")?.scrollTo(0, 0);
    const letter = await this.act(() => ask("mail", undefined, { id }));
    if (this.state.letter?.id !== id) return;
    if (!letter) return this.setState({ letter: null });
    this.setState({ letter, lOpen: { [letter.messages.at(-1)?.id]: true } });
    if (letter.messages.some((m) => m.unread)) this.markMail(id, "read", true);
  },
  async markMail(id, act, stay) {
    const ok = await this.act(() => ask("mail", { id, do: act }));
    if (!ok) return false;
    const list = (this.state.mail?.list || []).map((x) => (x.id !== id ? x : { ...x, ...{ read: { unread: false }, unread: { unread: true }, star: { star: true }, unstar: { star: false } }[act] }));
    const gone = act === "trash" || act === "untrash" || act === "archive" && this.state.mail?.folder === "inbox";
    const was = this.state.mail?.list?.find((x) => x.id === id), step = act === "read" && was?.unread ? -1 : act === "unread" && was && !was.unread ? 1 : gone && was?.unread ? -1 : 0;
    this.setState((s) => ({ mail: s.mail && { ...s.mail, unread: Math.max(0, (s.mail.unread || 0) + step), list: gone ? list.filter((x) => x.id !== id) : list }, letter: stay ? s.letter : null }));
    return true;
  },
  writeMail(o = {}) { this.setState({ writing: { ...EMPTY, ...o } }); setTimeout(() => { const e = document.querySelector(o.to ? "#mailtext" : "#mailto"); e?.focus({ preventScroll: true }); e?.closest(".writer").scrollIntoView({ block: "nearest" }); }, 40); },
  replyTo(m, all) {
    const me = this.state.google.email.toLowerCase(), to = m.mine ? m.to : m.reply || (m.from.name && m.from.name !== m.from.email ? `"${m.from.name.replace(/["\\]/g, "")}" <${m.from.email}>` : m.from.email);
    const first = new Set([me, ...emails(to).map((x) => x.toLowerCase())]), others = all ? [...new Set(emails(m.mine ? m.cc : `${m.to},${m.cc}`))].filter((x) => !first.has(x.toLowerCase())).join(", ") : "";
    this.writeMail({ to, cc: others, subject: re(m.subject), reply: m.id, thread: this.state.letter.id });
  },
  async sendMail(draft) {
    const w = this.state.writing;
    if (!w || this.state.mailBusy) return;
    if (!draft && !w.subject.trim() && !(await this.sure("Send without a subject?", "Many people overlook an email without a subject.", "Send"))) return;
    this.setState({ mailBusy: draft ? "draft" : "send" });
    const ok = await this.act(() => ask("mail/send", { ...w, draft: !!draft }));
    this.setState({ mailBusy: "" });
    if (!ok) return; // the letter stays, so nothing is lost
    this.setState({ writing: null });
    this.say(draft ? "The draft is saved in Gmail." : "The email is sent.");
    if (w.thread && !draft) this.openLetter(w.thread); else this.lookMail();
  },
  async addToMail(files) {
    for (const f of files) {
      if (f.size + this.state.writing.files.reduce((a, x) => a + x.size, 0) > 18e6) { this.say("Gmail takes about 18 MB in one email."); break; }
      const data = await new Promise((r, no) => { const x = new FileReader(); x.onload = () => r(x.result.split(",")[1] || ""); x.onerror = no; x.readAsDataURL(f); }).catch(() => null);
      if (data === null) this.say(`${f.name} could not be read.`);
      else this.setState((s) => (s.writing ? { writing: { ...s.writing, files: [...s.writing.files, { name: f.name, size: f.size, data }] } } : {}));
    }
  },
  async helpMail(act) {
    const id = this.state.letter?.id;
    if (!this.state.ai.list.length) return this.addAi();
    this.setState({ mailBusy: act });
    const r = await this.act(() => ask("mail/help", { id, act, text: act === "reply" ? this.state.writing?.text || "" : "" }));
    this.setState({ mailBusy: "" });
    if (!r || this.state.letter?.id !== id) return;
    if (act === "sum") this.setState({ mailSaid: r.text });
    else this.setState((s) => (s.writing ? { writing: { ...s.writing, text: r.text } } : {}));
  },
  async askAbout(subject) {
    if (this.state.chat) this.go("chat"); else await this.newChat();
    await this.newChat();
    this.draft(`About the email “${subject}”: `);
  },

  mailView(v) {
    const s = this.state, g = s.google || {}, on = v === "mail", ready = on && g.on && !g.again && g.mail;
    const w = s.writing, l = s.letter, m = s.mail || {}, put = (k) => (e) => this.setState((z) => ({ writing: { ...z.writing, [k]: e.target.value } })), busy = s.mailBusy || "", brain = s.ai.list.find((a) => a.id === s.ai.usual) || s.ai.list[0];
    const last = l?.messages?.findLast((x) => !x.draft);
    this.bodies ||= new Map();
    const words = (x) => { if (!this.bodies.has(x.id)) this.bodies.set(x.id, body(x.text || "This email has no words.", (u) => this.page(u))); return this.bodies.get(x.id); };
    return {
      ...this.googleGate(v), isMail: ready, mailList: ready && !l && !w, mailQ: s.mailQ ?? m.q ?? "", onMailQ: (e) => this.setState({ mailQ: e.target.value }), mailFind: (e) => { e.preventDefault(); this.lookMail({ q: (s.mailQ || "").trim() }); }, mailAgain: () => this.lookMail(), mailNew: () => this.writeMail(), mailBusy: !!m.busy && !m.list, mailMe: g.email || "",
      mailFolders: FOLDERS.map(([id, label]) => ({ key: id, label, n: id === "inbox" && m.unread ? String(m.unread) : "", on: (m.folder || "inbox") === id, cls: (m.folder || "inbox") === id ? "on" : "", go: () => { this.setState({ mailQ: "" }); this.lookMail({ folder: id, q: "" }); } })),
      mailRows: (m.list || []).map((x) => ({ key: x.id, who: x.who, count: x.count > 1 ? String(x.count) : "", subject: x.subject || "(no subject)", snippet: x.snippet, at: near(x.at), cls: x.unread ? "new" : "", star: x.star, go: () => this.openLetter(x.id) })),
      mailNone: !m.busy && !m.error && m.list?.length === 0, mailNoText: m.q ? "No email has these words." : "Nothing here.", mailError: m.error || "", mailMore: !!m.next && !!m.list?.length, mailMoreGo: () => this.lookMail({ more: true }), mailMoreLabel: m.busy ? "Loading…" : "Show more",
      isLetter: ready && !!l, letterWait: !!l && !l.messages, letterHas: !!l?.messages, letterTitle: l?.subject || "(no subject)", mailBack: () => { this.setState({ letter: null, writing: null }); if (!m.list) this.lookMail(); },
      starLabel: l?.star ? "Remove the star" : "Give it a star", starFill: l?.star ? "currentColor" : "none", starGo: async () => { if (await this.markMail(l.id, l.star ? "unstar" : "star", true)) this.setState({ letter: { ...this.state.letter, star: !l.star } }); },
      canArchive: !!l?.inbox && !l.trash, archive: async () => { if (await this.markMail(l.id, "archive")) this.say("Moved out of the inbox. You find it under All mail."); }, unreadGo: () => this.markMail(l.id, "unread"), binLabel: l?.trash ? "Take it out of the bin" : "Move to the bin", bin: async () => { if (await this.markMail(l.id, l.trash ? "untrash" : "trash")) this.say(l.trash ? "It is back." : "Moved to the bin. Gmail deletes it after 30 days."); },
      sum: () => this.helpMail("sum"), sumLabel: busy === "sum" ? "Reading…" : "Sum up", mailWait: !!busy, mailSaid: s.mailSaid || "", mailSaidClose: () => this.setState({ mailSaid: null }), askChat: () => this.askAbout(l.subject), mailAi: brain?.online ? `Sum up and Write it for me send this conversation to ${brain.name}.` : "",
      letters: (l?.messages || []).map((x) => { const open = !!s.lOpen?.[x.id]; return { key: x.id, who: x.mine ? "You" : x.from.name, mark: (x.from.name || "?").replace(/[^\p{L}\p{M}\p{N}]/gu, "").slice(0, 1).toUpperCase() || "?", email: x.from.email, to: `to ${emails(`${x.to},${x.cc}`).map((e) => (e.toLowerCase() === g.email?.toLowerCase() ? "you" : e)).join(", ") || "nobody"}`, at: near(x.at), full: new Date(x.at).toLocaleString("en-GB"), open, shut: !open, short: x.text.replace(/[\u0001\u0003]|\u0002[^\u0003]*/g, "").slice(0, 140), draft: x.draft, body: open ? words(x) : null, flip: () => this.setState({ lOpen: { ...s.lOpen, [x.id]: !open } }), hasFiles: open && x.files.length > 0,
        files: x.files.map((f) => ({ key: f.part, name: f.name, size: size(f.size || 0), save: async () => { const r = await this.act(() => ask("mail/file", { message: x.id, part: f.part })); if (r) this.say(`${r.name} is saved in Documents, in the folder Nijesho.`); } })) }; }),
      canReply: ready && !!last && !w, reply: () => this.replyTo(last), replyAll: () => this.replyTo(last, true), manyPeople: !!last && emails(`${last.to},${last.cc}`).length > 1,
      isWrite: ready && !!w, writeNew: !!w && !w.reply, wTitle: w?.reply ? "Reply" : "New email", wTo: w?.to || "", wCc: w?.cc || "", wBcc: w?.bcc || "", wSubject: w?.subject || "", wText: w?.text || "", onWTo: put("to"), onWCc: put("cc"), onWBcc: put("bcc"), onWSubject: put("subject"), onWText: put("text"), wHint: w?.reply ? "Write your reply, or a few words for the AI, such as: yes, Tuesday is fine" : "",
      wFiles: (w?.files || []).map((f, i) => ({ key: `${i}${f.name}`, name: f.name, size: size(f.size), drop: () => this.setState((z) => ({ writing: { ...z.writing, files: z.writing.files.filter((x) => x !== f) } })) })), wAttach: () => this.chooseFiles((f) => this.addToMail(f)), wDrop: (e) => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) { e.preventDefault(); e.stopPropagation(); this.addToMail(f); } }, wHelp: () => this.helpMail("reply"), wHelpLabel: busy === "reply" ? "Writing…" : "Write it for me", wSend: () => this.sendMail(), wSendLabel: busy === "send" ? "Sending…" : "Send", wDraft: () => this.sendMail(true), wNo: !!busy || !(w?.to || w?.cc || w?.bcc || "").trim(),
      wClose: async () => { if (!(w.text.trim() || w.files.length) || await this.sure("Throw this email away?", "It is not sent, and not kept as a draft.", "Throw away")) this.setState({ writing: null }); },
    };
  },

  /** Before the user is signed in, both pages show the same card. */
  googleGate(v) {
    const s = this.state, g = s.google || {}, on = v === "mail" || v === "calendar", part = v === "mail" ? g.mail : g.calendar, own = s.gOwn, put = (k) => (e) => this.setState((z) => ({ gOwn: { ...z.gOwn, [k]: e.target.value } }));
    return {
      isGate: on && (!g.on || g.again || !part), gTitle: v === "mail" ? "Your email, here" : "Your calendar, here", gText: v === "mail" ? "Read, search and answer your Gmail. Nijesho can sum up a long conversation and write a reply that you check before it goes." : "See your week, add events and invite people. In a chat you can ask Nijesho what is on today, or tell it to plan a meeting.",
      gIcon: v === "mail" ? "M3 6h18v12H3zM3 7l9 7 9-7" : "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", gAgain: g.again ? "Google asks you to sign in again. This also happens after you change your password." : g.on && !part ? `Google does not yet let Nijesho see your ${v === "mail" ? "email" : "calendar"}. Sign in again and tick every box on Google's page.` : "",
      gCan: !!g.can && !s.gWait, gSign: () => this.signGoogle(), gBusy: !!s.gBusy, gWait: !!s.gWait, gPage: () => this.page(s.gWait), gStop: () => this.setState({ gWait: null }), gNot: !g.can && !s.gWait,
      gOwnOpen: !!own, gOwnShut: !own && !s.gWait, gOwnShow: () => this.setState({ gOwn: { id: "", secret: "" } }), gOwnHide: () => this.setState({ gOwn: null }), gId: own?.id || "", gSecret: own?.secret || "", onGId: put("id"), onGSecret: put("secret"), gOwnSave: (e) => { e.preventDefault(); this.signGoogle({ client: own.id, secret: own.secret }); }, gOwnNo: !!s.gBusy || !(own?.id || "").trim(), gConsole: () => this.page("https://console.cloud.google.com/auth/clients"),
      gOut: () => this.outGoogle(), gChats: this.on("mail"), gChatsCls: this.on("mail") ? "on" : "", gChatsGo: () => this.save({ off: { ...s.settings.off, mail: this.on("mail") } }), gSet: on && g.on && !g.again && !!s.gSet, gSetGo: () => this.setState({ gSet: !s.gSet }), gEmail: g.email || "",
    };
  },

  // ---------- calendar ----------
  async lookDays(o = {}) {
    const at = o.month || this.state.calMonth || this.state.calDay || day(new Date()), first = date(`${at.slice(0, 7)}-01`), lead = (first.getDay() + 6) % 7, from = plus(day(first), -lead), to = plus(from, 42), turn = this.calTurn = (this.calTurn || 0) + 1;
    this.setState({ calMonth: day(first), calBusy: true, calError: "", ...(this.state.cal?.from === from ? {} : { cal: { from, list: null, calendars: this.state.cal?.calendars } }) });
    try { const r = await ask("calendar", undefined, { from, to }); if (turn === this.calTurn) this.setState({ cal: { from, ...r }, calBusy: false }); } catch (e) { if (turn === this.calTurn) this.setState((s) => ({ calBusy: false, calError: e.message, cal: { ...s.cal, list: s.cal?.list || [] } })); }
  },
  editEvent(e, on) {
    const next = new Date(), hour = String(Math.min(22, next.getHours() + 1)).padStart(2, "0");
    this.setState({ evForm: e ? { id: e.id, title: e.title, whole: e.whole, day: e.start.slice(0, 10), from: e.start.slice(11) || "09:00", dayEnd: e.end.slice(0, 10), to: e.end.slice(11) || "10:00", place: e.place, notes: e.notes.replace(/[\u0001\u0003]|\u0002[^\u0003]*/g, ""), guests: e.guests.join(", "), was: e } : { title: "", whole: false, day: on, from: `${hour}:00`, dayEnd: on, to: `${String(Number(hour) + 1).padStart(2, "0")}:00`, place: "", notes: "", guests: "" } });
    setTimeout(() => document.querySelector("#evtitle")?.focus(), 40);
  },
  async saveEvent() {
    const f = this.state.evForm, was = f.was, same = (k, v) => was && was[k] === v;
    const old = was && { title: was.title, place: was.place, notes: was.notes.replace(/[\u0001\u0003]|\u0002[^\u0003]*/g, ""), guests: was.guests.join(", ") }, only = (k) => (old && old[k] === f[k] ? {} : { [k]: f[k] }); // what is the same is not sent, so nothing gets lost
    const start = f.whole ? f.day : `${f.day}T${f.from}`, end = f.whole ? f.dayEnd : `${f.dayEnd}T${f.to}`, times = same("start", start) && same("end", end) ? {} : { start, end };
    if (f.guests.trim() && !(await this.sure(was ? "Tell the guests?" : "Invite these guests?", `Google sends an email to ${f.guests.trim()}.`, was ? "Save and tell them" : "Save and invite"))) return;
    this.setState({ evBusy: true });
    const ok = await this.act(() => ask("calendar", { id: f.id || "", cal: f.cal || "", ...only("title"), ...only("place"), ...only("notes"), ...only("guests"), ...times }));
    this.setState({ evBusy: false });
    if (ok) { this.setState({ evForm: null, calDay: f.day }); this.lookDays({ month: f.day }); }
  },
  async dropEvent() {
    const f = this.state.evForm;
    if (!(await this.sure(`Delete “${f.title}”?`, `${f.was.again ? "Only this one is deleted, not the whole series. " : ""}${f.was.guests.length ? "Google tells the guests." : "It is deleted from Google Calendar."}`, "Delete"))) return;
    if (await this.act(() => ask("calendar", { id: f.id, remove: true }))) { this.setState({ evForm: null }); this.lookDays(); }
  },

  calendarView(v) {
    const s = this.state, g = s.google || {}, ready = v === "calendar" && g.on && !g.again && g.calendar;
    if (!ready) return { isCal: false };
    const today = day(new Date()), chosen = s.calDay || today, month = s.calMonth || `${chosen.slice(0, 7)}-01`, from = s.cal?.from || plus(month, -((date(month).getDay() + 6) % 7)), list = s.cal?.list || [], f = s.evForm, put = (k) => (e) => this.setState((z) => ({ evForm: { ...z.evForm, [k]: e.target.value } }));
    const on = (d) => list.filter((e) => e.start.slice(0, 10) <= d && (e.end.slice(0, 10) > d || e.end.slice(0, 10) === d && (e.whole || e.end.slice(11) !== "00:00" || e.start.slice(0, 10) === d)));
    const move = (n) => { const d = date(month); d.setMonth(d.getMonth() + n); this.setState({ calDay: day(d) }); this.lookDays({ month: day(d) }); }, hour = (e, d) => (e.whole ? "All day" : `${e.start.slice(0, 10) < d ? "from before" : e.start.slice(11)} to ${e.end.slice(0, 10) > d ? "the next day" : e.end.slice(11)}`), weeks = date(plus(from, 35)).getMonth() === date(month).getMonth() ? 42 : 35;
    return {
      isCal: true, calTitle: date(month).toLocaleDateString("en-GB", { month: "long", year: "numeric" }), calPrev: () => move(-1), calNext: () => move(1), calToday: () => { this.setState({ calDay: today }); this.lookDays({ month: today }); }, calNew: () => this.editEvent(null, chosen), calError: s.calError || "", calAgain: () => this.lookDays(), calWait: !!s.calBusy && !s.cal?.list,
      calHeads: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => ({ key: name, name })),
      calDays: Array.from({ length: weeks }, (_, i) => { const d = plus(from, i), here = on(d); return { key: d, n: String(Number(d.slice(8))), label: `${date(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}, ${here.length} ${here.length === 1 ? "event" : "events"}`, cls: `${d.slice(0, 7) === month.slice(0, 7) ? "" : "far"} ${d === today ? "today" : ""} ${d === chosen ? "on" : ""}`, now: d === chosen, go: () => { this.setState({ calDay: d, evForm: null }); if (d.slice(0, 7) !== month.slice(0, 7)) this.lookDays({ month: d }); }, make: () => this.editEvent(null, d), list: here.slice(0, 3).map((e) => ({ key: e.id, title: e.title, color: e.color, time: e.whole ? "" : e.start.slice(11) })), more: here.length > 3 ? `${here.length - 3} more` : "" }; }),
      calShow: !f, calDayName: `${chosen === today ? "Today, " : ""}${date(chosen).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}`, calNone: !!s.cal?.list && !on(chosen).length,
      calList: on(chosen).map((e) => ({ key: e.id, title: e.title, time: hour(e, chosen), color: e.color, more: [e.place, e.guests.length ? `with ${e.guests.slice(0, 3).join(", ")}${e.guests.length > 3 ? ` and ${e.guests.length - 3} more` : ""}` : "", e.again ? "repeats" : ""].filter(Boolean).join(", "), meet: !!e.meet, join: () => this.page(e.meet), edit: e.may ? () => this.editEvent(e) : () => this.page(e.page), editLabel: e.may ? "Change" : "Open in Google" })),
      evOpen: !!f, evHead: f?.id ? "Change event" : "New event", evTitle: f?.title || "", onEvTitle: put("title"), evDay: f?.day || "", onEvDay: (e) => this.setState((z) => ({ evForm: { ...z.evForm, day: e.target.value, dayEnd: z.evForm.dayEnd < e.target.value || z.evForm.dayEnd === z.evForm.day ? e.target.value : z.evForm.dayEnd } })), evDayEnd: f?.dayEnd || "", onEvDayEnd: put("dayEnd"), evFrom: f?.from || "", onEvFrom: put("from"), evTo: f?.to || "", onEvTo: put("to"), evPlace: f?.place || "", onEvPlace: put("place"), evGuests: f?.guests || "", onEvGuests: put("guests"), evNotes: f?.notes || "", onEvNotes: put("notes"),
      evTimes: !!f && !f.whole, evWhole: !!f?.whole, evWholeCls: f?.whole ? "on" : "", evWholeGo: () => this.setState((z) => ({ evForm: { ...z.evForm, whole: !z.evForm.whole } })), evAgain: !!f?.was?.again, evSave: (e) => { e.preventDefault(); this.saveEvent(); }, evNo: !!s.evBusy || !(f?.title || "").trim() || !f?.day, evLabel: s.evBusy ? "Saving…" : "Save", evClose: () => this.setState({ evForm: null }), evOld: !!f?.id, evDrop: () => this.dropEvent(),
      evCals: (s.cal?.calendars || []).filter((c) => c.may).map((c) => ({ key: c.id, name: c.name, color: c.color, on: f?.cal ? f.cal === c.id : c.main, cls: (f?.cal ? f.cal === c.id : c.main) ? "on" : "", go: () => this.setState((z) => ({ evForm: { ...z.evForm, cal: c.id } })) })), evPick: !!f && !f.id && (s.cal?.calendars || []).filter((c) => c.may).length > 1,
    };
  },
};
