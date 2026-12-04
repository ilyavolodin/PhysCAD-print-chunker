// Fit check and cut planning (SPEC 4.1).
const PC = (globalThis.PC ||= {});

const EPS = 1e-6;
const NEAR = 3; // mm: a cut this close to a corner of the part makes a sliver
PC.MIN_CHUNK = 10;

PC.usableVolume = ({ size, margin = 0 }) => {
  if (!Array.isArray(size) || size.length !== 3 || !size.every((s) => s > 0)) throw new Error("The build volume needs three sizes above 0");
  if (!(margin >= 0) || size.some((s) => s - 2 * margin <= 0)) throw new Error("The margin leaves no room in the build volume");
  return size.map((s) => s - 2 * margin);
};

/** A piece's points, with what its connectors add past each upper cut. */
function reach(piece, upper, protrusion) {
  if (!protrusion) return piece.points;
  const out = piece.points.slice();
  for (let i = 0; i < 3; i++) {
    if (upper[i] === null) continue;
    for (const p of piece.points) if (Math.abs(p[i] - upper[i]) < 0.02) { const q = p.slice(); q[i] += protrusion; out.push(q); }
  }
  return out;
}

/** The pieces of one grid cell, each with how it fits. `cut[i]`: the cell ends at a cut on axis i. */
function fitCell(shape, lo, hi, cut, job) {
  return PC.cellPieces(shape, lo, hi).map((piece) => ({
    piece, fit: PC.fit(reach(piece, hi.map((x, i) => (cut[i] ? x : null)), job.protrusion), job.usable, job.turn),
  }));
}

/** The intervals an axis is divided into by these cut positions. */
const intervals = (shape, i, at) => {
  const edges = [shape.bbox.min[i], ...at, shape.bbox.max[i]];
  return edges.slice(1).map((hi, k) => ({ lo: edges[k], hi, k, cut: k < edges.length - 2 }));
};

/** Every piece the cuts give. cuts: [[x positions], [y], [z]], each sorted. */
function pieces(job, cuts) {
  const [xs, ys, zs] = cuts.map((at, i) => intervals(job.shape, i, at));
  const out = [];
  for (const x of xs) for (const y of ys) for (const z of zs) {
    const s = [x, y, z];
    for (const { piece, fit } of fitCell(job.shape, s.map((a) => a.lo), s.map((a) => a.hi), s.map((a) => a.cut), job)) {
      const { min, max } = piece.bbox;
      const chunk = { index: s.map((a) => a.k), min, max, size: max.map((m, i) => PC.round(m - min[i])), fits: !!fit };
      if (fit && fit.angle !== undefined) chunk.turn = fit;
      out.push(chunk);
    }
  }
  return out;
}

const nearCorner = (shape, i, at) => (shape.corners[i].some((c) => Math.abs(c - at) < NEAR) ? 1 : 0);
const add = (a, b) => a.map((x, k) => x + b[k]);
/** Scores are compared part by part: pieces, turned pieces, cuts, cuts near corners, uneven spacing. */
const better = (a, b) => {
  if (!b) return true;
  for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 1e-6) return a[k] < b[k];
  return false;
};

function score(job, cuts) {
  const all = pieces(job, cuts);
  if (!all.every((c) => c.fits)) return null;
  const s = [all.length, all.filter((c) => c.turn).length, 0, 0, 0];
  cuts.forEach((at, i) => {
    s[2] += at.length;
    for (const a of at) s[3] += nearCorner(job.shape, i, a);
    for (const part of intervals(job.shape, i, at)) s[4] += (part.hi - part.lo) ** 2;
  });
  return s;
}

const evenly = (lo, d, n) => Array.from({ length: n }, (_, k) => PC.round(lo + (d * (k + 1)) / (n + 1)));
/** n cuts leaving every chunk the same length once the connectors are counted. */
const printedEvenly = (lo, d, n, p) => Array.from({ length: n }, (_, k) => PC.round(lo + ((d - p) * (k + 1)) / (n + 1)));

/** Cut positions worth trying on an axis. */
function positions(job, i) {
  const lo = job.shape.bbox.min[i], hi = job.shape.bbox.max[i], d = hi - lo;
  const out = [];
  const step = Math.max(2, d / 40);
  for (let x = lo + step; x < hi; x += step) out.push(x);
  for (const u of new Set(job.usable)) out.push(lo + u - job.protrusion, hi - u, lo + u, hi - u - job.protrusion);
  for (let n = 1; n <= job.most[i]; n++) out.push(...evenly(lo, d, n), ...printedEvenly(lo, d, n, job.protrusion));
  const inner = out.map(PC.round).filter((x) => x - lo >= PC.MIN_CHUNK && hi - x >= PC.MIN_CHUNK).sort((a, b) => a - b);
  return [lo, ...inner.filter((x, k) => !k || x - inner[k - 1] > 0.01), hi];
}

