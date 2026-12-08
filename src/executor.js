// The only part that talks to PhysCAD (SPEC 4.6). api: { run(id, args), progress(0..1, text), cancelled() }.
const PC = (globalThis.PC ||= {});

const PLANE = { X: ["YZ", 1], Y: ["XZ", -1], Z: ["XY", 1] }; // the XZ plane's normal is -Y
const SLAB = 0.01;
const VOLUME_TOLERANCE = 0.03;
const MAX_TRIES = 8;

const summary = (api, body) => api.run("inspect.body", { body, summary: true });

async function pickedBodies(api, ids) {
  let wanted = ids;
  if (!wanted || !wanted.length) {
    const s = await api.run("selection.get", {});
    wanted = [...new Set((s.selection || []).map((p) => p.body).filter(Boolean))];
  }
  if (!wanted.length) throw new Error("Pick one or more bodies first");
  const doc = await api.run("document.get", {});
  return wanted.map((id) => {
    const b = doc.bodies.find((x) => x.id === id);
    if (!b) throw new Error(`There is no body "${id}"`);
    return b;
  });
}

/** A box holding all of a body: asking for faces by box also gives each one's bounds. */
const wider = (b) => ({ min: b.min.map((m) => m - 1), max: b.max.map((m) => m + 1) });

/** The setting that names a side of the part, per connector type. */
const SIDE_KEY = { bolt: "access", dovetail: "slide" };

/** A picked face as { face, side: "+X".."-Z" from its normal, bbox }. */
async function faceSide(api, body, face, around) {
  const r = await api.run("inspect.body", { body, faces: { names: [face], box: wider(around) }, edges: false });
  const f = (r.faces || [])[0];
  if (!f || f.surface !== "plane" || !f.normal) throw new Error("Pick a flat face for the side");
  const i = f.normal.findIndex((x) => Math.abs(x) > 0.99);
  if (i < 0) throw new Error("The picked face doesn't point along an axis (X, Y or Z)");
  return { face, side: `${f.normal[i] > 0 ? "+" : "-"}${PC.AXES[i]}`, bbox: f.bbox };
}

/**
 * A body's screw or stopper sides: the picked faces (one per wall, say) and the side used where
 * none of them applies. given: "+Z", { face }, { faces, else }; else the faces picked on the body.
 */
async function sidesOf(api, body, bbox, connector, given, picks) {
  const key = SIDE_KEY[connector.type];
  if (!key) return { side: null, faces: [] };
  if (typeof given === "string") { PC.parseDirection(given); return { side: given, faces: [] }; }
  const side = (given && given.else) || connector[key];
  PC.parseDirection(side);
  const names = given ? given.faces || (given.face ? [given.face] : []) : picks.get(body) || [];
  const faces = [];
  for (const name of names) faces.push(await faceSide(api, body, name, bbox));
  return { side, faces };
}

/** The body's faces and edges as a shape (SPEC 4.1); only its bounds when they can't be listed. */
async function readShape(api, body, bbox) {
  const r = await api.run("inspect.body", { body, faces: { box: wider(bbox) }, maxFaces: 4000 });
  if (r.facesTruncated || !r.edges || !r.edges.length || !r.faces.every((f) => f.bbox)) return PC.boxShape(bbox);
  const count = r.edges.filter((e) => e.curve !== "line").length > 300 ? 8 : 24;
  const edges = [];
  for (const e of r.edges) {
    const line = e.curve === "line";
    const points = line ? e.endpoints : PC.edgeLine(await api.run("inspect.edgePoints", { body, edge: e.key, count }));
    edges.push({ points, faces: e.faces, line });
  }
  return PC.makeShape(bbox, r.faces, edges);
}

