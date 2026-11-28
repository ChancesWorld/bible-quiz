// Sound effects (synthesized, nothing to download), confetti and vibration.
(function () {
  const FX = { prefs: { sfx: true, vibe: true } };
  let ctx = null;
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function ac() {
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  function tone(f, t0, dur, type, vol) {
    const c = ac(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), s = c.currentTime + t0;
    o.type = type || 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(vol || 0.12, s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    o.connect(g); g.connect(c.destination);
    o.start(s); o.stop(s + dur + 0.05);
  }
  const on = () => FX.prefs.sfx;

  FX.unlock = () => { ac(); };
  FX.correct = () => { if (!on()) return; tone(660, 0, 0.14, 'triangle'); tone(880, 0.1, 0.24, 'triangle'); };
  FX.wrong = () => { if (!on()) return; tone(220, 0, 0.25, 'sawtooth', 0.07); tone(165, 0.13, 0.3, 'sawtooth', 0.07); };
  FX.tick = () => { if (on()) tone(1000, 0, 0.05, 'square', 0.035); };
  FX.pop = () => { if (on()) tone(520, 0, 0.07, 'sine', 0.08); };
  FX.win = () => {
    if (!on()) return;
    [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle', 0.12));
    tone(1047, 0.5, 0.7, 'triangle', 0.1);
  };
  FX.buzz = (p) => { if (FX.prefs.vibe && navigator.vibrate) { try { navigator.vibrate(p); } catch {} } };

  // ---- confetti ----
  let cv = null, cx = null, parts = [], raf = 0;
  const COLORS = ['#f4c95d', '#e5484d', '#3b82f6', '#2fbf71', '#a855f7', '#ec4899', '#ffffff'];
  function loop() {
    cx.clearRect(0, 0, cv.width, cv.height);
    parts = parts.filter((p) => p.y < cv.height + 20 && p.life > 0);
    for (const p of parts) {
      p.vy += 0.12; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life--;
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r);
      cx.fillStyle = p.c; cx.globalAlpha = Math.min(1, p.life / 40);
      cx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.6);
      cx.restore();
    }
    if (parts.length) raf = requestAnimationFrame(loop);
    else { cancelAnimationFrame(raf); raf = 0; cx.clearRect(0, 0, cv.width, cv.height); }
  }
  FX.confetti = (amount) => {
    if (reduce()) return;
    if (!cv) {
      cv = document.createElement('canvas'); cv.id = 'fx';
      cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:50';
      document.body.appendChild(cv); cx = cv.getContext('2d');
    }
    cv.width = innerWidth; cv.height = innerHeight;
    const n = amount || 80;
    for (let i = 0; i < n; i++) {
      parts.push({
        x: cv.width * (0.15 + Math.random() * 0.7), y: cv.height * 0.35 + Math.random() * 40,
        vx: (Math.random() - 0.5) * 9, vy: -6 - Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        s: 6 + Math.random() * 8, c: COLORS[(Math.random() * COLORS.length) | 0], life: 140 + Math.random() * 80,
      });
    }
    if (!raf) raf = requestAnimationFrame(loop);
  };

  window.FX = FX;
})();
