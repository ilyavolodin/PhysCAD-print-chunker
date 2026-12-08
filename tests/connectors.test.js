const test = require("node:test");
const assert = require("node:assert/strict");
const PC = require("./load");

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
// A 40 (Y) x 30 (Z) bar cut across X at 200.
const ctx = () => ({ axis: "X", at: 200, region: PC.region([rect(0, 0, 40, 30)]), partBox: { min: [0, 0, 0], max: [600, 40, 30] } });
const make = (settings) => PC.connector(PC.connectorSettings(settings), ctx());
const lo = (c) => c.origin[0];
const hi = (c) => c.origin[0] + c.h;

test("H1 every bolt size has all its values", () => {
  for (const s of ["M2", "M2.5", "M3", "M4", "M5", "M6", "M8"]) {
    const h = PC.hardware(s);
    for (const k of ["clearance", "head", "headHeight", "insertHole", "insertLength"]) assert.ok(h[k] > 0, `${s}.${k}`);
  }
  assert.equal(PC.hardware("M3", { insertHole: 4.2 }).insertHole, 4.2);
  assert.throws(() => PC.hardware("M7"), /M7/);
});

test("H2 bolt length", () => {
  assert.equal(PC.boltLength(6, 5), 10);
  assert.equal(PC.boltLength(7, 5), 12);
  assert.throws(() => PC.boltLength(60, 5), /bolt/i);
});

test("C1 integral pin", () => {
  const c = make({ type: "pin" });
  assert.equal(c.protrusion, 8);
  assert.equal(c.count, 2);
  assert.deepEqual(c.jointOps, []);
  const [add, cut] = c.siteOps([10, 15]);
  assert.deepEqual([add.op, add.side, cut.op, cut.side], ["add", "A", "cut", "B"]);
  near(add.solid.r, 2.5); near(cut.solid.r, 2.55); // a tight fit: 0.1 on the diameter
  near(hi(add.solid), 208); near(hi(cut.solid), 208.5);
  assert.ok(lo(add.solid) < 200 && lo(cut.solid) < 200);
  assert.deepEqual(add.solid.origin.slice(1), [10, 15]);
  near(add.expect, Math.PI * 2.5 ** 2 * 8, 1e-6);
  near(cut.expect, Math.PI * 2.55 ** 2 * 8.5, 1e-6);
});

test("C2 dowel pin", () => {
  const c = make({ type: "pin", mode: "dowel" });
  assert.equal(c.protrusion, 0);
  const ops = c.siteOps([10, 15]);
  assert.deepEqual(ops.map((o) => [o.op, o.side]), [["cut", "A"], ["cut", "B"], ["loose", undefined]]);
  near(ops[0].solid.r, 2.55); near(ops[1].solid.r, 2.55); near(ops[2].solid.r, 2.5);
  near(lo(ops[0].solid), 192); near(hi(ops[1].solid), 208); near(ops[2].solid.h, 15.5);
});

test("C4 access along the cut axis is refused", () => {
  assert.throws(() => make({ type: "bolt", access: "+X" }), /across the cut/i);
});

/** The highest point of a profile at position n along the joint. */
const roofAt = (points, n) => Math.max(...points.flatMap((a, i) => {
  const b = points[(i + 1) % points.length];
  if (a[0] === b[0] || (n - a[0]) * (n - b[0]) > 0) return [];
  return [a[1] + ((n - a[0]) / (b[0] - a[0])) * (b[1] - a[1])];
}));

test("C8 bad parameters are refused", () => {
  assert.throws(() => make({ type: "pin", diameter: 0 }), /diameter/i);
  assert.throws(() => make({ type: "dovetail", neck: 0.9 }), /wide/i);
  assert.throws(() => make({ type: "bolt", overlap: 4 }), /overlap/i);
  assert.throws(() => make({ type: "magnet" }), /magnet/);
});


