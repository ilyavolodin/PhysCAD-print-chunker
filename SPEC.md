# Print Chunker: TDD specification

A PhysCAD plugin that cuts parts too large for a 3D printer into printable chunks and
builds the connectors between them.

## 1. Requirements

| ID | Requirement |
|----|-------------|
| R1 | The person sets the printer's build volume (X, Y, Z) and a safety margin in the panel. Saved between sessions. |
| R2 | The plugin proposes cuts for the picked bodies. The person can move, add and remove cuts before applying. |
| R10 | Large parts of any plan shape (a frame, say) are chunked on several axes in as few pieces as possible. Angled placement on the bed is a choice, off by default. |
| R11 | On a frame the screw or stopper side is picked as one face per wall. |
| R3 | Connectors: alignment pins, heat-set insert + bolt, dovetail with a stopper, split-prong snap. |
| R4 | Bolted joints are lap joints: the screw goes straight in from a side the person picks on each body (a flat face, or a direction), down a bore wide enough for the screwdriver. (The butt-joint pocket was removed: no tool could turn the screw.) |
| R5 | All connector sizes and clearances are editable; bolt sizes M2 to M8 with defaults per size. |
| R6 | The original body is kept (hidden); chunks are copies, named "<part> 1/N" in order along the cuts. The original and chunks go into one new component "<part> (chunked)" inside the original's component. No construction planes are left behind. |
| R7 | One Undo step removes everything an Apply did. |
| R8 | A connector that doesn't fit is never built broken: it is skipped and reported. |
| R9 | A dropdown of popular printers fills in the build volume. The three sizes stay visible and editable; sizes of your own show as "Custom"; the margin is left alone; the choice is remembered. |

### Out of scope for version 1
Rotated or diagonal cut planes, cuts that stop partway through a part, bodies that are not
aligned with the world axes (they are cut by their bounding box), STL/3MF export per chunk
(use File > Export), mesh bodies.

## 2. Platform facts

Verified in PhysCAD 0.9.29:
- `model.split {body, plane}` answers `createdBodies` / `modifiedBodies`; the new face is named `<split id>:cut`.
- `inspect.body {faces:{box, inside:true}}` returns the cut face and its edges with endpoints.
- `model.cylinder` + `model.boolean` union / subtract make pins and holes.
- `sketch.create` / `sketch.finish` add Undo steps of their own, even inside a plugin command.
  Connector profiles are therefore written with `edit.applyOps`.

From the plugin guide and `physcad-plugin.d.ts`:
- `main.js` is one script: no `require` / `import`. It runs in a Worker.
- Commands take no file paths. Lengths are mm.
- Plugin "features" build scripts make only primitives and cannot cut existing bodies, so this is a command plugin.

Found during integration:
- A thrown command is **not** rolled back, and its message is replaced by a generic one.
- Errors the plugin catches itself don't count against it.
- A cut giving several faces on one side names them `<split id>:cut#~…`: faces are found by place and normal.
- A full circle edge's sampled points don't repeat the start.

## 3. Architecture

```
plugin.json  main.js (generated)  panel.html  panel.js  icon.svg
src/    geometry.js  shape.js  planner.js  section.js  layout.js  hardware.js  connectors.js  executor.js  commands.js
tests/  *.test.js (node --test)   fake-physcad.js
tools/  build.js   (concatenates src/ into main.js)
```

Each `src` file is a plain script that adds to one namespace `PC` and ends with a guarded
`module.exports`, so Node can test it and the build can concatenate it.

Pure modules decide *what* to build; only `executor.js` talks to PhysCAD.

**Joint frame.** A cut is `{axis: "X"|"Y"|"Z", at: mm}`. Side **A** is the lower side along
the axis, side **B** the upper. `n` points from A to B. Section coordinates `(u, v)`:
X → (Y, Z), Y → (X, Z), Z → (X, Y).

**Connector operations.** Every connector is a list of abstract operations:

| op | meaning |
|----|---------|
| `add {side, solid}` | union the solid into that side |
| `cut {side, solid}` | subtract it from that side |
| `transfer {from, to, solid, cut}` | move `from ∩ solid` to `to`; remove `cut` (the solid plus the joint gap) from `from` |
| `loose {solid, name}` | a separate body (dowel pin) |

A solid is `{kind:"cylinder", origin, axis, r, h}`, `{kind:"box", min, max}` or
`{kind:"prism", normalAxis, from, to, points}` (points in world coordinates of the other two axes).

## 4. Behaviour

### 4.1 Fit and cut planning (`shape.js`, `planner.js`)
- Usable volume = build volume − 2 × margin on each axis.
- **Shape.** The body's faces and edges (curves sampled) say what each cell of the cut grid holds: its separate pieces, each with its own points. A frame's middle slab is two strips, not one wide box. Without faces and edges, a body counts as its bounding box.
- **Fit.** A piece may lie on any side (all 6 axis assignments). With `volume.turn` (default off) it may also be turned any angle about the vertical; the angle (nearest 45°) is reported.
- A connector's **protrusion** (how far side A reaches past the cut) is added to a piece at its upper cuts.
- A part that already fits gets none.
- **Search.** Best positions on one axis (shortest path over candidate positions) with the other axes' cuts held, tried for each even spacing of the others, then repeated axis by axis on the best. Compared in order: fewest pieces, fewest angled pieces, fewest cuts, fewest cuts within 3 mm of a corner of the part, most even spacing.
- Cuts are whole planes square to the world axes.
- Edited cuts are validated: inside the part, at least `minChunk` (10 mm) apart; every piece is re-checked for fit.

