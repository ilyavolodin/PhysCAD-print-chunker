const test = require("node:test");
const assert = require("node:assert/strict");
const PC = require("./load");

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const edgesOf = (pts) => pts.map((p, i) => [p, pts[(i + 1) % pts.length]]);
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test("S1 shuffled, reversed edges chain into one loop", () => {
  const [a, b, c, d] = edgesOf(rect(0, 0, 40, 30));
  const loops = PC.chainLoops([c, [...a].reverse(), d, [...b].reverse()]);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 4);
});

test("S2 an open chain is refused", () => {
  assert.throws(() => PC.chainLoops(edgesOf(rect(0, 0, 40, 30)).slice(0, 3)), /closed/i);
});

test("S3 a square with a hole", () => {
  const r = PC.region(PC.chainLoops([...edgesOf(rect(0, 0, 40, 40)), ...edgesOf(rect(15, 15, 25, 25))]));
  near(r.distance([5, 20]), 5);
  near(r.distance([20, 20]), -5);
  near(r.distance([-3, 20]), -3);
  near(r.area, 1500);
  assert.deepEqual(r.bbox, { min: [0, 0], max: [40, 40] });
  assert.equal(r.fitsRect([1, 1], [10, 10]), true);
  assert.equal(r.fitsRect([10, 10], [30, 30]), false, "a hole inside the rectangle");
  assert.equal(r.fitsRect([-1, 1], [10, 10]), false);
});

test("S4 separate faces pair up by overlap, and the joint is what both share", () => {
  const A = [PC.region([rect(0, 0, 20, 20)]), PC.region([rect(40, 0, 60, 20)])];
  const B = [PC.region([rect(42, 0, 62, 20)]), PC.region([rect(0, 0, 20, 20)])];
  const pairs = PC.pairRegions(A, B);
  assert.deepEqual(pairs.map((p) => [p.a, p.b]), [[0, 1], [1, 0]]);
  near(pairs[1].region.distance([43, 10]), 1);
  assert.deepEqual(pairs[1].region.bbox, { min: [42, 0], max: [60, 20] });
});

test("S6 a full circle, whose points don't repeat the start, closes", () => {
  // As inspect.edgePoints answers for a closed edge.
  const points = Array.from({ length: 48 }, (_, i) => ({ point: [200, 5 * Math.cos((i / 48) * 2 * Math.PI), 5 * Math.sin((i / 48) * 2 * Math.PI)] }));
  const line = PC.edgeLine({ closed: true, points }).map((p) => PC.toUV("X", p));
  const r = PC.region(PC.chainLoops([line]));
  near(r.distance([0, 0]), 5, 0.02);
});

test("S5 a sampled arc edge bounds the region correctly", () => {
  const arc = [];
  for (let i = 0; i <= 48; i++) arc.push([40 * Math.cos((i / 48) * (Math.PI / 2)), 40 * Math.sin((i / 48) * (Math.PI / 2))]);
  const r = PC.region(PC.chainLoops([arc, [[0, 40], [0, 0]], [[0, 0], [40, 0]]]));
  near(r.distance([25, 25]), 40 - Math.hypot(25, 25), 0.03);
  assert.ok(r.distance([35, 35]) < 0);
});
