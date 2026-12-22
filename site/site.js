{
  const canvas = document.getElementById('sky'), g = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)');
  const TONES = { cap: '#0b2a1b', cheek: '#fbf8ea', pale: '#fbf8ea', back: '#0f4d31', back2: '#14613d', beak: '#4b5b66', cere: '#ffc92e', eye: '#ffd52e', eye2: '#f2b91c', eye3: '#ffe272', pupil: '#17100a', pupil2: '#33241a', glint: '#ffffff', cover: '#0c3b26', cover2: '#10492f', wing: '#fbf8ea', wing2: '#e6ecd9', long: '#0a2f1f', long2: '#0e3d28', crown: '#d9a441', drop: '#1c4a34', claw: '#1d2a30', band: '#bccbb0', bar: '#1f6443', shaft: '#2a7a54', tip: '#e6ecd9' };
  // Where the falcon is while a section's middle is in the middle of the screen. x and y are parts of the screen,
  // size is a part of its width; `tall` is for phones.
  const SCENES = {
    open: { x: 0.56, y: 0.36, size: 0.225, fold: 0, flap: 0.3, bank: 0.2, pitch: 0.36, yaw: 0.52, tint: 0, sky: '#2fd67c', land: '#1fae62', far: '#28c36f', speed: 0, mark: 0, tall: { x: 0.5, y: 0.31, size: 0.3 } },
    fast: { x: 0.7, y: 0.57, size: 0.2, fold: 0.1, flap: 0.05, bank: 0.12, pitch: 0.06, yaw: 1.05, tint: 0, sky: '#a5efbf', land: '#2fc874', far: '#6fe09b', speed: 1, mark: 0, rise: 0.34, tall: { x: 0.52, y: 0.27, size: 0.27, rise: 0, ride: 1 } },
    quiet: { x: 0.77, y: 0.36, size: 0.175, fold: 0, flap: 0.16, bank: 0.24, pitch: 0.02, yaw: 0.98, tint: 0.62, sky: '#07110c', land: '#0a1811', far: '#0c1d15', speed: 1.6, mark: 0, tall: { x: 0.56, y: 0.16, size: 0.2 } },
    app: { x: 0.8, y: 0.17, size: 0.1, fold: 0.1, flap: 0.5, bank: 0.35, pitch: 0.7, yaw: 0.7, tint: 0, sky: '#e4f0e0', land: '#c4e3c6', far: '#d5ebd3', speed: 2.1, mark: 0, ride: 1, tall: { x: 0.62, y: 0.17, size: 0.18 } },
    missing: { x: 0.85, y: 0.25, size: 0.13, fold: 0.1, flap: 0.45, bank: -0.25, pitch: 0.45, yaw: -0.6, tint: 0, sky: '#8fe8b0', land: '#2fc874', far: '#62da93', speed: 2.5, mark: 0, ride: 1, tall: { x: 0.62, y: 0.15, size: 0.18 } },
    end: { x: 0.5, y: 0.4, size: 0.18, fold: 0, flap: 0.2, bank: 0.2, pitch: -0.45, yaw: 0.9, tint: 0, sky: '#2fd67c', land: '#1fae62', far: '#28c36f', speed: 3, mark: 1, tall: { x: 0.5, y: 0.34, size: 0.26 } },
  };
  // Close up, the falcon is drawn on a canvas of its own, above everything
  const root = document.documentElement, wing = document.getElementById('wing'), f = wing.getContext('2d'), SWAP = 0.43, RANGE = 2.5;
  let pin = 0, sweep = 0, night = false, gone = false, pos = 0;
  const sections = [...document.querySelectorAll('[data-scene]')], mix = (a, b, t) => a + (b - a) * t, ease = (t) => t * t * (3 - 2 * t);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), rgb = (c) => `rgb(${c.map(Math.round)})`;
  const blend = (a, b, t) => { const o = {}; for (const k in a) o[k] = k === 'tall' || k === 'rise' || k === 'ride' ? 0 : typeof a[k] === 'string' ? null : mix(a[k], b[k], t); for (const k of ['sky', 'land', 'far']) { const p = Array.isArray(a[k]) ? a[k] : hex(a[k]), q = Array.isArray(b[k]) ? b[k] : hex(b[k]); o[k] = p.map((v, i) => mix(v, q[i], t)); } return o; };
  let w = 0, h = 0, stops = [], shown = null, seen = 0, seenGoal = 0;

  // The two blades of the mark, cut into slices that its faces can fly to
  const NS = 'http://www.w3.org/2000/svg';
  const cut = (d, n, tone) => {
    const path = document.createElementNS(NS, 'path'); path.setAttribute('d', d);
    const len = path.getTotalLength(), pts = Array.from({ length: 400 }, (_, i) => { const q = path.getPointAtLength((i / 400) * len); return [q.x, q.y]; });
    const c = Math.SQRT1_2, uv = pts.map(([x, y]) => [(x - y) * c, (x + y) * c]), us = uv.map((q) => q[0]), lo = Math.min(...us), hi = Math.max(...us);
    const at = (u) => { const v = []; uv.forEach((a, i) => { const b = uv[(i + 1) % uv.length]; if (a[0] <= u !== b[0] <= u) v.push(mix(a[1], b[1], (u - a[0]) / (b[0] - a[0]))); }); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
    const back = (u, v) => [(u + v) * c - 12.2, (v - u) * c - 11.5];
    return Array.from({ length: n }, (_, i) => { const u0 = mix(lo, hi, Math.max(0.0005, i / n)), u1 = mix(lo, hi, Math.min(0.9995, (i + 1) / n)), a = at(u0), b = at(u1); return { tone, p: [back(u0, a[0]), back(u1, b[0]), back(u1, b[1]), back(u0, a[1])] }; });
  };
  // The logo's shape, with its last sharp bends softened. Only the tail keeps its point.
  const BLADES = [
    ['M4.25 18.75L18.6 4.4C19.2 3.8 20.2 4.22 20.15 5.07L19.45 12.15C19.38 12.88 18.92 13.52 18.25 13.82L8.5 18.17C7.6 18.57 6.9 18.75 5.9 18.75Z', '#04200f'],
    ['M5.95 13.05L12.7 6.3C13.15 5.85 13.92 6.17 13.88 6.81L13.5 10.65C13.45 11.15 13.14 11.58 12.68 11.79L6.05 14.76C5.7 14.92 5.4 14.72 5.4 14.35C5.4 13.8 5.55 13.45 5.95 13.05Z', '#fbf8ea'],
  ];
  const MARK = [...cut(BLADES[0][0], 34, BLADES[0][1]), ...cut(BLADES[1][0], 20, BLADES[1][1])], WHOLE = BLADES.map(([d, tone]) => [new Path2D(d), tone]);

  function measure() {
    const r = Math.min(2, devicePixelRatio || 1); w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * r; canvas.height = h * r; g.setTransform(r, 0, 0, r, 0, 0);
    wing.width = canvas.width; wing.height = canvas.height; f.setTransform(r, 0, 0, r, 0, 0);
    const most = document.documentElement.scrollHeight - innerHeight, fast = document.querySelector('.fast');
    root.classList.toggle('sweeps', !still.matches);
    root.style.setProperty('--pin', `${innerHeight - fast.offsetHeight}px`); pin = fast.parentElement.offsetTop + fast.offsetHeight - innerHeight;
    stops = sections.map((s, i) => {
      const top = s.dataset.scene === 'fast' ? s.parentElement.offsetTop : s.offsetTop, room = s.offsetHeight - innerHeight, name = s.dataset.scene, base = SCENES[name], tall = w < 760 ? base.tall : {};
      // It stays for the length of the section, and moves on between two of them
      const from = i === 0 ? 0 : base.ride ? top : top + Math.min(room * 0.25, innerHeight * 0.2), to = i === sections.length - 1 ? most : top + Math.max(room * (name === 'fast' ? 1 : 0.8), 0);
      return { name, top, from: Math.min(name === 'end' ? most - 40 : from, most), to: Math.min(to, most), v: { ...base, ...tall } };
    });
  }
  function perched() {
    const box = panes.getBoundingClientRect(), img = panes.querySelector('div:not([data-off]) img'), r = Math.min(2, devicePixelRatio || 1), px = Math.max(66, Math.min(128, w * 0.088));
    const edge = box.bottom + scrollY - img.offsetHeight, x = w < 760 ? w * 0.74 : Math.min(w * 0.84, box.right - 1.1 * px), W = Math.round(4.6 * px), H = Math.round(4 * px);
    Object.assign(sit.style, { width: W + 'px', height: H + 'px', left: x - box.left - W / 2 + 'px', bottom: img.offsetHeight - BELOW * px + 'px' }); sit.width = W * r; sit.height = H * r; t.setTransform(r, 0, 0, r, 0, 0);
    // It lands while the window comes up, and leaves before the edge is out at the top
    const land = edge - 0.72 * h, from = edge - Math.max(0.34 * h, 2.3 * px); perch = { px, x, edge, land, leave: { from, to: from + 0.42 * h } };
  }
  function wanted(y) {
    if (!still.matches) {
      const fast = stops.find((s) => s.name === 'fast'), quiet = stops.find((s) => s.name === 'quiet');
      // Out on one side while it's day, and round to its place once it is night
      if (!night && sweep > 0) {
        const v = at(fast, fast.to), u = Math.min(1, sweep / 0.2), out = u * u; v.x += out * 0.8; v.size *= 1 + out * 0.3; v.bank += out * 0.9;
        v.speed = Math.min(y, pin) / Math.max(1, h); v.gone = sweep > 0.2; return v;
      }
      if (night && (sweep < 1 || y < quiet.to)) { const v = at(quiet, quiet.from); v.speed = Math.min(y, quiet.to) / Math.max(1, h); v.gone = sweep < 0.7; if (!v.gone) v.bird = sweep < 1 ? landing(sweep) : hunting(y); return v; }
    }
    let ending = 0, i = stops.findIndex((s) => y <= s.to); if (i < 0) i = stops.length - 1;
    const s = stops[i], before = stops[i - 1]; let v;
    // `rise`: goes up by that part of the screen while the section passes. `ride`: leaves with the page, so it's never behind the text.
    function at(q, y) { const o = blend(q.v, q.v, 0), u = Math.min(1, Math.max(0, (y - q.from) / Math.max(1, q.to - q.from))); o.y -= (q.v.rise ?? 0) * u + (q.v.ride ? Math.min(1.1, Math.max(0, y - q.from) / h) : 0); return o; }
    if (y >= s.from || !before) v = at(s, y); else { const go = (y - before.to) / Math.max(1, s.from - before.to), t = ease(s.name === 'quiet' ? Math.max(0, go * 2.2 - 1.2) : go); if (s.name === 'end') ending = go;
      // Night falls once the big number is gone
      v = blend(at(before, before.to), at(s, s.from), t); }
    if (s.name === 'end' && y >= s.from) ending = 1;
    v.mark = Math.min(1, Math.max(0, (ending - 0.64) / 0.34));
    const quiet = stops.find((s) => s.name === 'quiet');
    if (y > quiet.to) { v.bird = ending > 0 ? climbing(ending) : onward(y); v.gone = !v.bird; }
    v.speed = y / Math.max(1, h); return v;
  }
  // Flat hills, always the same ones, passing below
  function hills(shift, base, tall, step, seed) {
    g.beginPath(); g.moveTo(-step, h);
    const first = Math.floor(shift / step) - 1;
    for (let n = first; (n - first) * step < w + step * 3; n++) { const a = Math.abs(Math.sin(n * 12.9898 + seed) * 43758.5453) % 1; g.lineTo(n * step - shift, base - tall * (0.25 + 0.75 * a)); }
    g.lineTo(w + step, h); g.closePath(); g.fill();
  }
  function draw(v, time) {
    const lit = v.tint * seen, dark = v.tint - lit; // the switch puts the light on
    const day = (c, d) => c.map((x, i) => mix(x, hex(d)[i], v.tint > 0.05 ? seen * Math.min(1, v.tint / 0.62) : 0));
    const sky = day(v.sky, '#2fd67c');
    g.fillStyle = rgb(sky); g.fillRect(0, 0, w, h);
    g.fillStyle = rgb(day(v.far, '#28c36f')); hills((v.speed + drift) * w * 0.16, h * 0.86, h * 0.17, Math.max(120, w * 0.13), 3);
    g.fillStyle = rgb(day(v.land, '#1fae62')); hills((v.speed + drift) * w * 0.42, h * 1.0, h * 0.17, Math.max(90, w * 0.09), 8);
    const k = (w < 760 ? w * 0.62 : Math.min(w * 0.4, h * 0.62)) / 17;
    const strips = v.mark > 0 ? MARK.map((s) => ({ tone: s.tone, p: s.p.map((q) => [w * v.x + q[0] * k, h * v.y + q[1] * k]) })) : null;
    // The slices are straight and cut the curves short: once they have landed, the whole shape takes over
    if (gone) return;
    const whole = Math.min(1, Math.max(0, (v.mark - 0.94) / 0.05));
    if (whole < 1) {
      const o = v.bird ?? { ...v, x: v.x * w, y: v.y * h, px: pxOf(v) };
      if (!o.sits) drawFalcon(g, { ...alive(o, 1 - v.mark), tones: TONES, ground: hexOf(sky), tint: Math.max(0, dark), mark: v.mark, strips });
    }
    if (whole > 0) {
      g.save(); g.globalAlpha = whole; g.translate(w * v.x, h * v.y); g.scale(k, k); g.translate(-12.2, -11.5);
      const [[dark, ink], [light, cream]] = WHOLE;
      g.fillStyle = cream; g.fill(light);
      // Only around the light one, or it would show through while this fades in
      const around = new Path2D(light); around.rect(-20, -20, 70, 70); g.clip(around, 'evenodd');
      g.fillStyle = ink; g.fill(dark);
      g.restore();
    }
  }
  // One circle to its right, as a bird flies it: out on the right, at once back right past your face from right to left,
  // leaning into the turn so that you see it from below, out on the left, and around the text into its place in the night.
  // It's as near when it comes as when it goes: it flies by, it doesn't grow.
  // In the middle of the pass a part of it without a gap, a by b, lies over the whole screen; where that is was measured.
  const COVER = { wide: { yaw: -1.3, bank: 1.25, pitch: -0.2, flap: 0, a: 0.73, b: 0.42, ox: -0.17, oy: -0.06 }, tall: { yaw: -1.57, bank: 0.95, pitch: 0, flap: 0, a: 0.45, b: 0.97, ox: -0.14, oy: -1.32 } };
  const hexOf = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const pxOf = (v) => Math.min(v.size * w, h * 0.36);
  // A smooth way through all of them; it starts and ends at rest only where that is off the screen or its place
  function along(keys, t) {
    t = Math.min(keys.at(-1).t, Math.max(keys[0].t, t));
    const last = keys.length - 1, n = Math.max(0, keys.findIndex((k) => t <= k.t) - 1), a = keys[n], b = keys[n + 1], d = b.t - a.t, u = (t - a.t) / d, o = {};
    const slope = (i, k) => (i === last ? 0 : i === 0 ? (keys[1][k] - keys[0][k]) / (keys[1].t - keys[0].t) : (keys[i + 1][k] - keys[i - 1][k]) / (keys[i + 1].t - keys[i - 1].t));
    for (const k in a) o[k] = (2 * u ** 3 - 3 * u * u + 1) * a[k] + (u ** 3 - 2 * u * u + u) * d * slope(n, k) + (3 * u * u - 2 * u ** 3) * b[k] + (u ** 3 - u * u) * d * slope(n + 1, k);
    return o;
  }
  const IN = 0.2, OUT = SWAP + (SWAP - IN);
  function passing(t) {
    const c = w / h > 0.9 ? COVER.wide : COVER.tall, S = Math.max(w / c.a, h / c.b) * 1.12, x = w / 2 - c.ox * S, u = (t - SWAP) / (OUT - SWAP), rolls = Math.max(0, -u - 0.08); // it rolls into the turn, so that its face comes first
    return { x: x - u * (x + 1.35 * S), y: h / 2 - c.oy * S, size: S, yaw: c.yaw, bank: c.bank + Math.max(0, u) * 0.12 - rolls * 0.75, pitch: c.pitch + rolls * 0.5, flap: c.flap + u * u * 0.18 };
  }
  // --- What makes it live ---
  // Where it is follows from the page alone. Its wings don't: they beat in runs, with a glide between, as a falcon's do,
  // and harder when it is hurried. `work` says how much of that a place asks for.
  let phase = 0, power = 0, clock = 0, drift = 0, rest = 0, hurry = 0, hop = 0;
  const life = (dt, v, moved) => {
    if (still.matches) { rest = v.bird?.sits ? 1 : 0; return; }
    const o = v.bird ?? {}, run = Math.sin(clock * 0.0011) > -0.35 ? 1 : 0;
    clock += dt; hurry = mix(hurry, Math.min(1, (Math.abs(moved) / dt) * 0.5), 1 - Math.exp(-dt / 180)); hop = Math.max(0, hop - dt / 620);
    const want = o.sits ? (hop > 0 ? 1 : 0) : Math.max(o.work ?? 0.3 + 0.7 * run, hurry * 0.9) * (o.lazy ? 0.35 + 0.65 * Math.max(seenGoal, run) : 1);
    power = mix(power, want, 1 - Math.exp(-dt / 170)); phase += dt * (0.0098 + 0.0042 * power);
    rest = mix(rest, o.sits && hop <= 0 ? 1 : 0, 1 - Math.exp(-dt / 130));
    // While it flies the land goes by, also when nobody scrolls. When it sits, that rests too
    drift += (dt / 1000) * 0.085 * (v.gone || o.sits ? 0 : o.wind ?? 1) * (1 - v.mark);
  };
  // The arm leads and the hand follows; on the way up the hand is drawn in, on the way down the feathers bend; and each beat lifts the body
  function alive(o, much = 1) {
    const a = phase + 0.25 * Math.sin(phase), p = power * much, c = Math.cos(a), flap = o.flap ?? 0.16, sway = still.matches ? 0 : Math.sin(clock / 900) * much;
    return { x: o.x, y: o.y + o.px * (0.07 * p * c + 0.02 * sway), size: o.px, pose: {
      fold: o.fold ?? 0, bank: o.bank + 0.03 * sway, pitch: o.pitch - 0.05 * p * Math.sin(a), yaw: o.yaw,
      flap: flap + p * (0.05 + 0.85 * c), hand: flap + p * (0.05 + 1.1 * Math.cos(a - 0.75)) - 0.05 * sway, tuck: 0.5 * p * Math.max(0, -Math.sin(a - 0.3)), flex: 0.16 * p * Math.sin(a),
      brake: o.brake ?? 0, nod: o.nod ?? 0, look: o.look ?? 0, legs: o.legs > 0.02 ? o.legs : 0, rest: o.rest ?? 0 } };
  }
  // Round to its place at night: in on the left, on over the words, always the way it looks
  function landing(t) {
    const q = stops.find((s) => s.name === 'quiet').v, end = pxOf(q), high = w < 760 ? 0.45 : 1;
    return along([
      { t: 0.7, x: -1.6 * end, y: 0.1 * high * h, px: end * 0.5, yaw: 1.2, bank: 0.1, pitch: 0.12, flap: 0.16, work: 1 },
      { t: 0.84, x: 0.36 * w, y: 0.15 * high * h, px: end * 0.62, yaw: 1.15, bank: 0.2, pitch: 0.12, flap: 0.16, work: 0.8 },
      { t: 1, x: q.x * w, y: q.y * h, px: end, yaw: q.yaw, bank: q.bank, pitch: q.pitch, flap: q.flap, work: 0.6 },
    ], t);
  }
  // Over the sleeping land it glides much and beats little, until somebody puts the light on
  function hunting(y) {
    const s = stops.find((s) => s.name === 'quiet'), q = s.v, u = ease(Math.min(1, Math.max(0, (y - (pin + h * RANGE)) / Math.max(1, s.to - pin - h * RANGE))));
    return { x: q.x * w, y: (q.y - (w < 760 ? 0.02 : 0.08) * u) * h, px: pxOf(q), yaw: q.yaw, bank: q.bank - 0.1 * u, pitch: q.pitch - 0.1 * Math.sin(u * Math.PI), flap: q.flap, lazy: true };
  }
  // Where it stands: on the upper edge of Lanner's window. FOOT: from its middle down to its toes, in its own size
  const FOOT = { x: -0.09, y: 0.6 }, SITS = { yaw: -1.15, bank: 0, pitch: -0.95, nod: 0.85, legs: 1 };
  let perch = null;
  const smooth = (a, b, v) => ease(Math.min(1, Math.max(0, (v - a) / (b - a))));
  function onward(y) {
    const quiet = stops.find((s) => s.name === 'quiet'), missing = stops.find((s) => s.name === 'missing'), from = quiet.to, { px, x, edge, land, leave } = perch, start = hunting(from), out = mix(from, land, 0.42), back = mix(from, land, 0.52), top = (at) => edge - at;
    if (y < out) return along([ // on, and out on the right
      { ...start, t: from, lazy: 0, work: 0.5 }, { ...start, t: mix(from, out, 0.5), x: start.x + 0.1 * w, y: start.y - 0.05 * h, yaw: 1.12, bank: 0.3, pitch: -0.18, lazy: 0, work: 0.9 },
      { ...start, t: out, x: w + 1.5 * start.px, y: start.y - 0.02 * h, yaw: 1.3, bank: 0.35, pitch: 0, lazy: 0, work: 1 }], y);
    if (y < back) return null;
    if (y < land) { // Back from there, low, and up to the edge with open wings and its feet first
      const o = along([
        { t: back, x: w + 1.8 * px, y: 0.24 * h - top(back), px, yaw: -1.3, bank: -0.25, pitch: 0.1, flap: 0.16, nod: 0, legs: 0, brake: 0, work: 0.7 },
        { t: mix(back, land, 0.45), x: mix(x, w, 0.75), y: 0.42 * h - top(mix(back, land, 0.45)), px, yaw: -1.2, bank: -0.2, pitch: 0.3, flap: 0.16, nod: -0.05, legs: 0, brake: 0, work: 0.25 },
        { t: mix(back, land, 0.78), x: mix(x, w, 0.3), y: 0.02 * h - px * 0.5, px, yaw: -1.12, bank: -0.08, pitch: -0.35, flap: 0.3, nod: 0.3, legs: 0.5, brake: 0.6, work: 0.8 },
        { t: land, x: x - FOOT.x * px, y: -FOOT.y * px, px, ...SITS, flap: 0.45, brake: 1, work: 1 }], y);
      return { ...o, y: o.y + top(y), wind: 0, rest: 0 };
    }
    if (y <= leave.from) return { sits: true };
    if (y < leave.to) {
      const o = along([
        { t: leave.from, x: x - FOOT.x * px, y: -FOOT.y * px, px, ...SITS, flap: 0.5, brake: 0.3, work: 1 },
        { t: mix(leave.from, leave.to, 0.3), x: x - 0.5 * px, y: -1.15 * px, px, yaw: -1.1, bank: 0, pitch: -0.75, nod: 0.6, legs: 0.7, flap: 0.3, brake: 0.3, work: 1 },
        { t: leave.to, x: x - 0.2 * w, y: -0.42 * h, px, yaw: -1.15, bank: -0.15, pitch: -0.45, nod: 0.25, legs: 0, flap: 0.2, brake: 0, work: 1 }], y);
      return { ...o, y: o.y + top(y), wind: 0, rest: rest * (1 - smooth(leave.from, mix(leave.from, leave.to, 0.3), y)) };
    }
    // Through the empty air above the list of what it can't do, along with the page
    const lane = missing.top + h * (w < 760 ? 0.2 : 0.18), a = lane - 0.98 * h, b = lane - 0.12 * h, u = (y - a) / (b - a), big = px * 1.15;
    if (u <= 0 || u >= 1) return null;
    return { x: mix(-1.7 * big, w + 1.7 * big, u), y: lane - y + Math.sin(u * Math.PI * 2) * 0.03 * h, px: big, yaw: 1.12, bank: 0.2, pitch: 0.12 * Math.cos(u * Math.PI * 2), flap: 0.16, work: 0.8 };
  }
  // The last time it comes from below and climbs, and in that climb it becomes the mark
  function climbing(t) {
    const q = stops.at(-1).v, px = pxOf(q);
    if (t < 0.36) return onward(mix(stops.at(-2).to, stops.at(-1).from, t));
    return along([
      { t: 0.36, x: -1.7 * px, y: 0.66 * h, px: px * 0.7, yaw: 1.15, bank: 0.25, pitch: 0, flap: 0.16, work: 1 },
      { t: 0.54, x: 0.27 * w, y: 0.56 * h, px: px * 0.85, yaw: 1.05, bank: 0.25, pitch: -0.25, flap: 0.16, work: 1 },
      { t: 0.72, x: q.x * w, y: q.y * h, px, yaw: q.yaw, bank: q.bank, pitch: q.pitch, flap: q.flap, work: 1 }], t);
  }

  // Sitting, it has a canvas of its own in the page, behind the window: so it stays on the edge however fast the page goes
  const panes = document.querySelector('.panes'), sit = document.createElement('canvas'), t = sit.getContext('2d'); sit.id = 'sit'; sit.setAttribute('aria-hidden', 'true'); panes.prepend(sit);
  const ASLEEP = { ...TONES, eye: TONES.cap, eye2: TONES.cap, eye3: TONES.cap, pupil: TONES.cap, pupil2: TONES.cap, glint: TONES.cap };
  let turned = 0, goal = 0.7, bow = 0, next = 0, blink = 2500, mouse = null;
  function drawSitting(on, dt) {
    if (sit.hidden !== !on) sit.hidden = !on; if (!on) return;
    const { px } = perch, W = sit.clientWidth, H = sit.clientHeight;
    if (!still.matches) {
      // A bird turns its head in jerks, and then holds it still. Somebody who moves is looked at
      if (mouse && clock - mouse.at < 1600) { const r = sit.getBoundingClientRect(), dx = mouse.x - (r.left + W / 2), dy = mouse.y - (r.top + H * 0.35); goal = Math.max(-0.5, Math.min(1.5, 0.75 + dx / (0.4 * w))); bow = Math.max(-0.25, Math.min(0.45, dy / h)); next = clock + 1500; }
      else if (clock > next) { goal = [0, 0.75, 1.15, -0.35, 0.4][Math.floor(Math.random() * 5)]; bow = [0, 0.12, -0.12, 0.3][Math.floor(Math.random() * 4)]; next = clock + 900 + Math.random() * 2400; }
      if (clock > blink + 130) blink = clock + 1800 + Math.random() * 3600;
      turned = mix(turned, goal, 1 - Math.exp(-dt / 55)); lean = mix(lean, bow, 1 - Math.exp(-dt / 70));
    } else turned = 0.75;
    const jump = Math.sin(Math.min(1, hop) * Math.PI), o = alive({ ...SITS, x: W / 2 - FOOT.x * px, y: H - BELOW * px - FOOT.y * px - jump * 0.42 * px, px, flap: 0.3, brake: -0.8 * rest, rest, look: turned, nod: SITS.nod + lean }, 1 - rest);
    if (rest > 0.5) o.y = H - BELOW * px - FOOT.y * px;
    t.clearRect(0, 0, W, H); drawFalcon(t, { ...o, tones: clock > blink ? ASLEEP : TONES });
  }
  let lean = 0; const BELOW = 0.9;
  function drawClose(t, time) {
    wing.hidden = t <= IN || t >= OUT; if (wing.hidden) return;
    f.clearRect(0, 0, w, h);
    const o = passing(t);
    drawFalcon(f, { x: o.x, y: o.y, size: o.size, tones: TONES, pose: { fold: 0, flap: o.flap, bank: o.bank, pitch: o.pitch, yaw: o.yaw } });
  }
  // How far the page is through the flight, 0 to 1, and where the falcon is then. The empty sky takes little of it
  const WAY = [[0, 0], [0.163, 0.2], [0.19, 0.27], [0.633, 0.66], [1, 1]];
  const flown = (y) => { const p = Math.min(1, Math.max(0, (y - pin) / (h * RANGE))), n = Math.max(1, WAY.findIndex((q) => p <= q[0])), a = WAY[n - 1], b = WAY[n]; return mix(a[1], b[1], (p - a[0]) / (b[0] - a[0])); };
  let last = 0, going = 0, was = 0;
  function frame(time) {
    going = 0; const dt = Math.min(50, time - last || 16); last = time;
    // Everything follows from where the page is, and from nothing else: scrolled fast it flies fast, and back it goes the
    // same way. Only the steps of a mouse wheel are rounded off. A jump to somewhere else is a jump here too
    const off = scrollY - pos; pos = still.matches || !shown || Math.abs(off) < 0.3 || Math.abs(off) > h * 2.5 ? scrollY : pos + off * (1 - Math.exp(-dt / 25));
    const before = sweep; sweep = still.matches ? 0 : flown(pos);
    // However fast, there is one picture with everything covered between day and night
    if (shown && Math.abs(off) <= h * 2.5 && before < SWAP !== sweep < SWAP) sweep = night ? SWAP - 0.001 : SWAP;
    const turned = night !== sweep >= SWAP; night = sweep >= SWAP; if (turned) root.classList.toggle('night', night);
    shown = wanted(still.matches ? scrollY : pos); gone = !!shown.gone;
    seen = mix(seen, seenGoal, still.matches ? 1 : 1 - Math.exp(-dt / 160));
    life(dt, shown, pos - was); was = pos; draw(shown, time); drawSitting(Boolean(shown.bird?.sits), dt); drawClose(still.matches ? 0 : sweep, time); if (!still.matches && !document.hidden) go();
  }
  const go = () => { if (!going) going = requestAnimationFrame(frame); };
  addEventListener('scroll', go, { passive: true }); document.addEventListener('visibilitychange', go);
  const sizes = new ResizeObserver(() => { measure(); perched(); go(); }); sizes.observe(document.body); sizes.observe(canvas); still.addEventListener('change', () => { measure(); perched(); go(); });
  addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY, at: clock }; }, { passive: true });

  const tabs = [...document.querySelectorAll('[role=tab]')];
  const show = (tab) => tabs.forEach((t) => { const on = t === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; document.getElementById(t.getAttribute('aria-controls')).toggleAttribute('data-off', !on); });
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => { if (t.getAttribute('aria-selected') !== 'true' && !still.matches) hop = 1; show(t); });
    t.addEventListener('keydown', (e) => { const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: -1 }[e.key]; if (n === undefined) return; e.preventDefault(); const to = tabs.at(n % tabs.length); show(to); to.focus(); });
  });

  const button = document.getElementById('switch'), she = document.getElementById('she');
  // Reached with the keyboard it may still be day up there: go to where the falcon has landed
  button.addEventListener('focus', () => { if (button.matches(':focus-visible') && scrollY < pin + h * RANGE) requestAnimationFrame(() => document.querySelector('.quiet').scrollIntoView()); });
  button.addEventListener('click', () => {
    const quiet = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', quiet); document.body.classList.toggle('seen', !quiet); seenGoal = quiet ? 0 : 1;
    she.textContent = quiet ? 'Delivered. That’s all she knows.' : 'Read. And now you have to answer.'; go();
  });
  document.documentElement.classList.add('flies');
}