/** Sizes and cuts for each body. Changes nothing. */
async function analyse(api, args) {
  const connector = PC.connectorSettings(args.connector);
  const protrusion = PC.protrusion(connector);
  const options = { ...args.volume, protrusion };
  const usable = PC.usableVolume(options);
  const bodies = [];
  const picks = new Map();
  if (SIDE_KEY[connector.type]) {
    for (const p of (await api.run("selection.get", {})).selection || []) {
      if (p.type === "face") picks.set(p.body, [...(picks.get(p.body) || []), p.face]);
    }
  }
  for (const b of await pickedBodies(api, args.bodies)) {
    const { massProps: { bbox } } = await summary(api, b.id);
    const given = args.cuts && args.cuts[b.id];
    const size = [0, 1, 2].map((i) => PC.round(bbox.max[i] - bbox.min[i]));
    const shape = given || !PC.fitsTurned(size, usable) ? await readShape(api, b.id, bbox) : undefined;
    const plan = given ? PC.checkCuts(bbox, given, { ...options, shape }) : PC.planCuts(bbox, { ...options, shape });
    const { side, faces } = await sidesOf(api, b.id, bbox, connector, args.sides && args.sides[b.id], picks);
    // Directions and the connector's reach are checked against every cut before anything changes.
    for (const cut of plan.cuts) {
      const i = PC.axisIndex(cut.axis);
      const direction = side || (connector.type === "snap" && connector.flex !== "auto" ? `+${connector.flex}` : null);
      const picked = faces.some((f) => PC.parseDirection(f.side).axis !== cut.axis && f.bbox.min[i] <= cut.at && f.bbox.max[i] >= cut.at);
      if (direction && !picked && PC.parseDirection(direction).axis === cut.axis) {
        throw new Error(`The direction ${direction} must run across the cut, but "${b.name}" is cut along ${cut.axis}. Pick a face on each wall, or choose another side`);
      }
      const edges = [bbox.min[i], ...plan.cuts.filter((c) => c.axis === cut.axis).map((c) => c.at), bbox.max[i]];
      if (edges.slice(1).some((e, k) => e - edges[k] <= protrusion)) throw new Error(`A chunk of "${b.name}" is shorter than the connector reaches (${protrusion} mm)`);
    }
    bodies.push({ id: b.id, name: b.name, component: b.component, bbox, size, side, faces, cuts: plan.cuts, chunks: plan.chunks });
  }
  return { connector, protrusion, options, bodies };
}

PC.plan = async (api, args) => {
  const { protrusion, bodies } = await analyse(api, args);
  return { protrusion, bodies: bodies.map((b) => ({ ...b, faces: b.faces.map(({ bbox, ...f }) => f) })) };
};

/** Keeps every feature it makes, so any of it can be taken back. */
function builder(api) {
  const features = [];
  const check = () => { if (api.cancelled()) throw new Error("Cancelled"); };
  const make = async (id, args) => {
    check();
    const r = await api.run(id, args);
    features.push(r.id);
    if (r.state === "error") throw new Error(`${id} failed`);
    return r;
  };
  /** Delete the features made since `mark`, newest first. */
  const rollback = async (mark) => {
    while (features.length > mark) await api.run("timeline.delete", { id: features.pop() });
  };
  const solid = async (s) => {
    if (s.kind === "cylinder") return (await make("model.cylinder", { origin: s.origin, axis: s.axis, radius: s.r, height: s.h, operation: "new" })).createdBodies[0];
    if (s.kind === "box") return (await make("model.box", { origin: s.min, size: s.max.map((m, i) => PC.round(m - s.min[i])), operation: "new" })).createdBodies[0];
    if (s.kind === "minus") {
      const base = await solid(s.base);
      const r = await make("model.boolean", { operation: "subtract", target: base, tools: [await solid(s.tool)] });
      if ((r.createdBodies || []).length) throw new Error("A connector shape came apart");
      return base;
    }
    return prism(s);
  };
  /**
   * A profile pulled along an axis. The sketch is written with edit.applyOps: opening the sketch
   * editor would add Undo steps of its own, and one Undo must remove a whole Apply.
   * On an origin plane the sketch's (x, y) are the other two world axes in order.
   */
  const prism = async (s) => {
    check();
    const [base, sign] = PLANE[s.normalAxis];
    const lines = s.points.map((a, i) => ({ kind: "line", a, b: s.points[(i + 1) % s.points.length] }));
    const { results: [sketch] } = await api.run("edit.applyOps", {
      ops: [
        { op: "addFeature", feature: { id: "pcProfile", type: "sketch", name: "Connector profile", plane: { type: "origin", plane: base, offset: PC.round(sign * s.from) }, entities: [] } },
        { op: "addSketchEntities", sketch: "$0", entities: lines },
      ],
    });
    features.push(sketch.id);
    const { profiles } = await api.run("sketch.get", { sketch: sketch.id });
    if (profiles.length !== 1) throw new Error("A connector profile didn't close into one shape");
    const e = await make("model.extrude", { sketch: sketch.id, regions: [profiles[0].region], distance: PC.round(sign * (s.to - s.from)), operation: "new" });
    return e.createdBodies[0];
  };
  // Components made, and where each original body came from, to take them back too.
  const components = [];
  return { features, components, make, rollback, solid, check };
}

