// A stand-in for PhysCAD's commands. Reply shapes copied from PhysCAD 0.9.29; every body is
// treated as its bounding box (plus the boxes joined to it since: `parts`).
const AXIS = { YZ: [0, 1], XZ: [1, -1], XY: [2, 1] };
const FRAMES = {
  YZ: { xDir: [0, 1, 0], normal: [1, 0, 0] },
  XZ: { xDir: [1, 0, 0], normal: [0, -1, 0] },
  XY: { xDir: [1, 0, 0], normal: [0, 0, 1] },
};
const clone = (x) => structuredClone(x);
const boxVolume = (b) => b.max.reduce((v, m, i) => v * (m - b.min[i]), 1);
const partsOf = (b) => b.parts || [{ min: [...b.min], max: [...b.max] }];
/** How much of a cylinder's length lies in a body. */
const along = (target, tool) => {
  const { i } = tool.cyl;
  return partsOf(target).reduce((sum, p) => {
    const holds = [0, 1, 2].every((k) => k === i || ((tool.min[k] + tool.max[k]) / 2 >= p.min[k] && (tool.min[k] + tool.max[k]) / 2 <= p.max[k]));
    return holds ? sum + Math.max(0, Math.min(p.max[i], tool.max[i]) - Math.max(p.min[i], tool.min[i])) : sum;
  }, 0);
};
/** A prism's volume past a cut: its profile clipped at the body's face. */
const beyond = (target, tool, union) => {
  const base = partsOf(target)[0], { world, width } = tool.prism;
  for (let i = 0; i < 3; i++) {
    const at = union ? base.max[i] : base.min[i];
    if (Math.abs(tool.min[i] - (at - 0.5)) > 1e-6) continue;
    const flat = [0, 1, 2].find((k) => Math.abs(tool.max[k] - tool.min[k] - width) < 1e-9 && k !== i);
    const o = 3 - i - flat, out = [];
    world.forEach((a, n) => {
      const b = world[(n + 1) % world.length];
      if (a[i] >= at) out.push(a);
      if ((a[i] >= at) !== (b[i] >= at)) out.push(a.map((v, k) => v + ((at - a[i]) / (b[i] - a[i])) * (b[k] - v)));
    });
    return (Math.abs(out.reduce((sum, a, n) => { const b = out[(n + 1) % out.length]; return sum + a[i] * b[o] - b[i] * a[o]; }, 0)) / 2) * width;
  }
  return 100;
};

