// The plugin's commands (SPEC 4.7). Does nothing outside PhysCAD.
const PC = (globalThis.PC ||= {});

PC.DEFAULT_SETTINGS = { volume: { size: [256, 256, 256], margin: 5 }, connector: { type: "pin" } };

PC.register = (physcad) => {
  const api = (ctx) => ({
    run: (id, args) => physcad.commands.run(id, args),
    progress: (f, text) => (ctx ? ctx.progress(f, text) : Promise.resolve()),
    cancelled: () => !!(ctx && ctx.cancelled),
  });
  /** What was given, else what was saved last, else the defaults. */
  const settings = async (args) => {
    const saved = (physcad.storage && (await physcad.storage.get("settings"))) || {};
    return { ...PC.DEFAULT_SETTINGS, ...saved, ...args };
  };
  const params = {
    type: "object",
    properties: {
      bodies: { type: "array", items: { type: "string" }, description: "Body ids (default: the picked ones)" },
      volume: { type: "object", description: "{ size: [x, y, z] mm of the printer's build volume, margin: mm, turn: true lets pieces sit at an angle on the bed (default false: square) }" },
      connector: { type: "object", description: "{ type: none | pin | bolt | dovetail | snap, ...settings }. pin: mode integral|dowel, diameter, length, clearance, count. bolt (lap joint, screwed straight in): size M2..M8, access +X..-Z (the side the screw goes in), driverDia, grip, overlap, count, hardware{}. dovetail: slide (+X..-Z: slides toward this side and stops there), stop (thickness, 0 none), end flat|sloped (sloped: the stopper end tilts 45° so it prints without supports when sliding along Z), length, neck, angle, clearance. snap (split prongs): flex auto|X|Y|Z, slot (0 auto), length, thickness, width, barb, clearance, count" },
      cuts: { type: "object", description: "Edited cuts: { bodyId: [{ axis: X|Y|Z, at: mm }] }" },
      sides: { type: "object", description: "Bolt screw side or dovetail stopper side per body: { bodyId: \"+Z\" or { faces: [\"<flat face name>\", ...] (one per wall: each joint takes the face on its wall), else: \"-Z\" (used elsewhere) } }. Else the faces picked on the body, else the connector's setting" },
    },
    additionalProperties: false,
  };
  physcad.commands.register({
    id: "plan", title: "Plan cuts", params,
    description: "Propose where to cut bodies so each chunk fits the printer. Changes nothing.",
    run: async (args = {}) => PC.plan(api(), await settings(args)),
  });
  physcad.commands.register({
    id: "apply", title: "Cut into chunks", params,
    description: "Cut copies of the bodies into printable chunks and build the connectors. The originals are hidden.",
    run: async (args = {}, ctx) => PC.apply(api(ctx), await settings(args)),
  });
  physcad.commands.register({ id: "open", title: "Print Chunker", description: "Open the Print Chunker panel.", run: () => physcad.ui.openPanel("panel") });
  physcad.ui.addToolbarButton({ command: "open", tip: physcad.tx("Print Chunker") });
};

if (typeof physcad !== "undefined") PC.register(physcad);
if (typeof module !== "undefined") module.exports = PC;