/** One add or cut. false: it didn't do what it should (the caller takes it back). */
async function boolean(api, b, op, target) {
  const before = (await summary(api, target)).massProps.volume;
  const tool = await b.solid(op.solid);
  const r = await b.make("model.boolean", { operation: op.op === "add" ? "union" : "subtract", target, tools: [tool] });
  const after = await summary(api, target);
  if (!after.valid || (r.createdBodies || []).length) return false;
  if (op.expect === undefined) return true;
  return Math.abs(Math.abs(after.massProps.volume - before) - op.expect) <= op.expect * VOLUME_TOLERANCE;
}

async function transfer(api, b, op, sides) {
  const tongue = await b.solid(op.solid);
  const x = await b.make("model.boolean", { operation: "intersect", target: tongue, tools: [sides[op.from]], keepTools: true });
  if (!((await summary(api, tongue)).massProps.volume > 0)) return false;
  const gap = await b.solid(op.cut);
  const cut = await b.make("model.boolean", { operation: "subtract", target: sides[op.from], tools: [gap] });
  const join = await b.make("model.boolean", { operation: "union", target: sides[op.to], tools: [tongue, ...(x.createdBodies || [])] });
  if ((cut.createdBodies || []).length || (join.createdBodies || []).length) return false;
  return (await summary(api, sides.A)).valid && (await summary(api, sides.B)).valid;
}

/** Runs operations; if any fails, none of them stays. */
async function attempt(api, b, ops, sides, loose) {
  const mark = b.features.length, looseMark = loose.length;
  let ok = true;
  try {
    for (const op of ops) {
      if (op.op === "transfer") ok = await transfer(api, b, op, sides);
      else if (op.op === "loose") loose.push(await b.solid(op.solid));
      else ok = await boolean(api, b, op, sides[op.side]);
      if (!ok) break;
    }
  } catch (e) {
    if (api.cancelled()) throw e;
    ok = false;
  }
  if (!ok) { await b.rollback(mark); loose.length = looseMark; }
  return ok;
}

/** The faces a body has on a cut plane, facing `sign` along the axis, as regions. */
async function cutFaces(api, body, bbox, cut, sign) {
  const i = PC.axisIndex(cut.axis);
  const min = bbox.min.map((m) => m - 1), max = bbox.max.map((m) => m + 1);
  min[i] = cut.at - SLAB; max[i] = cut.at + SLAB;
  const r = await api.run("inspect.body", { body, faces: { box: { min, max }, inside: true, surface: "plane" } });
  const out = [];
  for (const face of (r.faces || []).filter((f) => f.normal[i] * sign > 0.99)) {
    const lines = [];
    for (const e of r.edges.filter((x) => x.faces.includes(face.name))) {
      // A seam: the same face on both sides, no part of the outline.
      if (e.faces[0] === e.faces[1]) continue;
      const pts = e.curve === "line" ? e.endpoints : PC.edgeLine(await api.run("inspect.edgePoints", { body, edge: e.key, count: 48 }));
      lines.push(pts.map((p) => PC.toUV(cut.axis, p)));
    }
    out.push({ body, region: PC.region(PC.chainLoops(lines)) });
  }
  return out;
}

async function splitBody(api, b, info) {
  const copy = (await b.make("model.move", { bodies: [info.id], copy: true, translate: [0, 0, 0] })).createdBodies[0];
  await api.run("body.update", { body: info.id, props: { visible: false } });
  const pieces = [copy];
  for (const cut of info.cuts) {
    const i = PC.axisIndex(cut.axis);
    // An origin plane with an offset: no construction plane is left behind.
    const [base, sign] = PLANE[cut.axis];
    const plane = { type: "origin", plane: base, offset: PC.round(sign * cut.at) };
    for (const id of pieces.slice()) {
      const { massProps: { bbox } } = await summary(api, id);
      if (bbox.min[i] < cut.at - SLAB && bbox.max[i] > cut.at + SLAB) {
        pieces.push(...(await b.make("model.split", { body: id, plane })).createdBodies);
      }
    }
  }
  return pieces;
}

