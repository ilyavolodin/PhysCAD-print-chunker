// What a body looks like, from its faces and edges: enough to say which separate pieces a
// cell of the cut grid holds, how big each is, and whether it fits the bed (SPEC 4.1).
const PC = (globalThis.PC ||= {});

const EPS = 1e-6;
const FLAT = 0.01;
const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

/**
 * faces: inspect.body's ({ name, surface, bbox }); edges: [{ points, faces: [name, name], line }],
 * a curved edge given as points along it.
 */
PC.makeShape = (bbox, faces, edges) => {
  const byName = new Map(faces.map((f) => [f.name, { planar: f.surface === "plane", bbox: f.bbox, seam: false }]));
  const segments = [], byFace = new Map(), corners = [[], [], []];
  for (const e of edges) {
    const names = [...new Set(e.faces)];
    if (e.faces.length > 1 && names.length === 1 && byName.has(names[0])) byName.get(names[0]).seam = true;
    for (let k = 1; k < e.points.length; k++) {
      const s = { a: e.points[k - 1], b: e.points[k], faces: names };
      segments.push(s);
      // A seam is no boundary of its face.
      if (e.faces.length > 1 && names.length === 1) continue;
      for (const n of names) (byFace.get(n) || byFace.set(n, []).get(n)).push(s);
    }
    if (e.line) for (const p of e.points) for (let i = 0; i < 3; i++) corners[i].push(p[i]);
  }
  return { bbox, faces: byName, segments, byFace, corners, planes: new Map(), cells: new Map() };
};

/** A plain box, for when only the bounds are known. */
PC.boxShape = (bbox) => {
  const at = (bits) => bits.map((b, i) => (b ? bbox.max[i] : bbox.min[i]));
  const faces = [], edges = [];
  for (let i = 0; i < 3; i++) for (const side of [0, 1]) {
    const min = [...bbox.min], max = [...bbox.max];
    min[i] = max[i] = side ? bbox.max[i] : bbox.min[i];
    faces.push({ name: `${i}:${side}`, surface: "plane", bbox: { min, max } });
  }
  for (let i = 0; i < 3; i++) {
    const [u, v] = [0, 1, 2].filter((k) => k !== i);
    for (const a of [0, 1]) for (const b of [0, 1]) {
      const bits = [0, 0, 0]; bits[u] = a; bits[v] = b;
      const end = [...bits]; end[i] = 1;
      edges.push({ points: [at(bits), at(end)], faces: [`${u}:${a}`, `${v}:${b}`], line: true });
    }
  }
  return PC.makeShape(bbox, faces, edges);
};

/** Where faces cross the plane axis i = v: [{ a, b, face }], a face's outline crossed in pairs. */
function chords(shape, i, v) {
  const key = `${i}:${v}`;
  let found = shape.planes.get(key);
  if (found) return found;
  found = [];
  for (const [face, segments] of shape.byFace) {
    const points = [];
    for (const { a, b } of segments) {
      if ((a[i] < v) === (b[i] < v)) continue;
      const t = (v - a[i]) / (b[i] - a[i]);
      const p = a.map((x, k) => x + t * (b[k] - x));
      p[i] = v;
      points.push(p);
    }
    if (points.length < 2 || points.length % 2) continue;
    const others = [0, 1, 2].filter((k) => k !== i);
    const spread = (k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k]));
    const [m, n] = spread(others[0]) >= spread(others[1]) ? others : [others[1], others[0]];
    points.sort((p, q) => p[m] - q[m] || p[n] - q[n]);
    for (let k = 0; k < points.length; k += 2) found.push({ a: points[k], b: points[k + 1], face });
  }
  shape.planes.set(key, found);
  return found;
}

/** The part of segment a-b inside the box, or null. */
function clip(a, b, lo, hi) {
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) { if (a[i] < lo[i] - EPS || a[i] > hi[i] + EPS) return null; continue; }
    let from = (lo[i] - a[i]) / d, to = (hi[i] - a[i]) / d;
    if (from > to) [from, to] = [to, from];
    t0 = Math.max(t0, from); t1 = Math.min(t1, to);
    if (t0 > t1) return null;
  }
  return [t0, t1].map((t) => a.map((x, i) => x + t * (b[i] - x)));
}

