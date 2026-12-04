// Print Chunker's panel: settings, the proposed cuts (editable), Apply and its report.
const $ = (s) => document.querySelector(s);
const inputs = [...document.querySelectorAll("[data-k]")];
const planButton = $("#plan"), applyButton = $("#apply"), errorBox = $("#error"), result = $("#result"), report = $("#report");
let planned = null; // { bodies, cuts: { id: [{ axis, at }] } }
const DEFAULTS_VERSION = 2; // 2: pins fit tighter

const values = () => Object.fromEntries(inputs.map((e) => [e.dataset.k, e.value]));

function settings() {
  const v = values();
  const connector = { type: v.type, minWall: v.minWall };
  for (const [key, value] of Object.entries(v)) {
    const [type, name, sub] = key.split(".");
    if (type !== v.type || !name) continue;
    if (!sub) connector[name] = value;
    else if (value > 0) (connector[name] ||= {})[sub] = value;
  }
  if (connector.count) connector.count = Math.round(connector.count);
  return { volume: { size: [v.vx, v.vy, v.vz], margin: v.margin, turn: v.turn === "angled" }, connector };
}

function showRows() {
  const type = $('[data-k="type"]').value;
  for (const e of document.querySelectorAll("[data-for]")) e.hidden = !e.dataset.for.split(" ").includes(type);
}

async function save() {
  await physcad.storage.set("panel", { ...values(), defaults: DEFAULTS_VERSION });
  await physcad.storage.set("settings", settings());
}

function forget() {
  planned = null;
  applyButton.disabled = true;
  result.replaceChildren();
}

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const mm = (x) => Math.round(x * 10) / 10;

/** Run an action with the buttons held and its error shown. */
async function guard(action) {
  errorBox.textContent = "";
  planButton.disabled = applyButton.disabled = true;
  try { await action(); }
  catch (e) { errorBox.textContent = e.message; }
  finally {
    planButton.disabled = false;
    applyButton.disabled = !planned || !planned.valid || !planned.bodies.some((b) => planned.cuts[b.id].length);
  }
}

async function replan(cuts, bodies, sides) {
  const args = { ...settings() };
  if (bodies) args.bodies = bodies;
  if (cuts) args.cuts = cuts;
  if (sides) args.sides = sides;
  try {
    const r = await physcad.commands.run("plan", args);
    planned = {
      bodies: r.bodies, valid: true,
      cuts: Object.fromEntries(r.bodies.map((b) => [b.id, b.cuts])),
      sides: Object.fromEntries(r.bodies.filter((b) => b.side).map((b) => [b.id, { faces: (b.faces || []).map((f) => f.face), else: b.side }])),
    };
    draw();
  } catch (e) {
    if (planned) planned.valid = false;
    throw e;
  }
}

const edited = (sides = planned.sides) => guard(() => replan(planned.cuts, planned.bodies.map((b) => b.id), sides));

/** One body's screw or stopper sides: the faces picked on its walls, and the side used elsewhere. */
function sideRow(b) {
  const label = $('[data-k="type"]').value === "bolt" ? "Screw side" : "Stopper side";
  const mine = planned.sides[b.id];
  const choose = (sides) => edited({ ...planned.sides, [b.id]: sides });
  const choice = el("pc-segmented", {}, ...["+X", "-X", "+Y", "-Y", "+Z", "-Z"].map((d) => el("button", { value: d, textContent: d })));
  choice.setAttribute("value", mine.else);
  choice.addEventListener("change", () => choose({ ...mine, else: choice.value }));
  const row = el("pc-row", {}, choice);
  row.setAttribute("label", mine.faces.length ? `${label} elsewhere` : label);
  const use = el("button", { textContent: "Use picked faces" });
  use.addEventListener("click", () => guard(async () => {
    const faces = ((await physcad.model.selection()).selection || []).filter((p) => p.type === "face" && p.body === b.id).map((p) => p.face);
    if (!faces.length) throw new Error(`Pick one or more flat faces on ${b.name} first`);
    await replan(planned.cuts, planned.bodies.map((x) => x.id), { ...planned.sides, [b.id]: { ...mine, faces } });
  }));
  const box = el("div", {}, row);
  if (mine.faces.length) {
    box.append(el("div", { textContent: `Faces picked: ${b.faces.map((f) => f.side).join(", ")}. Each joint takes the one on its wall.` }));
    const clear = el("button", { textContent: "Clear faces" });
    clear.addEventListener("click", () => choose({ ...mine, faces: [] }));
    box.append(clear);
  }
  box.append(use);
  return box;
}

const turnText = (c) => `turn ${c.turn.angle}° on the bed${c.turn.up === "Z" ? "" : `, with the part's ${c.turn.up} axis up`}`;