### 4.2 Cross-section (`section.js`)
- Chain a cut face's edges (sampled when curved) into closed loops, tolerance 0.01 mm.
- Region by even-odd rule, so holes work.
- Signed distance from a point to the boundary.
- A cut can give several separate faces; each is its own region.
- Faces of side A and side B are paired by their overlap on the plane.

### 4.3 Layout (`layout.js`)
- Disc placement: centres with distance to boundary ≥ r + minWall, at least 2r + minWall apart.
- One connector goes at the deepest point. Several: spread farthest apart about the middle of the
  face, keeping wall to spare where that doesn't cost a connector.
- Rectangle placement (snap-fit, dovetail neck): the whole rectangle plus minWall inside the region.
- Deterministic: same input, same output. Returns fewer (or none) rather than breaking minWall.

### 4.4 Hardware (`hardware.js`)

| Size | Clearance Ø | Head Ø | Head height | Insert hole Ø | Insert length |
|------|------|------|------|------|------|
| M2 | 2.4 | 3.8 | 2 | 3.2 | 3 |
| M2.5 | 2.9 | 4.5 | 2.5 | 3.6 | 4 |
| M3 | 3.4 | 5.5 | 3 | 4.0 | 5 |
| M4 | 4.5 | 7 | 4 | 5.6 | 8 |
| M5 | 5.5 | 8.5 | 5 | 6.4 | 9.5 |
| M6 | 6.6 | 10 | 6 | 8.0 | 12 |
| M8 | 9 | 13 | 8 | 9.7 | 12.7 |

Insert sizes differ between makers, so every value can be overridden.
Bolt length = grip + insert length, rounded down to a stock length
(4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50) that still engages at least 70 % of the insert.

### 4.5 Connectors (`connectors.js`)

| Type | Operations | Protrusion | Defaults |
|------|-----------|-----------|----------|
| Pin (integral) | add cylinder to A; cut cylinder (r + clearance, depth + 0.5) from B | length | Ø5, length 8, clearance 0.05 per side (a tight fit), count 2 |
| Pin (dowel) | cut holes in A and B; loose pin of length 2 × length − 0.5 | 0 | same |
| Bolt (lap joint) | transfer a slab of B (length `overlap`, the half away from the screw side) to A; no gap on the clamped faces, `clearance` at the tongue tip. Bore of radius max(head, driverDia)/2 + 0.25 from outside to the head seat, clearance hole below it, insert hole in A's tongue | overlap | M3, grip 6, driverDia 7.5, overlap 16, count 2 |
| Dovetail | transfer a trapezoid prism of B to A, narrow at the cut, wider at the tip. It slides toward the `slide` side and the tail and socket end on one plane `stop` mm short of it (zero gap there; clearance on the flanks and tip). stop 0: right through. `end` sloped: tail and socket both lose what lies past a 45° plane through that stopper plane at the cut face, dropping toward the tip, so the socket roof (sliding +Z) or tail underside (sliding −Z) prints without supports; needs `length` more height | length | length 10, neck 40 %, angle 15°, clearance 0.15, stop 3, end flat, slide +Z |
| Snap | add two barbed prongs with a slot between them to A; cut from B a socket with a ramped mouth, a throat and a catch pocket. The prongs bend toward each other. Side by side along the horizontal axis across the cut (`flex` auto) | prong length | L 14, t 1.6, width 6, barb 1, clearance 0.2, slot auto, count 2 |

Rules:
- A screw side or stopper side must be across the cut; otherwise a clear error.
- Sides come from the command's `sides` (a direction, or faces plus an `else` direction), else the faces picked on the body (flat, facing along an axis), else the connector's setting.
- **Per joint:** a joint takes the picked face that runs across its cut, reaches the cut and borders its cut face (the face on its wall). No such face: the `else` / setting direction, with a warning if faces were picked; if that runs along the cut, the joint is reported.
- The stopper is placed where there is material right across the tail for its whole thickness; none: the joint is reported.
- Snap: each tip moves in (barb − c)·(1 + 1.5·barbLength/(L − barbLength)). The slot is at least max(1, 2 × that + 0.2) (auto: + 0.4). Strain 1.5·t·(barb − c)/(L − barbLength)² above 2 % warns.
- Parameters that make no sense (≤ 0, overlap too short for the driver, dovetail wider than the section) throw a short, plain error.

### 4.6 Executor (`executor.js`)
1. Validate everything before the first change.
2. Copy each body, hide the original.
3. Split the copy at every cut, with an origin plane and offset (no construction planes).
4. For each joint: find the cut faces, build regions, lay out connectors, run their operations.
5. After each connector check volumes: removed (or added) volume within 3 % of expected,
   and each side still one valid body. If not, delete that connector's features, try the next
   candidate point, and report it if none works.
