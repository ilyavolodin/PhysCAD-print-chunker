// Test shapes: a rectangular frame (a ring of walls), as inspect.body would describe it.
const PC = require("./load");

/** outer × deep, walls `wall` wide, `high` tall, centred on the Z axis. */
function frame(outer, deep, wall, high) {
  const faces = [], edges = [];
  const rings = [[outer / 2, deep / 2, "o"], [outer / 2 - wall, deep / 2 - wall, "i"]];
  const corners = (x, y, z) => [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
  const face = (name, pts) => faces.push({ name, surface: "plane", bbox: { min: [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i]))), max: [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i]))) } });
  const edge = (a, b, f, g) => edges.push({ points: [a, b], faces: [f, g], line: true });
  face("top", corners(outer / 2, deep / 2, high));
  face("bottom", corners(outer / 2, deep / 2, 0));
  for (const [x, y, r] of rings) {
    const low = corners(x, y, 0), up = corners(x, y, high);
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4, p = (k + 3) % 4;
      face(`${r}${k}`, [low[k], low[n], up[k], up[n]]);
      edge(low[k], low[n], `${r}${k}`, "bottom");
      edge(up[k], up[n], `${r}${k}`, "top");
      edge(low[k], up[k], `${r}${k}`, `${r}${p}`);
    }
  }
  const bbox = { min: [-outer / 2, -deep / 2, 0], max: [outer / 2, deep / 2, high] };
  return PC.makeShape(bbox, faces, edges);
}

module.exports = { frame };
