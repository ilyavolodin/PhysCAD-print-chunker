// What each connector builds (SPEC 3 and 4.5).
const PC = (globalThis.PC ||= {});

const DEFAULTS = {
  none: {},
  pin: { mode: "integral", diameter: 5, length: 8, clearance: 0.05, count: 2 },
  bolt: { size: "M3", grip: 6, driverDia: 7.5, access: "-Z", overlap: 16, clearance: 0.15, count: 2, hardware: {} },
  dovetail: { slide: "+Z", stop: 3, end: "flat", length: 10, neck: 0.4, angle: 15, clearance: 0.15 },
  snap: { flex: "auto", slot: 0, length: 14, thickness: 1.6, width: 6, barb: 1, barbLength: 3, clearance: 0.2, count: 2, maxStrain: 0.02 },
};

const positive = (s, ...keys) => {
  for (const k of keys) if (!(s[k] > 0)) throw new Error(`The ${k} must be more than 0`);
};

/** Settings with defaults filled in, checked. */
PC.connectorSettings = (given = {}) => {
  const type = given.type || "pin";
  if (!DEFAULTS[type]) throw new Error(`Unknown connector type "${type}"`);
  const s = { type, minWall: 1.6, ...DEFAULTS[type] };
  for (const [k, v] of Object.entries(given)) if (v !== undefined && v !== null) s[k] = v;
  if (type === "none") return s;
  positive(s, "minWall");
  if (!(s.clearance >= 0)) throw new Error("The clearance can't be below 0");
  if ("count" in DEFAULTS[type] && !(Number.isInteger(s.count) && s.count >= 1 && s.count <= 20)) throw new Error("The count must be 1 to 20");
  if (type === "pin") {
    positive(s, "diameter", "length");
    if (!["integral", "dowel"].includes(s.mode)) throw new Error(`Unknown pin mode "${s.mode}"`);
  }
  if (type === "bolt") {
    const h = PC.hardware(s.size, s.hardware);
    positive(s, "grip", "overlap", "driverDia");
    PC.parseDirection(s.access);
    const need = Math.ceil(2 * (boreRadius(s, h) + s.minWall));
    if (s.overlap < need - 1e-9) throw new Error(`The overlap is too short for ${s.size} and a ${s.driverDia} mm driver: use at least ${need} mm`);
  }
  if (type === "dovetail") {
    positive(s, "length", "neck");
    if (!(s.angle > 0 && s.angle < 45)) throw new Error("The dovetail angle must be between 0 and 45 degrees");
    if (!(s.stop === 0 || s.stop >= Math.max(2, s.minWall))) throw new Error(`The stopper must be at least ${Math.max(2, s.minWall)} mm thick, or 0 for none`);
    if (!["flat", "sloped"].includes(s.end)) throw new Error(`Unknown stopper end "${s.end}" (use flat or sloped)`);
    PC.parseDirection(s.slide);
  }
  if (type === "snap") {
    positive(s, "length", "thickness", "width", "barb", "barbLength");
    if (!(s.barb > s.clearance)) throw new Error("The barb must be bigger than the clearance, or it never catches");
    if (!(s.length > s.barbLength + s.clearance)) throw new Error("The snap hook is too short for its barb");
    if (!["auto", ...PC.AXES].includes(s.flex)) throw new Error(`Unknown prong direction "${s.flex}" (use auto, X, Y or Z)`);
    if (!(s.slot >= 0)) throw new Error("The slot can't be below 0");
    const least = leastSlot(s);
    if (s.slot && s.slot < least - 1e-9) throw new Error(`The slot is too narrow for the prongs to bend into: use at least ${least.toFixed(1)} mm`);
  }
  return s;
};

/** The screwdriver's bore: room for the driver, never less than the bolt's head. */
const boreRadius = (s, h) => Math.max(h.head, s.driverDia) / 2 + 0.25;
/** How far each prong's tip moves in when its barb is squeezed through the throat. */
const tipSwing = (s) => (s.barb - s.clearance) * (1 + (1.5 * s.barbLength) / (s.length - s.barbLength));
/** The tips must not meet; under 1 mm a printed slot fuses shut. */
const leastSlot = (s) => Math.max(1, 2 * tipSwing(s) + 0.2);