const bore = (ops) => ops.filter((o) => o.side === "B").sort((a, b) => b.solid.r - a.solid.r)[0];
const shoelace = (points) => Math.abs(points.reduce((s, a, i) => { const b = points[(i + 1) % points.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
/** A prism's volume past the cut at 200. */
const pastCut = (solid) => shoelace(solid.points.map(([n, y]) => [Math.max(n, 200), y])) * (solid.to - solid.from);

test("C3 a bolted joint has a straight, open screwdriver bore from the picked side", () => {
  const c = make({ type: "bolt", size: "M3", access: "-Z" });
  assert.equal(c.protrusion, 16);
  const [t] = c.jointOps;
  assert.deepEqual([t.op, t.from, t.to], ["transfer", "B", "A"]);
  near(t.solid.min[0], 200); near(t.solid.max[0], 216); near(t.solid.min[2], 15);
  assert.ok(t.solid.max[2] > 30);
  near(t.cut.max[0], 216.15);
  near(t.cut.min[2], 15, 1e-9); // no gap on the face the screw pulls together
  const pos = c.candidates[0].pos;
  const ops = c.siteOps(pos);
  const b = bore(ops);
  near(b.solid.r, 4);                      // a 7.5 mm driver or bit, with play
  assert.deepEqual(b.solid.axis, [0, 0, 1]);
  assert.ok(b.solid.origin[2] < 0, "opens outside the part on the picked side");
  near(b.solid.origin[2] + b.solid.h, 15 - 6);  // down to the head's seat
  const insert = ops.find((o) => o.side === "A");
  near(insert.solid.r, 2); near(insert.solid.origin[0], 208);
  assert.deepEqual(insert.solid.origin.slice(0, 2), b.solid.origin.slice(0, 2));
  assert.ok(insert.solid.origin[2] < 15 + 1e-9 && insert.solid.origin[2] + insert.solid.h >= 20);
  assert.equal(c.bolt(pos), "M3×10");
  near(c.driverReach(pos), 15 - 6, 0.26);
});

test("C9 the bore follows the driver, and never gets narrower than the head", () => {
  near(bore(make({ type: "bolt", driverDia: 10, overlap: 20 }).siteOps([20, 15])).solid.r, 5.25);
  near(bore(make({ type: "bolt", driverDia: 2 }).siteOps([20, 15])).solid.r, 3);
  assert.throws(() => make({ type: "bolt", driverDia: 14 }), /overlap/i);
  assert.equal(PC.connectorSettings({ type: "bolt", style: "pocket" }).type, "bolt", "saved old settings still load");
});

test("C6 dovetail with a stopper: the tail and socket end together, short of the far side", () => {
  const c = make({ type: "dovetail", slide: "+Z", length: 10, neck: 0.4, angle: 15, clearance: 0.15 });
  assert.equal(c.protrusion, 10);
  assert.equal(c.count, 0);
  const [t] = c.jointOps;
  assert.equal(t.solid.normalAxis, "Z");
  const ys = (n) => t.solid.points.filter((p) => Math.abs(p[0] - n) < 1e-6).map((p) => p[1]).sort((a, b) => a - b);
  const [n0, n1] = ys(200), [w0, w1] = ys(210);
  near(n1 - n0, 16); near(w1 - w0, 16 + 2 * 10 * Math.tan((15 * Math.PI) / 180), 1e-5);
  assert.ok(Math.max(...t.cut.points.map((p) => p[0])) > 210);
  assert.ok(Math.max(...t.cut.points.map((p) => p[1])) > w1);
  assert.ok(t.solid.from < 0 && t.cut.from < 0, "open where it slides in");
  near(t.solid.to, 27, 0.3); near(t.cut.to, t.solid.to, 1e-9);
  const [down] = make({ type: "dovetail", slide: "-Z" }).jointOps;
  assert.ok(down.solid.to > 30); near(down.solid.from, 3, 0.3); near(down.cut.from, down.solid.from, 1e-9);
  const [through] = make({ type: "dovetail", slide: "+Z", stop: 0 }).jointOps;
  assert.ok(through.solid.to > 30 && through.cut.to > 30);
});

test("C15 the stopper stays whole where the far side is lower across part of the tail", () => {
  const region = PC.region([[[0, 0], [40, 0], [40, 30], [20, 30], [20, 22], [0, 22]]]);
  const [t] = PC.connector(PC.connectorSettings({ type: "dovetail", slide: "+Z" }), { ...ctx(), region }).jointOps;
  near(t.cut.to, 19, 0.3);
  assert.throws(() => PC.connector(PC.connectorSettings({ type: "dovetail", stop: 28 }), ctx()), /stopper/i);
});

test("C16 sloped stopper end: tail and socket share one 45° plane, full height at the cut, so nothing overhangs", () => {
  /** How far [n, z] lies past the 45° plane through the stopper plane at the cut face, toward the stopper side. */
  const past = (sign, end) => ([n, z]) => sign * (z - end) + (n - 200);
  for (const [slide, sign] of [["+Z", 1], ["-Z", -1]]) {
    const flat = make({ type: "dovetail", slide }).jointOps[0];
    const [t] = make({ type: "dovetail", slide, end: "sloped" }).jointOps;
    assert.equal(t.solid.kind, "minus");
    assert.deepEqual(t.solid.base, flat.solid, slide);
    assert.deepEqual(t.cut.base, flat.cut, slide);
    assert.deepEqual(t.solid.tool, t.cut.tool, "no gap on the slope");
    const w = t.solid.tool;
    assert.equal(w.normalAxis, "Y");
    assert.ok(w.from < 0 && w.to > 40, "right across the tail");
    const end = sign > 0 ? flat.solid.to : flat.solid.from;
    // Its slope edge is that plane, which moves away from the stopper side toward the tip,
    // reaching past the cut face and the socket's tip; the rest of it lies on the stopper side.
    const on = w.points.filter((p) => Math.abs(past(sign, end)(p)) < 1e-6).map(([n]) => n).sort((a, b) => a - b);
    assert.equal(on.length, 2, slide);
    assert.ok(on[0] < 200 && on[1] > 210.15, slide);
    assert.ok(w.points.every((p) => past(sign, end)(p) >= -1e-6), slide);
  }
  const [through] = make({ type: "dovetail", stop: 0, end: "sloped" }).jointOps;
  assert.equal(through.solid.kind, "prism", "no stopper, nothing to slope");
  assert.equal(PC.connectorSettings({ type: "dovetail" }).end, "flat", "saved old settings still load");
  assert.throws(() => make({ type: "dovetail", end: "round" }), /end/i);
  const low = PC.region([rect(0, 0, 40, 14)]);
  assert.ok(PC.connector(PC.connectorSettings({ type: "dovetail" }), { ...ctx(), region: low }));
  assert.throws(() => PC.connector(PC.connectorSettings({ type: "dovetail", end: "sloped" }), { ...ctx(), region: low }), /room/i);
});

const snapOps = (extra = {}) => { const c = make({ type: "snap", ...extra }); return { c, ops: c.siteOps([20, 15]) }; };
/** Where a profile crosses position n along the joint: its y values. */
const crossings = (points, n) => points.flatMap((a, i) => {
  const b = points[(i + 1) % points.length];
  if (a[0] === b[0] || (n - a[0]) * (n - b[0]) > 0) return [];
  return [a[1] + ((n - a[0]) / (b[0] - a[0])) * (b[1] - a[1])];
}).sort((a, b) => a - b);

test("C7 a snap is two barbed prongs with a slot between them, side by side along the horizontal", () => {
  const { c, ops: [add, cut] } = snapOps();
  assert.equal(c.protrusion, 14);
  assert.deepEqual(c.warnings, []);
  assert.deepEqual([add.side, cut.side, add.solid.normalAxis], ["A", "B", "Z"]);  // cut across X: prongs side by side along Y
  near(add.solid.to - add.solid.from, 6); near(cut.solid.to - cut.solid.from, 6.4);
  const half = crossings(add.solid.points, 205).map((y) => y - 20);
  assert.equal(half.length, 4, "two prongs");
  const [o0, i0, i1, o1] = half;
  near(i1, -i0); near(o1, -o0); near(o1 - i1, 1.6); near(i1 - i0, 2.7);
  near(Math.max(...add.solid.points.map((p) => p[1])) - 20 - o1, 1);   // barb outward
  near(add.expect, pastCut(add.solid), 1e-4); near(cut.expect, pastCut(cut.solid), 1e-4);
  const y = PC.connector(PC.connectorSettings({ type: "snap" }), { axis: "Y", at: 0, region: PC.region([rect(0, 0, 40, 30)]), partBox: { min: [0, -100, 0], max: [40, 100, 30] } });
  assert.equal(y.siteOps([20, 15])[0].solid.normalAxis, "Z");
});

test("C13 the prongs can get through the throat by bending into their own slot", () => {
  for (const extra of [{}, { barb: 1.6, clearance: 0.3, length: 18 }, { length: 25, barbLength: 4 }]) {
    const s = PC.connectorSettings({ type: "snap", ...extra });
    const { ops: [add, cut] } = snapOps(extra);
    const width = (pts, n) => { const x = crossings(pts, n); return x[x.length - 1] - x[0]; };
    const slotAt = (n) => { const x = crossings(add.solid.points, n); return x[2] - x[1]; };
    const head = Math.max(...add.solid.points.map((p) => p[1])) - Math.min(...add.solid.points.map((p) => p[1]));
    const throat = width(cut.solid.points, 200 + s.length - s.barbLength - s.clearance - 0.5);
    const mouth = width(cut.solid.points, 200.001);
    const squeeze = (head - throat) / 2;
    assert.ok(squeeze > 0, "it catches");
    near(squeeze, s.barb - s.clearance);
    assert.ok(mouth >= head + 2 * s.clearance - 0.01, "the mouth takes the whole head");
    // Pushed at the barb, each tip moves further in than the barb: the two must still not meet.
    const tip = squeeze * (1 + (1.5 * s.barbLength) / (s.length - s.barbLength));
    assert.ok(slotAt(200 + 1) >= Math.max(1, 2 * tip + 0.2) - 1e-6, `slot ${slotAt(201)} for tips moving ${tip}`);
    assert.ok(width(cut.solid.points, 200 + s.length - 0.5) >= head + 2 * s.clearance - 0.01, "room for the barbs to spring back");
  }
});

test("C14 a slot too narrow to bend into is refused; a hook too short warns", () => {
  assert.throws(() => make({ type: "snap", slot: 1.2 }), /slot/i);
  assert.match(make({ type: "snap", length: 9 }).warnings[0], /strain/i);
});

test("C10 snaps and bolts sit evenly across the face", () => {
  for (const s of [{ type: "snap" }, { type: "bolt", access: "-Z" }]) {
    const c = make(s);
    const p = PC.pickSites(c.candidates, 2, c.separated);
    assert.equal(p.length, 2, s.type);
    near(p[0][0] + p[1][0], 40, 0.6);
  }
});
