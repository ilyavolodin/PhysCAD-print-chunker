// Loads every src file into the one PC namespace, in build order.
const path = require("node:path");
const { sources } = require("../tools/build");
let PC;
for (const f of sources) PC = require(path.join(__dirname, "..", "src", f));
module.exports = PC;