/** How far side A reaches past a cut. */
PC.protrusion = (s) => {
  if (s.type === "pin") return s.mode === "dowel" ? 0 : s.length;
  if (s.type === "bolt") return s.overlap;
  return s.type === "dovetail" || s.type === "snap" ? s.length : 0;
};

const unit = (i, sign = 1) => [0, 1, 2].map((k) => (k === i ? sign : 0));
const circle = (r) => Math.PI * r * r;

/** A cylinder along world axis i, from coordinate `from` to `to` (either order), through point p. */
function cyl(i, p, from, to, r) {
  const origin = p.slice();
  origin[i] = PC.round(from);
  return { kind: "cylinder", origin, axis: unit(i, to >= from ? 1 : -1), r, h: PC.round(Math.abs(to - from)) };
}

const box = (a, b) => ({ kind: "box", min: [0, 1, 2].map((i) => PC.round(Math.min(a[i], b[i]))), max: [0, 1, 2].map((i) => PC.round(Math.max(a[i], b[i]))) });

/** A direction across the cut, and the other axis across the cut. */
function across(ctx, direction, what) {
  const d = PC.parseDirection(direction);
  const n = PC.axisIndex(ctx.axis);
  if (d.index === n) throw new Error(`The ${what} direction ${direction} must run across the cut, which is along ${ctx.axis}`);
  const w = 3 - n - d.index;
  const uv = PC.uvAxes(ctx.axis);
  return { ...d, n, w, di: uv.indexOf(d.index), wi: uv.indexOf(w) };
}

