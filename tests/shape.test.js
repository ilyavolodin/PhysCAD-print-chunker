const test = require("node:test");
const assert = require("node:assert/strict");
const PC = require("./load");
const { frame } = require("./shapes");

const volume = { size: [256, 256, 256], margin: 5 };
const bezels = () => frame(757, 463, 44, 60);
const plan = (shape, extra = {}) => PC.planCuts(shape.bbox, { ...volume, protrusion: 8, shape, ...extra });
const cutsOn = (p, axis) => p.cuts.filter((c) => c.axis === axis).map((c) => c.at);
const cell = (shape, x, y) => PC.cellPieces(shape, [x[0], y[0], shape.bbox.min[2]], [x[1], y[1], shape.bbox.max[2]]);

test("G1 a slab through a frame holds two separate walls", () => {
  const found = cell(bezels(), [-100, 100], [-231.5, 231.5]);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((p) => [Math.round(p.bbox.min[1] * 10) / 10, Math.round(p.bbox.max[1] * 10) / 10]).sort((a, b) => a[0] - b[0]), [[-231.5, -187.5], [187.5, 231.5]]);
});

test("G2 a corner of a frame is one L-shaped piece", () => {
  const found = cell(bezels(), [-378.5, -140], [0, 231.5]);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].bbox.max.map(Math.round), [-140, 232, 60]);
});

test("G3 the middle of a plate is material, though no edge crosses it", () => {
  const shape = PC.boxShape({ min: [0, 0, 0], max: [600, 500, 5] });
  const found = PC.cellPieces(shape, [200, 200, 0], [400, 300, 5]);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].bbox, { min: [200, 200, 0], max: [400, 300, 5] });
});

test("G4 a cell with nothing in it has no pieces", () => {
  assert.equal(cell(bezels(), [-100, 100], [-100, 100]).length, 0);
});

test("G5 a long strip fits only when turned on the bed", () => {
  const strip = [[0, 0, 0], [280, 0, 0], [280, 44, 0], [0, 44, 60]];
  assert.equal(PC.fit(strip, [246, 246, 246], false), null);
  const turned = PC.fit(strip, [246, 246, 246], true);
  assert.equal(turned.up, "Z");
  assert.ok(turned.angle > 30 && turned.angle < 60, String(turned.angle));
  assert.equal(PC.fit([[0, 0, 0], [320, 0, 0], [320, 44, 0], [0, 44, 60]], [246, 246, 246], true), null);
});

test("F1 square on the bed: a frame in 8 pieces with pins", () => {
  const p = plan(bezels());
  assert.equal(p.chunks.length, 8);
  assert.ok(p.chunks.every((c) => c.fits && !c.turn));
});

test("F2 cuts are spaced unevenly where that saves pieces: 8 with a 16 mm lap", () => {
  const p = plan(bezels(), { protrusion: 16 });
  assert.equal(p.chunks.length, 8);
  assert.ok(p.chunks.every((c) => c.fits));
  assert.equal(cutsOn(p, "Y").length, 1);
});

test("F3 turned on the bed: a frame in 6 pieces", () => {
  for (const protrusion of [8, 16]) {
    const p = plan(bezels(), { protrusion, turn: true });
    assert.equal(p.chunks.length, 6, `protrusion ${protrusion}`);
    assert.ok(p.chunks.every((c) => c.fits));
    assert.equal(p.chunks.filter((c) => c.turn).length, 2);
    assert.equal(cutsOn(p, "X").length, 2);
    assert.equal(cutsOn(p, "Y").length, 1);
  }
});

test("F4 edited cuts are checked against the real shape", () => {
  const shape = bezels();
  const p = PC.checkCuts(shape.bbox, [{ axis: "X", at: -145 }, { axis: "X", at: 145 }, { axis: "Y", at: 0 }], { ...volume, protrusion: 8, turn: true, shape });
  assert.equal(p.chunks.length, 6);
  assert.ok(p.chunks.every((c) => c.fits));
  const square = PC.checkCuts(shape.bbox, p.cuts, { ...volume, protrusion: 8, shape });
  assert.equal(square.chunks.filter((c) => !c.fits).length, 2);
});

const wallFaces = [
  { face: "left", side: "+X", bbox: { min: [-334, -187, 9], max: [-334, 187, 54] } },
  { face: "right", side: "-X", bbox: { min: [334, -187, 9], max: [334, 187, 54] } },
  { face: "front", side: "+Y", bbox: { min: [-334, -187, 9], max: [334, -187, 54] } },
  { face: "back", side: "-Y", bbox: { min: [-334, 187, 9], max: [334, 187, 54] } },
];
const joint = (axis, at, min, max) => ({ axis, at, bbox: { min, max } });

test("W1 each joint takes the face picked on its own wall", () => {
  // (u, v): an X cut has (Y, Z), a Y cut has (X, Z).
  assert.equal(PC.pickedFace(wallFaces, joint("X", 100, [187, 0], [231, 60])).face, "back");
  assert.equal(PC.pickedFace(wallFaces, joint("X", 100, [-231, 0], [-187, 60])).face, "front");
  assert.equal(PC.pickedFace(wallFaces, joint("Y", 0, [334, 0], [378, 60])).face, "right");
  assert.equal(PC.pickedFace(wallFaces, joint("Y", 0, [-378, 0], [-334, 60])).face, "left");
});

test("W2 a wall with no picked face gets none", () => {
  assert.equal(PC.pickedFace(wallFaces.slice(0, 1), joint("Y", 0, [334, 0], [378, 60])), null);
  assert.equal(PC.pickedFace(wallFaces.slice(0, 1), joint("X", 100, [187, 0], [231, 60])), null);
});
