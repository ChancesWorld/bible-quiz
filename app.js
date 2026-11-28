(() => {
  const B = window.BibleBank, S = window.BibleShared, FX = window.FX;
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const isFile = location.protocol === 'file:';
  const qparams = new URLSearchParams(location.search);
  const tvParam = qparams.get('tv');           // ?tv=ABCD  -> big-screen display
  const TV = tvParam !== null;
  const joinParam = (qparams.get('join') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  const DIFF = ['Mixed', 'Easy', 'Medium', 'Hard'];
  const COLORS = ['#e5484d', '#3b82f6', '#e8a317', '#2fbf71', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];
  const TEAMS = [{ n: 'Red', c: '#e5484d' }, { n: 'Blue', c: '#3b82f6' }, { n: 'Gold', c: '#e8a317' }, { n: 'Green', c: '#2fbf71' }];
  const CATCOL = { beg: '#38bdf8', kings: '#f59e0b', proph: '#a78bfa', wis: '#34d399', jesus: '#fb7185', teach: '#a3e635', early: '#22d3ee', rev: '#e879f9' };
  const colorOf = (n) => COLORS[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
  const catOf = (id) => B.CATEGORIES.find((c) => c.id === id) || B.CATEGORIES[0];
  const ccol = (id) => CATCOL[id] || '#f4c95d';
  const wolLink = (ref) => `https://wol.jw.org/en/wol/l/r1/lp-e?q=${encodeURIComponent(ref)}`;
  const LOGO = `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset="1" stop-color="#e8a317"/></linearGradient></defs>
    <polygon points="50,4 54,15 66,15 56,22 60,34 50,27 40,34 44,22 34,15 46,15" fill="#ffe08a"/>
    <path d="M50 86C40 75 22 73 8 78V40C22 35 40 37 50 48Z" fill="url(#lg)"/>
    <path d="M50 86C60 75 78 73 92 78V40C78 35 60 37 50 48Z" fill="#e8a317"/>
    <path d="M50 48V86" stroke="#7a4f00" stroke-width="2.5"/>
    <path d="M16 50C26 47 36 49 44 55M16 59C26 56 36 58 44 64M16 68C26 65 36 67 44 73" stroke="#9a6a10" stroke-width="2" fill="none" opacity=".55"/>
    <path d="M84 50C74 47 64 49 56 55M84 59C74 56 64 58 56 64M84 68C74 65 64 67 56 73" stroke="#7a4f00" stroke-width="2" fill="none" opacity=".5"/></svg>`;

  let screen = 'home', msg = '', setupMode = 'solo';
  let name = store.get('bq_name', '');
  let setup = { cats: [], diff: 0, n: 10, time: 20, teams: 0 };
  let solo = null, room = null, es = null, offset = 0, renderKey = '', lastKey = '', prefillCode = joinParam;
  let session = store.get('bq_session', null);
  let prefs = Object.assign({ theme: 'dark', big: false, sfx: true, vibe: true }, store.get('bq_prefs', {}));
  let stats = Object.assign({ cats: {}, missed: {}, total: 0, correct: 0, bestStreak: 0 }, store.get('bq_stats', {}));
  let deferredInstall = null;
  let awake = isFile ? false : null; // null = checking, false = asleep, true = ready
  const verses = {};

  function applyPrefs() {
    document.documentElement.dataset.theme = prefs.theme;
    document.documentElement.classList.toggle('big', !!prefs.big);
    FX.prefs.sfx = !!prefs.sfx; FX.prefs.vibe = !!prefs.vibe;
    const m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = prefs.theme === 'light' ? '#e9efff' : '#14204a';
  }
  applyPrefs();
  if (TV) document.body.classList.add('tv');

  // ---------- helpers ----------
  const avatar = (n) => `<span class="av" style="background:${colorOf(n)}">${esc([...n][0] || '?').toUpperCase()}</span>`;
  // paint(): replaces the screen; the entrance animation only plays when the screen itself changes
  function paint(html, key) {
    key = key || screen;
    app.className = key !== lastKey ? 'anim' : '';
    lastKey = key;
    app.innerHTML = html;
  }
  async function post(path, body) {
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      return { ok: r.ok, data };
    } catch { return { ok: false, data: { error: 'Could not reach the game server.' } }; }
  }
  const mine = (extra = {}) => ({ code: session.code, pid: session.pid, ...extra });
  function toast(t) {
    let el = $('#toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = t; el.className = 'show';
    clearTimeout(toast.t); toast.t = setTimeout(() => { el.className = ''; }, 2600);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    try { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); return true; } catch { return false; }
  }
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const yesterdayStr = () => { const d = new Date(Date.now() - 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const saveStats = () => store.set('bq_stats', stats);

  // ---------- waking up the free server ----------
  async function ping(ms) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try { const r = await fetch('/api/ping', { signal: ctl.signal, cache: 'no-store' }); clearTimeout(t); return r.ok; } catch { clearTimeout(t); return false; }
  }
  async function wakeLoop() {
    if (isFile) return;
    for (let first = true; ; first = false) {
      if (await ping(first ? 2500 : 8000)) { const was = awake === false; awake = true; if (was && screen === 'home') home(); return; }
      if (awake !== false) { awake = false; if (screen === 'home') home(); }
      await sleep(2500);
    }
  }
  async function ensureAwake() {
    if (awake === true) return true;
    paint(`<div class="hero"><div class="logo">${LOGO}</div><h2>😴 Waking up the game server…</h2><p class="sub">The free server naps when nobody's playing. This can take up to a minute — hang tight!</p></div>`, 'wake');
    for (let i = 0; i < 120 && awake !== true; i++) await sleep(500);
    return awake === true;
  }

  // ---------- verse text (from wol.jw.org via our server) ----------
  async function fetchVerse(ref) {
    if (verses[ref]) return verses[ref];
    try { verses[ref] = await (await fetch('/api/verse?ref=' + encodeURIComponent(ref))).json(); } catch { return null; }
    return verses[ref];
  }
  function verseBlock(ref) {
    const v = verses[ref];
    if (!v) return '';
    if (!v.verses || !v.verses.length) return `<div class="verse">Verse text isn't available here — use the wol.jw.org link above.</div>`;
    return `<div class="verse">${v.verses.map((x) => `<sup>${x.ch}:${x.n}</sup>${esc(x.t)}`).join(' ')}</div>`;
  }
  const verseSlot = (ref, auto) => isFile ? '' : `<div id="versebox" data-ref="${esc(ref)}">${verses[ref] ? verseBlock(ref) : auto ? '<div class="verse">Loading verse…</div>' : `<button class="btn sm" data-act="verse" data-ref="${esc(ref)}">📖 Read the verse here</button>`}</div>`;
  async function showVerse(ref) {
    await fetchVerse(ref);
    const b = $('#versebox');
    if (b && b.dataset.ref === ref) b.innerHTML = verseBlock(ref) || '<div class="verse">Could not load the verse right now.</div>';
  }

  // ---------- home ----------
  function dailyCard() {
    const d = store.get('bq_daily', null), t = todayStr();
    const alive = d && (d.date === t || d.date === yesterdayStr());
    const streak = alive ? d.streak : 0;
    if (d && d.date === t) {
      return `<div class="card daily"><h3>📅 Daily Challenge — done!</h3><p>You got <b>${d.correct}/${d.n}</b> · ${d.score} pts${streak > 1 ? ` · 🔥 ${streak}-day streak` : ''}. New questions tomorrow.</p>
        <div class="row"><button class="btn sm" data-act="share">📤 Share result</button><button class="btn sm" data-act="daily">Replay for fun</button></div></div>`;
    }
    return `<div class="card daily"><h3>📅 Daily Challenge</h3><p>10 questions, the same for everyone today.${streak ? ` 🔥 ${streak}-day streak — keep it going!` : ''}</p>
      <button class="btn primary" data-act="daily">Play today's challenge</button></div>`;
  }
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;

  function home() {
    screen = 'home';
    const st = store.get('bq_solo', { best: 0, played: 0, answered: 0, correct: 0 });
    const stl = st.played ? `Solo games: ${st.played} · Best score: ${st.best} · Accuracy: ${Math.round((100 * st.correct) / Math.max(1, st.answered))}%` : '';
    paint(`
      <div class="hero"><div class="logo">${LOGO}</div><h1 class="title">Bible Quiz</h1><p class="sub">Test your Scripture knowledge — solo or with friends</p></div>
      ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
      ${awake === false && !isFile ? `<div class="notice wake">😴 Waking up the group-game server… Solo play works right now; group games will be ready in a moment.</div>` : ''}
      <div class="card"><label class="lbl" style="margin-top:0">Your name</label>
        <input id="name" maxlength="16" placeholder="Enter your name" autocomplete="off" value="${esc(name)}"></div>
      ${dailyCard()}
      <button class="btn primary big" data-act="setup" data-v="solo">🙋 Play Solo</button>
      <div class="row"><button class="btn big" data-act="setup" data-v="host" ${isFile ? 'disabled' : ''}>🎉 Host</button>
        <button class="btn big" data-act="joinScreen" ${isFile ? 'disabled' : ''}>📱 Join</button></div>
      <div class="tiles">
        <button class="tile" data-act="setup" data-v="study"><span>📚</span>Study mode</button>
        <button class="tile" data-act="progress"><span>📊</span>My progress</button>
        <button class="tile" data-act="settings"><span>⚙️</span>Settings</button></div>
      ${deferredInstall ? '<button class="btn sm" data-act="install">📲 Install the app on this device</button>' : ''}
      ${isIOS && !standalone() ? '<p class="small">📲 To install on iPhone: tap Share ⬆, then “Add to Home Screen”.</p>' : ''}
      ${isFile ? '<p class="small">Group play needs the game server running. Solo works anywhere.</p>' : ''}
      <p class="small">${stl}</p>
      <p class="small">${B.QUESTIONS.length} questions · references point to the New World Translation</p>`);
    msg = '';
  }

  // ---------- settings ----------
  function settingsScreen() {
    screen = 'settings';
    const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(prefs[k]) === String(v) ? 'on' : ''}" data-act="pref" data-k="${k}" data-v="${v}">${l}</button>`).join('')}</div>`;
    paint(`
      <h2>⚙️ Settings</h2>
      <label class="lbl">Theme</label>${seg('theme', [['dark', '🌙 Dark'], ['light', '☀️ Light'], ['auto', '📱 Auto']])}
      <label class="lbl">Text size</label>${seg('big', [[false, 'Normal'], [true, 'Large']])}
      <label class="lbl">Sound effects</label>${seg('sfx', [[true, 'On'], [false, 'Off']])}
      <label class="lbl">Vibration</label>${seg('vibe', [[true, 'On'], [false, 'Off']])}
      <label class="lbl">Background music</label>
      <div class="seg"><button class="${music.on ? 'on' : ''}" data-act="musicpref" data-v="1">On</button><button class="${music.on ? '' : 'on'}" data-act="musicpref" data-v="0">Off</button></div>
      ${deferredInstall ? '<button class="btn" data-act="install">📲 Install the app</button>' : ''}
      ${isIOS && !standalone() ? '<p class="small">📲 On iPhone: tap Share ⬆, then “Add to Home Screen”.</p>' : ''}
      <button class="btn ghost" data-act="home">‹ Back</button>`);
  }

  // ---------- progress ----------
  function progressScreen() {
    screen = 'progress';
    const missedN = Object.keys(stats.missed).length;
    const d = store.get('bq_daily', null);
    const dstreak = d && (d.date === todayStr() || d.date === yesterdayStr()) ? d.streak : 0;
    const st = store.get('bq_solo', { best: 0, played: 0 });
    const acc = stats.total ? Math.round((100 * stats.correct) / stats.total) : 0;
    const rows = B.CATEGORIES.map((c) => {
      const s = stats.cats[c.id] || { a: 0, c: 0 };
      const p = s.a ? Math.round((100 * s.c) / s.a) : 0;
      const badge = s.a >= 20 && p >= 85 ? '🏅 Mastered' : s.a >= 10 && p >= 70 ? '⭐ Strong' : s.a ? 'Learning' : 'Not started';
      return { c, s, p, badge };
    });
    const weak = rows.filter((r) => r.s.a >= 5).sort((a, b) => a.p - b.p)[0];
    paint(`
      <h2>📊 My progress</h2>
      <div class="card"><div class="row" style="text-align:center">
        <div><div class="small">Answered</div><h2>${stats.total}</h2></div>
        <div><div class="small">Accuracy</div><h2>${acc}%</h2></div>
        <div><div class="small">Best streak</div><h2>🔥 ${stats.bestStreak}</h2></div></div>
        <p class="small">Solo games: ${st.played || 0} · Best score: ${st.best || 0} · Daily streak: ${dstreak} day${dstreak === 1 ? '' : 's'}</p></div>
      ${missedN ? `<button class="btn primary" data-act="missed">🎯 Practice my missed questions (${missedN})</button>` : '<p class="small">Questions you miss will collect here so you can practice them.</p>'}
      ${weak && weak.p < 80 ? `<button class="btn" data-act="playcat" data-v="${weak.c.id}">💪 Needs work: ${weak.c.icon} ${esc(weak.c.name)} (${weak.p}%)</button>` : ''}
      <label class="lbl">By category</label>
      ${rows.map((r) => `<div class="card prog" style="--cc:${ccol(r.c.id)}"><div class="top"><span>${r.c.icon}</span><b>${esc(r.c.name)}</b><span class="badge">${r.badge}</span></div>
        <div class="bar"><i style="width:${r.s.a ? r.p : 0}%"></i></div>
        <div class="row" style="align-items:center;margin-top:6px"><span class="small" style="text-align:left">${r.s.a ? `${r.s.c}/${r.s.a} correct · ${r.p}%` : 'No answers yet'}</span><button class="btn sm" style="flex:none;width:auto" data-act="playcat" data-v="${r.c.id}">Play</button></div></div>`).join('')}
      <button class="btn ghost" data-act="home">‹ Back</button>
      <button class="btn ghost danger sm" data-act="resetProg">Reset my progress</button>`);
  }

  // ---------- setup (shared by solo, study + host) ----------
  function setupScreen(mode) {
    screen = 'setup'; setupMode = mode;
    const seg = (act, vals, cur, fmt) => `<div class="seg">${vals.map((v) => `<button class="${cur === v ? 'on' : ''}" data-act="${act}" data-v="${v}">${fmt(v)}</button>`).join('')}</div>`;
    const avail = S.pick(B.QUESTIONS, { cats: setup.cats, diff: setup.diff, n: 9999 }).length;
    const times = mode === 'solo' ? [0, 15, 20, 30] : [15, 20, 30];
    if (!times.includes(setup.time)) setup.time = 20;
    const title = mode === 'solo' ? '🙋 Solo game' : mode === 'study' ? '📚 Study mode' : '🎉 Host a group game';
    paint(`
      <h2>${title}</h2>
      ${mode === 'study' ? '<p class="small" style="text-align:left">No timer, no pressure — and after each answer you can read the verse right here.</p>' : ''}
      <label class="lbl">Categories <span class="small">(none selected = all)</span></label>
      <div class="chips">${B.CATEGORIES.map((c) => `<button class="chip ${setup.cats.includes(c.id) ? 'on' : ''}" data-act="cat" data-v="${c.id}">${c.icon} ${esc(c.name)}</button>`).join('')}</div>
      <label class="lbl">Difficulty</label>${seg('diff', [0, 1, 2, 3], setup.diff, (v) => DIFF[v])}
      <label class="lbl">Number of questions</label>${seg('n', [5, 10, 15, 20], setup.n, (v) => v)}
      ${mode === 'study' ? '' : `<label class="lbl">Seconds per question</label>${seg('time', times, setup.time, (v) => (v ? v : 'No timer'))}`}
      ${mode === 'host' ? `<label class="lbl">Teams</label>${seg('tcount', [0, 2, 3, 4], setup.teams, (v) => (v ? v + ' teams' : 'Off'))}` : ''}
      <p class="small">${avail} questions match${avail < setup.n ? ` — game will have ${avail}` : ''}${mode === 'host' ? '. Typed-answer questions get 10 extra seconds.' : ''}</p>
      <button class="btn primary big" data-act="${mode === 'host' ? 'createRoom' : 'startSolo'}" ${avail ? '' : 'disabled'}>${mode === 'host' ? 'Create room' : 'Start'}</button>
      <button class="btn ghost" data-act="home">‹ Back</button>`);
  }

  // ---------- question UI (shared) ----------
  function qBody(pub, tv) {
    const c = catOf(pub.c);
    const kind = pub.t === 'text' ? '✍️ Type your answer' : pub.t === 'tf' ? 'True or False' : 'Pick one';
    let h = `<div class="qcard" style="--cc:${ccol(pub.c)}"><span class="qcat">${c.icon} ${esc(c.name)} · ${kind}</span><h2 class="q">${esc(pub.q)}</h2></div>`;
    if (pub.o) {
      h += `<div class="opts ${pub.t === 'tf' ? 'two' : ''}" id="opts">${pub.o.map((o, i) =>
        `<button class="opt o${pub.t === 'tf' ? (i ? 1 : 3) : i}" ${tv ? 'tabindex="-1"' : `data-act="pick" data-i="${i}"`}><b>${pub.t === 'tf' ? (i ? '✗' : '✓') : 'ABCD'[i]}</b><span>${esc(o)}</span><em class="tally"></em></button>`).join('')}</div>`;
    } else if (tv) {
      h += `<div class="card" style="font-size:1.6rem;text-align:center">✍️ Type your answer on your phone!</div>`;
    } else {
      h += `<form class="txt" data-form="text"><input id="txt" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type your answer…"><button class="btn primary" type="submit">Submit</button></form>`;
    }
    return h;
  }
  const timerHTML = (on) => on ? `<div class="timer" id="timer"><i id="tbar"></i></div>` : '';
  const flame = (n) => `<span class="flame ${n >= 3 ? 'hot' : ''}" id="fl">🔥</span> <b id="st">${n}</b>`;

  // ---------- solo / study / daily / practice ----------
  function startSolo(mode) {
    mode = mode || (setupMode === 'study' ? 'study' : 'solo');
    const qs = S.pick(B.QUESTIONS, setup).slice(0, setup.n).map((q) => S.prepare(q));
    if (!qs.length) return;
    beginSolo(mode, qs, mode === 'study' ? 0 : setup.time, true);
  }
  function startDaily(ranked) {
    const qs = S.daily(B.QUESTIONS, todayStr(), 10);
    beginSolo('daily', qs, 20, ranked !== false);
  }
  function startMissed() {
    const pool = S.shuffle(B.QUESTIONS.filter((q) => stats.missed[S.qid(q)])).slice(0, 10).map((q) => S.prepare(q));
    if (!pool.length) { toast('No missed questions to practice — nice!'); return progressScreen(); }
    beginSolo('missed', pool, 0, true);
  }
  function beginSolo(mode, qs, time, ranked) {
    solo = { mode, qs, time, ranked, i: 0, score: 0, streak: 0, best: 0, correct: 0, missed: [], log: [], answered: false, qt: 0, deadline: 0 };
    FX.unlock();
    soloQuestion();
  }
  function soloQuestion() {
    screen = 'solo';
    const p = solo.qs[solo.i];
    solo.answered = false;
    solo.qt = solo.time ? solo.time + (p.t === 'text' ? 10 : 0) : 0;
    solo.deadline = solo.qt ? Date.now() + solo.qt * 1000 : 0;
    const label = { daily: '📅 Daily', study: '📚 Study', missed: '🎯 Practice' }[solo.mode] || '';
    paint(`
      <div class="topbar"><span>${label} Question <b>${solo.i + 1}</b>/${solo.qs.length}</span><span>${flame(solo.streak)}</span><span>⭐ <b id="sc">${solo.score}</b></span></div>
      ${timerHTML(solo.qt)}${qBody(p.pub)}<div id="fb"></div>`, 'solo:' + solo.i);
    const t = $('#txt'); if (t) t.focus();
  }
  function recordStat(p, ok) {
    const c = stats.cats[p.pub.c] || (stats.cats[p.pub.c] = { a: 0, c: 0 });
    c.a++; stats.total++;
    if (ok) { c.c++; stats.correct++; delete stats.missed[p.id]; } else stats.missed[p.id] = (stats.missed[p.id] || 0) + 1;
    stats.bestStreak = Math.max(stats.bestStreak, solo.streak);
    saveStats();
  }
  function soloAnswer(val, timedOut) {
    if (solo.answered) return;
    solo.answered = true;
    const p = solo.qs[solo.i];
    const ok = !timedOut && S.isCorrect(p, val);
    let pts = 0;
    if (ok) {
      solo.streak++; solo.correct++; solo.best = Math.max(solo.best, solo.streak);
      const frac = solo.qt ? (solo.deadline - Date.now()) / (solo.qt * 1000) : 0.5;
      pts = S.points(p.t, frac, solo.streak - 1);
      solo.score += pts;
      FX.correct(); FX.buzz(30);
      if (solo.streak >= 3 && solo.streak % 3 === 0) FX.confetti(30);
    } else {
      solo.streak = 0; solo.missed.push({ q: p.pub.q, answer: p.answer, ref: p.ref });
      FX.wrong(); FX.buzz([70, 40, 70]);
    }
    solo.log.push(ok);
    recordStat(p, ok);
    const opts = $('#opts');
    if (opts) {
      opts.classList.add('done');
      opts.children[p.key].classList.add('correct');
      if (!ok && !timedOut) opts.children[Number(val)].classList.add('wrong');
    }
    const t = $('#txt'); if (t) { t.disabled = true; $('.txt button').disabled = true; }
    $('#st').textContent = solo.streak; $('#fl').className = 'flame' + (solo.streak >= 3 ? ' hot' : '');
    $('#sc').textContent = solo.score;
    const last = solo.i + 1 >= solo.qs.length;
    const auto = solo.mode === 'study' || solo.mode === 'missed';
    $('#fb').innerHTML = `<div class="fb ${ok ? 'good' : 'bad'}"><b>${ok ? `✓ Correct! +${pts}` : timedOut ? "⏰ Time's up!" : '✗ Not quite'}</b>
      <div>Answer: <b>${esc(p.answer)}</b></div>
      <div class="ref">📖 ${esc(p.ref)} — <a href="${wolLink(p.ref)}" target="_blank" rel="noopener">look it up on wol.jw.org</a></div>
      ${verseSlot(p.ref, auto)}
      <button class="btn primary" data-act="soloNext" autofocus>${last ? 'See results' : 'Next ›'}</button></div>`;
    if (auto) showVerse(p.ref);
    $('#fb').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function shareText() {
    const d = store.get('bq_daily', null); if (!d) return '';
    return `📖 Bible Quiz Daily ${d.date}\n${d.correct}/${d.n} ${d.log.map((x) => (x ? '🟩' : '🟥')).join('')}${d.streak > 1 ? `\n🔥 ${d.streak}-day streak` : ''}\n${location.origin}`;
  }
  function soloResults() {
    screen = 'soloEnd';
    const n = solo.qs.length;
    const pct = Math.round((100 * solo.correct) / n);
    let extra = '';
    if (solo.mode === 'daily') {
      const d = store.get('bq_daily', null), t = todayStr();
      if (solo.ranked && !(d && d.date === t)) {
        const streak = d && d.date === yesterdayStr() ? d.streak + 1 : 1;
        store.set('bq_daily', { date: t, score: solo.score, correct: solo.correct, n, log: solo.log, streak });
        extra = `<p class="small" style="color:var(--accent)">📅 Daily complete — 🔥 ${streak}-day streak!</p>`;
      } else extra = '<p class="small">Practice replay — your daily result is already saved.</p>';
    } else {
      const st = store.get('bq_solo', { best: 0, played: 0, answered: 0, correct: 0 });
      const newBest = solo.score > st.best;
      st.best = Math.max(st.best, solo.score); st.played++; st.answered += n; st.correct += solo.correct;
      store.set('bq_solo', st);
      extra = newBest ? '<p class="small" style="color:var(--accent)">🎉 New personal best!</p>' : `<p class="small">Personal best: ${st.best}</p>`;
    }
    const grade = pct >= 90 ? '🏆 Outstanding!' : pct >= 70 ? '🌟 Great job!' : pct >= 50 ? '👍 Nice work!' : '📚 Keep studying — you\'ll get there!';
    if (pct >= 70) { FX.win(); FX.confetti(pct >= 90 ? 160 : 90); } else FX.pop();
    paint(`
      <div class="hero"><div class="logo">${pct >= 70 ? '🏆' : '📖'}</div><h1>${grade}</h1></div>
      <div class="card"><div class="row" style="text-align:center">
        <div><div class="small">Score</div><h2>${solo.score}</h2></div>
        <div><div class="small">Correct</div><h2>${solo.correct}/${n}</h2></div>
        <div><div class="small">Best streak</div><h2>🔥 ${solo.best}</h2></div></div>${extra}</div>
      ${solo.mode === 'daily' && solo.ranked !== undefined ? '<button class="btn" data-act="share">📤 Share my result</button>' : ''}
      ${solo.missed.length ? `<label class="lbl">Review what you missed</label>${solo.missed.map((m) => `<div class="review">${esc(m.q)}<br><b>${esc(m.answer)}</b> — <a style="color:var(--muted)" href="${wolLink(m.ref)}" target="_blank" rel="noopener">${esc(m.ref)}</a></div>`).join('')}` : ''}
      <button class="btn primary big" data-act="againSolo">Play again</button>
      ${solo.mode === 'solo' || solo.mode === 'study' ? `<button class="btn" data-act="setup" data-v="${solo.mode}">Change settings</button>` : ''}
      <button class="btn" data-act="progress">📊 My progress</button>
      <button class="btn ghost" data-act="home">Home</button>`);
  }

  // ---------- group: join / create ----------
  function joinScreen() {
    screen = 'join';
    paint(`
      <h2>📱 Join a game</h2>
      ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
      <form data-form="join">
        <label class="lbl">Room code</label><input id="code" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters" value="${esc(prefillCode)}">
        <label class="lbl">Your name</label><input id="name" maxlength="16" placeholder="Enter your name" autocomplete="off" value="${esc(name)}">
        <button class="btn primary big" type="submit">Join</button>
      </form>
      <button class="btn" data-act="tvPrompt">📺 Show a game on a TV instead</button>
      <button class="btn ghost" data-act="home">‹ Back</button>`);
    msg = '';
    (prefillCode && !name ? $('#name') : $('#code')).focus();
  }
  async function createRoom() {
    if (!name.trim()) { msg = 'Please enter your name first.'; return home(); }
    if (!(await ensureAwake())) { msg = 'The server is taking a long time to wake up. Try again in a minute.'; return home(); }
    const r = await post('/api/create', { name, settings: setup });
    if (!r.ok) { msg = r.data.error || 'Could not create room.'; return home(); }
    FX.unlock();
    session = { code: r.data.code, pid: r.data.pid }; store.set('bq_session', session); connect();
  }
  async function doJoin() {
    const code = ($('#code').value || '').toUpperCase().trim();
    const nm = ($('#name').value || '').trim();
    if (code.length !== 4 || !nm) { msg = 'Enter the 4-letter code and your name.'; prefillCode = code; return joinScreen(); }
    name = nm; store.set('bq_name', name); prefillCode = '';
    if (!(await ensureAwake())) { msg = 'The server is taking a long time to wake up. Try again in a minute.'; return joinScreen(); }
    const r = await post('/api/join', { code, name });
    if (!r.ok) { msg = r.data.error || 'Could not join.'; prefillCode = code; return joinScreen(); }
    FX.unlock();
    session = { code: r.data.code, pid: r.data.pid }; store.set('bq_session', session); connect();
  }
  function connect() {
    if (es) es.close();
    screen = 'connecting';
    paint('<div class="hero"><div class="logo">' + LOGO + '</div><p class="sub">Connecting… (the server may be waking up)</p></div>', 'connecting');
    es = new EventSource(`/api/events?code=${session.code}&pid=${session.pid}`);
    es.onmessage = (e) => {
      const d = JSON.parse(e.data);
      if (d.kicked) return leaveLocal('The host removed you from the game.');
      room = d; offset = room.serverNow - Date.now(); renderRoom();
    };
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) leaveLocal('That game has ended (or the server restarted). Start a new one any time!'); };
  }
  function leaveLocal(m) {
    if (es) es.close(); es = null; session = null; store.set('bq_session', null); room = null; renderKey = ''; msg = m || ''; home();
  }

  // ---------- group: shared bits ----------
  const teamDot = (p) => room.settings.teams && p.team >= 0 ? `<span class="tdot" style="background:${TEAMS[p.team].c}" title="${TEAMS[p.team].n}"></span>` : '';
  const plRow = (p, i, extra = '', kick = false) => `<div class="pl ${p.id === room.you ? 'me' : ''} ${p.connected ? '' : 'off'}">${extra && extra.rank ? `<span class="rk">${i + 1}</span>` : ''}${avatar(p.name)}<span class="nm">${esc(p.name)}${p.id === room.hostId ? ' 👑' : ''}</span>${teamDot(p)}${extra ? extra.html : ''}${kick && p.id !== room.you ? `<button class="x" data-act="kick" data-v="${p.id}" data-n="${esc(p.name)}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}</div>`;
  function teamStandings() {
    if (!room.teams) return '';
    const arr = room.teams.slice().sort((a, b) => b.score - a.score);
    return `<label class="lbl">Team scores <span style="text-transform:none">(average per player)</span></label><div class="teams">${arr.map((t, i) => {
      const T = TEAMS[t.i];
      const mem = room.players.filter((p) => p.team === t.i).map((p) => esc(p.name)).join(', ');
      return `<div class="team ${i === 0 && t.score > 0 ? 'lead' : ''}" style="--tc:${T.c}"><span class="tdot" style="background:${T.c}"></span><b>${T.n}</b><span class="mem">${mem || '—'}</span><span class="ts">${t.score}</span></div>`;
    }).join('')}</div>`;
  }
  function teamPicker() {
    if (!room.settings.teams) return '';
    return `<label class="lbl">Teams — tap one to join it</label><div class="teams">${room.teams.map((t) => {
      const T = TEAMS[t.i];
      const mem = room.players.filter((p) => p.team === t.i);
      const on = mem.some((p) => p.id === room.you);
      return `<button class="team ${on ? 'mine' : ''}" style="--tc:${T.c}" ${TV ? 'tabindex="-1"' : `data-act="team" data-v="${t.i}"`}><span class="tdot" style="background:${T.c}"></span><b>${T.n}</b><span class="mem">${mem.map((p) => esc(p.name)).join(', ') || 'empty'}</span></button>`;
    }).join('')}</div>`;
  }
  function podiumHTML() {
    const top = room.players.slice(0, 3);
    const order = [top[1], top[0], top[2]].filter(Boolean);
    const medal = { 0: '🥇', 1: '🥈', 2: '🥉' };
    return `<div class="podium">${order.map((p) => { const rank = top.indexOf(p); return `<div class="p${rank + 1}"><div class="medal">${medal[rank]}</div><div class="pn">${esc(p.name)}</div><b>${p.score}</b></div>`; }).join('')}</div>`;
  }
  function scoreTable() {
    return `<div class="card" style="padding:6px 10px"><table class="scores"><thead><tr><th>#</th><th>Player</th><th>Score</th><th>Correct</th><th>%</th></tr></thead><tbody>
      ${room.players.map((p, i) => {
        const rank = i > 0 && room.players[i - 1].score === p.score ? '–' : i + 1;
        const pct = room.n ? Math.round((100 * p.correct) / room.n) : 0;
        return `<tr class="${p.id === room.you ? 'me' : ''}"><td>${rank}</td><td>${avatar(p.name)} <span>${esc(p.name)}${p.id === room.hostId ? ' 👑' : ''}</span>${teamDot(p)}</td><td><b>${p.score}</b></td><td>${p.correct}/${room.n}</td><td>${pct}%</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  function winnerTeam() {
    if (!room.teams) return null;
    const t = room.teams.slice().sort((a, b) => b.score - a.score);
    return t[0].score > 0 && t[0].score > (t[1] ? t[1].score : -1) ? t[0] : null; // no winner on a tie
  }
  function revealBody(tv) {
    const q = room.q, rv = room.reveal, my = room.myAnswer;
    let body = `<div class="qcard" style="--cc:${ccol(q.c)}"><span class="qcat">${catOf(q.c).icon} ${esc(catOf(q.c).name)}</span><h2 class="q">${esc(q.q)}</h2></div>`;
    if (q.o) {
      body += `<div class="opts done ${q.t === 'tf' ? 'two' : ''}">${q.o.map((o, i) => {
        const cls = i === rv.key ? 'correct' : (!tv && my && my.val === i ? 'wrong' : '');
        return `<button class="opt o${q.t === 'tf' ? (i ? 1 : 3) : i} ${cls}" tabindex="-1"><b>${q.t === 'tf' ? (i ? '✗' : '✓') : 'ABCD'[i]}</b><span>${esc(o)}</span><em class="tally">${rv.tally[i]}</em></button>`;
      }).join('')}</div>`;
    } else {
      body += `<div class="card">Answer: <b>${esc(rv.answer)}</b>${!tv && my ? `<br><span class="small">You wrote: ${esc(my.val)}</span>` : ''}</div>`;
    }
    return body;
  }
  const pauseLeft = () => Math.ceil(room.pauseLeft / 1000);

  // ---------- group: phone rendering ----------
  function renderRoom() {
    if (TV) return renderTV();
    const key = room.phase + ':' + room.qi + ':' + room.paused;
    if (screen === 'room' && key === renderKey && room.phase === 'question') return liveUpdate();
    const typed = $('#txt') ? $('#txt').value : '';
    renderKey = key; screen = 'room';
    const isHost = room.hostId === room.you;
    if (room.phase === 'lobby') {
      const s = room.settings;
      const cats = s.cats.length ? s.cats.map((id) => catOf(id).icon).join(' ') : 'All categories';
      paint(`
        <div class="code"><div class="small">Join at <b>${esc(location.host)}</b> with code</div><div class="big">${esc(room.code)}</div></div>
        <div class="card small">${cats} · ${DIFF[s.diff]} · ${s.n} questions · ${s.time}s each${s.teams ? ` · ${s.teams} teams` : ''}</div>
        <div class="row"><button class="btn sm" data-act="invite">📤 Invite friends</button><button class="btn sm" data-act="tvlink">📺 TV link</button></div>
        ${teamPicker()}
        <label class="lbl">Players (${room.players.length})</label>
        <div class="players">${room.players.map((p, i) => plRow(p, i, '', isHost)).join('')}</div>
        ${isHost ? `<button class="btn primary big" data-act="start">▶ Start game</button>` : '<p class="small">Waiting for the host to start…</p>'}
        <button class="btn ghost" data-act="leave">Leave room</button>`, 'lobby');
    } else if (room.phase === 'question') {
      const q = room.q, me = room.players.find((p) => p.id === room.you);
      paint(`
        <div class="topbar"><span>Question <b>${q.i + 1}</b>/${q.n}</span><span>${flame(me ? me.streak : 0)} · ⭐ <b>${me ? me.score : 0}</b></span><span class="tnum" id="tnum"></span></div>
        ${timerHTML(true)}${room.paused ? '<div class="pausebox">⏸ Paused by the host</div>' : ''}${qBody(q)}<div class="lockedmsg" id="lockmsg" hidden></div>
        ${isHost ? `<div class="hostbar"><button class="btn sm" data-act="pause">${room.paused ? '▶ Resume' : '⏸ Pause'}</button><button class="btn sm" data-act="next">⏭ Skip to answer</button></div>` : ''}`, 'q:' + q.i);
      const t = $('#txt'); if (t) { t.value = typed; if (!room.paused) t.focus(); }
      liveUpdate();
    } else if (room.phase === 'reveal') {
      renderReveal(isHost);
    } else if (room.phase === 'final') {
      renderFinal(isHost);
    }
  }

  function liveUpdate() {
    const total = room.players.filter((p) => p.connected).length;
    const done = room.players.filter((p) => p.answered).length;
    const lm = $('#lockmsg'); if (!lm) return;
    if (room.myAnswer) {
      const o = $('#opts');
      if (o) { o.classList.add('locked'); const b = o.children[room.myAnswer.val]; if (b) b.classList.add('picked'); }
      const t = $('#txt'); if (t) { t.disabled = true; $('.txt button').disabled = true; }
      lm.hidden = false; lm.textContent = `✓ Locked in — ${done}/${total} answered`;
    } else { lm.hidden = false; lm.textContent = `${done}/${total} answered`; }
    if (room.paused) { const o = $('#opts'); if (o) o.classList.add('locked'); const t = $('#txt'); if (t) { t.disabled = true; $('.txt button').disabled = true; } }
  }

  let revealSound = '', finalSound = '';
  function renderReveal(isHost) {
    const q = room.q, rv = room.reveal, my = room.myAnswer;
    const me = room.players.find((p) => p.id === room.you);
    const status = !my ? `<div class="fb bad"><b>⏰ No answer</b></div>` :
      my.correct ? `<div class="fb good"><b>✓ Correct! +${my.pts}${me && me.streak >= 2 ? ` · 🔥 ${me.streak} in a row` : ''}</b></div>` : `<div class="fb bad"><b>✗ Not quite</b></div>`;
    const sk = room.code + ':' + room.qi;
    if (revealSound !== sk) {
      revealSound = sk;
      if (my && my.correct) { FX.correct(); FX.buzz(30); if (me && me.streak >= 3) FX.confetti(30); } else { FX.wrong(); FX.buzz([70, 40, 70]); }
    }
    paint(`
      <div class="topbar"><span>Question <b>${q.i + 1}</b>/${q.n}</span><span>⭐ <b>${me ? me.score : 0}</b></span><span>${room.paused ? '⏸ Paused' : `Next in <b id="cd"></b>s`}</span></div>
      ${revealBody(false)}${status}
      <div class="ref">📖 ${esc(rv.ref)} — <a href="${wolLink(rv.ref)}" target="_blank" rel="noopener">wol.jw.org</a></div>
      ${verseSlot(rv.ref, false)}
      ${teamStandings()}
      <label class="lbl">Scoreboard</label>
      <div class="players">${room.players.map((p, i) => { const r = rv.results[p.id]; return plRow(p, i, { rank: true, html: `<span class="sc">${p.score}</span>${r && r.correct ? `<span class="gain">+${r.pts}</span>` : ''}` }); }).join('')}</div>
      ${isHost ? `<div class="hostbar"><button class="btn sm" data-act="pause">${room.paused ? '▶ Resume' : '⏸ Pause'}</button><button class="btn primary sm" data-act="next">${q.i + 1 >= q.n ? 'Final results ›' : 'Next question ›'}</button></div>` : ''}`, 'r:' + q.i);
  }

  function renderFinal(isHost) {
    const idx = room.players.findIndex((p) => p.id === room.you);
    const wt = winnerTeam();
    const fk = room.code + ':final:' + room.players.map((p) => p.score).join(',');
    if (finalSound !== fk) {
      finalSound = fk;
      const me = room.players[idx];
      const myTeamWon = wt && me && me.team === wt.i;
      if (idx === 0 || myTeamWon) { FX.win(); FX.confetti(180); FX.buzz([100, 60, 100, 60, 200]); } else if (idx > 0 && idx < 3) { FX.win(); FX.confetti(70); } else FX.pop();
    }
    paint(`
      <div class="hero"><div class="logo">🏆</div><h1>Final results</h1>${wt ? `<p class="sub">🎉 <b style="color:${TEAMS[wt.i].c}">Team ${TEAMS[wt.i].n}</b> wins!</p>` : ''}</div>
      ${teamStandings()}
      ${podiumHTML()}
      <label class="lbl">Everyone's scores</label>
      ${scoreTable()}
      ${isHost ? '<button class="btn primary big" data-act="again">Play again</button>' : '<p class="small">Waiting for the host…</p>'}
      <button class="btn ghost" data-act="leave">Leave room</button>`, 'final');
  }

  // ---------- group: TV / big screen ----------
  function tvPrompt() {
    screen = 'tvprompt';
    paint(`<div class="hero"><div class="logo">${LOGO}</div><h1 class="title">TV view</h1><p class="sub">Show a game on a big screen. Enter the room code:</p></div>
      <form data-form="tv"><input id="code" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters" value="${esc(tvParam || '')}"><button class="btn primary big" type="submit">Show on screen</button></form>
      ${TV ? '' : '<button class="btn ghost" data-act="home">‹ Back</button>'}`);
    $('#code').focus();
  }
  function tvConnect(code) {
    screen = 'tv';
    paint(`<div class="hero"><div class="logo">${LOGO}</div><p class="sub">Connecting to room ${esc(code)}…</p></div>`, 'tvconn');
    es = new EventSource(`/api/events?code=${encodeURIComponent(code)}&tv=1`);
    es.onmessage = (e) => { room = JSON.parse(e.data); offset = room.serverNow - Date.now(); renderTV(); };
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) { room = null; paint(`<div class="hero"><div class="logo">${LOGO}</div><h2>That room isn't running.</h2><p class="sub">Check the code and try again.</p></div><button class="btn big" onclick="location.href='?tv='">Enter a different code</button>`, 'tvend'); } };
  }
  let tvKey = '';
  function renderTV() {
    screen = 'tv';
    const key = room.phase + ':' + room.qi + ':' + room.paused;
    if (key === tvKey && room.phase === 'question') {
      const el = $('#tvans'); if (el) el.textContent = `${room.players.filter((p) => p.answered).length}/${room.players.filter((p) => p.connected).length} answered`;
      return;
    }
    tvKey = key;
    const head = `<div class="hero" style="margin:0 0 10px"><span class="logo">${LOGO}</span> <span class="title" style="font-size:2rem">Bible Quiz</span></div>`;
    if (room.phase === 'lobby') {
      paint(`${head}
        <div class="code"><div class="small">Join on your phone at <b>${esc(location.host)}</b> — enter code</div><div class="big">${esc(room.code)}</div></div>
        ${teamPicker()}
        <label class="lbl">Players (${room.players.length})</label>
        <div class="players">${room.players.map((p, i) => plRow(p, i)).join('') || '<p class="small">Waiting for players…</p>'}</div>
        <p class="small" style="margin-top:20px">The host starts the game from their phone.</p>`, 'tvlobby');
    } else if (room.phase === 'question') {
      const q = room.q;
      paint(`<div class="topbar"><span>Question <b>${q.i + 1}</b>/${q.n}</span><span id="tvans"></span><span class="tnum" id="tnum"></span></div>
        ${timerHTML(true)}${room.paused ? '<div class="pausebox">⏸ Paused</div>' : ''}${qBody(q, true)}`, 'tvq:' + q.i);
      const el = $('#tvans'); if (el) el.textContent = `${room.players.filter((p) => p.answered).length}/${room.players.filter((p) => p.connected).length} answered`;
    } else if (room.phase === 'reveal') {
      const q = room.q, rv = room.reveal;
      paint(`<div class="topbar"><span>Question <b>${q.i + 1}</b>/${q.n}</span><span>${room.paused ? '⏸ Paused' : 'Next in <b id="cd"></b>s'}</span></div>
        <div class="tvcols"><div>${revealBody(true)}<div class="ref">📖 ${esc(rv.ref)}</div>${verseSlot(rv.ref, true)}</div>
        <div>${teamStandings()}<label class="lbl">Scoreboard</label><div class="players" style="grid-template-columns:1fr">${room.players.slice(0, 8).map((p, i) => { const r = rv.results[p.id]; return plRow(p, i, { rank: true, html: `<span class="sc">${p.score}</span>${r && r.correct ? `<span class="gain">+${r.pts}</span>` : ''}` }); }).join('')}</div></div></div>`, 'tvr:' + q.i);
      showVerse(rv.ref);
    } else if (room.phase === 'final') {
      const wt = winnerTeam();
      paint(`${head}<div class="hero"><h1>🏆 Final results</h1>${wt ? `<p class="sub" style="font-size:1.6rem">🎉 <b style="color:${TEAMS[wt.i].c}">Team ${TEAMS[wt.i].n}</b> wins!</p>` : ''}</div>
        <div class="tvcols"><div>${podiumHTML()}${teamStandings()}</div><div>${scoreTable()}</div></div>`, 'tvfinal');
      if (finalSound !== 'tv' + room.code + room.players.map((p) => p.score).join(',')) { finalSound = 'tv' + room.code + room.players.map((p) => p.score).join(','); FX.confetti(200); }
    }
  }

  // ---------- answers ----------
  function pick(i) {
    if (screen === 'solo') return soloAnswer(i, false);
    if (screen === 'room' && room.phase === 'question' && !room.myAnswer && !room.paused) {
      room.myAnswer = { val: i }; FX.pop(); FX.buzz(15); liveUpdate();
      post('/api/answer', mine({ val: i }));
    }
  }
  function textAnswer(v) {
    if (screen === 'solo') return soloAnswer(v, false);
    if (screen === 'room' && room.phase === 'question' && !room.myAnswer && !room.paused) {
      room.myAnswer = { val: v }; FX.pop(); liveUpdate();
      post('/api/answer', mine({ val: v }));
    }
  }

  // ---------- events ----------
  const A = {
    home, joinScreen, createRoom, tvPrompt, progress: progressScreen, settings: settingsScreen,
    startSolo: () => startSolo(),
    againSolo: () => (solo.mode === 'daily' ? startDaily(false) : solo.mode === 'missed' ? startMissed() : startSolo(solo.mode)),
    daily: () => startDaily(true),
    missed: startMissed,
    playcat: (el) => { setup.cats = [el.dataset.v]; setup.n = 10; setup.diff = 0; if (!setup.time) setup.time = 20; setupMode = 'solo'; startSolo('solo'); },
    setup: (el) => setupScreen(el.dataset.v),
    cat: (el) => { const v = el.dataset.v; setup.cats = setup.cats.includes(v) ? setup.cats.filter((x) => x !== v) : [...setup.cats, v]; setupScreen(setupMode); },
    diff: (el) => { setup.diff = Number(el.dataset.v); setupScreen(setupMode); },
    n: (el) => { setup.n = Number(el.dataset.v); setupScreen(setupMode); },
    time: (el) => { setup.time = Number(el.dataset.v); setupScreen(setupMode); },
    tcount: (el) => { setup.teams = Number(el.dataset.v); setupScreen(setupMode); },
    pick: (el) => pick(Number(el.dataset.i)),
    soloNext: () => { solo.i++; solo.i >= solo.qs.length ? soloResults() : soloQuestion(); },
    start: () => post('/api/start', mine()).then((r) => { if (!r.ok) alert(r.data.error); }),
    next: () => post('/api/next', mine()),
    pause: () => post('/api/pause', mine()),
    kick: (el) => { if (confirm(`Remove ${el.dataset.n} from the game?`)) post('/api/kick', mine({ target: el.dataset.v })); },
    team: (el) => post('/api/team', mine({ team: Number(el.dataset.v) })),
    again: () => post('/api/lobby', mine()),
    leave: () => { post('/api/leave', mine()); leaveLocal(''); },
    verse: (el) => { el.disabled = true; el.textContent = 'Loading…'; showVerse(el.dataset.ref); },
    pref: (el) => { const k = el.dataset.k, v = el.dataset.v; prefs[k] = v === 'true' ? true : v === 'false' ? false : v; store.set('bq_prefs', prefs); applyPrefs(); settingsScreen(); if (k === 'sfx' && prefs.sfx) FX.correct(); },
    musicpref: (el) => { setMusic(el.dataset.v === '1'); settingsScreen(); },
    install: async () => { if (!deferredInstall) return; deferredInstall.prompt(); try { await deferredInstall.userChoice; } catch {} deferredInstall = null; screen === 'settings' ? settingsScreen() : home(); },
    resetProg: () => { if (confirm('Reset your progress, streaks and missed-question list on this device?')) { stats = { cats: {}, missed: {}, total: 0, correct: 0, bestStreak: 0 }; saveStats(); store.set('bq_solo', null); store.set('bq_daily', null); progressScreen(); } },
    share: async () => {
      const t = shareText(); if (!t) return;
      if (navigator.share) { try { await navigator.share({ text: t }); return; } catch {} }
      toast((await copy(t)) ? 'Result copied — paste it anywhere!' : 'Could not copy');
    },
    invite: async () => {
      const url = `${location.origin}/?join=${room.code}`;
      const text = `Join my Bible Quiz game! Code: ${room.code}`;
      if (navigator.share) { try { await navigator.share({ title: 'Bible Quiz', text, url }); return; } catch {} }
      toast((await copy(`${text}\n${url}`)) ? 'Invite link copied!' : url);
    },
    tvlink: async () => { toast((await copy(`${location.origin}/?tv=${room.code}`)) ? 'TV link copied — open it on a laptop or smart TV browser' : `${location.origin}/?tv=${room.code}`); },
  };
  app.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && !el.disabled && A[el.dataset.act]) { FX.unlock(); A[el.dataset.act](el); } });
  app.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.dataset.form;
    if (f === 'text') { const v = $('#txt').value.trim(); if (v) textAnswer(v); }
    if (f === 'join') doJoin();
    if (f === 'tv') { const c = ($('#code').value || '').toUpperCase().trim(); if (c.length === 4) { if (TV) location.href = '?tv=' + c; else location.href = '?tv=' + c; } }
  });
  app.addEventListener('input', (e) => {
    if (e.target.id === 'name') { name = e.target.value; store.set('bq_name', name); }
    if (e.target.id === 'code') e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
  });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; if (screen === 'home') home(); });
  window.addEventListener('appinstalled', () => { deferredInstall = null; if (screen === 'home') home(); });

  // ---------- timers ----------
  let lastTickSec = -1;
  function setTimer(left, total, quiet) {
    const bar = $('#tbar'); if (!bar) return;
    bar.style.width = Math.max(0, Math.min(100, (100 * left) / total)) + '%';
    const frac = left / total, t = $('#timer');
    t.classList.toggle('low', left <= 5 || frac < 0.25);
    t.classList.toggle('mid', !(left <= 5 || frac < 0.25) && frac < 0.5);
    const n = $('#tnum'); if (n) n.textContent = Math.max(0, Math.ceil(left));
    const sec = Math.ceil(left);
    if (!quiet && sec <= 3 && sec > 0 && sec !== lastTickSec) { lastTickSec = sec; FX.tick(); }
  }
  setInterval(() => {
    if (screen === 'solo' && solo && solo.qt && !solo.answered) {
      const left = (solo.deadline - Date.now()) / 1000;
      setTimer(left, solo.qt);
      if (left <= 0) soloAnswer(null, true);
    } else if ((screen === 'room' || screen === 'tv') && room && room.phase === 'question') {
      const left = room.paused ? room.pauseLeft / 1000 : (room.q.deadline - (Date.now() + offset)) / 1000;
      setTimer(left, room.q.time, TV || !!room.myAnswer || room.paused);
    }
    const cd = $('#cd');
    if (cd && room && room.reveal) cd.textContent = room.paused ? pauseLeft() : Math.max(0, Math.ceil((room.reveal.nextAt - (Date.now() + offset)) / 1000));
  }, 100);

  // ---------- background music: songs streamed from jw.org, shuffled and rotating ----------
  const music = { list: [], i: 0, audio: null, on: store.get('bq_music', true), started: false };
  function setMusic(on) {
    music.on = on; store.set('bq_music', on);
    if (music.audio) { on ? (music.started ? music.audio.play().catch(() => {}) : playSong()) : music.audio.pause(); }
    musicUI();
  }
  function musicUI() {
    let el = $('#music');
    if (!el) {
      el = document.createElement('div'); el.id = 'music';
      el.innerHTML = '<button id="mtoggle" aria-label="Music on/off"></button><button id="mskip" aria-label="Next song">⏭</button><span id="mtitle"></span>';
      document.body.appendChild(el);
      $('#mtoggle').onclick = () => setMusic(!music.on);
      $('#mskip').onclick = () => { music.on = true; store.set('bq_music', true); nextSong(); };
    }
    $('#mtoggle').textContent = music.on ? '🎵' : '🔇';
    $('#mtitle').textContent = music.on && music.started && music.list[music.i] ? '♪ ' + music.list[music.i].title : '';
  }
  function nextSong() { music.i = (music.i + 1) % music.list.length; playSong(); }
  function playSong() {
    const s = music.list[music.i]; if (!s || !music.audio) return;
    music.audio.src = s.url; music.audio.volume = 0.25;
    music.audio.play().then(() => { music.started = true; musicUI(); }).catch(() => {});
  }
  async function initMusic() {
    if (isFile || TV) return;
    try { music.list = S.shuffle(await (await fetch('/api/songs')).json()); } catch {}
    if (!music.list.length) return;
    music.audio = new Audio(); music.audio.preload = 'none';
    music.audio.addEventListener('ended', nextSong);
    music.audio.addEventListener('error', () => setTimeout(nextSong, 500));
    musicUI();
    // browsers only allow sound after a tap, so start on the first tap anywhere
    const first = () => { document.removeEventListener('pointerdown', first); if (music.on && !music.started) playSong(); };
    document.addEventListener('pointerdown', first);
  }

  // ---------- start ----------
  if ('serviceWorker' in navigator && !isFile && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  wakeLoop();
  initMusic();
  if (TV) { if (tvParam && tvParam.length === 4) tvConnect(tvParam.toUpperCase()); else tvPrompt(); }
  else if (session && !isFile) connect();
  else if (joinParam && !isFile) joinScreen();
  else home();
})();