/** The best cuts on one axis, the other axes' cuts held (shortest path over cut positions). */
function along(job, a, cuts) {
  const at = positions(job, a), end = at.length - 1;
  const others = [0, 1, 2].map((i) => (i === a ? null : intervals(job.shape, i, cuts[i])));
  const cells = [];
  const walk = (i, s) => {
    if (i === 3) { cells.push(s); return; }
    if (i === a) walk(i + 1, [...s, null]);
    else for (const part of others[i]) walk(i + 1, [...s, part]);
  };
  walk(0, []);
  const shortest = Math.max(PC.MIN_CHUNK, job.protrusion + 0.01);
  const best = [{ s: [0, 0, 0, 0, 0] }];
  for (let from = 0; from < end; from++) {
    if (!best[from]) continue;
    for (let to = from + 1; to <= end; to++) {
      const length = at[to] - at[from];
      if (length < shortest - EPS) continue;
      const isCut = to < end;
      let count = 0, turned = 0, ok = true, hopeless = false;
      for (const s of cells) {
        const lo = s.map((p, i) => (i === a ? at[from] : p.lo)), hi = s.map((p, i) => (i === a ? at[to] : p.hi));
        const flags = s.map((p, i) => (i === a ? isCut : p.cut));
        for (const { fit } of fitCell(job.shape, lo, hi, flags, job)) {
          count++;
          if (!fit) ok = false;
          else if (fit.angle !== undefined) turned++;
        }
        if (!ok) {
          // Longer still can't help once it's too big even without this cut's connectors.
          hopeless = !isCut || fitCell(job.shape, lo, hi, flags.map((f, i) => i !== a && f), job).some((r) => !r.fit);
          break;
        }
      }
      if (hopeless) break;
      if (!ok) continue;
      const s = add(best[from].s, [count, turned, isCut ? 1 : 0, isCut ? nearCorner(job.shape, a, at[to]) : 0, length ** 2]);
      if (better(s, best[to] && best[to].s)) best[to] = { s, from };
    }
  }
  if (!best[end]) return null;
  const found = [];
  for (let k = best[end].from; k > 0; k = best[k].from) found.unshift(at[k]);
  return cuts.map((c, i) => (i === a ? found : c));
}

/** The cuts giving the fewest pieces that all fit: [[x], [y], [z]], or null. */
function search(job) {
  const { bbox } = job.shape;
  const d = bbox.max.map((m, i) => m - bbox.min[i]);
  const long = [0, 1, 2].filter((i) => d[i] > Math.min(...job.usable) + EPS);
  const options = [0, 1, 2].map((i) => {
    const out = [[]];
    if (long.includes(i)) for (let n = 1; n <= job.most[i]; n++) {
      const a = evenly(bbox.min[i], d[i], n), b = printedEvenly(bbox.min[i], d[i], n, job.protrusion);
      out.push(a);
      if (job.protrusion) out.push(b);
    }
    return out;
  });
  let best = null, bestScore = null;
  const consider = (cuts) => {
    const s = cuts && score(job, cuts);
    if (s && better(s, bestScore)) { best = cuts; bestScore = s; return true; }
    return false;
  };
  for (const a of long) {
    const [u, v] = [0, 1, 2].filter((i) => i !== a);
    for (const p of options[u]) for (const q of options[v]) {
      const cuts = [[], [], []];
      cuts[u] = p; cuts[v] = q;
      consider(along(job, a, cuts));
    }
  }
  for (let round = 0, improved = true; best && improved && round < 3; round++) {
    improved = false;
    for (const a of long) improved = consider(along(job, a, best)) || improved;
  }
  return best;
}

function newJob(bbox, { size, margin = 0, protrusion = 0, turn = false, shape }) {
  const usable = PC.usableVolume({ size, margin });
  const room = Math.max(...usable) - protrusion;
  const most = bbox.max.map((m, i) => (room >= PC.MIN_CHUNK ? Math.min(8, Math.ceil((m - bbox.min[i]) / room)) : 0));
  return { shape: shape || PC.boxShape(bbox), usable, protrusion, turn, most, room };
}

const listed = (cuts) => cuts.flatMap((at, i) => at.map((x) => ({ axis: PC.AXES[i], at: PC.round(x) })));

/** The cuts that make a part printable in as few pieces as possible. */
PC.planCuts = (bbox, options) => {
  const job = newJob(bbox, options);
  const none = [[], [], []];
  const whole = pieces(job, none);
  const d = bbox.max.map((m, i) => m - bbox.min[i]);
  if (PC.fitsTurned(d, job.usable) || (whole.length && whole.every((c) => c.fits))) return { cuts: [], chunks: whole };
  if (job.room < PC.MIN_CHUNK) throw new Error("This part can't be made to fit: the connectors stick out further than the build volume allows");
  const found = search(job)
    // Nothing found: a close grid, with whatever is still too big marked.
    || d.map((x, i) => (x > Math.min(...job.usable) ? printedEvenly(bbox.min[i], x, Math.max(0, Math.ceil(x / job.room) - 1), job.protrusion) : []));
  return { cuts: listed(found), chunks: pieces(job, found) };
};

/** Cuts the person edited: sorted, validated, with the pieces they give. */
PC.checkCuts = (bbox, cuts, options) => {
  const job = newJob(bbox, options);
  const sorted = cuts.map((c) => ({ axis: c.axis, at: Number(c.at) }))
    .sort((a, b) => PC.axisIndex(a.axis) - PC.axisIndex(b.axis) || a.at - b.at);
  sorted.forEach((c, k) => {
    const i = PC.axisIndex(c.axis);
    if (!(c.at > bbox.min[i] && c.at < bbox.max[i])) throw new Error(`The cut at ${c.axis} = ${c.at} is outside the part`);
    const prev = sorted[k - 1] && sorted[k - 1].axis === c.axis ? sorted[k - 1].at : bbox.min[i];
    const next = sorted[k + 1] && sorted[k + 1].axis === c.axis ? sorted[k + 1].at : bbox.max[i];
    if (c.at - prev < PC.MIN_CHUNK - EPS || next - c.at < PC.MIN_CHUNK - EPS) throw new Error(`Cuts must be at least ${PC.MIN_CHUNK} mm apart and from the part's ends`);
  });
  return { cuts: sorted, chunks: pieces(job, PC.AXES.map((axis) => sorted.filter((c) => c.axis === axis).map((c) => c.at))) };
};

if (typeof module !== "undefined") module.exports = PC;
