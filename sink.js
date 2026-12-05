// sink.js: "This page sank" 404.
// Matter.js handles the rigid bodies (the 4, 0, 4 and two floating UI chips). The water is a
// 1D spring height field, and buoyancy is applied by hand each tick from how deep a body sits.
// Sound is synthesized with the Web Audio API, so there are no audio files.
// A pull-string (like a lamp chain) switches the scene between the night sky and a 3D morning sky.
(function () {
  "use strict";
  if (typeof Matter === "undefined") return; // CDN blocked: the text and links still work
  const { Engine, Bodies, Body, Composite, Constraint, Query } = Matter;
  const $ = (s) => document.querySelector(s);
  const cv = $("#sea"), ctx = cv.getContext("2d"), main = $("#main");
  const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
  const FONT = '800 100px "Bricolage Grotesque"';

  const S = { level: 0.38, g: 1, wave: calm ? 0.4 : 1, bubbles: !calm }; // the sliders write into this
  const engine = Engine.create();
  const STEP = 1000 / 60, COLS = 140;
  const hgt = new Float32Array(COLS), vel = new Float32Array(COLS);
  const ld = new Float32Array(COLS), rd = new Float32Array(COLS);
  let W = 0, H = 0, dpr = 1, fsz = 160, things = [], sprites = {}, weeds = [], rocks = [], fish = [], bubs = [], crab, drag = null, down = null;
  let acc = 0, last = 0, t = 0, px = null, py = null, ready = false;
  const sky = {}, pm = { x: 0, y: 0, tx: 0, ty: 0 }; // night sky + pointer parallax
  let tilt = 0, tt = 0, tiltOn = false;
  let dayT = 0, day = 0, eDay = 0; // dayT: 0 night, 1 morning. day follows it slowly, eDay is the eased value used for drawing
  const cord = { y: 0, v: 0, sx: 0, sv: 0, drag: false }; // pull-string: stretch, velocity, sideways sway
  const mixn = (a, b, k) => a + (b - a) * k;
  let ac = null, nb = null, master = null, muted = true, lastSnd = 0;

  const sandH = () => Math.max(60, H * 0.1);
  const base = () => H * (1 - S.level);
  const rnd = (a, b) => a + Math.random() * (b - a);

  // water surface height at any x (linear interpolation between columns)
  function surf(x) {
    const f = Math.min(COLS - 1.001, Math.max(0, (x / W) * (COLS - 1))), i = f | 0, k = f - i;
    return base() + hgt[i] * (1 - k) + hgt[i + 1] * k;
  }

  // ---- pre-rendered icy 3D digit: stacked layers for depth, glossy face on top. Also measures the glyph box for the hitbox ----
  function sprite(ch, fs) {
    const box = Math.ceil(fs * 1.5), c = document.createElement("canvas"), x = c.getContext("2d");
    c.width = c.height = box * dpr; x.scale(dpr, dpr);
    x.font = '800 ' + fs + 'px "Bricolage Grotesque",system-ui,sans-serif';
    x.textAlign = "center"; x.textBaseline = "middle";
    const m = x.measureText(ch);
    const gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const gx = (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2, gy = (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2;
    const cx = box / 2 - gx - fs * 0.04, cy = box / 2 - gy - fs * 0.04, d = fs * 0.1, N = 22;
    x.lineJoin = "round";
    for (let i = N; i > 0; i--) { // side walls, dark teal at the back to pale ice at the front
      const k = 1 - i / N;
      x.fillStyle = "hsl(190 " + (45 - k * 15) + "% " + (28 + k * 38) + "%)";
      x.fillText(ch, cx + (i / N) * d, cy + (i / N) * d);
    }
    x.globalAlpha = 0.97;
    const g = x.createLinearGradient(0, cy - fs * 0.4, 0, cy + fs * 0.4);
    g.addColorStop(0, "#ffffff"); g.addColorStop(0.5, "#d6f3f8"); g.addColorStop(1, "#97d4e0");
    x.fillStyle = g; x.fillText(ch, cx, cy);
    x.globalAlpha = 1;
    x.lineWidth = fs * 0.018; x.strokeStyle = "rgba(255,255,255,.9)"; x.strokeText(ch, cx - 1, cy - 1);
    x.lineWidth = fs * 0.008; x.strokeStyle = "rgba(40,120,140,.55)"; x.strokeText(ch, cx + 1.5, cy + 1.5);
    return { c, box, gw: gw || fs * 0.6, gh: gh || fs * 0.74, ox: -fs * 0.04 + d * 0.5, oy: -fs * 0.04 + d * 0.5 };
  }

  // floating UI chips, like the "Take me home" pill in the reference. The pill is a real link.
  function rr(x, w, h, r) {
    x.beginPath(); x.moveTo(-w / 2 + r, -h / 2); x.arcTo(w / 2, -h / 2, w / 2, h / 2, r); x.arcTo(w / 2, h / 2, -w / 2, h / 2, r);
    x.arcTo(-w / 2, h / 2, -w / 2, -h / 2, r); x.arcTo(-w / 2, -h / 2, w / 2, -h / 2, r); x.closePath();
  }
  function chip(kind, w, h) {
    const pad = 16, c = document.createElement("canvas"), x = c.getContext("2d");
    c.width = (w + pad * 2) * dpr; c.height = (h + pad * 2) * dpr; x.scale(dpr, dpr); x.translate(w / 2 + pad, h / 2 + pad);
    const r = kind === "pill" ? h / 2 : 14;
    x.shadowColor = "rgba(0,0,0,.35)"; x.shadowBlur = 14; x.shadowOffsetY = 5;
    const g = x.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, "rgba(255,255,255,.34)"); g.addColorStop(1, "rgba(190,225,240,.16)");
    rr(x, w, h, r); x.fillStyle = g; x.fill(); x.shadowColor = "transparent";
    x.lineWidth = 1.2; x.strokeStyle = "rgba(255,255,255,.6)"; x.stroke();
    x.textBaseline = "middle"; x.fillStyle = "#fff"; x.textAlign = "left";
    const ff = '"Instrument Sans",system-ui,sans-serif';
    if (kind === "pill") {
      x.font = "600 15px " + ff; x.fillText("Take me home", -w / 2 + 20, 1);
      x.fillStyle = "rgba(10,30,45,.85)"; x.beginPath(); x.arc(w / 2 - 22, 0, 11, 0, 7); x.fill();
      x.strokeStyle = "#fff"; x.lineWidth = 2; x.beginPath(); x.moveTo(w / 2 - 27, 0); x.lineTo(w / 2 - 17, 0); x.moveTo(w / 2 - 21, -4); x.lineTo(w / 2 - 17, 0); x.lineTo(w / 2 - 21, 4); x.stroke();
    } else {
      const tg = x.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2 - 30); tg.addColorStop(0, "#f2a46b"); tg.addColorStop(0.5, "#b86fa0"); tg.addColorStop(1, "#5a6fb8");
      x.save(); x.translate(0, -(h / 2) + 8 + (h - 56) / 2); rr(x, w - 16, h - 56, 9); x.fillStyle = tg; x.fill(); x.restore();
      x.font = "700 14px " + ff; x.fillText("Projects", -w / 2 + 14, h / 2 - 36);
      x.fillStyle = "rgba(235,248,255,.8)"; x.font = "500 11.5px " + ff; x.fillText("What I have built", -w / 2 + 14, h / 2 - 16);
    }
    return { c, w: w + pad * 2, h: h + pad * 2 };
  }

  // ---- hitboxes that follow the glyph: an ellipse for the 0, three bars (stem, crossbar, diagonal) for the 4 ----
  function makeDigit(ch, x, y, s) {
    const o = { restitution: 0.25, friction: 0.2, frictionAir: 0.01, density: 0.0012 }, gw = s.gw, gh = s.gh;
    let b;
    if (ch === "0") {
      const v = [];
      for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; v.push({ x: Math.cos(a) * gw / 2, y: Math.sin(a) * gh / 2 }); }
      b = Bodies.fromVertices(x, y, [v], o);
    } else {
      const stem = Bodies.rectangle(x + gw * 0.17, y, gw * 0.24, gh, o);
      const bar = Bodies.rectangle(x, y + gh * 0.2, gw, gh * 0.2, o);
      const p1 = { x: x + gw * 0.1, y: y - gh * 0.5 }, p2 = { x: x - gw * 0.5, y: y + gh * 0.22 };
      const diag = Bodies.rectangle((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, Math.hypot(p2.x - p1.x, p2.y - p1.y), gw * 0.2,
        Object.assign({ angle: Math.atan2(p2.y - p1.y, p2.x - p1.x) }, o));
      b = Body.create(Object.assign({ parts: [stem, bar, diag] }, o));
    }
    b.off = { x: x - b.position.x, y: y - b.position.y }; // glyph centre vs centre of mass, used when drawing
    b.ch = ch; b.half = gh / 2; b.wet = false;
    return b;
  }
  function makeChip(kind, x, y, k) {
    const w = (kind === "pill" ? 176 : 190) * k, h = (kind === "pill" ? 46 : 112) * k;
    const b = Bodies.rectangle(x, y, w, h, { restitution: 0.3, friction: 0.2, frictionAir: 0.01, density: 0.0009, chamfer: { radius: kind === "pill" ? h / 2 - 1 : 12 } });
    b.off = { x: 0, y: 0 }; b.half = h / 2; b.wet = false; b.chip = chip(kind, w, h); b.cw = w; b.chh = h; b.cr = kind === "pill" ? h / 2 : 14; b.href = kind === "pill" ? "index.html#home" : "index.html#projects";
    return b;
  }

  // ---- (re)build the world. keep=true carries positions over (used when the font arrives) ----
  function build(keep) {
    const st = keep && things.length ? things.map((b) => ({ p: { x: b.position.x, y: b.position.y }, a: b.angle, v: { x: b.velocity.x, y: b.velocity.y }, w: b.angularVelocity })) : null;
    Composite.clear(engine.world, false);
    things = []; drag = null; down = null;
    fsz = Math.max(100, Math.min(250, W * 0.19, H * 0.36));
    sprites = { "4": sprite("4", fsz), "0": sprite("0", fsz) };
    const floor = H - sandH() * 0.55, wall = { isStatic: true, friction: 0.4 }, k = Math.min(1.15, Math.max(0.8, W / 1300));
    Composite.add(engine.world, [
      Bodies.rectangle(W / 2, floor + 60, W * 3, 120, wall),
      Bodies.rectangle(-40, H / 2, 80, H * 4, wall),
      Bodies.rectangle(W + 40, H / 2, 80, H * 4, wall),
    ]);
    ["4", "0", "4"].forEach((ch, i) => things.push(makeDigit(ch, W / 2 + (i - 1) * fsz * 0.95, base() - fsz * 1.2 - (i % 2) * 30, sprites[ch])));
    things.push(makeChip("pill", W * 0.72, base() - 150, k), makeChip("card", W * 0.28, base() - 220, k));
    things.forEach((b, i) => { Body.setAngle(b, i < 3 ? (i - 1) * 0.25 : (i - 3.5) * 0.3); });
    if (st && st.length === things.length) things.forEach((b, i) => { Body.setPosition(b, st[i].p); Body.setAngle(b, st[i].a); Body.setVelocity(b, st[i].v); Body.setAngularVelocity(b, st[i].w); });
    Composite.add(engine.world, things);
    if (!keep || !weeds.length) {
      hgt.fill(0); vel.fill(0); buildSky();
      const nw = Math.max(8, (W / 80) | 0);
      weeds = Array.from({ length: nw }, (_, i) => ({ x: ((i + 0.5) / nw) * W + rnd(-25, 25), h: rnd(0.35, 0.9), s: rnd(0, 6), hue: rnd(110, 140), l: rnd(28, 42) }));
      rocks = Array.from({ length: 7 }, () => ({ x: rnd(0.05, 0.95) * W, w: rnd(60, 150), h: rnd(26, 62), l: rnd(14, 26) }));
      fish = Array.from({ length: 6 }, (_, i) => ({ x: rnd(0, W), f: rnd(0.1, 0.9), v: rnd(0.5, 1.2) * (Math.random() < 0.5 ? -1 : 1), s: rnd(0.8, 1.5),
        hue: i % 3 === 0 ? 205 : rnd(15, 200), ph: rnd(0, 6), stripe: i % 3 === 1 }));
      crab = { x: W * 0.28, v: 0.35 };
    }
  }

  // ---- water: spring + neighbour spreading, so a poke travels outward as a wave ----
  function stepWater() {
    for (let i = 0; i < COLS; i++) {
      const target = -tilt * 55 * ((2 * i) / (COLS - 1) - 1); // tilt mode piles the water on one side
      vel[i] += -0.025 * (hgt[i] - target) - 0.025 * vel[i]; hgt[i] += vel[i];
    }
    for (let p = 0; p < 4; p++) {
      for (let i = 0; i < COLS; i++) {
        if (i > 0) { ld[i] = 0.25 * (hgt[i] - hgt[i - 1]); vel[i - 1] += ld[i]; }
        if (i < COLS - 1) { rd[i] = 0.25 * (hgt[i] - hgt[i + 1]); vel[i + 1] += rd[i]; }
      }
      for (let i = 0; i < COLS; i++) {
        if (i > 0) hgt[i - 1] += ld[i];
        if (i < COLS - 1) hgt[i + 1] += rd[i];
      }
    }
    for (let i = 0; i < COLS; i++) hgt[i] = Math.max(-90, Math.min(90, hgt[i]));
  }
  function poke(x, strength) { // push the surface down (or up) around x
    const c = Math.round((x / W) * (COLS - 1));
    for (let j = -6; j <= 6; j++) { const i = c + j; if (i >= 0 && i < COLS) vel[i] += strength * S.wave * Math.exp(-(j * j) / 8); }
  }
  function slosh(dx, dy) { // the browser window moved by dx, dy pixels: water lags behind, so one side piles up
    dx = Math.max(-80, Math.min(80, dx)); dy = Math.max(-80, Math.min(80, dy));
    for (let i = 0; i < COLS; i++) vel[i] += -dx * 0.03 * S.wave * (1 - (2 * i) / (COLS - 1)) - dy * 0.012 * S.wave;
    things.forEach((b) => Body.applyForce(b, b.position, { x: -dx * b.mass * 0.0006 * S.wave, y: -dy * b.mass * 0.0006 * S.wave }));
    const mag = Math.abs(dx) + Math.abs(dy);
    if (mag > 8) { sound(Math.min(12, mag / 4)); if (S.bubbles) for (let i = 0; i < 8; i++) addBubble(rnd(0, W)); }
  }
  function addBubble(x, y) { if (bubs.length < 90) bubs.push({ x, y: y || H - sandH(), r: rnd(1.5, 5), v: rnd(0.5, 1.6), ph: rnd(0, 6) }); }

  // ---- sound: brown-noise ambience plus a filtered noise burst for each splash ----
  function ensureAudio() {
    if (ac) return;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0; master.connect(ac.destination);
    nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = nb.getChannelData(0); let l = 0;
    for (let i = 0; i < d.length; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; }
    const amb = ac.createBufferSource(); amb.buffer = nb; amb.loop = true;
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 380;
    const lfo = ac.createOscillator(), lg = ac.createGain(); lfo.frequency.value = 0.12; lg.gain.value = 140;
    lfo.connect(lg).connect(lp.frequency); lfo.start();
    const g = ac.createGain(); g.gain.value = 0.45;
    amb.connect(lp).connect(g).connect(master); amb.start();
  }
  function sound(v) {
    if (muted || !ac) return;
    const n = performance.now(); if (n - lastSnd < 120) return; lastSnd = n;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), tm = ac.currentTime;
    s.buffer = nb; f.type = "bandpass"; f.frequency.value = 350 + v * 50; f.Q.value = 0.8;
    g.gain.setValueAtTime(0, tm); g.gain.linearRampToValueAtTime(Math.min(1, v / 14) * 0.9, tm + 0.02); g.gain.exponentialRampToValueAtTime(0.001, tm + 0.5);
    s.connect(f).connect(g).connect(master); s.start(tm, Math.random() * 1.4, 0.55);
  }

  function tick() { // the little click of a lamp chain
    if (muted || !ac) return;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), tm = ac.currentTime;
    s.buffer = nb; f.type = "highpass"; f.frequency.value = 2200;
    g.gain.setValueAtTime(0.7, tm); g.gain.exponentialRampToValueAtTime(0.001, tm + 0.06);
    s.connect(f).connect(g).connect(master); s.start(tm, Math.random() * 1.4, 0.07);
  }

  // ---- one physics tick ----
  function sim() {
    tilt += (tt - tilt) * 0.04;
    engine.gravity.y = S.g; engine.gravity.x = tilt * 0.5 * S.g;
    stepWater(); stepCord();
    for (const b of things) {
      const sy = surf(b.position.x), bottom = b.position.y + b.half;
      const f = Math.min(1, Math.max(0, (bottom - sy) / (2 * b.half))); // 0 dry ... 1 fully under
      const gy = engine.gravity.y * engine.gravity.scale * b.mass;
      if (f > 0) {
        const slope = (surf(b.position.x + 12) - surf(b.position.x - 12)) / 24;
        Body.applyForce(b, b.position, { x: slope * gy * f * 1.5, y: -gy * f * 1.9 }); // buoyancy + wave push
        Body.setVelocity(b, { x: b.velocity.x * (1 - 0.035 * f), y: b.velocity.y * (1 - 0.06 * f) }); // water drag
        const a = ((b.angle + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
        Body.setAngularVelocity(b, b.angularVelocity * (1 - 0.05 * f) - a * 0.0015 * f); // slowly rights itself
        if (!b.wet) {
          b.wet = true; const sp = Math.min(20, Math.abs(b.velocity.y));
          poke(b.position.x, sp * 1.2); sound(sp);
          if (S.bubbles) for (let i = 0; i < 6; i++) addBubble(b.position.x + rnd(-20, 20), sy + rnd(5, 40));
        }
      } else if (b.wet && bottom < sy - 8) { b.wet = false; poke(b.position.x, -Math.min(12, Math.abs(b.velocity.y))); }
    }
    Engine.update(engine, STEP);
  }

  // ---- drawing ----
  function weed(w) {
    const top = H - sandH() + 8, h = (top - base()) * w.h, sw = Math.sin(t * 1.3 + w.s) * 14;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath(); ctx.moveTo(w.x + k * 7, top);
      ctx.bezierCurveTo(w.x + k * 7 - sw, top - h * 0.35, w.x + k * 7 + sw, top - h * 0.7, w.x + k * 7 + sw * 1.4, top - h * (1 - k * 0.25));
      ctx.strokeStyle = "hsla(" + w.hue + ",55%," + (w.l + k * 8) + "%,.9)"; ctx.lineWidth = 7 - k * 2; ctx.lineCap = "round"; ctx.stroke();
    }
  }
  function rock(r) {
    const y = H - sandH() + 14;
    const g = ctx.createLinearGradient(0, y - r.h, 0, y); g.addColorStop(0, "hsl(190 14% " + (r.l + 14) + "%)"); g.addColorStop(1, "hsl(200 18% " + (r.l - 6) + "%)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(r.x, y, r.w / 2, r.h, 0, Math.PI, 0); ctx.fill(); ctx.fillRect(r.x - r.w / 2, y, r.w, 10);
  }
  function drawFish(f, dt) {
    const lo = base() + 50, hi = H - sandH() - 30;
    f.x += f.v * dt * 0.06; if (f.x > W + 50) f.x = -50; if (f.x < -50) f.x = W + 50;
    const y = lo + (hi - lo) * f.f + Math.sin(t * 1.5 + f.ph) * 8, dir = f.v > 0 ? 1 : -1, s = f.s * 15;
    ctx.save(); ctx.translate(f.x, y); ctx.scale(dir, 1);
    const w = Math.sin(t * 9 + f.ph) * s * 0.3;
    ctx.fillStyle = "hsl(" + f.hue + " 80% 56%)";
    ctx.beginPath(); ctx.moveTo(-s * 0.8, 0); ctx.lineTo(-s * 1.7, -s * 0.7 + w); ctx.lineTo(-s * 1.7, s * 0.7 + w); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, s, s * (f.stripe ? 0.8 : 0.52), 0, 0, 7); ctx.fill();
    if (f.stripe) { ctx.save(); ctx.clip(); ctx.fillStyle = "rgba(255,255,255,.75)"; for (let i = -1; i <= 1; i++) ctx.fillRect(i * s * 0.5 - s * 0.1, -s, s * 0.22, s * 2); ctx.restore(); }
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(s * 0.5, -s * 0.12, s * 0.15, 0, 7); ctx.fill();
    ctx.fillStyle = "#0a2230"; ctx.beginPath(); ctx.arc(s * 0.54, -s * 0.12, s * 0.07, 0, 7); ctx.fill();
    ctx.restore();
  }
  function drawCrab(dt) {
    crab.x += crab.v * dt * 0.06; if (crab.x > W * 0.45 || crab.x < W * 0.1) crab.v *= -1;
    const y = H - sandH() * 0.78, s = Math.max(0.9, W / 1000), l = Math.sin(t * 8) * 3;
    ctx.save(); ctx.translate(crab.x, y); ctx.scale(s, s);
    ctx.strokeStyle = "#b5472a"; ctx.lineWidth = 3; ctx.lineCap = "round";
    for (let i = -1; i <= 1; i += 2) for (let j = 0; j < 3; j++) { ctx.beginPath(); ctx.moveTo(i * 14, 4); ctx.lineTo(i * (26 + j * 4), 10 + (j % 2 ? l : -l)); ctx.stroke(); }
    ctx.fillStyle = "#e0693f"; ctx.beginPath(); ctx.ellipse(0, 0, 24, 15, 0, 0, 7); ctx.fill();
    for (let i = -1; i <= 1; i += 2) { ctx.beginPath(); ctx.arc(i * 28, -14 + l, 8, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(i * 7, -15, 2.6, 0, 7); ctx.fillStyle = "#fff"; ctx.fill(); ctx.fillStyle = "#e0693f"; }
    ctx.restore();
  }

  // ---- night sky: a shaded 3D moon, twinkling stars and soft clouds lit from the moon ----
  function layer(w, h) { const c = document.createElement("canvas"), x = c.getContext("2d"); c.width = w * dpr; c.height = h * dpr; x.scale(dpr, dpr); return { c, x }; }
  function cloudSprite(w, h) {
    const pad = 30, L = layer(w + pad * 2, h + pad * 2), x = L.x, n = 8;
    const puffs = Array.from({ length: n }, (_, i) => { const k = Math.sin((Math.PI * i) / (n - 1)); return { px: pad + w * (0.1 + 0.8 * i / (n - 1)), py: pad + h * (0.68 - 0.32 * k) + rnd(-4, 4), pr: h * (0.28 + 0.26 * k) * rnd(0.85, 1.1) }; });
    puffs.forEach((p) => { // dark underside first
      const g = x.createRadialGradient(p.px, p.py + p.pr * 0.35, 0, p.px, p.py + p.pr * 0.35, p.pr * 1.1);
      g.addColorStop(0, "rgba(40,50,105,.35)"); g.addColorStop(1, "rgba(40,50,105,0)"); x.fillStyle = g; x.fillRect(p.px - p.pr * 1.2, p.py - p.pr, p.pr * 2.4, p.pr * 2.6);
    });
    puffs.forEach((p) => { // moonlit top, the light comes from the upper right
      const g = x.createRadialGradient(p.px + p.pr * 0.3, p.py - p.pr * 0.35, p.pr * 0.05, p.px, p.py, p.pr);
      g.addColorStop(0, "rgba(232,238,255,.62)"); g.addColorStop(0.55, "rgba(150,165,225,.34)"); g.addColorStop(1, "rgba(80,95,160,0)");
      x.fillStyle = g; x.beginPath(); x.arc(p.px, p.py, p.pr, 0, 7); x.fill();
    });
    return { c: L.c, w: w + pad * 2, h: h + pad * 2 };
  }
  function buildSky() {
    const R = Math.max(46, Math.min(84, W * 0.055)); sky.R = R; sky.mx = W * 0.82; sky.my = Math.max(R + 26, H * 0.2);
    const G = R * 3.4, box = Math.ceil(G * 2), L = layer(box, box), x = L.x, cx = box / 2, cy = box / 2;
    let g = x.createRadialGradient(cx, cy, R * 0.8, cx, cy, G); // soft halo
    g.addColorStop(0, "rgba(190,205,255,.30)"); g.addColorStop(0.35, "rgba(140,160,255,.11)"); g.addColorStop(1, "rgba(140,160,255,0)"); x.fillStyle = g; x.fillRect(0, 0, box, box);
    x.save(); x.beginPath(); x.arc(cx, cy, R, 0, 7); x.clip();
    g = x.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R * 1.05); // sphere shading
    g.addColorStop(0, "#fffdf2"); g.addColorStop(0.55, "#e8eaf4"); g.addColorStop(0.85, "#b2bbd8"); g.addColorStop(1, "#7885ae"); x.fillStyle = g; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    [[-0.3, -0.1, 0.3, 0.16], [0.25, 0.2, 0.26, 0.14], [0.05, -0.45, 0.18, 0.1], [-0.35, 0.35, 0.2, 0.12], [0.4, -0.25, 0.14, 0.1], [-0.05, 0.1, 0.12, 0.09]].forEach((m) => { // maria and craters
      const gg = x.createRadialGradient(cx + m[0] * R, cy + m[1] * R, 0, cx + m[0] * R, cy + m[1] * R, m[2] * R);
      gg.addColorStop(0, "rgba(95,105,150," + m[3] * 1.8 + ")"); gg.addColorStop(1, "rgba(95,105,150,0)"); x.fillStyle = gg; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    });
    g = x.createRadialGradient(cx - R * 0.4, cy - R * 0.4, R * 0.6, cx - R * 0.4, cy - R * 0.4, R * 1.6); // night side gives it volume
    g.addColorStop(0, "rgba(20,28,70,0)"); g.addColorStop(1, "rgba(20,28,70,.55)"); x.fillStyle = g; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    x.restore(); x.strokeStyle = "rgba(235,240,255,.45)"; x.lineWidth = 1.5; x.beginPath(); x.arc(cx, cy, R - 0.75, 0, 7); x.stroke();
    sky.moon = { c: L.c, box };
    sky.stars = [];
    for (let i = 0, n = Math.round((W * H) / 5200); i < n; i++) {
      const s = { x: rnd(0, W), y: rnd(0, H * 0.8), r: rnd(0.4, 1.5), ph: rnd(0, 6.3), sp: rnd(0.6, 2.2), d: rnd(0.2, 1), cross: Math.random() < 0.08, col: Math.random() < 0.2 ? "255,228,176" : "222,232,255" };
      if (Math.hypot(s.x - sky.mx, s.y - sky.my) > R * 1.5) sky.stars.push(s);
    }
    sky.clouds = Array.from({ length: 6 }, (_, i) => { const w = rnd(220, 420), h = rnd(80, 140), z = i < 3 ? rnd(0.2, 0.5) : rnd(0.6, 1); // first three sit behind the moon, the rest pass in front
      return { s: cloudSprite(w, h), x: rnd(-w, W), y: rnd(0.04, 0.34) * H, v: rnd(2, 6) * (0.6 + z), a: i < 3 ? rnd(0.45, 0.7) : rnd(0.3, 0.5), z }; });
    sky.shoot = null; sky.next = 4;
    sky.sunR = R * 1.1; sky.sun = sunSprite(sky.sunR);
    sky.dclouds = Array.from({ length: 7 }, (_, i) => { const w = rnd(260, 480), h = rnd(100, 170), z = i < 3 ? rnd(0.2, 0.5) : rnd(0.6, 1);
      return { s: dayCloudSprite(w, h), x: rnd(-w, W), y: rnd(0.04, 0.34) * H, v: rnd(3, 8) * (0.6 + z), a: i < 3 ? 0.85 : 0.96, z }; });
    sky.birds = Array.from({ length: 4 }, () => ({ x: rnd(0, W), y: rnd(0.1, 0.36) * H, v: rnd(22, 34), s: rnd(7, 12), ph: rnd(0, 6) }));
  }
  // ---- morning sky: a shaded 3D sun, puffy lit clouds and a few birds ----
  function sunSprite(R) {
    const G = R * 4, box = Math.ceil(G * 2), L = layer(box, box), x = L.x, cx = box / 2, cy = box / 2;
    let g = x.createRadialGradient(cx, cy, R * 0.7, cx, cy, G); // warm halo
    g.addColorStop(0, "rgba(255,236,160,.55)"); g.addColorStop(0.3, "rgba(255,214,120,.22)"); g.addColorStop(1, "rgba(255,214,120,0)");
    x.fillStyle = g; x.fillRect(0, 0, box, box);
    x.save(); x.beginPath(); x.arc(cx, cy, R, 0, 7); x.clip();
    g = x.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.05, cx, cy, R * 1.05); // sphere shading
    g.addColorStop(0, "#fffef0"); g.addColorStop(0.35, "#ffeb8a"); g.addColorStop(0.75, "#ffc233"); g.addColorStop(1, "#f58a1f");
    x.fillStyle = g; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    [[0.3, 0.2, 0.3], [-0.2, 0.45, 0.22], [0.1, -0.4, 0.18]].forEach((m) => { // soft warm patches on the surface
      const gg = x.createRadialGradient(cx + m[0] * R, cy + m[1] * R, 0, cx + m[0] * R, cy + m[1] * R, m[2] * R);
      gg.addColorStop(0, "rgba(255,150,40,.22)"); gg.addColorStop(1, "rgba(255,150,40,0)"); x.fillStyle = gg; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    });
    g = x.createRadialGradient(cx - R * 0.4, cy - R * 0.4, R * 0.7, cx - R * 0.4, cy - R * 0.4, R * 1.7); // far edge turns a deeper orange, which gives volume
    g.addColorStop(0, "rgba(220,90,10,0)"); g.addColorStop(1, "rgba(220,90,10,.4)"); x.fillStyle = g; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    x.restore();
    return { c: L.c, box };
  }
  function dayCloudSprite(w, h) {
    const pad = 30, L = layer(w + pad * 2, h + pad * 2), x = L.x, n = 9;
    const puffs = Array.from({ length: n }, (_, i) => { const k = Math.sin((Math.PI * i) / (n - 1)); return { px: pad + w * (0.1 + 0.8 * i / (n - 1)), py: pad + h * (0.7 - 0.34 * k) + rnd(-4, 4), pr: h * (0.3 + 0.27 * k) * rnd(0.85, 1.1) }; });
    puffs.forEach((p) => { // every puff is a little sphere lit from the sun in the upper right
      const g = x.createRadialGradient(p.px + p.pr * 0.3, p.py - p.pr * 0.4, p.pr * 0.05, p.px, p.py, p.pr);
      g.addColorStop(0, "#ffffff"); g.addColorStop(0.65, "#f1f6ff"); g.addColorStop(0.93, "#cfdff5"); g.addColorStop(1, "rgba(207,223,245,0)");
      x.fillStyle = g; x.beginPath(); x.arc(p.px, p.py, p.pr, 0, 7); x.fill();
    });
    x.globalCompositeOperation = "source-atop"; // flat blue-grey underside, only where the cloud is
    const sg = x.createLinearGradient(0, pad + h * 0.35, 0, pad + h * 0.95); sg.addColorStop(0, "rgba(140,170,220,0)"); sg.addColorStop(1, "rgba(120,150,208,.55)");
    x.fillStyle = sg; x.fillRect(0, 0, w + pad * 2, h + pad * 2); x.globalCompositeOperation = "source-over";
    return { c: L.c, w: w + pad * 2, h: h + pad * 2 };
  }
  function drawDay(dt, bl) {
    const e = eDay, k = Math.min(0.98, bl / H), R = sky.sunR;
    ctx.save(); ctx.globalAlpha = e;
    const sg = ctx.createLinearGradient(0, 0, 0, H); // blue sky, paler at the horizon, then bright water-blue underneath
    sg.addColorStop(0, "#2a6bd0"); sg.addColorStop(k * 0.55, "#62aaf0"); sg.addColorStop(k, "#c4e8fb"); sg.addColorStop(1, "#8ccbe8");
    ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H); ctx.restore();
    const gl = Math.sin(Math.PI * e); // sunrise colours while the change is happening
    if (gl > 0.02) {
      const rg = ctx.createRadialGradient(sky.mx, bl, 0, sky.mx, bl, W * 0.7);
      rg.addColorStop(0, "rgba(255,170,90," + (0.5 * gl).toFixed(3) + ")"); rg.addColorStop(0.5, "rgba(255,120,130," + (0.18 * gl).toFixed(3) + ")"); rg.addColorStop(1, "rgba(255,120,130,0)");
      ctx.fillStyle = rg; ctx.fillRect(0, 0, W, bl);
    }
    sky.dclouds.forEach((c) => { if (!calm) { c.x += (c.v * dt) / 1000; if (c.x > W + 20) c.x = -c.s.w; } });
    const cdraw = (c) => { ctx.globalAlpha = c.a * e; ctx.drawImage(c.s.c, c.x + pm.x * c.z * 26, c.y + pm.y * c.z * 10, c.s.w, c.s.h); ctx.globalAlpha = 1; };
    sky.dclouds.filter((c) => c.z < 0.55).forEach(cdraw); // back clouds
    const sx = sky.mx + pm.x * 10, sy = mixn(bl + R * 2.4, sky.my, e) + pm.y * 5, s = sky.sun;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, bl); ctx.clip(); // the sun rises out of the water line
    ctx.globalAlpha = e;
    ctx.globalCompositeOperation = "lighter"; ctx.save(); ctx.translate(sx, sy);
    const rr2 = ctx.createLinearGradient(R * 1.1, 0, R * 4.6, 0); rr2.addColorStop(0, "rgba(255,238,175,.17)"); rr2.addColorStop(1, "rgba(255,238,175,0)");
    ctx.fillStyle = rr2;
    for (let i = 0; i < 14; i++) { // slowly turning rays
      ctx.save(); ctx.rotate((calm ? 0 : t * 0.05) + (i * Math.PI * 2) / 14); const len = R * (3.4 + (i % 2) * 1.2);
      ctx.beginPath(); ctx.moveTo(R * 1.1, -R * 0.08); ctx.lineTo(len, 0); ctx.lineTo(R * 1.1, R * 0.08); ctx.fill(); ctx.restore();
    }
    ctx.restore(); ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(s.c, sx - s.box / 2, sy - s.box / 2, s.box, s.box);
    ctx.restore();
    sky.dclouds.filter((c) => c.z >= 0.55).forEach(cdraw); // front clouds drift across the sun
    if (e > 0.05) { // birds
      ctx.strokeStyle = "rgba(30,50,90," + (0.6 * e).toFixed(2) + ")"; ctx.lineWidth = 1.6; ctx.lineCap = "round";
      sky.birds.forEach((b) => {
        if (!calm) { b.x += (b.v * dt) / 1000; if (b.x > W + 20) b.x = -20; }
        const w = calm ? 0.2 : Math.sin(t * 6 + b.ph) * 0.45, y = b.y + (calm ? 0 : Math.sin(t * 0.8 + b.ph) * 6);
        ctx.beginPath(); ctx.moveTo(b.x - b.s, y + w * b.s); ctx.quadraticCurveTo(b.x - b.s * 0.45, y - b.s * 0.45 + w * b.s * 0.5, b.x, y);
        ctx.quadraticCurveTo(b.x + b.s * 0.45, y - b.s * 0.45 + w * b.s * 0.5, b.x + b.s, y + w * b.s); ctx.stroke();
      });
    }
  }

  function drawSky(dt, bl) {
    pm.x += (pm.tx - pm.x) * 0.05; pm.y += (pm.ty - pm.y) * 0.05;
    if (eDay > 0.003) drawDay(dt, bl);
    const na = 1 - eDay; if (na < 0.003) return; // fully morning: no night sky to draw
    ctx.save(); ctx.globalAlpha = na;
    const hg = ctx.createLinearGradient(0, 0, 0, bl); hg.addColorStop(0, "rgba(20,30,80,0)"); hg.addColorStop(1, "rgba(70,100,185,.24)"); // glow near the horizon
    ctx.fillStyle = hg; ctx.fillRect(0, 0, W, bl);
    for (const s of sky.stars) {
      if (s.y > bl - 6) continue;
      const a = calm ? 0.75 : 0.4 + 0.55 * Math.abs(Math.sin(t * s.sp + s.ph)), x = s.x + pm.x * s.d * 14, y = s.y + pm.y * s.d * 8;
      ctx.fillStyle = "rgba(" + s.col + "," + a.toFixed(2) + ")"; ctx.beginPath(); ctx.arc(x, y, s.r, 0, 7); ctx.fill();
      if (s.cross) { ctx.strokeStyle = "rgba(" + s.col + "," + (a * 0.6).toFixed(2) + ")"; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x - s.r * 5, y); ctx.lineTo(x + s.r * 5, y); ctx.moveTo(x, y - s.r * 5); ctx.lineTo(x, y + s.r * 5); ctx.stroke(); }
    }
    if (!calm) { // now and then a shooting star
      if (!sky.shoot && t > sky.next) { sky.shoot = { x: rnd(0.1, 0.6) * W, y: rnd(0.05, 0.25) * H, vx: rnd(520, 720), vy: rnd(180, 260), life: 0 }; }
      const sh = sky.shoot;
      if (sh) {
        sh.life += dt / 1000; sh.x += (sh.vx * dt) / 1000; sh.y += (sh.vy * dt) / 1000;
        const k = Math.max(0, 1 - sh.life / 0.9), lg = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * 0.2, sh.y - sh.vy * 0.2);
        lg.addColorStop(0, "rgba(255,255,255," + k + ")"); lg.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = lg; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(sh.x - sh.vx * 0.2, sh.y - sh.vy * 0.2); ctx.stroke();
        if (sh.life > 0.9) { sky.shoot = null; sky.next = t + rnd(8, 15); }
      }
    }
    const mdraw = (c) => { ctx.globalAlpha = c.a * na; ctx.drawImage(c.s.c, c.x + pm.x * c.z * 26, c.y + pm.y * c.z * 10, c.s.w, c.s.h); ctx.globalAlpha = na; };
    sky.clouds.forEach((c) => { if (!calm) { c.x += (c.v * dt) / 1000; if (c.x > W + 20) c.x = -c.s.w; } });
    sky.clouds.filter((c) => c.z < 0.55).forEach(mdraw); // back clouds
    const m = sky.moon, pulse = calm ? 1 : 0.94 + 0.06 * Math.sin(t * 0.8), my = sky.my + eDay * (bl - sky.my + sky.R * 3.2); // the moon sinks into the water line as morning comes
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, bl); ctx.clip();
    ctx.globalAlpha = pulse * na; ctx.drawImage(m.c, sky.mx + pm.x * 10 - m.box / 2, my + pm.y * 5 - m.box / 2, m.box, m.box);
    ctx.restore();
    sky.clouds.filter((c) => c.z >= 0.55).forEach(mdraw); // front clouds drift across the moon
    ctx.restore();
  }

  // ---- the pull-string: a beaded lamp chain hanging from the top of the scene ----
  function stepCord() {
    if (!cord.drag) { cord.v += -0.12 * cord.y - 0.1 * cord.v; cord.y = Math.max(-16, cord.y + cord.v); }
    if (calm) { cord.sx = 0; return; }
    cord.sv += -0.02 * cord.sx - 0.03 * cord.sv + Math.sin(t * 1.3) * 0.004; cord.sx += cord.sv;
  }
  function drawCord() {
    const cx = W < 700 ? W - 26 : W - 56, len = Math.max(80, Math.min(130, H * 0.16)) + cord.y, bx = cx + cord.sx, by = 9 + len;
    const cg = ctx.createLinearGradient(cx - 12, 0, cx + 12, 0); cg.addColorStop(0, "#4d5578"); cg.addColorStop(0.5, "#cdd4ee"); cg.addColorStop(1, "#4d5578");
    ctx.fillStyle = cg; ctx.beginPath(); ctx.moveTo(cx - 12, 0); ctx.lineTo(cx + 12, 0); ctx.lineTo(cx + 8, 9); ctx.lineTo(cx - 8, 9); ctx.closePath(); ctx.fill(); // ceiling cap
    ctx.beginPath(); ctx.moveTo(cx, 9); ctx.quadraticCurveTo(cx, 9 + len / 2, bx, by); ctx.strokeStyle = "rgba(70,50,20,.55)"; ctx.lineWidth = 1; ctx.stroke();
    const n = Math.max(2, Math.floor(len / 7));
    for (let i = 0; i < n; i++) { // beads
      const u = (i + 0.5) / n, x = cx + cord.sx * u * u, y = 9 + len * u;
      ctx.fillStyle = "#d8bf84"; ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fill(); ctx.strokeStyle = "rgba(60,40,10,.45)"; ctx.lineWidth = 0.8; ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.beginPath(); ctx.arc(x - 0.7, y - 0.7, 0.9, 0, 7); ctx.fill();
    }
    ctx.fillStyle = "#b99443"; ctx.fillRect(bx - 2.5, by - 3, 5, 7); // connector
    const g = ctx.createRadialGradient(bx - 3.5, by + 5, 1, bx, by + 9, 12); g.addColorStop(0, "#fff4cf"); g.addColorStop(0.5, "#e2b546"); g.addColorStop(1, "#8a6118");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bx, by + 9, 11, 0, 7); ctx.fill(); ctx.strokeStyle = "rgba(60,40,10,.4)"; ctx.lineWidth = 1; ctx.stroke();
    if (pull) pull.style.transform = "translate(" + (bx - 22).toFixed(1) + "px," + (by + 9 - 22).toFixed(1) + "px)"; // the real button follows the ball
  }

  function draw(dt) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const bl = base(), sh = sandH();
    drawSky(dt, bl); drawCord();
    const sg = ctx.createLinearGradient(0, H - sh, 0, H); sg.addColorStop(0, "#cdb98d"); sg.addColorStop(1, "#85734f"); // sand sits behind everything
    ctx.fillStyle = sg; ctx.fillRect(0, H - sh + 10, W, sh);
    rocks.forEach(rock); weeds.forEach(weed); drawCrab(dt); fish.forEach((f) => drawFish(f, dt));
    for (const b of things) {
      ctx.save(); ctx.translate(b.position.x, b.position.y); ctx.rotate(b.angle);
      if (b.chip) { if (eDay > 0.01) { rr(ctx, b.cw, b.chh, b.cr); ctx.fillStyle = "rgba(16,44,104," + (0.5 * eDay).toFixed(2) + ")"; ctx.fill(); } /* darker glass so the white text reads on the pale sky */ ctx.drawImage(b.chip.c, -b.chip.w / 2, -b.chip.h / 2, b.chip.w, b.chip.h); }
      else { const s = sprites[b.ch]; ctx.drawImage(s.c, b.off.x - s.box / 2 + s.ox, b.off.y - s.box / 2 + s.oy, s.box, s.box); }
      ctx.restore();
    }
    // water overlay: tints everything beneath the surface
    ctx.beginPath(); ctx.moveTo(0, H);
    for (let i = 0; i < COLS; i++) ctx.lineTo((i / (COLS - 1)) * W, bl + hgt[i]);
    ctx.lineTo(W, H); ctx.closePath();
    const g = ctx.createLinearGradient(0, bl - 20, 0, H), E = eDay, L = (p, q) => mixn(p, q, E).toFixed(2); // the water turns brighter in daylight
    g.addColorStop(0, "rgba(" + L(120, 160) + "," + L(225, 245) + "," + L(228, 245) + "," + L(0.3, 0.32) + ")");
    g.addColorStop(0.45, "rgba(" + L(22, 40) + "," + L(120, 175) + "," + L(128, 195) + "," + L(0.42, 0.4) + ")");
    g.addColorStop(1, "rgba(" + L(4, 12) + "," + L(56, 100) + "," + L(76, 140) + "," + L(0.58, 0.5) + ")");
    ctx.fillStyle = g; ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < COLS; i++) { const x = (i / (COLS - 1)) * W, y = bl + hgt[i]; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.strokeStyle = "rgba(230,252,255,.85)"; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.globalCompositeOperation = "lighter"; // light rays from the surface
    for (let k = 0; k < 5; k++) {
      const x0 = W * (0.08 + 0.2 * k) + Math.sin(t * 0.3 + k) * 30, rg = ctx.createLinearGradient(0, bl, 0, H);
      rg.addColorStop(0, "rgba(190,255,250," + (0.09 + 0.08 * eDay).toFixed(3) + ")"); rg.addColorStop(1, "rgba(190,255,250,0)");
      ctx.fillStyle = rg; ctx.beginPath(); ctx.moveTo(x0, bl); ctx.lineTo(x0 + 50, bl); ctx.lineTo(x0 + 170, H); ctx.lineTo(x0 + 20, H); ctx.fill();
    }
    if (!calm) for (let k = 0; k < 3; k++) { // slow caustic lines
      ctx.beginPath();
      for (let x = 0; x <= W; x += 24) { const y = bl + 40 + k * 55 + Math.sin(x * 0.012 + t * 0.9 + k * 2) * 10; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.strokeStyle = "rgba(200,245,255," + (0.07 + 0.06 * eDay).toFixed(3) + ")"; ctx.lineWidth = 3; ctx.stroke();
    }
    for (let i = 0; i < 14; i++) { // the moon (or sun) reflection shimmers on the surface
      const y = bl + 8 + i * 15 + hgt[Math.round(((sky.mx) / W) * (COLS - 1))] * 0.3, w = (34 + i * 7) * (1 + (calm ? 0 : Math.sin(t * 2 + i) * 0.25));
      const rx = sky.mx + pm.x * 10 - w / 2;
      ctx.fillStyle = "rgba(255,248,215," + ((0.2 - i * 0.013) * (1 - eDay)).toFixed(3) + ")"; ctx.fillRect(rx, y, w, 3);
      if (eDay > 0.01) { ctx.fillStyle = "rgba(255,244,205," + ((0.34 - i * 0.021) * eDay).toFixed(3) + ")"; ctx.fillRect(rx, y, w, 3); } // sun glitter by day
    }
    ctx.globalCompositeOperation = "source-over";
    for (let i = bubs.length - 1; i >= 0; i--) {
      const b = bubs[i]; b.y -= b.v; b.x += Math.sin(t * 3 + b.ph) * 0.3;
      if (b.y < surf(b.x)) { bubs.splice(i, 1); continue; }
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 7); ctx.strokeStyle = "rgba(230,252,255,.7)"; ctx.lineWidth = 1.2; ctx.stroke();
    }
    if (S.bubbles && Math.random() < 0.06) addBubble(rnd(0, W));
  }

  // ---- main loop with a fixed physics step (same speed on 60Hz and 120Hz screens) ----
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!ready) return;
    const dt = Math.min(50, ts - (last || ts)); last = ts; t += dt / 1000; acc += dt;
    const sx = window.screenX, sy = window.screenY; // browser window movement => waves
    if (px !== null && (sx !== px || sy !== py)) slosh(sx - px, sy - py);
    px = sx; py = sy;
    while (acc >= STEP) { sim(); acc -= STEP; }
    day = calm ? dayT : day + Math.sign(dayT - day) * Math.min(Math.abs(dayT - day), dt / 1600); // about 1.6 s from night to morning
    eDay = day * day * (3 - 2 * day);
    draw(dt);
  }

  // ---- grab and toss. A quick tap on a chip follows its link ----
  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener("pointerdown", (e) => {
    const p = pos(e), b = Query.point(things, p)[0]; if (!b) return;
    cv.setPointerCapture(e.pointerId); down = { b, x: p.x, y: p.y, t: performance.now() };
    drag = Constraint.create({ pointA: p, bodyB: b, pointB: { x: p.x - b.position.x, y: p.y - b.position.y }, stiffness: 0.12, damping: 0.08, length: 0 });
    Composite.add(engine.world, drag); cv.style.cursor = "grabbing";
  });
  cv.addEventListener("pointermove", (e) => {
    const p = pos(e);
    if (drag) drag.pointA = p;
    else { const h = Query.point(things, p)[0]; cv.style.cursor = h ? "grab" : "default"; }
    if (!drag && p.y > base() - 10 && Math.abs(e.movementX) > 3) poke(p.x, Math.min(8, Math.abs(e.movementX) * 0.15)); // ripples from the cursor
  });
  const drop = (e) => {
    if (!drag) return;
    const p = pos(e);
    if (e.type === "pointerup" && down && down.b.href && Math.hypot(p.x - down.x, p.y - down.y) < 8 && performance.now() - down.t < 500) { location.href = down.b.href; return; }
    Composite.remove(engine.world, drag); drag = null; down = null; cv.style.cursor = "grab";
  };
  cv.addEventListener("pointerup", drop); cv.addEventListener("pointercancel", drop);
  addEventListener("pointermove", (e) => { if (!calm) { pm.tx = (e.clientX / innerWidth - 0.5) * 2; pm.ty = (e.clientY / innerHeight - 0.5) * 2; } });
  addEventListener("pointermove", (e) => { if (tiltOn && !drag) tt = Math.max(-1, Math.min(1, (e.clientX / innerWidth - 0.5) * 2)); }); // tilt mode follows the pointer

  // ---- controls ----
  const bind = (id, key, fmt) => { const el = $("#" + id), o = $("#o-" + id); el.addEventListener("input", () => { S[key] = key === "level" ? el.value / 100 : +el.value; o.textContent = fmt(+el.value); }); };
  bind("level", "level", (v) => v + "%"); bind("grav", "g", (v) => v.toFixed(1) + "x"); bind("wave", "wave", (v) => v.toFixed(1) + "x");
  const sb = $("#snd"), sbtn = $('[data-act="sound"]');
  function toggleSound() {
    muted = !muted;
    if (!muted) { ensureAudio(); ac.resume(); master.gain.setTargetAtTime(0.6, ac.currentTime, 0.3); }
    else if (master) master.gain.setTargetAtTime(0, ac.currentTime, 0.15);
    sb.setAttribute("aria-pressed", String(!muted)); sb.textContent = muted ? "Unmute the water" : "Mute the water";
    sbtn.setAttribute("aria-pressed", String(!muted)); sbtn.textContent = muted ? "Sound off" : "Sound on";
  }
  sb.addEventListener("click", toggleSound);
  const acts = {
    wave() { for (let j = 0; j < 12; j++) vel[j] -= 14 * Math.max(0.4, S.wave); sound(8); },
    shake() { slosh(60, 0); setTimeout(() => slosh(-80, 0), 180); setTimeout(() => slosh(60, 0), 360); },
    tilt(btn) { tiltOn = !tiltOn; if (!tiltOn) tt = 0; btn.setAttribute("aria-pressed", String(tiltOn)); },
    toss() { const b = things[(Math.random() * 3) | 0]; Body.setVelocity(b, { x: rnd(-5, 5), y: -17 }); Body.setAngularVelocity(b, rnd(-0.2, 0.2)); },
    bubbles(btn) { S.bubbles = !S.bubbles; btn.setAttribute("aria-pressed", String(S.bubbles)); if (!S.bubbles) bubs.length = 0; },
    sound() { toggleSound(); },
    full() { if (document.fullscreenElement) document.exitFullscreen(); else if (main.requestFullscreen) main.requestFullscreen(); },
    reset() { build(false); },
  };
  document.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => acts[b.dataset.act](b)));
  const aq = $("#aqua"), ax = aq.querySelector(".aq-x"), hd = aq.querySelector(".aq-h");
  const fold = (min) => { aq.classList.toggle("min", min); ax.setAttribute("aria-expanded", String(!min)); ax.innerHTML = min ? "+" : "&minus;"; };
  ax.addEventListener("click", () => fold(!aq.classList.contains("min")));
  fold(true); // starts folded so the scene is the first thing visitors see
  if (!S.bubbles) $('[data-act="bubbles"]').setAttribute("aria-pressed", "false");
  hd.addEventListener("pointerdown", (e) => { // the panel can be dragged by its title bar
    if (e.target.closest(".aq-x")) return;
    const r = aq.getBoundingClientRect(), pr = main.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    aq.style.transform = "none"; aq.style.bottom = "auto"; hd.setPointerCapture(e.pointerId);
    const mv = (ev) => { aq.style.left = Math.max(0, Math.min(pr.width - r.width, ev.clientX - ox - pr.left)) + "px"; aq.style.top = Math.max(0, Math.min(pr.height - 40, ev.clientY - oy - pr.top)) + "px"; };
    hd.addEventListener("pointermove", mv); hd.addEventListener("pointerup", () => hd.removeEventListener("pointermove", mv), { once: true });
  });

  // ---- the pull-string button: drag it down and let go, or tap it, or press Enter / Space ----
  const pull = $("#pull");
  function toggleDay() {
    dayT = dayT ? 0 : 1;
    main.classList.toggle("day", dayT === 1); main.classList.add("used");
    pull.setAttribute("aria-pressed", String(dayT === 1));
    cord.sv += rnd(-2, 2); tick();
  }
  if (pull) {
    pull.hidden = false;
    let start = null, moved = false, swallow = false;
    pull.addEventListener("pointerdown", (e) => { e.preventDefault(); pull.setPointerCapture(e.pointerId); start = e.clientY; moved = false; cord.drag = true; });
    pull.addEventListener("pointermove", (e) => {
      if (start === null) return;
      const dy = Math.max(0, e.clientY - start); if (dy > 5) moved = true;
      cord.y = Math.min(120, dy < 70 ? dy : 70 + (dy - 70) * 0.35); cord.v = 0; // stretches, then gets harder to pull
    });
    pull.addEventListener("pointerup", () => {
      if (start === null) return;
      const far = cord.y > 36; start = null; cord.drag = false;
      if (moved) { swallow = true; setTimeout(() => { swallow = false; }, 60); if (far) toggleDay(); }
    });
    pull.addEventListener("pointercancel", () => { start = null; cord.drag = false; });
    pull.addEventListener("click", () => { if (swallow) { swallow = false; return; } cord.v = 7; toggleDay(); }); // tap or keyboard: a quick tug
  }

  // ---- sizing: the scene fills whatever is left under the header ----
  function fit() { main.style.height = (document.fullscreenElement ? innerHeight : Math.max(560, innerHeight - main.offsetTop)) + "px"; }
  function size() {
    fit();
    const r = cv.getBoundingClientRect(); if (!r.width) return;
    if (ready && Math.abs(r.width - W) < 40 && Math.abs(r.height - H) < 80) return;
    W = r.width; H = r.height; dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    build(false); ready = true;
  }
  let rt; const later = () => { clearTimeout(rt); rt = setTimeout(size, 120); };
  new ResizeObserver(later).observe(cv); addEventListener("resize", later); document.addEventListener("fullscreenchange", later);

  // start at once. If the web font is not loaded yet, rebuild sprites and hitboxes when it arrives, keeping everything where it is.
  const fontReady = document.fonts && document.fonts.check(FONT);
  size(); requestAnimationFrame(frame);
  if (document.fonts && !fontReady) document.fonts.load(FONT).then(() => { if (ready) build(true); }, () => {});
})();