async function findJoints(api, info, pieces) {
  const boxes = new Map();
  for (const id of pieces) boxes.set(id, (await summary(api, id)).massProps.bbox);
  const joints = [];
  for (const cut of info.cuts) {
    const i = PC.axisIndex(cut.axis), A = [], B = [];
    for (const [id, box] of boxes) {
      if (Math.abs(box.max[i] - cut.at) < SLAB) A.push(...(await cutFaces(api, id, box, cut, 1)));
      if (Math.abs(box.min[i] - cut.at) < SLAB) B.push(...(await cutFaces(api, id, box, cut, -1)));
    }
    for (const p of PC.pairRegions(A.map((f) => f.region), B.map((f) => f.region))) {
      joints.push({ cut, sides: { A: A[p.a].body, B: B[p.b].body }, region: p.region });
    }
  }
  return joints;
}

/** The connector settings for one joint: its side comes from the face picked on its wall. */
function jointSettings(info, connector, joint, where, result) {
  const key = SIDE_KEY[connector.type];
  if (!key) return { settings: connector, side: null };
  const face = PC.pickedFace(info.faces, { axis: joint.cut.axis, at: joint.cut.at, bbox: joint.region.bbox });
  const side = face ? face.side : info.side;
  if (PC.parseDirection(side).axis === joint.cut.axis) throw new Error(`pick a face on this wall: ${side} doesn't run across the cut`);
  if (!face && info.faces.length) result.warnings.push(`Joint at ${where}: no picked face on this wall; used ${side}`);
  return { settings: { ...connector, [key]: side }, side };
}

async function connect(api, b, joint, info, connector, result) {
  const { cut, sides, region } = joint;
  const where = `${cut.axis} = ${Math.round(cut.at * 100) / 100}`;
  let c, settings, side;
  try {
    ({ settings, side } = jointSettings(info, connector, joint, where, result));
    c = PC.connector(settings, { axis: cut.axis, at: cut.at, region, partBox: info.bbox });
  } catch (e) {
    result.joints.push({ axis: cut.axis, at: cut.at, wanted: 0, placed: 0, ok: false });
    result.warnings.push(`Joint at ${where}: ${e.message}`);
    return;
  }
  for (const w of c.warnings) if (!result.warnings.includes(w)) result.warnings.push(w);
  const report = { axis: cut.axis, at: cut.at, side, wanted: c.count, placed: 0, ok: true };
  result.joints.push(report);
  if (c.jointOps.length && !(await attempt(api, b, c.jointOps, sides, result.loose))) {
    report.ok = false;
    result.warnings.push(`Joint at ${where}: the connector couldn't be built on this shape`);
    return;
  }
  const chosen = [];
  let candidates = c.candidates, roomy = PC.preferred(candidates, c.count, c.separated), failed = 0;
  while (chosen.length < c.count && failed < MAX_TRIES) {
    const next = PC.nextSite(roomy, chosen, c.separated, c.count) || PC.nextSite(candidates, chosen, c.separated, c.count);
    if (!next) break;
    if (await attempt(api, b, c.siteOps(next.pos), sides, result.loose)) {
      chosen.push(next.pos);
      if (c.bolt) result.bolts.push(c.bolt(next.pos));
      if (c.driverReach) {
        const reach = c.driverReach(next.pos);
        report.driverReach = Math.max(report.driverReach || 0, reach);
        result.driverReach = Math.max(result.driverReach, reach);
      }
    } else {
      failed++;
      // Skip the failed spot and its near neighbours.
      const elsewhere = (x) => Math.hypot(x.pos[0] - next.pos[0], x.pos[1] - next.pos[1]) > 1.5;
      candidates = candidates.filter(elsewhere);
      roomy = roomy.filter(elsewhere);
    }
  }
  report.placed = chosen.length;
  if (c.count && !chosen.length) { report.ok = false; result.warnings.push(`Joint at ${where}: no room for a ${settings.type} connector`); }
  else if (chosen.length < c.count) result.warnings.push(`Joint at ${where}: only ${chosen.length} of ${c.count} connectors fit`);
}

