import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { imagePlan, prepareFlagship } from "../src/engines/flagships.mjs";
import { getRuntimeHealth, buildMinimalScriptEnv } from "../src/engines/runtime-env.mjs";
import { KNOWN_PRIMITIVES } from "../src/engines/workflows.mjs";

const gear = "gear-foundry", stickers = "sticker-factory", ad = "commerce-director";
const server = fileURLToPath(new URL("../dist/server.cjs", import.meta.url));
const health = getRuntimeHealth();

test("only built-ins may plan the fixed campaign, with no new external script capability", async () => {
  assert.equal(await prepareFlagship({ pack: { id: gear, source: "workspace" } }), null);
  assert.equal(KNOWN_PRIMITIVES.has("flagship.source"), false);
  assert.deepEqual(imagePlan(gear).map(p => p.key), "blades ranged helms armor gloves boots shields rings amulets arcane".split(" "));
  const art = imagePlan(stickers, "ceramic");
  assert.equal(art.length, 4);
  assert.equal(new Set(art.flatMap(p => p.prompt.split("\n").filter(x => /^\d\./.test(x)).map(x => x.slice(3)))).size, 24);
  assert.ok(art.every(p => p.background === "TRANSPARENT" && p.prompt.includes("ceramic")));
  assert.deepEqual(imagePlan(ad).map(p => p.aspectRatio), ["9:16","9:16","9:16"]);
});

