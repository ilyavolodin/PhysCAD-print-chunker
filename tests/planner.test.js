const test = require("node:test");
const assert = require("node:assert/strict");
const PC = require("./load");

const volume = { size: [256, 256, 256], margin: 5 };
const box = (x, y, z) => ({ min: [0, 0, 0], max: [x, y, z] });
const plan = (bbox, extra = {}) => PC.planCuts(bbox, { ...volume, protrusion: 0, ...extra });

test("P1 a part that fits gets no cuts", () => {
  const p = plan(box(100, 100, 100));
  assert.equal(p.cuts.length, 0);
  assert.equal(p.chunks.length, 1);
  assert.ok(p.chunks[0].fits);
});

test("P2 long bezel is cut into 4 equal chunks", () => {
  const p = plan(box(755, 44, 61), { protrusion: 8 });
  assert.deepEqual(p.cuts.map((c) => c.axis), ["X", "X", "X"]);
  assert.deepEqual(p.cuts.map((c) => c.at), [188.75, 377.5, 566.25]);
  assert.equal(p.chunks.length, 4);
  for (const c of p.chunks) assert.ok(c.fits && c.size[0] + 8 <= 246);
});

test("P3 short bezel gets one cut", () => {
  const p = plan(box(44, 461, 61), { protrusion: 8 });
  assert.deepEqual(p.cuts, [{ axis: "Y", at: 230.5 }]);
});

test("P4 a part that fits only when turned gets no cuts", () => {
  const p = PC.planCuts(box(40, 40, 240), { size: [250, 100, 100], margin: 0, protrusion: 0 });
  assert.equal(p.cuts.length, 0);
});

test("P5 protrusion changes the count at a boundary", () => {
  assert.equal(plan(box(492, 40, 40)).cuts.length, 1);
  assert.equal(plan(box(492, 40, 40), { protrusion: 8 }).cuts.length, 2);
});

test("P6 a large plate is cut on two axes", () => {
  const p = plan(box(600, 500, 5));
  assert.deepEqual([...new Set(p.cuts.map((c) => c.axis))].sort(), ["X", "Y"]);
  assert.equal(p.cuts.length, 4);
  assert.equal(p.chunks.length, 9);
  assert.ok(p.chunks.every((c) => c.fits));
});

test("cuts are placed in world coordinates", () => {
  const p = plan({ min: [-377.5, 0, 0], max: [377.5, 44, 61] }, { protrusion: 8 });
  assert.deepEqual(p.cuts.map((c) => c.at), [-188.75, 0, 188.75]);
});

test("P7 impossible build volume is refused", () => {
  assert.throws(() => PC.planCuts(box(10, 10, 10), { size: [0, 256, 256], margin: 0 }), /build volume/i);
  assert.throws(() => PC.planCuts(box(10, 10, 10), { size: [256, 256, 256], margin: 128 }), /margin/i);
  assert.throws(() => PC.planCuts(box(900, 40, 40), { size: [256, 256, 256], margin: 5, protrusion: 250 }), /fit/i);
});

test("P8 edited cuts are validated", () => {
  const b = box(600, 40, 40);
  assert.throws(() => PC.checkCuts(b, [{ axis: "X", at: 700 }], volume), /outside/i);
  assert.throws(() => PC.checkCuts(b, [{ axis: "X", at: 300 }, { axis: "X", at: 305 }], volume), /apart/i);
  assert.throws(() => PC.checkCuts(b, [{ axis: "Q", at: 300 }], volume), /axis/i);
  const p = PC.checkCuts(b, [{ axis: "X", at: 100 }], volume);
  assert.deepEqual(p.chunks.map((c) => c.fits), [true, false]);
});

test("protrusion counts only against chunks on side A of a cut", () => {
  const p = PC.checkCuts(box(480, 40, 40), [{ axis: "X", at: 240 }], { ...volume, protrusion: 10 });
  assert.deepEqual(p.chunks.map((c) => c.fits), [false, true]);
});
