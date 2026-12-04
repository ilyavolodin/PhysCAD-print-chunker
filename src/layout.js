// Where connectors go on a cut face (SPEC 4.3). Candidates are { pos: [u, v], score }.
const PC = (globalThis.PC ||= {});

PC.steps = (lo, hi, size) => {
  if (hi < lo - 1e-9) return [];
  const step = Math.max(0.25, size / 150);
  const n = Math.max(1, Math.ceil((hi - lo) / step));
  return Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
};

function grid(region, lo, hi, test) {
  const size = Math.max(region.bbox.max[0] - region.bbox.min[0], region.bbox.max[1] - region.bbox.min[1]);
  const out = [];
  for (const u of PC.steps(lo[0], hi[0], size)) for (const v of PC.steps(lo[1], hi[1], size)) {
    const score = test([u, v]);
    if (score !== null) out.push({ pos: [PC.round(u), PC.round(v)], score });
  }
  return out;
}

/** Centres at least `need` from the outline. score: that distance. */
PC.discCandidates = (region, need) => grid(region,
  region.bbox.min.map((m) => m + need), region.bbox.max.map((m) => m - need),
  (p) => { const d = region.distance(p); return d >= need - 1e-9 ? d : null; });

/** Centres where the rectangle (offsets from the centre) plus minWall lies in the region. */
PC.rectCandidates = (region, rect, minWall) => grid(region,
  [0, 1].map((i) => region.bbox.min[i] - rect.min[i] + minWall),
  [0, 1].map((i) => region.bbox.max[i] - rect.max[i] - minWall),
  (p) => region.fitsRect([0, 1].map((i) => p[i] + rect.min[i] - minWall), [0, 1].map((i) => p[i] + rect.max[i] + minWall))
    ? region.distance(p) : null);

/**
 * The next candidate. One connector: the best score. Several: the first farthest from the middle
 * of the face, each further one farthest from those chosen. null: no room.
 */
PC.nextSite = (candidates, chosen, separated, count = 2) => {
  const middle = [0, 1].map((i) => {
    let lo = Infinity, hi = -Infinity;
    for (const c of candidates) { lo = Math.min(lo, c.pos[i]); hi = Math.max(hi, c.pos[i]); }
    return (lo + hi) / 2;
  });
  const from = chosen.length ? chosen : [middle];
  let best = null, bestFar = -1;
  for (const c of candidates) {
    if (!chosen.every((p) => separated(p, c.pos))) continue;
    const far = count < 2 ? 0 : Math.min(...from.map((p) => Math.hypot(p[0] - c.pos[0], p[1] - c.pos[1])));
    if (!best || far > bestFar + 1e-9 || (far > bestFar - 1e-9 && c.score > best.score + 1e-9)) { best = c; bestFar = far; }
  }
  return best;
};

const greedy = (candidates, count, separated) => {
  const chosen = [];
  while (chosen.length < count) {
    const c = PC.nextSite(candidates, chosen, separated, count);
    if (!c) break;
    chosen.push(c.pos);
  }
  return chosen;
};

/** The candidates with wall to spare, if they hold as many connectors as all of them do; else all. */
PC.preferred = (candidates, count, separated) => {
  if (count < 2 || !candidates.length) return candidates;
  let lo = Infinity, hi = -Infinity;
  for (const c of candidates) { lo = Math.min(lo, c.score); hi = Math.max(hi, c.score); }
  const roomy = candidates.filter((c) => c.score >= lo + (hi - lo) * 0.4 - 1e-9);
  return greedy(roomy, count, separated).length >= greedy(candidates, count, separated).length ? roomy : candidates;
};

PC.pickSites = (candidates, count, separated) => greedy(PC.preferred(candidates, count, separated), count, separated);

if (typeof module !== "undefined") module.exports = PC;
