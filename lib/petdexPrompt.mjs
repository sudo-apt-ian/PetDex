import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// PROMPT.md is the single source of truth for the analyzer prompt.
const PROMPT_PATH = fileURLToPath(new URL("../PROMPT.md", import.meta.url));

export const SYSTEM_PROMPT = await readFile(PROMPT_PATH, "utf8").catch(() => "");
export default SYSTEM_PROMPT;