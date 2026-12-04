// The panel's real scripts, run against a stand-in page built from panel.html.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const settle = () => new Promise((r) => setImmediate(r));

function element(props = {}) {
  const listeners = {};
  return {
    dataset: {}, style: {}, children: [], value: "", ...props,
    addEventListener: (n, f) => (listeners[n] ||= []).push(f),
    fire(n) { for (const f of listeners[n] || []) f({}); },
    append(...c) { this.children.push(...c); },
    replaceChildren(...c) { this.children = c; },
    setAttribute() {},
  };
}

async function openPanel(stored = {}, host = {}) {
  const html = read("panel.html");
  const inputs = [...html.matchAll(/<pc-(?:number|segmented) data-k="([^"]+)"[^>]*? value="([^"]*)"/g)]
    .map(([, k, v]) => element({ dataset: { k }, value: /^-?[\d.]+$/.test(v) ? Number(v) : v }));
  const byId = {};
  const document = {
    querySelectorAll: (s) => (s === "[data-k]" ? inputs : []),
    querySelector: (s) => {
      const k = /\[data-k="(.+)"\]/.exec(s);
      return k ? inputs.find((e) => e.dataset.k === k[1]) : (byId[s] ||= element());
    },
    createElement: (tag) => element({ tag }),
  };
  const physcad = { storage: { get: async (k) => stored[k] ?? null, set: async (k, v) => { stored[k] = structuredClone(v); } }, commands: { run: host.run || (async () => ({})) }, model: { selection: async () => ({ selection: host.selection || [] }) } };
  const context = vm.createContext({ document, physcad, structuredClone });
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ["presets.js", "panel.js"]);
  for (const f of scripts) vm.runInContext(read(f), context);
  await settle();
  const field = (k) => document.querySelector(`[data-k="${k}"]`);
  const printer = document.querySelector("#printer");
  const sizes = () => ["vx", "vy", "vz"].map((k) => field(k).value);
  const type = async (k, v) => { field(k).value = v; field(k).fire("change"); await settle(); };
  const choose = async (name) => { printer.value = name; printer.fire("change"); await settle(); };
  const click = async (e) => { e.fire("click"); for (let i = 0; i < 5; i++) await settle(); };
  return { stored, field, printer, sizes, type, choose, click, byId: (s) => document.querySelector(s) };
}

test("R9 the dropdown lists every preset after Custom", async () => {
  const p = await openPanel();
  const options = p.printer.children.flatMap((c) => (c.tag === "optgroup" ? c.children : [c]));
  assert.equal(options[0].value, "");
  assert.ok(options.length > 20);
  assert.equal(p.printer.value, "");
});

test("R9 choosing a printer fills the sizes, keeps the margin and is saved", async () => {
  const p = await openPanel();
  await p.type("margin", 3);
  await p.choose("Prusa MK4S");
  assert.deepEqual(p.sizes(), [250, 210, 220]);
  assert.equal(p.field("margin").value, 3);
  assert.deepEqual(p.stored.settings.volume, { size: [250, 210, 220], margin: 3, turn: false });
  const again = await openPanel(p.stored);
  assert.equal(again.printer.value, "Prusa MK4S");
  assert.deepEqual(again.sizes(), [250, 210, 220]);
});

test("R9 typing another size switches to Custom; choosing Custom keeps the sizes", async () => {
  const p = await openPanel();
  await p.choose("Prusa MK4S");
  await p.type("vz", 200);
  assert.equal(p.printer.value, "");
  assert.equal((await openPanel(p.stored)).printer.value, "");
  await p.choose("Bambu Lab A1");
  await p.choose("");
  assert.deepEqual(p.sizes(), [256, 256, 256]);
});

test("R4 settings saved by the older panel (pocket bolts) still plan", async () => {
  const p = await openPanel({ panel: { type: "bolt", "bolt.style": "pocket", "bolt.driver": 12, "snap.bend": "+Z" } });
  assert.equal(p.field("bolt.style"), undefined);
  assert.equal(p.field("type").value, "bolt");
  assert.equal(p.field("bolt.driverDia").value, 7.5);
});

const walk = (e) => [e, ...(e.children || []).filter((c) => typeof c === "object").flatMap(walk)];

test("R4 each planned body shows its side, and Use picked face takes the face picked on it", async () => {
  const asked = [];
  const host = {
    selection: [{ type: "face", body: "f1", face: "f1:+y" }, { type: "face", body: "f2", face: "f2:+y" }, { type: "face", body: "f1", face: "f1:-z" }],
    run: async (id, a) => {
      asked.push([id, a]);
      const bbox = { min: [0, 0, 0], max: [600, 40, 30] };
      return { bodies: [{ id: "f1", name: "Bar", side: "-Z", faces: [], bbox, size: [600, 40, 30], cuts: [], chunks: [{ index: [0, 0, 0], fits: true }] }] };
    },
  };
  const p = await openPanel({ panel: { type: "bolt" } }, host);
  await p.click(p.byId("#plan"));
  const all = walk(p.byId("#result"));
  const use = all.find((e) => e.textContent === "Use picked faces");
  assert.ok(use);
  await p.click(use);
  // The panel runs in its own realm: compare as data.
  assert.equal(JSON.stringify(asked.at(-1)[1].sides), JSON.stringify({ f1: { faces: ["f1:+y", "f1:-z"], else: "-Z" } }));
});

test("pieces sit square on the bed unless angled is chosen", async () => {
  const p = await openPanel();
  await p.type("margin", 5);
  assert.equal(p.stored.settings.volume.turn, false);
  await p.type("turn", "angled");
  assert.equal(p.stored.settings.volume.turn, true);
});

test("the old saved pin clearance gives way to the tight default; one chosen since is kept", async () => {
  const old = await openPanel({ panel: { type: "pin", "pin.clearance": 0.15 } });
  assert.equal(old.field("pin.clearance").value, 0.05);
  assert.equal(old.stored.settings.connector.clearance, 0.05);
  const own = await openPanel({ panel: { type: "pin", "pin.clearance": 0.2 } });
  assert.equal(own.field("pin.clearance").value, 0.2);
  await old.type("pin.clearance", 0.15);
  assert.equal((await openPanel(old.stored)).field("pin.clearance").value, 0.15);
});
