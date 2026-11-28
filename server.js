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
const PRIVATE_FILES = new Set(['server.js', 'package.json', 'render.yaml', '.gitignore', 'rooms-data.json']);
const SAVE_FILE = path.join(process.env.DATA_DIR || __dirname, 'rooms-data.json');
const REVEAL_MS = 12000;
const rooms = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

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
    teams: [0, 2, 3, 4].includes(Number(s.teams)) ? Number(s.teams) : 0,
  };
}

// ---------- teams ----------
function smallestTeam(room, n) {
  const c = Array(n).fill(0);
  for (const p of room.players.values()) if (p.team >= 0 && p.team < n) c[p.team]++;
  return c.indexOf(Math.min(...c));
}
function autoAssign(room) {
  const n = room.settings.teams;
  for (const p of room.players.values()) {
    if (!n) { p.team = -1; continue; }
    if (!(p.team >= 0 && p.team < n)) p.team = smallestTeam(room, n);
  }
}
function teamBoard(room) {
  const n = room.settings.teams;
  if (!n) return null;
  const t = Array.from({ length: n }, (_, i) => ({ i, total: 0, count: 0, correct: 0 }));
  for (const p of room.players.values()) if (t[p.team]) { t[p.team].total += p.score; t[p.team].count++; t[p.team].correct += p.correct; }
  // a team's score is the average of its members, so uneven teams stay fair
  return t.map((x) => ({ i: x.i, score: x.count ? Math.round(x.total / x.count) : 0, total: x.total, count: x.count, correct: x.correct }));
}

function newRoom(settings) {
  const code = roomCode();
  const room = {
    code, hostId: null, players: new Map(), phase: 'lobby', settings: cleanSettings(settings),
    prepared: [], qi: -1, answers: new Map(), deadline: 0, qTime: 0, nextAt: 0, timer: null, hostGrace: null,
    touched: Date.now(), tv: new Set(), paused: false, pauseLeft: 0,
  };
  rooms.set(code, room);
  return room;
}

function addPlayer(room, name) {
  const p = { id: rid(), name: cleanName(name), score: 0, streak: 0, correct: 0, team: -1, clients: new Set(), connected: false };
  const base = p.name; let k = 2;
  while ([...room.players.values()].some((x) => x.name.toLowerCase() === p.name.toLowerCase())) p.name = `${base} ${k++}`;
  room.players.set(p.id, p);
  autoAssign(room);
  return p;
}

