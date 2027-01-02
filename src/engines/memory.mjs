/**
 * Optional LongMemory provider.
 *
 * Runtime: Node.js >= 20 with the official npm package `longmemory` (declared
 * as an optional dependency). Setup: `npm install longmemory`. The package is
 * only loaded when createLongMemory() is called, so the default Craft Flow
 * path stays untouched and works without the dependency.
 */
const OPTION_KEYS = ["store", "db_path", "tenant_id", "user_id"];
const DEFAULT_RECALL_MODE = "strict";

function readOptions(options) {
  if (options == null) return {};
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("LongMemory options must be an object.");
  }
  const selected = {};
  for (const key of OPTION_KEYS) {
    if (options[key] !== undefined) selected[key] = options[key];
  }
  return selected;
}

function requireText(value, operation) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.text !== "string" || !value.text.trim()) {
    throw new TypeError(`LongMemory ${operation} requires a non-empty text string.`);
  }
  return value;
}

export async function createLongMemory(options = {}) {
  const config = readOptions(options);
  const { createMemory } = await import("longmemory");
  if (typeof createMemory !== "function") {
    throw new Error("The installed longmemory package does not export createMemory.");
  }
  const memory = await createMemory(config);
  let closed = false;

  return {
    async ingest(input) {
      const request = requireText(input, "ingest");
      const payload = { text: request.text };
      const userId = request.user_id ?? config.user_id;
      if (userId !== undefined) payload.user_id = userId;
      return memory.ingest(payload);
    },
    async recall(input) {
      const request = requireText(input, "recall");
      return memory.recall({
        text: request.text,
        mode: request.mode ?? DEFAULT_RECALL_MODE,
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      await memory.close();
    },
  };
}
