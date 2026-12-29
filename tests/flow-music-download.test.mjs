import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {musicDownloadName, readDirectMusicOriginal, watchMusicOriginal} from "../src/engines/flow-download.mjs";

const title = "Café 小船 (Mix)";
const bytes = Buffer.from("ID3 fixture bytes");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf-music-download-"));
  const directory = path.join(root, "downloads");
  fs.mkdirSync(directory);
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const output = path.join(root, "received");
  const file = (name = title + ".mp3") => path.join(directory, name);
  function watch(options = {}) {
    const item = watchMusicOriginal(title, output, {directory, timeout:3000, ...options});
    t.after(item.cancel);
    return item;
  }
  return {directory, file, output, watch};
}

test("Music accepts only a complete track title and one explicit file type", t => {
  const {directory, output} = fixture(t);
  for (const bad of [null, 1, "", " ", "…", "Boat…", "Boat...", "Song (1)", " Song", "Song ",
    "Song\n", "../Song", "a/b", "a\\b", "file:song", "Song.mp3", "*", "A?B", "abc\0", "a".repeat(161)]) {
    assert.throws(() => watchMusicOriginal(bad, output, {directory}), /配乐/);
  }
  for (const format of [null, "", "mp4", "m4a", ".wav", "mp3|wav"]) {
    assert.throws(() => watchMusicOriginal(title, output, {directory, format}), /配乐/);
  }
});

test("Music ignores old, unrelated, partial, shortened and wrong-format names, then copies a new numbered download", async t => {
  const {file, output, watch} = fixture(t);
  fs.writeFileSync(file(), "existing");
  await sleep(50);
  const {result} = watch();
  await sleep(50);
  fs.appendFileSync(file(), "+old");
  for (const name of ["Café.mp3", title+" again.mp3", title+".wav", title+".mp3.crdownload",
    title+" (0).mp3", title+" (01).mp3", title+"_f7764321.mp3", title.replaceAll(" ", "_")+".mp3"]) {
    fs.writeFileSync(file(name), "other");
  }
  const downloaded = file(title.normalize("NFD")+" (12).mp3");
  fs.writeFileSync(downloaded + ".crdownload", bytes);
  await sleep(750);
  assert.equal(fs.existsSync(output), false);
  fs.renameSync(downloaded + ".crdownload", downloaded);
  await result;
  assert.deepEqual(fs.readFileSync(output), bytes);
  assert.deepEqual(fs.readFileSync(downloaded), bytes);
  assert.equal(fs.readFileSync(file(), "utf8"), "existing+old");
});

test("Music can explicitly request WAV without accepting an MP3", async t => {
  const {file, output, watch} = fixture(t);
  const {result} = watch({format:"wav"});
  await sleep(50);
  fs.writeFileSync(file(), "different format");
  const payload = Buffer.from("RIFF fixture bytes");
  fs.writeFileSync(file(title + ".wav"), payload);
  await result;
  assert.deepEqual(fs.readFileSync(output), payload);
});

test("Music rejects ambiguous matches, replacements, oversized files and links without copying", async t => {
  // Drive precise notifications for coalesced or omitted filesystem events.
  const listeners = new Map();
  t.mock.method(fs, "watch", (directory, options, onChange) => {
    assert.equal(options.recursive, false);
    listeners.set(directory, onChange);
    return {on(){}, close(){ listeners.delete(directory); }};
  });
  await Promise.all(["ambiguous", "replaced", "oversize", "hardlink", "symlink"].map(async kind => {
    const {directory, file, output, watch} = fixture(t);
    const {result} = watch();
    const notify = listeners.get(directory);
    await sleep(60);
    const other = file("other");
    fs.writeFileSync(other, bytes);
    if (kind === "hardlink") fs.linkSync(other, file());
    else if (kind === "symlink") fs.symlinkSync(other, file());
    else fs.writeFileSync(file(), bytes);
    if (kind === "oversize") fs.truncateSync(file(), 64 * 1024 * 1024 + 1);
    notify("rename", path.basename(file()));
    if (kind === "ambiguous") {
      const another = title + " (1).mp3";
      fs.writeFileSync(file(another), bytes);
      notify("rename", another);
    } else if (kind === "replaced") {
      fs.renameSync(other, file());
      notify("rename", path.basename(file()));
    }
    await assert.rejects(result, /无法确认/);
    assert.equal(listeners.has(directory), false);
    assert.equal(fs.existsSync(output), false);
  }));
});

test("Music cancellation, abort and timeout release observation before later arrivals", async t => {
  const {file, output, watch} = fixture(t);
  const controller = new AbortController();
  const item = watch({signal:controller.signal});
  controller.abort();
  await assert.rejects(item.result, /配乐/);
  const next = watch();
  next.cancel();
  await assert.rejects(next.result, /配乐/);
  await assert.rejects(watch({timeout:25}).result, /60 秒内未收到配乐/);
  fs.writeFileSync(file(), bytes);
  await sleep(700);
  assert.equal(fs.existsSync(output), false);
});

test("musicDownloadName matches NFC exact and numbered MP3/WAV filenames only", () => {
  const mp3 = musicDownloadName(title, "mp3");
  assert.equal(mp3(title + ".mp3"), true);
  assert.equal(mp3(title.normalize("NFD") + " (2).mp3"), true);
  assert.equal(mp3(title + ".wav"), false);
  assert.equal(mp3(title + " (0).mp3"), false);
  assert.equal(mp3(title + " copy.mp3"), false);
  assert.throws(() => musicDownloadName("Song.mp3", "mp3"), /配乐/);
  assert.throws(() => musicDownloadName(title, "flac"), /配乐/);
});

test("Music matches literal punctuation on both desktop adapters without accepting a prefix", async t=>{
  await Promise.all(["清晨的纸船。","清晨，纸船","Morning, boat.","《月下纸舟》"].map(async name=>{
    const {directory,output,file}=fixture(t);
    const item=watchMusicOriginal(name,output,{directory,timeout:4000});
    t.after(item.cancel);
    await sleep(75);
    fs.writeFileSync(file(name.slice(0,-1)+".mp3"),"other");
    fs.writeFileSync(file(name+".mp3"),bytes);
    await item.result;
    assert.deepEqual(fs.readFileSync(output),bytes);
  }));
});

test("Music direct saves are bounded, private, stable and never follow links", t => {
  const {file, output} = fixture(t);
  const refuse = () => assert.throws(() => readDirectMusicOriginal(output),
    err => /无法确认/.test(err.message) && !err.message.includes(output));
  refuse();
  fs.writeFileSync(file(), bytes);
  fs.linkSync(file(), output);
  refuse();
  fs.unlinkSync(output);
  if (process.platform !== "win32") {
    fs.symlinkSync(file(), output);
    refuse();
    fs.unlinkSync(output);
  }
  fs.writeFileSync(output, bytes);
  assert.deepEqual(readDirectMusicOriginal(output), bytes);
  fs.truncateSync(output, 64 * 1024 * 1024 + 1);
  refuse();
  fs.truncateSync(output, 0);
  refuse();
  assert.deepEqual(fs.readFileSync(file()), bytes);
});