const boundsOf = (points) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let i = 0; i < 3; i++) { if (p[i] < min[i]) min[i] = p[i]; if (p[i] > max[i]) max[i] = p[i]; }
  return { min, max };
};
const within = (a, b) => [0, 1, 2].every((i) => a.min[i] >= b.min[i] - FLAT && a.max[i] <= b.max[i] + FLAT);
const boxCorners = (lo, hi) => [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [0, 1, 2].map((i) => ((n >> i) & 1 ? hi[i] : lo[i])));

/** Is a point inside the body? Even-odd on the body's outline in the plane through it. */
function inside(shape, p) {
  let odd = false;
  for (const { a, b } of chords(shape, 0, p[0])) {
    if ((a[2] > p[2]) !== (b[2] > p[2]) && p[1] < a[1] + ((p[2] - a[2]) / (b[2] - a[2])) * (b[1] - a[1])) odd = !odd;
  }
  return odd;
}

/** The separate pieces of material in the box lo..hi: [{ points, bbox }]. */
PC.cellPieces = (shape, lo, hi) => {
  const key = `${lo}|${hi}`;
  const known = shape.cells.get(key);
  if (known) return known;
  // The part's own bounds carry rounding noise; only cuts clip exactly.
  const low = lo.map((x, i) => (x <= shape.bbox.min[i] + EPS ? x - FLAT : x));
  const high = hi.map((x, i) => (x >= shape.bbox.max[i] - EPS ? x + FLAT : x));
  const nodes = new Map(), points = [], parent = [], faceOf = [];
  const root = (n) => { while (parent[n] !== n) n = parent[n] = parent[parent[n]]; return n; };
  const node = (p) => {
    const x = Math.round(p[0] * 100 + 0.137), y = Math.round(p[1] * 100 + 0.137), z = Math.round(p[2] * 100 + 0.137);
    // A hash of the three, checked against the point found: no string is made per point.
    let k = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) | 0;
    let n = nodes.get(k);
    while (n !== undefined && !(Math.round(points[n][0] * 100 + 0.137) === x && Math.round(points[n][1] * 100 + 0.137) === y && Math.round(points[n][2] * 100 + 0.137) === z)) n = nodes.get(++k);
    if (n === undefined) { n = points.length; nodes.set(k, n); points.push(p); parent.push(n); faceOf.push(new Set()); }
    return n;
  };
  const join = (a, b, faces) => {
    const part = clip(a, b, low, high);
    if (!part) return;
    const [m, n] = part.map(node);
    for (const f of faces) { faceOf[m].add(f); faceOf[n].add(f); }
    parent[root(m)] = root(n);
  };
  for (const s of shape.segments) join(s.a, s.b, s.faces);
  const planes = [];
  for (let i = 0; i < 3; i++) {
    for (const v of [lo[i], hi[i]]) {
      if (v <= shape.bbox.min[i] + EPS || v >= shape.bbox.max[i] - EPS) continue;
      for (const c of chords(shape, i, v)) join(c.a, c.b, [c.face]);
      planes.push([i, v]);
    }
  }
  // Where two cuts meet, the line they share runs through the material between faces.
  for (const [i, v] of planes) {
    for (const [j, w] of planes) {
      if (j <= i) continue;
      const k = 3 - i - j;
      const points = chords(shape, i, v).filter(({ a, b }) => (a[j] < w) !== (b[j] < w))
        .map(({ a, b }) => { const t = (w - a[j]) / (b[j] - a[j]); const p = a.map((x, n) => x + t * (b[n] - x)); p[j] = w; return p; })
        .sort((p, q) => p[k] - q[k]);
      if (points.length % 2) continue;
      for (let n = 0; n < points.length; n += 2) join(points[n], points[n + 1], []);
    }
  }
  const groups = new Map();
  points.forEach((p, n) => {
    const r = root(n);
    const g = groups.get(r) || groups.set(r, { points: [], faces: new Set() }).get(r);
    g.points.push(p);
    for (const f of faceOf[n]) g.faces.add(f);
  });
  let found = [...groups.values()].map((g) => {
    // A closed curved face bulges past its edges: count its whole bounds within the cell.
    for (const name of g.faces) {
      const f = shape.faces.get(name);
      if (!f || f.planar || !f.seam || !f.bbox) continue;
      const min = f.bbox.min.map((x, i) => Math.max(x, lo[i])), max = f.bbox.max.map((x, i) => Math.min(x, hi[i]));
      if (min.every((x, i) => x <= max[i])) g.points.push(...boxCorners(min, max));
    }
    return { points: g.points, bbox: boundsOf(g.points) };
  });
  // A loop lying within another group's bounds (a hole's rim) belongs to that piece.
  const volume = (p) => p.bbox.max.reduce((v, m, i) => v * (m - p.bbox.min[i] + FLAT), 1);
  found.sort((a, b) => volume(b) - volume(a));
  const kept = [];
  for (const p of found) {
    const host = kept.find((k) => within(p.bbox, k.bbox));
    if (host) host.points.push(...p.points); else kept.push(p);
  }
  found = kept.filter((p) => p.bbox.max.every((m, i) => m - p.bbox.min[i] > 2 * FLAT));
  if (!found.length && !points.length && inside(shape, lo.map((x, i) => (x + hi[i]) / 2 + 0.001234))) {
    found = [{ points: boxCorners(lo, hi), bbox: { min: [...lo], max: [...hi] } }];
  }
  // Snap away the margin added at the part's own bounds.
  for (const p of found) {
    p.bbox = { min: p.bbox.min.map((x, i) => Math.max(x, lo[i])), max: p.bbox.max.map((x, i) => Math.min(x, hi[i])) };
  }
  shape.cells.set(key, found);
  return found;
};

