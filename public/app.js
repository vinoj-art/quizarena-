/* QuizArena client. Plain JavaScript, no build step.
 * The server sends a complete "state" for each screen; render() just draws it. */
const socket = io();
const $app = document.getElementById("app");
const LETTERS = ["A", "B", "C", "D"];
const CLASSES = ["a", "b", "c", "d"];
let view = null;       // latest state from the server
let session = null;   // survives page refresh (sessionStorage): lets people rejoin
let timerId = null;

/* ---------- tiny helpers ---------- */
function saveSession(s) { session = s; try { sessionStorage.setItem("qa.session", JSON.stringify(s)); } catch {} }
function clearSession() { session = null; view = null; try { sessionStorage.removeItem("qa.session"); } catch {} }
session = (() => { try { return JSON.parse(sessionStorage.getItem("qa.session")); } catch { return null; } })();

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = true;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
function mount(...nodes) { clearInterval(timerId); $app.replaceChildren(...nodes); window.scrollTo(0, 0); }
function toast(msg) { const t = h("div", { class: "toast", role: "status" }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }
const star = () => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 32 32"); s.innerHTML = '<path d="M16 3l3.6 8.4 9 .9-6.8 6 2 8.9L16 22.5l-7.8 4.7 2-8.9-6.8-6 9-.9z" fill="#f5b83d"/>'; return s; };
const brand = () => h("div", { class: "brand" }, star(), "QuizArena");
const shell = (cls, ...kids) => h("main", { class: "wrap " + (cls || "") }, ...kids);

function countdown(totalSec, remainingMs) {
  const num = h("span", { class: "num" }, Math.ceil(remainingMs / 1000));
  const bar = h("div", { class: "bar" });
  const endAt = Date.now() + remainingMs;
  const paint = () => {
    const left = Math.max(0, endAt - Date.now());
    num.textContent = Math.ceil(left / 1000);
    bar.style.transform = `scaleX(${Math.min(1, left / (totalSec * 1000))})`;
    if (left <= 0) clearInterval(timerId);
  };
  paint();
  clearInterval(timerId);
  timerId = setInterval(paint, 100);
  return h("div", { class: "timer", role: "timer", "aria-label": "Time left" }, num, h("div", { class: "track" }, bar));
}

function tile(i, text, o = {}) {
  const cls = ["tile", CLASSES[i], o.dim && "dim", o.right && "right", o.picked && "picked"].filter(Boolean).join(" ");
  const kids = [h("span", { class: "letter" }, LETTERS[i]), h("span", { class: "txt" }, text)];
  if (o.count != null) kids.push(h("span", { class: "count" }, o.count));
  return o.onclick
    ? h("button", { class: cls, type: "button", onclick: o.onclick, "aria-label": `Answer ${LETTERS[i]}: ${text}` }, ...kids)
    : h("div", { class: cls }, ...kids);
}

/* ---------- socket wiring ---------- */
socket.on("connect", () => { if (session) rejoin(); });
socket.on("state", (v) => { view = v; render(); });
socket.on("closed", (msg) => { clearSession(); closedScreen(msg); });
socket.on("connect_error", () => { if (!view) toast("Connecting to the server..."); });

function rejoin() {
  if (session.role === "host") {
    socket.emit("host:rejoin", { pin: session.pin, hostToken: session.hostToken }, (res) => {
      if (!res || !res.ok) { clearSession(); home("That game has ended."); }
    });
  } else {
    socket.emit("player:join", { pin: session.pin, name: session.name, playerId: session.playerId }, (res) => {
      if (!res || !res.ok) { clearSession(); home((res && res.error) || "That game has ended."); }
    });
  }
}

function render() {
  if (!view) return;
  if (view.role === "host") return renderHost(view);
  return renderPlayer(view);
}

/* ---------- home / join ---------- */
function home(message) {
  if (session && !message) return mount(shell("narrow center", brand(), h("p", { class: "muted" }, "Reconnecting to your game...")));
  const params = new URLSearchParams(location.search);
  const pin = h("input", { type: "text", class: "pin", inputmode: "numeric", autocomplete: "off", maxlength: "6", placeholder: "000000", "aria-label": "Game PIN", value: (params.get("pin") || "").replace(/\D/g, "").slice(0, 6) });
  const name = h("input", { type: "text", maxlength: "16", autocomplete: "nickname", placeholder: "Your nickname", "aria-label": "Nickname" });
  const err = h("p", { class: "error", role: "alert" }, message || "");
  const go = h("button", { class: "btn big", type: "submit" }, "Join game");
  const form = h("form", { class: "stack", onsubmit: (e) => {
    e.preventDefault();
    go.disabled = true; err.textContent = "";
    socket.emit("player:join", { pin: pin.value.trim(), name: name.value }, (res) => {
      go.disabled = false;
      if (!res.ok) return (err.textContent = res.error);
      saveSession({ role: "player", pin: pin.value.trim(), playerId: res.playerId, name: res.name });
    });
  } }, pin, name, go, err);
  pin.addEventListener("input", () => (pin.value = pin.value.replace(/\D/g, "").slice(0, 6)));
  mount(shell("narrow", brand(),
    h("h1", { class: "hero" }, "Got a game PIN?"),
    form,
    h("p", { class: "muted center", style: "margin-top:2rem" }, "Teaching a class? ", h("button", { class: "link", onclick: library }, "Host a quiz"))));
  (pin.value ? name : pin).focus();
}

function closedScreen(msg) {
  mount(shell("narrow center", brand(), h("h1", null, "Game over"), h("p", { class: "muted" }, msg || "This game has ended."),
    h("button", { class: "btn", onclick: () => home() }, "Back to start")));
}

/* ---------- host: quiz library ---------- */
const STORE = "quizarena.quizzes";
const SAMPLE = { id: "sample", title: "Web basics (sample)", questions: [
  { text: "Which language gives a web page its structure?", options: ["HTML", "CSS", "SQL", "Python"], correct: 0, time: 15 },
  { text: "Which technology keeps a two-way, real-time connection open between browser and server?", options: ["FTP", "WebSocket", "SMTP", "DNS"], correct: 1, time: 20 },
  { text: "What does an HTTP status code 404 mean?", options: ["Server error", "Redirect", "Not found", "Success"], correct: 2, time: 15 },
  { text: "Which Git command saves a snapshot of your staged changes?", options: ["git push", "git clone", "git branch", "git commit"], correct: 3, time: 15 },
  { text: "In a quiz game, who should check answers and run the timer?", options: ["Each player's phone", "The server", "The projector", "Nobody"], correct: 1, time: 20 },
] };
function loadQuizzes() {
  try { const q = JSON.parse(localStorage.getItem(STORE)); if (Array.isArray(q)) return q; } catch {}
  return [structuredClone(SAMPLE)];
}
function saveQuizzes(list) { try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { toast("Could not save: browser storage is blocked."); } }

function normalize(q) {
  return { title: q.title.trim(), questions: q.questions.map((qq) => {
    const options = []; let correct = 0;
    qq.options.forEach((o, i) => { if (o.trim()) { if (i === qq.correct) correct = options.length; options.push(o.trim()); } });
    return { text: qq.text.trim(), options, correct, time: Number(qq.time) || 20 };
  }) };
}

function library() {
  const list = loadQuizzes();
  const fileInput = h("input", { type: "file", accept: "application/json,.json", class: "sr", onchange: (e) => importQuiz(e.target.files[0]) });
  const items = list.map((q) => h("div", { class: "quiz-item" },
    h("div", null, h("h3", null, q.title), h("span", { class: "muted" }, `${q.questions.length} question${q.questions.length === 1 ? "" : "s"}`)),
    h("div", { class: "row" },
      h("button", { class: "btn small", onclick: (e) => hostQuiz(q, e.target) }, "Host"),
      h("button", { class: "btn small ghost", onclick: () => editor(q) }, "Edit"),
      h("button", { class: "btn small ghost", onclick: () => exportQuiz(q) }, "Export"),
      h("button", { class: "btn small ghost", onclick: () => { if (confirm(`Delete "${q.title}"?`)) { saveQuizzes(list.filter((x) => x.id !== q.id)); library(); } } }, "Delete"))));
  mount(shell("", brand(),
    h("div", { class: "row spread" }, h("h1", { class: "hero" }, "Your quizzes"), h("button", { class: "btn ghost", onclick: () => home() }, "Back")),
    h("p", { class: "muted" }, "Quizzes are saved in this browser. Use Export to keep a copy or move them to another computer."),
    h("div", { class: "row", style: "margin:1rem 0" },
      h("button", { class: "btn", onclick: () => editor() }, "New quiz"),
      h("button", { class: "btn ghost", onclick: () => fileInput.click() }, "Import quiz file"), fileInput),
    h("p", { class: "error", id: "lib-err", role: "alert" }),
    items.length ? items : h("p", { class: "muted" }, "No quizzes yet. Create your first one.")));
  saveQuizzes(list);
}

function hostQuiz(q, btn) {
  btn.disabled = true;
  socket.emit("host:create", { quiz: normalize(q) }, (res) => {
    btn.disabled = false;
    if (!res.ok) { const e = document.getElementById("lib-err"); if (e) e.textContent = `"${q.title}": ${res.error}`; return; }
    saveSession({ role: "host", pin: res.pin, hostToken: res.hostToken });
  });
}
function exportQuiz(q) {
  const blob = new Blob([JSON.stringify(normalize(q), null, 2)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: q.title.replace(/[^\w-]+/g, "_") + ".json" });
  document.body.append(a); a.click(); a.remove();
}
function importQuiz(file) {
  if (!file) return;
  file.text().then((t) => {
    const j = JSON.parse(t);
    if (!j.title || !Array.isArray(j.questions) || !j.questions.length) throw new Error("bad");
    const q = { id: "q" + Date.now(), title: String(j.title).slice(0, 80), questions: j.questions.slice(0, 50).map((x) => {
      const options = (Array.isArray(x.options) ? x.options : []).map(String).slice(0, 4); while (options.length < 4) options.push("");
      return { text: String(x.text || ""), options, correct: Number(x.correct) || 0, time: Number(x.time) || 20 };
    }) };
    const list = loadQuizzes(); list.push(q); saveQuizzes(list); library(); toast("Quiz imported");
  }).catch(() => { const e = document.getElementById("lib-err"); if (e) e.textContent = "That file is not a valid QuizArena quiz."; });
}

/* ---------- host: quiz editor ---------- */
function blankQuestion() { return { text: "", options: ["", "", "", ""], correct: 0, time: 20 }; }
function editor(existing) {
  const draft = existing ? structuredClone(existing) : { id: "q" + Date.now(), title: "", questions: [blankQuestion()] };
  draft.questions.forEach((q) => { while (q.options.length < 4) q.options.push(""); });
  const err = h("p", { class: "error", role: "alert" });

  const drawQuestions = () => {
    box.replaceChildren(...draft.questions.map((q, qi) => h("section", { class: "q-card" },
      h("div", { class: "row spread" }, h("h3", null, `Question ${qi + 1}`),
        draft.questions.length > 1 && h("button", { class: "btn small ghost", type: "button", onclick: () => { draft.questions.splice(qi, 1); drawQuestions(); } }, "Remove")),
      h("label", { class: "field" }, h("span", null, "Question"),
        h("input", { type: "text", maxlength: "200", value: q.text, oninput: (e) => (q.text = e.target.value), placeholder: "Type your question" })),
      h("p", { class: "muted", style: "margin:.9rem 0 0" }, "Answers (fill in 2 to 4, then select the correct one)"),
      q.options.map((o, oi) => h("div", { class: "opt" },
        h("input", { type: "radio", name: "c" + qi, checked: q.correct === oi, onchange: () => (q.correct = oi), "aria-label": `Mark answer ${LETTERS[oi]} as correct` }),
        h("span", { class: "badge" }, LETTERS[oi]),
        h("input", { type: "text", maxlength: "100", value: o, oninput: (e) => (q.options[oi] = e.target.value), placeholder: `Answer ${LETTERS[oi]}`, "aria-label": `Answer ${LETTERS[oi]}` }))),
      h("label", { class: "field", style: "margin-top:.9rem;max-width:220px" }, h("span", null, "Time to answer"),
        h("select", { onchange: (e) => (q.time = Number(e.target.value)) },
          [10, 15, 20, 30, 45, 60].map((t) => h("option", { value: t, selected: q.time === t }, `${t} seconds`)))))));
  };
  const box = h("div");
  drawQuestions();

  const save = () => {
    err.textContent = "";
    if (!draft.title.trim()) return (err.textContent = "Give your quiz a title.");
    for (const [i, q] of draft.questions.entries()) {
      if (!q.text.trim()) return (err.textContent = `Question ${i + 1} needs some text.`);
      if (q.options.filter((o) => o.trim()).length < 2) return (err.textContent = `Question ${i + 1} needs at least 2 answers.`);
      if (!q.options[q.correct].trim()) return (err.textContent = `Question ${i + 1}: the correct answer is empty.`);
    }
    const list = loadQuizzes();
    const idx = list.findIndex((x) => x.id === draft.id);
    if (idx >= 0) list[idx] = draft; else list.push(draft);
    saveQuizzes(list); library(); toast("Quiz saved");
  };

  mount(shell("", brand(), h("h1", { class: "hero" }, existing ? "Edit quiz" : "New quiz"),
    h("label", { class: "field", style: "margin-bottom:1.25rem" }, h("span", null, "Quiz title"),
      h("input", { type: "text", maxlength: "80", value: draft.title, oninput: (e) => (draft.title = e.target.value), placeholder: "For example: Chapter 3 review" })),
    box,
    h("div", { class: "row" },
      h("button", { class: "btn ghost", type: "button", onclick: () => { if (draft.questions.length < 50) { draft.questions.push(blankQuestion()); drawQuestions(); } } }, "Add question"),
      h("button", { class: "btn", type: "button", onclick: save }, "Save quiz"),
      h("button", { class: "btn ghost", type: "button", onclick: library }, "Cancel")),
    err));
}

/* ---------- host: live game ---------- */
function renderHost(v) {
  const end = h("button", { class: "btn small ghost", onclick: () => { if (confirm("End this game for everyone?")) socket.emit("host:end"); } }, "End game");

  if (v.phase === "lobby") {
    const joinUrl = location.host + location.pathname.replace(/index\.html$/, "");
    const connected = v.players.filter((p) => p.connected).length;
    const start = h("button", { class: "btn big", disabled: connected < 1, onclick: () => socket.emit("host:next") }, "Start game");
    return mount(shell("", h("div", { class: "row spread" }, brand(), end),
      h("div", { class: "ticket" },
        h("p", { class: "label" }, "Game PIN"), h("p", { class: "pin-big", "aria-label": v.pin.split("").join(" ") }, v.pin),
        h("p", { class: "where" }, "Join at ", h("b", null, joinUrl))),
      h("div", { class: "row spread", style: "margin:1.5rem 0 .75rem" },
        h("h2", { style: "margin:0" }, `${v.title}`), h("span", { class: "muted" }, `${v.playerCount} player${v.playerCount === 1 ? "" : "s"} joined`)),
      v.players.length
        ? h("div", { class: "chips" }, v.players.map((p) => h("span", { class: "chip" + (p.connected ? "" : " off") }, p.name,
            h("button", { "aria-label": `Remove ${p.name}`, onclick: () => socket.emit("host:kick", p.name) }, "\u00d7"))))
        : h("p", { class: "muted" }, "Waiting for players. Nicknames will appear here."),
      h("div", { style: "margin-top:1.5rem" }, start)));
  }

  if (v.phase === "question") {
    return mount(shell("",
      h("div", { class: "row spread" }, h("span", { class: "progress" }, `Question ${v.qIndex + 1} of ${v.total}`), end),
      countdown(v.question.time, v.remainingMs),
      h("h1", { class: "qtext" }, v.question.text),
      h("div", { class: "grid" }, v.question.options.map((o, i) => tile(i, o))),
      h("div", { class: "row spread", style: "margin-top:1.25rem" },
        h("span", { class: "stat" }, h("b", null, `${v.answered} / ${v.expected}`), "answered"),
        h("button", { class: "btn ghost", onclick: () => socket.emit("host:next") }, "Skip timer"))));
  }

  if (v.phase === "reveal") {
    return mount(shell("",
      h("div", { class: "row spread" }, h("span", { class: "progress" }, `Question ${v.qIndex + 1} of ${v.total}`), end),
      h("h1", { class: "qtext" }, v.question.text),
      h("div", { class: "grid" }, v.question.options.map((o, i) => tile(i, o, { right: i === v.correct, dim: i !== v.correct, count: v.counts[i] }))),
      h("h2", { style: "margin:1.75rem 0 .75rem" }, "Leaderboard"),
      h("ol", { class: "board" }, v.top.map((p, i) => h("li", null, h("span", { class: "rk" }, i + 1), h("span", { class: "nm" }, p.name),
        p.streak > 1 && h("span", { class: "muted" }, `${p.streak} in a row`), h("span", { class: "sc" }, p.score)))),
      h("div", { style: "margin-top:1.25rem" }, h("button", { class: "btn big", onclick: () => socket.emit("host:next") }, v.isLast ? "Show final results" : "Next question"))));
  }

  if (v.phase === "ended") {
    const top = v.ranking.slice(0, 3);
    const medal = ["1st", "2nd", "3rd"];
    return mount(shell("", h("div", { class: "row spread" }, brand(),
        h("div", { class: "row" },
          h("button", { class: "btn small", onclick: () => downloadCsv(v) }, "Download results (CSV)"),
          h("button", { class: "btn small ghost", onclick: () => socket.emit("host:end") }, "Close game"))),
      h("h1", { class: "hero center" }, "Final results"),
      h("div", { class: "podium" }, top.map((p, i) => h("div", { class: `step p${i + 1}` }, h("span", { class: "medal" }, medal[i]), h("div", { class: "who" }, p.name), h("div", null, p.score)))),
      h("ol", { class: "board" }, v.ranking.map((p) => h("li", null, h("span", { class: "rk" }, p.rank), h("span", { class: "nm" }, p.name),
        h("span", { class: "muted" }, `${p.correct}/${v.total} correct`), h("span", { class: "sc" }, p.score))))));
  }
}

function downloadCsv(v) {
  const safe = (s) => { s = String(s); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const rows = [["Rank", "Name", "Score", `Correct (of ${v.total})`], ...v.ranking.map((p) => [p.rank, p.name, p.score, p.correct])];
  const blob = new Blob([rows.map((r) => r.map(safe).join(",")).join("\n")], { type: "text/csv" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `quizarena-${v.pin}-results.csv` });
  document.body.append(a); a.click(); a.remove();
}

/* ---------- player ---------- */
function renderPlayer(v) {
  const leave = h("button", { class: "btn small ghost", onclick: () => { clearSession(); socket.disconnect().connect(); home(); } }, "Leave");

  if (v.phase === "lobby") {
    return mount(shell("narrow center", brand(), h("h1", { class: "hero" }, "You're in!"),
      h("p", { class: "stat" }, h("b", null, v.name), "your nickname"),
      h("p", { class: "muted" }, `${v.playerCount} player${v.playerCount === 1 ? "" : "s"} in the lobby. Look at the big screen and wait for the host to start.`), leave));
  }

  if (v.phase === "question") {
    if (v.answered) {
      return mount(shell("center", h("div", { class: "row spread" }, h("span", { class: "progress" }, `Question ${v.qIndex + 1} of ${v.total}`), h("span", { class: "progress" }, v.score + " pts")),
        h("h1", { class: "verdict" }, "Answer locked in"), h("p", { class: "muted" }, "Waiting for the other players..."),
        h("div", { class: "grid" }, v.question.options.map((o, i) => tile(i, o, { picked: i === v.choice, dim: i !== v.choice })))));
    }
    return mount(shell("", h("div", { class: "row spread" }, h("span", { class: "progress" }, `Question ${v.qIndex + 1} of ${v.total}`), h("span", { class: "progress" }, v.score + " pts")),
      countdown(v.question.time, v.remainingMs),
      h("h1", { class: "qtext", style: "font-size:1.5rem" }, v.question.text),
      h("div", { class: "grid" }, v.question.options.map((o, i) => tile(i, o, { onclick: () => socket.emit("player:answer", i) })))));
  }

  if (v.phase === "reveal") {
    const none = v.choice == null;
    return mount(shell("narrow center", brand(),
      h("h1", { class: "verdict " + (v.isCorrect ? "ok" : "no") }, v.isCorrect ? "Correct!" : none ? "Too slow" : "Not quite"),
      v.isCorrect && h("p", { style: "font-size:1.5rem;font-weight:700" }, `+${v.points} points`),
      !v.isCorrect && h("p", { class: "muted" }, `The answer was ${LETTERS[v.correct]}: ${v.question.options[v.correct]}`),
      h("div", null, h("span", { class: "stat" }, h("b", null, v.score), "total"), h("span", { class: "stat" }, h("b", null, "#" + v.rank), "rank"),
        v.streak > 1 && h("span", { class: "stat" }, h("b", null, v.streak), "in a row")),
      h("p", { class: "muted" }, "Watch the big screen for the leaderboard.")));
  }

  if (v.phase === "ended") {
    return mount(shell("narrow center", brand(), h("h1", { class: "hero" }, v.rank <= 3 ? `You finished #${v.rank}!` : `You finished #${v.rank}`),
      h("div", null, h("span", { class: "stat" }, h("b", null, v.score), "points"), h("span", { class: "stat" }, h("b", null, `${v.correctCount}/${v.total}`), "correct")),
      h("h2", { style: "margin-top:1.5rem" }, "Podium"),
      h("ol", { class: "board", style: "text-align:left" }, v.podium.map((p) => h("li", null, h("span", { class: "rk" }, p.rank), h("span", { class: "nm" }, p.name), h("span", { class: "sc" }, p.score)))),
      h("button", { class: "btn", onclick: () => { clearSession(); socket.disconnect().connect(); home(); } }, "Play again")));
  }
}

/* ---------- start ---------- */
home();
