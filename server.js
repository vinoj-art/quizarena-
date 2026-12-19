/**
 * QuizArena server
 * Express serves the web pages, Socket.IO runs the live game.
 * All game state is kept in memory (no database needed). The server is the
 * single source of truth: it runs the timers, checks answers and scores them.
 */
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 100;
const MAX_GAMES = 200;
const GAME_TTL_MS = 3 * 60 * 60 * 1000; // delete games idle for 3 hours

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

app.disable("x-powered-by");
app.get("/health", (_req, res) => res.json({ ok: true, games: games.size }));
app.use(express.static(path.join(__dirname, "public")));

/** @type {Map<string, any>} */
const games = new Map();

// ---------- helpers
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
const uid = () => crypto.randomBytes(8).toString("hex");

function newPin() {
  for (let i = 0; i < 50; i++) {
    const pin = String(crypto.randomInt(100000, 1000000));
    if (!games.has(pin)) return pin;
  }
  return null;
}

function validateQuiz(q) {
  if (!q || typeof q !== "object") return "Quiz is missing.";
  const title = clean(q.title, 80);
  if (!title) return "Give your quiz a title.";
  if (!Array.isArray(q.questions) || q.questions.length < 1) return "Add at least one question.";
  if (q.questions.length > 50) return "A quiz can have at most 50 questions.";
  const questions = [];
  for (const [i, raw] of q.questions.entries()) {
    const text = clean(raw.text, 200);
    const options = (Array.isArray(raw.options) ? raw.options : []).map((o) => clean(o, 100)).filter(Boolean);
    const correct = Number(raw.correct);
    const time = Math.min(60, Math.max(5, Number(raw.time) || 20));
    if (!text) return `Question ${i + 1} has no text.`;
    if (options.length < 2 || options.length > 4) return `Question ${i + 1} needs 2 to 4 answers.`;
    if (!Number.isInteger(correct) || correct < 0 || correct >= options.length)
      return `Question ${i + 1} needs one correct answer.`;
    questions.push({ text, options, correct, time });
  }
  return { title, questions };
}