function hull(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const ANGLES = [];
for (let k = 1; k < 360; k++) if (k !== 180) ANGLES.push(k / 2);
// Nearest to 45° first: the most room to spare for a long strip.
ANGLES.sort((a, b) => Math.abs((a % 90) - 45) - Math.abs((b % 90) - 45) || a - b);

/** Dimensions that fit the usable volume with some side down, the sides square to the bed. */
PC.fitsTurned = (dims, usable) => PERMS.some((p) => dims.every((d, i) => d <= usable[p[i]] + EPS));

/**
 * How a piece (its points) fits: {} square to the bed, { up, angle } turned about the vertical
 * (`up`: the part's axis that points up) when `turn` allows it, or null.
 */
PC.fit = (points, usable, turn) => {
  const { min, max } = boundsOf(points);
  const dims = max.map((m, i) => m - min[i]);
  if (PC.fitsTurned(dims, usable)) return {};
  // Nothing longer than the bed's diagonal lies on it at any angle.
  if (!turn || Math.max(...dims) > Math.hypot(...usable) + EPS) return null;
  for (const k of [2, 1, 0]) {
    if (dims[k] > usable[2] + EPS) continue;
    const [u, v] = [0, 1, 2].filter((i) => i !== k);
    const outline = hull(points.map((p) => [p[u], p[v]]));
    for (const angle of ANGLES) {
      const c = Math.cos((angle * Math.PI) / 180), s = Math.sin((angle * Math.PI) / 180);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [a, b] of outline) {
        const x = a * c - b * s, y = a * s + b * c;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 - x0 <= usable[0] + EPS && y1 - y0 <= usable[1] + EPS) return { up: "XYZ"[k], angle };
    }
  }
  return null;
};

/**
 * The picked face that belongs to a joint's wall: it runs across the cut (so it can name a side),
 * reaches the cut, and borders the joint's face. joint: { axis, at, bbox: in the cut's (u, v) }.
 */
PC.pickedFace = (faces, joint) => {
  const i = PC.axisIndex(joint.axis);
  let best = null, nearest = 0.5;
  for (const f of faces) {
    if (PC.parseDirection(f.side).axis === joint.axis) continue;
    if (f.bbox.min[i] > joint.at + EPS || f.bbox.max[i] < joint.at - EPS) continue;
    const lo = PC.toUV(joint.axis, f.bbox.min), hi = PC.toUV(joint.axis, f.bbox.max);
    const gap = Math.hypot(...[0, 1].map((k) => Math.max(0, lo[k] - joint.bbox.max[k], joint.bbox.min[k] - hi[k])));
    if (gap < nearest) { best = f; nearest = gap - 1e-9; }
  }
  return best;
};

if (typeof module !== "undefined") module.exports = PC;
