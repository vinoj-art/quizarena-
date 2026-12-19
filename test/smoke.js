// Plays a whole game with a host and 3 simulated players. Run: npm test
const { spawn } = require("child_process");
const { io } = require("socket.io-client");
const assert = require("assert");
const PORT = 3111, URL = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const emit = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
const mk = () => { const s = io(URL, { forceNew: true }); s.last = null; s.on("state", (v) => (s.last = v)); return s; };
const waitFor = async (s, fn, label) => { for (let i = 0; i < 100; i++) { if (s.last && fn(s.last)) return s.last; await sleep(50); } throw new Error("timeout: " + label); };

(async () => {
  await sleep(700);
  const quiz = { title: "T", questions: [
    { text: "Q1", options: ["a", "b", "c"], correct: 1, time: 10 },
    { text: "Q2", options: ["x", "y"], correct: 0, time: 10 } ] };
  const host = mk(), p1 = mk(), p2 = mk(), p3 = mk();
  assert.equal((await emit(host, "host:create", { quiz: { title: "", questions: [] } })).ok, false, "invalid quiz rejected");
  const g = await emit(host, "host:create", { quiz });
  assert(g.ok && /^\d{6}$/.test(g.pin), "PIN created");
  assert.equal((await emit(p1, "player:join", { pin: "000000", name: "A" })).ok, false, "bad pin rejected");
  const j1 = await emit(p1, "player:join", { pin: g.pin, name: "Ana" });
  const j2 = await emit(p2, "player:join", { pin: g.pin, name: "Bo" });
  assert(j1.ok && j2.ok);
  assert.equal((await emit(p3, "player:join", { pin: g.pin, name: "ana" })).ok, false, "duplicate nickname rejected");
  const j3 = await emit(p3, "player:join", { pin: g.pin, name: "<b>Cy</b>" });
  assert(j3.ok && !j3.name.includes("<"), "nickname sanitised");
  await waitFor(host, (v) => v.playerCount === 3, "lobby");

  host.emit("host:next");
  const q1 = await waitFor(p1, (v) => v.phase === "question", "q1");
  assert.equal(q1.correct, undefined, "correct answer is NOT sent during question");
  p1.emit("player:answer", 1);        // right
  p2.emit("player:answer", 0);        // wrong
  await sleep(300);
  p3.emit("player:answer", 1);        // right, later
  const r1 = await waitFor(host, (v) => v.phase === "reveal", "reveal 1 (everyone answered)");
  assert.deepEqual(r1.counts, [1, 2, 0]);
  const a1 = await waitFor(p1, (v) => v.phase === "reveal", "p1 reveal");
  const a3 = await waitFor(p3, (v) => v.phase === "reveal", "p3 reveal");
  assert(a1.isCorrect && a1.points > 900 && a1.points >= a3.points, "faster answer scores >= slower");
  const a2 = await waitFor(p2, (v) => v.phase === "reveal", "p2 reveal");
  assert(!a2.isCorrect && a2.score === 0);

  // reconnect: Bo refreshes the page mid-game
  p2.disconnect();
  const p2b = mk();
  assert((await emit(p2b, "player:join", { pin: g.pin, name: "Bo", playerId: j2.playerId })).ok, "rejoin works");
  host.emit("host:next");
  await waitFor(p2b, (v) => v.phase === "question" && v.qIndex === 1, "q2 after rejoin");
  p1.emit("player:answer", 0); p1.emit("player:answer", 1); // second answer must be ignored
  p2b.emit("player:answer", 0);
  host.emit("host:next");             // host skips timer
  const r2 = await waitFor(host, (v) => v.phase === "reveal" && v.qIndex === 1, "reveal 2");
  assert.equal(r2.isLast, true);
  host.emit("host:next");
  const end = await waitFor(host, (v) => v.phase === "ended", "ended");
  assert.equal(end.ranking[0].name, "Ana");
  assert(end.ranking[0].score > end.ranking[1].score);
  console.log("PASS: full game, scoring, validation, reconnect OK");
  console.log("Ranking:", end.ranking.map((r) => `${r.rank}.${r.name}=${r.score}`).join("  "));
  [host, p1, p2b, p3].forEach((s) => s.close()); srv.kill(); process.exit(0);
})().catch((e) => { console.error("FAIL:", e.message); srv.kill(); process.exit(1); });
