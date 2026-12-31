/**
 * Open Workflow Ecosystem ("Flow Packs") & Workflow Plaza UI Panel.
 * Dual-Tab Workbench:
 *  - Tab 1: "My Flows" (Installed Flow Packs, dynamic form, SHA-256 trust gate, live output & handoff)
 *  - Tab 2: "Workflow Plaza" (Curated Plaza catalog, category filter, source audit modal, 1-click install/uninstall, GitHub/local import)
 */

import { bindRecipeEvents, renderRecipeDrawer, communityUrl } from "./flow-share";
import { bindPlazaPreviews, renderPlazaPreview } from "./plaza-previews";
import { bindFlagship, flagshipFields, flagshipId, isFlagshipCard, isLocalFlagshipReuse, renderFlagship, runFlagship } from "./flagship-flows";
import type { PanelHost } from "./studio-panels";
import {
  t,
  isEn,
  pickPackTitle,
  pickPackDesc,
  pickPackUseCase,
  pickPackTags,
  pickCatLabel,
} from "../i18n";

function resolveWorkflowDesc(w: any, plazaPacks: any[]): string {
  if (!w) return "";
  if (w.enDescription) return pickPackDesc(w);
  const match = plazaPacks.find((p) => p.id === w.id);
  return pickPackDesc(match?.enDescription ? { ...w, enDescription: match.enDescription } : w);
}

function getDraftValues(state: any, pack: any): Record<string, any> {
  if (!state.workflowInputs) state.workflowInputs = Object.create(null);
  if (!Object.prototype.hasOwnProperty.call(state.workflowInputs, pack.id)) {
    const isExternal = pack.source && pack.source !== "builtin";
    const init: Record<string, any> = Object.create(null);
    for (const f of pack.inputs || []) {
      // SECURITY: Never prefill manifest default path for external pack image inputs!
      if (isExternal && f.type === "image") {
        init[f.id] = "";
      } else if (f.default !== undefined) {
        init[f.id] = f.default;
      } else {
        init[f.id] = f.type === "boolean" ? (f.required ? undefined : false) : f.type === "number" ? (f.required ? "" : f.min ?? 1) : "";
      }
    }
    Object.defineProperty(state.workflowInputs, pack.id, { value: init, enumerable: true, configurable: true, writable: true });
  }
  return state.workflowInputs[pack.id];
}

function sourceLabel(src: string): string {
  if (src === "builtin") return t("官方内置", "Official");
  if (src === "workspace") return t("工作区", "Workspace");
  return t("个人扩展", "User Pack");
}

export function renderFlowsView(host: PanelHost): string {
  const { state, esc, icons } = host;
  const workflows: any[] = state.workflows || [];
  const plaza = state.plaza || {
    categories: [{ id: "all", label: t("全部", "All"), enLabel: "All" }],
    packs: [],
  };
  const plazaPacks: any[] = plaza.packs || [];
  const activeTab = state.flowsTab === "plaza" ? "plaza" : "installed";
  const activePack = workflows.find(w => w.id === state.selectedWorkflowId) || workflows[0];
  const importOpen = state.recipeDraft?.from === "import";
  const drawer = renderRecipeDrawer(host, activePack);

  const topHeader = `
    <div class="cf-plaza-header">
      <div class="cf-plaza-nav-row">
        <div class="cf-plaza-nav-left">
          <h3 class="cf-plaza-heading">${t("工作流", "Workflows")}</h3>
          <div class="cf-seg">
            <button class="cf-seg-btn ${activeTab === "installed" ? "is-active" : ""}" id="btn-flows-tab-installed">${t(
              `我的 (${workflows.length})`,
              `My Flows (${workflows.length})`
            )}</button>
            <button class="cf-seg-btn ${activeTab === "plaza" ? "is-active" : ""}" id="btn-flows-tab-plaza">${t(
              `广场 (${plazaPacks.length})`,
              `Plaza (${plazaPacks.length})`
            )}</button>
          </div>
        </div>
        <div class="cf-plaza-nav-actions">
          ${
            activeTab === "plaza"
              ? `<button class="cf-btn cf-btn-ghost ${importOpen ? "is-active" : ""}" id="btn-plaza-toggle-import" style="height:28px;font-size:11.5px;">${t(
                  "导入",
                  "Import"
                )}</button>`
              : ""
          }
          ${activeTab === "installed" ? `<button class="cf-btn cf-btn-ghost" id="btn-wf-refresh">${t("刷新", "Refresh")}</button>` : ""}
          <button class="cf-btn cf-btn-ghost" id="btn-wf-save-as">${t("保存为工作流", "Save as workflow")}</button>
          <button class="cf-btn cf-btn-primary" id="btn-wf-open-create" style="height:28px;font-size:11.5px;">${icons.plus} ${t("新建", "New")}</button>
        </div>
      </div>
      ${drawer || (activeTab === "installed" ? renderInstalledShelf(host, workflows) : renderPlazaToolbar(host, plaza))}
    </div>
  `;

  const createDrawer = state.showCreateWorkflow ? renderCreateDrawer(host) : "";
  const body = drawer ? "" :
    activeTab === "plaza"
      ? `<div id="cf-plaza-grid-wrap">${renderPlazaGrid(host, plazaPacks)}</div>`
      : renderInstalledRunner(host, workflows);

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        ${topHeader}
        ${createDrawer}
        ${body}
      </div>
    </div>
  `;
}

function renderAuthorChip(esc: (s: any) => string, item: any): string {
  const author = String(item?.author || "Official");
  const url = typeof item?.authorUrl === "string" && /^https:\/\//i.test(item.authorUrl) ? item.authorUrl : "";
  if (url) {
    return `<button type="button" class="cf-author-link" data-ext-url="${esc(url)}" title="${esc(url)}">${esc(author)} ↗</button>`;
  }
  return `<span>${esc(author)}</span>`;
}

function renderKeylessBadge(item: any, compact = false): string {
  if (flagshipId(item) || isFlagshipCard(item)) {
    return `<span class="cf-keyless-pill mono">${t("本地免 Key · AI 付费", "Local free · Paid AI")}</span>`;
  }
  if (!item?.noApiKey) return "";
  return `<span class="cf-keyless-pill mono" title="${t(
    "工作流无需 API Key。另行生成素材可能消耗积分。",
    "No API key required. Generating source assets separately may use credits."
  )}">${compact ? t("免 Key", "No Key") : t("免 Key", "No API Key")}</span>`;
}

function renderCommunityBadge(item: any): string {
  if (!item?.community && item?.origin !== "community") return "";
  return `<span class="cf-community-pill mono">${t("社区", "Community")}</span>`;
}

function renderPlazaFooterCta(esc: (s: any) => string): string {
  return `
    <div class="cf-plaza-footer-cta">
      <div class="cf-plaza-footer-copy">
        <span class="cf-plaza-footer-title">${t("开放社区广场", "Open Community Plaza")}</span>
        <span class="cf-plaza-footer-sub">${t(
          "选择工作流并预览，准备好草稿后再到 GitHub 提交。",
          "Choose and preview a workflow, then prepare a draft to submit on GitHub."
        )}</span>
      </div>
      <div class="cf-plaza-footer-actions">
        <button type="button" class="cf-btn cf-btn-ghost" data-ext-url="${esc(communityUrl + "/blob/main/CONTRIBUTING.md")}" style="height:28px;font-size:11.5px;">${t(
          "投稿指南",
          "Author Guide"
        )}</button>
        <button type="button" class="cf-btn" data-start-submission="local" style="height:28px;font-size:11.5px;">${t(
          "准备投稿 →",
          "Prepare submission →"
        )}</button>
      </div>
    </div>
  `;
}

