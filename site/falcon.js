// The falcon: a few dozen flat faces, turned and shaded here, drawn on a 2D canvas.
// No library. pose = { fold: 0 spread .. 1 closed, flap, bank, pitch, yaw }
(() => {
  const V = (x, y, z) => [x, y, z];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  const mix = (a, b, t) => a + (b - a) * t;
  const rot = (p, axis, angle, at = [0, 0, 0]) => {
    const [x, y, z] = sub(p, at), c = Math.cos(angle), s = Math.sin(angle);
    const r = axis === 'x' ? [x, y * c - z * s, y * s + z * c] : axis === 'y' ? [x * c + z * s, y, z * c - x * s] : [x * c - y * s, x * s + y * c, z];
    return [r[0] + at[0], r[1] + at[1], r[2] + at[2]];
  };

  // x to the right wing, y up, z forward (the beak). One unit is about the body's length.
  // Rings of the body from beak to tail: [z, half width, top, bottom]
  const RINGS = [[1.02, 0.035, 0.0, -0.06], [0.9, 0.12, 0.1, -0.09], [0.72, 0.155, 0.16, -0.12], [0.5, 0.2, 0.17, -0.2], [0.12, 0.25, 0.17, -0.25], [-0.35, 0.17, 0.12, -0.16], [-0.72, 0.085, 0.05, -0.06]];
  const body = [];
  const ring = ([z, w, t, b]) => [V(0, t, z), V(w * 0.8, mix(b, t, 0.72), z), V(w, mix(b, t, 0.42), z), V(w * 0.55, mix(b, t, 0.08), z), V(0, b, z), V(-w * 0.55, mix(b, t, 0.08), z), V(-w, mix(b, t, 0.42), z), V(-w * 0.8, mix(b, t, 0.72), z)];
  const UNDER = { cover: '#e9e4cd', cover2: '#dcdcc2', wing: '#fbf8ea', wing2: '#eef0dc', long: '#2c5c45', long2: '#3b6d54', back: '#e9e4cd', back2: '#f3efdc' };
  const AWAKE = new Set(['eye', 'eye2', 'eye3', 'pupil', 'pupil2', 'glint']);
  const TONE = [['cap', 'cap', 'cheek', 'pale', 'pale', 'cheek', 'cap', 'cap']];
  for (let i = 0; i < RINGS.length - 1; i++) {
    const a = ring(RINGS[i]), b = ring(RINGS[i + 1]);
    for (let k = 0; k < 8; k++) {
      const n = (k + 1) % 8;
      const tone = i < 3 ? TONE[0][k] : k === 0 || k === 7 ? 'back' : k === 1 || k === 6 ? 'back2' : 'pale';
      body.push({ p: [a[k], b[k], b[n], a[n]], tone });
    }
  }
  // Yellow where the beak begins, grey to its hooked tip
  for (const s of [1, -1]) {
    body.push({ p: [V(0, 0.012, 0.99), V(s * 0.05, -0.022, 0.97), V(s * 0.034, -0.062, 1.02), V(0, -0.008, 1.085)], tone: 'cere', lift: 0.03, side: 0 });
    body.push({ p: [V(0, -0.008, 1.085), V(s * 0.034, -0.062, 1.02), V(s * 0.01, -0.08, 1.05), V(0, -0.125, 1.1)], tone: 'beak', lift: 0.031, side: 0 });
  }
  for (const s of [1, -1]) {
    // Like a lanner's: big, round and nearly black, in a bright yellow ring. It lies flat on the side of the head.
    const on = norm(V(-s * 0.19, 0, 1)), up = norm(V(-s * 0.38, 1, -0.07)), out = norm(cross(up, on)).map((v) => v * s);
    const spot = (u, v) => [0, 1, 2].map((k) => [s * 0.122, 0.046, 0.812][k] + on[k] * u + up[k] * v + out[k] * 0.006);
    // Facets like everything else: a ring of six, and two for the dark inside
    const hexa = (r, dx = 0) => Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * Math.PI * 2 + 0.3) * r * 1.12 + dx, Math.sin((i / 6) * Math.PI * 2 + 0.3) * r]);
    const put = (tone, lift, pts) => body.push({ tone, lift, side: s, p: pts.map(([u, v]) => spot(u, v)) }), rim = hexa(0.062), hole = hexa(0.04, 0.003);
    rim.forEach((q, i) => { const n = (i + 1) % 6; put(['eye3', 'eye', 'eye2', 'eye2', 'eye', 'eye3'][i], 0.05, [q, rim[n], hole[n], hole[i]]); });
    put('pupil', 0.06, hole); put('pupil2', 0.065, [hole[0], hole[1], hole[2], [0.003, 0.002]]); put('glint', 0.07, [[0.022, 0.012], [0.012, 0.024], [0.004, 0.012], [0.012, 0.004]]);
    // The brow comes down over it, lower in front: that is what makes a falcon look like one
    body.push({ tone: 'cap', lift: 0.08, side: s, p: [spot(-0.075, 0.046), spot(-0.02, 0.04), spot(0.075, 0.016), spot(0.07, 0.062), spot(-0.05, 0.078)] });
    body.push({ p: [V(s * 0.125, 0.01, 0.86), V(s * 0.155, 0.02, 0.79), V(s * 0.15, -0.085, 0.74)], tone: 'cap', lift: 0.03 });
  }

  // One wing, spread, in the plane y = 0.1. Three parts turn at the shoulder, the wrist and the tip.
  const S = V(0.17, 0.09, 0.42), W = V(0.98, 0.11, 0.62);
  function wing(pose, side) {
    const f = pose.fold, out = [];
    const inner = [
      { p: [V(0.04, 0.09, 0.4), V(0.6, 0.13, 0.6), V(0.56, 0.12, 0.38), V(0.04, 0.1, 0.2)], tone: 'cover' },
      { p: [V(0.6, 0.13, 0.6), W, V(0.94, 0.12, 0.42), V(0.56, 0.12, 0.38)], tone: 'cover2' },
    ];
    // The short feathers between body and wrist
    for (let i = -1; i < 6; i++) {
      const a = 0.18 + i * 0.13, b = a + 0.15, z = (x) => mix(0.24, 0.42, (x - 0.18) / 0.78) + 0.07 * Math.sin(Math.min(1, Math.max(0, x / 0.94)) * Math.PI), end = -0.2 + i * 0.028;
      inner.push({ p: [V(a, 0.105 - i * 0.002, z(a)), V(b, 0.11 - i * 0.002, z(b)), V(b - 0.01, 0.065, end + 0.03), V((a + b) / 2, 0.06, end - 0.035), V(a, 0.065, end + 0.02)], tone: i % 2 ? 'wing' : 'wing2' });
    }
    const hand = [{ p: [W, V(1.3, 0.12, 0.56), V(1.24, 0.11, 0.36), V(0.94, 0.12, 0.42)], tone: 'cover' }];
    // Eight long feathers, each a little further back
    const N = 8;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1), root = V(mix(1.24, 0.92, t), 0.11, mix(0.44, 0.34, t));
      const len = mix(1.32, 0.52, t ** 0.8), ang = mix(0.32, 1.42, t ** 0.85) + f * 0.12 * (1 - t);
      const dir = V(Math.cos(ang), 0, -Math.sin(ang)), nrm = V(dir[2], 0, -dir[0]), w = 0.125;
      const at = (l, k) => V(root[0] + dir[0] * len * l + nrm[0] * w * k, root[1] + 0.055 * l * l - i * 0.004, root[2] + dir[2] * len * l + nrm[2] * w * k);
      out.push({ part: 'hand', p: [at(0, 0.9), at(0.55, 1), at(0.93, 0.5), at(1, -0.1), at(0.6, -0.8), at(0, -0.8)], tone: i % 2 ? 'long' : 'long2' });
    }
    for (const q of inner) out.push({ part: 'inner', ...q });
    for (const q of hand) out.push({ part: 'hand', ...q });
    const up = pose.flap, sweep = f * 1.18;
    return out.map((q) => ({
      tone: q.tone,
      p: q.p.map((v) => {
        let p = v;
        if (q.part === 'hand') { p = rot(p, 'y', f * 1.02, W); p = rot(p, 'z', up * 0.55 - f * 0.12, W); }
        p = rot(p, 'y', -f * 0.36 * -1 + (sweep - f * 0.36) * 0.55, S);
        p = rot(p, 'z', up * 0.62 - f * 0.42 + 0.05, S);
        return [p[0] * side, p[1], p[2]];
      }),
    }));
  }
  function tail(pose) {
    const out = [], open = mix(0.34, 0.07, pose.fold) + (pose.brake ?? 0) * 0.35;
    for (let i = -3; i <= 3; i++) {
      const a = (i / 3) * open, dir = V(Math.sin(a), -0.04, -Math.cos(a)), n = V(Math.cos(a), 0, Math.sin(a)), l = 0.8 - Math.abs(i) * 0.035, w = 0.065;
      const at = (d, k) => V(dir[0] * d * l + n[0] * w * k, 0.0 - Math.abs(i) * 0.008 + dir[1] * d, -0.6 + dir[2] * d * l + n[2] * w * k);
      out.push({ tone: i % 2 ? 'long' : 'long2', p: [at(0, 0.6), at(0.92, 1), at(1, 0), at(0.92, -1), at(0, -0.6)] });
    }
    return out;
  }

  const LIGHT = norm([-0.45, 0.85, 0.35]);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  /** Draws it at x, y with this size in pixels. `tint` 0..1 lets it sink into `ground`. */
  window.drawFalcon = (g, { x, y, size, pose, tones, ground = '#000000', tint = 0, mark = 0, strips = null }) => {
    const faces = [...body, ...wing(pose, 1), ...wing(pose, -1), ...tail(pose)], sea = hex(ground), far = 7;
    const turn = (p) => rot(rot(rot(p, 'z', pose.bank ?? 0), 'x', pose.pitch ?? 0), 'y', pose.yaw ?? 0);
    // From below a lanner is pale. How much of that is seen, 0 to 1
    const under = Math.min(1, Math.max(0, -turn([0, 1, 0])[2] * 2.2 - 0.25));
    const done = faces.filter((f) => !f.lift || turn([(f.side ?? Math.sign(f.p[0][0])), 0, 0.25])[2] > (f.side === 0 ? 0 : 0.12)).map((f) => {
      const p = f.p.map(turn); let n = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
      if (n[2] < 0) n = n.map((v) => -v);
      const z = p.reduce((a, v) => a + v[2], 0) / p.length + (f.lift ?? 0);
      const lit = 0.74 + 0.38 * (n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
      if (p.length === 3) p.push(p[2]); // the mark's slices have four corners
      return { p, z, lit: AWAKE.has(f.tone) ? 1 : f.tone === 'pale' ? Math.max(0.9, lit) : lit, tone: f.tone };
    }).sort((a, b) => a.z - b.z);
    g.lineJoin = 'round';
    done.forEach((f, n) => {
      const goal = mark > 0 && strips ? strips[Math.floor((n / done.length) * strips.length)] : null;
      const late = (n % 9) / 9 * 0.35, u = Math.min(1, Math.max(0, (mark - late) / 0.65)), go = goal ? u * u * (3 - 2 * u) : 0;
      const own = hex(tones[f.tone]), low = under && UNDER[f.tone] ? hex(UNDER[f.tone]) : own;
      let c = own.map((v, i) => mix(v, low[i], under)).map((v, i) => mix(Math.min(255, v * f.lit), sea[i], AWAKE.has(f.tone) ? tint * 0.1 : tint)); // the eye stays awake at night
      if (goal) c = c.map((v, i) => mix(v, hex(goal.tone)[i], go));
      c = c.map(Math.round);
      g.fillStyle = g.strokeStyle = `rgb(${c})`; g.lineWidth = Math.max(0.6, size * 0.0025);
      g.beginPath();
      f.p.forEach((v, i) => {
        const k = (far / (far - v[2])) * size; let a = x + v[0] * k, b = y - v[1] * k;
        if (goal) { const q = goal.p[Math.round((i / f.p.length) * 4) % 4]; a = mix(a, q[0], go); b = mix(b, q[1], go); }
        i ? g.lineTo(a, b) : g.moveTo(a, b);
      });
      g.closePath(); g.fill(); g.stroke();
    });
  };
})();
