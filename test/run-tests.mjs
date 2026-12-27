import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeImage } from "../lib/analyze.mjs";
import { SYSTEM_PROMPT } from "../lib/petdexPrompt.mjs";
import { DISCLAIMER, validatePetDex } from "../lib/schema.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures");

const results = [];
let skipped = 0;
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
}

function expectValidation(name, value, shouldPass) {
  const errors = validatePetDex(value);
  if (shouldPass) {
    check(name, errors.length === 0, errors.join(" "));
  } else {
    check(name, errors.length > 0, errors.slice(0, 2).join(" "));
  }
}

function basePet(overrides = {}) {
  return {
    is_pet_detected: true,
    species: "dog",
    primary_breed: "Golden Retriever",
    local_name: null,
    coat_type: "Golden",
    is_mixed_breed: false,
    is_pinoy_breed: false,
    confidence: 88,
    rarity: "Common",
    retake_tip: null,
    matches: [{ breed: "Golden Retriever", confidence: 88 }],
    dex_entry: "A friendly golden dog that loves a good walk.",
    stats: { energy: 6, friendliness: 9, grooming: 4, trainability: 8 },
    quick_care: ["Brush weekly.", "Fresh water daily.", "Regular walks."],
    disclaimer: DISCLAIMER,
    ...overrides,
  };
}

// ---------- schema unit checks (no model needed) ----------
expectValidation("schema: valid pet payload passes", basePet(), true);
expectValidation(
  "schema: stats value 11 rejected",
  basePet({ stats: { energy: 11, friendliness: 5, grooming: 5, trainability: 5 } }),
  false
);
expectValidation(
  "schema: two quick_care tips rejected",
  basePet({ quick_care: ["One", "Two"] }),
  false
);
expectValidation(
  "schema: four matches rejected",
  basePet({
    matches: [
      { breed: "A", confidence: 50 },
      { breed: "B", confidence: 40 },
      { breed: "C", confidence: 30 },
      { breed: "D", confidence: 20 },
    ],
  }),
  false
);
expectValidation(
  "schema: wrong disclaimer rejected",
  basePet({ disclaimer: "Some other text." }),
  false
);
expectValidation(
  "schema: non-pet must be species unknown",
  basePet({ is_pet_detected: false, species: "dog", retake_tip: "Try again." }),
  false
);
expectValidation(
  "schema: non-pet needs a retake tip",
  basePet({ is_pet_detected: false, species: "unknown", retake_tip: null }),
  false
);
expectValidation(
  "schema: rarity enum enforced",
  basePet({ rarity: "Common-ish" }),
  false
);
expectValidation(
  "schema: confidence 101 rejected",
  basePet({ confidence: 101 }),
  false
);
expectValidation(
  "schema: valid non-pet payload passes",
  basePet({
    is_pet_detected: false,
    species: "unknown",
    primary_breed: "Unknown",
    retake_tip: "Move closer and catch the animal in focus.",
    matches: [],
    stats: { energy: 1, friendliness: 1, grooming: 1, trainability: 1 },
  }),
  true
);

// ---------- prompt guardrails ----------
check(
  "prompt: names Aspin, Puspin and Aso ng Gubat",
  ["Aspin", "Puspin", "Aso ng Gubat"].every((p) => SYSTEM_PROMPT.includes(p))
);
check(
  "prompt: carries the exact disclaimer",
  SYSTEM_PROMPT.includes("not a DNA test or veterinary advice")
);
check("prompt: caps matches at 3", /at most 3/i.test(SYSTEM_PROMPT));
check("prompt: requires exactly 3 quick-care tips", /exactly 3/i.test(SYSTEM_PROMPT));
check(
  "prompt: non-pet rule requires unknown species + retake tip",
  /is_pet_detected": false/.test(SYSTEM_PROMPT) && /retake_tip/.test(SYSTEM_PROMPT)
);
check("prompt: pins the schema disclaimer string", SYSTEM_PROMPT.includes(DISCLAIMER));
check(
  "prompt: defines schema-valid filler for non-pets",
  /"primary_breed": "Unknown"/.test(SYSTEM_PROMPT) && /stats set to 1/.test(SYSTEM_PROMPT)
);

// ---------- model-backed checks ----------
const SKIP_IMAGES = process.env.SKIP_IMAGES === "1";
const APP_URL = process.env.APP_URL || ""; // if set, test the app HTTP API instead of Ollama directly
const imageCases = SKIP_IMAGES ? [] : [
  { file: "dog_golden.jpg", pet: true, species: "dog", label: "golden retriever photo" },
  { file: "cat_ginger.jpg", pet: true, species: "cat", label: "ginger cat photo" },
  { file: "nepet_ui.png", pet: false, species: "unknown", label: "non-pet UI screenshot" },
];

for (const c of imageCases) {
  const filePath = path.join(FIXTURES, c.file);
  if (!fs.existsSync(filePath)) {
    check(`image: ${c.label} (fixture missing)`, false, filePath);
    continue;
  }
  const base64 = fs.readFileSync(filePath).toString("base64");
  const started = Date.now();
  const res = APP_URL
    ? await (
        await fetch(`${APP_URL}/api/analyze`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ image: `data:image/jpeg;base64,${base64}` }),
        })
      ).json()
    : await analyzeImage({ imageBase64: base64 });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  if (!res.ok) {
    if (res.error === "TIMEOUT" || res.error === "VISION_ENGINE_UNAVAILABLE") {
      skipped += 1;
      console.log(`SKIP  image: ${c.label} (${res.error} - engine unavailable or too slow to answer in time)`);
    } else {
      check(`image: ${c.label} analyzed`, false, `${res.error}: ${res.errors?.join(" | ")}`);
    }
    continue;
  }

  const errors = validatePetDex(res.data);
  const retakeOk = c.pet
    ? res.data.retake_tip === null
    : typeof res.data.retake_tip === "string" && res.data.retake_tip.length > 0;
  const petOk =
    !c.pet ||
    (res.data.confidence >= 60 && !/unknown/i.test(res.data.primary_breed));
  const ok =
    errors.length === 0 &&
    res.data.is_pet_detected === c.pet &&
    res.data.species === c.species &&
    retakeOk &&
    petOk;

  check(
    `image: ${c.label} -> ${res.data.species}/${res.data.primary_breed} (${res.data.confidence}%)`,
    ok,
    errors.length
      ? errors.join(" ")
      : `${res.meta.attempts} attempt(s), ${elapsed}s, rarity=${res.data.rarity}`
  );
}

const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
console.log(`\n${passed}/${results.length} checks passed${skipped ? ` (${skipped} skipped)` : ""}`);
if (failed > 0) process.exitCode = 1;