async function chunkBody(api, b, info, plan, step) {
  const result = { source: info.id, name: info.name, cuts: info.cuts, chunks: [], joints: [], loose: [], bolts: [], side: info.side, driverReach: 0, warnings: [] };
  if (!info.cuts.length) {
    result.warnings.push(`"${info.name}" already fits: not cut`);
    return result;
  }
  const start = b.features.length;
  await step(`Cutting ${info.name}`);
  const pieces = await splitBody(api, b, info);
  const joints = await findJoints(api, info, pieces);
  for (const joint of joints) {
    await step(`Connectors on ${info.name}`);
    await connect(api, b, joint, info, plan.connector, result);
  }
  if (!joints.length) result.warnings.push("No matching cut faces were found");

  const measured = [];
  for (const id of pieces) measured.push({ id, bbox: (await summary(api, id)).massProps.bbox });
  // By position, ignoring the rounding noise between pieces' bounds.
  const apart = (x) => (Math.abs(x) > SLAB ? x : 0);
  measured.sort((p, q) => [0, 1, 2].reduce((d, i) => d || apart(p.bbox.min[i] - q.bbox.min[i]), 0));
  const usable = PC.usableVolume(plan.options);
  for (const [k, p] of measured.entries()) {
    const name = `${info.name} ${k + 1}/${measured.length}`;
    await api.run("body.update", { body: p.id, props: { name } });
    const size = [0, 1, 2].map((i) => PC.round(p.bbox.max[i] - p.bbox.min[i]));
    const fit = PC.fitsTurned(size, usable) ? {}
      : plan.options.turn ? PC.fit((await readShape(api, p.id, p.bbox)).segments.flatMap((s) => [s.a, s.b]), usable, true) : null;
    const fits = !!fit;
    if (!fits) result.warnings.push(`${name} is still too big (${size.map((s) => Math.round(s * 10) / 10).join(" × ")})`);
    result.chunks.push({ id: p.id, name, size, fits, ...(fit && fit.angle !== undefined ? { turn: fit } : {}) });
  }
  for (const [k, id] of result.loose.entries()) await api.run("body.update", { body: id, props: { name: `Dowel pin ${k + 1}` } });
  // The original and everything made from it, together in a component inside the original's.
  const home = info.component || "root";
  const { id: component } = await api.run("component.create", { name: `${info.name} (chunked)`, parent: home, activate: false });
  b.components.push({ component, original: info.id, home });
  await api.run("body.moveToComponent", { bodies: [info.id, ...result.chunks.map((c) => c.id), ...result.loose], component });
  result.component = component;
  const made = b.features.slice(start);
  if (made.length > 1) await api.run("timeline.group", { ids: made, name: `Chunk ${info.name}` });
  return result;
}

function shoppingList(connector, bodies) {
  const bolts = bodies.flatMap((b) => b.bolts);
  if (!bolts.length) return [];
  const count = new Map();
  for (const b of bolts) count.set(b, (count.get(b) || 0) + 1);
  return [...[...count].map(([b, n]) => ({ item: `${b} socket head bolt`, count: n })), { item: `${connector.size} heat-set insert`, count: bolts.length }];
}

PC.apply = async (api, args) => {
  const plan = await analyse(api, args);
  const b = builder(api);
  const total = plan.bodies.reduce((n, x) => n + (x.cuts.length ? 1 + x.cuts.length : 0), 0);
  let done = 0;
  const step = async (text) => { b.check(); await api.progress(Math.min(1, done++ / Math.max(1, total)), text); };
  const bodies = [];
  try {
    for (const info of plan.bodies) bodies.push(await chunkBody(api, b, info, plan, step));
  } catch (e) {
    if (!b.features.length) throw e;
    // PhysCAD keeps what a failed command had done, and hides its message: take our own work
    // back and answer with the reason instead.
    try {
      for (const c of b.components.reverse()) {
        await api.run("body.moveToComponent", { bodies: [c.original], component: c.home });
        await api.run("component.delete", { id: c.component, contents: "keep" });
      }
      await b.rollback(0);
      for (const info of plan.bodies) await api.run("body.update", { body: info.id, props: { visible: true } });
    } catch {
      throw new Error(`${e.message}. Use Undo to remove what was built`);
    }
    return { protrusion: plan.protrusion, bodies: [], hardware: [], failed: e.message };
  }
  return { protrusion: plan.protrusion, bodies, hardware: shoppingList(plan.connector, bodies) };
};

if (typeof module !== "undefined") module.exports = PC;
