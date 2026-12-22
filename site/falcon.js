// The falcon: flat faces, turned and shaded here, drawn on a 2D canvas. Smaller flat pieces lie on them as its plumage.
// No library. pose = { fold: 0 spread .. 1 closed, flap: the arm up or down, bank, pitch, yaw }, and for a living one
// hand: the outer wing beside the arm, tuck: the hand drawn in, flex: the long feathers bent, brake: the tail open,
// nod and look: the head on its neck, legs: 0 tucked up .. 1 standing, rest: the wings
// laid against the sides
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
  // --- Plumage: pieces that lie on a face and are drawn right after it, so they can't end up behind it ---
  // A place on a face with four corners: u from the first to the second corner, v from there to the last
  const on4 = ([a, b, c, d]) => (u, v) => [0, 1, 2].map((k) => mix(mix(a[k], b[k], u), mix(d[k], c[k], u), v));
  // Always the same accidents
  const odd = (n) => { const q = Math.sin(n * 127.1 + 3.7) * 43758.5453; return q - Math.floor(q); };
  // Small feathers in rows, each row lying over the end of the one behind it. They point along u.
  const scales = (face, rows, cols, tones, seed = 0, from = 0) => {
    const at = on4(face), out = [];
    for (let i = rows - 1; i >= 0; i--) for (let j = 0; j < cols + (i % 2); j++) {
      const off = i % 2 ? 0.5 : 0, du = (1 - from) / rows, u0 = from + i * du, cut = (v) => Math.min(1, Math.max(0, v)), v0 = cut((j - off) / cols), v1 = cut((j + 1 - off) / cols), m = (v0 + v1) / 2, e = Math.min(1, u0 + du * 1.35), k = seed + i * 13 + j;
      if (v1 - v0 < 0.01) continue;
      out.push({ tone: tones[k % tones.length], shade: 0.9 + odd(k) * 0.24, p: [at(u0, v0), at(u0, v1), at(mix(u0, e, 0.7), v1), at(e, m), at(mix(u0, e, 0.7), v0)] });
      out.push({ tone: tones[k % tones.length], shade: 0.8 + odd(k) * 0.2, fine: 1, p: [at(u0, m), at(u0, v1), at(mix(u0, e, 0.7), v1), at(e, m)] });
    }
    return out;
  };
  const ring = ([z, w, t, b]) => [V(0, t, z), V(w * 0.8, mix(b, t, 0.72), z), V(w, mix(b, t, 0.42), z), V(w * 0.55, mix(b, t, 0.08), z), V(0, b, z), V(-w * 0.55, mix(b, t, 0.08), z), V(-w, mix(b, t, 0.42), z), V(-w * 0.8, mix(b, t, 0.72), z)];
  const UNDER = { cover: '#e9e4cd', cover2: '#dcdcc2', wing: '#fbf8ea', wing2: '#eef0dc', long: '#2c5c45', long2: '#3b6d54', back: '#e9e4cd', back2: '#f3efdc', band: '#b9c2a8', bar: '#a9bda6', shaft: '#d9dcc8', tip: '#efe9d3' };
  const AWAKE = new Set(['eye', 'eye2', 'eye3', 'pupil', 'pupil2', 'glint']);
  const TONE = [['cap', 'cap', 'cheek', 'pale', 'pale', 'cheek', 'cap', 'cap']];
  for (let i = 0; i < RINGS.length - 1; i++) {
    const a = ring(RINGS[i]), b = ring(RINGS[i + 1]);
    for (let k = 0; k < 8; k++) {
      const n = (k + 1) % 8;
      const tone = i < 3 ? TONE[0][k] : k === 0 || k === 7 ? 'back' : k === 1 || k === 6 ? 'back2' : 'pale';
      const p = [a[k], b[k], b[n], a[n]], at = on4(p), on = [];
      const long = RINGS[i][0] - RINGS[i + 1][0], wide = Math.hypot(...sub(at(0.5, 1), at(0.5, 0)));
      if (tone === 'back' || tone === 'back2') on.push(...scales(p, Math.max(2, Math.round(long / 0.105)), 2, [tone], i * 50 + k * 7));
      else on.push({ tone, shade: tone === 'cap' ? 1.35 : 0.945, p: k % 2 ? [p[0], p[1], p[2]] : [p[1], p[2], p[3]] });
      // A lanner's crown is the colour of sand
      if (i === 1 && (k === 0 || k === 7)) on.push({ tone: 'crown', p: k ? [at(0.25, 1), at(1, 1), at(1, 0.12), at(0.7, 0.3)] : [at(0.25, 0), at(1, 0), at(1, 0.88), at(0.7, 0.7)] });
      if (i === 2 && (k === 0 || k === 7)) on.push({ tone: 'crown', shade: 0.88, p: k ? [at(0, 1), at(0.9, 1), at(0.55, 0.35), at(0, 0.12)] : [at(0, 0), at(0.9, 0), at(0.55, 0.65), at(0, 0.88)] });
      // The throat is clean; dark drops begin on the breast and get broader on the flanks
      if (i >= 2 && i <= 4 && k >= 2 && k <= 5) {
        const rows = Math.max(2, Math.round(long / 0.1)), side = k === 2 || k === 5, cols = i === 2 ? 1 : 2;
        for (let q = i === 2 ? 1 : 0; q < rows; q++) for (let c = 0; c < cols; c++) {
          const o = i * 91 + k * 17 + q * 5 + c, u = (q + 0.5 + (c % 2 ? 0.25 : -0.2) + (odd(o) - 0.5) * 0.2) / rows, v = (c + 0.5 + (odd(o + 40) - 0.5) * 0.35) / cols;
          const du = ((side ? 0.03 : 0.024) + odd(o + 9) * 0.01) / long, dv = ((side ? 0.03 : 0.013) + odd(o + 5) * 0.005) / wide;
          if (u - du > 0.02 && u + du * 1.4 < 0.98) on.push({ tone: 'drop', p: [at(u - du, v), at(u + du * 0.5, v + dv), at(u + du * 1.3, v), at(u + du * 0.5, v - dv)] });
        }
      }
      body.push({ p, tone, on });
    }
  }
  // Yellow feet, tucked up under the tail; only seen from below
  const flying = body.length;
  for (const s of [1, -1]) {
    const x = s * 0.075, y = -0.17;
    body.push({ tone: 'cere', lift: 0.02, look: [0, -1, 0], p: [V(x - 0.022, y - 0.02, -0.2), V(x + 0.022, y - 0.02, -0.2), V(x + 0.03, y + 0.02, -0.4), V(x - 0.03, y + 0.02, -0.4)], on: [{ tone: 'cere', shade: 0.84, p: [V(x, y - 0.02, -0.2), V(x + 0.022, y - 0.02, -0.2), V(x + 0.03, y + 0.02, -0.4), V(x, y + 0.02, -0.4)] }] });
    for (const t of [-1, 0, 1]) {
      const a = x + t * 0.024, b = x + t * 0.05, e = -0.5 - (t ? 0 : 0.03);
      body.push({ tone: 'cere', lift: 0.021, look: [0, -1, 0], p: [V(a - 0.013, y + 0.02, -0.39), V(a + 0.013, y + 0.02, -0.39), V(b + 0.01, y + 0.03, e), V(b - 0.01, y + 0.03, e)], on: [{ tone: 'claw', p: [V(b - 0.01, y + 0.03, e), V(b + 0.01, y + 0.03, e), V(b + t * 0.006, y + 0.035, e - 0.05)] }] });
    }
  }
  const tucked = body.splice(flying);
  // The head turns on the neck: all of what is in front of it, and the breast a little
  const NECK = V(0, 0.0, 0.56);
  const headed = (pose) => {
    const { nod = 0, look = 0 } = pose; if (!nod && !look) return body;
    const go = (q) => { const t = Math.min(1, Math.max(0, (q[2] - 0.3) / 0.36)), u = t * t * (3 - 2 * t); return u ? rot(rot(q, 'x', nod * u, NECK), 'y', look * u, NECK) : q; };
    const face = (v) => rot(rot(v, 'x', nod), 'y', look);
    return body.map((q) => (Math.max(...q.p.map((c) => c[2])) < 0.3 ? q : { ...q, p: q.p.map(go), on: q.on?.map((m) => ({ ...m, p: m.p.map(go) })), look: q.lift ? face(q.look ?? V(q.side ?? Math.sign(q.p[0][0]), 0, 0.25)) : undefined }));
  };
  // Standing: feathered thighs, yellow legs and toes, straight down however the body leans
  function legs(pose) {
    const out = [], a = pose.pitch ?? 0, l = pose.legs, low = (q) => rot(q, 'x', -a), to = (q, d) => { const m = low(d); return V(q[0] + m[0], q[1] + m[1], q[2] + m[2]); };
    for (const s of [1, -1]) {
      const hip = V(s * 0.1, -0.13, -0.12), knee = to(hip, V(0, -0.2 * l, 0.07 * l)), foot = to(knee, V(0, -0.2 * l, -0.03 * l)), wide = (q, w, d) => [to(q, V(-w, 0, d)), to(q, V(w, 0, d))];
      const [h1, h2] = wide(hip, 0.085, 0.07), [h3, h4] = wide(hip, 0.085, -0.09), [k1, k2] = wide(knee, 0.034, 0.03), [k3, k4] = wide(knee, 0.034, -0.03);
      out.push({ tone: 'pale', p: [h1, h2, k2, k1], on: [{ tone: 'drop', p: [on4([h1, h2, k2, k1])(0.4, 0.35), on4([h1, h2, k2, k1])(0.55, 0.45), on4([h1, h2, k2, k1])(0.5, 0.62), on4([h1, h2, k2, k1])(0.38, 0.48)] }] }, { tone: 'cheek', p: [h2, h4, k4, k2] }, { tone: 'cheek', p: [h3, h1, k1, k3] }, { tone: 'pale', p: [h4, h3, k3, k4] });
      const [t1, t2] = wide(knee, 0.02, 0.016), [t3, t4] = wide(knee, 0.02, -0.016), [f1, f2] = wide(foot, 0.018, 0.014), [f3, f4] = wide(foot, 0.018, -0.014);
      out.push({ tone: 'cere', p: [t1, t2, f2, f1] }, { tone: 'cere', p: [t2, t4, f4, f2] }, { tone: 'cere', p: [t3, t1, f1, f3] });
      for (const [tx, tz] of [[-0.055, 0.1], [0, 0.125], [0.055, 0.1], [0, -0.08]]) {
        const n = V(tz * 0.17, 0, -tx * 0.17), e = to(foot, V(tx, -0.012, tz)), at = (k, up) => to(foot, V(n[0] * k, up, n[2] * k)), et = (k, up) => to(foot, V(tx + n[0] * k * 0.6, up, tz + n[2] * k * 0.6));
        out.push({ tone: 'cere', p: [at(-1, 0.02), at(1, 0.02), et(1, 0.004), et(-1, 0.004)] }, { tone: 'cere', p: [at(1, 0.02), at(1, -0.015), et(1, -0.015), et(1, 0.004)] }, { tone: 'claw', p: [et(-0.8, 0.006), et(0.8, 0.006), to(e, V(tx * 0.3, -0.014, tz * 0.3))] });
      }
    }
    return out;
  }
  // Yellow where the beak begins, grey to its hooked tip
  for (const s of [1, -1]) {
    body.push({ p: [V(0, 0.012, 0.99), V(s * 0.05, -0.022, 0.97), V(s * 0.034, -0.062, 1.02), V(0, -0.008, 1.085)], tone: 'cere', lift: 0.03, side: 0,
      on: [{ tone: 'pupil', p: [V(s * 0.026, -0.021, 1.0), V(s * 0.034, -0.03, 1.0), V(s * 0.028, -0.034, 1.018)] }] });
    body.push({ p: [V(0, -0.008, 1.085), V(s * 0.034, -0.062, 1.02), V(s * 0.01, -0.08, 1.05), V(0, -0.125, 1.1)], tone: 'beak', lift: 0.031, side: 0,
      on: [{ tone: 'claw', p: [V(s * 0.012, -0.055, 1.072), V(s * 0.01, -0.08, 1.05), V(0, -0.125, 1.1)] }] });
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
    const f = pose.fold, out = [], r = pose.rest ?? 0;
    const inner = [
      { p: [V(0.04, 0.09, 0.4), V(0.6, 0.13, 0.6), V(0.56, 0.12, 0.38), V(0.04, 0.1, 0.2)], tone: 'cover', plumes: [3, 6] },
      { p: [V(0.6, 0.13, 0.6), W, V(0.94, 0.12, 0.42), V(0.56, 0.12, 0.38)], tone: 'cover2', plumes: [3, 4] },
    ];
    // The short feathers between body and wrist
    for (let i = -1; i < 6; i++) {
      const a = 0.18 + i * 0.13, b = a + 0.15, z = (x) => mix(0.24, 0.42, (x - 0.18) / 0.78) + 0.07 * Math.sin(Math.min(1, Math.max(0, x / 0.94)) * Math.PI), end = -0.2 + i * 0.028;
      inner.push({ p: [V(a, 0.105 - i * 0.002, z(a)), V(b, 0.11 - i * 0.002, z(b)), V(b - 0.01, 0.065, end + 0.03), V((a + b) / 2, 0.06, end - 0.035), V(a, 0.065, end + 0.02)], tone: i % 2 ? 'wing' : 'wing2' });
      const q = inner.at(-1), m = (a + b) / 2, down = (x, t) => V(x, mix(0.105, 0.064, t), mix(z(x), end, t));
      q.on = [{ tone: q.tone, shade: 0.93, p: [V(m, 0.107, z(m)), q.p[1], q.p[2], q.p[3]] }, ...[0.62, 0.8].map((t) => ({ tone: 'band', p: [down(a + 0.006, t), down(m, t + 0.05), down(b - 0.012, t), down(b - 0.012, t + 0.05), down(m, t + 0.1), down(a + 0.006, t + 0.05)] }))];
    }
    const hand = [{ p: [W, V(1.3, 0.12, 0.56), V(1.24, 0.11, 0.36), V(0.94, 0.12, 0.42)], tone: 'cover', plumes: [2, 3] }];
    // Rows of small feathers over the arm, from its front edge backwards
    [...inner, ...hand].forEach((q, i) => { if (q.plumes) q.on = scales([q.p[0], q.p[3], q.p[2], q.p[1]], ...q.plumes, ['cover', 'cover2'], i * 31, 0.1); });
    // Eight long feathers, each a little further back
    const N = 8;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1), root = V(mix(1.24, 0.92, t), 0.11, mix(0.44, 0.34, t));
      const len = mix(1.32, 0.52, t ** 0.8) * (1 - r * 0.14), ang = mix(mix(0.32, 1.42, t ** 0.85) + f * 0.12 * (1 - t), 1.62 - t * 0.16, r);
      const dir = V(Math.cos(ang), 0, -Math.sin(ang)), nrm = V(dir[2], 0, -dir[0]), w = 0.125;
      const at = (l, k) => V(root[0] + dir[0] * len * l + nrm[0] * w * k, root[1] + (0.055 + (pose.flex ?? 0) * (1 - t * 0.6)) * l * l - i * 0.004, root[2] + dir[2] * len * l + nrm[2] * w * k);
      out.push({ part: 'hand', p: [at(0, 0.9), at(0.55, 1), at(0.93, 0.5), at(1, -0.1), at(0.6, -0.8), at(0, -0.8)], tone: i % 2 ? 'long' : 'long2',
        on: [{ tone: i % 2 ? 'long' : 'long2', shade: 0.8, p: [at(0, 0.1), at(1, -0.1), at(0.6, -0.8), at(0, -0.8)] },
          ...[0.3, 0.42, 0.54, 0.66, 0.77].map((l) => ({ tone: 'bar', p: [at(l, 0.86 - l * 0.1), at(l + 0.035, 0.1), at(l + 0.075, 0.1), at(l + 0.04, 0.86 - l * 0.1)] })),
          { tone: 'shaft', fine: 1, p: [at(0, 0.14), at(0.97, -0.07), at(0, 0.02)] }] });
    }
    for (const q of inner) out.push({ part: 'inner', ...q });
    for (const q of hand) out.push({ part: 'hand', ...q });
    const up = pose.flap, tip = pose.hand ?? up, sweep = f * 1.18;
    const bend = (hand) => (v) => {
      // At rest the arm is folded up: the wrist comes to the shoulder, and all feathers point back
      let p = r ? V(hand ? v[0] - (W[0] - S[0]) * 0.82 * r - (v[0] - W[0]) * 0.55 * r : S[0] + (v[0] - S[0]) * (1 - 0.82 * r), v[1], v[2] - (hand ? 0.1 * r : 0)) : v;
      if (hand && !r) { p = rot(p, 'y', f * 1.02 + (pose.tuck ?? 0), W); p = rot(p, 'z', tip * 0.55 - f * 0.12, W); }
      p = rot(p, 'y', -f * 0.36 * -1 + (sweep - f * 0.36) * 0.55, S);
      p = rot(p, 'z', up * 0.62 * (1 - r) - f * 0.42 + 0.05 - r * 1.12, S);
      return [p[0] * side, p[1], p[2]];
    };
    return out.map((q) => { const go = bend(q.part === 'hand'); return { tone: q.tone, laid: r, p: q.p.map(go), on: q.on?.map((m) => ({ ...m, p: m.p.map(go) })) }; });
  }
  function tail(pose) {
    const out = [], open = mix(0.34, 0.07, pose.fold) + (pose.brake ?? 0) * 0.35;
    for (let i = -3; i <= 3; i++) {
      const a = (i / 3) * open, dir = V(Math.sin(a), -0.04, -Math.cos(a)), n = V(Math.cos(a), 0, Math.sin(a)), l = 0.8 - Math.abs(i) * 0.035, w = 0.065;
      const at = (d, k) => V(dir[0] * d * l + n[0] * w * k, 0.0 - Math.abs(i) * 0.008 + dir[1] * d, -0.6 + dir[2] * d * l + n[2] * w * k);
      out.push({ tone: i % 2 ? 'long' : 'long2', p: [at(0, 0.6), at(0.92, 1), at(1, 0), at(0.92, -1), at(0, -0.6)],
        on: [{ tone: i % 2 ? 'long' : 'long2', shade: 0.8, p: [at(0, 0), at(1, 0), at(0.92, -1), at(0, -0.6)] },
          ...[0.3, 0.44, 0.58, 0.72].map((d) => ({ tone: 'bar', p: [at(d, 0.8), at(d + 0.03, 0), at(d, -0.8), at(d + 0.05, -0.8), at(d + 0.08, 0), at(d + 0.05, 0.8)] })),
          { tone: 'tip', p: [at(0.89, 0.97), at(0.95, 0), at(0.89, -0.97), at(0.92, -1), at(1, 0), at(0.92, 1)] }] });
    }
    return out;
  }

  const LIGHT = norm([-0.45, 0.85, 0.35]);
  const known = new Map(), hex = (h) => { let c = known.get(h); if (!c) known.set(h, c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))); return c; };
  /** Draws it at x, y with this size in pixels. `tint` 0..1 lets it sink into `ground`. */
  window.drawFalcon = (g, { x, y, size, pose, tones, ground = '#000000', tint = 0, mark = 0, strips = null }) => {
    const faces = [...headed(pose), ...(pose.legs ? legs(pose) : tucked), ...wing(pose, 1), ...wing(pose, -1), ...tail(pose)], sea = hex(ground), far = 7;
    const turn = (p) => rot(rot(rot(p, 'z', pose.bank ?? 0), 'x', pose.pitch ?? 0), 'y', pose.yaw ?? 0);
    // From below a lanner is pale. How much of that is seen, 0 to 1
    const under = Math.min(1, Math.max(0, -turn([0, 1, 0])[2] * 2.2 - 0.25));
    const done = faces.filter((f) => !f.lift || turn(f.look ?? [(f.side ?? Math.sign(f.p[0][0])), 0, 0.25])[2] > (f.side === 0 ? 0 : 0.12)).map((f) => {
      const p = f.p.map(turn); let n = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
      if (n[2] < 0) n = n.map((v) => -v);
      const z = p.reduce((a, v) => a + v[2], 0) / p.length + (f.lift ?? 0);
      const lit = 0.74 + 0.38 * (n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
      if (p.length === 3) p.push(p[2]); // the mark's slices have four corners
      return { p, z, lit: AWAKE.has(f.tone) ? 1 : f.tone === 'pale' ? Math.max(0.9, lit) : lit, tone: f.tone, on: f.on, low: under * (1 - (f.laid ?? 0)) };
    }).sort((a, b) => a.z - b.z);
    g.lineJoin = 'round';
    done.forEach((f, n) => {
      const goal = mark > 0 && strips ? strips[Math.floor((n / done.length) * strips.length)] : null;
      const late = (n % 9) / 9 * 0.35, u = Math.min(1, Math.max(0, (mark - late) / 0.65)), go = goal ? u * u * (3 - 2 * u) : 0;
      const paint = (tone, lit) => { const own = hex(tones[tone]), low = f.low && UNDER[tone] ? hex(UNDER[tone]) : own; return own.map((v, i) => mix(Math.min(255, mix(v, low[i], f.low) * lit), sea[i], AWAKE.has(tone) ? tint * 0.1 : tint)); }; // the eye stays awake at night
      let c = paint(f.tone, f.lit);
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
      // Its plumage; gone before the face has left for the mark
      if (!f.on || go > 0.12 || size < 60) return;
      g.globalAlpha = 1 - go / 0.12;
      for (const m of f.on) {
        if (m.fine && size < 220) continue;
        g.fillStyle = g.strokeStyle = `rgb(${paint(m.tone, f.lit * (m.shade ?? 1)).map(Math.round)})`; g.beginPath();
        m.p.forEach((q, i) => { const v = turn(q), k = (far / (far - v[2])) * size; i ? g.lineTo(x + v[0] * k, y - v[1] * k) : g.moveTo(x + v[0] * k, y - v[1] * k); });
        g.closePath(); g.fill(); if (m.tone === 'crown') g.stroke(); // no dark seam between its halves
      }
      g.globalAlpha = 1;
    });
  };
})();
