const test = require("node:test");
const assert = require("node:assert/strict");
const PC = require("./load");
const fakePhysCAD = require("./fake-physcad");

const bar = (y = 40, z = 30) => ({ id: "f1", name: "Bar", min: [0, 0, 0], max: [600, y, z] });
const args = (connector = { type: "pin" }, extra = {}) => ({ bodies: ["f1"], volume: { size: [256, 256, 256], margin: 5 }, connector, ...extra });
const api = (fake, extra = {}) => ({ run: fake.run, progress: async () => {}, cancelled: () => false, ...extra });
const onlyOriginal = (fake) => {
  assert.deepEqual([...fake.state.bodies.keys()], ["f1"]);
  assert.equal(fake.state.bodies.get("f1").visible, true);
  assert.equal(fake.state.bodies.get("f1").component, "c0");
  assert.deepEqual([...fake.state.components.keys()], ["c0"]);
};

test("plan changes nothing and uses the selection", async () => {
  const fake = fakePhysCAD([bar()]);
  fake.state.selection = [{ type: "face", body: "f1", face: "f1:+z" }];
  const r = await PC.plan(api(fake), { volume: args().volume, connector: { type: "pin" } });
  assert.equal(r.bodies[0].name, "Bar");
  assert.equal(r.bodies[0].cuts.length, 2);
  assert.deepEqual(r.bodies[0].size, [600, 40, 30]);
  assert.deepEqual(fake.changed(), []);
});

test("nothing picked: a plain error", async () => {
  await assert.rejects(PC.plan(api(fakePhysCAD([bar()])), { volume: args().volume }), /pick/i);
});

test("E1 nothing changes when validation fails", async () => {
  for (const bad of [{ type: "bolt", access: "+X" }, { type: "pin", diameter: -1 }]) {
    const fake = fakePhysCAD([bar()]);
    await assert.rejects(PC.apply(api(fake), args(bad)));
    assert.deepEqual(fake.changed(), []);
  }
});

test("a part that already fits is left alone", async () => {
  const fake = fakePhysCAD([{ id: "f1", name: "Small", min: [0, 0, 0], max: [50, 50, 50] }]);
  const r = await PC.apply(api(fake), args());
  assert.match(r.bodies[0].warnings[0], /already fits/i);
  assert.deepEqual(fake.changed(), []);
});

test("E2 copy, hide, split, connect, name, group", async () => {
  const fake = fakePhysCAD([bar()]);
  const r = await PC.apply(api(fake), args());
  const first = (id, test = () => true) => fake.calls.findIndex((c) => c.id === id && test(c.args));
  const order = [
    first("model.move", (a) => a.copy),
    first("body.update", (a) => a.body === "f1" && a.props.visible === false),
    first("model.split"), first("model.cylinder"),
    first("body.update", (a) => a.props.name === "Bar 1/3"),
    first("component.create"), first("body.moveToComponent"), first("timeline.group"),
  ];
  assert.ok(order.every((x, i) => x >= 0 && (!i || x > order[i - 1])), order.join());
  const b = r.bodies[0];
  assert.deepEqual(b.chunks.map((c) => c.name), ["Bar 1/3", "Bar 2/3", "Bar 3/3"]);
  assert.ok(b.chunks.every((c) => c.fits));
  assert.deepEqual(b.joints.map((j) => [j.at, j.placed]), [[200, 2], [400, 2]]);
  assert.equal(fake.state.bodies.get("f1").visible, false);
  assert.equal(fake.state.bodies.size, 4);
});

test("a Y cut uses the XZ plane, whose normal points to -Y", async () => {
  const fake = fakePhysCAD([{ id: "f1", name: "Rail", min: [0, -230, 0], max: [44, 230, 61] }]);
  const r = await PC.apply(api(fake), args({ type: "pin" }, { cuts: { f1: [{ axis: "Y", at: 20 }] } }));
  const split = fake.calls.find((c) => c.id === "model.split");
  assert.deepEqual(split.args.plane, { type: "origin", plane: "XZ", offset: -20 });
  assert.equal(r.bodies[0].joints[0].placed, 2);
});

