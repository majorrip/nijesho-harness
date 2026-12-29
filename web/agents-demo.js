// The one ready-made example on the Agents page. It is a film with made-up companies: no AI, no files and no email are used.
const n = (id, kind, name, x, y, about, outs) => ({ id, kind, name, x, y, about, outs });
const NODES = [
  n("n1", "start", "Every morning, 8:00", 20, 250, "The agent starts by itself at this time, as long as the PC is on."), n("n2", "web", "Look for new jobs", 260, 70, "Opens the job sites you choose and picks out what is new since yesterday."), n("n3", "if", "Does it fit me?", 500, 70, "If the job matches your CV, it goes on to an application. Else it is left out."),
  n("n4", "ai", "Write application", 800, 20, "Writes a letter for each job that fits. It uses only what is in your CV."), n("x1", "end", "Leave it out", 800, 125, "Nothing is written for this job. It is not shown again tomorrow."), n("n5", "mail", "Read the replies", 260, 390, "Looks in your email for answers to jobs you applied for before."),
  n("n6", "switch", "What do they say?", 500, 376, "If it is an interview, else if nobody has answered for 14 days, else everything that remains.", ["Interview", "No answer", "Else"]), n("x2", "ai", "Get me ready", 800, 250, "Collects what the company does and five questions they may ask."), n("x3", "ai", "Write a follow-up", 800, 365, "Writes a short, friendly email to ask how it is going."),
  n("x4", "ai", "Only note it", 800, 480, "Waiting or rejected: nothing to do except to write it down."), n("n7", "sheet", "Update my tracker", 1040, 365, "Fills in the status and the next step for each job. It is saved only after your yes."), n("n8", "ask", "Is this all right?", 1280, 190, "Waits for you. Nothing is sent or saved before you say yes."),
  n("n9", "end", "Send and remind me", 1560, 135, "Sends the emails, saves the tracker and reminds you before an interview."), n("n10", "end", "Change nothing", 1560, 250, "Everything is thrown away and stays as it was."),
];
const EDGES = [["n1", "n2"], ["n1", "n5"], ["n2", "n3"], ["n3", "n4", 0], ["n3", "x1", 1], ["n4", "n8"], ["n5", "n6"], ["n6", "x2", 0], ["n6", "x3", 1], ["n6", "x4", 2], ["x2", "n7"], ["x3", "n7"], ["x4", "n7"], ["n7", "n8"], ["n8", "n9", 0], ["n8", "n10", 1]].map(([a, b, w]) => [a, b, w || 0]);
const G = "pill green", B = "pill blue", Y = "pill amber", N = "pill navy", P = "pill";
const SHOWN = (d) => ({
  n1: ["It started", [["This morning", "8:00"]]], n2: ["Found 3 new jobs", [["Web developer", "Nodi Software"], ["Junior designer", "Kolom Media"], ["Sales manager", "Batash Telecom"]]],
  n3: ["2 go on, 1 is left out", [["Web developer", "If yes", G], ["Junior designer", "If yes", G], ["Sales manager", "Else", P]], ["The sales job asks for 5 years in sales, and your CV has none. It is left out."]],
  n4: ["It wrote 2 applications", [], ["Dear Nodi Software team, I have built websites for three years, most of them for small shops in Dhaka. Your advert asks for someone who can work with customers directly, which I do every week…", "Dear Kolom Media, I would like to apply as a junior designer. My CV shows four posters and two menus I designed last year…"]],
  x1: ["1 job left out", [["Sales manager", "Batash Telecom"]]], n5: ["3 replies, 1 still silent", [["Meghna Foods", "“Please join us on Thursday at 11:00”"], ["Akash Travels", "“We have received your application”"], ["Surjo Labs", "“We chose another candidate”"], ["Tara Books", "Nothing for 14 days"]]],
  n6: ["Each one goes its own way", [["Meghna Foods", "Interview", G], ["Tara Books", "No answer", P], ["Akash Travels", "Else", B], ["Surjo Labs", "Else", B]]], x2: ["Ready for Thursday", [["Meghna Foods", "1 page of notes"]], ["They may ask: Why do you want to work with us? Bring one example of a campaign you ran."]],
  x3: ["It wrote 1 follow-up", [], ["Dear Tara Books, I applied two weeks ago and would still like to join you. Is there any news about the job? Thank you."]], x4: ["Noted", [["Akash Travels", "Waiting", B], ["Surjo Labs", "Rejected", P]]],
  n7: ["job-tracker.xlsx", [["Meghna Foods: prepare for Thursday", "Interview", N], ["Tara Books: write to them", "To do", Y], ["Akash Travels: wait for an answer", "Waiting", B], ["Surjo Labs: nothing more to do", "Rejected", P]]],
  n8: [d.ask ? "Send 3 emails and save the tracker?" : d.end === "no" ? "You said no" : "You said yes", [["2 applications", "Nodi, Kolom"], ["1 follow-up", "Tara Books"], ["job-tracker.xlsx", "4 rows changed"]]],
  n10: ["Nothing was done", [["3 emails", "Not sent"], ["job-tracker.xlsx", "Not changed"]]], n9: ["This would be done", [["3 emails", "Sent", G], ["job-tracker.xlsx", "Saved", G], ["Interview at Meghna Foods", "Reminder, Thursday 9:00", B]], ["This was a demo, so nothing was really sent or saved."]],
});
const WHEN = [["n1", 600], ["n2", 1900], ["n3", 4000], ["x1", 6800], ["n4", 8600], ["n5", 12400], ["n6", 14600], ["x2", 17600], ["x3", 19800], ["x4", 22400], ["n7", 24000], ["n8", 27400]];

export const demo = {
  watchDemo() {
    const key = Date.now();
    this.go("flow", { ag: null, nodes: NODES, edges: EDGES, step: "n1", demo: { key, done: [] }, right: "step", rightOpen: true, picking: null, wire: null });
    setTimeout(() => this.fit(0.75), 80);
    for (const [id, ms] of WHEN) setTimeout(() => this.demoAt(key, id), ms);
  },
  demoAt(key, id, end) {
    const s = this.state, d = s.demo;
    if (s.view !== "flow" || d?.key !== key) return;
    this.setState({ step: id, right: "step", demo: { ...d, done: id === "n8" && !end ? d.done : [...d.done, id], ask: id === "n8" && !end, end } });
    this.follow_();
  },
  demoView() {
    const s = this.state, d = s.demo, ran = d.done.includes(s.step) || s.step === "n8" && d.ask, [head, rows, text] = SHOWN(d)[s.step] || ["", []];
    const answer = (yes) => () => { this.demoAt(d.key, "n8", yes ? "yes" : "no"); setTimeout(() => this.demoAt(d.key, yes ? "n9" : "n10", yes ? "yes" : "no"), 900); };
    return { isDemo: true, notDemo: false, demoShow: ran, demoHead: head, demoRows: ran ? rows.map(([a, b, cls]) => ({ key: a, a, b, cls: cls || "" })) : [], demoText: ran ? (text || []).map((t) => t) : [], demoAsk: ran && s.step === "n8" && !!d.ask, demoYes: answer(true), demoNo: answer(false),
      demoLine: d.end === "yes" ? "Finished. You only had to say yes. Click any step to see what it did." : d.end === "no" ? "Stopped. Nothing was sent or saved. Click any step to see what it did." : d.ask ? "It is waiting for your answer on the right." : "A demo with made-up companies. It doesn’t touch your email or files." };
  },
};
