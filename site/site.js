{
  const canvas = document.getElementById('sky'), g = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)');
  const TONES = { cap: '#0b2a1b', cheek: '#fbf8ea', pale: '#fbf8ea', back: '#0f4d31', back2: '#14613d', beak: '#4b5b66', cere: '#ffc92e', eye: '#ffd52e', eye2: '#f2b91c', eye3: '#ffe272', pupil: '#17100a', pupil2: '#33241a', glint: '#ffffff', cover: '#0c3b26', cover2: '#10492f', wing: '#fbf8ea', wing2: '#e6ecd9', long: '#0a2f1f', long2: '#0e3d28' };
  // Where the falcon is while a section's middle is in the middle of the screen. x and y are parts of the screen,
  // size is a part of its width; `tall` is for phones.
  const SCENES = {
    open: { x: 0.56, y: 0.36, size: 0.225, fold: 0, flap: 0.3, bank: 0.2, pitch: 0.36, yaw: 0.52, tint: 0, sky: '#2fd67c', land: '#1fae62', far: '#28c36f', speed: 0, mark: 0, tall: { x: 0.5, y: 0.31, size: 0.3 } },
    fast: { x: 0.7, y: 0.57, size: 0.2, fold: 0.3, flap: -0.12, bank: -0.12, pitch: 0.3, yaw: 1.02, tint: 0, sky: '#a5efbf', land: '#2fc874', far: '#6fe09b', speed: 1, mark: 0, rise: 0.34, tall: { x: 0.52, y: 0.27, size: 0.27, rise: 0, ride: 1 } },
    quiet: { x: 0.74, y: 0.42, size: 0.25, fold: 0.05, flap: 0.42, bank: -0.3, pitch: 0.5, yaw: -0.5, tint: 0.86, sky: '#07110c', land: '#0a1811', far: '#0c1d15', speed: 1.6, mark: 0, tall: { x: 0.6, y: 0.135, size: 0.24 } },
    app: { x: 0.8, y: 0.17, size: 0.1, fold: 0.1, flap: 0.5, bank: 0.35, pitch: 0.7, yaw: 0.7, tint: 0, sky: '#e4f0e0', land: '#c4e3c6', far: '#d5ebd3', speed: 2.1, mark: 0, ride: 1, tall: { x: 0.62, y: 0.17, size: 0.18 } },
    missing: { x: 0.85, y: 0.25, size: 0.13, fold: 0.1, flap: 0.45, bank: -0.25, pitch: 0.45, yaw: -0.6, tint: 0, sky: '#8fe8b0', land: '#2fc874', far: '#62da93', speed: 2.5, mark: 0, ride: 1, tall: { x: 0.62, y: 0.15, size: 0.18 } },
    end: { x: 0.5, y: 0.4, size: 0.23, fold: 0, flap: 0.2, bank: 0, pitch: 0.9, yaw: 0, tint: 0, sky: '#2fd67c', land: '#1fae62', far: '#28c36f', speed: 3, mark: 1, tall: { x: 0.5, y: 0.34, size: 0.3 } },
  };
  // Close up, the falcon is drawn on a canvas of its own, above everything
  const root = document.documentElement, wing = document.getElementById('wing'), f = wing.getContext('2d'), SWAP = 0.43;
  let pin = 0, sweep = 0, night = false, gone = false, heading = 1;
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
      return { name, from: Math.min(name === 'end' ? most - 40 : from, most), to: Math.min(to, most), v: { ...base, ...tall } };
    });
  }
  function wanted(y) {
    if (!still.matches) {
      const fast = stops.find((s) => s.name === 'fast'), quiet = stops.find((s) => s.name === 'quiet');
      // Out on one side while it's day, and round to its place once it is night
      if (!night && sweep > 0) {
        const v = at(fast, fast.to), u = Math.min(1, sweep / 0.2), out = u * u; v.x += out * 0.8; v.size *= 1 + out * 0.3; v.bank += out * 0.9 * heading;
        if (heading < 0) v.yaw = mix(v.yaw, -1.1, Math.min(1, u * 2.5)); // coming back it faces the way it flies
        v.speed = Math.min(y, pin) / Math.max(1, h); v.gone = sweep > 0.2; return v;
      }
      if (night && (sweep < 1 || y < quiet.to)) { const v = at(quiet, quiet.from); v.speed = Math.min(y, quiet.to) / Math.max(1, h); v.gone = sweep < 0.7; return v; }
    }
    let i = stops.findIndex((s) => y <= s.to); if (i < 0) i = stops.length - 1;
    const s = stops[i], before = stops[i - 1]; let v;
    // `rise`: goes up by that part of the screen while the section passes. `ride`: leaves with the page, so it's never behind the text.
    function at(q, y) { const o = blend(q.v, q.v, 0), u = Math.min(1, Math.max(0, (y - q.from) / Math.max(1, q.to - q.from))); o.y -= (q.v.rise ?? 0) * u + (q.v.ride ? Math.min(1.1, Math.max(0, y - q.from) / h) : 0); return o; }
    if (y >= s.from || !before) v = at(s, y); else { const go = (y - before.to) / Math.max(1, s.from - before.to), t = ease(s.name === 'quiet' ? Math.max(0, go * 2.2 - 1.2) : go);
      // Night falls once the big number is gone
      v = blend(at(before, before.to), at(s, s.from), t); if (s.name === 'end') v.mark = Math.max(0, t * 1.9 - 0.9); }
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
    const day = (c, d) => c.map((x, i) => mix(x, hex(d)[i], v.tint > 0.05 ? seen * Math.min(1, v.tint / 0.86) : 0));
    const sky = day(v.sky, '#2fd67c');
    g.fillStyle = rgb(sky); g.fillRect(0, 0, w, h);
    const idle = still.matches ? 0 : Math.sin(time / 1500), beat = still.matches ? 0 : Math.sin(time / 1100);
    g.fillStyle = rgb(day(v.far, '#28c36f')); hills(v.speed * w * 0.16, h * 0.86, h * 0.17, Math.max(120, w * 0.13), 3);
    g.fillStyle = rgb(day(v.land, '#1fae62')); hills(v.speed * w * 0.42, h * 1.0, h * 0.17, Math.max(90, w * 0.09), 8);
    const calm = 1 - v.mark, size = v.size * w, k = (w < 760 ? w * 0.62 : Math.min(w * 0.4, h * 0.62)) / 17;
    const strips = v.mark > 0 ? MARK.map((s) => ({ tone: s.tone, p: s.p.map((q) => [w * v.x + q[0] * k, h * v.y + q[1] * k]) })) : null;
    const small = Math.min(size, h * 0.36), way = night && sweep < 1 ? landing(sweep) : null;
    if (way && !gone) {
      const calm = Math.max(0, (sweep - 0.85) / 0.15), px = Math.exp(way.s);
      drawFalcon(g, { x: way.x, y: way.y + idle * px * 0.05 * calm, size: px, tones: TONES, ground: hexOf(sky), tint: Math.max(0, dark), pose: { fold: 0, flap: way.flap + beat * 0.07 * calm + beats(time) * (1 - calm), bank: way.bank + idle * 0.035 * calm, pitch: way.pitch, yaw: way.yaw } });
      return;
    }
    // The slices are straight and cut the curves short: once they have landed, the whole shape takes over
    if (gone) return;
    const whole = Math.min(1, Math.max(0, (v.mark - 0.94) / 0.05));
    if (whole < 1) drawFalcon(g, { x: w * v.x, y: h * v.y + idle * small * 0.05 * calm, size: small, tones: TONES, ground: '#' + sky.map((c) => Math.round(c).toString(16).padStart(2, '0')).join(''), tint: Math.max(0, dark), mark: v.mark, strips,
      pose: { fold: v.fold, flap: v.flap + beat * 0.07 * calm, bank: v.bank + idle * 0.035 * calm, pitch: v.pitch, yaw: v.yaw } });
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
    const c = w / h > 0.9 ? COVER.wide : COVER.tall, S = Math.max(w / c.a, h / c.b) * 1.12, x = w / 2 - c.ox * S, u = (heading * (t - SWAP)) / (OUT - SWAP), rolls = Math.max(0, -u - 0.08); // it rolls into the turn, so that its face comes first
    const o = { x: x - u * (x + 1.35 * S), y: h / 2 - c.oy * S, size: S, yaw: c.yaw, bank: c.bank + Math.max(0, u) * 0.12 - rolls * 0.75, pitch: c.pitch + rolls * 0.5, flap: c.flap + u * u * 0.18 };
    // On the way back it flies the other way, seen in a mirror
    return heading > 0 ? o : { ...o, x: w - o.x, yaw: -o.yaw, bank: -o.bank };
  }
  function landing(t) {
    const q = stops.find((s) => s.name === 'quiet').v, end = pxOf(q), high = q.y / 0.42; // on a phone all of it is above the text
    return along([
      { t: 0.7, x: -1.4 * end, y: 0.14 * high * h, s: Math.log(end * 0.5), yaw: 1.3 * heading, bank: 0.35 * heading, pitch: 0.25, flap: 0.25 },
      { t: 0.81, x: 0.4 * w, y: 0.12 * high * h, s: Math.log(end * 0.52), yaw: 1.15 * heading, bank: 0.5 * heading, pitch: 0.3, flap: 0.3 },
      { t: 0.91, x: Math.min(0.87 * w, w - 0.3 * end), y: 0.24 * high * h, s: Math.log(end * 0.7), yaw: 0.35 * heading, bank: 0.55 * heading, pitch: 0.45, flap: 0.4 },
      { t: 1, x: q.x * w, y: q.y * h, s: Math.log(end), yaw: q.yaw, bank: q.bank, pitch: q.pitch, flap: q.flap },
    ], t);
  }
  // Wingbeats: a few strong ones, then it glides
  const beats = (time) => Math.sin(time / 150) * Math.max(0, Math.sin(time / 900)) * 0.3;
  function drawClose(t, time) {
    wing.hidden = t <= IN || t >= OUT; if (wing.hidden) return;
    f.clearRect(0, 0, w, h);
    const o = passing(t);
    drawFalcon(f, { x: o.x, y: o.y, size: o.size, tones: TONES, pose: { fold: 0, flap: o.flap, bank: o.bank, pitch: o.pitch, yaw: o.yaw } });
  }
  // How long the whole flight would take at the speed of this moment: quick while there's nothing to see but the sky
  const pace = () => { const u = heading * (sweep - SWAP); return sweep > OUT ? 3700 : sweep < IN ? 2800 : u < IN - SWAP + 0.07 ? 1300 : 3900; };
  let last = 0, going = 0;
  function frame(time) {
    going = 0; const dt = Math.min(50, time - last || 16); last = time;
    // Scrolling on starts the flight, and then it flies: a bird doesn't hang in the air when somebody stops scrolling.
    // Scrolling back starts it the other way; one that is on its way finishes first, quicker.
    const past = (scrollY - pin) / h, pair = document.querySelector('.pair').getBoundingClientRect(), seenNow = pair.bottom > 0 && pair.top < h;
    const to = still.matches ? 0 : past > (night || sweep > 0 ? 0.05 : 0.1) ? 1 : 0;
    if (still.matches || !shown || !seenNow) sweep = to;
    else if (sweep !== to || (sweep > 0 && sweep < 1)) {
      if (sweep === 0) heading = 1; else if (sweep === 1) heading = -1;
      const before = sweep; sweep = Math.min(1, Math.max(0, sweep + heading * (dt / pace()) * ((to === 1) === heading > 0 ? 1 : 1.8)));
      // The change itself waits until everything is covered
      if (before < SWAP !== sweep < SWAP) sweep = heading > 0 ? SWAP : SWAP - 0.001;
    }
    const turned = night !== sweep >= SWAP; night = sweep >= SWAP; if (turned) root.classList.toggle('night', night);
    const goal = wanted(scrollY); gone = goal.gone && sweep > 0 && sweep < 1; const t = still.matches || !shown || turned ? 1 : 1 - Math.exp(-dt / 110);
    shown = shown ? blend(shown, goal, t) : goal; seen = mix(seen, seenGoal, still.matches ? 1 : 1 - Math.exp(-dt / 160));
    draw(shown, time); drawClose(still.matches ? 0 : sweep, time); if (!still.matches && !document.hidden) go();
  }
  const go = () => { if (!going) going = requestAnimationFrame(frame); };
  addEventListener('scroll', go, { passive: true }); document.addEventListener('visibilitychange', go);
  const sizes = new ResizeObserver(() => { measure(); go(); }); sizes.observe(document.body); sizes.observe(canvas); still.addEventListener('change', () => { measure(); go(); });

  const tabs = [...document.querySelectorAll('[role=tab]')];
  const show = (tab) => tabs.forEach((t) => { const on = t === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; document.getElementById(t.getAttribute('aria-controls')).toggleAttribute('data-off', !on); });
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(t));
    t.addEventListener('keydown', (e) => { const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: -1 }[e.key]; if (n === undefined) return; e.preventDefault(); const to = tabs.at(n % tabs.length); show(to); to.focus(); });
  });

  const button = document.getElementById('switch'), she = document.getElementById('she');
  // Reached with the keyboard it may still be day up there: go to where the falcon has landed
  button.addEventListener('focus', () => { if (button.matches(':focus-visible') && scrollY < pin + h * 0.2) requestAnimationFrame(() => document.querySelector('.quiet').scrollIntoView()); });
  button.addEventListener('click', () => {
    const quiet = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', quiet); document.body.classList.toggle('seen', !quiet); seenGoal = quiet ? 0 : 1;
    she.textContent = quiet ? 'Delivered. That’s all she knows.' : 'Read. And now you have to answer.'; go();
  });
  document.documentElement.classList.add('flies');
}