function draw() {
  result.replaceChildren(...planned.bodies.map((b) => {
    const box = el("div", { className: "body" }, el("strong", { textContent: `${b.name} (${b.size.map(mm).join(" × ")} mm)` }));
    const angled = b.chunks.filter((c) => c.turn).length, big = b.chunks.filter((c) => !c.fits).length;
    box.append(el("div", { textContent: `${b.chunks.length} ${b.chunks.length === 1 ? "piece" : "pieces"}${angled ? `, ${angled} to lie angled on the bed` : ""}${big ? `, ${big} too big` : ""}` }));
    if (b.side) box.append(sideRow(b));
    const cuts = planned.cuts[b.id];
    const longest = b.size.indexOf(Math.max(...b.size));
    for (const [i, axis] of ["X", "Y", "Z"].entries()) {
      const here = cuts.filter((c) => c.axis === axis).sort((p, q) => p.at - q.at);
      if (!here.length && i !== longest) continue;
      const edges = [b.bbox.min[i], ...here.map((c) => c.at), b.bbox.max[i]];
      const strip = el("div", { className: "strip" }, ...edges.slice(1).map((hi, k) => {
        const length = hi - edges[k];
        const fits = b.chunks.filter((c) => c.index[i] === k).every((c) => c.fits);
        const part = el("div", { className: fits ? "" : "big", textContent: `${mm(length)}`, title: fits ? "Fits" : "Too big" });
        part.style.flex = String(length);
        return part;
      }));
      box.append(el("div", { textContent: `Cuts along ${axis} (distance from the part's start)` }), strip);
      here.forEach((cut, k) => {
        const value = el("pc-number");
        value.setAttribute("kind", "length");
        value.setAttribute("value", String(mm(cut.at - b.bbox.min[i])));
        value.setAttribute("min", "0");
        value.addEventListener("change", () => { cut.at = b.bbox.min[i] + value.value; edited(); });
        const row = el("pc-row", {}, value);
        row.setAttribute("label", `Cut ${k + 1}`);
        const remove = el("button", { textContent: "×", title: "Remove this cut" });
        remove.addEventListener("click", () => { cuts.splice(cuts.indexOf(cut), 1); edited(); });
        box.append(el("div", { className: "cut" }, row, remove));
      });
      const add = el("button", { textContent: `Add a cut along ${axis}` });
      add.addEventListener("click", () => {
        let k = 0;
        for (let n = 1; n < edges.length - 1; n++) if (edges[n + 1] - edges[n] > edges[k + 1] - edges[k]) k = n;
        cuts.push({ axis, at: (edges[k] + edges[k + 1]) / 2 });
        edited();
      });
      box.append(add);
    }
    return box;
  }));
}

function describe(r) {
  const buy = r.hardware.length ? `\n\nHardware:\n${r.hardware.map((h) => `  ${h.count} × ${h.item}`).join("\n")}` : "";
  return r.bodies.map((b) => [
    `${b.name}: ${b.chunks.length ? `${b.chunks.length} chunks` : "not cut"}`,
    ...b.joints.map((j) => `  ${j.axis} = ${mm(j.at)}: ${j.wanted ? `${j.placed} of ${j.wanted} connectors` : j.ok ? "done" : "failed"}${j.side ? ` (${j.side})` : ""}`),
    ...(b.driverReach ? [`  Screwdriver goes up to ${mm(b.driverReach)} mm deep`] : []),
    ...b.chunks.filter((c) => c.turn).map((c) => `  ${c.name}: ${turnText(c)}`),
    ...b.warnings.map((w) => `  ⚠ ${w}`),
  ].join("\n")).join("\n\n") + buy;
}

// The printer presets: choosing one fills the sizes; sizes of your own show as Custom.
const printer = $("#printer");
const sizeFields = ["vx", "vy", "vz"].map((k) => $(`[data-k="${k}"]`));
const option = (value, text) => el("option", { value, textContent: text });
printer.append(option("", "Custom"));
for (const brand of new Set(PRINTERS.map((p) => p.brand))) {
  const group = el("optgroup", { label: brand });
  for (const p of PRINTERS.filter((x) => x.brand === brand)) group.append(option(`${p.brand} ${p.name}`, `${p.name} (${p.size.join(" × ")})`));
  printer.append(group);
}
const showPrinter = (chosen) => { printer.value = matchPrinter(sizeFields.map((f) => f.value), chosen); };

printer.addEventListener("change", () => {
  const p = PRINTERS.find((x) => `${x.brand} ${x.name}` === printer.value);
  if (p) {
    sizeFields.forEach((f, i) => { f.value = p.size[i]; });
    forget();
    save();
  }
  physcad.storage.set("printer", printer.value);
});
for (const f of sizeFields) f.addEventListener("change", () => {
  showPrinter(printer.value);
  physcad.storage.set("printer", printer.value);
});

planButton.addEventListener("click", () => guard(async () => { report.textContent = ""; forget(); await replan(); }));
applyButton.addEventListener("click", () => guard(async () => {
  await save();
  const r = await physcad.commands.run("apply", { ...settings(), bodies: planned.bodies.map((b) => b.id), cuts: planned.cuts, sides: planned.sides });
  if (r.failed) throw new Error(`Nothing was changed: ${r.failed}`);
  forget();
  report.textContent = describe(r);
}));
for (const e of inputs) e.addEventListener("change", () => { showRows(); forget(); save(); });

Promise.all([physcad.storage.get("panel"), physcad.storage.get("printer")]).then(([saved, chosen]) => {
  // The panel saves every field, so an untouched old default would hide the new one.
  const outdated = saved && !saved.defaults && Number(saved["pin.clearance"]) === 0.15;
  if (outdated) delete saved["pin.clearance"];
  if (saved) for (const e of inputs) if (saved[e.dataset.k] !== undefined) e.value = saved[e.dataset.k];
  showPrinter(chosen || "");
  showRows();
  if (outdated) save();
});
showRows();
