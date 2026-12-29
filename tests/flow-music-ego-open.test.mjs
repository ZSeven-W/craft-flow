import assert from "node:assert/strict";
import test from "node:test";
import { createMusicEgo, FLOW_MUSIC_STUDIO } from "../src/engines/flow-music-ego.mjs";
import { openFlowMusic } from "../src/engines/music-file.mjs";

const session = FLOW_MUSIC_STUDIO + "/11111111-2222-3333-4444-555555555555?t=true";
const space = { id: 0, name: "Craft Flow", ownership: "agent" };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function fixture(tabs, spaces = [space]) {
  const calls = [];
  const page = { goto: async url => calls.push(url) };
  const task = { tabs: async () => tabs, newPage: async () => page, page: () => page };
  const driver = createMusicEgo({
    getBinary: () => "fixture",
    execScript: async script => {
      const run = new AsyncFunction("listTaskSpaces", "useTaskSpace", "console",
        script + "\nreturn __out;");
      return run(async () => spaces, async name => { calls.push(name); return task; }, { log() {} });
    },
  });
  return { calls, open: () => openFlowMusic(driver.openMusic, { browser: "ego-lite" }) };
}

test("Ego-lite open preserves an existing music chat or pending studio tab without taking focus", async () => {
  for (const url of [session, FLOW_MUSIC_STUDIO, FLOW_MUSIC_STUDIO + "/"]) {
    const {calls, open} = fixture([{url}, {url:"about:blank",label:"p2"}]);
    assert.deepEqual(await open(), {opened:true, reused:true});
    assert.deepEqual(calls, ["Craft Flow"]);
  }
});

test("Ego-lite open reports ambiguity without creating another tab or claiming a delegated space", async () => {
  const ambiguous = fixture([{url:session}, {url:session}]);
  await assert.rejects(ambiguous.open(), /选中一个音乐对话/);
  assert.deepEqual(ambiguous.calls, ["Craft Flow"]);
  for (const spaces of [[space,{...space,id:1}], [{...space,ownership:"agentDelegatedToUser"}]]) {
    const {calls, open} = fixture([], spaces);
    await assert.rejects(open(), /多个 Craft Flow 工作区|交回工作区/);
    assert.deepEqual(calls, []);
  }
});

test("unrelated or dirty tabs do not count as a reusable Ego-lite session", async () => {
  const {calls, open} = fixture([{url:session+"&extra=true"}, {url:"https://www.flowmusic.app.evil.example/session"}]);
  assert.deepEqual(await open(), {opened:true});
  assert.deepEqual(calls, ["Craft Flow", FLOW_MUSIC_STUDIO]);
});