module.exports = function fakePhysCAD(boxes) {
  const state = { bodies: new Map(), planes: new Map(), sketches: new Map(), features: new Map(), selection: [], components: new Map([["c0", { name: "Component 1", parent: "root" }]]) };
  const assert = (ok, what) => { if (!ok) throw new Error(`Expected ${what}`); };
  let next = 100;
  const calls = [];
  const fake = { state, calls, shortBooleans: 0, failOn: null };
  for (const b of boxes) state.bodies.set(b.id, { name: b.name, min: b.min, max: b.max, volume: boxVolume(b), visible: true, component: "c0" });

  const body = (id) => {
    const b = state.bodies.get(id);
    if (!b) throw new Error(`No body ${id}`);
    return b;
  };
  const feature = (fn) => {
    const id = `f${next++}`;
    const before = clone(state.bodies);
    const result = fn(id) || {};
    state.features.set(id, { before, after: clone(state.bodies) });
    return { id, state: "ok", createdBodies: [], modifiedBodies: [], removedBodies: [], ...result };
  };

  const commands = {
    "document.get": () => ({ bodies: [...state.bodies].map(([id, b]) => ({ id, name: b.name, visible: b.visible, component: b.component })), components: [...state.components].map(([id, c]) => ({ id, ...c })) }),
    "selection.get": () => ({ selection: state.selection, components: [] }),
    "inspect.body": ({ body: id, faces }) => {
      const b = body(id);
      const out = { id, name: b.name, valid: true, massProps: { volume: b.volume, bbox: { min: [...b.min], max: [...b.max] } } };
      if (!faces) return out;
      // Faces asked for by name, as picked: "f1:+z" faces +Z; "curved" and "tilted" can't be used.
      if (faces.names) return { ...out, edges: [], faces: faces.names.map((n) => {
        // As PhysCAD: faces carry their bounds only when a box is part of the filter.
        const bounds = (x) => (faces.box ? x : undefined);
        const m = /([+-])([xyz])$/.exec(n);
        if (m) {
          const i = "xyz".indexOf(m[2]), bbox = { min: [...b.min], max: [...b.max] };
          bbox.min[i] = bbox.max[i] = m[1] === "+" ? b.max[i] : b.min[i];
          return { name: n, surface: "plane", normal: [0, 1, 2].map((k) => (k === i ? (m[1] === "+" ? 1 : -1) : 0)), bbox: bounds(bbox) };
        }
        return n.endsWith("tilted") ? { name: n, surface: "plane", normal: [0.7071, 0.7071, 0], bbox: { min: b.min, max: b.max } } : { name: n, surface: "cylinder", bbox: { min: b.min, max: b.max } };
      }) };
      const i = [0, 1, 2].find((k) => faces.box.max[k] - faces.box.min[k] < 0.1);
      const at = (faces.box.max[i] + faces.box.min[i]) / 2;
      const sign = Math.abs(b.max[i] - at) < 0.02 ? 1 : Math.abs(b.min[i] - at) < 0.02 ? -1 : 0;
      if (!sign) return { ...out, faces: [], edges: [] };
      const [u, v] = [0, 1, 2].filter((k) => k !== i);
      const corner = (a, c) => { const p = [0, 0, 0]; p[i] = at; p[u] = a; p[v] = c; return p; };
      const pts = [corner(b.min[u], b.min[v]), corner(b.max[u], b.min[v]), corner(b.max[u], b.max[v]), corner(b.min[u], b.max[v])];
      const name = `f9:cut#${id}`;
      return {
        ...out,
        faces: [{ name, surface: "plane", normal: [0, 1, 2].map((k) => (k === i ? sign : 0)) }],
        edges: pts.map((p, k) => ({ key: `e${k}|${name}`, curve: "line", endpoints: [p, pts[(k + 1) % 4]], faces: [`e${k}`, name] })),
      };
    },
    "model.move": ({ bodies: [id] }) => feature((f) => { state.bodies.set(`${f}.0`, { ...clone(body(id)), visible: true }); return { createdBodies: [`${f}.0`] }; }),
    "body.update": ({ body: id, props }) => { if (state.bodies.has(id)) Object.assign(body(id), props); return {}; },
    "model.offsetPlane": ({ base, offset }) => feature((f) => {
      const [i, s] = AXIS[base];
      const origin = [0, 0, 0]; origin[i] = s * offset;
      const frame = { origin, ...FRAMES[base] };
      state.planes.set(f, { i, at: s * offset, frame });
      return { plane: { id: f, frame } };
    }),
    "model.split": ({ body: id, plane }) => feature((f) => {
      assert(plane.type === "origin", "a split with no construction plane");
      const [i, s] = AXIS[plane.plane], at = s * plane.offset;
      const b = body(id), up = clone(b), share = (at - b.min[i]) / (b.max[i] - b.min[i]);
      up.min = [...b.min]; up.min[i] = at; up.volume = b.volume * (1 - share);
      b.max = [...b.max]; b.max[i] = at; b.volume *= share; delete b.parts; delete up.parts;
      // Real bounds differ by rounding noise from piece to piece.
      if (fake.jitter) up.min = up.min.map((m, k) => (k === i ? m : m - 1e-7));
      state.bodies.set(`${id}~${f}.1`, up);
      return { createdBodies: [`${id}~${f}.1`], modifiedBodies: [id] };
    }),
    "model.cylinder": ({ origin, axis, radius, height }) => feature((f) => {
      const i = axis.findIndex((a) => a !== 0), end = origin[i] + axis[i] * height;
      const min = origin.map((o) => o - radius), max = origin.map((o) => o + radius);
      min[i] = Math.min(origin[i], end); max[i] = Math.max(origin[i], end);
      state.bodies.set(f, { name: "Cylinder", min, max, volume: Math.PI * radius ** 2 * height, visible: true, cyl: { i, radius, height } });
      return { createdBodies: [f] };
    }),
    "model.box": ({ origin, size }) => feature((f) => {
      const b = { name: "Box", min: [...origin], max: origin.map((o, i) => o + size[i]), visible: true };
      state.bodies.set(f, { ...b, volume: boxVolume(b) });
      return { createdBodies: [f] };
    }),
    "edit.applyOps": ({ ops: [add, entities] }) => {
      const { plane } = add.feature, [i, s] = AXIS[plane.plane];
      const origin = [0, 0, 0]; origin[i] = s * plane.offset;
      // As PhysCAD: an id already in the document gets a new one.
      const id = state.sketches.has(add.feature.id) ? `f${next++}` : add.feature.id;
      state.sketches.set(id, { plane: { i, at: s * plane.offset, frame: { origin, ...FRAMES[plane.plane] } }, points: entities.entities.map((e) => e.a) });
      state.features.set(id, { before: clone(state.bodies), after: clone(state.bodies) });
      return { results: [{ id, name: add.feature.name }, { ids: entities.entities.map((_, k) => `e${k}`) }] };
    },
    "sketch.get": ({ sketch }) => ({ frame: state.sketches.get(sketch).plane.frame, profiles: [{ region: "r1", holes: 0 }] }),
    "model.extrude": ({ sketch, distance }) => feature((f) => {
      const { plane, points } = state.sketches.get(sketch);
      const { origin, xDir, normal } = plane.frame;
      const y = [normal[1] * xDir[2] - normal[2] * xDir[1], normal[2] * xDir[0] - normal[0] * xDir[2], normal[0] * xDir[1] - normal[1] * xDir[0]];
      const all = points.flatMap(([a, c]) => [0, distance].map((d) => origin.map((o, k) => o + a * xDir[k] + c * y[k] + d * normal[k])));
      const min = [0, 1, 2].map((k) => Math.min(...all.map((p) => p[k]))), max = [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])));
      const world = points.map(([a, c]) => origin.map((o, k) => o + a * xDir[k] + c * y[k]));
      state.bodies.set(f, { name: "Extrude", min, max, volume: boxVolume({ min, max }), visible: true, prism: { world, width: Math.abs(distance) } });
      return { createdBodies: [f] };
    }),
    "model.boolean": ({ operation, target, tools, keepTools }) => feature(() => {
      const t = body(target);
      for (const id of tools) {
        const tool = body(id);
        if (operation === "intersect") {
          const other = tool;
          t.min = t.min.map((m, k) => Math.max(m, other.min[k])); t.max = t.max.map((m, k) => Math.min(m, other.max[k]));
          t.volume = Math.min(t.volume, other.volume) / 2; delete t.prism;
          continue;
        }
        let delta = 100;
        if (tool.cyl) {
          const overlap = along(t, tool);
          delta = Math.PI * tool.cyl.radius ** 2 * (operation === "subtract" ? overlap : tool.cyl.height - overlap);
        } else if (tool.prism) delta = beyond(t, tool, operation === "union");
        if (tool.cyl && fake.shortBooleans > 0) { fake.shortBooleans--; delta /= 2; }
        if (operation === "union") {
          t.parts = partsOf(t);
          if (!tool.cyl && !tool.prism) t.parts.push({ min: [...tool.min], max: [...tool.max] });
          t.min = t.min.map((m, k) => Math.min(m, tool.min[k])); t.max = t.max.map((m, k) => Math.max(m, tool.max[k]));
        }
        t.volume += operation === "subtract" ? -delta : delta;
        if (!keepTools) state.bodies.delete(id);
      }
      return { modifiedBodies: [target], removedBodies: keepTools ? [] : tools };
    }),
    "timeline.delete": ({ id }) => {
      const f = state.features.get(id);
      if (!f) throw new Error(`No feature ${id}`);
      // Undo just this feature's own changes.
      for (const k of f.after.keys()) if (!f.before.has(k)) state.bodies.delete(k);
      for (const [k, b] of f.before) {
        const now = state.bodies.get(k), was = f.after.get(k);
        if (!was) state.bodies.set(k, clone(b));
        else if (now && JSON.stringify(was) !== JSON.stringify(b)) state.bodies.set(k, { ...clone(b), name: now.name, visible: now.visible });
      }
      state.features.delete(id);
      return { deleted: id };
    },
    "timeline.group": () => ({ id: "g1" }),
    "component.create": ({ name, parent }) => { const id = `c${next++}`; state.components.set(id, { name, parent }); return { id }; },
    "body.moveToComponent": ({ bodies, component }) => { if (component !== "root" && !state.components.has(component)) throw new Error(`No component ${component}`); for (const id of bodies) body(id).component = component; return { moved: bodies }; },
    "component.delete": ({ id }) => { const c = state.components.get(id); for (const b of state.bodies.values()) if (b.component === id) b.component = c.parent; state.components.delete(id); return [{ id }]; },
  };

  fake.run = async (id, args = {}) => {
    calls.push({ id, args: clone(args) });
    if (fake.failOn === id) throw new Error(`${id} broke`);
    if (!commands[id]) throw new Error(`Unknown command ${id}`);
    return clone(commands[id](args));
  };
  fake.ids = () => calls.map((c) => c.id);
  fake.changed = () => calls.filter((c) => !/^(document\.get|selection\.get|inspect\.)/.test(c.id));
  return fake;
};
