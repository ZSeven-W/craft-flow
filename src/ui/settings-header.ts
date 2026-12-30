export type SettingsModalSection = "api";

export interface SettingsHeaderOptions {
  apiReady: boolean;
  effectiveAuthMode?: string;
  source?: string;
  updateBadge: string;
  settingsIcon: string;
  esc: (s: string) => string;
  t: (zh: string, en: string) => string;
}

export function renderSettingsHeaderControls(opts: SettingsHeaderOptions): string {
  const { apiReady, effectiveAuthMode, source, updateBadge, settingsIcon, esc, t } = opts;
  const apiTitle = apiReady
    ? t("生成服务设置", "AI generation settings") + (source ? " · " + esc(source) : "")
    : t("可选的 API 设置。使用 Google Flow 时可跳过。", "Optional API settings. Google Flow works without these.");
  const apiLabel = apiReady && effectiveAuthMode === "vertex_adc" ? "Vertex AI" : "API";

  return `
        <button type="button" class="cf-api-pill cf-settings-btn" id="btn-studio-settings" title="${t("设置、更新与本机诊断", "Settings, updates & diagnostics")}">
          ${settingsIcon}
          <span>${t("设置", "Settings")}</span>
          <span id="cf-update-badge">${updateBadge}</span>
        </button>
        <button type="button" class="cf-api-pill" id="btn-api-settings" title="${apiTitle}">
          ${apiReady ? '<span class="cf-dot-status is-ready"></span>' : ""}
          <span>${apiLabel}</span>
        </button>`;
}

export function bindSettingsHeaderControls(opts: {
  doc: Pick<Document, "getElementById">;
  openSettings: (section?: SettingsModalSection) => void;
}): void {
  opts.doc.getElementById("btn-studio-settings")?.addEventListener("click", () => {
    opts.openSettings();
  });
  opts.doc.getElementById("btn-api-settings")?.addEventListener("click", () => {
    opts.openSettings("api");
  });
}

export function openSettingsModalState(opts: {
  section?: SettingsModalSection;
  projectMenuOpen: boolean;
  setProjectMenuOpen: (open: boolean) => void;
  setModal: (modal: { kind: "settings"; section?: SettingsModalSection }) => void;
  render: () => void;
  renderModal: () => void;
  bindModalEvents: () => void;
}): void {
  opts.setModal(opts.section ? { kind: "settings", section: opts.section } : { kind: "settings" });
  if (opts.projectMenuOpen) {
    opts.setProjectMenuOpen(false);
    opts.render();
    return;
  }
  opts.renderModal();
  opts.bindModalEvents();
}

export function applySettingsModalScroll(
  modal: { kind: string; section?: SettingsModalSection } | null | undefined,
  doc: Pick<Document, "getElementById">
): boolean {
  if (modal?.kind === "settings" && modal.section === "api") {
    const target = doc.getElementById("cf-settings-api");
    if (!target) return false;
    delete modal.section;
    target.scrollIntoView({ block: "start" });
    return true;
  }
  return false;
}