6. Name chunks, move them and the original into a new component, group the timeline features.
7. Report: chunks (name, size, fits), connectors per joint, warnings, and the bolts and inserts to buy.
8. A failure or Cancel after the first change: delete the plugin's own features, show the originals,
   and answer `{failed: reason}` (PhysCAD doesn't roll back a thrown command, and hides its message).

### 4.7 Commands and panel
| Command | Args | Result |
|---------|------|--------|
| `open` | | opens the panel |
| `plan` | bodies?, settings? | per body: size, cuts, chunk sizes, warnings. Changes nothing. |
| `apply` | bodies?, settings?, cuts? | the report of 4.6 |

Panel (right column): build volume and margin; "Plan" button; per body a to-scale strip
showing cuts and chunk lengths, with editable positions, add and remove; connector type and
its settings (only the relevant rows shown); access face; "Apply"; the report.
"Show cuts" highlights nothing destructive: it is the strip, not temporary features.

## 5. Unit tests (written first, red, then green)

| ID | Test |
|----|------|
| P1 | 100 mm cube in 256³: no cuts |
| P2 | 755×44×61, 256³, margin 5, protrusion 8: 3 cuts, 4 equal chunks, each ≤ usable length |
| P3 | 461×44×61, same: 1 cut |
| P4 | A part that fits only when turned gets no cuts |
| P5 | Protrusion changes the count at a boundary length |
| P6 | Large plate 600×500×5: cuts on two axes |
| G1–G5 | Pieces in a cell: two walls of a frame, an L corner, the middle of a plate, an empty cell; an angled strip |
| F1–F4 | A 757 × 463 frame: 8 pieces square (also with a 16 mm lap), 6 angled; edited cuts checked against the shape |
| W1–W2 | Each joint takes the face picked on its wall, or none |
| E20–E21 | Picked faces that run along a cut are passed over |
| P7 | Margin ≥ half the volume, or zero volume: error |
| P8 | Edited cuts outside the part or closer than minChunk: error; oversize chunk flagged |
| S1 | Four shuffled, reversed edges chain into one loop |
| S2 | Open chain: error |
| S3 | Square with a hole: inside / outside / distance correct |
| S4 | Two separate faces give two regions; A and B faces pair up |
| S5 | A sampled arc edge bounds the region |
| S6 | A full circle edge, whose points don't repeat the start, closes |
| L1 | Two discs in a 40×30 rectangle respect wall and spacing |
| L2 | Region too thin: no positions |
| L3 | No disc falls in a hole |
| L4 | L-shaped region: all discs inside; deterministic |
| L5 | Rectangle placement respects wall |
| L6–L8 | Two discs even about the middle; extremes still used when needed; one disc deepest |
| H1 | Every size has all values; unknown size: error |
| H2 | Bolt length selection and engagement rule |
| C1 | Integral pin: ops, radii, depths, direction |
| C2 | Dowel pin: two holes and one loose body, protrusion 0 |
| C3, C9 | Lap bolt: straight open bore from the picked side to the head seat, sized for the driver; no gap on clamped faces |
| C4 | Access parallel to cut axis: error |
| C6, C15 | Dovetail trapezoid; stopper end on one plane, under the lowest material across the tail |
| C16 | Sloped stopper end: one 45° plane for tail and socket, through the stopper plane at the cut face, away from the stopper side toward the tip (+Z and −Z); too low a part refused |
| C7, C13, C14 | Split prongs: shape and direction; squeeze through the throat into their slot; narrow slot refused, short prong warns |
| C8 | Invalid parameters: errors |
| C10, C12 | Hooks and bolts spread evenly; the bolt is named |
| E16–E19 | Sides from picked faces, per body; given sides win; unusable faces refused; pins ignore faces |
| E1 | Executor makes no change when validation fails |
| E2 | Call order: copy, hide, split, connect, name, group |
| E3 | Bad volume check removes the connector's features and tries the next position |
| E4 | No room: joint reported, no operations |
| E5 | Progress is reported and cancel stops the run |
| E10 | Profiles never open the sketch editor |
| E11 | Hardware list |
| E13–E15 | No construction planes; original and chunks in one nested component; chunk order |
| M1 | Built main.js loads with a fake `physcad`, registers `open`, `plan`, `apply`, and has no `require` |
| M2 | plugin.json passes the known field and permission rules |

## 6. Integration tests (in PhysCAD, through MCP `plugins_run`)

On a scratch document first, then on copies of the bezels in `table.physcad` (never saved by the AI).

| ID | Test |
|----|------|
| I1 | Plugin loads with no errors |
| I2 | `plan` changes nothing |
| I3 | 600×40×30 bar, pins: 3 chunks, all valid, fit; volume = original − hole clearance volume |
| I4 | Same bar with each other connector type: every body valid |
| I5 | One undo restores the document |
| I6 | A thrown error leaves the document unchanged (or the plugin cleans up) |
| I7 | Bezel Right and Bezel Top: chunks fit 256³, connectors inside the walls; checked visually |
