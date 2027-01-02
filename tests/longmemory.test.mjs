import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createLongMemory } from "../src/engines/memory.mjs";

const require = createRequire(import.meta.url);
const skip = (() => {
  try {
    require.resolve("longmemory");
    return false;
  } catch {
    return "optional longmemory package is not installed";
  }
})();

test("LongMemory adapter ingests, recalls in strict mode, and closes idempotently", { skip }, async () => {
  const memory = await createLongMemory();
  try {
    await memory.ingest({ user_id: "alice", text: "I prefer TypeScript" });
    const result = await memory.recall({ text: "What language?", mode: "strict" });
    assert.ok(Array.isArray(result.items));
    assert.match(result.context.text, /TypeScript/i);
  } finally {
    await memory.close();
    await memory.close();
  }
});

test("LongMemory adapter applies the createMemory user_id option and strict recall default", { skip }, async () => {
  const memory = await createLongMemory({ user_id: "alice" });
  try {
    await memory.ingest({ text: "I prefer TypeScript" });
    const result = await memory.recall({ text: "What language?" });
    assert.ok(Array.isArray(result.items));
    assert.match(result.context.text, /TypeScript/i);
  } finally {
    await memory.close();
  }
});
