// Minimal stub of an OpenAI-style /api/generate endpoint used to test the full
// HTTP + schema pipeline without waiting on a slow local model.
// First call returns non-JSON (to exercise the retry), later calls return valid JSON.
import http from "node:http";

const PORT = Number(process.env.STUB_PORT || 11435);
const MODE = process.env.STUB_MODE || "dog";
const FIRST_BAD = process.env.STUB_FIRST_INVALID !== "0";
let calls = 0;

const DOG = {
  is_pet_detected: true,
  species: "dog",
  primary_breed: "Golden Retriever",
  local_name: null,
  coat_type: "Golden",
  is_mixed_breed: false,
  is_pinoy_breed: false,
  confidence: 91,
  rarity: "Common",
  retake_tip: null,
  matches: [{ breed: "Golden Retriever", confidence: 91 }],
  dex_entry: "A friendly, sun-loving dog with a glossy coat and a wag for a tail. It greets every walk like a holiday.",
  stats: { energy: 6, friendliness: 9, grooming: 4, trainability: 8 },
  quick_care: ["Brush the coat twice a week.", "Offer fresh water daily.", "Aim for two walks a day."],
  disclaimer: "AI breed identification is a visual estimate for fun and reference, not a DNA test or veterinary advice."
};

const CAT = {
  ...DOG,
  species: "cat",
  primary_breed: "Domestic Shorthair (Puspin)",
  local_name: "Pusang Pinoy",
  coat_type: "Tilapia Tabby",
  is_pinoy_breed: true,
  confidence: 84,
  dex_entry: "A practical street-smart cat with a tabby coat that looks like fish scales. It claims the warmest spot in the house.",
  stats: { energy: 4, friendliness: 7, grooming: 3, trainability: 5 }
};

const NOT_PET = {
  is_pet_detected: false,
  species: "unknown",
  primary_breed: "Unknown",
  local_name: null,
  coat_type: null,
  is_mixed_breed: false,
  is_pinoy_breed: false,
  confidence: 0,
  rarity: "Common",
  retake_tip: "Capture a clear, well-lit photo of the animal itself so the breed can be seen.",
  matches: [],
  dex_entry: "No recognizable cat or dog was found in this image.",
  stats: { energy: 1, friendliness: 1, grooming: 1, trainability: 1 },
  quick_care: ["Retake in good light.", "Center the animal in the frame.", "Keep the camera steady."],
  disclaimer: DOG.disclaimer
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer(async (req, res) => {
  if (process.env.STUB_DELAY) await sleep(Number(process.env.STUB_DELAY));
  if (req.url === "/api/tags") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ models: [{ name: "qwen3.8:27b" }] }));
    return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls += 1;
    const mode = req.headers["x-stub-mode"] || MODE;
    const payload = mode === "cat" ? CAT : mode === "notpet" ? NOT_PET : DOG;
    const content = mode === "bad" || (FIRST_BAD && calls === 1) ? "Sorry, I cannot answer that." : JSON.stringify(payload);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ response: content, done: true }));
  });
});

server.listen(PORT, () => console.log(`stub ollama on ${PORT}`));