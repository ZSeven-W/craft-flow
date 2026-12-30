import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateAllRepoPacks } from "../scripts/validate-flow-pack.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function fixture(t, editRegistry, editList = text => text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-inventory-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["src/workflows", "src/plaza", "scripts/package-membership.sh"]) {
    fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  }
  const registry = path.join(dir, "src/plaza/registry.json");
  const data = JSON.parse(fs.readFileSync(registry, "utf8"));
  editRegistry(data);
  fs.writeFileSync(registry, JSON.stringify(data));
  const list = path.join(dir, "scripts/package-membership.sh");
  fs.writeFileSync(list, editList(fs.readFileSync(list, "utf8")));
  return validateAllRepoPacks(dir);
}

test("inventory: a bundled community workflow cannot disappear from the catalog", t => {
  const report = fixture(t, reg => { reg.packs = reg.packs.filter(p => p.id !== "ecommerce-studio"); });
  assert.equal(report.ok, false);
  assert.match(report.errors.join("\n"), /ecommerce-studio.*registry/);
});

test("inventory: two existing catalog directories cannot be swapped", t => {
  const report = fixture(t, reg => {
    const a = reg.packs.find(p => p.id === "mini-city-diorama");
    const b = reg.packs.find(p => p.id === "old-photo-revive");
    [a.packDir, b.packDir] = [b.packDir, a.packDir];
  });
  assert.equal(report.ok, false);
  for (const id of ["mini-city-diorama", "old-photo-revive"]) {
    assert.ok(report.errors.some(e => e.includes(id) && e.includes("packDir")));
  }
});

test("inventory: omitting an older script from the shared release list fails validation", t => {
  const file = "dist/workflows/naked-eye-3d/run.py";
  const report = fixture(t, () => {}, text => text.replace(file, ""));
  assert.equal(report.ok, false);
  assert.ok(report.errors.some(e => e.includes(file)));
});