const apart = (min) => (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= min - 1e-9;

function pin(s, ctx) {
  const n = PC.axisIndex(ctx.axis), at = ctx.at, r = s.diameter / 2, R = r + s.clearance;
  const dowel = s.mode === "dowel";
  return {
    count: s.count,
    candidates: PC.discCandidates(ctx.region, (dowel ? R : R) + s.minWall),
    separated: apart(2 * R + s.minWall),
    siteOps(pos) {
      const p = PC.toWorld(ctx.axis, at, pos);
      if (!dowel) return [
        { op: "add", side: "A", solid: cyl(n, p, at - 0.5, at + s.length, r), expect: circle(r) * s.length },
        { op: "cut", side: "B", solid: cyl(n, p, at - 0.5, at + s.length + 0.5, R), expect: circle(R) * (s.length + 0.5) },
      ];
      return [
        { op: "cut", side: "A", solid: cyl(n, p, at - s.length, at + 0.5, R), expect: circle(R) * s.length },
        { op: "cut", side: "B", solid: cyl(n, p, at - 0.5, at + s.length, R), expect: circle(R) * s.length },
        { op: "loose", solid: cyl(n, p, at - s.length + 0.25, at + s.length - 0.25, r), name: "Dowel pin" },
      ];
    },
  };
}

/** A lap joint: the screw goes straight in from the picked side, into an insert in A's tongue. */
function bolt(s, ctx) {
  const d = across(ctx, s.access, "access");
  const h = PC.hardware(s.size, s.hardware);
  const at = ctx.at, L = s.overlap, g = s.clearance;
  const { region, partBox } = ctx;
  const m = PC.round((region.bbox.min[d.di] + region.bbox.max[d.di]) / 2);
  const radius = boreRadius(s, h);
  const depth = h.insertLength + 1;
  const uvPoint = (w, level) => { const p = []; p[d.wi] = w; p[d.di] = level; return p; };
  const rect = (w0, w1, l0, l1) => region.fitsRect(
    [0, 1].map((i) => Math.min(uvPoint(w0, l0)[i], uvPoint(w1, l1)[i])),
    [0, 1].map((i) => Math.max(uvPoint(w0, l0)[i], uvPoint(w1, l1)[i])));
  /** Material from the lap level toward the access face. */
  const thickness = (w) => {
    let t = 0;
    while (t < 1000 && region.distance(uvPoint(w, m + d.sign * (t + 0.25))) > 0) t += 0.25;
    return t;
  };
  const minGrip = 1.5;
  const gripAt = (w) => Math.min(s.grip, thickness(w) - h.headHeight);
  const lengthFor = (grip) => { try { return PC.boltLength(grip, h.insertLength); } catch { return null; } };
  const candidates = [];
  const lo = region.bbox.min[d.wi], hi = region.bbox.max[d.wi], reach = radius + s.minWall;
  for (const w of PC.steps(lo + reach, hi - reach, hi - lo)) {
    const deep = rect(w - reach, w + reach, m, m - d.sign * (depth + s.minWall));
    const t = thickness(w);
    if (!deep || t < h.headHeight + minGrip || lengthFor(gripAt(w)) === null || !rect(w - reach, w + reach, m, m + d.sign * (h.headHeight + minGrip))) continue;
    candidates.push({ pos: uvPoint(PC.round(w), m), score: Math.min(w - lo, hi - w) });
  }

  // The slab of B over the overlap, on the half away from the access face, goes to A. The only
  // gap is at the tongue's tip: the faces the screw pulls together touch.
  const slab = (end, level, spread) => {
    const a = [], b = [];
    a[d.n] = at; b[d.n] = end;
    a[d.w] = lo - spread; b[d.w] = hi + spread;
    a[d.index] = level;
    b[d.index] = d.sign > 0 ? partBox.min[d.index] - 1 - spread : partBox.max[d.index] + 1 + spread;
    return box(a, b);
  };
  return {
    count: s.count,
    jointOps: [{ op: "transfer", from: "B", to: "A", solid: slab(at + L, m, 0.5), cut: slab(at + L + g, m, 0.5) }],
    candidates,
    bolt: (pos) => `${s.size}×${lengthFor(gripAt(pos[d.wi]))}`,
    separated: (p, q) => Math.abs(p[d.wi] - q[d.wi]) >= 2 * radius + s.minWall - 1e-9,
    /** How deep the screwdriver goes in: from the part's face to the head's seat. */
    driverReach: (pos) => PC.round(thickness(pos[d.wi]) - gripAt(pos[d.wi])),
    siteOps(pos) {
      const p = PC.toWorld(ctx.axis, at + L / 2, pos);
      const grip = gripAt(pos[d.wi]);
      const seat = m + d.sign * grip;
      const outside = d.sign > 0 ? partBox.max[d.index] + 1 : partBox.min[d.index] - 1;
      return [
        { op: "cut", side: "A", solid: cyl(d.index, p, m + d.sign * 0.5, m - d.sign * depth, h.insertHole / 2), expect: circle(h.insertHole / 2) * depth },
        { op: "cut", side: "B", solid: cyl(d.index, p, seat, m - d.sign * 0.5, h.clearance / 2) },
        { op: "cut", side: "B", solid: cyl(d.index, p, outside, seat, radius) },
      ];
    },
  };
}

function dovetail(s, ctx) {
  const d = across(ctx, s.slide, "slide");
  const at = ctx.at, g = s.clearance;
  const lo = ctx.region.bbox.min[d.wi], hi = ctx.region.bbox.max[d.wi], W = hi - lo, mid = (lo + hi) / 2;
  const tan = Math.tan((s.angle * Math.PI) / 180);
  const neck = s.neck * W, tip = neck + 2 * s.length * tan;
  if (tip + 2 * s.minWall > W) throw new Error(`The dovetail is too wide: ${tip.toFixed(1)} mm in a ${W.toFixed(1)} mm face (lower the neck, length or angle)`);
  // It slides in toward the slide direction. With a stopper the far end stays closed: the tail
  // and the socket end on the same plane, so pushing home lines the parts up. Sloped: that plane
  // tilts 45° from the cut face toward the tip, so the socket's roof (or the tail's underside,
  // sliding down) prints without supports; the tail is `length` shorter at its tip.
  const sloped = s.stop > 0 && s.end === "sloped";
  const bb = ctx.region.bbox;
  const open = d.sign > 0 ? bb.min[d.di] - 1 : bb.max[d.di] + 1;
  let end = d.sign > 0 ? bb.max[d.di] + 1 : bb.min[d.di] - 1;
  if (s.stop > 0) {
    const far = d.sign > 0 ? bb.max[d.di] : bb.min[d.di];
    const half = tip / 2 + g;
    /** Is there material right across the tail from just short of `e` through the stopper? */
    const whole = (e) => {
      const a = [], b = [];
      a[d.wi] = mid - half; b[d.wi] = mid + half;
      const ends = [e - d.sign * s.minWall, e + d.sign * s.stop];
      a[d.di] = Math.min(...ends); b[d.di] = Math.max(...ends);
      return ctx.region.fitsRect(a, b);
    };
    end = null;
    for (let back = 0; back <= bb.max[d.di] - bb.min[d.di]; back += 0.25) {
      const e = far - d.sign * (s.stop + back);
      if (d.sign * (e - open) < 6 + (sloped ? s.length : 0)) break;
      if (whole(e)) { end = e; break; }
    }
    if (end === null) throw new Error(`There is no room for a stopper ${s.stop} mm thick on the ${s.slide} side${sloped ? " with a sloped end (use a flat end, or a shorter dovetail)" : ""}`);
  }
  const from = Math.min(open, end), to = Math.max(open, end);
  const order = PC.uvAxes(PC.AXES[d.index]);
  const prism = (start, last, grow) => {
    const halfAt = (x) => neck / 2 + (x - at) * tan + grow;
    const corners = [[start, mid - halfAt(start)], [last, mid - halfAt(last)], [last, mid + halfAt(last)], [start, mid + halfAt(start)]];
    return {
      kind: "prism", normalAxis: PC.AXES[d.index], from: PC.round(from), to: PC.round(to),
      points: corners.map(([n, w]) => { const p = []; p[d.n] = n; p[d.w] = w; return order.map((i) => PC.round(p[i])); }),
    };
  };
  const solid = prism(at, at + s.length, 0), cut = prism(at - 0.5, at + s.length + g, g / Math.cos((s.angle * Math.PI) / 180));
  if (!sloped) return { count: 0, jointOps: [{ op: "transfer", from: "B", to: "A", solid, cut }], candidates: [], separated: () => true, siteOps: () => [] };
  // What the slope takes off both: everything on the stopper side of the plane through the
  // stopper plane at the cut face, dropping 1 mm for each 1 mm toward the tip. The same solid
  // for tail and socket: no gap on the slope.
  const n0 = at - 1, n1 = at + s.length + g + 1;
  const level = (n) => end - d.sign * (n - at);
  const pb = ctx.partBox;
  const beyond = d.sign > 0 ? Math.max(pb.max[d.index], level(n0)) + 1 : Math.min(pb.min[d.index], level(n0)) - 1;
  const side = PC.uvAxes(PC.AXES[d.w]);
  const wedge = {
    kind: "prism", normalAxis: PC.AXES[d.w], from: PC.round(lo - 1), to: PC.round(hi + 1),
    points: [[n0, level(n0)], [n1, level(n1)], [n1, beyond], [n0, beyond]].map(([n, h]) => { const p = []; p[d.n] = n; p[d.index] = h; return side.map((i) => PC.round(p[i])); }),
  };
  const minus = (base) => ({ kind: "minus", base, tool: wedge });
  return {
    count: 0,
    jointOps: [{ op: "transfer", from: "B", to: "A", solid: minus(solid), cut: minus(cut) }],
    candidates: [],
    separated: () => true,
    siteOps: () => [],
  };
}

/** Strain at a prong's root, the barb squeezed in. */
PC.snapStrain = (s) => (1.5 * s.thickness * (s.barb - s.clearance)) / (s.length - s.barbLength) ** 2;

/**
 * Two barbed prongs with a slot between them: squeezed together going through the throat, they
 * spring out into the catch pocket. Side by side along a horizontal axis, so the slot prints upright.
 */
function snap(s, ctx) {
  const flex = s.flex !== "auto" ? s.flex : ctx.axis === "Y" ? "X" : ctx.axis === "X" ? "Y" : "X";
  const d = across(ctx, `+${flex}`, "prong");
  const at = ctx.at, c = s.clearance, L = s.length, t = s.thickness, b = s.barb, bl = s.barbLength;
  const slot = s.slot || Math.ceil((2 * tipSwing(s) + 0.4) * 10 - 1e-9) / 10;
  const inner = slot / 2, outer = inner + t;
  const catchAt = L - bl - c;
  const lead = Math.max(0, Math.min(2 * b, catchAt - 1));
  const wide = outer + b + c, throat = outer + c; // half widths of the socket
  const halfWidth = s.width / 2;
  const order = PC.uvAxes(PC.AXES[d.w]);
  const warnings = [];
  const strain = PC.snapStrain(s);
  if (strain > s.maxStrain) {
    const need = bl + Math.sqrt((1.5 * t * (b - c)) / s.maxStrain);
    warnings.push(`Snap prong strain ${(strain * 100).toFixed(1)} % is above ${(s.maxStrain * 100).toFixed(1)} %: make it at least ${need.toFixed(1)} mm long`);
  }
  const rect = { min: [], max: [] };
  rect.min[d.wi] = -halfWidth - c; rect.max[d.wi] = halfWidth + c;
  rect.min[d.di] = -wide; rect.max[d.di] = wide;
  const prism = (p, profile, spread, area) => ({
    solid: {
      kind: "prism", normalAxis: PC.AXES[d.w], from: PC.round(p[d.w] - spread), to: PC.round(p[d.w] + spread),
      points: profile.map(([x, y]) => { const q = []; q[d.n] = at + x; q[d.index] = p[d.index] + y; return order.map((i) => PC.round(q[i])); }),
    },
    expect: area * 2 * spread,
  });
  const prongs = [[-0.5, -outer], [L - bl, -outer], [L - bl, -outer - b], [L, -outer], [L, -inner], [0, -inner],
    [0, inner], [L, inner], [L, outer], [L - bl, outer + b], [L - bl, outer], [-0.5, outer]];
  const socket = [[-0.5, -wide], [0, -wide], [lead, -throat], [catchAt, -throat], [catchAt, -wide], [L + c, -wide],
    [L + c, wide], [catchAt, wide], [catchAt, throat], [lead, throat], [0, wide], [-0.5, wide]];
  return {
    count: s.count,
    warnings,
    candidates: PC.rectCandidates(ctx.region, rect, s.minWall),
    separated: (p, q) => Math.abs(p[d.wi] - q[d.wi]) >= s.width + 2 * c + s.minWall - 1e-9
      || Math.abs(p[d.di] - q[d.di]) >= 2 * wide + s.minWall - 1e-9,
    siteOps(pos) {
      const p = PC.toWorld(ctx.axis, at, pos);
      return [
        { op: "add", side: "A", ...prism(p, prongs, halfWidth, 2 * (L * t + (bl * b) / 2)) },
        { op: "cut", side: "B", ...prism(p, socket, halfWidth + c, 2 * ((L + c) * wide - b * (catchAt - lead / 2))) },
      ];
    },
  };
}

/**
 * The connector on one joint. ctx: { axis, at, region (the face, in uv), partBox }.
 * → { protrusion, count, jointOps, candidates, separated(p, q), siteOps(pos), warnings }
 */
PC.connector = (s, ctx) => {
  const none = { count: 0, candidates: [], separated: () => true, siteOps: () => [] };
  const make = { none: () => none, pin, dovetail, snap, bolt }[s.type];
  return { protrusion: PC.protrusion(s), jointOps: [], warnings: [], ...make(s, ctx) };
};

if (typeof module !== "undefined") module.exports = PC;
