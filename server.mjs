import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeImage, resolveModel, OLLAMA_MODEL, OLLAMA_URL } from "./lib/analyze.mjs";
import { DISCLAIMER } from "./lib/schema.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 8099);
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const DATA_URL = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/;

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

async function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { ...JSON_HEADERS, "content-length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const err = new Error("Payload too large");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/") rel = "/index.html";
  const filePath = path.resolve(PUBLIC, "." + path.posix.normalize(rel));
  if (!filePath.startsWith(PUBLIC)) {
    return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return sendJson(res, 404, { ok: false, error: "NOT_FOUND" });
    const ext = path.extname(filePath).toLowerCase();
    const body = await readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME[ext] || "application/octet-stream",
      "content-length": body.length,
      "cache-control": ext === ".html" ? "no-store" : "public, max-age=60",
    });
    res.end(body);
  } catch {
    sendJson(res, 404, { ok: false, error: "NOT_FOUND" });
  }
}

let analyzing = false;

async function handleAnalyze(req, res) {
  if (analyzing) {
    return sendJson(res, 429, { ok: false, error: "ANALYZE_IN_PROGRESS", detail: "Wait for the current analysis to finish." });
  }
  analyzing = true;
  try {
    await handleAnalyzeInner(req, res);
  } finally {
    analyzing = false;
  }
}

async function handleAnalyzeInner(req, res) {
  let body;
  try {
    body = JSON.parse((await readBody(req, MAX_UPLOAD_BYTES * 2)).toString("utf8"));
  } catch {
    return sendJson(res, 400, { ok: false, error: "INVALID_JSON", detail: "Expected a JSON body." });
  }

  const image = body?.image;
  if (typeof image !== "string") {
    return sendJson(res, 400, { ok: false, error: "IMAGE_REQUIRED", detail: "Send { \"image\": \"data:image/...;base64,...\" }." });
  }
  const match = DATA_URL.exec(image.trim());
  if (!match) {
    return sendJson(res, 400, {
      ok: false,
      error: "UNSUPPORTED_IMAGE",
      detail: "Send a data URL for png, jpeg, webp or gif.",
    });
  }

  const base64 = match[2].replace(/\s+/g, "");
  const bytes = Buffer.byteLength(base64, "base64");
  if (bytes > MAX_UPLOAD_BYTES) {
    return sendJson(res, 413, { ok: false, error: "IMAGE_TOO_LARGE", detail: `Max ${MAX_UPLOAD_BYTES / 1048576} MB.` });
  }

  const model = await resolveModel();
  const result = await analyzeImage({ imageBase64: base64, model });

  if (!result.ok) {
    return sendJson(res, 422, {
      ok: false,
      error: result.error,
      errors: result.errors,
      attempts: result.attempts,
      raw: result.raw ?? null,
    });
  }

  return sendJson(res, 200, {
    ok: true,
    data: result.data,
    meta: { model: result.meta.model, ms: result.meta.ms, attempts: result.meta.attempts, disclaimer: DISCLAIMER },
  });
}

async function handleHealth(res) {
  const model = await resolveModel();
  let ollama = false;
  let models = [];
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (r.ok) {
      const data = await r.json();
      ollama = true;
      models = (data.models || []).map((m) => m.name);
    }
  } catch {
    ollama = false;
  }
  sendJson(res, 200, {
    ok: true,
    ollama,
    ollamaUrl: OLLAMA_URL,
    model,
    requestedModel: OLLAMA_MODEL,
    modelInstalled: models.includes(model) || models.some((m) => m.startsWith(model)),
    models,
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (req.method === "GET" && (url.pathname === "/api/health" || url.pathname === "/api/config")) {
      return await handleHealth(res);
    }
    if (req.method === "POST" && url.pathname === "/api/analyze") {
      return await handleAnalyze(req, res);
    }
    if (req.method === "GET" || req.method === "HEAD") {
      return await serveStatic(req, res, url.pathname);
    }
    return sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error(err);
    sendJson(res, status, { ok: false, error: err.code || "SERVER_ERROR", detail: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`PetDex AI running at http://localhost:${PORT}`);
  console.log(`Vision model: ${OLLAMA_MODEL} @ ${OLLAMA_URL}`);
});