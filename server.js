// Bible Quiz group-play server. No dependencies: plain Node (>=18).
// Players open the page on their phones, enter a room code, and the server
// runs the questions, timing and scoring. Live updates use Server-Sent Events.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
// Files normally live in ./public; a flat layout (everything in one folder) also works.
const PUBLIC = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname;
const S = require(path.join(PUBLIC, 'shared.js'));
const { CATEGORIES, QUESTIONS } = require(path.join(PUBLIC, 'questions.js'));

const PORT = process.env.PORT || 3000;
const PRIVATE_FILES = new Set(['server.js', 'package.json', 'render.yaml', '.gitignore']);
const REVEAL_MS = 12000;
const rooms = new Map();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

const rid = () => Math.random().toString(36).slice(2, 10);
function roomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
    if (!rooms.has(c)) return c;
  }
}
const cleanName = (n) => String(n || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Player';

function cleanSettings(s = {}) {
  const valid = CATEGORIES.map((c) => c.id);
  const cats = Array.isArray(s.cats) ? s.cats.filter((c) => valid.includes(c)) : [];
  return {
    cats,
    diff: [0, 1, 2, 3].includes(Number(s.diff)) ? Number(s.diff) : 0,
    n: Math.max(3, Math.min(30, Number(s.n) || 10)),
    time: Math.max(8, Math.min(60, Number(s.time) || 20)),
  };
}

function newRoom(hostName, settings) {
  const code = roomCode();
  const room = {
    code, hostId: null, players: new Map(), phase: 'lobby', settings: cleanSettings(settings),
    prepared: [], qi: -1, answers: new Map(), deadline: 0, qTime: 0, timer: null, hostGrace: null, touched: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

function addPlayer(room, name) {
  const p = { id: rid(), name: cleanName(name), score: 0, streak: 0, correct: 0, clients: new Set(), connected: false };
  // keep names unique
  let base = p.name, k = 2;
  while ([...room.players.values()].some((x) => x.name.toLowerCase() === p.name.toLowerCase())) p.name = `${base} ${k++}`;
  room.players.set(p.id, p);
  return p;
}

function view(room, pid) {
  const players = [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, score: p.score, streak: p.streak, correct: p.correct, connected: p.connected, answered: room.answers.has(p.id) }))
    .sort((a, b) => b.score - a.score);
  const v = {
    code: room.code, phase: room.phase, hostId: room.hostId, you: pid, settings: room.settings,
    players, serverNow: Date.now(), qi: room.qi, n: room.prepared.length,
  };
  if (room.phase === 'question' || room.phase === 'reveal') {
    const cur = room.prepared[room.qi];
    v.q = { ...cur.pub, i: room.qi, n: room.prepared.length, deadline: room.deadline, time: room.qTime };
    const mine = room.answers.get(pid);
    v.myAnswer = mine ? { val: mine.val, correct: mine.correct, pts: mine.pts } : null;
  }
  if (room.phase === 'reveal') {
    const cur = room.prepared[room.qi];
    const tally = cur.pub.o ? cur.pub.o.map(() => 0) : null;
    const results = {};
    for (const [id, a] of room.answers) {
      if (tally && Number.isInteger(Number(a.val)) && tally[a.val] !== undefined) tally[a.val]++;
      results[id] = { correct: a.correct, pts: a.pts, val: cur.t === 'text' ? String(a.val).slice(0, 40) : a.val };
    }
    v.reveal = { key: cur.key, answer: cur.answer, ref: cur.ref, tally, results, nextAt: room.nextAt };
  }
  return v;
}

function send(res, v) { res.write(`data: ${JSON.stringify(v)}\n\n`); }
function broadcast(room) {
  room.touched = Date.now();
  for (const p of room.players.values()) for (const res of p.clients) send(res, view(room, p.id));
}

function startQuestion(room) {
  clearTimeout(room.timer);
  room.phase = 'question';
  room.answers = new Map();
  const cur = room.prepared[room.qi];
  room.qTime = room.settings.time + (cur.t === 'text' ? 10 : 0);
  room.deadline = Date.now() + room.qTime * 1000;
  room.timer = setTimeout(() => reveal(room), room.qTime * 1000 + 400);
  broadcast(room);
}

function reveal(room) {
  if (room.phase !== 'question') return;
  clearTimeout(room.timer);
  for (const p of room.players.values()) if (!room.answers.has(p.id)) p.streak = 0;
  room.phase = 'reveal';
  room.nextAt = Date.now() + REVEAL_MS;
  room.timer = setTimeout(() => next(room), REVEAL_MS);
  broadcast(room);
}

function next(room) {
  if (room.phase !== 'reveal') return;
  clearTimeout(room.timer);
  if (room.qi + 1 >= room.prepared.length) { room.phase = 'final'; broadcast(room); return; }
  room.qi++;
  startQuestion(room);
}

function startGame(room) {
  const s = room.settings;
  const qs = S.pick(QUESTIONS, s);
  if (!qs.length) return false;
  room.prepared = qs.map(S.prepare);
  for (const p of room.players.values()) { p.score = 0; p.streak = 0; p.correct = 0; }
  room.qi = 0;
  startQuestion(room);
  return true;
}

function handleAnswer(room, pid, val) {
  if (room.phase !== 'question' || room.answers.has(pid) || Date.now() > room.deadline + 600) return false;
  const p = room.players.get(pid);
  const cur = room.prepared[room.qi];
  const correct = S.isCorrect(cur, val);
  let pts = 0;
  if (correct) {
    p.streak++; p.correct++;
    pts = S.points(cur.t, (room.deadline - Date.now()) / (room.qTime * 1000), p.streak - 1);
    p.score += pts;
  } else p.streak = 0;
  room.answers.set(pid, { val: cur.t === 'text' ? String(val).slice(0, 60) : Number(val), correct, pts });
  const everyone = [...room.players.values()].filter((x) => x.connected);
  if (everyone.every((x) => room.answers.has(x.id))) { clearTimeout(room.timer); room.timer = setTimeout(() => reveal(room), 900); }
  broadcast(room);
  return true;
}

function reassignHost(room) {
  const nh = [...room.players.values()].find((p) => p.connected);
  if (nh) { room.hostId = nh.id; broadcast(room); }
}

function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 20000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

// Song list comes straight from jw.org's public media service (we only pass along the
// links; the audio streams from jw.org's own servers, nothing is copied or re-hosted).
let songCache = { at: 0, list: [] };
async function getSongs() {
  if (songCache.list.length && Date.now() - songCache.at < 12 * 3600 * 1000) return songCache.list;
  try {
    const r = await fetch('https://b.jw-cdn.org/apis/pub-media/GETPUBMEDIALINKS?output=json&pub=sjjm&fileformat=MP3&alllangs=0&langwritten=E&txtCMSLang=E');
    const j = await r.json();
    const seen = new Set();
    const list = [];
    for (const f of (j.files && j.files.E && j.files.E.MP3) || []) {
      if (!f.file || !f.file.url || !/^https:\/\/[\w.-]*jw-cdn\.org\//.test(f.file.url) || seen.has(f.track) || /audio description/i.test(f.title || '')) continue;
      seen.add(f.track);
      list.push({ n: f.track, title: String(f.title || '').replace(/^\d+\.\s*/, ''), url: f.file.url });
    }
    if (list.length) songCache = { at: Date.now(), list };
  } catch {}
  return songCache.list;
}

async function api(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/songs') return json(res, 200, await getSongs());
  if (req.method === 'GET' && url.pathname === '/api/events') {
    const room = rooms.get((url.searchParams.get('code') || '').toUpperCase());
    const p = room && room.players.get(url.searchParams.get('pid'));
    if (!p) return json(res, 404, { error: 'room not found' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    p.clients.add(res); p.connected = true;
    if (room.hostId === p.id) clearTimeout(room.hostGrace);
    send(res, view(room, p.id));
    broadcast(room);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping); p.clients.delete(res);
      if (!p.clients.size) {
        p.connected = false;
        if (room.hostId === p.id) { clearTimeout(room.hostGrace); room.hostGrace = setTimeout(() => reassignHost(room), 20000); }
        broadcast(room);
      }
    });
    return;
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'method' });
  const b = await readBody(req);

  if (url.pathname === '/api/create') {
    const room = newRoom(b.name, b.settings);
    const p = addPlayer(room, b.name);
    room.hostId = p.id;
    return json(res, 200, { code: room.code, pid: p.id });
  }
  const room = rooms.get(String(b.code || '').toUpperCase());
  if (!room) return json(res, 404, { error: 'Room not found. Check the code.' });

  if (url.pathname === '/api/join') {
    if (b.pid && room.players.has(b.pid)) return json(res, 200, { code: room.code, pid: b.pid });
    if (room.phase !== 'lobby') return json(res, 409, { error: 'That game already started.' });
    if (room.players.size >= 24) return json(res, 409, { error: 'Room is full.' });
    const p = addPlayer(room, b.name);
    return json(res, 200, { code: room.code, pid: p.id });
  }

  const p = room.players.get(b.pid);
  if (!p) return json(res, 403, { error: 'Not in this room.' });
  const isHost = room.hostId === p.id;

  switch (url.pathname) {
    case '/api/settings':
      if (!isHost || room.phase !== 'lobby') return json(res, 403, { error: 'Host only.' });
      room.settings = cleanSettings(b.settings); broadcast(room); break;
    case '/api/start':
      if (!isHost || (room.phase !== 'lobby' && room.phase !== 'final')) return json(res, 403, { error: 'Host only.' });
      if (!startGame(room)) return json(res, 400, { error: 'No questions match those settings.' });
      break;
    case '/api/answer':
      if (!handleAnswer(room, p.id, b.val)) return json(res, 409, { error: 'Too late.' });
      break;
    case '/api/next':
      if (!isHost) return json(res, 403, { error: 'Host only.' });
      if (room.phase === 'question') reveal(room); else next(room);
      break;
    case '/api/lobby':
      if (!isHost || room.phase !== 'final') return json(res, 403, { error: 'Host only.' });
      room.phase = 'lobby'; room.qi = -1; room.prepared = []; broadcast(room); break;
    case '/api/leave':
      room.players.delete(p.id);
      if (!room.players.size) { clearTimeout(room.timer); rooms.delete(room.code); }
      else { if (isHost) reassignHost(room); broadcast(room); }
      break;
    default: return json(res, 404, { error: 'unknown' });
  }
  json(res, 200, { ok: true });
}

function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC) || PRIVATE_FILES.has(path.basename(file))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res, url).catch(() => { try { json(res, 500, { error: 'server' }); } catch {} });
  serveStatic(req, res, url);
}).listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Bible Quiz is running!\n`);
  console.log(`  On this computer:  http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list) if (i.family === 'IPv4' && !i.internal) console.log(`  On your phones:    http://${i.address}:${PORT}   (same Wi-Fi)`);
  console.log('');
});

// tidy up abandoned rooms
setInterval(() => {
  for (const [code, r] of rooms) {
    const anyone = [...r.players.values()].some((p) => p.connected);
    if (!anyone && Date.now() - r.touched > 10 * 60 * 1000) { clearTimeout(r.timer); rooms.delete(code); }
  }
}, 60000);