function renderInstalledShelf(host: PanelHost, workflows: any[]): string {
  const { state, esc } = host;
  const plazaPacks: any[] = state.plaza?.packs || [];
  const selectedId =
    state.selectedWorkflowId && workflows.some((w) => w.id === state.selectedWorkflowId)
      ? state.selectedWorkflowId
      : workflows[0]?.id || null;

  const packCards = workflows
    .map((w) => {
      const isSel = w.id === selectedId;
      const statusMeta = w.noApiKey || flagshipId(w)
        ? renderKeylessBadge(w, true)
        : `<span class="cf-flow-meta-txt mono">${esc(w.runtime === "script" ? "L2" : "L1")} · ${esc(sourceLabel(w.source))}</span>`;
      return `
        <div class="cf-flow-card ${isSel ? "is-active" : ""}" data-wf-select="${esc(w.id)}">
          <div class="cf-flow-card-top">
            <div class="cf-flow-card-id">
              <span class="cf-flow-badge mono">${esc(w.badge || "FLOW")}</span>
              <strong class="cf-flow-card-title">${esc(pickPackTitle(w))}</strong>
            </div>
            <button
              class="cf-chip ${w.pinned ? "is-active" : ""}"
              data-wf-pin="${esc(w.id)}"
              data-wf-pinned="${w.pinned ? "1" : "0"}"
              style="height:20px;padding:0 7px;font-size:10px;flex-shrink:0;"
              title="${esc(w.pinned ? t("取消钉选左侧栏", "Unpin from left rail") : t("钉选到左侧主轨", "Pin to left rail"))}"
            >${w.pinned ? t("已钉选", "Pinned") : t("钉选", "Pin")}</button>
          </div>
          <div class="cf-flow-card-desc">${esc(resolveWorkflowDesc(w, plazaPacks) || pickPackTitle(w))}</div>
          <div class="cf-flow-card-meta">
            ${statusMeta}
            ${w.noApiKey ? `<span class="cf-flow-meta-txt mono">${esc(sourceLabel(w.source))}</span>` : ""}
            ${renderCommunityBadge(w)}
            ${!w.trusted ? `<span class="cf-layer-badge mono" style="color:var(--cf-amber);border-color:rgba(227,160,72,0.45);">${t("待审阅", "Audit")}</span>` : ""}
            ${!w.valid ? `<span class="cf-layer-badge mono" style="color:var(--cf-accent);">${t("异常", "Invalid")}</span>` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  return `<div class="cf-flow-shelf">${packCards}</div>`;
}

function renderPlazaToolbar(host: PanelHost, plaza: any): string {
  const { state, esc } = host;
  const cat = state.plazaCategory || "all";
  const categories = [...(plaza.categories || [{ id: "all", label: "全部", enLabel: "All" }])];
  if (!categories.some(c => c.id === "community")) {
    categories.splice(1, 0, { id: "community", label: "社区", enLabel: "Community" });
  }
  const status = plaza.communityStatus;
  const updated = status?.updatedAt ? new Date(status.updatedAt) : null;
  const time = updated && Number.isFinite(updated.getTime()) ? updated.toLocaleString(isEn() ? "en" : "zh-CN") : "";
  const message = state.refreshingCommunity ? t("正在读取社区目录…", "Getting community workflows…")
    : status?.state === "error" ? (time ? t("刷新失败，仍显示上次缓存", "Refresh failed. Showing the cached catalog") : t("社区暂时不可用，仍可使用本地工作流。", "Community unavailable. Local workflows are still available."))
    : status?.state === "fresh" ? t("社区已更新", "Community updated")
    : status?.state === "cached" ? t("社区缓存", "Cached community catalog")
    : t("刷新后可查看 GitHub 社区工作流。", "Refresh to see community workflows from GitHub.");
  return `
    <div class="cf-community-row">
      <span id="cf-community-status" role="status" class="${status?.state === "error" ? "cf-recipe-warn" : ""}">${esc(message)}${!state.refreshingCommunity && time ? " · " + esc(time) : ""}</span>
      <button type="button" class="cf-btn cf-btn-ghost" id="btn-plaza-refresh-community" ${state.refreshingCommunity ? "disabled" : ""}>${t("刷新社区", "Refresh community")}</button>
    </div>
    <div class="cf-plaza-filter-row">
      <div class="cf-chip-row cf-plaza-cats">
        ${categories
          .map(
            (c: any) =>
              `<button class="cf-chip ${cat === c.id ? "is-active" : ""}" data-plaza-cat="${esc(c.id)}">${esc(
                c.id === "all" ? t("全部", "All") : pickCatLabel(c)
              )}</button>`
          )
          .join("")}
      </div>
      <input
        id="inp-plaza-search"
        class="cf-input cf-plaza-search"
        placeholder="${esc(t("搜索工作流…", "Search workflows…"))}"
        value="${esc(state.plazaSearch || "")}"
      />
    </div>
  `;
}

function renderPlazaCard(host: PanelHost, p: any, spotlight = false): string {
  const { esc, icons } = host;
  const title = pickPackTitle(p);
  const desc = pickPackDesc(p);
  const useCase = pickPackUseCase(p);
  const keywords = pickPackTags(p).slice(0, 2);
  const authorHtml = renderAuthorChip(esc, p);
  const community = p.origin === "community";
  const digestAttr = community ? ` data-community-sha256="${esc(p.sha256 || "")}"` : "";
  const canUpdate = community && p.updateAvailable;
  const conflict = community && p.localConflict;
  const statusPill = community ? renderCommunityBadge(p) : p.noApiKey || isFlagshipCard(p)
    ? renderKeylessBadge(p, true)
    : p.community
    ? renderCommunityBadge(p)
    : p.runtime === "script" && !p.builtin
    ? `<span class="cf-plaza-quiet-pill mono">${t("L2 需审阅", "L2 Audit")}</span>`
    : "";

  const version = canUpdate && p.installedVersion ? `v${p.installedVersion} → v${p.version}` : `v${p.version}`;
  const metaParts = [authorHtml, ...(community ? [`<span class="mono">${esc(version)}</span>`, renderKeylessBadge(p, true)] : []), ...keywords.map((k: string) => `<span>${esc(k)}</span>`)];

  return `
    <article class="cf-plaza-card ${spotlight ? "is-spotlight" : ""} ${p.installed ? "is-installed" : ""}" ${
      community ? `data-community-state="${conflict ? "conflict" : canUpdate ? "update" : p.installed ? "installed" : "available"}"` : ""
    } ${
      useCase ? `title="${esc(useCase)}"` : ""
    }>
      ${renderPlazaPreview(p)}
      <div class="cf-plaza-card-head">
        <div class="cf-plaza-card-title-wrap">
          <span class="cf-flow-badge mono">${esc(p.badge || "FLOW")}</span>
          <h4 class="cf-plaza-card-title">${esc(title)}</h4>
        </div>
        ${statusPill}
      </div>

      <p class="cf-plaza-desc">${esc(desc)}</p>

      <div class="cf-plaza-meta">
        ${metaParts.join('<span class="cf-meta-dot" aria-hidden="true">·</span>')}
      </div>

      ${conflict ? `<span class="cf-recipe-warn">${t("本地存在同名或已修改的工作流，已阻止覆盖。", "A local copy has the same ID or was edited. Overwrite blocked.")}</span>` : ""}
      <div class="cf-plaza-foot">
        <button type="button" class="cf-plaza-src-btn" data-wf-inspect="${esc(p.id)}"${digestAttr}>${canUpdate ? t("查看新版源码", "New source") : t("查看源码", "Source")}</button>
        <div class="cf-plaza-foot-right">
          ${
            conflict ? "" : canUpdate ? `<button type="button" class="cf-btn cf-btn-primary cf-plaza-install-btn" data-plaza-install="${esc(p.id)}"${digestAttr}>${t("升级", "Update")}</button>`
              : p.installed
              ? `
                ${p.canUninstall ? `<button type="button" class="cf-icon-btn" data-plaza-uninstall="${esc(p.id)}" title="${esc(t("从本机卸载", "Uninstall"))}">${icons.trash}</button>` : ""}
                <button type="button" class="cf-btn cf-plaza-open-btn" data-plaza-open="${esc(p.id)}">${t("去运行 →", "Open →")}</button>
              `
              : `<button type="button" class="cf-btn cf-btn-primary cf-plaza-install-btn" data-plaza-install="${esc(p.id)}"${digestAttr}>${icons.plus} ${t("安装", "Install")}</button>`
          }
        </div>
      </div>
    </article>
  `;
}

function renderPlazaGrid(host: PanelHost, packs: any[]): string {
  const { state, esc } = host;
  const cat = state.plazaCategory || "all";
  const q = (state.plazaSearch || "").trim().toLowerCase();

  const filtered = packs.filter((p) => {
    if (cat === "community") {
      if (p.origin !== "community") return false;
    } else if (cat === "keyless") {
      if (!p.noApiKey && !isFlagshipCard(p)) return false;
    } else if (cat !== "all" && p.category !== cat) {
      return false;
    }
    if (!q) return true;
    const hay = [
      p.id,
      p.name,
      p.zhName,
      p.author,
      p.description,
      p.enDescription,
      p.useCase,
      p.enUseCase,
      ...(Array.isArray(p.tags) ? p.tags : []),
      ...(Array.isArray(p.enTags) ? p.enTags : []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    return `
      <div class="cf-card cf-plaza-empty">${t(
        "没有匹配的工作流，试试切换分类或清空搜索词。",
        "No matching workflows found. Try another category or clear your search."
      )}</div>
      ${renderPlazaFooterCta(esc)}
    `;
  }

  // Editorial two-tier gallery when browsing "All" with no active search query
  if (cat === "all" && !q) {
    const featured = filtered.filter(isFlagshipCard);
    const keylessPacks = filtered.filter((p) => !isFlagshipCard(p) && p.noApiKey === true);
    const otherPacks = filtered.filter((p) => !isFlagshipCard(p) && !p.noApiKey);
    const sections: string[] = [];

    if (featured.length) {
      sections.push(`
        <section class="cf-plaza-section">
          <div class="cf-plaza-section-head">
            <span class="cf-plaza-section-title">${t("精选制作工具", "Featured workflows")}</span>
            <span class="cf-plaza-section-count mono">${featured.length}</span>
          </div>
          <div class="cf-plaza-grid cf-flagship-grid">
            ${featured.map((p) => renderPlazaCard(host, p, true)).join("")}
          </div>
        </section>
      `);
    }

    if (keylessPacks.length) {
      sections.push(`
        <section class="cf-plaza-section">
          <div class="cf-plaza-section-head">
            <span class="cf-plaza-section-title">${t("免 Key 工作流", "No API key required")}</span>
            <span class="cf-plaza-section-count mono">${keylessPacks.length}</span>
          </div>
          <div class="cf-plaza-grid cf-plaza-grid-spotlight">
            ${keylessPacks.map((p) => renderPlazaCard(host, p, true)).join("")}
          </div>
        </section>
      `);
    }

    if (otherPacks.length) {
      sections.push(`
        <section class="cf-plaza-section">
          <div class="cf-plaza-section-head">
            <span class="cf-plaza-section-title">${t("更多工作流", "More Workflows")}</span>
            <span class="cf-plaza-section-count mono">${otherPacks.length}</span>
          </div>
          <div class="cf-plaza-grid">
            ${otherPacks.map((p) => renderPlazaCard(host, p, false)).join("")}
          </div>
        </section>
      `);
    }

    return `<div class="cf-plaza-sections">${sections.join("")}${renderPlazaFooterCta(esc)}</div>`;
  }

  const gridClass = filtered.length <= 2 ? "cf-plaza-grid cf-plaza-grid-spotlight" : "cf-plaza-grid";
  return `
    <div class="cf-plaza-sections">
      <div class="${gridClass}">${filtered.map((p) => renderPlazaCard(host, p, cat === "keyless")).join("")}</div>
      ${renderPlazaFooterCta(esc)}
    </div>
  `;
}

function renderCreateDrawer(host: PanelHost): string {
  const { state, esc, icons } = host;
  return `
    <div class="cf-card" style="border-color:rgba(232,84,50,0.45);">
      <div class="cf-card-head">
        <div>
          <h4 class="cf-card-title" style="font-size:13px;">${t(
            "创建自定义 Flow Pack（保存到 ~/.craft-flow/workflows/）",
            "Create Custom Flow Pack (saved to ~/.craft-flow/workflows/)"
          )}</h4>
          <p class="cf-card-sub">${t(
            "也可直接在 Antigravity 对话里说「帮我给 Craft Flow 建一个 XXX 工作流」，由 Agent 写好完整步骤或脚本并自动热加载。",
            'Or ask in Antigravity chat: "Create a Craft Flow workflow for ..." — the agent writes the steps or script and hot-reloads it.'
          )}</p>
        </div>
        <button class="cf-icon-btn" id="btn-wf-close-create">${icons.close}</button>
      </div>
      <div class="cf-wf-create-grid">
        <label class="cf-field">
          <span class="cf-field-label">${t("英文 ID (slug)", "Pack ID (slug)")}</span>
          <input id="inp-new-wf-id" class="cf-input mono" placeholder="my-polaroid-3d" value="${esc(state.newWfId || "")}" />
        </label>
        <label class="cf-field">
          <span class="cf-field-label">${t("中文显示名称", "Display Name")}</span>
          <input id="inp-new-wf-name" class="cf-input" placeholder="${esc(t("复古拍立得相框", "Retro Polaroid Frame"))}" value="${esc(state.newWfName || "")}" />
        </label>
        <label class="cf-field">
          <span class="cf-field-label">${t("角标 Badge", "Badge")}</span>
          <input id="inp-new-wf-badge" class="cf-input mono" placeholder="FLOW" value="${esc(state.newWfBadge || "FLOW")}" />
        </label>
        <label class="cf-field">
          <span class="cf-field-label">${t("运行级别", "Runtime Level")}</span>
          <select id="sel-new-wf-rt" class="cf-select" style="height:30px;">
            <option value="declarative" ${(state.newWfRuntime || "declarative") === "declarative" ? "selected" : ""}>${t("L1 纯声明式 JSON", "L1 Declarative JSON")}</option>
            <option value="script" ${state.newWfRuntime === "script" ? "selected" : ""}>${t("L2 Python 脚本", "L2 Python Script")}</option>
          </select>
        </label>
      </div>
      <div class="cf-prompt-row">
        <input id="inp-new-wf-desc" class="cf-input" placeholder="${esc(t("一句话描述工作流用途…", "One-line workflow description…"))}" value="${esc(state.newWfDesc || "")}" />
        <button class="cf-btn cf-btn-primary" id="btn-wf-do-create" style="height:30px;padding:0 14px;">${icons.plus} ${t("创建并钉选", "Create & Pin")}</button>
      </div>
    </div>
  `;
}

// Source choice is local to the current project. Never carry a paid path across modes.
function popoutSource(state: any, pack: any) {
  if (pack.builtinPreset !== "naked-eye-3d" && (pack.source !== "builtin" || pack.id !== "naked-eye-3d")) return null;
  const id = state.project?.id || "";
  if (state.popoutDraft?.id !== id || state.popoutDraft.packId !== pack.id) {
    const hasLayers = state.project?.layers?.filter((l: any) => l.visible !== false && l.path).length >= 2;
    state.popoutDraft = { id, packId: pack.id, mode: hasLayers ? "layers" : "pair" };
    const values = getDraftValues(state, pack);
    values.imagePath = values.backgroundPath = values.foregroundPath = "";
  }
  return state.popoutDraft;
}

function renderPopoutSource(host: PanelHost, draft: any, vals: any) {
  const { state, esc, basename, icons } = host;
  const count = state.project?.layers?.filter((l: any) => l.visible !== false && l.path).length || 0;
  const modes = [["pair", t("本地两张图", "Local pair")], ["layers", t("当前图层", "Layers")], ["api", t("单图拆层 · API", "Extract · API")]];
  const tabs = modes.map(([key, title]) =>
    `<button class="cf-seg-btn ${draft.mode === key ? "is-active" : ""}" data-pop-source="${key}" aria-pressed="${draft.mode === key}">${title}</button>`).join("");
  const file = (id: string, title: string, accept: string) => {
    const source = draft[id]?.preview;
    return `<button class="cf-pop-file" data-wf-upload="${id}">
      ${source ? `<img src="${esc(source)}" alt=""/>` : icons.plus}
      <span>${title}</span><small>${vals[id] ? esc(draft[id]?.name || basename(vals[id])) : t("选择文件", "Choose file")}</small>
    </button><input type="file" data-wf-file="${id}" accept="${accept}" hidden/>`;
  };
  let body = "";
  if (draft.mode === "pair") {
    body = `<div class="cf-pop-pair">
      ${file("backgroundPath", t("背景图", "Background"), "image/png,image/jpeg,image/webp")}
      ${file("foregroundPath", t("透明前景 PNG", "Transparent PNG"), "image/png")}
    </div><small>${t("建议使用相同比例的图片。本地合成，新建工程，不调用 API。", "Use matching aspect ratios. Renders locally in a new project without API calls.")}</small>`;
  } else if (draft.mode === "layers") {
    body = count >= 2 ? t(`复用当前工程的 ${count} 个可见图层。最底层作背景，其余作透明前景。`,
      `Reuse ${count} visible layers. The bottom layer is the background.`) : t("需要至少两个可见图层。也可以选择本地两张图。", "Show at least two layers or choose Local pair.");
  }
  return `<div class="cf-seg cf-pop-modes">${tabs}</div>${body ? `<div class="cf-flow-context-pill">${body}</div>` : ""}`;
}

function renderInstalledRunner(host: PanelHost, workflows: any[]): string {
  const { state, esc, basename, icons } = host;
  const plazaPacks: any[] = state.plaza?.packs || [];
  const selectedId =
    state.selectedWorkflowId && workflows.some((w) => w.id === state.selectedWorkflowId)
      ? state.selectedWorkflowId
      : workflows[0]?.id || null;
  const activePack = workflows.find((w) => w.id === selectedId) || null;
  const proj = state.project;

  if (!activePack) {
    return `<div class="cf-card" style="padding:36px;text-align:center;color:var(--cf-text-2);">${t(
      "未发现可用工作流。点上方「工作流广场」一键安装精选模板吧！",
      "No workflows installed yet. Open Workflow Plaza above to install curated packs."
    )}</div>`;
  }

  const vals = getDraftValues(state, activePack);
  const matchingRuns = (proj?.workflowRuns || []).filter((r: any) => r.workflowId === activePack.id);
  // Strictly attribute results to THIS workflow only (never borrow another pack's output!)
  const source = popoutSource(state, activePack);
  const flagship = flagshipId(activePack);
  const visible = flagship && flagshipFields(flagship, vals);
  const pairMode = source?.mode === "pair";
  const latestRun = pairMode ? null : matchingRuns[matchingRuns.length - 1] || null;
  const imgUrl = latestRun?.previewImagePath ? state.imageCache.get(latestRun.previewImagePath) : null;
  const vidUrl = latestRun?.videoPath ? state.imageCache.get(latestRun.videoPath) : null;

  const formFields = (activePack.inputs || [])
    .filter((f: any) => !visible || visible.includes(f.id))
    .filter((f: any) => !source || f.type !== "image" || (source.mode === "api" && f.id === "imagePath"))
    .map((f: any) => {
      const cur = vals[f.id] ?? "";
      const fLabel = isEn() ? f.enLabel || f.label : f.label || f.enLabel;
      const fPlaceholder = isEn() ? f.enPlaceholder || f.placeholder || "" : f.placeholder || f.enPlaceholder || "";
      if (f.type === "select") {
        return `
          <label class="cf-field">
            <span class="cf-field-label">${esc(fLabel)}</span>
            <select class="cf-select" data-wf-input="${esc(f.id)}" style="height:30px;">
              ${(f.options || [])
                .map((o: any) => {
                  const oLabel = isEn() ? o.enLabel || o.label : o.label || o.enLabel;
                  return `<option value="${esc(o.value)}" ${String(cur) === String(o.value) ? "selected" : ""}>${esc(oLabel)}</option>`;
                })
                .join("")}
            </select>
          </label>
        `;
      }
      if (f.type === "number") {
        const min = f.min ?? 0;
        const max = f.max ?? 100;
        const step = f.step ?? 1;
        return `
          <div class="cf-slider-row">
            <div class="cf-slider-head">
              <span>${esc(fLabel)}</span>
              <span class="cf-slider-val" id="val-wf-${esc(f.id)}">${esc(cur)}</span>
            </div>
            <input type="range" data-wf-slider="${esc(f.id)}" min="${esc(min)}" max="${esc(max)}" step="${esc(step)}" value="${esc(cur)}" />
          </div>
        `;
      }
      if (f.type === "boolean") {
        return `
          <label class="cf-flow-toggle">
            <input type="checkbox" data-wf-check="${esc(f.id)}" ${cur ? "checked" : ""} />
            <span>${esc(fLabel)}</span>
          </label>
        `;
      }
      if (f.type === "textarea") {
        return `
          <label class="cf-field">
            <span class="cf-field-label">${esc(fLabel)}</span>
            <textarea class="cf-ai-textarea" data-wf-input="${esc(f.id)}" placeholder="${esc(fPlaceholder)}" style="min-height:66px;">${esc(cur)}</textarea>
          </label>
        `;
      }
      if (f.type === "image") {
        return `
          <div class="cf-field">
            <span class="cf-field-label">${esc(fLabel)}</span>
            <div style="display:flex;gap:6px;">
              <input class="cf-input mono" style="flex:1;min-width:0;" aria-label="${esc(fLabel)}" data-wf-input="${esc(f.id)}" value="${esc(cur)}" placeholder="${esc(fPlaceholder || "/path/to/image.png")}" />
              <button class="cf-btn" data-wf-upload="${esc(f.id)}" style="height:30px;">${flagship ? t("选择", "Choose") : t("上传", "Upload")}</button>
              <input type="file" data-wf-file="${esc(f.id)}" accept="${flagship === "sticker-factory" && vals.mode !== "ai" ? "image/png" : flagship ? "image/png,image/jpeg,image/webp" : "image/*"}" style="display:none;" />
            </div>
            ${flagship ? `<small class="cf-flagship-selected">${esc(cur ? basename(cur) : "")}</small>` : ""}
          </div>
        `;
      }
      return `
        <label class="cf-field">
          <span class="cf-field-label">${esc(fLabel)}</span>
          <input class="cf-input" data-wf-input="${esc(f.id)}" value="${esc(cur)}" placeholder="${esc(fPlaceholder)}" />
        </label>
      `;
    })
    .join("");

  const shaShort = esc((activePack.packSha256 || activePack.entrySha256 || "").slice(0, 16));
  const fileCount = activePack.fileCount || 1;
  const trustBanner =
    activePack.runtime === "script" && !activePack.trusted
      ? `
        <div class="cf-trust-gate">
          <div style="font-weight:600;color:var(--cf-amber);font-size:12px;">${t(
            "外部本地脚本安全确认（必须先审阅源码）",
            "External Script Trust Gate (Source Audit Required)"
          )}</div>
          <div style="font-size:11px;color:var(--cf-text-2);line-height:1.45;">
            ${t(
              `此工作流包含本地可执行脚本（${fileCount} 个文件），将以当前系统用户权限运行：<span class="mono">${esc(activePack.entryPath)}</span><br/>整包 SHA-256：<span class="mono">${shaShort}…</span>（任何文件变更后自动撤销信任）`,
              `This workflow contains a local script (${fileCount} ${fileCount === 1 ? "file" : "files"}) running with your user permissions: <span class="mono">${esc(activePack.entryPath)}</span><br/>Pack SHA-256: <span class="mono">${shaShort}…</span> (trust revokes automatically on any file change)`
            )}
          </div>
          <div style="display:flex;gap:8px;">
            <button class="cf-btn cf-btn-amber" data-wf-inspect="${esc(activePack.id)}" style="height:28px;">${t(
              "审阅全部源码并确认信任 →",
              "Audit Source & Trust →"
            )}</button>
          </div>
        </div>
      `
      : "";

  const scopePill =
    activePack.projectScope === "active" && (!source || source.mode === "layers")
      ? `<span class="cf-layer-badge mono" title="${esc(
          t("此工作流可复用当前活跃工程图层，并在运行前自动备份", "Reuses layers from the active project with an automatic pre-run backup")
        )}">${t("作用于当前工程", "Active Project")}</span>`
      : `<span class="cf-layer-badge mono" title="${esc(
          t("运行将自动新建独立工程，不会覆盖现有精修图层", "Creates an isolated new project without modifying your current layers")
        )}">${t("独立新工程", "New Project")}</span>`;

  const extractHint = (() => {
    if (flagship) return renderFlagship(flagship, vals, proj);
    if (source) return renderPopoutSource(host, source, vals);
    if ((activePack.builtinPreset || activePack.id) === "flow-storyboard-reel") {
      const clipCount =
        (proj?.timeline?.clips?.length || 0) ||
        (proj?.videoClips || []).filter((c: any) => !c.isFinalRender && c.provider !== "flow:flow-storyboard-reel").length ||
        (proj?.layers || []).filter((l: any) => l.visible !== false && l.path).length;
      const audioCount = (proj?.audioTracks || []).length;
      const text =
        clipCount > 0
          ? t(
              `当前工程已检测到 ${clipCount} 个可用镜头${audioCount ? `与 ${audioCount} 条配乐` : ""}；路径输入框留空即可直接本地拼接（0 API Key）。`,
              `Detected ${clipCount} usable clip(s)${audioCount ? ` & ${audioCount} audio track(s)` : ""} in the active project — leave path fields blank to stitch locally (0 API keys).`
            )
          : t(
              "可先在 Google Flow 面板导入 2–6 段视频到当前工程，或直接在下方每行粘贴本地 .mp4 / .png 路径。",
              "Import 2–6 Google Flow clips into the active project, or paste local .mp4 / .png paths (one per line) below."
            );
      return `<div class="cf-flow-context-pill">${esc(text)}</div>`;
    }
    if ((activePack.builtinPreset || activePack.id) === "wechat-sticker-pack") {
      const hasImg = Boolean(
        proj?.stickerSheetPath ||
          proj?.sourceImagePath ||
          proj?.latestPreviewPath ||
          (proj?.layers || []).some((l: any) => l.visible !== false && l.path)
      );
      const text = hasImg
        ? t(
            "当前工程已有可用底图；留空「贴纸拼图原图」将直接对其抠图切分，也可上传新的绿幕/纯色拼图（0 API Key）。",
            "Active project image detected — leave the sheet field blank to slice it directly, or upload a new green-screen/solid grid (0 API keys)."
          )
        : t(
            "先复制下方 Google Flow 提示词用会员积分生一张 4×2 绿幕贴纸图，导入或上传后即可 0 API Key 本地切图打包。",
            "Copy the Google Flow starter prompt below to generate a 4×2 green-screen sticker grid with Flow credits, then upload or import to slice locally."
          );
      return `<div class="cf-flow-context-pill">${esc(text)}</div>`;
    }
    return "";
  })();

  const starterPrompt = isEn()
    ? activePack.enFlowPrompt || activePack.flowPrompt || ""
    : activePack.flowPrompt || activePack.enFlowPrompt || "";
  const flowPromptBox = starterPrompt
    ? `
      <div class="cf-flow-prompt-box">
        <div class="cf-flow-prompt-head">
          <span class="mono">${t("GOOGLE FLOW 配套提示词 · 会员积分直出", "STARTER GOOGLE FLOW PROMPT · USE FLOW CREDITS")}</span>
          <button type="button" class="cf-chip" id="btn-wf-copy-prompt" style="height:22px;font-size:10.5px;">${t("复制提示词", "Copy Prompt")}</button>
        </div>
        <div class="cf-flow-prompt-body">${esc(starterPrompt)}</div>
      </div>
    `
    : "";

  const activeTitle = pickPackTitle(activePack);
  const runnerHeading = isEn()
    ? activeTitle
    : activePack.zhName && activePack.name && activePack.zhName !== activePack.name
    ? `${activePack.zhName} · ${activePack.name}`
    : activeTitle;

  return `
    <div class="cf-flow-runner-grid">
      <div class="cf-card">
        <div class="cf-card-head">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="cf-flow-badge mono">${esc(activePack.badge || "FLOW")}</span>
              <h3 class="cf-card-title">${esc(runnerHeading)}</h3>
              ${renderKeylessBadge(activePack)}
              ${renderCommunityBadge(activePack)}
              ${scopePill}
            </div>
            <p class="cf-card-sub">${esc(resolveWorkflowDesc(activePack, plazaPacks))}</p>
          </div>
          <div class="cf-recipe-controls">
            <button class="cf-chip" id="btn-wf-share">${t("分享", "Share")}</button>
            <button class="cf-chip" data-wf-inspect="${esc(activePack.id)}">${t("看源码", "Inspect Source")}</button>
            ${activePack.source === "user" ? `<button class="cf-icon-btn" data-plaza-uninstall="${esc(activePack.id)}" title="${esc(t("卸载工作流", "Delete"))}">${icons.trash}</button>` : ""}
          </div>
        </div>

        <div class="mono" style="font-size:10px;color:var(--cf-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          ${renderAuthorChip(esc, activePack)} · v${esc(activePack.version)}${source ? "" : " · " + esc(activePack.manifestPath)}
        </div>

        ${extractHint}
        ${flowPromptBox}
        ${trustBanner}

        <div ${flagship && flagship !== "commerce-director" && vals.mode !== "ai" ? 'class="cf-flagship-images"' : 'style="display:flex;flex-direction:column;gap:10px;"'}>
          ${formFields || `<div style="font-size:12px;color:var(--cf-text-3);">${t("此工作流无需额外输入参数，可直接运行。", "No extra parameters required. Ready to run.")}</div>`}
        </div>

        <button
          class="cf-btn cf-btn-primary"
          id="btn-wf-run"
          style="height:34px;margin-top:4px;"
          ${!activePack.valid || (activePack.runtime === "script" && !activePack.trusted) ? "disabled" : ""}
        >
          ${icons.spark} ${flagship ? (isLocalFlagshipReuse(flagship, vals, proj) ? t("确认本地制作", "Confirm local render") : vals.mode === "ai" ? t("查看费用并确认", "Review API charges") : t("本地运行 · 免 Key", "Run locally · No API key")) :
            esc(t(`运行「${activePack.zhName}」`, activeTitle ? `Run ${activeTitle}` : "Run Flow"))}
        </button>
      </div>

      <div class="cf-card">
        ${pairMode ? `
          <h4 class="cf-card-title">${t("图层预览", "Layer preview")}</h4>
          <p class="cf-card-sub">${t("先确认背景和前景的位置。运行后，在这里查看破框效果。", "Check layer alignment here before rendering the pop-out effect.")}</p>
          <div class="cf-result-frame cf-pop-preview">
            ${!source.backgroundPath && !source.foregroundPath ? esc(t("选择背景和透明前景后预览", "Choose images to preview the layers")) : ""}
            ${["backgroundPath", "foregroundPath"].map((key) => source[key] ?
              `<img src="${esc(source[key].preview)}" alt="${esc(source[key].name)}"/>` : "").join("")}
          </div>
        ` : `
        <div class="cf-card-head">
          <div>
            <h4 class="cf-card-title" style="font-size:13px;">${t("工作流产出预览 & 跨模块流转", "Output Preview & Handoff")}</h4>
            <p class="cf-card-sub">${latestRun ? esc(latestRun.summary) : t(
              "运行后结果会自动挂载到当前工程，并可一键送入拆图层 / 视差片 / 剪成片继续精修。",
              "Outputs attach automatically to the project for 1-click handoff to Extract, Parallax, SVG, or Scene Builder."
            )}</p>
          </div>
        </div>

        ${
          vidUrl
            ? `<video class="cf-video-player" src="${vidUrl}" controls autoplay loop muted style="max-height:360px;"></video>`
            : ""
        }

        ${
          imgUrl
            ? `<div class="cf-result-frame" style="min-height:220px;"><img src="${imgUrl}" alt="Flow Output" style="max-height:380px;" /></div>`
            : !vidUrl
            ? `<div class="cf-result-frame" style="min-height:260px;color:var(--cf-text-3);font-size:12px;text-align:center;padding:24px;">
                ${t("在左侧填好参数并点击「运行」，高清成品图与动态视频将直接展示于此", "Configure parameters and click Run to preview generated images and video here.")}
              </div>`
            : ""
        }

        `}
        ${
          latestRun?.outputs?.length
            ? `
              <div style="display:flex;flex-direction:column;gap:4px;">
                ${latestRun.outputs
                  .map(
                    (o: any) => `
                  <div ${flagship ? 'class="cf-flagship-output"' : 'class="mono" style="font-size:10.5px;color:var(--cf-text-2);display:flex;align-items:center;gap:6px;overflow:hidden;"'}>
                    <span class="cf-role-pill">${esc(o.kind)}</span>
                    <span style="white-space:${flagship ? "normal" : "nowrap"};">${esc(o.label)}</span>
                    ${(flagship || o.kind === "file") && o.path ? `
                      <input class="cf-input cf-output-path mono" readonly aria-label="${t("文件路径", "File path")}" value="${esc(o.path)}"/>
                      <button type="button" class="cf-chip" data-copy-output-path>${t("复制路径", "Copy path")}</button>` :
                      `<span style="color:var(--cf-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(basename(o.path))}</span>`}
                  </div>
                `
                  )
                  .join("")}
              </div>
              <div class="cf-chip-row" style="margin-top:4px;">
                <button class="cf-chip" data-wf-handoff="extract">${t("去拆图层精修 →", "Edit in Extract →")}</button>
                <button class="cf-chip" data-wf-handoff="parallax">${t("去视差片调运镜 →", "Open in Parallax →")}</button>
                <button class="cf-chip" data-wf-handoff="svg">${t("去改矢量调文字 →", "Edit in SVG →")}</button>
                <button class="cf-chip is-active" data-wf-handoff="timeline">${t("去剪成片加配乐 →", "Open in Scene Builder →")}</button>
              </div>
            `
            : ""
        }
      </div>
    </div>
  `;
}

export function bindFlowsEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render, openSourceModal } = host;
  const workflows: any[] = state.workflows || [];
  const selectedId =
    state.selectedWorkflowId && workflows.some((w) => w.id === state.selectedWorkflowId)
      ? state.selectedWorkflowId
      : workflows[0]?.id || null;
  if (selectedId && state.selectedWorkflowId !== selectedId) {
    state.selectedWorkflowId = selectedId;
  }
  const activePack = workflows.find((w) => w.id === selectedId) || null;

  bindRecipeEvents(host, activePack, activePack ? getDraftValues(state, activePack) : {});
  document.querySelectorAll<HTMLButtonElement>("[data-copy-output-path]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const path = btn.previousElementSibling as HTMLInputElement;
      try {
        await navigator.clipboard.writeText(path.value);
        toast(t("已复制完整文件路径。", "Copied the full file path."), "accent");
      } catch {
        path.select();
        toast(t("请手动复制已选中的路径。", "Copy the selected path manually."), "info");
      }
    });
  });

  // Lazy load latest workflow output preview & video (strictly for selectedId!)
  const runs = state.project?.workflowRuns || [];
  const lastRun = runs.filter((r: any) => r.workflowId === selectedId).slice(-1)[0] || null;
  if (lastRun?.previewImagePath && !state.imageCache.has(lastRun.previewImagePath)) {
    ensureAsset(lastRun.previewImagePath).then((u) => {
      if (u) render();
    });
  }
  if (lastRun?.videoPath && !state.imageCache.has(lastRun.videoPath)) {
    ensureAsset(lastRun.videoPath).then((u) => {
      if (u) render();
    });
  }

  // Dual Tab switchers
  document.getElementById("btn-flows-tab-installed")?.addEventListener("click", () => {
    state.recipeDraft = null;
    state.flowsTab = "installed";
    render();
  });
  document.getElementById("btn-flows-tab-plaza")?.addEventListener("click", () => {
    state.recipeDraft = null;
    state.flowsTab = "plaza";
    render();
  });

  function bindPlazaCardActions(scopeEl: ParentNode = document) {
    bindPlazaPreviews(scopeEl);
    scopeEl.querySelectorAll<HTMLButtonElement>("[data-start-submission]").forEach(button => {
      button.addEventListener("click", () => {
        if (!state.recipeDraft) document.getElementById("btn-wf-save-as")?.click();
        document.querySelector(".cf-recipe")?.scrollIntoView({ block: "nearest" });
      });
    });
    const runPlazaInstall = async (payload: Record<string, unknown>, label: string, openOnDone = false) => {
      if (payload.communitySha256 !== undefined) {
        const current = state.plaza?.packs?.find((p: any) => p.origin === "community" && p.id === payload.workflowId);
        if (!current || current.localConflict || !current.sha256 || current.sha256 !== payload.communitySha256) {
          toast(t("社区条目已更改或与本地冲突，请刷新社区。", "The community item changed or conflicts with a local copy. Refresh the catalog."), "error");
          return false;
        }
      }
      try {
        const res = await callTool("studio_manage_flow_packs", { action: "install", ...payload });
        if (Array.isArray(res.workflows)) state.workflows = res.workflows;
        if (res.plaza) state.plaza = res.plaza;
        if (state.workflowInputs && res.installed?.id) delete state.workflowInputs[res.installed.id];
        if (openOnDone && res.installed?.id) {
          state.selectedWorkflowId = res.installed.id;
          state.flowsTab = "installed";
        }
        const installedPack = Array.isArray(state.workflows)
          ? state.workflows.find((w: any) => w.id === res.installed?.id)
          : null;
        const installedName = installedPack ? pickPackTitle(installedPack) : res.installed?.name || label;
        toast(
          res.installed?.requiresUserTrust
            ? t(
                `已安装「${installedName}」（包含 L2 脚本，运行前请在源码审计弹窗确认信任）`,
                `Installed "${installedName}" (contains L2 script — audit source & trust before running)`
              )
            : t(
                `已安装「${installedName}」，可立即运行！`,
                `Installed "${installedName}". Ready to run!`
              ),
          "accent"
        );
        render();
        return true;
      } catch (err: any) {
        const msg = String(err?.message || t("安装失败", "Install failed"));
        const sc = err?.structuredContent;
        if ((sc?.packExists || msg.includes("已存在于本地目录")) && !payload.overwrite && host.openConfirmModal) {
          const prevSha = typeof sc?.existingSha === "string" ? sc.existingSha.trim() : "";
          const targetWfId = typeof sc?.workflowId === "string" ? sc.workflowId.trim() : "";
          if (!prevSha) {
            toast(
              t(
                `${msg}（未获取到有效的本地目录指纹，已拒绝盲目覆盖）`,
                `${msg} (no valid local directory digest; blind overwrite refused)`
              ),
              "error"
            );
            return false;
          }
          const shaShort = prevSha.slice(0, 20);
          const shaLine = t(
            `\n当前本地目录指纹：${shaShort}…（若确认期间本地文件再变动或目录消失将自动中止）`,
            `\nLocal digest: ${shaShort}… (aborts automatically if local files change or vanish before confirmation)`
          );
          host.openConfirmModal({
            title: t("覆盖已有本地工作流？", "Overwrite existing local workflow?"),
            message: t(
              `${msg}${shaLine}\n\n确认覆盖将替换 ~/.craft-flow/workflows/ 下的同名目录，并清空旧授信记录。`,
              `${msg}${shaLine}\n\nOverwriting will replace the matching folder in ~/.craft-flow/workflows/ and revoke any previous trust record.`
            ),
            confirmLabel: t("确认覆盖安装", "Overwrite & Install"),
            onConfirm: async () => {
              await runPlazaInstall(
                {
                  ...payload,
                  overwrite: true,
                  expectedPrevSha: prevSha,
                  ...(targetWfId ? { expectedId: targetWfId } : {}),
                },
                label,
                openOnDone
              );
            },
          });
          return false;
        }
        toast(msg, "error");
        return false;
      }
    };

    scopeEl.querySelectorAll<HTMLButtonElement>("[data-plaza-install]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        const id = btn.dataset.plazaInstall!;
        btn.disabled = true;
        const communitySha256 = btn.dataset.communitySha256;
        const ok = await runPlazaInstall({
          workflowId: id, pin: false, ...(communitySha256 !== undefined && { communitySha256 }),
        }, id, false);
        if (!ok) btn.disabled = false;
      });
    });

    scopeEl.querySelectorAll<HTMLElement>("[data-plaza-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedWorkflowId = btn.dataset.plazaOpen!;
        state.flowsTab = "installed";
        render();
      });
    });

    scopeEl.querySelectorAll<HTMLButtonElement>("[data-plaza-uninstall]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        const id = btn.dataset.plazaUninstall!;
        const doUninstall = async () => {
          btn.disabled = true;
          try {
            const res = await callTool("studio_manage_flow_packs", {
              action: "uninstall",
              workflowId: id,
            });
            if (Array.isArray(res.workflows)) state.workflows = res.workflows;
            if (res.plaza) state.plaza = res.plaza;
            toast(t(`已卸载工作流「${id}」`, `Uninstalled workflow "${id}"`), "info");
            render();
          } catch (err: any) {
            btn.disabled = false;
            toast(err?.message || t("卸载失败", "Uninstall failed"), "error");
          }
        };
        if (host.openConfirmModal) {
          host.openConfirmModal({
            title: t("卸载工作流", "Uninstall Workflow"),
            message: t(
              `确定要卸载工作流「${id}」吗？（不会删除已生成的历史工程文件）`,
              `Uninstall workflow "${id}"? Existing project outputs will not be deleted.`
            ),
            confirmLabel: t("确认卸载", "Uninstall"),
            onConfirm: doUninstall,
          });
        } else {
          void doUninstall();
        }
      });
    });

    scopeEl.querySelectorAll<HTMLElement>("[data-wf-inspect]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.wfInspect!;
        try {
          const res = await callTool("studio_manage_flow_packs", {
            action: "inspect_source",
            workflowId: id,
            ...(btn.dataset.communitySha256 !== undefined && { communitySha256: btn.dataset.communitySha256 }),
          });
          if (openSourceModal && res.source) {
            openSourceModal(res.source);
          }
        } catch (err: any) {
          toast(err?.message || t("读取源码失败", "Failed to load source"), "error");
        }
      });
    });

    scopeEl.querySelectorAll<HTMLElement>("[data-ext-url]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const url = btn.dataset.extUrl || "";
        if (!url) return;
        if (host.openExternalUrl) {
          void host.openExternalUrl(url);
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      });
    });
  }

  // Plaza category filter & partial-DOM search (preserves input focus & Chinese IME!)
  document.querySelectorAll<HTMLElement>("[data-plaza-cat]").forEach((el) => {
    el.addEventListener("click", () => {
      state.plazaCategory = el.dataset.plazaCat || "all";
      render();
    });
  });

  const searchEl = document.getElementById("inp-plaza-search") as HTMLInputElement | null;
  if (searchEl) {
    let composing = false;
    const updatePlazaListOnly = () => {
      state.plazaSearch = searchEl.value;
      const wrap = document.getElementById("cf-plaza-grid-wrap");
      if (wrap) {
        wrap.innerHTML = renderPlazaGrid(host, state.plaza?.packs || []);
        bindPlazaCardActions(wrap);
      }
    };
    searchEl.addEventListener("compositionstart", () => {
      composing = true;
    });
    searchEl.addEventListener("compositionend", () => {
      composing = false;
      updatePlazaListOnly();
    });
    searchEl.addEventListener("input", () => {
      if (!composing) updatePlazaListOnly();
    });
  }

  document.getElementById("btn-plaza-refresh-community")?.addEventListener("click", async () => {
    if (state.refreshingCommunity) return;
    state.refreshingCommunity = true;
    render();
    try {
      const res = await callTool("studio_refresh_workflows", { community: "refresh" });
      if (Array.isArray(res.workflows)) state.workflows = res.workflows;
      if (res.workflowRoots) state.workflowRoots = res.workflowRoots;
      if (res.plaza) state.plaza = res.plaza;
    } catch (err: any) {
      toast(err?.message || t("刷新社区失败", "Could not refresh community"), "error");
    } finally {
      state.refreshingCommunity = false;
      render();
    }
  });

  document.getElementById("inp-plaza-import")?.addEventListener("input", (e) => {
    state.plazaImportInput = (e.target as HTMLInputElement).value;
  });

  document.getElementById("btn-plaza-import")?.addEventListener("click", async () => {
    const raw = (state.plazaImportInput || "").trim();
    if (!raw) return toast(t("请先粘贴 HTTPS GitHub 链接或本地目录路径", "Paste an HTTPS GitHub URL or local directory path first"), "error");
    const isUrl = /^https?:\/\//i.test(raw);
    const doImport = async (overwrite = false, expectedPrevSha = "", expectedId = "") => {
      setBusy(t("正在导入外部 Flow Pack", "Importing external Flow Pack"), raw);
      try {
        const res = await callTool("studio_manage_flow_packs", {
          action: "install",
          ...(isUrl ? { sourceUrl: raw } : { localDir: raw }),
          overwrite,
          ...(expectedPrevSha ? { expectedPrevSha } : {}),
          ...(expectedId ? { expectedId } : {}),
          pin: false,
        });
        if (Array.isArray(res.workflows)) state.workflows = res.workflows;
        if (res.plaza) state.plaza = res.plaza;
        state.plazaImportInput = "";
        state.recipeDraft = null;
        if (res.installed?.id) {
          if (state.workflowInputs) delete state.workflowInputs[res.installed.id];
          state.selectedWorkflowId = res.installed.id;
          state.flowsTab = "installed";
        }
        const importedPack = Array.isArray(state.workflows)
          ? state.workflows.find((w: any) => w.id === res.installed?.id)
          : null;
        const importedName = importedPack ? pickPackTitle(importedPack) : res.installed?.name || raw;
        toast(
          res.installed?.requiresUserTrust
            ? t(
                `已导入「${importedName}」（包含 L2 脚本，运行前请在源码审计弹窗确认信任）`,
                `Imported "${importedName}" (contains L2 script — audit source & trust before running)`
              )
            : t(
                `已成功导入工作流「${importedName}」`,
                `Imported workflow "${importedName}"`
              ),
          "accent"
        );
      } catch (err: any) {
        const msg = String(err?.message || t("导入失败", "Import failed"));
        const sc = err?.structuredContent;
        if ((sc?.packExists || msg.includes("已存在于本地目录")) && !overwrite && host.openConfirmModal) {
          const prevSha = typeof sc?.existingSha === "string" ? sc.existingSha.trim() : "";
          const targetWfId = typeof sc?.workflowId === "string" ? sc.workflowId.trim() : "";
          clearBusy();
          if (!prevSha) {
            toast(
              t(
                `${msg}（未获取到有效的本地目录指纹，已拒绝盲目覆盖）`,
                `${msg} (no valid local directory digest; blind overwrite refused)`
              ),
              "error"
            );
            return;
          }
          const shaShort = prevSha.slice(0, 20);
          const shaLine = t(
            `\n当前本地目录指纹：${shaShort}…（若确认期间本地文件、目录或目标 ID 变动将自动中止）`,
            `\nLocal digest: ${shaShort}… (aborts automatically if local files, folder, or target ID change before confirmation)`
          );
          host.openConfirmModal({
            title: t("覆盖已有本地工作流？", "Overwrite existing local workflow?"),
            message: t(
              `${msg}${shaLine}\n\n确认覆盖将替换 ~/.craft-flow/workflows/ 下的同名目录。`,
              `${msg}${shaLine}\n\nOverwriting will replace the matching folder in ~/.craft-flow/workflows/.`
            ),
            confirmLabel: t("确认覆盖导入", "Overwrite & Import"),
            onConfirm: async () => {
              await doImport(true, prevSha, targetWfId);
            },
          });
          return;
        }
        toast(msg, "error");
      } finally {
        clearBusy();
      }
    };
    await doImport(false);
  });

  bindPlazaCardActions(document);

  document.querySelectorAll<HTMLElement>("[data-wf-select]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-wf-pin]")) return;
      state.selectedWorkflowId = el.dataset.wfSelect!;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-wf-pin]").forEach((el) => {
    el.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = el.dataset.wfPin!;
      const pinned = el.dataset.wfPinned === "1";
      try {
        const res = await callTool("studio_manage_flow_packs", {
          action: pinned ? "unpin" : "pin",
          workflowId: id,
        });
        if (Array.isArray(res.workflows)) state.workflows = res.workflows;
        if (res.plaza) state.plaza = res.plaza;
        toast(
          pinned ? t("已取消左侧栏钉选", "Unpinned from left rail") : t("已钉选到左侧主轨", "Pinned to left rail"),
          "accent"
        );
        render();
      } catch (err: any) {
        toast(err?.message || t("操作失败", "Action failed"), "error");
      }
    });
  });

  document.getElementById("btn-wf-refresh")?.addEventListener("click", async () => {
    try {
      const res = await callTool("studio_refresh_workflows", {});
      if (Array.isArray(res.workflows)) state.workflows = res.workflows;
      if (res.workflowRoots) state.workflowRoots = res.workflowRoots;
      if (res.plaza) state.plaza = res.plaza;
      const installedCount = state.workflows.length;
      const plazaCount = state.plaza?.packs?.length || 0;
      toast(
        t(
          `已同步工作流与广场目录（已装 ${installedCount} / 广场 ${plazaCount}）`,
          `Synced workflows & Plaza (${installedCount} installed / ${plazaCount} in Plaza)`
        ),
        "info"
      );
      render();
    } catch (err: any) {
      toast(err?.message || t("刷新失败", "Refresh failed"), "error");
    }
  });

  document.getElementById("btn-wf-open-create")?.addEventListener("click", () => {
    state.recipeDraft = null;
    state.showCreateWorkflow = !state.showCreateWorkflow;
    render();
  });
  document.getElementById("btn-wf-close-create")?.addEventListener("click", () => {
    state.showCreateWorkflow = false;
    render();
  });

  document.getElementById("inp-new-wf-id")?.addEventListener("input", (e) => {
    state.newWfId = (e.target as HTMLInputElement).value;
  });
  document.getElementById("inp-new-wf-name")?.addEventListener("input", (e) => {
    state.newWfName = (e.target as HTMLInputElement).value;
  });
  document.getElementById("inp-new-wf-badge")?.addEventListener("input", (e) => {
    state.newWfBadge = (e.target as HTMLInputElement).value;
  });
  document.getElementById("sel-new-wf-rt")?.addEventListener("change", (e) => {
    state.newWfRuntime = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("inp-new-wf-desc")?.addEventListener("input", (e) => {
    state.newWfDesc = (e.target as HTMLInputElement).value;
  });

  document.getElementById("btn-wf-do-create")?.addEventListener("click", async () => {
    const id = (state.newWfId || "").trim();
    const name = (state.newWfName || "").trim();
    if (!id) return toast(t("请输入英文 slug ID（如 polaroid-3d）", "Enter an English slug ID (e.g. polaroid-3d)"), "error");
    try {
      const res = await callTool("studio_create_flow_pack", {
        id,
        name: name || id,
        zhName: name || id,
        badge: state.newWfBadge || "FLOW",
        runtime: state.newWfRuntime || "declarative",
        description: state.newWfDesc || "",
        pin: true,
      });
      if (Array.isArray(res.workflows)) state.workflows = res.workflows;
      if (res.plaza) state.plaza = res.plaza;
      state.selectedWorkflowId = res.created?.id || id;
      state.flowsTab = "installed";
      state.showCreateWorkflow = false;
      state.newWfId = "";
      state.newWfName = "";
      state.newWfDesc = "";
      toast(
        t(
          `已创建并热加载「${name || id}」至 ~/.craft-flow/workflows/`,
          `Created & hot-reloaded "${name || id}" in ~/.craft-flow/workflows/`
        ),
        "accent"
      );
      render();
    } catch (err: any) {
      toast(err?.message || t("创建工作流失败", "Failed to create workflow"), "error");
    }
  });

  if (activePack && !state.recipeDraft && state.flowsTab !== "plaza") {
    const vals = getDraftValues(state, activePack);
    const source = popoutSource(state, activePack);
    const flagship = flagshipId(activePack);
    const loadImage = async (file: File) => {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error(t("读取图片失败", "Failed to read image")));
        r.readAsDataURL(file);
      });
      const uploaded = await callTool<{ path: string }>("studio_upload_image", { name: file.name, dataUrl });
      if (!uploaded?.path) throw new Error(t("未能载入图片", "Image not loaded"));
      return { path: uploaded.path, dataUrl };
    };
    if (flagship) bindFlagship(host, flagship, vals, async file => (await loadImage(file)).path);
    document.getElementById("btn-wf-copy-prompt")?.addEventListener("click", async () => {
      const promptText = isEn()
        ? activePack.enFlowPrompt || activePack.flowPrompt || ""
        : activePack.flowPrompt || activePack.enFlowPrompt || "";
      if (!promptText) return;
      try {
        await navigator.clipboard.writeText(promptText);
        toast(t("已复制 Google Flow 推荐提示词！", "Copied Google Flow starter prompt!"), "accent");
      } catch {
        toast(t("复制失败，请手动选中上方提示词复制。", "Copy failed — select the prompt text manually."), "error");
      }
    });
    document.querySelectorAll<HTMLButtonElement>("[data-pop-source]").forEach((el) => {
      el.onclick = () => {
        if (!source || el.dataset.popSource === source.mode) return;
        source.mode = el.dataset.popSource;
        vals.imagePath = "";
        render();
      };
    });

    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[data-wf-input]").forEach((el) => {
      const evName = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(evName, () => {
        vals[el.dataset.wfInput!] = el.value;
        if (flagship) {
          const selected = el.closest(".cf-field")?.querySelector(".cf-flagship-selected");
          if (selected) selected.textContent = el.value ? host.basename(el.value) : "";
        }
      });
    });

    document.querySelectorAll<HTMLInputElement>("[data-wf-slider]").forEach((el) => {
      el.addEventListener("input", () => {
        const key = el.dataset.wfSlider!;
        vals[key] = Number(el.value);
        const readout = document.getElementById(`val-wf-${key}`);
        if (readout) readout.textContent = el.value;
      });
    });

    document.querySelectorAll<HTMLInputElement>("[data-wf-check]").forEach((el) => {
      el.addEventListener("change", () => {
        vals[el.dataset.wfCheck!] = el.checked;
        if (flagship && el.dataset.wfCheck === "lyria") render();
      });
    });

    document.querySelectorAll<HTMLElement>("[data-wf-upload]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fid = btn.dataset.wfUpload!;
        const fileEl = document.querySelector<HTMLInputElement>(`[data-wf-file="${CSS.escape(fid)}"]`);
        fileEl?.click();
      });
    });

    document.querySelectorAll<HTMLInputElement>("[data-wf-file]").forEach((inp) => {
      inp.addEventListener("change", async () => {
        const f = inp.files?.[0];
        if (!f) return;
        if (f.size > 6 * 1024 * 1024) {
          const sizeMb = (f.size / 1024 / 1024).toFixed(1);
          toast(
            t(
              `图片过大（${sizeMb} MB），侧栏直传上限为 6 MB，大图请直接填写本地路径。`,
              `Image too large (${sizeMb} MB). Direct upload limit is 6 MB — paste a local file path instead.`
            ),
            "error"
          );
          return;
        }
        const fid = inp.dataset.wfFile!;
        if (source?.mode === "pair" && (fid === "foregroundPath" ? f.type !== "image/png" : !["image/png", "image/jpeg", "image/webp"].includes(f.type))) {
          return toast(t("背景支持 PNG、JPEG 或 WebP，透明前景请选择 PNG。", "Use PNG, JPEG or WebP for the background and a transparent PNG for the foreground."), "error");
        }
        const scrollTop = document.querySelector(".cf-module-main")?.scrollTop;
        try {
          // Independent upload storage keeps images available after deleting an older project.
          if (flagship) inp.disabled = true;
          const previous = vals[fid];
          const uploaded = await loadImage(f);
          if (flagship && (!inp.isConnected || vals[fid] !== previous)) return;
          if (source && (source !== state.popoutDraft || (fid === "imagePath" ? source.mode !== "api" : source.mode !== "pair"))) return;
          vals[fid] = uploaded.path;
          if (source?.mode === "pair") source[fid] = { name: f.name, preview: uploaded.dataUrl };
          toast(t(`已载入图片：${f.name}`, `Loaded image: ${f.name}`), "info");
          render();
          const panel = document.querySelector(".cf-module-main");
          if (source && panel && scrollTop != null) panel.scrollTop = scrollTop;
        } catch (err: any) {
          toast(err?.message || t("上传图片失败", "Failed to upload image"), "error");
        } finally {
          if (flagship) inp.disabled = false;
        }
      });
    });

    const run = async (inputs: Record<string, any>) => {
      if (source) {
        if (source.mode !== "api") inputs.imagePath = "";
        if (source.mode !== "pair") inputs.backgroundPath = inputs.foregroundPath = "";
        if (source.mode === "pair" && (!inputs.backgroundPath || !inputs.foregroundPath)) {
          return toast(t("请选择背景和透明前景 PNG。", "Choose a background and a transparent PNG."), "error");
        }
        if (source.mode === "api" && !(inputs.imagePath || "").trim()) {
          return toast(t("请先选择用于拆层的原图。", "Choose a source image first."), "error");
        }
        if (source.mode === "layers" && !(state.project?.layers?.filter((l: any) => l.visible !== false && l.path).length >= 2)) {
          return toast(t("至少需要两个可见图层。", "At least two visible layers are required."), "error");
        }
      }
      const reuseActive = activePack.projectScope === "active" && (!source || source.mode === "layers");
      setBusy(
        t(`正在运行工作流「${activePack.zhName}」`, `Running "${pickPackTitle(activePack)}"`),
        reuseActive
          ? t("作用于当前工程（运行前已自动备份）", "Running on active project (auto-backed up before run)")
          : t("正在独立新工程中运行工作流（不覆盖当前工程图层）", "Running in an isolated new project (current layers preserved)"),
        (source && source.mode !== "api") || (flagship && (inputs.mode === "local" || inputs.confirmLocalReuse === true)) ? t("本地渲染", "Local render") : undefined
      );
      try {
        const res = await callTool("studio_run_flow_pack", {
          workflowId: activePack.id,
          ...(reuseActive && state.project?.id ? { projectId: state.project.id } : {}),
          inputs,
        });
        hydrate({ ...res, requestedMode: "flows", requestedFlowsTab: "installed", forceRefresh: true });
        if (res.run?.previewImagePath) await ensureAsset(res.run.previewImagePath);
        if (res.run?.videoPath) await ensureAsset(res.run.videoPath);
        toast(res.run?.summary || t("工作流执行完成！", "Workflow completed!"), "accent");
      } catch (err: any) {
        const partial = err?.structuredContent;
        if (flagship && partial?.run?.status === "failed_partial" && partial.run.workflowId === flagship && partial.project) {
          hydrate({ ...partial, requestedMode: "flows", requestedFlowsTab: "installed", forceRefresh: true });
        }
        const caution = flagship && inputs.confirmApi === true
          ? t(" 未自动重试。请先核对费用，重新连接后可点「查找中断任务」检查已保存的图片。", " No automatic retry. Check usage first. After reconnecting, use Find interrupted runs to locate saved images.")
          : "";
        toast((err?.message || t("工作流运行失败", "Workflow failed")) + caution, "error");
      } finally {
        clearBusy();
      }
    };
    document.getElementById("btn-wf-run")?.addEventListener("click", () => {
      if (!flagship) return run({ ...vals });
      if (state.busy || document.querySelector("[data-wf-file]:disabled, #flagship-batch:disabled, #flagship-find:disabled"))
        return toast(t("请等待当前操作完成。", "Wait for the current operation to finish."), "info");
      return runFlagship(host, activePack, flagship, vals, run);
    });

    document.querySelectorAll<HTMLElement>("[data-wf-handoff]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeModule = btn.dataset.wfHandoff!;
        render();
      });
    });
  }
}