function rankPlayers(game) {
  const list = [...game.players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  list.forEach((p, i) => (p.rank = i + 1));
  return list;
}

function touch(game) { game.lastActive = Date.now(); }

// ---------- views: what each screen is allowed to see
function hostView(game) {
  const q = game.quiz.questions[game.qIndex];
  const connected = [...game.players.values()].filter((p) => p.connected);
  const view = {
    role: "host",
    pin: game.pin,
    title: game.quiz.title,
    phase: game.phase,
    total: game.quiz.questions.length,
    qIndex: game.qIndex,
    players: [...game.players.values()].map((p) => ({ name: p.name, connected: p.connected })),
    playerCount: game.players.size,
  };
  if (game.phase === "question" || game.phase === "reveal") {
    view.question = { text: q.text, options: q.options, time: q.time };
    view.remainingMs = Math.max(0, game.endsAt - Date.now());
    view.answered = game.answers.size;
    view.expected = connected.length;
  }
  if (game.phase === "reveal") {
    view.correct = q.correct;
    view.counts = q.options.map((_, i) => [...game.answers.values()].filter((a) => a.choice === i).length);
    view.top = rankPlayers(game).slice(0, 5).map((p) => ({ name: p.name, score: p.score, streak: p.streak }));
    view.isLast = game.qIndex === game.quiz.questions.length - 1;
  }
  if (game.phase === "ended") {
    view.ranking = rankPlayers(game).map((p) => ({ rank: p.rank, name: p.name, score: p.score, correct: p.correctCount }));
  }
  return view;
}

function playerView(game, p) {
  const q = game.quiz.questions[game.qIndex];
  const view = {
    role: "player",
    pin: game.pin,
    title: game.quiz.title,
    name: p.name,
    phase: game.phase,
    score: p.score,
    playerCount: game.players.size,
    total: game.quiz.questions.length,
    qIndex: game.qIndex,
  };
  if (game.phase === "question" || game.phase === "reveal") {
    view.question = { text: q.text, options: q.options, time: q.time };
    view.remainingMs = Math.max(0, game.endsAt - Date.now());
    const mine = game.answers.get(p.id);
    view.answered = !!mine;
    view.choice = mine ? mine.choice : null;
  }
  if (game.phase === "reveal") {
    const mine = game.answers.get(p.id);
    rankPlayers(game);
    view.correct = q.correct;
    view.isCorrect = !!mine && mine.choice === q.correct;
    view.points = mine ? mine.points : 0;
    view.streak = p.streak;
    view.rank = p.rank;
  }
  if (game.phase === "ended") {
    rankPlayers(game);
    view.rank = p.rank;
    view.correctCount = p.correctCount;
    view.podium = rankPlayers(game).slice(0, 3).map((x) => ({ rank: x.rank, name: x.name, score: x.score }));
  }
  return view;
}

function pushAll(game) {
  if (game.hostSocket) io.to(game.hostSocket).emit("state", hostView(game));
  for (const p of game.players.values()) if (p.socketId) io.to(p.socketId).emit("state", playerView(game, p));
}
function pushHost(game) { if (game.hostSocket) io.to(game.hostSocket).emit("state", hostView(game)); }

// ---------- game flow
function startQuestion(game) {
  const q = game.quiz.questions[game.qIndex];
  game.phase = "question";
  game.answers = new Map();
  game.startedAt = Date.now();
  game.endsAt = game.startedAt + q.time * 1000;
  clearTimeout(game.timer);
  game.timer = setTimeout(() => endQuestion(game), q.time * 1000 + 300);
  touch(game);
  pushAll(game);
}

function endQuestion(game) {
  if (game.phase !== "question") return;
  clearTimeout(game.timer);
  const q = game.quiz.questions[game.qIndex];
  for (const p of game.players.values()) {
    const a = game.answers.get(p.id);
    if (a && a.choice === q.correct) {
      p.streak += 1;
      p.correctCount += 1;
      const frac = Math.min(1, a.ms / (q.time * 1000));
      const base = Math.round(1000 * (1 - frac / 2));
      const bonus = Math.min(p.streak - 1, 5) * 100;
      a.points = base + bonus;
      p.score += a.points;
    } else {
      p.streak = 0;
      if (a) a.points = 0;
    }
  }
  game.phase = "reveal";
  touch(game);
  pushAll(game);
}

function nextStep(game) {
  if (game.phase === "lobby") {
    if ([...game.players.values()].filter((p) => p.connected).length < 1) return;
    game.qIndex = 0;
    return startQuestion(game);
  }
  if (game.phase === "question") return endQuestion(game); // skip the timer
  if (game.phase === "reveal") {
    if (game.qIndex >= game.quiz.questions.length - 1) {
      game.phase = "ended";
      touch(game);
      return pushAll(game);
    }
    game.qIndex += 1;
    return startQuestion(game);
  }
}

function destroyGame(game, reason) {
  clearTimeout(game.timer);
  io.to(game.pin).emit("closed", reason);
  games.delete(game.pin);
}

setInterval(() => {
  const now = Date.now();
  for (const g of games.values()) if (now - g.lastActive > GAME_TTL_MS) destroyGame(g, "Game expired.");
}, 10 * 60 * 1000).unref();

// ---------- sockets
io.on("connection", (socket) => {
  let joinAttempts = 0;
  const gameOfHost = () => [...games.values()].find((g) => g.hostSocket === socket.id);
  const bind = () => socket.data;

  socket.on("host:create", (payload, cb) => {
    if (typeof cb !== "function") return;
    if (games.size >= MAX_GAMES) return cb({ ok: false, error: "Server is busy. Try again later." });
    const quiz = validateQuiz(payload && payload.quiz);
    if (typeof quiz === "string") return cb({ ok: false, error: quiz });
    const pin = newPin();
    if (!pin) return cb({ ok: false, error: "Could not create a PIN. Try again." });
    const game = {
      pin, quiz, phase: "lobby", qIndex: 0, players: new Map(), answers: new Map(),
      hostToken: uid(), hostSocket: socket.id, timer: null, endsAt: 0, startedAt: 0, lastActive: Date.now(),
    };
    games.set(pin, game);
    socket.join(pin);
    bind().role = "host"; bind().pin = pin;
    cb({ ok: true, pin, hostToken: game.hostToken });
    pushHost(game);
  });

  socket.on("host:rejoin", ({ pin, hostToken } = {}, cb) => {
    const game = games.get(String(pin));
    if (!game || game.hostToken !== hostToken) return typeof cb === "function" && cb({ ok: false });
    game.hostSocket = socket.id;
    socket.join(game.pin);
    bind().role = "host"; bind().pin = game.pin;
    if (typeof cb === "function") cb({ ok: true });
    pushHost(game);
  });

  socket.on("host:next", () => {
    const game = gameOfHost(); if (game) nextStep(game);
  });
  socket.on("host:kick", (name) => {
    const game = gameOfHost();
    if (!game || game.phase !== "lobby") return;
    for (const [id, p] of game.players) if (p.name === name) {
      if (p.socketId) { io.to(p.socketId).emit("closed", "You were removed from the game."); }
      game.players.delete(id);
    }
    pushAll(game);
  });
  socket.on("host:end", () => {
    const game = gameOfHost(); if (game) destroyGame(game, "The host ended the game.");
  });

  socket.on("player:join", ({ pin, name, playerId } = {}, cb) => {
    if (typeof cb !== "function") return;
    if (++joinAttempts > 20) return cb({ ok: false, error: "Too many attempts. Refresh the page." });
    const game = games.get(String(pin || "").trim());
    if (!game) return cb({ ok: false, error: "No game with that PIN. Check the number on the screen." });

    // reconnect an existing player
    const existing = playerId && game.players.get(String(playerId));
    if (existing) {
      existing.socketId = socket.id; existing.connected = true;
      socket.join(game.pin); bind().role = "player"; bind().pin = game.pin; bind().playerId = existing.id;
      cb({ ok: true, playerId: existing.id, name: existing.name });
      pushAll(game);
      return;
    }
    if (game.phase !== "lobby") return cb({ ok: false, error: "This game has already started." });
    if (game.players.size >= MAX_PLAYERS) return cb({ ok: false, error: "This game is full." });
    const nick = clean(name, 16);
    if (!nick) return cb({ ok: false, error: "Type a nickname." });
    for (const p of game.players.values())
      if (p.name.toLowerCase() === nick.toLowerCase()) return cb({ ok: false, error: "That nickname is taken. Try another." });
    const p = { id: uid(), name: nick, score: 0, streak: 0, correctCount: 0, rank: 0, socketId: socket.id, connected: true };
    game.players.set(p.id, p);
    socket.join(game.pin); bind().role = "player"; bind().pin = game.pin; bind().playerId = p.id;
    touch(game);
    cb({ ok: true, playerId: p.id, name: p.name });
    pushAll(game);
  });

  socket.on("player:answer", (choice) => {
    const { pin, playerId } = bind();
    const game = games.get(pin);
    if (!game || game.phase !== "question" || !playerId) return;
    const p = game.players.get(playerId);
    const q = game.quiz.questions[game.qIndex];
    choice = Number(choice);
    if (!p || game.answers.has(p.id) || !Number.isInteger(choice) || choice < 0 || choice >= q.options.length) return;
    if (Date.now() > game.endsAt + 300) return;
    game.answers.set(p.id, { choice, ms: Date.now() - game.startedAt, points: 0 });
    const connected = [...game.players.values()].filter((x) => x.connected).length;
    if (game.answers.size >= connected) return endQuestion(game); // everyone answered
    io.to(socket.id).emit("state", playerView(game, p));
    pushHost(game);
  });

  socket.on("disconnect", () => {
    const { pin, playerId, role } = socket.data;
    const game = games.get(pin);
    if (!game) return;
    if (role === "player" && playerId) {
      const p = game.players.get(playerId);
      if (p && p.socketId === socket.id) {
        p.connected = false;
        if (game.phase === "lobby") game.players.delete(p.id); // leaving the lobby = leaving the game
        const connected = [...game.players.values()].filter((x) => x.connected).length;
        if (game.phase === "question" && connected > 0 && game.answers.size >= connected) return endQuestion(game);
        pushHost(game);
      }
    }
  });
});

server.listen(PORT, () => console.log(`QuizArena running on http://localhost:${PORT}`));
