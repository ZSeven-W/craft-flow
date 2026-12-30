// Offline contract tests executing the real settings-header, plugin-update, and i18n modules.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const uiDir = fileURLToPath(new URL("../src/ui", import.meta.url));
const appHtmlPath = fileURLToPath(new URL("../dist/app.html", import.meta.url));
const stylesPath = fileURLToPath(new URL("../src/ui/styles.css", import.meta.url));
const stylesSource = fs.readFileSync(stylesPath, "utf8");

const bundle = buildSync({
  stdin: {
    contents: [
      'export { renderSettingsHeaderControls, bindSettingsHeaderControls, openSettingsModalState, applySettingsModalScroll } from "./settings-header";',
      'export { updatePanel } from "./plugin-update";',
      'export { initLocale, t } from "./i18n";',
    ].join("\n"),
    resolveDir: uiDir,
  },
  bundle: true,
  globalName: "ui",
  format: "iife",
  write: false,
}).outputFiles[0].text;

const GEAR_ICON = '<svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13"></svg>';
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function loadModules(locale = "en", doc = { getElementById: () => null }) {
  const mod = runInNewContext(bundle + "\nui", { document: doc });
  mod.initLocale(locale);
  return mod;
}

test("renderSettingsHeaderControls renders both buttons across apiReady states and locales", () => {
  for (const locale of ["en", "zh"]) {
    const mod = loadModules(locale);
    const settingsLabel = locale === "en" ? "Settings" : "设置";

    for (const scenario of [
      { apiReady: false, effectiveAuthMode: "api_key", source: "", expectedLabel: "API", expectDot: false },
      { apiReady: true, effectiveAuthMode: "api_key", source: "env", expectedLabel: "API", expectDot: true },
      { apiReady: true, effectiveAuthMode: "vertex_adc", source: "gcloud", expectedLabel: "Vertex AI", expectDot: true },
    ]) {
      const html = mod.renderSettingsHeaderControls({
        apiReady: scenario.apiReady,
        effectiveAuthMode: scenario.effectiveAuthMode,
        source: scenario.source,
        updateBadge: "",
        settingsIcon: GEAR_ICON,
        esc,
        t: mod.t,
      });

      const settingsBtn = html.match(/<button[^>]*id="btn-studio-settings"[\s\S]*?<\/button>/)?.[0];
      const apiBtn = html.match(/<button[^>]*id="btn-api-settings"[\s\S]*?<\/button>/)?.[0];
      assert.ok(settingsBtn, `Missing #btn-studio-settings (${locale})`);
      assert.ok(apiBtn, `Missing #btn-api-settings (${locale})`);

      const expectedSettingsTitle =
        locale === "en" ? "Settings, updates &amp; diagnostics" : "设置、更新与本机诊断";
      const expectedApiTitle = scenario.apiReady
        ? (locale === "en" ? "AI generation settings" : "生成服务设置") +
          (scenario.source ? ` · ${scenario.source}` : "")
        : locale === "en"
          ? "Optional API settings. Google Flow works without these."
          : "可选的 API 设置。使用 Google Flow 时可跳过。";

      // Accessible button semantics: no overriding aria-label (preserves WCAG 2.5.3 + live badge announcement).
      assert.match(settingsBtn, /type="button"/);
      assert.doesNotMatch(settingsBtn, /aria-label=/);
      assert.ok(
        settingsBtn.includes(`title="${expectedSettingsTitle}"`) ||
          settingsBtn.includes(`title="${expectedSettingsTitle.replaceAll("&amp;", "&")}"`),
        `Unexpected #btn-studio-settings title in ${locale}`
      );
      assert.match(settingsBtn, /aria-hidden="true"/);
      assert.match(settingsBtn, new RegExp(`<span>${settingsLabel}</span>`));
      assert.equal((settingsBtn.match(/id="cf-update-badge"/g) || []).length, 1);
      assert.doesNotMatch(settingsBtn, /cf-settings-label/);

      assert.match(apiBtn, /type="button"/);
      assert.doesNotMatch(apiBtn, /aria-label=/);
      assert.ok(
        apiBtn.includes(`title="${expectedApiTitle}"`),
        `Expected #btn-api-settings title "${expectedApiTitle}", got: ${apiBtn}`
      );
      assert.match(apiBtn, new RegExp(`<span>${scenario.expectedLabel}</span>`));
      assert.doesNotMatch(apiBtn, /id="cf-update-badge"/);
      assert.equal(apiBtn.includes("cf-dot-status is-ready"), scenario.expectDot);

      // Single #cf-update-badge in the entire rendered header fragment.
      assert.equal((html.match(/id="cf-update-badge"/g) || []).length, 1);
    }
  }
});

