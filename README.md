# Print Chunker

A PhysCAD plugin that cuts parts too large for your 3D printer into chunks that fit, and
builds the connectors between them: alignment pins, heat-set insert + bolt (a lap joint, screwed
straight in from a side you pick), dovetail with a stopper (flat, or sloped 45° to print without supports), or split-prong snaps.
Cuts are planned from the part's real shape, so a frame comes out in as few pieces as possible.

## Use
1. PhysCAD: Preferences, Labs, turn on Third-party plugins.
2. Preferences, Plugins, Developer: load from folder, and pick this folder.
3. Click the Print Chunker button, pick your printer from the presets (or type its build volume), pick bodies, **Plan cuts**,
   adjust the cuts, **Apply**.
   - **Pieces on the bed:** "May be angled" lets long pieces lie diagonally, often saving pieces; the report
     gives the angle to turn each one in your slicer.
   - **Screw / stopper side:** Ctrl-click one flat face on each wall (a frame's four inner faces, say).

   Your original body is kept unchanged but hidden, and moves with its
   chunks into a new "(chunked)" component.

To let an AI assistant run its commands, turn on "Offer its commands to the AI" for it.

## Develop
`src/` holds the code; `main.js` is generated from it (don't edit it).

    npm test        # builds main.js and runs the unit tests (Node 22+)

The behaviour and test list are in [SPEC.md](SPEC.md).

## Known issue
In PhysCAD 0.9.29, opening the panel through the AI connection reloads PhysCAD's window.
Opening it with its toolbar button works.

## Limits
Cuts are whole planes square to the world axes. Fit is judged from faces and edges; Apply
checks the real pieces again and reports any that are too big. No STL/3MF export per chunk yet: use File, Export.
