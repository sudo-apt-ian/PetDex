// Validate the most recent real-run payload against the PetDex contract.
const fs = require("node:fs");
const path = require("node:path");
const { validatePetDex } = require("../lib/schema.mjs");

const file = process.argv[2] || path.join(__dirname, "real-result.json");
const j = JSON.parse(fs.readFileSync(file, "utf8"));
const data = j.payload?.data ?? j.data;
const errs = validatePetDex(data);

console.log("STATUS", j.status, "ELAPSED_MS", j.elapsedMs);
console.log(errs.length ? "INVALID:\n" + errs.join("\n") : "SCHEMA VALID");
if (data) {
  console.log(
    "RESULT:", data.species, "/", data.primary_breed, data.confidence + "%", data.rarity,
    "| pinoy:", data.is_pinoy_breed, "| coat:", data.coat_type
  );
}