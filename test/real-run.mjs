// Optional: run one real analysis against a running PetDex instance.
// Usage: node test/real-run.mjs [url] [fixture]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] || "http://localhost:8099";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures");
const file = process.argv[3] || "dog_golden.jpg";

const image = `data:image/jpeg;base64,${fs.readFileSync(path.join(FIX, file)).toString("base64")}`;
const started = Date.now();
const res = await fetch(`${BASE}/api/analyze`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ image }),
});
const payload = await res.json();
console.log("STATUS", res.status, "ELAPSED", ((Date.now() - started) / 1000).toFixed(1) + "s");
console.log(JSON.stringify(payload, null, 2).slice(0, 3000));
fs.writeFileSync(path.join(HERE, "real-result.json"), JSON.stringify({ status: res.status, elapsedMs: Date.now() - started, payload }, null, 2));