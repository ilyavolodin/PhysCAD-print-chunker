const test = require("node:test");
const assert = require("node:assert/strict");
const { PRINTERS, matchPrinter } = require("../presets");

test("R9 every preset has a unique name and three sensible sizes", () => {
  assert.ok(PRINTERS.length >= 20);
  const names = PRINTERS.map((p) => `${p.brand} ${p.name}`);
  assert.equal(new Set(names).size, names.length);
  for (const p of PRINTERS) assert.ok(p.size.length === 3 && p.size.every((s) => s >= 150 && s <= 500), p.name);
});

test("R9 well known printers have their published volumes", () => {
  const size = (n) => PRINTERS.find((p) => `${p.brand} ${p.name}` === n).size;
  assert.deepEqual(size("Bambu Lab A1 mini"), [180, 180, 180]);
  assert.deepEqual(size("Bambu Lab P1S / P1P"), [256, 256, 256]);
  assert.deepEqual(size("Prusa MK4S"), [250, 210, 220]);
  assert.deepEqual(size("Creality K2 Plus"), [350, 350, 350]);
});

test("R9 a preset stays chosen only while the sizes are its own", () => {
  assert.equal(matchPrinter([250, 210, 220], "Prusa MK4S"), "Prusa MK4S");
  assert.equal(matchPrinter([250, 210, 200], "Prusa MK4S"), "");
  assert.equal(matchPrinter([256, 256, 256], ""), "", "never guess which printer someone has");
  assert.equal(matchPrinter([256, 256, 256], "No such printer"), "");
});
