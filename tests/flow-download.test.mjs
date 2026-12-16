import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { flowDownloadName, watchFlowOriginal } from "../src/engines/flow-download.mjs";

const title = "Red paper boat on lake";
const base = "Red_paper_boat_on_lake_426b733b";
const bytes = Buffer.from("000000186674797069736f6d","hex");
const fixture = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf-accept-"));
  const directory = path.join(root,"downloads");
  fs.mkdirSync(directory);
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const output = path.join(root,"import.mp4");
  const file = (suffix="")=>path.join(directory, base+suffix+".mp4");
  const watch = (options={})=>{
    const item=watchFlowOriginal(title,output,{directory,timeout:3000,...options});
    t.after(item.cancel);
    return item;
  };
  return {directory,output,file,watch};
};

test("Match only Flow's exact title and filename suffix",()=>{
  const ok=flowDownloadName(title);
  for (const suffix of [".mp4"," (1).mp4"," (123).mp4"]) assert.ok(ok(base+suffix));
  for (const name of [undefined,null,"../"+base+".mp4",base+".mp4.crdownload","video.mp4",base+".mov",
    base+".mp4\n",base+"9.mp4","Red_paper_boat_426b733b.mp4","Red_paper_boat_on_lake_foo.mp4"]) assert.equal(ok(name),false);
  for (const input of ["../boat", "", null, "*", "a/b", "a\\b", "a\n"]) assert.throws(()=>flowDownloadName(input));
  assert.ok(flowDownloadName("湖上小船")("湖上小船_45f7b2d1.mp4"));
  // Flow keeps prompt punctuation in the downloaded filename (issue #5):
  // a trailing Chinese full stop must not make the work unselectable.
  const punctuated = "请绘制一幅拿破仑生平的信息图。";
  assert.ok(flowDownloadName(punctuated,"image")(punctuated+"_3463d7ba.jpg"));
  assert.equal(flowDownloadName(punctuated,"image")("请绘制一幅拿破仑生平的信息图_3463d7ba.jpg"),false);
  assert.ok(flowDownloadName("《拿破仑》生平、事迹！","image")("《拿破仑》生平、事迹！_3463d7ba.jpg"));
  assert.ok(flowDownloadName("Boat, lake (at dusk)!","image")("Boat,_lake_(at_dusk)!_3463d7ba.jpg"));
  // Path separators, wildcards and Windows-forbidden characters stay rejected.
  for (const input of ["a:b", "a\"b", "a<b", "a>b", "a|b", "a?b", "a*b", ".hidden", "…boat"])
    assert.throws(()=>flowDownloadName(input),input);
});

test("Ignore old, partial and unrelated files. Import one new completed copy",async t=>{
  const {directory,output,file,watch}=fixture(t);
  fs.writeFileSync(file(),bytes);
  await sleep(30);
  const item=watch();
  await sleep(50);
  fs.appendFileSync(file(),"old");
  fs.writeFileSync(path.join(directory,"Another_title_426b733b.mp4"),bytes);
  fs.writeFileSync(file(" (1)")+".crdownload",bytes);
  await sleep(800);
  assert.equal(fs.existsSync(output),false);
  fs.renameSync(file(" (1)")+".crdownload", file(" (1)"));
  await item.result;
  assert.deepEqual(fs.readFileSync(output),bytes);
  assert.deepEqual(fs.readFileSync(file(" (1)")),bytes);
});

test("An ambiguous match, symlink, hardlink or non-MP4 never imports",async t=>{
  // FSEvents can coalesce changes or omit names, particularly for symlinks.
  // Feed these precise events against real files. The test above covers fs.watch.
  const observers = new Map();
  t.mock.method(fs,"watch",(directory,options,callback)=>{
    assert.equal(options.recursive,false);
    observers.set(directory,callback);
    return {on(){}, close(){ observers.delete(directory); }};
  });
  await Promise.all(["ambiguous","link","hardlink","notmp4"].map(async type=>{
    const {directory,output,file,watch}=fixture(t);
    const item=watch();
    const other=path.join(directory,"other");
    await sleep(100);
    fs.writeFileSync(other,bytes);
    if (type==="ambiguous") {fs.writeFileSync(file(),bytes);fs.writeFileSync(file(" (2)"),bytes);}
    if (type==="link") fs.symlinkSync(other,file());
    if (type==="hardlink") fs.linkSync(other,file());
    if (type==="notmp4") fs.writeFileSync(file(),"not a valid video");
    const notify=observers.get(directory);
    notify("rename",path.basename(file()));
    if (type==="ambiguous") notify("rename",path.basename(file(" (2)")));
    await assert.rejects(item.result,/无法确认/);
    assert.equal(observers.has(directory),false);
    if (fs.existsSync(output)) assert.equal(fs.statSync(output).size,0);
  }));
});

test("Timeout and cancellation stop observation before later downloads",async t=>{
  const {output,file,watch}=fixture(t);
  const control=new AbortController();
  const item=watch({signal:control.signal});
  control.abort();
  await assert.rejects(item.result);
  await assert.rejects(watch({timeout:30}).result,/60 秒/);
  fs.writeFileSync(file(),bytes);
  await sleep(800);
  assert.ok(!fs.existsSync(output));
});

test("An image download only imports a new matching image, never an MP4 or an old image",async t=>{
  const {directory,output,file,watch}=fixture(t);
  const image=path.join(directory,base+".jpg");
  fs.writeFileSync(image,"old");
  await sleep(40);
  const item=watch({mode:"image"});
  await sleep(50);
  fs.appendFileSync(image,"changed");
  fs.writeFileSync(file(),bytes);
  fs.writeFileSync(path.join(directory,"Different_boat_426b733b.jpg"),"other");
  const original=Buffer.from("ffd8ffe000104a4649460001","hex");
  fs.writeFileSync(path.join(directory,base+" (1).jpg"),original);
  await item.result;
  assert.deepEqual(fs.readFileSync(output),original);
});

test("A 32-character Flow tile ellipsis is not a wildcard or a filename supplied by a caller",()=>{
  const text="Origami sailboat drifting in tid";
  const stem=text.replaceAll(" ","_");
  const matches=flowDownloadName(text+"…","image",true);
  assert.throws(()=>flowDownloadName(text+"…","image"));
  assert.throws(()=>flowDownloadName("Short…","image",true));
  assert.ok(matches(stem+"…_aabbccdd.jpg"));
  assert.ok(matches(stem+"…_aabbccdd (1).jpg"));
  assert.equal(matches(stem+"_aabbccdd.jpg"),false);
  assert.equal(matches(stem+"..._aabbccdd.jpg"),false);
  assert.equal(matches(stem+"…_aabbccdd.mp4"),false);
  for (const bad of [stem+"e_aabbccdd.jpg",stem+"_longer_aabbccdd.jpg",stem+"_aabbccdd.mp4",
    stem+"_aabbccdd.jpg.crdownload",stem+"_../aabbccdd.jpg","another_"+stem+"_aabbccdd.jpg"])
    assert.equal(matches(bad),false,bad);
});