test("bundled server runs all three packs in fresh projects and stops on invalid AI output", {
  timeout: 180000, skip: !health.pillowSupported || !health.ffmpegPath || !health.ffprobePath,
}, async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cf 现场 ")));
  const fixture = name => path.join(home, name + ".png");
  const env = { ...buildMinimalScriptEnv(), HOME: home, USERPROFILE: home, TMPDIR: home };
  t.after(() => fs.rmSync(home, { force: true, recursive: true, maxRetries: 5 }));
  const inputs = {};
  for (const id of [gear, stickers]) inputs[id] = Object.fromEntries(imagePlan(id).map(x => [x.key, fixture(x.key)]));
  inputs[ad] = { imagePath: fixture("hero"), title: "EMBER", tagline: "Morning light" };
  execFileSync(health.pythonPath, ["-B", "-c", String.raw`
from PIL import Image, ImageDraw
from pathlib import Path
import sys
root=Path(sys.argv[1])
for n, key in enumerate(sys.argv[2:]):
    cols=3 if key.startswith("sheet") else 5
    page=Image.new("RGBA",(120*cols,240))
    draw=ImageDraw.Draw(page)
    for k in range(cols*2):
        x,y=120*(k%cols),120*(k//cols)
        draw.ellipse((x+20,y+20,x+96,y+96),fill=(25+12*n,50,50+k*15,255))
    page.save(root/(key+".png"))
hero=Image.new("RGB",(360,640),"orange")
ImageDraw.Draw(hero).ellipse((70,135,290,445),"navy")
hero.save(root/"hero.png")
for i in range(1,4):
    scene = hero.copy()
    ImageDraw.Draw(scene).rectangle((i*25,88,144,120),fill="navy")
    scene.save(root/("scene%d.png"%i))
`, home, ...Object.keys(inputs[gear]), ...Object.keys(inputs[stickers])], {env});
  // Only synthetic media and an isolated local endpoint. No platform account.
  const calls = [];
  let score;
  const results = ["sheet1","hero","sheet2","sheet3","sheet4","scene1","scene2","scene3","score",...Object.keys(inputs[gear])];
  const mock = createServer(async (req, res) => {
    let body = "";
    for await (const b of req) body += b;
    calls.push(JSON.parse(body));
    const result = results[calls.length - 1];
    if (result === "no-headers") { req.socket.destroy(); return; }
    if (result === "cut-off") {
      res.writeHead(200, {"Content-Type":"application/json","Content-Length":"1000"});
      res.write("abcdef", () => setTimeout(() => res.destroy(), 50));
      return;
    }
    if (result === "upstream-abort") {
      res.writeHead(503, {"Content-Type":"application/json"});
      res.end(JSON.stringify({error:{message:"upstream aborted response"}}));
      return;
    }
    if (!result) { res.writeHead(400); res.end(); return; }
    const data = (result === "score" ? score : fs.readFileSync(fixture(result))).toString("base64");
    const mimeType = result === "score" ? "audio/wav" : "image/png";
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ candidates: [{content: {parts:[{inlineData:{mimeType,data}}]}}] }));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(() => mock.close());
  const client = new Client({name:"flagship-ci",version:"1"});
  const transport = new StdioClientTransport({
    command: process.execPath, args: [server, "--data-dir=" + path.join(home, "data")], cwd: home,
    env: { ...env, GEMINI_BASE_URL: "http://127.0.0.1:" + mock.address().port, GEMINI_API_KEY: "fixture-only", CRAFT_FLOW_AUTH_MODE: "api_key" },
  });
  await client.connect(transport);
  const run = (workflowId, values, options={}, name="studio_run_flow_pack") => client.callTool({
    name, arguments: {workflowId, inputs:values, ...options},
  }, undefined, {timeout: 120000});
  try {
    const bad = {mode:"ai", theme:"ocean"};
    for (const response of [
      await run(gear,bad), await run(gear,{...bad,confirmApi:"true"}),
      await run(gear,{...bad,confirmApi:true},{},"run_flow_pack"),
      await run(ad,{...inputs[ad],lyria:true}), await run(stickers,{...inputs[stickers],sheet4:""}),
      await run(ad,inputs[ad],{projectId:"original"}),
    ]) assert.ok(response.isError);
    assert.equal(calls.length,0);
    const projects = new Set();
    for (const id of [gear, stickers, ad]) {
      const response = await run(id,inputs[id]);
      assert.ok(!response.isError,response.content[0].text);
      const {project,run:record}=response.structuredContent;
      projects.add(project.id);
      assert.equal(record.status,"completed");
      assert.ok(record.outputs.length>=4);
      assert.ok(record.outputs.every(o=>fs.statSync(o.path).size>0));
      const expectedRoot = fs.realpathSync.native(path.join(home, "data", "projects", project.id, "workflows", record.runId));
      assert.ok(record.outputs.every(o=>o.path.startsWith(expectedRoot + path.sep)), "canonical paths must stay in this run");
      assert.ok(record.outputs.some(o=>o.path.endsWith(id===gear?"equipment.zip":id===stickers?"stickers.zip":"spot.mp4")));
      assert.equal(project.workflowRuns.at(-1).runId,record.runId);
      assert.ok(!JSON.stringify(record.recipeInputs).includes("confirmApi"));
      if (id===ad) {
        assert.equal(project.timeline.clips[0].path,record.videoPath);
        score = fs.readFileSync(record.outputs.find(o=>o.path.endsWith("score.wav")).path);
      }
    }
    assert.equal(projects.size,3);
    assert.equal(calls.length,0);
    const paid = await run(stickers,{mode:"ai",imagePath:fixture("hero"),theme:"night",confirmApi:true});
    assert.ok(paid.isError);
    assert.match(paid.content[0].text,/2\/4/);
    assert.equal(calls.length,2);
    const {run: partial, project: interrupted} = paid.structuredContent;
    assert.equal(partial.status,"failed_partial");
    assert.equal(partial.reusableCount,1);
    assert.equal(interrupted.workflowRuns.at(-1).runId,partial.runId);
    const resume = {projectId:interrupted.id, runId:partial.runId, count:1};
    const retry = {mode:"ai", imagePath:fixture("hero"), theme:"night", confirmApi:true, resume};
    for (const changed of [
      {theme:"day"}, {imagePath:fixture("sheet1")}, {confirmApi:false},
      {resume:{...resume,count:2}}, {resume:{...resume,projectId:"../other"}},
    ]) assert.ok((await run(stickers,{...retry,...changed})).isError);
    const first = partial.outputs[0].path;
    const original = fs.readFileSync(first);
    fs.copyFileSync(fixture("sheet2"),first);
    assert.ok((await run(stickers,retry)).isError);
    assert.equal(calls.length,2);
    fs.writeFileSync(first,original);
    const resumed = await run(stickers,retry);
    assert.ok(!resumed.isError,resumed.content[0].text);
    assert.notEqual(resumed.structuredContent.project.id,interrupted.id);
    assert.ok(resumed.structuredContent.run.outputs.some(o=>o.path.endsWith("stickers.zip")));
    assert.equal(calls.length,5);
    assert.ok(fs.readFileSync(first).equals(original));
    for (const request of calls) {
      assert.equal(request.generationConfig.imageConfig.background,"TRANSPARENT");
      const parts = request.contents[0].parts;
      assert.equal(parts.length,2);
      assert.equal(parts[0].inlineData.data,fs.readFileSync(fixture("hero")).toString("base64"));
      assert.ok(!JSON.stringify(request).includes("fixture-only"));
    }
    const spot = await run(ad,{...inputs[ad],mode:"ai",lyria:true,confirmApi:true});
    assert.ok(!spot.isError,spot.content[0].text);
    assert.equal(calls.length,9);
    assert.deepEqual(calls[8].generationConfig.responseModalities,["AUDIO","TEXT"]);
    const {project} = spot.structuredContent;
    assert.equal(project.audioTracks[0].model,"lyria-4");
    assert.equal(project.timeline.bgmPath,null);
    assert.equal(project.timeline.clips.length,1);
    assert.equal(project.timeline.clips[0].durationSec,8);
    const inventory = await run(gear,{mode:"ai",theme:"ocean",confirmApi:true});
    assert.ok(!inventory.isError,inventory.content[0].text);
    assert.equal(calls.length,19);
    assert.ok(inventory.structuredContent.run.outputs.some(o=>o.path.endsWith("equipment.zip")));
    // All images succeeded, then the soundtrack request failed. Local recovery
    // must use all three scenes without any request, even if a key is present.
    results.push("scene1","scene2","scene3",null,"score");
    const failedScore = await run(ad,{...inputs[ad],mode:"ai",lyria:true,confirmApi:true});
    assert.ok(failedScore.isError);
    assert.equal(calls.length,23);
    const {run: saved, project: prior} = failedScore.structuredContent;
    assert.equal(saved.reusableCount,3);
    const previous = {projectId:prior.id,runId:saved.runId,count:3};
    const local = {...inputs[ad],mode:"ai",confirmLocalReuse:true,resume:previous};
    for (const changed of [
      {confirmLocalReuse:false},{confirmApi:true},{lyria:true},{theme:"different"},
      {resume:{...previous,count:2}},{resume:{...previous,count:4}},{resume:undefined},
    ]) assert.ok((await run(ad,{...local,...changed})).isError);
    const recovered = await run(ad,local);
    assert.ok(!recovered.isError,recovered.content[0].text);
    assert.equal(calls.length,23);
    assert.equal(recovered.structuredContent.project.timeline.clips.length,1);
    assert.ok(!JSON.stringify(recovered.structuredContent.run).includes("confirmLocalReuse"));
    for (const i of [0,1,2]) {
      const reused = recovered.structuredContent.run.outputs[i];
      assert.equal(reused.label,"scene"+(i+1));
      assert.ok(fs.readFileSync(reused.path).equals(fs.readFileSync(saved.outputs[i].path)));
    }
    const musicOnly = await run(ad,{...inputs[ad],mode:"ai",confirmApi:true,resume:previous,lyria:true});
    assert.ok(!musicOnly.isError,musicOnly.content[0].text);
    assert.equal(calls.length,24);
    assert.deepEqual(calls[23].generationConfig.responseModalities,["AUDIO","TEXT"]);
    assert.ok(!JSON.stringify(calls[23]).includes("inlineData"));
    // A provider saying "aborted" is not a cancellation by the user. Keep
    // verified images available and do not submit the next billable step.
    results.push("scene1","upstream-abort");
    const dropped = await run(ad,{...inputs[ad],mode:"ai",confirmApi:true,lyria:true});
    assert.ok(dropped.isError);
    assert.equal(calls.length,26);
    assert.match(dropped.content[0].text,/upstream aborted response/);
    assert.equal(dropped.structuredContent.run.status,"failed_partial");
    assert.equal(dropped.structuredContent.run.reusableCount,1);
    assert.equal(dropped.structuredContent.run.imageHashes.length,1);
    assert.equal(dropped.structuredContent.run.outputs[0].label,"scene1");
    assert.ok(calls.filter(c => c.generationConfig.imageConfig).every(c => c.generationConfig.imageConfig.imageSize === "1K"));
    for (const [fault, expected] of [["no-headers", /等待响应时连接中断.*已接收 0 字节/], ["cut-off", /接收结果时连接中断.*已接收 6 字节/]]) {
      results.push("scene1",fault);
      const lost = await run(ad,{...inputs[ad],mode:"ai",confirmApi:true,lyria:true});
      assert.ok(lost.isError);
      assert.equal(calls.length,results.length);
      assert.match(lost.content[0].text,expected);
      assert.doesNotMatch(lost.content[0].text,/fixture-only|取消/);
      assert.equal(lost.structuredContent.run.status,"failed_partial");
      assert.equal(lost.structuredContent.run.reusableCount,1);
    }
  } finally {
    await client.close();
  }
});