test("E3 a connector with the wrong volume is removed and tried elsewhere", async () => {
  const fake = fakePhysCAD([bar()]);
  fake.shortBooleans = 1;
  const r = await PC.apply(api(fake), args());
  assert.ok(fake.ids().includes("timeline.delete"));
  assert.deepEqual(r.bodies[0].joints.map((j) => j.placed), [2, 2]);
  assert.equal(fake.state.bodies.size, 4, "no tool bodies left over");
});

test("E4 no room: the joint is reported and nothing is built on it", async () => {
  const fake = fakePhysCAD([bar(40, 6)]);
  const r = await PC.apply(api(fake), args());
  assert.deepEqual(r.bodies[0].joints.map((j) => j.placed), [0, 0]);
  assert.match(r.bodies[0].warnings.join(" "), /no room/i);
  assert.ok(!fake.ids().includes("model.cylinder"));
});

test("E5 progress is reported, and cancel puts the document back", async () => {
  const fake = fakePhysCAD([bar()]);
  const seen = [];
  await PC.apply(api(fake, { progress: async (f) => seen.push(f) }), args());
  assert.ok(seen.length >= 2 && seen.every((f) => f >= 0 && f <= 1));
  const again = fakePhysCAD([bar()]);
  const stopped = await PC.apply(api(again, { cancelled: () => again.ids().includes("model.cylinder") }), args());
  assert.match(stopped.failed, /cancel/i);
  onlyOriginal(again);
});

test("E6 a command failing midway puts the document back", async () => {
  const fake = fakePhysCAD([bar()]);
  fake.failOn = "timeline.group";
  // Once the model has changed, a thrown message never reaches the person: it's answered instead.
  const r = await PC.apply(api(fake), args());
  assert.match(r.failed, /timeline\.group broke/);
  assert.deepEqual(r.bodies, []);
  onlyOriginal(fake);
});

test("E9 a failure before any change is thrown", async () => {
  const fake = fakePhysCAD([bar()]);
  fake.failOn = "model.move";
  await assert.rejects(PC.apply(api(fake), args()), /model\.move broke/);
});

test("E7 every connector type runs through", async () => {
  for (const connector of [
    { type: "none" }, { type: "pin", mode: "dowel" },
    { type: "bolt", access: "-Z" }, { type: "dovetail", slide: "+Z" }, { type: "dovetail", slide: "+Z", end: "sloped" }, { type: "snap" },
  ]) {
    const fake = fakePhysCAD([bar()]);
    const r = await PC.apply(api(fake), args(connector));
    const joints = r.bodies[0].joints;
    assert.ok(joints.every((j) => j.ok), `${JSON.stringify(connector)} ${r.bodies[0].warnings}`);
    const left = [...fake.state.bodies.values()].filter((b) => b.visible && /^(Box|Cylinder|Extrude)$/.test(b.name));
    assert.deepEqual(left, [], `${connector.type}: tool bodies left over`);
  }
});

test("E8 dowel pins stay as named loose bodies", async () => {
  const fake = fakePhysCAD([bar()]);
  const r = await PC.apply(api(fake), args({ type: "pin", mode: "dowel" }));
  assert.equal(r.bodies[0].loose.length, 4);
  assert.equal(fake.state.bodies.get(r.bodies[0].loose[0]).name, "Dowel pin 1");
});

