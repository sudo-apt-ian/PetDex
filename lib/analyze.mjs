import { SYSTEM_PROMPT } from "./petdexPrompt.mjs";
import { validatePetDex } from "./schema.mjs";

export const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.2-vision:1b";

export async function resolveModel(requested = OLLAMA_MODEL) {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return requested;
    const models = (await res.json()).models.map((m) => m.name);
    if (models.includes(requested)) return requested;
    return models.find((m) => /vision|llava|vl/i.test(m)) || models[0] || requested;
  } catch {
    return requested;
  }
}

const MAX_ATTEMPTS = 2;
const MODEL_TIMEOUT_MS = Number(process.env.ANALYZE_TIMEOUT_MS || 240000);

function extractJson(text) {
  if (typeof text !== "string") return null;
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callModel({ imageBase64, model, ollamaUrl, feedback, timeoutMs = 240000 }) {
  const task = `${SYSTEM_PROMPT}

The user attached one photo. Analyze the animal in it and return ONLY the JSON object described above, with no markdown fences and no extra text.${feedback ? `\n\nPrevious attempt feedback:\n${feedback}` : ""}`;

  const res = await fetch(`${ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: task,
      images: [imageBase64],
      stream: false,
      format: "json",
      options: { temperature: 0, top_p: 1, num_predict: 1200 },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`ollama ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  return data.response || "";
}

/**
 * Analyze an uploaded image with the local vision model.
 * Returns { ok:true, data, meta } or { ok:false, error, errors, attempts, raw }.
 */
export async function analyzeImage({ imageBase64, model = OLLAMA_MODEL, ollamaUrl = OLLAMA_URL, timeoutMs = MODEL_TIMEOUT_MS } = {}) {
  if (!imageBase64) {
    return { ok: false, error: "NO_IMAGE", errors: ["No image data was received."], attempts: [] };
  }

  const attempts = [];
  let feedback = "";
  let raw = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const started = Date.now();
    let text;
    try {
      text = await callModel({ imageBase64, model, ollamaUrl, feedback, timeoutMs });
    } catch (err) {
      const timedOut =
        err?.name === "TimeoutError" || /timed out|timeout|aborted due to timeout/i.test(err.message || "");
      return {
        ok: false,
        error: timedOut ? "TIMEOUT" : "VISION_ENGINE_UNAVAILABLE",
        errors: [
          timedOut
            ? `The vision model did not finish within ${Math.round(timeoutMs / 1000)}s. Try a smaller/faster model or a clearer, smaller photo.`
            : `Could not reach the local vision model (${ollamaUrl}, model "${model}"): ${err.message}`,
        ],
        attempts,
      };
    }
    const ms = Date.now() - started;
    raw = text;

    const parsed = extractJson(text);
    if (!parsed) {
      attempts.push({ attempt, ms, ok: false, reason: "model returned text that is not a JSON object" });
      feedback = "Your previous answer was not valid JSON. Reply with exactly one JSON object and nothing else.";
      continue;
    }

    const errors = validatePetDex(parsed);
    if (errors.length === 0) {
      return { ok: true, data: parsed, meta: { model, ms, attempts: attempt, raw }, attempts };
    }

    attempts.push({ attempt, ms, ok: false, reason: errors.join(" ") });
    feedback = `Your previous JSON failed validation:\n${errors.map((e) => `- ${e}`).join("\n")}\nReturn a corrected single JSON object only.`;
  }

  return { ok: false, error: "INVALID_OUTPUT", errors: attempts.flatMap((a) => [a.reason]), attempts, raw };
}