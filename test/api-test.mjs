import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "server.mjs");
const STUB = path.join(HERE, "stub-ollama.mjs");
const FIX = path.join(HERE, "fixtures");

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  return false;
}

async function withStack(mode, fn, { firstInvalid = false, delay = 0, analyzeTimeoutMs = 0 } = {}) {
  const stubPort = 11500 + Math.floor(Math.random() * 200);
  const appPort = 8200 + Math.floor(Math.random() * 200);
  const stub = spawn(process.execPath, [STUB], {
    env: { ...process.env, STUB_PORT: String(stubPort), STUB_MODE: mode, STUB_FIRST_INVALID: firstInvalid ? "1" : "0", STUB_DELAY: String(delay) },
    stdio: "ignore",
  });
  const app = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(appPort), OLLAMA_URL: `http://localhost:${stubPort}`, ANALYZE_TIMEOUT_MS: String(analyzeTimeoutMs || 240000) },
    stdio: "ignore",
  });
  try {
    const ok = await waitFor(`http://localhost:${appPort}/api/health`);
    if (!ok) throw new Error("test server did not start");
    return await fn(appPort);
  } finally {
    app.kill();
    stub.kill();
  }
}

const dataUrl = (file) => `data:image/jpeg;base64,${fs.readFileSync(path.join(FIX, file)).toString("base64")}`;

async function post(port, body, headers = {}) {
  const res = await fetch(`http://localhost:${port}/api/analyze`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

await withStack("dog", async (port) => {
  const r = await post(port, { image: dataUrl("dog_golden.jpg") });
  check("dog: 200 ok", r.status === 200 && r.body.ok, JSON.stringify(r.body).slice(0, 200));
  check("dog: one retry after malformed first response", r.body.meta?.attempts === 2, JSON.stringify(r.body.meta));
  check(
    "dog: schema-valid payload",
    r.body.data?.species === "dog" && r.body.data?.primary_breed === "Golden Retriever" && r.body.data?.confidence === 91,
    String(r.body.data?.primary_breed)
  );
  check("dog: disclaimer echoed", String(r.body.data?.disclaimer || "").includes("not a DNA test"));

  const raw = await fetch(`http://localhost:${port}/api/analyze`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not json",
  });
  check("malformed JSON body -> 400 INVALID_JSON", raw.status === 400, String(raw.status));
}, { firstInvalid: true });

await withStack("cat", async (port) => {
  const r = await post(port, { image: dataUrl("cat_ginger.jpg") });
  check(
    "cat: Pinoy Puspin payload passes through",
    r.status === 200 && r.body.data?.species === "cat" && r.body.data?.is_pinoy_breed === true && /Puspin/.test(r.body.data?.primary_breed || ""),
    String(r.body.data?.primary_breed)
  );
});

await withStack("notpet", async (port) => {
  const r = await post(port, { image: dataUrl("dog_golden.jpg") });
  check(
    "non-pet: is_pet_detected false + retake tip",
    r.status === 200 && r.body.data?.is_pet_detected === false && r.body.data?.species === "unknown" && typeof r.body.data?.retake_tip === "string",
    String(r.body.data?.retake_tip)
  );
});

await withStack("bad", async (port) => {
  const r = await post(port, { image: dataUrl("dog_golden.jpg") });
  check("model that never returns JSON -> 422 INVALID_OUTPUT", r.status === 422 && r.body.error === "INVALID_OUTPUT", String(r.body.error));
});

await withStack("dog", async (port) => {
  const r = await post(port, { image: dataUrl("dog_golden.jpg") });
  check("model slower than the timeout -> 422 TIMEOUT", r.status === 422 && r.body.error === "TIMEOUT", `${r.status} ${r.body.error}`);
}, { delay: 1200, analyzeTimeoutMs: 600 });

await withStack("dog", async (port) => {
  const img = dataUrl("dog_golden.jpg");
  const [a, b] = await Promise.all([post(port, { image: img }), post(port, { image: img })]);
  const codes = [a.status, b.status].sort((x, y) => x - y);
  check("concurrent analyses -> one 200 + one 429", codes[0] === 200 && codes[1] === 429, codes.join(" / "));
  check("429 carries ANALYZE_IN_PROGRESS", a.body.error === "ANALYZE_IN_PROGRESS" || b.body.error === "ANALYZE_IN_PROGRESS", String(b.body.error));
}, { delay: 1500 });

{
  const deadStub = 11700 + Math.floor(Math.random() * 100);
  const appPort = 8300 + Math.floor(Math.random() * 100);
  const app = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(appPort), OLLAMA_URL: `http://localhost:${deadStub}` },
    stdio: "ignore",
  });
  try {
    const up = await waitFor(`http://localhost:${appPort}/api/health`);
    const r = await post(appPort, { image: dataUrl("dog_golden.jpg") });
    check(
      "offline engine -> 422 VISION_ENGINE_UNAVAILABLE",
      up && r.status === 422 && r.body.error === "VISION_ENGINE_UNAVAILABLE",
      `${r.status} ${r.body.error}`
    );
  } finally {
    app.kill();
  }
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} API checks passed`);
if (passed !== results.length) process.exitCode = 1;