test("updatePanel dynamically updates #cf-update-badge and #cf-update", async () => {
  const badgeEl = { textContent: "" };
  const panelEl = { innerHTML: "", onchange: null, onclick: null };
  const doc = {
    getElementById(id) {
      if (id === "cf-update-badge") return badgeEl;
      if (id === "cf-update") return panelEl;
      return null;
    },
  };
  const mod = loadModules("en", doc);
  let nextResult = {
    state: "available",
    current: "0.5.10",
    version: "0.5.11",
    channel: "preview",
    size: 1024,
    id: "offer-1",
  };
  const panel = mod.updatePanel("0.5.10", esc, async () => nextResult, async () => true);

  assert.equal(panel.badge(), "");
  await panel.auto();
  assert.equal(badgeEl.textContent, "Update");
  assert.match(panelEl.innerHTML, /0\.5\.11/);

  nextResult = { state: "current", current: "0.5.10", channel: "preview" };
  await panel.auto();
  assert.equal(badgeEl.textContent, "");
  assert.match(panelEl.innerHTML, /Up to date/);
});

test("bindSettingsHeaderControls and applySettingsModalScroll handle one-shot API deep-link", () => {
  const listeners = new Map();
  const scrolled = [];
  const doc = {
    getElementById(id) {
      if (id === "cf-settings-api") {
        return { scrollIntoView: (opts) => scrolled.push({ ...opts }) };
      }
      return {
        addEventListener: (type, fn) => {
          if (type === "click") listeners.set(id, fn);
        },
      };
    },
  };
  const mod = loadModules("en", doc);
  let activeModal = null;

  mod.bindSettingsHeaderControls({
    doc,
    openSettings: (section) => {
      activeModal = section ? { kind: "settings", section } : { kind: "settings" };
    },
  });

  // #btn-studio-settings opens top of Settings modal (no section, no scroll).
  listeners.get("btn-studio-settings")();
  assert.deepEqual({ ...activeModal }, { kind: "settings" });
  assert.equal(mod.applySettingsModalScroll(activeModal, doc), false);
  assert.equal(scrolled.length, 0);

  // #btn-api-settings opens Settings modal and scrolls #cf-settings-api ONCE with block: "start".
  listeners.get("btn-api-settings")();
  assert.deepEqual({ ...activeModal }, { kind: "settings", section: "api" });
  assert.equal(mod.applySettingsModalScroll(activeModal, doc), true);
  assert.deepEqual(scrolled, [{ block: "start" }]);
  assert.equal("section" in activeModal, false);

  // Subsequent re-render must NOT scroll again.
  assert.equal(mod.applySettingsModalScroll(activeModal, doc), false);
  assert.equal(scrolled.length, 1);
});