function view(room, pid) {
  const players = [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, score: p.score, streak: p.streak, correct: p.correct, team: p.team, connected: p.connected, answered: room.answers.has(p.id) }))
    .sort((a, b) => b.score - a.score);
  const v = {
    code: room.code, phase: room.phase, hostId: room.hostId, you: pid, settings: room.settings,
    players, serverNow: Date.now(), qi: room.qi, n: room.prepared.length,
    paused: room.paused, pauseLeft: room.pauseLeft, teams: teamBoard(room),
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

let saveT = null;
function scheduleSave() { if (!saveT) saveT = setTimeout(() => { saveT = null; saveNow(); }, 1500); }

function send(res, v) { res.write(`data: ${JSON.stringify(v)}\n\n`); }
function broadcast(room) {
  room.touched = Date.now();
  for (const p of room.players.values()) for (const res of p.clients) send(res, view(room, p.id));
  if (room.tv.size) { const v = view(room, null); for (const res of room.tv) send(res, v); }
  scheduleSave();
}

function startQuestion(room) {
  clearTimeout(room.timer);
  room.phase = 'question';
  room.paused = false;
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
  room.paused = false;
  for (const p of room.players.values()) if (!room.answers.has(p.id)) p.streak = 0;
  room.phase = 'reveal';
  room.nextAt = Date.now() + REVEAL_MS;
  room.timer = setTimeout(() => next(room), REVEAL_MS);
  broadcast(room);
}

function next(room) {
  if (room.phase !== 'reveal') return;
  clearTimeout(room.timer);
  room.paused = false;
  if (room.qi + 1 >= room.prepared.length) { room.phase = 'final'; broadcast(room); return; }
  room.qi++;
  startQuestion(room);
}

function togglePause(room) {
  if (room.phase !== 'question' && room.phase !== 'reveal') return;
  if (room.paused) {
    room.paused = false;
    if (room.phase === 'question') {
      room.deadline = Date.now() + room.pauseLeft;
      room.timer = setTimeout(() => reveal(room), room.pauseLeft + 400);
    } else {
      room.nextAt = Date.now() + room.pauseLeft;
      room.timer = setTimeout(() => next(room), room.pauseLeft);
    }
  } else {
    room.paused = true;
    clearTimeout(room.timer);
    room.pauseLeft = Math.max(1000, (room.phase === 'question' ? room.deadline : room.nextAt) - Date.now());
  }
  broadcast(room);
}

function startGame(room) {
  const qs = S.pick(QUESTIONS, room.settings);
  if (!qs.length) return false;
  room.prepared = qs.map((q) => S.prepare(q));
  autoAssign(room);
  for (const p of room.players.values()) { p.score = 0; p.streak = 0; p.correct = 0; }
  room.qi = 0;
  startQuestion(room);
  return true;
}

function handleAnswer(room, pid, val) {
  if (room.phase !== 'question' || room.paused || room.answers.has(pid) || Date.now() > room.deadline + 600) return false;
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

// ---------- saving games so a quick server restart doesn't wipe them ----------
function saveNow() {
  try {
    const out = [];
    for (const r of rooms.values()) {
      out.push({
        code: r.code, hostId: r.hostId, phase: r.phase, settings: r.settings, prepared: r.prepared, qi: r.qi,
        answers: [...r.answers], deadline: r.deadline, qTime: r.qTime, nextAt: r.nextAt, paused: r.paused, pauseLeft: r.pauseLeft,
        players: [...r.players.values()].map((p) => ({ id: p.id, name: p.name, score: p.score, streak: p.streak, correct: p.correct, team: p.team })),
      });
    }
    fs.writeFileSync(SAVE_FILE, JSON.stringify({ at: Date.now(), rooms: out }));
  } catch {}
}
function loadRooms() {
  try {
    const j = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'));
    if (Date.now() - j.at > 30 * 60 * 1000) return;
    for (const d of j.rooms) {
      const room = {
        code: d.code, hostId: d.hostId, players: new Map(), phase: d.phase, settings: cleanSettings(d.settings), prepared: d.prepared || [],
        qi: d.qi, answers: new Map(d.answers || []), deadline: d.deadline, qTime: d.qTime, nextAt: d.nextAt, timer: null,
        hostGrace: null, touched: Date.now(), tv: new Set(), paused: !!d.paused, pauseLeft: d.pauseLeft || 0,
      };
      for (const p of d.players) room.players.set(p.id, { ...p, clients: new Set(), connected: false });
      if (!room.players.size) continue;
      if (!room.paused) {
        if (room.phase === 'question') room.timer = setTimeout(() => reveal(room), Math.max(500, room.deadline - Date.now()) + 400);
        else if (room.phase === 'reveal') room.timer = setTimeout(() => next(room), Math.max(500, room.nextAt - Date.now()));
      }
      room.hostGrace = setTimeout(() => reassignHost(room), 30000);
      rooms.set(room.code, room);
    }
  } catch {}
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

// ---------- verse text from wol.jw.org (New World Translation), looked up on request ----------
const BOOKS = ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation'];
const BOOK_NAMES = [...BOOKS.map((n, i) => [n, i + 1]), ['Psalm', 19], ['Song of Songs', 22]].sort((a, b) => b[0].length - a[0].length);
const chapterCache = new Map();
const verseCache = new Map();

async function chapterVerses(b, c) {
  const k = b + '/' + c;
  if (chapterCache.has(k)) return chapterCache.get(k);
  let html = '';
  for (let t = 0; t < 2 && !html; t++) {
    try { const r = await fetch(`https://wol.jw.org/en/wol/b/r1/lp-e/nwtsty/${b}/${c}`); if (r.ok) html = await r.text(); } catch {}
  }
  const v = {};
  const re = /<span id="v\d+-\d+-(\d+)-\d+" class="v">([\s\S]*?)<\/span>/g;
  let m;
  while ((m = re.exec(html))) {
    const t = m[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/^\s*\d+\s+/, '').replace(/[+*]/g, '').replace(/\s+/g, ' ').trim();
    v[m[1]] = ((v[m[1]] || '') + ' ' + t).trim();
  }
  if (Object.keys(v).length) { if (chapterCache.size > 300) chapterCache.clear(); chapterCache.set(k, v); }
  return v;
}

function parseRef(ref) {
  const out = []; let book = null, ch = null;
  for (let seg of String(ref).replace(/[–—]/g, '-').split(';')) {
    seg = seg.trim();
    const bm = BOOK_NAMES.find(([n]) => seg.startsWith(n + ' ') || seg === n);
    if (bm) { book = bm[1]; seg = seg.slice(bm[0].length).trim(); ch = null; }
    if (book == null || !seg) return null;
    const mm = seg.match(/^(\d+):(.+)$/);
    let rest;
    if (mm) { ch = +mm[1]; rest = mm[2]; }
    else if (/^\d+$/.test(seg) && !bm && ch != null) rest = seg;
    else return null; // whole chapters / cross-chapter ranges: just link to wol
    if (rest.includes(':')) return null;
    for (const part of rest.split(',')) {
      const [a, b] = part.trim().split('-').map(Number);
      if (!a) return null;
      out.push({ book, ch, from: a, to: b || a });
    }
  }
  return out.length ? out : null;
}

async function getVerse(ref) {
  ref = String(ref || '').slice(0, 80);
  if (verseCache.has(ref)) return verseCache.get(ref);
  const parts = parseRef(ref);
  let result = { ref, verses: [] };
  if (parts) {
    let count = 0;
    for (const s of parts) {
      const v = await chapterVerses(s.book, s.ch);
      for (let n = s.from; n <= s.to && count < 8; n++) if (v[n]) { result.verses.push({ ch: s.ch, n, t: v[n].slice(0, 600) }); count++; }
    }
  }
  if (result.verses.length) { if (verseCache.size > 600) verseCache.clear(); verseCache.set(ref, result); }
  return result;
}

async function api(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname === '/api/songs') return json(res, 200, await getSongs());
  if (req.method === 'GET' && url.pathname === '/api/verse') return json(res, 200, await getVerse(url.searchParams.get('ref')));
  if (req.method === 'GET' && url.pathname === '/api/events') {
    const room = rooms.get((url.searchParams.get('code') || '').toUpperCase());
    if (!room) return json(res, 404, { error: 'room not found' });
    const tvMode = url.searchParams.get('tv');
    const p = tvMode ? null : room.players.get(url.searchParams.get('pid'));
    if (!tvMode && !p) return json(res, 404, { error: 'room not found' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    if (tvMode) {
      room.tv.add(res);
      send(res, view(room, null));
      req.on('close', () => { clearInterval(ping); room.tv.delete(res); });
      return;
    }
    p.clients.add(res); p.connected = true;
    if (room.hostId === p.id) clearTimeout(room.hostGrace);
    send(res, view(room, p.id));
    broadcast(room);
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
    const room = newRoom(b.settings);
    const p = addPlayer(room, b.name);
    room.hostId = p.id;
    scheduleSave();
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
      room.settings = cleanSettings(b.settings); autoAssign(room); broadcast(room); break;
    case '/api/team': {
      const t = Number(b.team);
      if (room.phase !== 'lobby' || !room.settings.teams || !(t >= 0 && t < room.settings.teams)) return json(res, 400, { error: 'Cannot switch teams now.' });
      p.team = t; broadcast(room); break;
    }
    case '/api/start':
      if (!isHost || (room.phase !== 'lobby' && room.phase !== 'final')) return json(res, 403, { error: 'Host only.' });
      if (!startGame(room)) return json(res, 400, { error: 'No questions match those settings.' });
      break;
    case '/api/answer':
      if (!handleAnswer(room, p.id, b.val)) return json(res, 409, { error: 'Too late.' });
      break;
    case '/api/next':
      if (!isHost) return json(res, 403, { error: 'Host only.' });
      room.paused = false;
      if (room.phase === 'question') reveal(room); else next(room);
      break;
    case '/api/pause':
      if (!isHost) return json(res, 403, { error: 'Host only.' });
      togglePause(room); break;
    case '/api/kick': {
      const t = room.players.get(b.target);
      if (!isHost || !t || t.id === p.id) return json(res, 403, { error: 'Cannot remove that player.' });
      for (const c of t.clients) { try { c.write('data: {"kicked":true}\n\n'); c.end(); } catch {} }
      room.players.delete(t.id); room.answers.delete(t.id);
      broadcast(room); break;
    }
    case '/api/lobby':
      if (!isHost || room.phase !== 'final') return json(res, 403, { error: 'Host only.' });
      room.phase = 'lobby'; room.qi = -1; room.prepared = []; broadcast(room); break;
    case '/api/leave':
      room.players.delete(p.id); room.answers.delete(p.id);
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

loadRooms();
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
    const anyone = [...r.players.values()].some((p) => p.connected) || r.tv.size;
    if (!anyone && Date.now() - r.touched > 10 * 60 * 1000) { clearTimeout(r.timer); rooms.delete(code); }
  }
}, 60000);

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { saveNow(); process.exit(0); });
