const DISCLAIMER =
  "AI breed identification is a visual estimate for fun and reference, not a DNA test or veterinary advice.";

const TYPE_COLORS = { dog: "#f97316", cat: "#3b82f6", unknown: "#6b7280" };
const RARITY_COLORS = { Common: "#9ca3af", Uncommon: "#22c55e", Rare: "#3b82f6", Legendary: "#f59e0b" };
const STAT_COLORS = { energy: "#ef4444", friendliness: "#f472b6", grooming: "#a855f7", trainability: "#3b82f6" };

function typeColor(species) { return TYPE_COLORS[species] || TYPE_COLORS.unknown; }
function rarityColor(rarity) { return RARITY_COLORS[rarity] || RARITY_COLORS.Common; }
function statColor(key) { return STAT_COLORS[key] || "#1e6fd9"; }
function readableOn(hex) {
  const h = hex.replace("#", "");
  const lin = (c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lin(h.slice(0, 2)) + 0.7152 * lin(h.slice(2, 4)) + 0.0722 * lin(h.slice(4, 6));
  const contrastWhite = 1.05 / (L + 0.05);
  const contrastDark = (L + 0.05) / 0.061;
  return contrastWhite >= contrastDark ? "#ffffff" : "#101828";
}
function cap(value) { return value.charAt(0).toUpperCase() + value.slice(1); }
function hashIndex(text) {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return (h % 999) + 1;
}
function indexLabel(data) {
  if (!data.is_pet_detected) return "No. ---";
  return `No. ${String(hashIndex(data.primary_breed)).padStart(3, "0")}`;
}

const $ = (id) => document.getElementById(id);

const els = {
  dropzone: $("dropzone"),
  fileInput: $("fileInput"),
  dropEmpty: $("dropEmpty"),
  preview: $("preview"),
  analyzeBtn: $("analyzeBtn"),
  clearBtn: $("clearBtn"),
  uploadHint: $("uploadHint"),
  status: $("status"),
  empty: $("empty"),
  result: $("result"),
  error: $("error"),
  enginePill: $("enginePill"),
  disclaimer: $("disclaimer"),
  historyList: $("historyList"),
  historyEmpty: $("historyEmpty"),
  clearHistory: $("clearHistory"),
};

const HISTORY_KEY = "petdex.history.v1";
const HISTORY_MAX = 5;

const state = {
  file: null,
  dataUrl: null,
  objectUrl: null,
  busy: false,
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function setStatus(text, kind) {
  els.status.textContent = text || "";
  els.status.className = "status" + (kind ? ` ${kind}` : "");
}

function showError(message, details = []) {
  els.error.hidden = false;
  els.error.textContent = "";
  els.error.append(el("strong", null, message));
  if (details.length) {
    const ul = document.createElement("ul");
    for (const d of details) ul.append(el("li", null, d));
    els.error.append(ul);
  }
}

function hideError() {
  els.error.hidden = true;
  els.error.textContent = "";
}

function setBusy(busy) {
  state.busy = busy;
  els.analyzeBtn.disabled = busy || !state.dataUrl;
  els.analyzeBtn.textContent = busy ? "Analyzing…" : "Analyze with PetDex";
  els.clearBtn.disabled = busy || !state.dataUrl;
  if (busy) {
    setStatus("reading the photo with the local vision model…", "busy");
  }
}

function revokePreview() {
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  state.objectUrl = null;
}

function clearSelection() {
  revokePreview();
  state.file = null;
  state.dataUrl = null;
  els.fileInput.value = "";
  els.preview.hidden = true;
  els.preview.removeAttribute("src");
  els.dropEmpty.hidden = false;
  els.analyzeBtn.disabled = true;
  els.clearBtn.disabled = true;
  els.uploadHint.textContent = "JPG, PNG, WEBP or GIF · up to 12 MB. Analysis runs on this machine.";
  els.result.hidden = true;
  els.result.textContent = "";
  els.empty.hidden = false;
  hideError();
  setStatus("");
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

async function selectFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    els.uploadHint.textContent = "That file is not an image. Choose a JPG, PNG, WEBP or GIF.";
    return;
  }
  if (file.size > 12 * 1024 * 1024) {
    els.uploadHint.textContent = "That image is over 12 MB. Try a smaller photo.";
    return;
  }

  revokePreview();
  state.file = file;
  state.objectUrl = URL.createObjectURL(file);
  els.preview.src = state.objectUrl;
  els.preview.hidden = false;
  els.dropEmpty.hidden = true;
  els.analyzeBtn.disabled = false;
  els.clearBtn.disabled = false;
  els.uploadHint.textContent = `${file.name} · ${Math.round(file.size / 1024)} KB · ready to analyze`;
  hideError();
  setStatus("");
  state.dataUrl = await fileToDataUrl(file);
}

function describeError(payload) {
  const err = payload?.error || "Analysis failed";
  if (err === "TIMEOUT") {
    return {
      message: "The vision engine took too long on that photo.",
      details: [payload.detail || "", ...(payload.errors || [])],
    };
  }
  if (err === "VISION_ENGINE_UNAVAILABLE") {
    const firstError = String(payload.errors?.[0] || "");
    const missingModel = firstError.match(/model ["']([^"']+)["'] not found/);
    if (missingModel) {
      return {
        message: `The vision model "${missingModel[1]}" isn't installed on this machine.`,
        details: [`Run: ollama pull ${missingModel[1]}`, ...(payload.errors || [])],
      };
    }
    return {
      message:
        "The local vision engine is not reachable. Start Ollama (make sure it is running on port 11434) and try again.",
      details: [payload.detail || "", ...(payload.errors || [])],
    };
  }
  if (err === "INVALID_OUTPUT") {
    return {
      message: "The vision model returned JSON that did not pass the PetDex schema check.",
      details: payload.errors?.length ? payload.errors : ["No additional details."],
    };
  }
  return {
    message: payload?.detail || err,
    details: payload.errors || [],
  };
}

function renderStat(label, value, color) {
  const wrap = el("div", "stat");
  const top = el("div", "stat-top");
  top.append(el("span", null, label));
  top.append(el("span", null, String(value)));
  const bar = el("div", "stat-bar");
  const fill = el("i");
  fill.style.width = `${value * 10}%`;
  fill.style.backgroundColor = color;
  bar.append(fill);
  wrap.append(top, bar);
  return wrap;
}

function renderMatch(match) {
  const row = el("div", "match");
  const top = el("div", "match-top");
  top.append(el("span", null, match.breed));
  top.append(el("span", null, `${match.confidence}%`));
  const bar = el("div", "match-bar");
  const fill = el("i");
  fill.style.width = `${match.confidence}%`;
  fill.style.backgroundColor = "#1e6fd9";
  bar.append(fill);
  row.append(top, bar);
  return row;
}

function renderResult(data, meta, imageUrl) {
  els.empty.hidden = true;
  els.result.hidden = false;
  els.result.textContent = "";

  const isPet = data.is_pet_detected;
  const card = el("article", "dex");
  card.style.setProperty("--type", isPet ? typeColor(data.species) : "#9ca3af");

  const top = el("div", "dex-top");
  const thumb = el("div", "dex-thumb");
  if (imageUrl) {
    const img = el("img", "dex-thumb-img");
    img.alt = "";
    img.src = imageUrl;
    img.loading = "lazy";
    thumb.append(img);
  } else {
    thumb.append(el("span", null, "🐾"));
  }
  top.append(thumb);

  const id = el("div", "dex-id");
  const dexNo = el("div", "dex-no", isPet ? `PetDex entry · ${indexLabel(data)}` : "Not a pet · No. ---");
  id.append(dexNo);
  id.append(el("h3", null, isPet ? data.primary_breed : "No cat or dog detected"));

  const subBits = [];
  if (isPet) subBits.push(`species: ${data.species}`);
  subBits.push(`rarity: ${data.rarity}`);
  if (isPet) subBits.push(`confidence: ${data.confidence}%`);
  id.append(el("p", "dex-sub", subBits.join(" · ")));

  const badges = el("div", "badges");
  const typeBadge = el("span", "badge", cap(data.species));
  typeBadge.style.backgroundColor = typeColor(data.species);
  typeBadge.style.color = readableOn(typeColor(data.species));
  badges.append(typeBadge);
  if (isPet && data.is_pinoy_breed) badges.append(el("span", "badge pinoy", "Pinoy breed"));
  if (isPet && data.is_mixed_breed) badges.append(el("span", "badge mixed", "Mixed breed"));
  const rarityBadge = el("span", "badge", isPet ? data.rarity : "Outside scope");
  rarityBadge.style.backgroundColor = isPet ? rarityColor(data.rarity) : "#9ca3af";
  rarityBadge.style.color = readableOn(rarityColor(data.rarity));
  badges.append(rarityBadge);
  if (!isPet) badges.append(el("span", "badge unknown", "needs a retake"));
  id.append(badges);
  top.append(id);
  card.append(top);

  if (isPet) {
    const meta = el("div", "meta");
    const rows = [
      ["Local name", data.local_name || "—"],
      ["Coat", data.coat_type || "—"],
      ["Breed mix", data.is_mixed_breed ? "Mixed" : "Single breed"],
      ["Species", data.species],
    ];
    for (const [label, value] of rows) {
      const cell = el("div");
      cell.append(el("dt", null, label));
      cell.append(el("dd", null, String(value)));
      meta.append(cell);
    }
    card.append(meta);

    const conf = el("div", "conf-wrap");
    const label = el("div", "conf-label");
    label.append(el("span", null, "Breed confidence"));
    label.append(el("strong", null, `${data.confidence}%`));
    const bar = el("div", "conf-bar");
    const fill = el("i");
    fill.style.width = `${data.confidence}%`;
    fill.style.backgroundColor = data.confidence < 50 ? "#e02424" : data.confidence < 75 ? "#f2b705" : "#16a34a";
    bar.append(fill);
    conf.append(label, bar);
    card.append(conf);

    card.append(el("h4", "sec-title", "Base stats"));
    const stats = el("div", "stats");
    stats.append(
      renderStat("Energy", data.stats.energy, statColor("energy")),
      renderStat("Friendliness", data.stats.friendliness, statColor("friendliness")),
      renderStat("Grooming", data.stats.grooming, statColor("grooming")),
      renderStat("Trainability", data.stats.trainability, statColor("trainability"))
    );
    card.append(stats);

    const entryTitle = el("h4", "sec-title", "Dex entry");
    card.append(entryTitle);
    card.append(el("p", "dex-entry", data.dex_entry));

    const careTitle = el("h4", "sec-title", "Quick care");
    card.append(careTitle);
    const care = el("ul", "care");
    for (const tip of data.quick_care) care.append(el("li", null, tip));
    card.append(care);

    if (Array.isArray(data.matches) && data.matches.length) {
      card.append(el("h4", "sec-title", "Possible breeds"));
      const matches = el("div", "matches");
      for (const m of data.matches) matches.append(renderMatch(m));
      card.append(matches);
    }
  } else {
    const tip = el("div", "retake");
    tip.append(el("strong", null, "Retake needed. "));
    tip.append(document.createTextNode(data.retake_tip || "Upload a clearer, brighter photo of the animal."));
    card.append(tip);
  }

  card.append(el("div", "dex-foot", null, data.disclaimer || DISCLAIMER));
  els.result.append(card);

  const rawWrap = el("details", "raw-wrap");
  const summary = el("summary", null, "Raw JSON (schema-validated)");
  const pre = el("pre");
  pre.textContent = JSON.stringify(data, null, 2);
  const actions = el("div", "raw-actions");
  const copy = el("button", "copy", "Copy JSON");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent);
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy JSON"), 1500);
    } catch {
      copy.textContent = "Copy failed";
    }
  });
  const download = el("button", "copy", "Download .json");
  download.type = "button";
  download.addEventListener("click", () => {
    const blob = new Blob([pre.textContent], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `petdex-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  actions.append(copy, download);
  rawWrap.append(summary, pre, actions);
  els.result.append(rawWrap);

  setStatus(
    `analyzed in ${(meta.ms / 1000).toFixed(1)}s · ${meta.model} · ${meta.attempts} attempt(s)`,
    "ok"
  );
}

function getHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    /* storage unavailable or full - history is best-effort */
  }
}

function renderHistory() {
  const items = getHistory();
  els.historyList.textContent = "";
  els.historyEmpty.hidden = items.length > 0;
  els.clearHistory.hidden = items.length === 0;

  for (const item of items) {
    const data = item.data || {};
    const li = document.createElement("li");
    const btn = el("button", "history-item");
    btn.type = "button";
    btn.style.setProperty("--type", typeColor(data.species));

    const top = el("div", "history-top");
    top.append(el("span", null, data.primary_breed || "Unknown"));
    const meta = el("span", null, `${data.species || "unknown"} · ${data.confidence ?? 0}%`);
    meta.style.color = typeColor(data.species);
    top.append(meta);

    const sub = el("div", "history-sub");
    sub.append(el("span", null, new Date(item.ts).toLocaleString()));
    if (data.is_pet_detected === false) sub.append(el("span", null, "retake needed"));

    btn.append(top, sub);
    btn.addEventListener("click", () => {
      renderResult(data, item.meta, null);
      els.result.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    li.append(btn);
    els.historyList.append(li);
  }
}

async function analyze() {
  if (!state.dataUrl || state.busy) return;
  hideError();
  setBusy(true);

  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: state.dataUrl }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.ok) {
      const { message, details } = describeError(payload);
      throw new Error(message, { cause: details });
    }
    const items = getHistory();
    items.unshift({ ts: Date.now(), data: payload.data, meta: payload.meta });
    setHistory(items.slice(0, HISTORY_MAX));
    renderHistory();
    renderResult(payload.data, payload.meta, state.objectUrl);
  } catch (err) {
    setStatus("analysis failed", "bad");
    els.empty.hidden = true;
    els.result.hidden = true;
    showError(err.message, err.cause instanceof Array ? err.cause : []);
  } finally {
    setBusy(false);
    els.analyzeBtn.disabled = !state.dataUrl;
    els.clearBtn.disabled = !state.dataUrl;
  }
}

async function checkEngine() {
  try {
    const res = await fetch("/api/health");
    const health = await res.json();
    if (!health.ollama) {
      els.enginePill.textContent = "vision engine offline — start Ollama";
      els.enginePill.className = "pill pill-warn";
      return;
    }
    if (!health.modelInstalled) {
      els.enginePill.textContent = `model "${health.model}" not installed`;
      els.enginePill.className = "pill pill-warn";
      return;
    }
    els.enginePill.textContent = `local vision · ${health.model}`;
    els.enginePill.className = "pill pill-ok";
  } catch {
    els.enginePill.textContent = "vision engine unreachable";
    els.enginePill.className = "pill pill-bad";
  }
}

// ---------- wiring ----------

els.dropzone.addEventListener("click", () => els.fileInput.click());
els.dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.fileInput.addEventListener("change", () => selectFile(els.fileInput.files?.[0]));

["dragenter", "dragover"].forEach((evt) =>
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.add("dragover");
  })
);
["dragleave", "dragend"].forEach((evt) =>
  els.dropzone.addEventListener(evt, () => els.dropzone.classList.remove("dragover"))
);
els.dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropzone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) selectFile(file);
});

window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

window.addEventListener("paste", (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type?.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) selectFile(file);
      break;
    }
  }
});

els.analyzeBtn.addEventListener("click", analyze);
els.clearBtn.addEventListener("click", clearSelection);

document.querySelectorAll(".chip[data-sample]").forEach((chip) => {
  chip.addEventListener("click", async () => {
    try {
      const res = await fetch(chip.dataset.sample);
      if (!res.ok) throw new Error(`Sample not found (${res.status})`);
      const blob = await res.blob();
      const name = chip.dataset.sample.split("/").pop();
      await selectFile(new File([blob], name, { type: blob.type || "image/jpeg" }));
      if (state.dataUrl) analyze();
    } catch (err) {
      showError(err.message, []);
    }
  });
});

els.clearHistory.addEventListener("click", () => {
  setHistory([]);
  renderHistory();
});

els.disclaimer.textContent = DISCLAIMER;
renderHistory();
checkEngine();
setInterval(checkEngine, 30000);