test("openSettingsModalState preserves API deep link when project picker is open and click bubbles", () => {
  const listeners = new Map();
  const scrolled = [];
  let currentApiEl = null;
  let projectMenuOpen = true;
  let activeModal = null;
  let renderCount = 0;
  let renderModalCount = 0;
  let bindModalEventsCount = 0;

  const doc = {
    getElementById(id) {
      if (id === "cf-settings-api") return currentApiEl;
      return {
        addEventListener: (type, fn) => {
          if (type === "click") listeners.set(id, fn);
        },
      };
    },
  };
  const mod = loadModules("en", doc);

  function renderModal() {
    renderModalCount += 1;
    // Mirror real app.ts: each renderModal() mounts a fresh #cf-settings-api element and invokes applySettingsModalScroll.
    currentApiEl =
      activeModal?.kind === "settings"
        ? {
            scrolled: [],
            scrollIntoView(opts) {
              this.scrolled.push({ ...opts });
              scrolled.push({ ...opts });
            },
          }
        : null;
    mod.applySettingsModalScroll(activeModal, doc);
  }
  function bindModalEvents() {
    bindModalEventsCount += 1;
  }
  function render() {
    renderCount += 1;
    renderModal();
    bindModalEvents();
  }
  function openSettings(section) {
    mod.openSettingsModalState({
      section,
      projectMenuOpen,
      setProjectMenuOpen: (open) => {
        projectMenuOpen = open;
      },
      setModal: (modal) => {
        activeModal = modal;
      },
      render,
      renderModal,
      bindModalEvents,
    });
  }
  function simulateHeaderClick(id) {
    listeners.get(id)();
    // Simulated window bubble listener from app.ts (outside .cf-project-picker).
    if (projectMenuOpen) {
      projectMenuOpen = false;
      render();
    }
  }

  mod.bindSettingsHeaderControls({ doc, openSettings });

  // #btn-api-settings with open project picker: closes picker in a single render,
  // bubble listener does not trigger a second render, and the final mounted #cf-settings-api scrolls once.
  const bindBeforeOpenApi = bindModalEventsCount;
  simulateHeaderClick("btn-api-settings");
  assert.equal(projectMenuOpen, false);
  assert.equal(renderCount, 1);
  assert.equal(bindModalEventsCount, bindBeforeOpenApi + 1);
  assert.deepEqual(currentApiEl.scrolled, [{ block: "start" }]);
  assert.deepEqual(scrolled, [{ block: "start" }]);
  assert.equal("section" in activeModal, false);

  // Subsequent unrelated render replaces #cf-settings-api and must NOT re-scroll.
  render();
  assert.equal(renderCount, 2);
  assert.deepEqual(currentApiEl.scrolled, []);
  assert.equal(scrolled.length, 1);

  // #btn-studio-settings with open project picker: closes picker cleanly, no scroll.
  projectMenuOpen = true;
  activeModal = null;
  currentApiEl = null;
  simulateHeaderClick("btn-studio-settings");
  assert.equal(projectMenuOpen, false);
  assert.equal(renderCount, 3);
  assert.deepEqual({ ...activeModal }, { kind: "settings" });
  assert.deepEqual(currentApiEl.scrolled, []);
  assert.equal(scrolled.length, 1);

  // If #cf-settings-api is not mounted yet, applySettingsModalScroll returns false and preserves modal.section.
  const pendingModal = { kind: "settings", section: "api" };
  currentApiEl = null;
  assert.equal(mod.applySettingsModalScroll(pendingModal, doc), false);
  assert.equal(pendingModal.section, "api");
  assert.equal(scrolled.length, 1);

  // Once #cf-settings-api mounts, applySettingsModalScroll scrolls once and consumes modal.section.
  currentApiEl = {
    scrolled: [],
    scrollIntoView(opts) {
      this.scrolled.push({ ...opts });
      scrolled.push({ ...opts });
    },
  };
  assert.equal(mod.applySettingsModalScroll(pendingModal, doc), true);
  assert.deepEqual(currentApiEl.scrolled, [{ block: "start" }]);
  assert.deepEqual(scrolled, [{ block: "start" }, { block: "start" }]);
  assert.equal("section" in pendingModal, false);

  // With projectMenuOpen = false, openSettingsModalState calls renderModal() then bindModalEvents() directly (no full render()).
  projectMenuOpen = false;
  activeModal = null;
  currentApiEl = null;
  const rendersBeforeClosed = renderCount;
  const renderModalsBeforeClosed = renderModalCount;
  const bindsBeforeClosed = bindModalEventsCount;
  const scrollsBeforeClosed = scrolled.length;
  simulateHeaderClick("btn-api-settings");
  assert.equal(renderCount, rendersBeforeClosed);
  assert.equal(renderModalCount, renderModalsBeforeClosed + 1);
  assert.equal(bindModalEventsCount, bindsBeforeClosed + 1);
  assert.deepEqual(currentApiEl.scrolled, [{ block: "start" }]);
  assert.equal(scrolled.length, scrollsBeforeClosed + 1);
  assert.equal("section" in activeModal, false);
});

test("built dist/app.html contains single #cf-update-badge and responsive 680px wrap rule", () => {
  assert.match(stylesSource, /\.cf-settings-btn\s*\{/);
  assert.match(stylesSource, /#cf-settings-api\s*\{[^}]*scroll-margin-top:\s*12px;/);
  assert.match(stylesSource, /@media\s*\(max-width:\s*680px\)/);
  // Above the narrow layout, a long update badge, Vertex and host actions
  // must wrap before the project picker and drawer toggles are obscured.
  const wide = stylesSource.split("@media (min-width: 681px)")[1]?.split("@media")[0] || "";
  assert.match(wide, /\.cf-header-left\s*\{[^}]*flex:\s*none/);
  assert.match(wide, /\.cf-header-actions\s*\{[^}]*flex:\s*0 1 auto;[^}]*flex-wrap:\s*wrap/);
  assert.doesNotMatch(stylesSource, /\.cf-settings-label/);

  const built = fs.readFileSync(appHtmlPath, "utf8");
  assert.equal((built.match(/id="cf-update-badge"/g) || []).length, 1);
  assert.equal((built.match(/id="btn-studio-settings"/g) || []).length, 1);
  assert.equal((built.match(/id="btn-api-settings"/g) || []).length, 1);
});
