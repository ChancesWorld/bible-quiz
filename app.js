(() => {
  const B = window.BibleBank, S = window.BibleShared;
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const isFile = location.protocol === 'file:';
  const DIFF = ['Mixed', 'Easy', 'Medium', 'Hard'];
  const COLORS = ['#e5484d', '#3b82f6', '#e8a317', '#2fbf71', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];
  const colorOf = (n) => COLORS[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
  const catOf = (id) => B.CATEGORIES.find((c) => c.id === id) || B.CATEGORIES[0];
  const wolLink = (ref) => `https://wol.jw.org/en/wol/l/r1/lp-e?q=${encodeURIComponent(ref)}`;

  let screen = 'home', msg = '', setupMode = 'solo';
  let name = store.get('bq_name', '');
  let setup = { cats: [], diff: 0, n: 10, time: 20 };
  let solo = null, room = null, es = null, offset = 0, renderKey = '';
  let session = store.get('bq_session', null);

  // ---------- helpers ----------
  const avatar = (n) => `<span class="av" style="background:${colorOf(n)}">${esc([...n][0] || '?').toUpperCase()}</span>`;
  async function post(path, body) {
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      return { ok: r.ok, data };
    } catch { return { ok: false, data: { error: 'Could not reach the game server.' } }; }
  }
  const mine = (extra = {}) => ({ code: session.code, pid: session.pid, ...extra });

  // ---------- home ----------
  function home() {
    screen = 'home';
    const st = store.get('bq_solo', { best: 0, played: 0, answered: 0, correct: 0 });
    const stats = st.played ? `Solo games: ${st.played} · Best score: ${st.best} · Accuracy: ${Math.round((100 * st.correct) / Math.max(1, st.answered))}%` : '';
    app.innerHTML = `
      <div class="hero"><div class="logo">📖</div><h1>Bible Quiz</h1><p class="sub">Test your Scripture knowledge — solo or with friends</p></div>
      ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
      <div class="card"><label class="lbl" style="margin-top:0">Your name</label>
        <input id="name" maxlength="16" placeholder="Enter your name" autocomplete="off" value="${esc(name)}"></div>
      <button class="btn primary big" data-act="setup" data-v="solo">🙋 Play Solo</button>
      <button class="btn big" data-act="setup" data-v="host" ${isFile ? 'disabled' : ''}>🎉 Host a Group Game</button>
      <button class="btn big" data-act="joinScreen" ${isFile ? 'disabled' : ''}>📱 Join a Game</button>
      ${isFile ? '<p class="small">Group play needs the game server running. Solo works anywhere.</p>' : ''}
      <p class="small">${stats}</p>
      <p class="small">${B.QUESTIONS.length} questions · references point to the New World Translation</p>`;
    msg = '';
  }

  // ---------- setup (shared by solo + host) ----------
  function setupScreen(mode) {
    screen = 'setup'; setupMode = mode;
    const seg = (act, vals, cur, fmt) => `<div class="seg">${vals.map((v) => `<button class="${cur === v ? 'on' : ''}" data-act="${act}" data-v="${v}">${fmt(v)}</button>`).join('')}</div>`;
    const avail = S.pick(B.QUESTIONS, { cats: setup.cats, diff: setup.diff, n: 999 }).length;
    const times = mode === 'solo' ? [0, 15, 20, 30] : [15, 20, 30];
    if (!times.includes(setup.time)) setup.time = 20;
    app.innerHTML = `
      <h2>${mode === 'solo' ? '🙋 Solo game' : '🎉 Host a group game'}</h2>
      <label class="lbl">Categories <span class="small">(none selected = all)</span></label>
      <div class="chips">${B.CATEGORIES.map((c) => `<button class="chip ${setup.cats.includes(c.id) ? 'on' : ''}" data-act="cat" data-v="${c.id}">${c.icon} ${esc(c.name)}</button>`).join('')}</div>
      <label class="lbl">Difficulty</label>${seg('diff', [0, 1, 2, 3], setup.diff, (v) => DIFF[v])}
      <label class="lbl">Number of questions</label>${seg('n', [5, 10, 15, 20], setup.n, (v) => v)}
      <label class="lbl">Seconds per question</label>${seg('time', times, setup.time, (v) => (v ? v : 'No timer'))}
      <p class="small">${avail} questions match${avail < setup.n ? ` — game will have ${avail}` : ''}${mode === 'host' ? '. Typed-answer questions get 10 extra seconds.' : ''}</p>
      <button class="btn primary big" data-act="${mode === 'solo' ? 'startSolo' : 'createRoom'}" ${avail ? '' : 'disabled'}>${mode === 'solo' ? 'Start' : 'Create room'}</button>
      <button class="btn ghost" data-act="home">‹ Back</button>`;
  }

  // ---------- question UI (shared) ----------
  function qBody(pub) {
    const c = catOf(pub.c);
    const kind = pub.t === 'text' ? '✍️ Type your answer' : pub.t === 'tf' ? 'True or False' : 'Pick one';
    let h = `<div class="qcat">${c.icon} ${esc(c.name)} · ${kind}</div><h2 class="q">${esc(pub.q)}</h2>`;
    if (pub.o) {
      h += `<div class="opts ${pub.t === 'tf' ? 'two' : ''}" id="opts">${pub.o.map((o, i) =>
        `<button class="opt o${pub.t === 'tf' ? (i ? 1 : 3) : i}" data-act="pick" data-i="${i}"><b>${pub.t === 'tf' ? (i ? '✗' : '✓') : 'ABCD'[i]}</b><span>${esc(o)}</span><em class="tally"></em></button>`).join('')}</div>`;
    } else {
      h += `<form class="txt" data-form="text"><input id="txt" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type your answer…"><button class="btn primary" type="submit">Submit</button></form>`;
    }
    return h;
  }
  const timerHTML = (on) => on ? `<div class="timer" id="timer"><i id="tbar"></i></div>` : '';

  // ---------- solo ----------
  function startSolo() {
    const qs = S.pick(B.QUESTIONS, setup).slice(0, setup.n).map(S.prepare);
    if (!qs.length) return;
    solo = { qs, i: 0, score: 0, streak: 0, best: 0, correct: 0, missed: [], answered: false, qt: 0, deadline: 0 };
    soloQuestion();
  }
  function soloQuestion() {
    screen = 'solo';
    const p = solo.qs[solo.i];
    solo.answered = false;
    solo.qt = setup.time ? setup.time + (p.t === 'text' ? 10 : 0) : 0;
    solo.deadline = solo.qt ? Date.now() + solo.qt * 1000 : 0;
    app.innerHTML = `
      <div class="topbar"><span>Question <b>${solo.i + 1}</b>/${solo.qs.length}</span><span>🔥 <b id="st">${solo.streak}</b></span><span>⭐ <b id="sc">${solo.score}</b></span></div>
      ${timerHTML(solo.qt)}${qBody(p.pub)}<div id="fb"></div>`;
    const t = $('#txt'); if (t) t.focus();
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
    } else { solo.streak = 0; solo.missed.push({ q: p.pub.q, answer: p.answer, ref: p.ref }); }
    const opts = $('#opts');
    if (opts) {
      opts.classList.add('done');
      opts.children[p.key].classList.add('correct');
      if (!ok && !timedOut) opts.children[Number(val)].classList.add('wrong');
    }
    const t = $('#txt'); if (t) { t.disabled = true; $('.txt button').disabled = true; }
    $('#st').textContent = solo.streak; $('#sc').textContent = solo.score;
    const last = solo.i + 1 >= solo.qs.length;
    $('#fb').innerHTML = `<div class="fb ${ok ? 'good' : 'bad'}"><b>${ok ? `✓ Correct! +${pts}` : timedOut ? "⏰ Time's up!" : '✗ Not quite'}</b>
      <div>Answer: <b>${esc(p.answer)}</b></div>
      <div class="ref">📖 ${esc(p.ref)} — <a href="${wolLink(p.ref)}" target="_blank" rel="noopener">look it up on wol.jw.org</a></div>
      <button class="btn primary" data-act="soloNext" autofocus>${last ? 'See results' : 'Next ›'}</button></div>`;
    $('#fb').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function soloResults() {
    screen = 'soloEnd';
    const n = solo.qs.length;
    const st = store.get('bq_solo', { best: 0, played: 0, answered: 0, correct: 0 });
    const newBest = solo.score > st.best;
    st.best = Math.max(st.best, solo.score); st.played++; st.answered += n; st.correct += solo.correct;
    store.set('bq_solo', st);
    const pct = Math.round((100 * solo.correct) / n);
    const grade = pct >= 90 ? '🏆 Outstanding!' : pct >= 70 ? '🌟 Great job!' : pct >= 50 ? '👍 Nice work!' : '📚 Keep studying — you\'ll get there!';
    app.innerHTML = `
      <div class="hero"><div class="logo">${pct >= 70 ? '🏆' : '📖'}</div><h1>${grade}</h1></div>
      <div class="card"><div class="row" style="text-align:center">
        <div><div class="small">Score</div><h2>${solo.score}</h2></div>
        <div><div class="small">Correct</div><h2>${solo.correct}/${n}</h2></div>
        <div><div class="small">Best streak</div><h2>🔥 ${solo.best}</h2></div></div>
        ${newBest ? '<p class="small" style="color:var(--gold)">🎉 New personal best!</p>' : `<p class="small">Personal best: ${st.best}</p>`}</div>
      ${solo.missed.length ? `<label class="lbl">Review what you missed</label>${solo.missed.map((m) => `<div class="review">${esc(m.q)}<br><b>${esc(m.answer)}</b> — <a style="color:var(--muted)" href="${wolLink(m.ref)}" target="_blank" rel="noopener">${esc(m.ref)}</a></div>`).join('')}` : ''}
      <button class="btn primary big" data-act="startSolo">Play again</button>
      <button class="btn" data-act="setup" data-v="solo">Change settings</button>
      <button class="btn ghost" data-act="home">Home</button>`;
  }

  // ---------- group: join / create ----------
  function joinScreen() {
    screen = 'join';
    app.innerHTML = `
      <h2>📱 Join a game</h2>
      ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
      <form data-form="join">
        <label class="lbl">Room code</label><input id="code" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters">
        <label class="lbl">Your name</label><input id="name" maxlength="16" placeholder="Enter your name" autocomplete="off" value="${esc(name)}">
        <button class="btn primary big" type="submit">Join</button>
      </form>
      <button class="btn ghost" data-act="home">‹ Back</button>`;
    msg = '';
    $('#code').focus();
  }
  async function createRoom() {
    if (!name.trim()) { msg = 'Please enter your name first.'; return home(); }
    const r = await post('/api/create', { name, settings: setup });
    if (!r.ok) { msg = r.data.error || 'Could not create room.'; return home(); }
    session = { code: r.data.code, pid: r.data.pid }; store.set('bq_session', session); connect();
  }
  async function doJoin() {
    const code = ($('#code').value || '').toUpperCase().trim();
    const nm = ($('#name').value || '').trim();
    if (code.length !== 4 || !nm) { msg = 'Enter the 4-letter code and your name.'; return joinScreen(); }
    name = nm; store.set('bq_name', name);
    const r = await post('/api/join', { code, name });
    if (!r.ok) { msg = r.data.error || 'Could not join.'; return joinScreen(); }
    session = { code: r.data.code, pid: r.data.pid }; store.set('bq_session', session); connect();
  }
  function connect() {
    if (es) es.close();
    app.innerHTML = '<div class="hero"><div class="logo">📖</div><p class="sub">Connecting…</p></div>';
    es = new EventSource(`/api/events?code=${session.code}&pid=${session.pid}`);
    es.onmessage = (e) => { room = JSON.parse(e.data); offset = room.serverNow - Date.now(); renderRoom(); };
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) leaveLocal('That room has ended or could not be found.'); };
  }
  function leaveLocal(m) {
    if (es) es.close(); es = null; session = null; store.set('bq_session', null); room = null; renderKey = ''; msg = m || ''; home();
  }

  // ---------- group: room rendering ----------
  const plRow = (p, i, extra = '') => `<div class="pl ${p.id === room.you ? 'me' : ''} ${p.connected ? '' : 'off'}">${extra ? `<span class="rk">${i + 1}</span>` : ''}${avatar(p.name)}<span class="nm">${esc(p.name)}${p.id === room.hostId ? ' 👑' : ''}</span>${extra}</div>`;

  function renderRoom() {
    const key = room.phase + ':' + room.qi;
    if (screen === 'room' && key === renderKey && room.phase === 'question') return liveUpdate();
    renderKey = key; screen = 'room';
    const isHost = room.hostId === room.you;
    if (room.phase === 'lobby') {
      const s = room.settings;
      const cats = s.cats.length ? s.cats.map((id) => catOf(id).icon).join(' ') : 'All categories';
      app.innerHTML = `
        <div class="code"><div class="small">Join at <b>${esc(location.host)}</b> with code</div><div class="big">${esc(room.code)}</div></div>
        <div class="card small">${cats} · ${DIFF[s.diff]} · ${s.n} questions · ${s.time}s each</div>
        <label class="lbl">Players (${room.players.length})</label>
        <div class="players">${room.players.map((p, i) => plRow(p, i)).join('')}</div>
        ${isHost ? `<button class="btn primary big" data-act="start">▶ Start game</button>` : '<p class="small">Waiting for the host to start…</p>'}
        <button class="btn ghost" data-act="leave">Leave room</button>`;
    } else if (room.phase === 'question') {
      const q = room.q, me = room.players.find((p) => p.id === room.you);
      app.innerHTML = `
        <div class="topbar"><span>Question <b>${q.i + 1}</b>/${q.n}</span><span>⭐ <b>${me ? me.score : 0}</b></span><span class="tnum" id="tnum"></span></div>
        ${timerHTML(true)}${qBody(q)}<div class="lockedmsg" id="lockmsg" hidden></div>`;
      const t = $('#txt'); if (t) t.focus();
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
    const lm = $('#lockmsg');
    if (room.myAnswer) {
      const o = $('#opts');
      if (o) { o.classList.add('locked'); const b = o.children[room.myAnswer.val]; if (b) b.classList.add('picked'); }
      const t = $('#txt'); if (t) { t.disabled = true; $('.txt button').disabled = true; }
      lm.hidden = false; lm.textContent = `✓ Locked in — ${done}/${total} answered`;
    } else { lm.hidden = false; lm.textContent = `${done}/${total} answered`; }
  }

  function renderReveal(isHost) {
    const q = room.q, rv = room.reveal, my = room.myAnswer;
    const me = room.players.find((p) => p.id === room.you);
    const status = !my ? `<div class="fb bad"><b>⏰ No answer</b></div>` :
      my.correct ? `<div class="fb good"><b>✓ Correct! +${my.pts}</b></div>` : `<div class="fb bad"><b>✗ Not quite</b></div>`;
    let body = `<div class="qcat">${catOf(q.c).icon} ${esc(catOf(q.c).name)}</div><h2 class="q">${esc(q.q)}</h2>`;
    if (q.o) {
      body += `<div class="opts done ${q.t === 'tf' ? 'two' : ''}">${q.o.map((o, i) => {
        const cls = i === rv.key ? 'correct' : (my && my.val === i ? 'wrong' : '');
        return `<button class="opt o${q.t === 'tf' ? (i ? 1 : 3) : i} ${cls}"><b>${q.t === 'tf' ? (i ? '✗' : '✓') : 'ABCD'[i]}</b><span>${esc(o)}</span><em class="tally">${rv.tally[i]}</em></button>`;
      }).join('')}</div>`;
    } else {
      body += `<div class="card">Answer: <b>${esc(rv.answer)}</b>${my ? `<br><span class="small">You wrote: ${esc(my.val)}</span>` : ''}</div>`;
    }
    const ranked = room.players;
    app.innerHTML = `
      <div class="topbar"><span>Question <b>${q.i + 1}</b>/${q.n}</span><span>⭐ <b>${me ? me.score : 0}</b></span><span>Next in <b id="cd"></b>s</span></div>
      ${body}${status}
      <div class="ref">📖 ${esc(rv.ref)} — <a href="${wolLink(rv.ref)}" target="_blank" rel="noopener">wol.jw.org</a></div>
      <label class="lbl">Scoreboard</label>
      <div class="players">${ranked.map((p, i) => { const r = rv.results[p.id]; return plRow(p, i, `<span class="sc">${p.score}</span>${r && r.correct ? `<span class="gain">+${r.pts}</span>` : ''}`); }).join('')}</div>
      ${isHost ? `<button class="btn primary" data-act="next">${q.i + 1 >= q.n ? 'Final results ›' : 'Next question ›'}</button>` : ''}`;
  }

  function renderFinal(isHost) {
    const top = room.players.slice(0, 3);
    const order = [top[1], top[0], top[2]].filter(Boolean);
    const medal = { 0: '🥇', 1: '🥈', 2: '🥉' };
    app.innerHTML = `
      <div class="hero"><div class="logo">🏆</div><h1>Final results</h1></div>
      <div class="podium">${order.map((p) => { const rank = top.indexOf(p); return `<div class="p${rank + 1}"><div class="medal">${medal[rank]}</div><div class="pn">${esc(p.name)}</div><b>${p.score}</b></div>`; }).join('')}</div>
      <label class="lbl">Everyone's scores</label>
      <div class="card" style="padding:6px 10px">
        <table class="scores"><thead><tr><th>#</th><th>Player</th><th>Score</th><th>Correct</th><th>%</th></tr></thead><tbody>
        ${room.players.map((p, i) => {
          const rank = i > 0 && room.players[i - 1].score === p.score ? '–' : i + 1;
          const pct = room.n ? Math.round((100 * p.correct) / room.n) : 0;
          return `<tr class="${p.id === room.you ? 'me' : ''}"><td>${rank}</td><td>${avatar(p.name)} <span>${esc(p.name)}${p.id === room.hostId ? ' 👑' : ''}</span></td><td><b>${p.score}</b></td><td>${p.correct}/${room.n}</td><td>${pct}%</td></tr>`;
        }).join('')}
        </tbody></table></div>
      ${isHost ? '<button class="btn primary big" data-act="again">Play again</button>' : '<p class="small">Waiting for the host…</p>'}
      <button class="btn ghost" data-act="leave">Leave room</button>`;
  }

  // ---------- answers ----------
  function pick(i) {
    if (screen === 'solo') return soloAnswer(i, false);
    if (screen === 'room' && room.phase === 'question' && !room.myAnswer) {
      room.myAnswer = { val: i }; liveUpdate();
      post('/api/answer', mine({ val: i }));
    }
  }
  function textAnswer(v) {
    if (screen === 'solo') return soloAnswer(v, false);
    if (screen === 'room' && room.phase === 'question' && !room.myAnswer) {
      room.myAnswer = { val: v }; liveUpdate();
      post('/api/answer', mine({ val: v }));
    }
  }

  // ---------- events ----------
  const A = {
    home, joinScreen, startSolo, createRoom,
    setup: (el) => setupScreen(el.dataset.v),
    cat: (el) => { const v = el.dataset.v; setup.cats = setup.cats.includes(v) ? setup.cats.filter((x) => x !== v) : [...setup.cats, v]; setupScreen(setupMode); },
    diff: (el) => { setup.diff = Number(el.dataset.v); setupScreen(setupMode); },
    n: (el) => { setup.n = Number(el.dataset.v); setupScreen(setupMode); },
    time: (el) => { setup.time = Number(el.dataset.v); setupScreen(setupMode); },
    pick: (el) => pick(Number(el.dataset.i)),
    soloNext: () => { solo.i++; solo.i >= solo.qs.length ? soloResults() : soloQuestion(); },
    start: () => post('/api/start', mine()).then((r) => { if (!r.ok) alert(r.data.error); }),
    next: () => post('/api/next', mine()),
    again: () => post('/api/lobby', mine()),
    leave: () => { post('/api/leave', mine()); leaveLocal(''); },
  };
  app.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && !el.disabled && A[el.dataset.act]) A[el.dataset.act](el); });
  app.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.dataset.form;
    if (f === 'text') { const v = $('#txt').value.trim(); if (v) textAnswer(v); }
    if (f === 'join') doJoin();
  });
  app.addEventListener('input', (e) => {
    if (e.target.id === 'name') { name = e.target.value; store.set('bq_name', name); }
    if (e.target.id === 'code') e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
  });

  // ---------- timers ----------
  function setTimer(left, total) {
    const bar = $('#tbar'); if (!bar) return;
    bar.style.width = Math.max(0, Math.min(100, (100 * left) / total)) + '%';
    $('#timer').classList.toggle('low', left <= 5);
    const n = $('#tnum'); if (n) n.textContent = Math.max(0, Math.ceil(left));
  }
  setInterval(() => {
    if (screen === 'solo' && solo && solo.qt && !solo.answered) {
      const left = (solo.deadline - Date.now()) / 1000;
      setTimer(left, solo.qt);
      if (left <= 0) soloAnswer(null, true);
    } else if (screen === 'room' && room && room.phase === 'question') {
      setTimer((room.q.deadline - (Date.now() + offset)) / 1000, room.q.time);
    }
    const cd = $('#cd');
    if (cd && room && room.reveal) cd.textContent = Math.max(0, Math.ceil((room.reveal.nextAt - (Date.now() + offset)) / 1000));
  }, 100);

  // ---------- background music: songs streamed from jw.org, shuffled and rotating ----------
  const music = { list: [], i: 0, audio: null, on: store.get('bq_music', true), started: false };
  function musicUI() {
    let el = $('#music');
    if (!el) {
      el = document.createElement('div'); el.id = 'music';
      el.innerHTML = '<button id="mtoggle" aria-label="Music on/off"></button><button id="mskip" aria-label="Next song">⏭</button><span id="mtitle"></span>';
      document.body.appendChild(el);
      $('#mtoggle').onclick = () => { music.on = !music.on; store.set('bq_music', music.on); music.on ? playSong() : music.audio.pause(); musicUI(); };
      $('#mskip').onclick = () => { music.on = true; store.set('bq_music', true); nextSong(); };
    }
    $('#mtoggle').textContent = music.on ? '🎵' : '🔇';
    $('#mtitle').textContent = music.on && music.started && music.list[music.i] ? '♪ ' + music.list[music.i].title : '';
  }
  function nextSong() { music.i = (music.i + 1) % music.list.length; playSong(); }
  function playSong() {
    const s = music.list[music.i]; if (!s) return;
    music.audio.src = s.url; music.audio.volume = 0.25;
    music.audio.play().then(() => { music.started = true; musicUI(); }).catch(() => {});
  }
  async function initMusic() {
    if (isFile) return;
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
  initMusic();

  // ---------- start ----------
  if (session && !isFile) connect(); else home();
})();
