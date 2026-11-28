/* Logic shared by the server (group games) and the browser (solo games). */
(function (root) {
  function norm(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\b(the|a|an|of)\b/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // Typed answers: forgiving about case, punctuation, "the", and small typos.
  function checkText(input, accepted) {
    const x = norm(input);
    if (!x) return false;
    return accepted.some((a) => {
      const y = norm(a);
      if (x === y) return true;
      const tol = y.length >= 9 ? 2 : y.length >= 5 ? 1 : 0;
      return tol > 0 && lev(x, y) <= tol;
    });
  }

  function shuffle(arr, rnd) {
    const r = rnd || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // Small seeded random generator so the Daily Challenge is identical for everyone on a given day.
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function seeded(seed) {
    let a = hash(String(seed));
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const qid = (q) => hash(q.q).toString(36);

  // Same 10 questions (same answer order) for everyone on the same date.
  function daily(bank, dateStr, n) {
    const rnd = seeded('daily-' + dateStr);
    const pool = shuffle(bank.slice(), rnd);
    // spread across categories: take round-robin so the day isn't all one topic
    const byCat = {};
    for (const q of pool) (byCat[q.c] = byCat[q.c] || []).push(q);
    const cats = shuffle(Object.keys(byCat), rnd);
    const out = [];
    for (let i = 0; out.length < n && i < 100; i++) { const q = (byCat[cats[i % cats.length]] || [])[Math.floor(i / cats.length)]; if (q) out.push(q); }
    return out.map((q) => prepare(q, rnd));
  }

  // Turn a bank entry into { pub (safe to send to players), key, answer, ref }.
  function prepare(q, rnd) {
    const pub = { c: q.c, t: q.t, q: q.q };
    let key = null, answer;
    if (q.t === 'mc') {
      const idx = shuffle(q.o.map((_, i) => i), rnd);
      pub.o = idx.map((i) => q.o[i]);
      key = idx.indexOf(q.a);
      answer = q.o[q.a];
    } else if (q.t === 'tf') {
      pub.o = ['True', 'False'];
      key = q.a ? 0 : 1;
      answer = q.a ? 'True' : 'False';
    } else {
      answer = q.a[0];
    }
    return { pub, key, answer, accepted: q.t === 'text' ? q.a : null, ref: q.r, t: q.t, id: qid(q) };
  }

  function isCorrect(p, val) {
    if (p.t === 'text') return checkText(val, p.accepted);
    return Number(val) === p.key;
  }

  // Pick n random questions. diff: 0 = mixed, 1/2/3 = that level only.
  function pick(bank, { cats, diff, n }) {
    let pool = bank.filter((q) => (!cats || !cats.length || cats.includes(q.c)) && (!diff || q.d === diff));
    shuffle(pool);
    return pool.slice(0, n);
  }

  // Points for a correct answer. frac = fraction of the time left (0..1).
  function points(t, frac, streak) {
    return 500 + Math.round(500 * Math.max(0, Math.min(1, frac))) + (t === 'text' ? 250 : 0) + Math.min(streak, 4) * 50;
  }

  const api = { norm, checkText, shuffle, prepare, isCorrect, pick, points, daily, qid, seeded };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BibleShared = api;
})(typeof window !== 'undefined' ? window : globalThis);
