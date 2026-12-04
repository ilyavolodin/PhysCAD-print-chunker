// Popular printers and their build volumes (width X, depth Y, height Z, mm), for the panel's
// dropdown. Makers' published figures as checked in December 2026.
const PRINTERS = [
  ["Bambu Lab", "A1 mini", 180, 180, 180],
  ["Bambu Lab", "A1", 256, 256, 256],
  ["Bambu Lab", "P1S / P1P", 256, 256, 256],
  ["Bambu Lab", "P2S", 256, 256, 256],
  ["Bambu Lab", "X1 Carbon", 256, 256, 256],
  ["Bambu Lab", "H2S", 340, 320, 340],
  ["Bambu Lab", "H2D (one nozzle)", 325, 320, 325],
  ["Prusa", "MINI+", 180, 180, 180],
  ["Prusa", "MK4S", 250, 210, 220],
  ["Prusa", "CORE One", 250, 220, 270],
  ["Prusa", "CORE One L", 300, 300, 330],
  ["Prusa", "XL", 360, 360, 360],
  ["Creality", "Ender-3 V3 SE", 220, 220, 250],
  ["Creality", "Ender-3 V3", 220, 220, 250],
  ["Creality", "K1C", 220, 220, 250],
  ["Creality", "K1 Max", 300, 300, 300],
  ["Creality", "K2 Plus", 350, 350, 350],
  ["Elegoo", "Centauri Carbon", 256, 256, 256],
  ["Elegoo", "Neptune 4 Pro", 225, 225, 265],
  ["Anycubic", "Kobra 3", 250, 250, 260],
  ["QIDI", "Plus4", 305, 305, 280],
  ["Sovol", "SV08", 350, 350, 345],
  ["Snapmaker", "U1", 270, 270, 270],
  ["FlashForge", "Adventurer 5M / 5M Pro", 220, 220, 220],
].map(([brand, name, ...size]) => ({ brand, name, size }));

/** The chosen preset's full name while the sizes are still its own, else "" (Custom). */
function matchPrinter(size, chosen) {
  const p = PRINTERS.find((x) => `${x.brand} ${x.name}` === chosen);
  return p && p.size.every((s, i) => Math.abs(s - size[i]) < 0.01) ? chosen : "";
}

if (typeof module !== "undefined") module.exports = { PRINTERS, matchPrinter };
