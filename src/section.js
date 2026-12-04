// Cut faces as 2D regions in a cut's (u, v) (SPEC 4.2).
const PC = (globalThis.PC ||= {});

const TOL = 0.01;
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** inspect.edgePoints' answer as a list of points; a closed edge ends back at its start. */
PC.edgeLine = ({ closed, points }) => {
  const line = points.map((p) => p.point);
  if (closed && Math.hypot(...line[0].map((x, i) => x - line[line.length - 1][i])) > TOL) line.push(line[0]);
  return line;
};

/** Edges (each a list of points, any order and direction) joined into closed loops. */
PC.chainLoops = (lines, tol = TOL) => {
  const left = lines.map((l) => l.slice());
  const loops = [];
  while (left.length) {
    const loop = left.shift();
    while (dist2(loop[0], loop[loop.length - 1]) > tol) {
      const end = loop[loop.length - 1];
      let best = -1, reverse = false, d = tol;
      left.forEach((l, i) => {
        if (dist2(l[0], end) <= d) { best = i; d = dist2(l[0], end); reverse = false; }
        if (dist2(l[l.length - 1], end) <= d) { best = i; d = dist2(l[l.length - 1], end); reverse = true; }
      });
      if (best < 0) throw new Error("A cut face's outline isn't closed");
      const [next] = left.splice(best, 1);
      if (reverse) next.reverse();
      loop.push(...next.slice(1));
    }
    loop.pop();
    loops.push(loop);
  }
  return loops;
};

function segmentDistance(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Does the segment a-b touch the box? (Liang-Barsky) */
function segmentInBox(a, b, min, max) {
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 2; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) { if (a[i] < min[i] || a[i] > max[i]) return false; continue; }
    let lo = (min[i] - a[i]) / d, hi = (max[i] - a[i]) / d;
    if (lo > hi) [lo, hi] = [hi, lo];
    t0 = Math.max(t0, lo); t1 = Math.min(t1, hi);
    if (t0 > t1) return false;
  }
  return true;
}

function inside(p, segments) {
  let odd = false;
  for (const [a, b] of segments) {
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) odd = !odd;
  }
  return odd;
}

const loopArea = (l) => Math.abs(l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const segmentsOf = (loop) => loop.map((p, i) => [p, loop[(i + 1) % loop.length]]);

/** The area inside the loops (even-odd, so holes work). distance: positive inside. */
PC.region = (loops) => {
  const segments = loops.flatMap(segmentsOf);
  const pts = loops.flat();
  const bbox = { min: [0, 1].map((i) => Math.min(...pts.map((p) => p[i]))), max: [0, 1].map((i) => Math.max(...pts.map((p) => p[i]))) };
  const area = loops.reduce((s, l, i) => {
    const others = loops.filter((_, j) => j !== i).flatMap(segmentsOf);
    return s + (inside(l[0], others) ? -loopArea(l) : loopArea(l));
  }, 0);
  return {
    bbox, area,
    distance(p) {
      let d = Infinity;
      for (const [a, b] of segments) d = Math.min(d, segmentDistance(p, a, b));
      return inside(p, segments) ? d : -d;
    },
    fitsRect(min, max) {
      const lo = [min[0] + 1e-6, min[1] + 1e-6], hi = [max[0] - 1e-6, max[1] - 1e-6];
      if (!inside([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2], segments)) return false;
      return !segments.some(([a, b]) => segmentInBox(a, b, lo, hi));
    },
  };
};

const both = (a, b) => {
  const bbox = { min: [0, 1].map((i) => Math.max(a.bbox.min[i], b.bbox.min[i])), max: [0, 1].map((i) => Math.min(a.bbox.max[i], b.bbox.max[i])) };
  if (bbox.min[0] >= bbox.max[0] || bbox.min[1] >= bbox.max[1]) return null;
  const region = {
    bbox, area: Math.min(a.area, b.area),
    distance: (p) => Math.min(a.distance(p), b.distance(p)),
    fitsRect: (min, max) => a.fitsRect(min, max) && b.fitsRect(min, max),
  };
  for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
    const p = [0, 1].map((k) => bbox.min[k] + ((bbox.max[k] - bbox.min[k]) * (k ? j : i)) / 20);
    if (region.distance(p) > 0) return region;
  }
  return null;
};

/** Faces of side A and side B that touch: [{ a, b, region }], the region being what both share. */
PC.pairRegions = (as, bs) => {
  const pairs = [];
  as.forEach((ra, a) => bs.forEach((rb, b) => {
    const region = both(ra, rb);
    if (region) pairs.push({ a, b, region });
  }));
  return pairs;
};

if (typeof module !== "undefined") module.exports = PC;
