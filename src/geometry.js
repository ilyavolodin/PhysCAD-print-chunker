// Shared basics. Axis frames: see SPEC.md "Joint frame".
const PC = (globalThis.PC ||= {});

PC.AXES = ["X", "Y", "Z"];
PC.axisIndex = (a) => {
  const i = PC.AXES.indexOf(a);
  if (i < 0) throw new Error(`Unknown axis "${a}"`);
  return i;
};
/** The two world axis indices that make a cut's (u, v). */
PC.uvAxes = (axis) => [[1, 2], [0, 2], [0, 1]][PC.axisIndex(axis)];
/** World point from the position along the cut axis and (u, v). */
PC.toWorld = (axis, n, uv) => {
  const p = [0, 0, 0], [u, v] = PC.uvAxes(axis);
  p[PC.axisIndex(axis)] = n; p[u] = uv[0]; p[v] = uv[1];
  return p;
};
PC.toUV = (axis, p) => PC.uvAxes(axis).map((i) => p[i]);
PC.round = (x) => Math.round(x * 1e6) / 1e6;

/** "+X", "-Z"... as { axis, index, sign }. */
PC.parseDirection = (d) => {
  const m = /^([+-])([XYZ])$/.exec(d);
  if (!m) throw new Error(`Unknown direction "${d}" (use +X, -X, +Y, -Y, +Z or -Z)`);
  return { axis: m[2], index: PC.axisIndex(m[2]), sign: m[1] === "+" ? 1 : -1 };
};

if (typeof module !== "undefined") module.exports = PC;