test("M1 the built main.js loads in a plugin sandbox", () => {
  const { bundle } = require("../tools/build");
  const code = bundle();
  assert.doesNotMatch(code, /\brequire\(|^\s*import\s/m);
  const commands = [], buttons = [];
  const physcad = { commands: { register: async (c) => commands.push(c.id), run: async () => {} }, ui: { addToolbarButton: async (b) => buttons.push(b.command) }, tx: (s) => s };
  const vm = require("node:vm");
  vm.runInNewContext(code, { physcad });
  assert.deepEqual(commands.sort(), ["apply", "open", "plan"]);
  assert.deepEqual(buttons, ["open"]);
});

test("M2 plugin.json follows the manifest rules", () => {
  const m = require("../plugin.json");
  const fields = ["id", "name", "version", "author", "description", "apiVersion", "main", "icon", "permissions", "network", "ui", "features", "translations", "homepage", "license", "copyright", "iconDark", "devIgnore"];
  assert.deepEqual(Object.keys(m).filter((k) => !fields.includes(k)), []);
  assert.match(m.id, /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*){2,}$/);
  assert.match(m.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(m.permissions.filter((p) => !["model.read", "model.write", "cam", "view", "files", "ui", "network"].includes(p)), []);
  assert.ok(m.description.length <= 600);
});

test("E10 profiles never open the sketch editor (each opening would add its own Undo steps)", async () => {
  for (const connector of [{ type: "dovetail", slide: "+Z" }, { type: "dovetail", slide: "+Z", end: "sloped" }, { type: "snap" }]) {
    const fake = fakePhysCAD([bar()]);
    await PC.apply(api(fake), args(connector));
    assert.ok(fake.ids().includes("edit.applyOps"), connector.type);
    assert.deepEqual(fake.ids().filter((id) => /^sketch\.(create|add|finish)/.test(id)), []);
  }
});

test("E11 the report lists the hardware to buy", async () => {
  const r = await PC.apply(api(fakePhysCAD([bar()])), args({ type: "bolt", access: "-Z" }));
  assert.deepEqual(r.hardware, [{ item: "M3×10 socket head bolt", count: 4 }, { item: "M3 heat-set insert", count: 4 }]);
  assert.deepEqual((await PC.apply(api(fakePhysCAD([bar()])), args())).hardware, []);
});

test("E13 no construction planes are made, for any connector", async () => {
  for (const type of ["pin", "bolt", "dovetail", "snap"]) {
    const fake = fakePhysCAD([bar()]);
    await PC.apply(api(fake), args({ type }));
    assert.deepEqual(fake.ids().filter((id) => /Plane/.test(id)), [], type);
  }
});

test("E14 the original and its chunks go into one new component inside the original's", async () => {
  const fake = fakePhysCAD([bar()]);
  await PC.apply(api(fake), args({ type: "pin", mode: "dowel" }));
  const made = [...fake.state.components].filter(([id]) => id !== "c0");
  assert.equal(made.length, 1);
  const [id, c] = made[0];
  assert.deepEqual(c, { name: "Bar (chunked)", parent: "c0" });
  assert.equal(fake.state.bodies.size, 8);
  assert.deepEqual([...fake.state.bodies.values()].filter((b) => b.component !== id), []);
});

test("E15 chunks are numbered along the cuts, whatever rounding noise their bounds have", async () => {
  const fake = fakePhysCAD([{ id: "f1", name: "Rail", min: [0, -230, 0], max: [44, 230, 61] }]);
  fake.jitter = true;
  await PC.apply(api(fake), args({ type: "none" }, { cuts: { f1: [{ axis: "Y", at: -77 }, { axis: "Y", at: 77 }] } }));
  const chunks = [...fake.state.bodies.values()].filter((b) => /Rail \d/.test(b.name)).sort((a, b) => a.min[1] - b.min[1]);
  assert.deepEqual(chunks.map((b) => b.name), ["Rail 1/3", "Rail 2/3", "Rail 3/3"]);
});

const face = (body, name) => ({ type: "face", body, face: `${body}:${name}` });
const rail = (id, y) => ({ id, name: `Rail ${id}`, min: [0, y, 0], max: [600, y + 40, 30] });
const two = (connector, extra = {}) => ({ bodies: ["f1", "f2"], volume: { size: [256, 256, 256], margin: 5 }, connector, ...extra });

test("E16 the face picked on each body is its screw side", async () => {
  const fake = fakePhysCAD([rail("f1", 0), rail("f2", 100)]);
  fake.state.selection = [face("f1", "+z"), face("f2", "-y")];
  const planned = await PC.plan(api(fake), two({ type: "bolt", access: "-Z" }));
  assert.deepEqual(planned.bodies.map((b) => b.faces.map((f) => f.side)), [["+Z"], ["-Y"]]);
  const r = await PC.apply(api(fake), two({ type: "bolt", access: "-Z" }));
  assert.deepEqual(r.bodies.map((b) => [...new Set(b.joints.map((x) => x.side))]), [["+Z"], ["-Y"]]);
  assert.ok(r.bodies.every((b) => b.driverReach > 0));
  const bores = fake.calls.filter((c) => c.id === "model.cylinder" && c.args.radius === 4).map((c) => c.args.axis.join());
  assert.equal(new Set(bores).size, 2, "bored along each body's own side");
});

test("E17 sides given with the command win, and may name faces", async () => {
  const fake = fakePhysCAD([rail("f1", 0)]);
  fake.state.selection = [face("f1", "+z")];
  const given = async (sides) => {
    const [b] = (await PC.plan(api(fake), { ...two({ type: "dovetail" }), bodies: ["f1"], sides })).bodies;
    return [b.side, b.faces.map((f) => f.side).join()];
  };
  assert.deepEqual(await given({ f1: "-Z" }), ["-Z", ""]);
  assert.deepEqual(await given({ f1: { face: "f1:-y" } }), ["+Z", "-Y"]);
  assert.deepEqual(await given({ f1: { faces: ["f1:-y", "f1:+y"], else: "-Z" } }), ["-Z", "-Y,+Y"]);
  assert.deepEqual(await given(undefined), ["+Z", "+Z"]);
});

test("E18 a face that can't be used is refused before any change", async () => {
  for (const [name, why] of [["curved", /flat face/i], ["tilted", /along an axis/i]]) {
    const fake = fakePhysCAD([rail("f1", 0)]);
    fake.state.selection = [face("f1", name)];
    await assert.rejects(PC.apply(api(fake), { ...two({ type: "bolt" }), bodies: ["f1"] }), why, name);
    assert.deepEqual(fake.changed(), []);
  }
});

test("E20 a picked face that runs along a cut is passed over, and the joint says so", async () => {
  const fake = fakePhysCAD([rail("f1", 0)]);
  fake.state.selection = [face("f1", "+x")];
  const r = await PC.apply(api(fake), { ...two({ type: "bolt" }), bodies: ["f1"] });
  assert.deepEqual([...new Set(r.bodies[0].joints.map((j) => j.side))], ["-Z"]);
  assert.ok(r.bodies[0].warnings.some((w) => /no picked face on this wall/.test(w)));
});

test("E21 with several faces picked, one that fits the joint is used", async () => {
  const fake = fakePhysCAD([rail("f1", 0)]);
  fake.state.selection = [face("f1", "+x"), face("f1", "+z")];
  const r = await PC.apply(api(fake), { ...two({ type: "bolt" }), bodies: ["f1"] });
  assert.deepEqual([...new Set(r.bodies[0].joints.map((j) => j.side))], ["+Z"]);
  assert.deepEqual(r.bodies[0].warnings.filter((w) => /picked face/.test(w)), []);
});

test("E19 pins ignore picked faces", async () => {
  const fake = fakePhysCAD([rail("f1", 0)]);
  fake.state.selection = [face("f1", "+x")];
  const r = await PC.apply(api(fake), { ...two({ type: "pin" }), bodies: ["f1"] });
  assert.equal(r.bodies[0].side, null);
});
