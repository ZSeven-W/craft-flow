import {build} from "esbuild";
import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
export async function replayMusicPipeline(dir, bytes, clientFor) {
  fs.writeFileSync(path.join(dir,"original.mp3"),bytes);
  fs.mkdirSync(path.join(dir,"Downloads"));
  const old = path.join(dir,"Downloads","Paper Boat.mp3");
  fs.writeFileSync(old,"previous download");
  const outfile = path.join(dir,"replay.cjs");
  let replaced = false;
  await build({
    absWorkingDir:root, entryPoints:["src/server.mjs"], outfile,
    format:"cjs", platform:"node", target:"node20", bundle:true,
    plugins:[{name:"inert-music-browser",setup(builder) {
      builder.onLoad({filter:/flow-music-mac\.mjs$/}, ({path:file}) => {
        const src = fs.readFileSync(file,"utf8")
          .replace('import {execFile} from "node:child_process";',
                   'import {replayProcess as execFile} from "../../tests/flow-music-replay.mjs";')
          .replace("platform = process.platform","platform = 'darwin'");
        assert.ok(src.includes("replayProcess as execFile") && !src.includes("node:child_process"));
        replaced = true;
        return {contents:src, loader:"js", resolveDir:path.dirname(file)};
      });
      builder.onLoad({filter:/flow-music\.mjs$/}, ({path:file}) => {
        const src = fs.readFileSync(file,"utf8")
          .replace(/process\.platform\s*===\s*"(?:win32|linux)"/g, "false");
        return {contents:src, loader:"js", resolveDir:path.dirname(file)};
      });
      builder.onLoad({filter:/src[\\/]server\.mjs$/}, ({path:file}) => {
        const src = fs.readFileSync(file,"utf8")
          .replace(/process\.platform==="(?:win32|linux)"/g, "false");
        return {contents:src, loader:"js", resolveDir:path.dirname(file)};
      });
    }}],
  });
  assert.ok(replaced);
  const client = () => clientFor(outfile,["--data-dir",path.join(dir,"data")],
    {HOME:dir, USERPROFILE:dir, CF_REPLAY_DIR:dir, CRAFT_FLOW_BROWSER:"chrome", GEMINI_API_KEY:"", GOOGLE_API_KEY:"", GOOGLE_APPLICATION_CREDENTIALS:""});
  let c = client();
  const call = async (name, args) => {
    const reply = await c.callTool(name,args);
    assert.ok(!reply.isError,reply.content[0].text);
    return reply.structuredContent;
  };
  try {
    await c.init();
    const {project} = await call("studio_create_project",{mode:"audio"});
    const projectId = project.id;
    const music = (action, args={}) => call("studio_flow_music",{projectId, action,...args});
    const prompt = "清晨的纸船。Soft marimba, piano and guitar in 6/8.";
    const {connectionId} = await music("inspect");
    const {approvalId} = await music("draft",{connectionId,prompt});
    const {pendingId} = await music("confirmSend",{approvalId,prompt,acceptUnpriced:true});
    assert.ok(pendingId);
    const waiting = await music("collect",{pendingId});
    assert.equal(waiting.retryable,true);
    c.close();
    c = client();
    await c.init();
    assert.equal((await music("inspect")).pendingId,pendingId);
    const result = await music("collect",{pendingId});
    assert.equal(result.pending,false);
    assert.equal(result.audio.musicJobId,pendingId);
    assert.equal(result.project.timeline.bgmPath,result.audio.path);
    assert.equal(result.project.timeline.bgmStartSec,0);
    assert.equal(result.audio.title,"Paper Boat");
    assert.equal(result.audio.canEdit,false);
    assert.equal(sha(fs.readFileSync(result.audio.path)),sha(bytes));
    assert.equal(fs.readFileSync(old,"utf8"),"previous download");
    const preview = await call("studio_load_asset",{path:result.audio.path,audioChunk:0,expectedSha:sha(bytes)});
    assert.equal(sha(Buffer.from(preview.base64 ?? preview.dataUrl.split(",")[1],"base64")),sha(bytes));
    const duplicate = await c.callTool("studio_flow_music",{projectId, action:"collect",pendingId});
    assert.equal(duplicate.isError,true);
    const next = await music("import",{name:"next.mp3",offset:0,total:bytes.length,chunk:bytes.toString("base64")});
    assert.equal(next.project.timeline.bgmPath,result.audio.path);
    c.close();
    c = client();
    await c.init();
    const state = (await call("get_studio_state",{projectId})).activeProject;
    assert.equal(state.timeline.bgmPath,result.audio.path);
    assert.equal(state.audioTracks.length,2);
    const events = fs.readFileSync(path.join(dir,"events"),"utf8").trim().split("\n");
    assert.deepEqual(events,["sent","menu-verified","watch-1","mp3"]);
    return {browser:"offline fixture",events,sha256:sha(bytes),bytes:bytes.length,durationSec:result.audio.durationSec,
      recoveredAfterRestart:true,previewVerified:true,timelineAutoAssigned:true,retainedAfterSecondImport:true,
      reopened:true,duplicateRefused:true};
  } finally { c.close(); }
}
