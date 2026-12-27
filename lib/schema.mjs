// Strict structural validator for the PetDex JSON contract.
// Returns an array of human-readable problems (empty array = valid).

export const DISCLAIMER =
  "AI breed identification is a visual estimate for fun and reference, not a DNA test or veterinary advice.";

const RARITIES = new Set(["Common", "Uncommon", "Rare", "Legendary"]);
const SPECIES = new Set(["dog", "cat", "unknown"]);

const isInt = (n) => Number.isInteger(n);
const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

function checkStat(stats, key, errors) {
  const v = stats?.[key];
  if (!isInt(v) || v < 1 || v > 10) {
    errors.push(`stats.${key} must be an integer from 1 to 10 (got ${JSON.stringify(v)}).`);
  }
}

export function validatePetDex(value) {
  const errors = [];
  const req = (key) => {
    if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`missing "${key}".`);
  };

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return ["root must be a JSON object."];
  }

  const required = [
    "is_pet_detected",
    "species",
    "primary_breed",
    "local_name",
    "coat_type",
    "is_mixed_breed",
    "is_pinoy_breed",
    "confidence",
    "rarity",
    "retake_tip",
    "matches",
    "dex_entry",
    "stats",
    "quick_care",
    "disclaimer",
  ];
  required.forEach(req);

  if (errors.length) return errors;

  if (typeof value.is_pet_detected !== "boolean") {
    errors.push("is_pet_detected must be true or false.");
  }
  if (!SPECIES.has(value.species)) {
    errors.push(`species must be one of dog | cat | unknown (got ${JSON.stringify(value.species)}).`);
  }
  if (!isNonEmptyString(value.primary_breed)) {
    errors.push("primary_breed must be a non-empty string.");
  }
  if (value.local_name !== null && typeof value.local_name !== "string") {
    errors.push("local_name must be a string or null.");
  }
  if (value.coat_type !== null && typeof value.coat_type !== "string") {
    errors.push("coat_type must be a string or null.");
  }
  if (typeof value.is_mixed_breed !== "boolean") {
    errors.push("is_mixed_breed must be true or false.");
  }
  if (typeof value.is_pinoy_breed !== "boolean") {
    errors.push("is_pinoy_breed must be true or false.");
  }
  if (!isInt(value.confidence) || value.confidence < 0 || value.confidence > 100) {
    errors.push("confidence must be an integer from 0 to 100.");
  }
  if (!RARITIES.has(value.rarity)) {
    errors.push(`rarity must be Common | Uncommon | Rare | Legendary (got ${JSON.stringify(value.rarity)}).`);
  }
  if (value.retake_tip !== null && typeof value.retake_tip !== "string") {
    errors.push("retake_tip must be a string or null.");
  }
  if (!isNonEmptyString(value.dex_entry)) {
    errors.push("dex_entry must be a non-empty string.");
  }

  // matches: at most 3, each with breed + 0-100 confidence
  if (!Array.isArray(value.matches)) {
    errors.push("matches must be an array.");
  } else {
    if (value.matches.length > 3) {
      errors.push(`matches must contain at most 3 breeds (got ${value.matches.length}).`);
    }
    value.matches.forEach((m, i) => {
      if (typeof m !== "object" || m === null || Array.isArray(m)) {
        errors.push(`matches[${i}] must be an object.`);
        return;
      }
      if (!isNonEmptyString(m.breed)) errors.push(`matches[${i}].breed must be a non-empty string.`);
      if (!isInt(m.confidence) || m.confidence < 0 || m.confidence > 100) {
        errors.push(`matches[${i}].confidence must be an integer from 0 to 100.`);
      }
    });
  }

  // stats
  if (typeof value.stats !== "object" || value.stats === null || Array.isArray(value.stats)) {
    errors.push("stats must be an object.");
  } else {
    ["energy", "friendliness", "grooming", "trainability"].forEach((k) => checkStat(value.stats, k, errors));
  }

  // quick_care: exactly 3 non-empty strings
  if (!Array.isArray(value.quick_care)) {
    errors.push("quick_care must be an array of 3 strings.");
  } else {
    if (value.quick_care.length !== 3) {
      errors.push(`quick_care must contain exactly 3 tips (got ${value.quick_care.length}).`);
    }
    value.quick_care.forEach((tip, i) => {
      if (!isNonEmptyString(tip)) errors.push(`quick_care[${i}] must be a non-empty string.`);
    });
  }

  if (value.disclaimer !== DISCLAIMER) {
    errors.push("disclaimer must equal the exact required disclaimer text.");
  }

  // Pet-detection coherence rules from the prompt
  if (value.is_pet_detected === false) {
    if (value.species !== "unknown") {
      errors.push("When is_pet_detected is false, species must be 'unknown'.");
    }
    if (!isNonEmptyString(value.retake_tip)) {
      errors.push("When is_pet_detected is false, retake_tip must explain what to fix.");
    }
  }

  return errors;
}