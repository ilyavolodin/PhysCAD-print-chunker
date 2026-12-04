// Bolts and heat-set inserts (SPEC 4.4), mm. Socket head cap screws; insert sizes vary by maker.
const PC = (globalThis.PC ||= {});

const row = (clearance, head, headHeight, insertHole, insertLength) => ({ clearance, head, headHeight, insertHole, insertLength });
PC.BOLTS = {
  "M2": row(2.4, 3.8, 2, 3.2, 3),
  "M2.5": row(2.9, 4.5, 2.5, 3.6, 4),
  "M3": row(3.4, 5.5, 3, 4.0, 5),
  "M4": row(4.5, 7, 4, 5.6, 8),
  "M5": row(5.5, 8.5, 5, 6.4, 9.5),
  "M6": row(6.6, 10, 6, 8.0, 12),
  "M8": row(9, 13, 8, 9.7, 12.7),
};
PC.STOCK_LENGTHS = [4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50];

PC.hardware = (size, overrides = {}) => {
  if (!PC.BOLTS[size]) throw new Error(`Unknown bolt size "${size}" (use ${Object.keys(PC.BOLTS).join(", ")})`);
  const h = { ...PC.BOLTS[size] };
  for (const k of Object.keys(h)) {
    const v = overrides[k];
    if (v === undefined || v === null) continue;
    if (!(v > 0)) throw new Error(`The ${k} must be more than 0`);
    h[k] = v;
  }
  return h;
};

/** The longest stock bolt not past grip + insert, engaging at least 70 % of the insert. */
PC.boltLength = (grip, insertLength) => {
  const length = [...PC.STOCK_LENGTHS].reverse().find((l) => l <= grip + insertLength + 1e-9);
  if (length === undefined || length - grip < 0.7 * insertLength - 1e-9) {
    throw new Error(`No stock bolt length fits a ${grip} mm grip with a ${insertLength} mm insert`);
  }
  return length;
};

if (typeof module !== "undefined") module.exports = PC;
