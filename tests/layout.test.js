const test = require("node:test");
const assert = require("node:assert/strict");
const PC = require("./load");

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const apart = (d) => (p, q) => dist(p, q) >= d - 1e-9;
const discs = (region, r, wall, count) => PC.pickSites(PC.discCandidates(region, r + wall), count, apart(2 * r + wall));
const centred = ([a, b], [u, v]) => assert.ok(Math.abs((a[0] + b[0]) / 2 - u) < 0.5 && Math.abs((a[1] + b[1]) / 2 - v) < 0.5, `${a} / ${b}`);

test("L1 two discs respect wall and spacing", () => {
  const region = PC.region([rect(0, 0, 40, 30)]);
  const p = discs(region, 3, 2, 2);
  assert.equal(p.length, 2);
  for (const c of p) assert.ok(region.distance(c) >= 5 - 1e-9);
  assert.ok(dist(p[0], p[1]) >= 20, "spread apart");
});

test("L2 a region that is too thin gets none", () => {
  assert.deepEqual(discs(PC.region([rect(0, 0, 40, 6)]), 3, 2, 2), []);
});

test("L3 no disc falls in a hole", () => {
  const region = PC.region([rect(0, 0, 40, 40), rect(10, 10, 30, 30)]);
  const p = discs(region, 2, 1, 4);
  assert.equal(p.length, 4);
  for (const c of p) assert.ok(region.distance(c) >= 3 - 1e-9);
});

test("L4 an L-shaped region, deterministic", () => {
  const region = PC.region([[[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]]]);
  const p = discs(region, 2, 1.5, 2);
  assert.equal(p.length, 2);
  for (const c of p) assert.ok(region.distance(c) >= 3.5 - 1e-9);
  assert.deepEqual(discs(region, 2, 1.5, 2), p);
});

test("L5 rectangle placement respects the wall", () => {
  const region = PC.region([rect(0, 0, 30, 12)]);
  const c = PC.rectCandidates(region, { min: [-4, -2], max: [4, 2] }, 1.5);
  assert.ok(c.length > 0);
  for (const { pos: [u, v] } of c) assert.ok(u >= 5.5 - 1e-9 && u <= 24.5 + 1e-9 && v >= 3.5 - 1e-9 && v <= 8.5 + 1e-9);
  assert.deepEqual(PC.rectCandidates(region, { min: [-4, -6], max: [4, 6] }, 1.5), []);
});

test("L6 two discs sit evenly about the middle, with wall to spare", () => {
  const region = PC.region([rect(0, 0, 40, 30)]);
  const p = discs(region, 3, 2, 2);
  centred(p, [20, 15]);
  for (const c of p) assert.ok(region.distance(c) >= 7, `${c} hugs the edge`);
});

test("L7 a face where only the two extremes fit still gets both", () => {
  const p = discs(PC.region([rect(0, 0, 20, 10.2)]), 2.65, 1.6, 2);
  assert.equal(p.length, 2);
});

test("L8 a single disc takes the deepest point", () => {
  const [c] = discs(PC.region([rect(0, 0, 30, 30)]), 3, 2, 1);
  assert.deepEqual(c, [15, 15]);
});
