/**
 * Modular Studio Panels for Craft Flow's 10 Specialized & Film Modules:
 * Ingredients, 2.5D Parallax, Collage, Sticker Maker, Image Brush,
 * Form Fill, Blueprint Editor, Video Studio, Audio Studio, and Scene Builder.
 */

import { renderFlowsView, bindFlowsEvents } from "./flows-panel";
import { t } from "../i18n";
import { renderAudioView, bindAudioEvents } from "./audio-panel";
import { flowAction } from "../google-flow";

export interface PanelHost {
  state: any;
  esc: (s: any) => string;
  basename: (p: string) => string;
  callTool: <T = any>(name: string, args?: Record<string, unknown>) => Promise<T>;
  ensureAsset: (path: string | null | undefined) => Promise<string | null>;
  hydrate: (payload: any) => void;
  scheduleSave: (includeSvg?: boolean) => void;
  setBusy: (title: string, sub: string, label?: string) => void;
  getBusySignal?: () => AbortSignal | undefined;
  clearBusy: () => void;
  toast: (msg: string, tone?: "info" | "accent" | "error") => void;
  render: () => void;
  renderSignal?: AbortSignal;
  setPointerEditing?: (active: boolean) => void;
  markDirtyNow?: (includeSvg?: boolean) => void;
  openSourceModal?: (data: any) => void;
  openSettingsModal?: (section?: "api") => void;
  openConfirmModal?: (opts: { title: string; message: string; confirmLabel?: string; onConfirm: () => Promise<void> | void }) => void;
  openExternalUrl?: (url: string) => Promise<void> | void;
  icons: Record<string, string>;
}

let parallaxRafId: number | null = null;

export function stopModuleAnimations() {
  if (parallaxRafId !== null) {
    cancelAnimationFrame(parallaxRafId);
    parallaxRafId = null;
  }
}

export function renderSpecializedModule(mod: string, host: PanelHost): string {
  switch (mod) {
    case "ingredients":
      return renderIngredientsView(host);
    case "parallax":
      return renderParallaxView(host);
    case "collage":
      return renderCollageView(host);
    case "stickers":
      return renderStickersView(host);
    case "brush":
      return renderBrushView(host);
    case "formfill":
      return renderFormFillView(host);
    case "blueprint":
      return renderBlueprintView(host);
    case "video":
      return renderVideoView(host);
    case "audio":
      return renderAudioView(host);
    case "timeline":
      return renderTimelineView(host);
    case "flows":
      return renderFlowsView(host);
    default:
      return "";
  }
}

export function bindSpecializedModule(mod: string, host: PanelHost) {
  stopModuleAnimations();
  switch (mod) {
    case "ingredients":
      bindIngredientsEvents(host);
      break;
    case "parallax":
      bindParallaxEvents(host);
      break;
    case "collage":
      bindCollageEvents(host);
      break;
    case "stickers":
      bindStickersEvents(host);
      break;
    case "brush":
      bindBrushEvents(host);
      break;
    case "formfill":
      bindFormFillEvents(host);
      break;
    case "blueprint":
      bindBlueprintEvents(host);
      break;
    case "video":
      bindVideoEvents(host);
      break;
    case "audio":
      bindAudioEvents(host);
      break;
    case "timeline":
      bindTimelineEvents(host);
      break;
    case "flows":
      bindFlowsEvents(host);
      break;
  }
}

// ============================================================================
// 1. INGREDIENTS & CHARACTERS LIBRARY (up to 14 active refs)
// ============================================================================

function renderIngredientsView({ state, esc, icons }: PanelHost): string {
  const list = state.ingredients || [];
  const activeCount = list.filter((i: any) => i.active).length;

  const cards = list
    .map((ing: any) => {
      const thumb = state.imageCache.get(ing.path);
      return `
        <div class="cf-ing-card ${ing.active ? "is-active" : ""}">
          <div class="cf-ing-thumb">
            ${thumb ? `<img src="${thumb}" alt="${esc(ing.name)}" />` : `<span class="mono">REF</span>`}
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
            <strong style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ing.name)}</strong>
            <span class="cf-role-pill">${esc(ing.role)}</span>
          </div>
          ${ing.notes ? `<div style="font-size:10.5px;color:var(--cf-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ing.notes)}</div>` : ""}
          <div style="display:flex;gap:5px;margin-top:2px;">
            <button class="cf-btn ${ing.active ? "cf-btn-primary" : ""}" data-ing-toggle="${esc(ing.id)}" style="flex:1;height:24px;font-size:11px;">
              ${ing.active ? t("已启用", "Active") : t("启用参考", "Enable")}
            </button>
            <button class="cf-icon-btn" data-ing-del="${esc(ing.id)}" title="${t("移除", "Remove")}">${icons.trash}</button>
          </div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Ingredients & Characters 参考素材库", "Ingredients & Characters")}</h3>
              <p class="cf-card-sub">${t(
                `已启用 <strong class="mono" style="color:var(--cf-accent-hover);">${activeCount} / 14</strong> 张参考图 — 启用的角色、商品和画风会自动注入 Extract、SVG、贴纸、拼贴、画笔与空间重绘。`,
                `<strong class="mono" style="color:var(--cf-accent-hover);">${activeCount} / 14</strong> active refs — enabled characters, products, and styles auto-inject into Extract, SVG, Stickers, Collage, Brush, and Blueprint.`
              )}</p>
            </div>
            <div style="display:flex;gap:6px;">
              ${activeCount > 0 ? `<button class="cf-btn" id="btn-ing-clear">${t("全部停用", "Clear Active")}</button>` : ""}
              <button class="cf-btn cf-btn-primary" id="btn-ing-upload">${icons.plus} ${t("添加参考图", "Add Reference")}</button>
              <input type="file" id="inp-ing-file" accept="image/*" style="display:none;" />
            </div>
          </div>

          <div class="cf-grid-2" style="grid-template-columns:1.2fr 1fr 1.6fr auto;gap:8px;align-items:end;">
            <label class="cf-field">
              <span class="cf-field-label">${t("素材名称", "Name")}</span>
              <input id="inp-ing-name" class="cf-input" placeholder="${t("如：IP 角色小橘 / 朱红风格卡", "e.g., Mascot Ginger / Vermilion Style Card")}" value="${esc(state.ingDraftName || "")}" />
            </label>
            <label class="cf-field">
              <span class="cf-field-label">${t("参考角色", "Role")}</span>
              <select id="sel-ing-role" class="cf-select" style="height:30px;">
                ${["character", "product", "style", "prop", "scene"]
                  .map((r) => `<option value="${r}" ${(state.ingDraftRole || "character") === r ? "selected" : ""}>${r}</option>`)
                  .join("")}
              </select>
            </label>
            <label class="cf-field">
              <span class="cf-field-label">${t("本机图片路径（或点右上角浏览上传）", "Local image path (or upload above)")}</span>
              <input id="inp-ing-path" class="cf-input mono" placeholder="${t("~/Desktop/character.png", "/path/to/image.png")}" value="${esc(state.ingDraftPath || "")}" />
            </label>
            <button class="cf-btn" id="btn-ing-add-path" style="height:30px;">${t("加入库", "Add")}</button>
          </div>
        </div>

        ${
          cards
            ? `<div class="cf-ing-grid">${cards}</div>`
            : `<div class="cf-card" style="text-align:center;padding:36px;color:var(--cf-text-3);">${t(
                "暂无参考素材。上传角色立绘、产品白底图或画风参考卡后，可在所有 NB3 模块跨画面锁定一致性。",
                "No references yet. Upload character sheets, product cutouts, or style cards to lock consistency across all NB3 modules."
              )}</div>`
        }
      </div>
    </div>
  `;
}

function bindIngredientsEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, toast, render } = host;
  for (const ing of state.ingredients || []) {
    if (!state.imageCache.has(ing.path)) ensureAsset(ing.path).then((u) => { if (u) render(); });
  }

  document.getElementById("inp-ing-name")?.addEventListener("input", (e) => {
    state.ingDraftName = (e.target as HTMLInputElement).value;
  });
  document.getElementById("sel-ing-role")?.addEventListener("change", (e) => {
    state.ingDraftRole = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("inp-ing-path")?.addEventListener("input", (e) => {
    state.ingDraftPath = (e.target as HTMLInputElement).value;
  });

  document.getElementById("btn-ing-upload")?.addEventListener("click", () => {
    document.getElementById("inp-ing-file")?.click();
  });
  document.getElementById("inp-ing-file")?.addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await callTool("manage_ingredients", {
        action: "add",
        dataUrl,
        name: state.ingDraftName?.trim() || file.name.replace(/\.[^.]+$/, ""),
        role: state.ingDraftRole || "character",
        active: true,
      });
      state.ingredients = res.ingredients;
      state.ingDraftName = "";
      toast(t("已添加并启用参考素材", "Reference added and enabled"), "accent");
      render();
    } catch (err: any) {
      toast(err?.message || t("添加参考素材失败", "Failed to add reference"), "error");
    } finally {
      input.value = "";
    }
  });

  document.getElementById("btn-ing-add-path")?.addEventListener("click", async () => {
    const p = state.ingDraftPath?.trim();
    if (!p) return toast(t("请输入本机图片路径或点击「添加参考图」", "Enter a local image path or click Add Reference"), "error");
    try {
      const res = await callTool("manage_ingredients", {
        action: "add",
        imagePath: p,
        name: state.ingDraftName?.trim() || undefined,
        role: state.ingDraftRole || "character",
        active: true,
      });
      state.ingredients = res.ingredients;
      state.ingDraftName = "";
      state.ingDraftPath = "";
      toast(t("参考素材已入库并启用", "Reference added and enabled"), "accent");
      render();
    } catch (err: any) {
      toast(err?.message || t("添加失败", "Failed to add reference"), "error");
    }
  });

  document.getElementById("btn-ing-clear")?.addEventListener("click", async () => {
    const res = await callTool("manage_ingredients", { action: "clear_active" });
    state.ingredients = res.ingredients;
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-ing-toggle]").forEach((el) => {
    el.addEventListener("click", async () => {
      const res = await callTool("manage_ingredients", { action: "toggle", id: el.dataset.ingToggle });
      state.ingredients = res.ingredients;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-ing-del]").forEach((el) => {
    el.addEventListener("click", async () => {
      const res = await callTool("manage_ingredients", { action: "remove", id: el.dataset.ingDel });
      state.ingredients = res.ingredients;
      toast(t("已移除参考素材", "Reference removed"), "info");
      render();
    });
  });
}

// ============================================================================
// 2. PARALLAX 2.5D POSTER (Live 60fps preview + MP4 export)
// ============================================================================

function renderParallaxView({ state, esc, icons }: PanelHost): string {
  const proj = state.project;
  const visibleLayers = (proj?.layers || []).filter((l: any) => l.visible);
  const motion = state.parallaxMotion || "orbit";
  const dur = state.parallaxDuration || 4;
  const fps = state.parallaxFps || 30;
  const intensity = state.parallaxIntensity ?? 1.0;
  const latestVid = proj?.parallaxVideos?.[proj.parallaxVideos.length - 1] || null;
  const latestVidUrl = latestVid ? state.imageCache.get(latestVid.path) : null;

  const ratio = proj ? proj.canvasHeight / Math.max(1, proj.canvasWidth) : 1.25;
  const frameW = ratio > 1 ? Math.round(360 / ratio) : 480;
  const frameH = Math.round(frameW * ratio);

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card" style="flex:1;min-height:0;">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Parallax Poster · 2.5D 视差动态海报", "Parallax Poster · 2.5D Motion")}</h3>
              <p class="cf-card-sub">${t(
                `直接复用当前工程的 ${visibleLayers.length} 个 Extract RGBA 图层，实时 60fps 视差预览并一键无头导出高清 MP4。`,
                `Reuses ${visibleLayers.length} visible Extract RGBA layers for live 60fps parallax preview and one-click headless MP4 export.`
              )}</p>
            </div>
            <div class="cf-seg">
              <button class="cf-seg-btn ${!state.parallaxShowVideo ? "is-active" : ""}" id="btn-px-live">${t("实时预览", "Live Preview")}</button>
              <button class="cf-seg-btn ${state.parallaxShowVideo ? "is-active" : ""}" id="btn-px-vid" ${!latestVid ? "disabled" : ""}>${t("已渲染 MP4", "Rendered MP4")}</button>
            </div>
          </div>

          ${
            visibleLayers.length < 2
              ? `<div style="padding:48px 20px;text-align:center;color:var(--cf-text-2);">
                  ${t(
                    "需要先在 <strong>Extract（图层拆解）</strong> 中拆出至少 2 个 RGBA 图层，即可一键生成 2.5D 视差动态视频。",
                    "Extract at least 2 RGBA layers in <strong>Extract</strong> first to generate a 2.5D parallax video."
                  )}<br/>
                  <button class="cf-btn cf-btn-primary" id="btn-px-goto-extract" style="margin-top:12px;">${t("前往 Extract 拆解图层", "Go to Extract")}</button>
                </div>`
              : state.parallaxShowVideo && latestVidUrl
              ? `<video class="cf-video-player" src="${latestVidUrl}" controls autoplay loop muted></video>
                 <div class="mono" style="font-size:11px;color:var(--cf-text-2);">${t("输出文件：", "Output: ")}${esc(latestVid.path)}</div>`
              : `<div class="cf-parallax-stage" id="cf-parallax-stage">
                  <div class="cf-parallax-frame" style="width:${frameW}px;height:${frameH}px;background:${esc(proj?.canvasBg || "#0d0e12")};">
                    ${visibleLayers
                      .map((l: any, idx: number) => {
                        const url = state.imageCache.get(l.path) || "";
                        return `<div class="cf-parallax-layer" data-px-depth="${idx}">${url ? `<img src="${url}" alt="${esc(l.name)}" />` : ""}</div>`;
                      })
                      .join("")}
                  </div>
                </div>`
          }
        </div>
      </div>

      <aside class="cf-module-side">
        <div class="cf-panel-head"><span class="cf-panel-title">Motion Controls</span></div>
        <div class="cf-insp-scroll">
          <div class="cf-insp-section">
            <div class="cf-insp-label"><span>${t("运镜预设", "Camera Presets")}</span></div>
            <div class="cf-chip-row">
              ${[
                ["orbit", t("环形轨道 Orbit", "Orbit")],
                ["dolly-in", t("推近 Dolly In", "Dolly In")],
                ["pan-horizontal", t("横摇 Pan", "Pan")],
                ["float-breathe", t("悬浮呼吸 Float", "Float")],
                ["dramatic-reveal", t("景深开场 Reveal", "Reveal")],
              ]
                .map(([id, label]) => `<button class="cf-chip ${motion === id ? "is-active" : ""}" data-px-motion="${id}">${label}</button>`)
                .join("")}
            </div>
          </div>
          <div class="cf-insp-section">
            <div class="cf-insp-label"><span>${t("渲染参数", "Render Settings")}</span></div>
            <div class="cf-slider-row">
              <div class="cf-slider-head"><span>${t("视差强度 Intensity", "Intensity")}</span><span class="cf-slider-val" id="val-px-int">${Math.round(intensity * 100)}%</span></div>
              <input type="range" id="rng-px-int" min="30" max="200" value="${Math.round(intensity * 100)}" />
            </div>
            <div class="cf-slider-row">
              <div class="cf-slider-head"><span>${t("时长 Duration", "Duration")}</span><span class="cf-slider-val" id="val-px-dur">${dur}s</span></div>
              <input type="range" id="rng-px-dur" min="2" max="10" value="${dur}" />
            </div>
            <label class="cf-field">
              <span class="cf-field-label">${t("帧率 FPS", "Frame Rate (FPS)")}</span>
              <select id="sel-px-fps" class="cf-select" style="height:30px;">
                <option value="30" ${fps === 30 ? "selected" : ""}>${t("30 fps（快速体积小）", "30 fps (Fast & compact)")}</option>
                <option value="60" ${fps === 60 ? "selected" : ""}>${t("60 fps（丝滑高帧）", "60 fps (Ultra-smooth)")}</option>
              </select>
            </label>
          </div>
        </div>
        <div class="cf-insp-footer" style="grid-template-columns:1fr;">
          <button class="cf-btn cf-btn-primary" id="btn-px-render" ${visibleLayers.length < 2 ? "disabled" : ""}>${icons.spark} ${t("渲染 2.5D MP4 视频", "Render 2.5D MP4")}</button>
        </div>
      </aside>
    </div>
  `;
}

function bindParallaxEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render } = host;

  document.getElementById("btn-px-goto-extract")?.addEventListener("click", () => {
    state.activeModule = "extract";
    render();
  });
  document.getElementById("btn-px-live")?.addEventListener("click", () => {
    state.parallaxShowVideo = false;
    render();
  });
  document.getElementById("btn-px-vid")?.addEventListener("click", async () => {
    const last = state.project?.parallaxVideos?.[state.project.parallaxVideos.length - 1];
    if (last) await ensureAsset(last.path);
    state.parallaxShowVideo = true;
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-px-motion]").forEach((el) => {
    el.addEventListener("click", () => {
      state.parallaxMotion = el.dataset.pxMotion!;
      render();
    });
  });

  document.getElementById("rng-px-int")?.addEventListener("input", (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    state.parallaxIntensity = v / 100;
    const el = document.getElementById("val-px-int");
    if (el) el.textContent = `${v}%`;
  });
  document.getElementById("rng-px-dur")?.addEventListener("input", (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    state.parallaxDuration = v;
    const el = document.getElementById("val-px-dur");
    if (el) el.textContent = `${v}s`;
  });
  document.getElementById("sel-px-fps")?.addEventListener("change", (e) => {
    state.parallaxFps = Number((e.target as HTMLSelectElement).value);
  });

  document.getElementById("btn-px-render")?.addEventListener("click", async () => {
    if (!state.project) return;
    setBusy(
      t("正在渲染 2.5D 视差动态 MP4", "Rendering 2.5D Parallax MP4"),
      t("逐帧合成多深度透明平面并由 FFmpeg 编码 H.264 视频", "Compositing depth planes and encoding H.264 via FFmpeg")
    );
    try {
      const res = await callTool("render_parallax", {
        projectId: state.project.id,
        motion: state.parallaxMotion || "orbit",
        durationSec: state.parallaxDuration || 4,
        fps: state.parallaxFps || 30,
        intensity: state.parallaxIntensity ?? 1.0,
      });
      hydrate(res);
      await ensureAsset(res.parallax.path);
      state.parallaxShowVideo = true;
      toast(t(`2.5D MP4 渲染完成：${res.parallax.path}`, `2.5D MP4 rendered: ${res.parallax.path}`), "accent");
    } catch (err: any) {
      toast(err?.message || t("渲染失败", "Render failed"), "error");
    } finally {
      clearBusy();
    }
  });

  // Live 60fps CSS parallax animation loop!
  const nodes = Array.from(document.querySelectorAll<HTMLElement>("[data-px-depth]"));
  if (nodes.length >= 2 && !state.parallaxShowVideo) {
    const maxD = Math.max(1, nodes.length - 1);
    const t0 = performance.now();
    const tick = (now: number) => {
      const durMs = (state.parallaxDuration || 4) * 1000;
      const t = ((now - t0) % durMs) / durMs;
      const angle = t * Math.PI * 2;
      const inten = state.parallaxIntensity ?? 1.0;
      const motion = state.parallaxMotion || "orbit";

      nodes.forEach((node, idx) => {
        const d = idx / maxD;
        let dx = 0;
        let dy = 0;
        let sc = 1.06;
        if (motion === "orbit") {
          dx = Math.sin(angle) * 20 * inten * (d - 0.35);
          dy = Math.cos(angle) * 14 * inten * (d - 0.35);
        } else if (motion === "dolly-in") {
          const p = 0.5 - 0.5 * Math.cos(angle);
          sc = 1.0 + p * (0.06 + 0.14 * d) * inten;
        } else if (motion === "pan-horizontal") {
          dx = Math.sin(angle) * 26 * inten * (d - 0.25);
        } else if (motion === "float-breathe") {
          dy = Math.sin(angle + d * 1.4) * 14 * inten * (0.3 + d);
        } else {
          const e = 1 - Math.pow(1 - Math.min(1, t * 1.3), 3);
          sc = 1.14 - 0.1 * e + 0.05 * d * e * inten;
        }
        node.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
      });
      parallaxRafId = requestAnimationFrame(tick);
    };
    parallaxRafId = requestAnimationFrame(tick);
  }
}

// ============================================================================
// 3. COLLAGE (Batch Cutout + Multi-Image Fusion)
// ============================================================================

function renderCollageView({ state, esc, basename, icons }: PanelHost): string {
  const queue: string[] = state.collageQueue || [];
  const quickImages = state.quickImages || [];

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Collage · 多图自动抠图拼贴与光影融合", "Collage · Auto Cutout & Lighting Fusion")}</h3>
              <p class="cf-card-sub">${t(
                "选择 1 张背景底图 + 多张前景素材图，Nano Banana 3 自动抠出透明前景摆进图层画布，支持自由排布后一键 Polish 统一光影。",
                "Pick 1 background + foreground images. Nano Banana 3 auto-cuts transparent foregrounds onto the layer canvas for layout and one-click Polish."
              )}</p>
            </div>
            <button class="cf-btn" id="btn-col-upload">${icons.plus} ${t("上传素材图", "Upload Images")}</button>
            <input type="file" id="inp-col-file" accept="image/*" multiple style="display:none;" />
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:8px;min-height:66px;padding:10px;border-radius:var(--cf-r);background:var(--cf-raised);border:1px dashed var(--cf-line-strong);">
            ${
              queue.length
                ? queue
                    .map((p, idx) => {
                      const u = state.imageCache.get(p);
                      return `<div class="cf-thumb-card" style="width:94px;position:relative;">
                        <div class="cf-thumb-box">${u ? `<img src="${u}" />` : `<span class="mono">#${idx + 1}</span>`}</div>
                        <div class="cf-thumb-name">${idx === 0 ? t("底图 · ", "BG · ") : t(`前景${idx} · `, `FG ${idx} · `)}${esc(basename(p))}</div>
                        <button class="cf-icon-btn" data-col-rm="${idx}" style="position:absolute;top:2px;right:2px;width:20px;height:20px;background:rgba(0,0,0,0.65);">${icons.close}</button>
                      </div>`;
                    })
                    .join("")
                : `<div style="margin:auto;color:var(--cf-text-3);font-size:12px;">${t(
                    "从下方工作区点选或上传 2–6 张图片（第 1 张默认作为背景，其余自动抠成透明前景）",
                    "Pick from workspace below or upload 2–6 images (1st = background, rest auto-cut into transparent foregrounds)"
                  )}</div>`
            }
          </div>

          <div class="cf-prompt-controls">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--cf-text-2);cursor:pointer;">
              <input type="checkbox" id="chk-col-cutout" ${state.collageAutoCutout !== false ? "checked" : ""} />
              ${t("自动把前景素材抠为透明 RGBA", "Auto-cutout foregrounds to transparent RGBA")}
            </label>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--cf-text-2);cursor:pointer;">
              <input type="checkbox" id="chk-col-polish" ${state.collageRunPolish ? "checked" : ""} />
              ${t("拼贴后立即执行 AI 光影 Polish", "Run AI lighting Polish after collage")}
            </label>
            <button class="cf-btn cf-btn-primary" id="btn-col-run" ${queue.length < 1 ? "disabled" : ""}>${icons.spark} ${t("生成拼贴并在画布精调", "Build Collage on Canvas")}</button>
          </div>
        </div>

        <div class="cf-card">
          <div class="cf-insp-label"><span>${t("工作区快速选图加入拼贴队列", "Quick-Pick Workspace Images")}</span></div>
          <div class="cf-thumb-grid">
            ${quickImages
              .slice(0, 12)
              .map((img: any) => {
                const u = state.imageCache.get(img.path);
                return `<div class="cf-thumb-card" data-col-add="${esc(img.path)}">
                  <div class="cf-thumb-box">${u ? `<img src="${u}" />` : `<span class="mono">${esc(img.ext)}</span>`}</div>
                  <div class="cf-thumb-name">${esc(img.name)}</div>
                </div>`;
              })
              .join("")}
          </div>
        </div>
      </div>
    </div>
  `;
}

function bindCollageEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render } = host;
  state.collageQueue = state.collageQueue || [];

  document.getElementById("btn-col-upload")?.addEventListener("click", () => {
    document.getElementById("inp-col-file")?.click();
  });
  document.getElementById("inp-col-file")?.addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    if (!files.length) return;
    try {
      for (const f of files) {
        const dataUrl = await fileToDataUrl(f);
        const up = await callTool("studio_upload_image", { name: f.name, dataUrl, projectId: state.project?.id });
        state.imageCache.set(up.path, dataUrl);
        state.collageQueue.push(up.path);
      }
      render();
    } catch (err: any) {
      toast(err?.message || t("拼贴素材上传失败", "Failed to upload collage images"), "error");
    } finally {
      input.value = "";
    }
  });
  document.querySelectorAll<HTMLElement>("[data-col-add]").forEach((el) => {
    el.addEventListener("click", async () => {
      const p = el.dataset.colAdd!;
      if (!state.collageQueue.includes(p)) {
        state.collageQueue.push(p);
        await ensureAsset(p);
        render();
      }
    });
  });
  document.querySelectorAll<HTMLElement>("[data-col-rm]").forEach((el) => {
    el.addEventListener("click", () => {
      state.collageQueue.splice(Number(el.dataset.colRm), 1);
      render();
    });
  });
  document.getElementById("chk-col-cutout")?.addEventListener("change", (e) => {
    state.collageAutoCutout = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("chk-col-polish")?.addEventListener("change", (e) => {
    state.collageRunPolish = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("btn-col-run")?.addEventListener("click", async () => {
    setBusy(
      t("正在构建多图 RGBA 拼贴", "Building RGBA Collage"),
      t("自动抠取前景并摆入可拖拽图层画布", "Cutting out foregrounds and placing layers on canvas")
    );
    try {
      const res = await callTool("create_collage", {
        imagePaths: state.collageQueue,
        autoCutoutForegrounds: state.collageAutoCutout !== false,
        runPolish: Boolean(state.collageRunPolish),
      });
      hydrate(res);
      state.activeModule = "extract"; // Open directly on interactive layer canvas for drag/resize/polish!
      toast(t("拼贴完成！现在可自由拖拽缩放每个元素并点击 Polish", "Collage ready! Drag, resize layers, or click Polish to unify lighting."), "accent");
    } catch (err: any) {
      toast(err?.message || t("拼贴失败", "Collage failed"), "error");
    } finally {
      clearBusy();
    }
  });
}

// ============================================================================
// 4. STICKER MAKER (Native RGBA + Connected-Component Auto-Slicing)
// ============================================================================

function renderStickersView({ state, esc, icons }: PanelHost): string {
  const proj = state.project;
  const stickers = proj?.stickers || [];
  const style = state.stickerStyle || "diecut-white";
  const count = state.stickerCount || 4;

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Sticker Maker · 原生透明贴纸工坊", "Sticker Maker · Native RGBA")}</h3>
              <p class="cf-card-sub">${t(
                "调用 Nano Banana 3 原生 RGBA 透明输出，并自动按连通域把整板贴纸裁切为每张独立透明 PNG。",
                "Generates native transparent RGBA sheets with Nano Banana 3 and auto-slices each sticker into an individual PNG."
              )}</p>
            </div>
            ${stickers.length ? `<button class="cf-btn cf-btn-primary" id="btn-stk-export">${icons.download} ${t("导出全套贴纸目录", "Export Sticker Pack")}</button>` : ""}
          </div>

          <textarea id="inp-stk-prompt" class="cf-prompt-textarea" rows="2" placeholder="${t(
            "描述你想做的贴纸主题：例如「一只戴着黑框眼镜喝冰美式的圆滚滚橘猫，4 个打工人日常表情：冲呀、摸鱼、下班、赞」…",
            "Describe your sticker theme, e.g., a chubby orange cat in black-rim glasses sipping iced coffee, 4 daily moods: Let's Go, Slacking, Off Work, Nice…"
          )}">${esc(state.stickerPrompt || "")}</textarea>

          <div class="cf-prompt-controls">
            <div class="cf-chip-row">
              ${[
                ["diecut-white", t("白边模切", "Die-Cut White")],
                ["holographic", t("全息镭射", "Holographic")],
                ["handdrawn", t("手绘插画", "Hand-Drawn")],
                ["3d-vinyl", t("3D 潮玩", "3D Vinyl")],
                ["clean-rgba", t("纯净无白边", "Clean RGBA")],
              ]
                .map(([id, lbl]) => `<button class="cf-chip ${style === id ? "is-active" : ""}" data-stk-style="${id}">${lbl}</button>`)
                .join("")}
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <select id="sel-stk-count" class="cf-select">
                ${[1, 4, 6, 9].map((n) => `<option value="${n}" ${count === n ? "selected" : ""}>${t(`${n} 张套组`, n === 1 ? "1 Sticker" : `${n} Stickers`)}</option>`).join("")}
              </select>
              <button class="cf-btn cf-btn-primary" id="btn-stk-run">${icons.spark} ${t("生成并自动裁切", "Generate & Auto-Slice")}</button>
            </div>
          </div>
        </div>

        ${
          stickers.length
            ? `<div class="cf-card">
                <div class="cf-insp-label"><span>${t(`已自动裁切的独立 RGBA 透明贴纸（${stickers.length} 张）`, `Auto-Sliced Transparent RGBA Stickers (${stickers.length})`)}</span></div>
                <div class="cf-sticker-grid">
                  ${stickers
                    .map((s: any, idx: number) => {
                      const u = state.imageCache.get(s.path);
                      const label = s.name || `Sticker #${s.index ?? idx + 1}`;
                      return `<div class="cf-sticker-card">
                        <div class="cf-sticker-preview">${u ? `<img src="${u}" alt="${esc(label)}" />` : `<span class="mono">#${s.index ?? idx + 1}</span>`}</div>
                        <div class="mono" style="font-size:10.5px;color:var(--cf-text-2);display:flex;justify-content:space-between;gap:4px;">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(label)}</span><span>${s.width}×${s.height}</span>
                        </div>
                      </div>`;
                    })
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </div>
    </div>
  `;
}

function bindStickersEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render } = host;
  for (const s of state.project?.stickers || []) {
    if (!state.imageCache.has(s.path)) ensureAsset(s.path).then((u) => { if (u) render(); });
  }

  document.getElementById("inp-stk-prompt")?.addEventListener("input", (e) => {
    state.stickerPrompt = (e.target as HTMLTextAreaElement).value;
  });
  document.querySelectorAll<HTMLElement>("[data-stk-style]").forEach((el) => {
    el.addEventListener("click", () => {
      state.stickerStyle = el.dataset.stkStyle!;
      render();
    });
  });
  document.getElementById("sel-stk-count")?.addEventListener("change", (e) => {
    state.stickerCount = Number((e.target as HTMLSelectElement).value);
  });
  document.getElementById("btn-stk-run")?.addEventListener("click", async () => {
    setBusy(
      t("正在生成原生透明贴纸并自动裁切", "Generating & Auto-Slicing Stickers"),
      t("Nano Banana 3 透明 RGBA 生成 + 连通域自动分切", "Nano Banana 3 native RGBA generation + connected-component slicing")
    );
    try {
      const res = await callTool("create_stickers", {
        projectId: state.project?.id,
        prompt: state.stickerPrompt || "",
        imagePath: state.stagedImagePath || undefined,
        count: state.stickerCount || 4,
        style: state.stickerStyle || "diecut-white",
      });
      hydrate(res);
      for (const s of res.stickers || []) await ensureAsset(s.path);
      toast(t(`已生成并裁切出 ${res.stickers.length} 张独立透明 PNG 贴纸`, `Generated and sliced ${res.stickers.length} transparent PNG stickers`), "accent");
    } catch (err: any) {
      toast(err?.message || t("贴纸生成失败", "Sticker generation failed"), "error");
    } finally {
      clearBusy();
    }
  });
  document.getElementById("btn-stk-export")?.addEventListener("click", async () => {
    if (!state.project) return;
    const res = await callTool("export_project", { projectId: state.project.id, kind: "stickers_dir" });
    toast(t(`已导出全套贴纸到：${res.paths[0]}`, `Exported sticker pack to: ${res.paths[0]}`), "accent");
  });
}

// ============================================================================
// 5. IMAGE BRUSH (Multi-color Freehand Sketch-to-Image)
// ============================================================================

const BRUSH_SWATCHES = ["#e85432", "#e3a048", "#f4efe6", "#5b93e6", "#9f7aea", "#1a1d26"];

function renderBrushView({ state, esc, icons }: PanelHost): string {
  const proj = state.project;
  const baseUrl = proj?.brushBasePath ? state.imageCache.get(proj.brushBasePath) : null;
  const resUrl = proj?.brushResultPath ? state.imageCache.get(proj.brushResultPath) : null;
  const color = state.brushColor || "#e85432";
  const size = state.brushSize || 18;
  const strength = state.brushStrength || "balanced";

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Image Brush · 多色涂鸦画笔创作", "Image Brush · Sketch-to-Image")}</h3>
              <p class="cf-card-sub">${t(
                "在左侧画布涂抹色块或构图草图（可选叠底图），由 Nano Banana 3 按笔触实时渲染高清成图。",
                "Paint color blocks or loose sketches on the left canvas (with optional base image), then render high-res artwork with Nano Banana 3."
              )}</p>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="cf-btn" id="btn-brush-base">${t("载入底图", "Load Base")}</button>
              <input type="file" id="inp-brush-base" accept="image/*" style="display:none;" />
              <button class="cf-btn" id="btn-brush-clear">${t("清空画布", "Clear Canvas")}</button>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
            <div class="cf-swatch-row">
              ${BRUSH_SWATCHES.map(
                (c) =>
                  `<button class="cf-swatch-dot ${color === c && !state.brushEraser ? "is-active" : ""}" data-brush-col="${c}" style="background:${c};" title="${c}"></button>`
              ).join("")}
              <button class="cf-chip ${state.brushEraser ? "is-active" : ""}" id="btn-brush-eraser">${t("橡皮擦", "Eraser")}</button>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="mono" style="font-size:11px;color:var(--cf-text-2);">${t(`笔粗 ${size}px`, `Size ${size}px`)}</span>
              <input type="range" id="rng-brush-sz" min="4" max="72" value="${size}" style="width:96px;" />
              <select id="sel-brush-str" class="cf-select">
                <option value="faithful" ${strength === "faithful" ? "selected" : ""}>${t("严格贴合笔触", "Faithful to Sketch")}</option>
                <option value="balanced" ${strength === "balanced" ? "selected" : ""}>${t("均衡构图", "Balanced")}</option>
                <option value="creative" ${strength === "creative" ? "selected" : ""}>${t("创意发挥", "Creative")}</option>
              </select>
            </div>
          </div>

          <div class="cf-brush-grid">
            <div>
              <div class="cf-insp-label" style="margin-bottom:6px;"><span>${t("涂鸦画布 Sketch Input", "Sketch Input")}</span></div>
              <div class="cf-brush-canvas-wrap" id="cf-brush-wrap">
                ${baseUrl ? `<img src="${baseUrl}" alt="base" />` : ""}
                <canvas id="cf-brush-canvas" width="960" height="600"></canvas>
              </div>
            </div>
            <div>
              <div class="cf-insp-label" style="margin-bottom:6px;"><span>${t("生成成图 Output", "Output")}</span></div>
              <div class="cf-result-frame" style="aspect-ratio:16/10;min-height:0;">
                ${resUrl ? `<img src="${resUrl}" alt="brush result" />` : `<span style="color:var(--cf-text-3);">${t("绘制几笔后点击下方「按笔触生成」", "Sketch a few strokes, then click Render from Sketch below")}</span>`}
              </div>
            </div>
          </div>

          <div class="cf-prompt-row">
            <textarea id="inp-brush-prompt" class="cf-prompt-textarea" rows="1" placeholder="${t(
              "描述你想把这幅涂鸦渲染成什么风格和材质（例如：电影级微缩陶土模型、落日剪影海滩、日系水彩插画）…",
              "Describe the target style and materials (e.g., cinematic clay miniature, sunset silhouette beach, Japanese watercolor)…"
            )}">${esc(state.brushPrompt || "")}</textarea>
            <button class="cf-btn cf-btn-primary" id="btn-brush-run" style="height:40px;padding:0 16px;">${icons.spark} ${t("按笔触生成", "Render from Sketch")}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function bindBrushEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render } = host;
  if (state.project?.brushResultPath && !state.imageCache.has(state.project.brushResultPath)) {
    ensureAsset(state.project.brushResultPath).then((u) => { if (u) render(); });
  }

  const canvas = document.getElementById("cf-brush-canvas") as HTMLCanvasElement | null;
  if (canvas) {
    const ctx = canvas.getContext("2d")!;
    if (state.brushSnapshotDataUrl) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0);
      img.src = state.brushSnapshotDataUrl;
    }

    let drawing = false;
    let lastX = 0;
    let lastY = 0;
    const toPos = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - r.left) / r.width) * canvas.width,
        y: ((e.clientY - r.top) / r.height) * canvas.height,
      };
    };

    canvas.addEventListener("pointerdown", (e) => {
      drawing = true;
      const p = toPos(e);
      lastX = p.x;
      lastY = p.y;
      ctx.save();
      ctx.globalCompositeOperation = state.brushEraser ? "destination-out" : "source-over";
      ctx.fillStyle = state.brushColor || "#E85432";
      ctx.beginPath();
      ctx.arc(p.x, p.y, (state.brushSize || 18) / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drawing) return;
      const p = toPos(e);
      ctx.save();
      ctx.globalCompositeOperation = state.brushEraser ? "destination-out" : "source-over";
      ctx.strokeStyle = state.brushColor || "#E85432";
      ctx.lineWidth = state.brushSize || 18;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.restore();
      lastX = p.x;
      lastY = p.y;
    });
    window.addEventListener(
      "pointerup",
      () => {
        if (drawing) {
          drawing = false;
          state.brushSnapshotDataUrl = canvas.toDataURL("image/png");
        }
      },
      { signal: host.renderSignal }
    );
  }

  document.querySelectorAll<HTMLElement>("[data-brush-col]").forEach((el) => {
    el.addEventListener("click", () => {
      state.brushColor = el.dataset.brushCol!;
      state.brushEraser = false;
      render();
    });
  });
  document.getElementById("btn-brush-eraser")?.addEventListener("click", () => {
    state.brushEraser = !state.brushEraser;
    render();
  });
  document.getElementById("rng-brush-sz")?.addEventListener("input", (e) => {
    state.brushSize = Number((e.target as HTMLInputElement).value);
  });
  document.getElementById("sel-brush-str")?.addEventListener("change", (e) => {
    state.brushStrength = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("inp-brush-prompt")?.addEventListener("input", (e) => {
    state.brushPrompt = (e.target as HTMLTextAreaElement).value;
  });
  document.getElementById("btn-brush-clear")?.addEventListener("click", () => {
    state.brushSnapshotDataUrl = null;
    render();
  });
  document.getElementById("btn-brush-base")?.addEventListener("click", () => {
    document.getElementById("inp-brush-base")?.click();
  });
  document.getElementById("inp-brush-base")?.addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    try {
      const dataUrl = await fileToDataUrl(f);
      const up = await callTool("studio_upload_image", { name: f.name, dataUrl, projectId: state.project?.id });
      state.imageCache.set(up.path, dataUrl);
      if (state.project) state.project.brushBasePath = up.path;
      else state.brushBaseTemp = up.path;
      render();
    } catch (err: any) {
      toast(err?.message || t("底图上传失败", "Failed to upload base image"), "error");
    } finally {
      input.value = "";
    }
  });

  document.getElementById("btn-brush-run")?.addEventListener("click", async () => {
    const cv = document.getElementById("cf-brush-canvas") as HTMLCanvasElement | null;
    const sketchDataUrl = cv ? cv.toDataURL("image/png") : state.brushSnapshotDataUrl;
    if (!sketchDataUrl) return toast(t("请先在画布上涂抹几笔", "Draw a few strokes on the canvas first"), "error");
    setBusy(
      t("Image Brush 正在按笔触渲染", "Rendering Image Brush"),
      t("Nano Banana 3 融合涂鸦色彩构图与场景光影", "Nano Banana 3 blending sketch composition and lighting")
    );
    try {
      const res = await callTool("studio_run_brush", {
        projectId: state.project?.id,
        sketchDataUrl,
        baseImagePath: state.project?.brushBasePath || state.brushBaseTemp || undefined,
        prompt: state.brushPrompt || "",
        strength: state.brushStrength || "balanced",
      });
      hydrate(res);
      await ensureAsset(res.outPath);
      toast(t("涂鸦成图渲染完成！", "Sketch rendered!"), "accent");
    } catch (err: any) {
      toast(err?.message || t("渲染失败", "Render failed"), "error");
    } finally {
      clearBusy();
    }
  });
}

// ============================================================================
// 6. FORM FILL (Sculpted Object/Material Typography)
// ============================================================================

const DEFAULT_FORM_FILL_MATERIAL = "glossy ripe red heirloom tomatoes with fresh green stems";

function getMaterialPresets(): Array<[string, string]> {
  return [
    [t("番茄雕塑", "Heirloom Tomato"), DEFAULT_FORM_FILL_MATERIAL],
    [t("琥珀玻璃", "Amber Glass"), "translucent warm amber blown glass with caustic light reflections"],
    [t("青花瓷器", "Blue Porcelain"), "glossy hand-painted cobalt blue and white Chinese porcelain ceramic"],
    [t("液态铬金", "Liquid Chrome"), "sculptural molten chrome silver liquid metal with studio specular rim lighting"],
    [t("蓬松积云", "Sunlit Clouds"), "fluffy sunlit cumulus clouds sculpted in golden hour light"],
  ];
}

function renderFormFillView({ state, esc, icons }: PanelHost): string {
  const proj = state.project;
  const text = state.ffText ?? proj?.formFillText ?? "CRAFT";
  const material = state.ffMaterial ?? proj?.formFillMaterial ?? DEFAULT_FORM_FILL_MATERIAL;
  const bgMode = state.ffBgMode || "studio-dark";
  const ar = state.ffAspectRatio || "16:9";
  const resUrl = proj?.formFillPath ? state.imageCache.get(proj.formFillPath) : null;

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Form Fill · 物体与材质创意塑字", "Form Fill · Sculpted Typography")}</h3>
              <p class="cf-card-sub">${t(
                "输入文字与物体材质，用 Nano Banana 3 生成雕塑感强、字形清晰可辨的创意字（支持透明 RGBA 导出）。",
                "Enter text and a material to sculpt legible, tactile 3D typography with Nano Banana 3 (supports transparent RGBA)."
              )}</p>
            </div>
          </div>

          <div class="cf-grid-2" style="grid-template-columns:1fr 2fr;gap:10px;">
            <label class="cf-field">
              <span class="cf-field-label">${t("塑形文字", "Text")}</span>
              <input id="inp-ff-text" class="cf-input" style="font-weight:700;font-size:14px;" value="${esc(text)}" placeholder="TOMATO / CRAFT" />
            </label>
            <label class="cf-field">
              <span class="cf-field-label">${t("材质 / 物体形态", "Material / Object")}</span>
              <input id="inp-ff-mat" class="cf-input" value="${esc(material)}" placeholder="${t("例如：成熟的红番茄 / 磨砂琥珀玻璃 / 青花瓷", "e.g., ripe red heirloom tomatoes / frosted amber glass / porcelain")}" />
            </label>
          </div>

          <div class="cf-chip-row">
            ${getMaterialPresets().map(
              ([lbl, val]) => `<button class="cf-chip" data-ff-preset="${esc(val)}">${lbl}</button>`
            ).join("")}
          </div>

          <div class="cf-prompt-controls">
            <div style="display:flex;gap:8px;align-items:center;">
              <select id="sel-ff-bg" class="cf-select">
                <option value="studio-dark" ${bgMode === "studio-dark" ? "selected" : ""}>${t("暗黑影棚背景", "Dark Studio")}</option>
                <option value="cream-paper" ${bgMode === "cream-paper" ? "selected" : ""}>${t("暖白纸纹桌面", "Warm Paper")}</option>
                <option value="transparent" ${bgMode === "transparent" ? "selected" : ""}>${t("原生透明 RGBA", "Transparent RGBA")}</option>
              </select>
              <select id="sel-ff-ar" class="cf-select">
                ${["16:9", "1:1", "5:2", "9:16"].map((x) => `<option value="${x}" ${ar === x ? "selected" : ""}>${x}</option>`).join("")}
              </select>
            </div>
            <button class="cf-btn cf-btn-primary" id="btn-ff-run">${icons.spark} ${t("生成材质塑字", "Sculpt Typography")}</button>
          </div>

          <div class="cf-result-frame">
            ${resUrl ? `<img src="${resUrl}" alt="form fill" />` : `<span style="color:var(--cf-text-3);">${t("填入文字并点选材质预设，即可生成 Flow 风格的立体材质塑字", "Enter text and pick a material preset to generate sculpted Flow-style typography")}</span>`}
          </div>
        </div>
      </div>
    </div>
  `;
}

function bindFormFillEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render } = host;
  if (state.project?.formFillPath && !state.imageCache.has(state.project.formFillPath)) {
    ensureAsset(state.project.formFillPath).then((u) => { if (u) render(); });
  }

  document.getElementById("inp-ff-text")?.addEventListener("input", (e) => {
    state.ffText = (e.target as HTMLInputElement).value;
  });
  document.getElementById("inp-ff-mat")?.addEventListener("input", (e) => {
    state.ffMaterial = (e.target as HTMLInputElement).value;
  });
  document.querySelectorAll<HTMLElement>("[data-ff-preset]").forEach((el) => {
    el.addEventListener("click", () => {
      state.ffMaterial = el.dataset.ffPreset!;
      render();
    });
  });
  document.getElementById("sel-ff-bg")?.addEventListener("change", (e) => {
    state.ffBgMode = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-ff-ar")?.addEventListener("change", (e) => {
    state.ffAspectRatio = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("btn-ff-run")?.addEventListener("click", async () => {
    const text = (state.ffText ?? state.project?.formFillText ?? "CRAFT").trim();
    const material = (state.ffMaterial ?? state.project?.formFillMaterial ?? DEFAULT_FORM_FILL_MATERIAL).trim();
    setBusy(t(`正在塑形文字「${text}」`, `Sculpting "${text}"`), t(`材质：${material.slice(0, 40)}`, `Material: ${material.slice(0, 40)}`));
    try {
      const res = await callTool("create_form_fill", {
        projectId: state.project?.id,
        text,
        material,
        backgroundMode: state.ffBgMode || "studio-dark",
        aspectRatio: state.ffAspectRatio || "16:9",
      });
      hydrate(res);
      await ensureAsset(res.outPath);
      toast(t("Form Fill 材质塑字已生成", "Form Fill typography generated"), "accent");
    } catch (err: any) {
      toast(err?.message || t("生成失败", "Generation failed"), "error");
    } finally {
      clearBusy();
    }
  });
}

// ============================================================================
// 7. BLUEPRINT EDITOR (Interactive 2D Floorplan <-> 3D Room Redesign)
// ============================================================================

function renderBlueprintView({ state, esc, icons }: PanelHost): string {
  const bp = state.project?.blueprint || null;
  const origUrl = bp?.sourcePath ? state.imageCache.get(bp.sourcePath) : null;
  const renUrl = bp?.renderedPath ? state.imageCache.get(bp.renderedPath) : null;
  const selItem = bp?.items?.find((i: any) => i.id === state.bpSelectedId) || bp?.items?.[0] || null;

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Blueprint Editor · 2D 平面图联动改空间", "Blueprint · 2D Floorplan to 3D Room")}</h3>
              <p class="cf-card-sub">${t(
                "上传一张室内照片 → 提取可拖拽 2D 家具平面图 → 拖动/旋转/增删家具后一键重绘真实 3D 透视与光影。",
                "Upload a room photo → extract a draggable 2D floorplan → move, rotate, or add furniture, then re-render realistic 3D perspective and lighting."
              )}</p>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="cf-btn" id="btn-bp-upload">${icons.plus} ${t("上传房间照片", "Upload Room")}</button>
              <input type="file" id="inp-bp-file" accept="image/*" style="display:none;" />
            </div>
          </div>

          ${
            !bp
              ? `<div style="padding:40px 20px;text-align:center;color:var(--cf-text-2);">
                  ${t(
                    "上传或选择一张室内/空间照片，系统将用 Gemini 视觉解析出 2D 平面家具布局供你直接拖拽重排。",
                    "Upload a room or interior photo to extract an interactive 2D furniture layout with Gemini vision."
                  )}
                </div>`
              : `
                <div class="cf-brush-grid">
                  <div>
                    <div class="cf-insp-label" style="margin-bottom:6px;">
                      <span>${renUrl && !state.bpShowOrig ? t("重绘后空间 Result", "Redesigned Room") : t("原始房间照片 Original", "Original Room")}</span>
                      ${renUrl && origUrl ? `<button class="cf-chip" id="btn-bp-toggle-orig">${state.bpShowOrig ? t("看重绘结果", "View Result") : t("看原图", "View Original")}</button>` : ""}
                    </div>
                    <div class="cf-result-frame" style="aspect-ratio:4/3;min-height:0;">
                      <img src="${(state.bpShowOrig ? origUrl : renUrl || origUrl) || ""}" alt="room" />
                    </div>
                  </div>
                  <div>
                    <div class="cf-insp-label" style="margin-bottom:6px;">
                      <span>${t(`2D 交互平面图 · ${esc(bp.roomName)} (${bp.items.length} 件)`, `2D Floorplan · ${esc(bp.roomName)} (${bp.items.length})`)}</span>
                      <button class="cf-chip" id="btn-bp-add-item">${icons.plus} ${t("加家具", "Add Item")}</button>
                    </div>
                    <div class="cf-blueprint-board" id="cf-bp-board">
                      <span class="cf-bp-wall-label top">${t("FAR WALL (背景墙)", "FAR WALL")}</span>
                      <span class="cf-bp-wall-label bottom">${t("▲ CAMERA VIEW (相机方向)", "▲ CAMERA VIEW")}</span>
                      ${bp.items
                        .map((it: any) => {
                          const isSel = selItem?.id === it.id;
                          const xp = Math.max(0, Math.min(96, Number(it.xPct ?? it.x ?? 40) || 0));
                          const yp = Math.max(0, Math.min(96, Number(it.yPct ?? it.y ?? 40) || 0));
                          const wp = Math.max(4, Math.min(80, Number(it.wPct ?? it.w ?? 18) || 18));
                          const hp = Math.max(4, Math.min(80, Number(it.hPct ?? it.h ?? 16) || 16));
                          const rot = Number.isFinite(Number(it.rotation)) ? Number(it.rotation) : 0;
                          const nm = it.name || it.label || "Item";
                          return `<div
                            class="cf-bp-item ${isSel ? "is-selected" : ""}"
                            data-bp-id="${esc(it.id)}"
                            style="left:${xp}%;top:${yp}%;width:${wp}%;height:${hp}%;transform:rotate(${rot}deg);"
                          >
                            <span class="cf-bp-item-name">${esc(nm)}</span>
                            <span class="cf-bp-item-cat">${esc(it.category || "")}</span>
                          </div>`;
                        })
                        .join("")}
                    </div>
                  </div>
                </div>

                ${
                  selItem
                    ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:var(--cf-r-sm);background:var(--cf-raised);border:1px solid var(--cf-line);">
                        <strong style="font-size:12px;">${t("选中：", "Selected: ")}${esc(selItem.name || selItem.label || "Item")}</strong>
                        <span class="mono" style="font-size:11px;color:var(--cf-text-2);">(${Math.round(selItem.xPct ?? selItem.x ?? 0)}%, ${Math.round(selItem.yPct ?? selItem.y ?? 0)}%) · ${selItem.rotation || 0}°</span>
                        <button class="cf-chip" id="btn-bp-rot-l">↺ -15°</button>
                        <button class="cf-chip" id="btn-bp-rot-r">↻ +15°</button>
                        <button class="cf-chip" id="btn-bp-del-item">${t("移除家具", "Remove Item")}</button>
                      </div>`
                    : ""
                }

                <div class="cf-prompt-row">
                  <input id="inp-bp-prompt" class="cf-input" value="${esc(state.bpPrompt || "")}" placeholder="${t("可选空间风格补充（例如：保持原有墙面与地板，改为清晨自然阳光）…", "Optional style notes (e.g., keep walls and floor, switch to warm morning sunlight)…")}" />
                  <button class="cf-btn cf-btn-primary" id="btn-bp-render" style="height:32px;padding:0 16px;">${icons.spark} ${t("按新平面重绘空间", "Re-render Room")}</button>
                </div>
              `
          }
        </div>
      </div>
    </div>
  `;
}

function bindBlueprintEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, scheduleSave, setBusy, clearBusy, toast, render } = host;
  const bp = state.project?.blueprint;
  if (bp?.sourcePath && !state.imageCache.has(bp.sourcePath)) ensureAsset(bp.sourcePath).then((u) => { if (u) render(); });
  if (bp?.renderedPath && !state.imageCache.has(bp.renderedPath)) ensureAsset(bp.renderedPath).then((u) => { if (u) render(); });

  document.getElementById("btn-bp-upload")?.addEventListener("click", () => {
    document.getElementById("inp-bp-file")?.click();
  });
  document.getElementById("inp-bp-file")?.addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    try {
      const dataUrl = await fileToDataUrl(f);
      setBusy(
        t("正在解析房间照片的 2D 平面布局", "Analyzing 2D Floorplan"),
        t("Gemini 3.6 Flash 识别家具位置、尺寸与相机朝向", "Gemini 3.6 Flash detecting furniture positions, scale, and camera angle")
      );
      const res = await callTool("blueprint_studio", {
        projectId: state.project?.id,
        action: "analyze",
        dataUrl,
      });
      hydrate(res);
      state.bpSelectedId = res.blueprint?.items?.[0]?.id || null;
      toast(t(`已解析出 ${res.blueprint?.items?.length || 0} 件可拖拽家具`, `Detected ${res.blueprint?.items?.length || 0} draggable furniture items`), "accent");
    } catch (err: any) {
      toast(err?.message || t("解析失败", "Analysis failed"), "error");
    } finally {
      clearBusy();
      input.value = "";
    }
  });

  document.getElementById("btn-bp-toggle-orig")?.addEventListener("click", () => {
    state.bpShowOrig = !state.bpShowOrig;
    render();
  });
  document.getElementById("inp-bp-prompt")?.addEventListener("input", (e) => {
    state.bpPrompt = (e.target as HTMLInputElement).value;
  });

  if (bp) {
    const board = document.getElementById("cf-bp-board");
    board?.querySelectorAll<HTMLElement>("[data-bp-id]").forEach((el) => {
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const id = el.dataset.bpId!;
        state.bpSelectedId = id;
        const item = bp.items.find((x: any) => x.id === id);
        if (!item || !board) return;
        const rect = board.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const initX = item.xPct;
        const initY = item.yPct;
        let moved = false;
        host.setPointerEditing?.(true);

        const onMove = (ev: PointerEvent) => {
          const nextX = Math.max(2, Math.min(92 - item.wPct, initX + ((ev.clientX - startX) / rect.width) * 100));
          const nextY = Math.max(4, Math.min(92 - item.hPct, initY + ((ev.clientY - startY) / rect.height) * 100));
          if (!moved && (Math.abs(nextX - item.xPct) > 0.01 || Math.abs(nextY - item.yPct) > 0.01)) {
            moved = true;
            host.markDirtyNow?.(false);
          }
          item.xPct = nextX;
          item.yPct = nextY;
          el.style.left = `${item.xPct}%`;
          el.style.top = `${item.yPct}%`;
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          host.setPointerEditing?.(false);
          if (moved) scheduleSave(false);
          render();
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      });
    });

    const selItem = bp.items.find((i: any) => i.id === state.bpSelectedId) || bp.items[0];
    document.getElementById("btn-bp-rot-l")?.addEventListener("click", () => {
      if (selItem) {
        selItem.rotation = ((selItem.rotation || 0) - 15) % 360;
        scheduleSave(false);
        render();
      }
    });
    document.getElementById("btn-bp-rot-r")?.addEventListener("click", () => {
      if (selItem) {
        selItem.rotation = ((selItem.rotation || 0) + 15) % 360;
        scheduleSave(false);
        render();
      }
    });
    document.getElementById("btn-bp-del-item")?.addEventListener("click", () => {
      if (selItem) {
        bp.items = bp.items.filter((x: any) => x.id !== selItem.id);
        state.bpSelectedId = bp.items[0]?.id || null;
        scheduleSave(false);
        render();
      }
    });
    document.getElementById("btn-bp-add-item")?.addEventListener("click", () => {
      const next = {
        id: `item_${Date.now().toString(36)}`,
        name: "Floor Lamp",
        category: "lighting",
        xPct: 40,
        yPct: 40,
        wPct: 14,
        hPct: 14,
        rotation: 0,
      };
      bp.items.push(next);
      state.bpSelectedId = next.id;
      scheduleSave(false);
      render();
    });
    document.getElementById("btn-bp-render")?.addEventListener("click", async () => {
      setBusy(
        t("正在按 2D 平面图重绘真实空间", "Re-rendering 3D Room"),
        t("Nano Banana 3 重新计算透视、家具朝向与环境光影", "Nano Banana 3 updating perspective, placement, and lighting")
      );
      try {
        const res = await callTool("blueprint_studio", {
          projectId: state.project.id,
          action: "render",
          items: bp.items,
          prompt: state.bpPrompt || "",
        });
        hydrate(res);
        state.bpShowOrig = false;
        await ensureAsset(res.outPath);
        toast(t("空间重绘完成！", "Room redesign complete!"), "accent");
      } catch (err: any) {
        toast(err?.message || t("重绘失败", "Re-render failed"), "error");
      } finally {
        clearBusy();
      }
    });
  }
}

// ============================================================================
// 8. VIDEO STUDIO (Pluggable Veo 3.1 / Sora / Built-in Kinetic Motion)
// ============================================================================

function renderVideoView({ state, esc, icons }: PanelHost): string {
  const proj = state.project;
  const clips = proj?.videoClips || [];
  const latest = clips[clips.length - 1] || null;
  const latestUrl = latest ? state.imageCache.get(latest.path) : null;
  const provider = state.vidProvider === "kinetic" ? "kinetic" : state.vidProvider === "flow" ? "flow"
    : state.vidProvider === "veo" ? "veo" : state.apiStatus?.configured ? "omni" : "flow";
  const isFlow = provider === "flow";
  const operation =
    provider === "omni" && (state.vidOperation === "extend" || state.vidOperation === "edit")
      ? state.vidOperation
      : "generate";
  const ar = state.vidAspectRatio || "16:9";
  const res = state.vidResolution || "720p";
  const dur = Number(state.vidDuration) || (provider === "kinetic" ? 4 : 5);
  const motion = state.vidMotion || "orbit";
  const useIngs = state.vidUseIngredients !== false;
  const activeIngCount = (state.ingredients || []).filter((i: any) => i.active).length;
  const selectedClipId = state.vidSourceClipId || latest?.id || "";

  const isOmni = provider === "omni";
  const isModifyOp = isOmni && (operation === "extend" || operation === "edit");
  const promptPlaceholder =
    isFlow ? t("描述画面、动作、运镜和声音…", "Describe the scene, motion, camera and sound…")
    : operation === "extend"
      ? t(
          "续写下一段动作（可留空自动顺延）：例如「镜头继续向前推进穿过云雾，远处暖金色灯塔亮起，海风声渐强」…",
          "Continue the shot (leave blank to auto-continue): e.g., camera pushes forward through mist as a warm lighthouse glows ahead, ocean wind rising…"
        )
      : operation === "edit"
      ? t(
          "对话改视频指令：例如「保持人物动作与机位不变，把白天街道改成雨夜霓虹反射，服装换成米白色风衣」…",
          "Edit instruction: e.g., keep motion and camera angle, change daylight street to rainy neon night, switch outfit to cream trench coat…"
        )
      : t(
          "描述电影镜头画面、运镜与音效：例如「缓慢航拍推进，阳光洒在蒸汽升腾的京都清晨茶室，轻柔鸟鸣与木地板脚步声」…",
          "Describe shot visuals, camera motion, and audio: e.g., slow dolly-in over a sunlit Kyoto teahouse at dawn, gentle birdsong and wooden footsteps…"
        );

  const actionLabel =
    operation === "extend"
      ? t("续写延长镜头", "Extend Clip")
      : operation === "edit"
      ? t("对话精修视频", "Apply Video Edit")
      : isOmni
      ? t("生成 AI 视频（含原声）", "Generate Video + Audio")
      : t("生成视频镜头", "Generate Video");

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head cf-video-head">
            <div>
              <h3 class="cf-card-title">${t("视频工坊", "Video Studio")}</h3>
              <p class="cf-card-sub">${isFlow
                ? t("使用自己的 Google Flow 会员积分，取回的视频会加入时间线。", "Use your Google Flow credits. Imported clips appear on your timeline.")
                : isOmni ? t("Omni API 支持 3–15 秒视频、首尾帧与续写。按所选 API 服务计费。", "Omni API supports 3–15s clips, keyframes and extensions. API billing applies.")
                : provider === "kinetic" ? t("本机渲染，无需联网。", "Local rendering works offline.") : t("使用单独配置的 Veo 服务。", "Uses the configured Veo service.")}</p>
            </div>
            <div class="cf-seg" style="flex-wrap:wrap;max-width:100%">
              <button class="cf-seg-btn ${isFlow ? "is-active" : ""}" data-vid-prov="flow">Google Flow</button>
              ${state.apiStatus?.configured ? `<button class="cf-seg-btn ${isOmni ? "is-active" : ""}" data-vid-prov="omni">Omni API</button>` : ""}
              <button class="cf-seg-btn ${provider === "kinetic" ? "is-active" : ""}" data-vid-prov="kinetic">${t("Kinetic 本地", "Kinetic Local")}</button>
              ${state.apiStatus?.veoConfigured || state.apiStatus?.configured ? `<button class="cf-seg-btn ${provider === "veo" ? "is-active" : ""}" data-vid-prov="veo">${state.apiStatus?.effectiveAuthMode === "vertex_adc" ? "Veo 3.1 GA (Vertex)" : t("自定义 Veo", "Custom Veo")}</button>` : ""}
            </div>
          </div>

          ${
            isOmni
              ? `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div class="cf-seg">
                <button class="cf-seg-btn ${operation === "generate" ? "is-active" : ""}" data-vid-op="generate">${t("生成新镜头", "Generate")}</button>
                <button class="cf-seg-btn ${operation === "extend" ? "is-active" : ""}" data-vid-op="extend">${t("续写延长 Extend", "Extend")}</button>
                <button class="cf-seg-btn ${operation === "edit" ? "is-active" : ""}" data-vid-op="edit">${t("对话改视频 Edit", "Conversational Edit")}</button>
              </div>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--cf-text-2);cursor:pointer;">
                <input type="checkbox" id="chk-vid-ings" ${useIngs ? "checked" : ""} />
                <span>${t(`自动注入参考库 Ingredients（已启用 ${Math.min(6, activeIngCount)} / 6）`, `Use active Ingredients (${Math.min(6, activeIngCount)} / 6)`)}</span>
              </label>
            </div>
          `
              : ""
          }

          <textarea id="inp-vid-prompt" class="cf-prompt-textarea" rows="2" ${isFlow ? 'data-flow-compose="video" maxlength="5000"' : ""} aria-label="${t("视频提示词", "Video prompt")}" placeholder="${esc(promptPlaceholder)}">${esc(isFlow ? state.flowDrafts.video : state.vidPrompt || "")}</textarea>

          ${isFlow ? flowAction("video", false, latest?.provider === "Google Flow") : `
          ${
            provider === "veo" && !state.apiStatus?.veoConfigured
              ? `<div style="font-size:11.5px;color:var(--cf-text-2);background:var(--cf-raised);border:1px solid var(--cf-line);border-radius:8px;padding:8px 10px;">
                   ${t(
                     `提示：Gemini Developer API 已下线旧版 <span class="mono">veo-3.1-*-preview</span>。建议直接切回 <strong>Omni 1.2 Flash</strong>，或在右上角「AI 生成服务」切到 <strong>Vertex AI (ADC)</strong> 原生解锁官方 <strong>Veo 3.1 GA</strong>（<span class="mono">veo-3.1-generate-001</span>）。`,
                     `Note: Gemini Developer API retired legacy <span class="mono">veo-3.1-*-preview</span>. Switch back to <strong>Omni 1.2 Flash</strong>, or enable <strong>Vertex AI (ADC)</strong> in AI generation settings to unlock official <strong>Veo 3.1 GA</strong> (<span class="mono">veo-3.1-generate-001</span>).`
                   )}
                 </div>`
              : ""
          }

          ${
            isModifyOp
              ? `
            <div class="cf-grid-2">
              <label class="cf-field">
                <span class="cf-field-label">${t("选择工程内源镜头（优先使用 Interaction ID 零上传续写/编辑）", "Project source clip (uses zero-upload Interaction ID when available)")}</span>
                <select id="sel-vid-src-clip" class="cf-select">
                  <option value="">${t("— 选择已有视频镜头 —", "— Select existing clip —")}</option>
                  ${[...clips]
                    .reverse()
                    .map(
                      (c: any) =>
                        `<option value="${esc(c.id)}" ${selectedClipId === c.id ? "selected" : ""}>${esc(c.title)} (${c.durationSec || 5}s${c.interactionId ? " · Omni ID" : t(" · 本地文件", " · Local file")})</option>`
                    )
                    .join("")}
                </select>
              </label>
              <label class="cf-field">
                <span class="cf-field-label">${t("或输入任意本地源视频路径（MP4/WebM ≤24 MB）", "Or enter a local video path (MP4/WebM ≤24 MB)")}</span>
                <input id="inp-vid-src-path" class="cf-input mono" value="${esc(state.vidSourceVideoPath || "")}" placeholder="${t("留空则使用左侧所选工程镜头", "Leave blank to use selected clip")}" />
              </label>
            </div>
          `
              : `
            <div class="cf-grid-2">
              <label class="cf-field">
                <span class="cf-field-label">${t("起始帧 Start Frame（可选；支持 Frames-to-Video）", "Start Frame (optional · Frames-to-Video)")}</span>
                <div style="display:flex;gap:5px;">
                  <input id="inp-vid-start" class="cf-input mono" value="${esc(state.vidStartPath || "")}" placeholder="${t("本地图片路径", "Local image path")}" />
                  ${proj?.polishedPath || proj?.latestPreviewPath ? `<button class="cf-chip" id="btn-vid-use-cur">${t("用当前成图", "Use Current")}</button>` : ""}
                </div>
              </label>
              <label class="cf-field">
                <span class="cf-field-label">${t("结束帧 End Frame（Omni 1.2 Flash / Veo 首尾帧插值可选）", "End Frame (optional · Omni 1.2 Flash / Veo)")}</span>
                <input id="inp-vid-end" class="cf-input mono" value="${esc(state.vidEndPath || "")}" placeholder="${t("可选尾帧图片路径（3–10s）", "Optional end frame path (3–10s)")}" ${provider === "kinetic" ? "disabled" : ""} />
              </label>
            </div>
          `
          }

          <div class="cf-prompt-controls">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <select id="sel-vid-ar" class="cf-select">
                <option value="16:9" ${ar === "16:9" ? "selected" : ""}>${t("16:9 横屏", "16:9 Landscape")}</option>
                <option value="9:16" ${ar === "9:16" ? "selected" : ""}>${t("9:16 竖屏", "9:16 Portrait")}</option>
                ${provider === "kinetic" ? `<option value="1:1" ${ar === "1:1" ? "selected" : ""}>${t("1:1 方形", "1:1 Square")}</option>` : ""}
              </select>
              ${
                isOmni
                  ? `
                <select id="sel-vid-res" class="cf-select">
                  <option value="360p" ${res === "360p" ? "selected" : ""}>${t("360p 极速草稿", "360p Fast Draft")}</option>
                  <option value="720p" ${res === "720p" ? "selected" : ""}>${t("720p 高清", "720p HD")}</option>
                  <option value="1080p" ${res === "1080p" ? "selected" : ""}>${t("1080p 全高清", "1080p Full HD")}</option>
                  <option value="4k" ${res === "4k" ? "selected" : ""}>${t("4K 超清", "4K Ultra HD")}</option>
                </select>
                <select id="sel-vid-dur" class="cf-select">
                  <option value="3" ${dur === 3 ? "selected" : ""}>${t("3 秒", "3s")}</option>
                  <option value="5" ${dur === 5 ? "selected" : ""}>${t("5 秒", "5s")}</option>
                  <option value="8" ${dur === 8 ? "selected" : ""}>${t("8 秒", "8s")}</option>
                  <option value="10" ${dur === 10 ? "selected" : ""}>${t("10 秒", "10s")}</option>
                  ${operation === "generate" ? `<option value="15" ${dur === 15 ? "selected" : ""}>${t("15 秒", "15s")}</option>` : ""}
                </select>
              `
                  : `
                <select id="sel-vid-dur" class="cf-select">
                  <option value="4" ${dur === 4 ? "selected" : ""}>${t("4 秒", "4s")}</option>
                  <option value="6" ${dur === 6 ? "selected" : ""}>${t("6 秒", "6s")}</option>
                  <option value="8" ${dur === 8 ? "selected" : ""}>${t("8 秒", "8s")}</option>
                </select>
                ${
                  provider === "kinetic"
                    ? `
                  <select id="sel-vid-motion" class="cf-select">
                    <option value="orbit" ${motion === "orbit" ? "selected" : ""}>${t("运镜：Orbit / 2.5D", "Motion: Orbit / 2.5D")}</option>
                    <option value="dolly-in" ${motion === "dolly-in" ? "selected" : ""}>${t("运镜：推近 Zoom In", "Motion: Zoom In")}</option>
                    <option value="zoom-out" ${motion === "zoom-out" ? "selected" : ""}>${t("运镜：拉远 Zoom Out", "Motion: Zoom Out")}</option>
                    <option value="pan-horizontal" ${motion === "pan-horizontal" ? "selected" : ""}>${t("运镜：横移 Pan", "Motion: Pan")}</option>
                  </select>
                `
                    : ""
                }
              `
              }
            </div>
            <button class="cf-btn cf-btn-primary" id="btn-vid-run">${icons.spark} ${actionLabel}</button>
          </div>

          `}

          ${
            latest
              ? (() => {
                  const loadErr = state.assetErrors?.get?.(latest.path) || "";
                  const isLoading = Boolean(state.loadingAssets?.has?.(latest.path));
                  const fallbackHtml = latestUrl
                    ? `<video class="cf-video-player" src="${latestUrl}" controls playsinline></video>`
                    : `<div class="cf-hint" style="padding:10px 12px;border:1px solid var(--cf-border);border-radius:8px;background:var(--cf-surface-2);font-size:11px;color:var(--cf-text-2);">${
                        isLoading
                          ? t("正在载入视频预览…", "Loading video preview…")
                          : loadErr
                          ? esc(loadErr)
                          : t("视频暂未载入内联预览（本地文件路径见下方）。", "Inline preview unavailable (local file path shown below).")
                      }</div>`;
                  return `${fallbackHtml}
                 <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                   <details class="cf-clip-info">
                     <summary>${esc(latest.provider)}${latest.resolution ? ` · ${esc(latest.resolution)}` : ""}${Number.isFinite(latest.durationSec) ? " · " + Number(latest.durationSec.toFixed(1)) + t(" 秒","s") : ""}${latest.hasNativeAudio ? t(" · 原声", " · Audio") : ""}</summary>
                     <span class="mono">${esc(latest.path)}</span>
                   </details>
                   <div style="display:flex;gap:6px;flex-wrap:wrap;">
                     ${!isFlow && state.apiStatus?.configured ? `<button class="cf-chip" id="btn-vid-quick-extend">${t("续写延长 →", "Extend →")}</button>
                     <button class="cf-chip" id="btn-vid-quick-edit">${t("对话精修 →", "Edit Clip →")}</button>` : ""}
                     <button class="cf-btn" id="btn-vid-goto-tl">${t("查看时间线 →", "Open timeline →")}</button>
                   </div>
                 </div>`;
                })()
              : ""
          }
        </div>
      </div>
    </div>
  `;
}

function bindVideoEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, setBusy, clearBusy, toast, render } = host;
  const last = state.project?.videoClips?.[state.project.videoClips.length - 1];
  if (last && !state.imageCache.has(last.path) && !state.failedAssets?.has?.(last.path)) {
    ensureAsset(last.path).then(() => render());
  }

  document.querySelectorAll<HTMLElement>("[data-vid-prov]").forEach((el) => {
    el.addEventListener("click", () => {
      state.vidProvider = el.dataset.vidProv!;
      if (state.vidProvider === "omni" && !state.vidDuration) state.vidDuration = 5;
      render();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-vid-op]").forEach((el) => {
    el.addEventListener("click", () => {
      state.vidOperation = el.dataset.vidOp!;
      if ((state.vidOperation === "extend" || state.vidOperation === "edit") && !state.vidSourceClipId && last?.id) {
        state.vidSourceClipId = last.id;
      }
      render();
    });
  });
  document.getElementById("chk-vid-ings")?.addEventListener("change", (e) => {
    state.vidUseIngredients = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("inp-vid-prompt")?.addEventListener("input", (e) => {
    const field = e.target as HTMLTextAreaElement;
    if (field.dataset.flowCompose === "video") state.flowDrafts.video = field.value;
    else state.vidPrompt = field.value;
  });
  document.getElementById("inp-vid-start")?.addEventListener("input", (e) => {
    state.vidStartPath = (e.target as HTMLInputElement).value;
  });
  document.getElementById("inp-vid-end")?.addEventListener("input", (e) => {
    state.vidEndPath = (e.target as HTMLInputElement).value;
  });
  document.getElementById("sel-vid-src-clip")?.addEventListener("change", (e) => {
    state.vidSourceClipId = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("inp-vid-src-path")?.addEventListener("input", (e) => {
    state.vidSourceVideoPath = (e.target as HTMLInputElement).value;
  });
  document.getElementById("btn-vid-use-cur")?.addEventListener("click", () => {
    state.vidStartPath = state.project?.polishedPath || state.project?.latestPreviewPath || "";
    render();
  });
  document.getElementById("sel-vid-ar")?.addEventListener("change", (e) => {
    state.vidAspectRatio = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-vid-res")?.addEventListener("change", (e) => {
    state.vidResolution = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-vid-dur")?.addEventListener("change", (e) => {
    state.vidDuration = Number((e.target as HTMLSelectElement).value);
  });
  document.getElementById("sel-vid-motion")?.addEventListener("change", (e) => {
    state.vidMotion = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("btn-vid-quick-extend")?.addEventListener("click", () => {
    state.vidProvider = "omni";
    state.vidOperation = "extend";
    if (last?.id) state.vidSourceClipId = last.id;
    state.vidSourceVideoPath = "";
    render();
  });
  document.getElementById("btn-vid-quick-edit")?.addEventListener("click", () => {
    state.vidProvider = "omni";
    state.vidOperation = "edit";
    if (last?.id) state.vidSourceClipId = last.id;
    state.vidSourceVideoPath = "";
    render();
  });
  document.getElementById("btn-vid-goto-tl")?.addEventListener("click", () => {
    state.activeModule = "timeline";
    render();
  });
  document.getElementById("btn-vid-run")?.addEventListener("click", async () => {
    const prov = state.vidProvider === "veo" ? "veo" : state.vidProvider === "kinetic" ? "kinetic" : "omni";
    const op = prov === "omni" && (state.vidOperation === "extend" || state.vidOperation === "edit") ? state.vidOperation : "generate";
    const opHint =
      op === "extend"
        ? t(
            "Gemini Omni 1.2 Flash 正在无缝续写延长视频与原生音效",
            "Gemini Omni 1.2 Flash seamlessly extending video and native audio"
          )
        : op === "edit"
        ? t(
            "Gemini Omni 1.2 Flash 正在按指令精修视频画面与原生音效",
            "Gemini Omni 1.2 Flash editing video visuals and native audio"
          )
        : prov === "omni"
        ? t(
            "Gemini Omni 1.2 Flash 正在生成电影视频与原生立体声音效（通常 15–45 秒）",
            "Gemini Omni 1.2 Flash generating video and native stereo audio (typically 15–45s)"
          )
        : t(
            "完成后自动加入 Scene Builder 分镜时间线",
            "Clip will auto-append to the Scene Builder timeline"
          );
    setBusy(
      t(
        `正在执行视频引擎 (${prov.toUpperCase()}${op !== "generate" ? ` · ${op.toUpperCase()}` : ""})`,
        `Running Video Engine (${prov.toUpperCase()}${op !== "generate" ? ` · ${op.toUpperCase()}` : ""})`
      ),
      opHint
    );
    try {
      const payload: Record<string, any> = {
        projectId: state.project?.id,
        provider: prov,
        operation: op,
        prompt: state.vidPrompt || "",
        aspectRatio: state.vidAspectRatio || "16:9",
        durationSeconds: Number(state.vidDuration) || (prov === "kinetic" ? 4 : 5),
        resolution: state.vidResolution || "720p",
        motion: state.vidMotion || "orbit",
        useIngredients: state.vidUseIngredients !== false,
      };
      if (op === "extend" || op === "edit") {
        const localSrc = state.vidSourceVideoPath?.trim();
        if (localSrc) {
          payload.sourceVideoPath = localSrc;
        } else {
          payload.clipId = state.vidSourceClipId || last?.id || undefined;
        }
      } else {
        payload.startImagePath = state.vidStartPath?.trim() || undefined;
        if (prov !== "kinetic") payload.endImagePath = state.vidEndPath?.trim() || undefined;
      }
      const res = await callTool("generate_video", payload);
      hydrate({ ...res, requestedMode: "video" });
      if (res.clip?.id) state.vidSourceClipId = res.clip.id;
      await ensureAsset(res.clip.path);
      if (res.fallbackReason) {
        toast(
          t(
            `原引擎暂不可用，已自动切换为 ${res.clip.provider}（原因：${res.fallbackReason.slice(0, 90)}）`,
            `Primary engine unavailable; switched to ${res.clip.provider} (${res.fallbackReason.slice(0, 90)})`
          ),
          "info"
        );
      } else {
        toast(
          t(
            `视频镜头完成（${res.clip.durationSec}s${res.clip.hasNativeAudio ? " · 含原声" : ""}）并已加入时间线`,
            `Clip ready (${res.clip.durationSec}s${res.clip.hasNativeAudio ? " · audio" : ""}) and added to timeline`
          ),
          "accent"
        );
      }
    } catch (err: any) {
      toast(err?.message || t("视频生成失败", "Video generation failed"), "error");
    } finally {
      clearBusy();
    }
  });
}

// ============================================================================
// 10. SCENE BUILDER TIMELINE (Multi-Clip Stitch + Crossfade + Audio Mix MP4)
// ============================================================================

function renderTimelineView({ state, esc, basename, icons }: PanelHost): string {
  const proj = state.project;
  const tl = proj?.timeline || {
    clips: [],
    bgmPath: null,
    bgmVolume: 0.28,
    voicePath: null,
    voiceVolume: 1.0,
    transitionSec: 0.4,
    renderedPath: null,
  };
  const finalUrl = tl.renderedPath ? state.imageCache.get(tl.renderedPath) : null;
  const bgmUrl = tl.bgmPath && state.imageCache.get(tl.bgmPath);

  return `
    <div class="cf-module-shell">
      <div class="cf-module-main">
        <div class="cf-card">
          <div class="cf-card-head">
            <div>
              <h3 class="cf-card-title">${t("Scene Builder · 多镜头时间线与音画合片", "Scene Builder · Timeline & Final Mix")}</h3>
              <p class="cf-card-sub">${t(
                "把视频镜头、2.5D 视差短片或静图（自动运镜）排进时间线，叠加 Lyria 配乐与 TTS 旁白一键渲染最终 MP4 成片。",
                "Arrange video clips, 2.5D parallax reels, or stills on the timeline, mix Lyria BGM and TTS voiceover, and render your final MP4."
              )}</p>
            </div>
            <div style="display:flex;gap:6px;">
              ${proj?.polishedPath || proj?.latestPreviewPath ? `<button class="cf-btn" id="btn-tl-add-cur">${icons.plus} ${t("加入当前画面", "Add Current Frame")}</button>` : ""}
              <button class="cf-btn cf-btn-primary" id="btn-tl-render" ${!tl.clips.length ? "disabled" : ""}>${icons.spark} ${t("渲染最终 MP4 成片", "Render Final MP4")}</button>
            </div>
          </div>

          ${
            finalUrl
              ? `<video class="cf-video-player" src="${finalUrl}" controls></video>
                 <div class="mono" style="font-size:11px;color:var(--cf-text-2);">${t("最终成片：", "Final MP4: ")}${esc(tl.renderedPath)}</div>`
              : ""
          }

          <div>
            <div class="cf-insp-label" style="margin-bottom:6px;gap:10px;flex-wrap:wrap;">
              <span>${t(`视频分镜轨（共 ${tl.clips.length} 镜 · 淡入淡出转场 ${tl.transitionSec}s）`, `Video Track (${tl.clips.length} ${tl.clips.length === 1 ? "clip" : "clips"} · ${tl.transitionSec}s crossfade)`)}</span>
              <div style="display:flex;align-items:center;gap:10px;">
                <label style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--cf-text-2);cursor:pointer;">
                  <input type="checkbox" id="chk-tl-clip-audio" ${tl.preserveClipAudio !== false ? "checked" : ""} />
                  <span>${t("保留镜头原声", "Preserve clip audio")}</span>
                </label>
                <input type="range" id="rng-tl-trans" min="0" max="8" value="${Math.round((tl.transitionSec || 0.4) * 10)}" style="width:90px;" title="${t("转场时长 (0–0.8s)", "Crossfade duration (0–0.8s)")}" />
              </div>
            </div>
            <div class="cf-filmstrip">
              ${
                tl.clips.length
                  ? tl.clips
                      .map(
                        (c: any, idx: number) => `
                    <div class="cf-clip-tile">
                      <div style="display:flex;justify-content:space-between;align-items:center;">
                        <span class="cf-role-pill mono">#${idx + 1} · ${c.durationSec || 4}s</span>
                        <div style="display:flex;gap:2px;">
                          <button class="cf-icon-btn" data-tl-mv="${idx}:-1" title="${t("左移", "Move left")}">←</button>
                          <button class="cf-icon-btn" data-tl-mv="${idx}:1" title="${t("右移", "Move right")}">→</button>
                          <button class="cf-icon-btn" data-tl-rm="${idx}" title="${t("移除", "Remove")}">${icons.close}</button>
                        </div>
                      </div>
                      <div style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.label || basename(c.path))}</div>
                      <div class="mono" style="font-size:10px;color:var(--cf-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(basename(c.path))}</div>
                      <div style="display:flex;gap:4px;align-items:center;margin-top:4px;">
                        <input type="number" step="0.5" min="0" class="cf-input mono" data-tl-trim-start="${idx}" value="${c.trimStart ?? ""}" placeholder="${t("入点s", "In (s)")}" title="${t("裁剪入点（秒）", "Trim in (seconds)")}" style="height:22px;padding:0 5px;font-size:10px;width:54px;" />
                        <span style="font-size:10px;color:var(--cf-text-3);">–</span>
                        <input type="number" step="0.5" min="0.5" class="cf-input mono" data-tl-trim-end="${idx}" value="${c.trimEnd ?? ""}" placeholder="${t("出点s", "Out (s)")}" title="${t("裁剪出点（秒）", "Trim out (seconds)")}" style="height:22px;padding:0 5px;font-size:10px;width:54px;" />
                      </div>
                    </div>`
                      )
                      .join("")
                  : `<div style="margin:auto;color:var(--cf-text-3);font-size:12px;">${t(
                      "时间线暂无镜头。可在 Video / 2.5D 生成片段，或点击右上角「加入当前画面」添加静态镜头。",
                      "No clips on timeline. Generate clips in Video / 2.5D, or click Add Current Frame above."
                    )}</div>`
              }
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="cf-audio-track-bar">
              <span class="cf-role-pill">BGM</span>
              <span class="mono" style="flex:1;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${tl.bgmPath ? esc(basename(tl.bgmPath)) : t("未挂载配乐（可在 Audio 生成）", "No BGM attached (generate in Audio)")}</span>
              <span class="mono" style="font-size:11px;color:var(--cf-text-2);">${Math.round((tl.bgmVolume ?? 0.28) * 100)}%</span>
              <input type="range" id="rng-tl-bgm" min="0" max="100" value="${Math.round((tl.bgmVolume ?? 0.28) * 100)}" style="width:90px;" />
            </div>
            ${tl.bgmPath ? `
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:11px;color:var(--cf-text-2);">
                <label>${t("配乐入点（秒）", "Music in-point (s)")}
                  <input id="inp-tl-bgm-start" type="number" min="0" step="any" class="cf-input mono" style="width:76px;height:26px;" value="${esc(tl.bgmStartSec ?? 0)}" />
                </label>
                <label>${t("淡入淡出各（秒）", "Each fade (s)")}
                  <input id="inp-tl-bgm-fade" type="number" min="0" step="any" class="cf-input mono" style="width:64px;height:26px;" value="${esc(tl.bgmFadeSec ?? 0)}" />
                </label>
                <span>${t("渲染时自动裁切或循环至片尾。填 0 关闭淡入淡出。", "Music trims or loops to fit. Set fade to 0 to disable.")}</span>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                ${bgmUrl ? `
                  <audio id="tl-bgm-source" controls preload="metadata" style="height:32px;min-width:170px;flex:1;" aria-label="${t("试听原曲", "Preview source track")}" src="${esc(bgmUrl)}"></audio>
                  <button class="cf-chip" id="btn-tl-bgm-mark">${t("设为入点", "Set in-point")}</button>
                ` : `<button class="cf-chip" id="btn-tl-bgm-load">${t("试听原曲并选择入点", "Preview track and choose in-point")}</button>`}
              </div>
            ` : ""}
            <div class="cf-audio-track-bar">
              <span class="cf-role-pill">VOICE</span>
              <span class="mono" style="flex:1;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${tl.voicePath ? esc(basename(tl.voicePath)) : t("未挂载旁白（可在 Audio 生成）", "No voiceover attached (generate in Audio)")}</span>
              <span class="mono" style="font-size:11px;color:var(--cf-text-2);">${Math.round((tl.voiceVolume ?? 1.0) * 100)}%</span>
              <input type="range" id="rng-tl-vo" min="0" max="150" value="${Math.round((tl.voiceVolume ?? 1.0) * 100)}" style="width:90px;" />
            </div>
          </div>

          <div style="border-top:1px solid var(--cf-line);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <div style="font-size:12px;font-weight:600;color:var(--cf-text-1);">${t("智能字幕转写 (.srt) 与硬字幕烧录", "AI Captions (.srt) & Hard-Sub Burn")}</div>
                <div style="font-size:11px;color:var(--cf-text-3);">${t(
                  "调用 Gemini 3.8 Flash 识别人声并生成带时间戳 SRT，支持直接修改文案后一键烧录高清中英文字幕到 MP4。",
                  "Transcribe speech into timed SRT captions with Gemini 3.8 Flash, edit inline, and burn crisp bilingual captions into MP4."
                )}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <select id="sel-tl-cap-style" class="cf-select" style="height:26px;font-size:11px;">
                  <option value="pill" ${(state.tlCapStyle || "pill") === "pill" ? "selected" : ""}>${t("样式：磨砂胶囊 Pill", "Style: Frosted Pill")}</option>
                  <option value="outline" ${state.tlCapStyle === "outline" ? "selected" : ""}>${t("样式：高清描边 Outline", "Style: Crisp Outline")}</option>
                  <option value="editorial" ${state.tlCapStyle === "editorial" ? "selected" : ""}>${t("样式：朱红编辑条 Editorial", "Style: Editorial Bar")}</option>
                </select>
                <select id="sel-tl-cap-pos" class="cf-select" style="height:26px;font-size:11px;">
                  <option value="bottom" ${(state.tlCapPos || "bottom") === "bottom" ? "selected" : ""}>${t("位置：底部", "Position: Bottom")}</option>
                  <option value="top" ${state.tlCapPos === "top" ? "selected" : ""}>${t("位置：顶部", "Position: Top")}</option>
                  <option value="center" ${state.tlCapPos === "center" ? "selected" : ""}>${t("位置：居中", "Position: Center")}</option>
                </select>
              </div>
            </div>
            <textarea id="inp-tl-srt" class="cf-prompt-textarea mono" rows="4" placeholder="${t(
              "1&#10;00:00:00,000 --> 00:00:02,500&#10;点击下方「AI 识别字幕」自动生成，或直接粘贴 / 编辑标准 SRT 字幕…",
              "1&#10;00:00:00,000 --> 00:00:02,500&#10;Click AI Transcribe (.srt) below, or paste and edit standard SRT captions…"
            )}">${esc(tl.srtText || "")}</textarea>
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
              <button class="cf-btn" id="btn-tl-transcribe">${t("AI 识别字幕 (.srt)", "AI Transcribe (.srt)")}</button>
              <button class="cf-btn" id="btn-tl-burn">${t("烧录字幕到视频", "Burn Captions")}</button>
              <button class="cf-btn cf-btn-amber" id="btn-tl-cap-auto">${icons.spark} ${t("一键识别并烧录", "Auto Captions")}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function bindTimelineEvents(host: PanelHost) {
  const { state, callTool, ensureAsset, hydrate, scheduleSave, setBusy, clearBusy, toast, render } = host;
  const tl = state.project?.timeline;
  if (tl?.renderedPath && !state.imageCache.has(tl.renderedPath)) {
    ensureAsset(tl.renderedPath).then((u) => { if (u) render(); });
  }

  document.getElementById("btn-tl-add-cur")?.addEventListener("click", () => {
    if (!state.project) return;
    const src = state.project.polishedPath || state.project.latestPreviewPath || state.project.sourceImagePath;
    if (!src) return;
    state.project.timeline.clips.push({
      id: `clip_${Date.now().toString(36)}`,
      label: state.project.title,
      path: src,
      durationSec: 4,
      motion: "zoom-in",
    });
    scheduleSave(false);
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-tl-mv]").forEach((el) => {
    el.addEventListener("click", () => {
      if (!tl) return;
      const [idxStr, dStr] = el.dataset.tlMv!.split(":");
      const idx = Number(idxStr);
      const next = idx + Number(dStr);
      if (next < 0 || next >= tl.clips.length) return;
      const [item] = tl.clips.splice(idx, 1);
      tl.clips.splice(next, 0, item);
      scheduleSave(false);
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-tl-rm]").forEach((el) => {
    el.addEventListener("click", () => {
      if (!tl) return;
      tl.clips.splice(Number(el.dataset.tlRm), 1);
      scheduleSave(false);
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-tl-trim-start]").forEach((el) => {
    el.addEventListener("change", () => {
      if (!tl) return;
      const idx = Number(el.dataset.tlTrimStart);
      const val = el.value.trim() === "" ? undefined : Math.max(0, Number(el.value) || 0);
      if (tl.clips[idx]) {
        tl.clips[idx].trimStart = val;
        scheduleSave(false);
      }
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-tl-trim-end]").forEach((el) => {
    el.addEventListener("change", () => {
      if (!tl) return;
      const idx = Number(el.dataset.tlTrimEnd);
      const val = el.value.trim() === "" ? undefined : Math.max(0.5, Number(el.value) || 0.5);
      if (tl.clips[idx]) {
        tl.clips[idx].trimEnd = val;
        scheduleSave(false);
      }
    });
  });

  document.getElementById("chk-tl-clip-audio")?.addEventListener("change", (e) => {
    if (!tl) return;
    tl.preserveClipAudio = (e.target as HTMLInputElement).checked;
    scheduleSave(false);
  });

  document.getElementById("rng-tl-trans")?.addEventListener("input", (e) => {
    if (!tl) return;
    tl.transitionSec = Number((e.target as HTMLInputElement).value) / 10;
    scheduleSave(false);
  });
  document.getElementById("rng-tl-bgm")?.addEventListener("input", (e) => {
    if (!tl) return;
    tl.bgmVolume = Number((e.target as HTMLInputElement).value) / 100;
    scheduleSave(false);
  });
  document.getElementById("rng-tl-vo")?.addEventListener("input", (e) => {
    if (!tl) return;
    tl.voiceVolume = Number((e.target as HTMLInputElement).value) / 100;
    scheduleSave(false);
  });

  const player = document.getElementById("tl-bgm-source") as HTMLAudioElement | null;
  const cue = document.getElementById("inp-tl-bgm-start") as HTMLInputElement | null;
  const fade = document.getElementById("inp-tl-bgm-fade") as HTMLInputElement | null;
  const trackSec = state.project?.audioTracks?.find((track: any) => track.path === tl?.bgmPath)?.durationSec;
  const saveTiming = () => {
    if (!tl?.bgmPath || !cue || !fade) return true;
    const startSec = Number(cue.value);
    const duration = Number.isFinite(player?.duration) ? player!.duration : trackSec;
    const tooLate = duration > 0 && startSec >= duration;
    cue.setCustomValidity(tooLate ? t(`入点须早于音轨结尾（${duration.toFixed(2)} 秒）。`, `Choose an in-point before ${duration.toFixed(2)} s.`) : "");
    if (!cue.reportValidity() || !fade.reportValidity()) return false;
    if (tl.bgmStartSec !== startSec || tl.bgmFadeSec !== Number(fade.value)) {
      tl.bgmStartSec = startSec;
      tl.bgmFadeSec = Number(fade.value);
      scheduleSave(false);
    }
    return true;
  };
  document.getElementById("btn-tl-bgm-load")?.addEventListener("click", async () => {
    const url = await ensureAsset(tl.bgmPath);
    if (state.project?.timeline !== tl || state.activeModule !== "timeline") return;
    if (url) render();
    else toast(t("无法试听，请确认原配乐文件仍可读取。", "Could not load the source track."), "error");
  });
  const seekCue = () => {
    if (player && tl?.bgmStartSec >= 0 && tl.bgmStartSec < player.duration) player.currentTime = tl.bgmStartSec;
  };
  if (player?.readyState) seekCue();
  else player?.addEventListener("loadedmetadata", seekCue, { once: true });
  cue?.addEventListener("change", () => { if (saveTiming()) seekCue(); });
  fade?.addEventListener("change", saveTiming);
  document.getElementById("btn-tl-bgm-mark")?.addEventListener("click", () => {
    if (!cue || !player) return;
    cue.value = String(Math.floor(player.currentTime * 1000) / 1000);
    saveTiming();
  });

  document.getElementById("btn-tl-render")?.addEventListener("click", async () => {
    if (!state.project || !tl?.clips?.length || !saveTiming()) return;
    setBusy(
      t("Scene Builder 正在拼接渲染最终成片", "Rendering Final MP4"),
      t("FFmpeg 裁剪拼接、淡入淡出转场并混音镜头原声 + BGM + 旁白", "Trimming, stitching crossfades, and mixing clip audio + BGM + voice via FFmpeg")
    );
    try {
      const res = await callTool("build_scene_timeline", {
        projectId: state.project.id,
        clips: tl.clips,
        bgmPath: tl.bgmPath || undefined,
        bgmVolume: tl.bgmVolume,
        bgmStartSec: tl.bgmStartSec,
        bgmFadeSec: tl.bgmFadeSec,
        voicePath: tl.voicePath || undefined,
        voiceVolume: tl.voiceVolume,
        preserveClipAudio: tl.preserveClipAudio !== false,
        transitionSec: tl.transitionSec,
        render: true,
      });
      hydrate(res);
      if (res.rendered?.outPath) await ensureAsset(res.rendered.outPath);
      toast(t("最终成片 MP4 渲染完成！", "Final MP4 rendered!"), "accent");
    } catch (err: any) {
      toast(err?.message || t("时间线渲染失败", "Timeline render failed"), "error");
    } finally {
      clearBusy();
    }
  });

  document.getElementById("sel-tl-cap-style")?.addEventListener("change", (e) => {
    state.tlCapStyle = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("sel-tl-cap-pos")?.addEventListener("change", (e) => {
    state.tlCapPos = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("inp-tl-srt")?.addEventListener("input", (e) => {
    if (!tl) return;
    tl.srtText = (e.target as HTMLTextAreaElement).value;
    scheduleSave(false);
  });

  const runCaptionAction = async (action: "transcribe" | "burn" | "auto") => {
    if (!state.project) return;
    const title =
      action === "transcribe"
        ? t("Gemini 3.8 Flash 正在识别字幕时间轴", "Transcribing Captions with Gemini 3.8 Flash")
        : action === "burn"
        ? t("正在烧录硬字幕到 MP4", "Burning Captions into MP4")
        : t("正在自动识别并烧录字幕", "Transcribing & Burning Captions");
    setBusy(title, t("支持中英双语时间戳与高清字体渲染", "Supports bilingual timestamps and crisp font rendering"));
    try {
      const res = await callTool("caption_video", {
        projectId: state.project.id,
        action,
        srtText: action === "burn" ? tl?.srtText || "" : undefined,
        style: state.tlCapStyle || "pill",
        position: state.tlCapPos || "bottom",
      });
      hydrate({ ...res, requestedMode: "timeline" });
      if (res.burned?.outPath) {
        await ensureAsset(res.burned.outPath);
        toast(t(`字幕烧录完成（${res.burned.cueCount} 条字幕）！`, `Captions burned (${res.burned.cueCount} cues)!`), "accent");
      } else {
        toast(t(`转写完成（共 ${res.segments?.length || 0} 条字幕）`, `Transcription complete (${res.segments?.length || 0} cues)`), "accent");
      }
    } catch (err: any) {
      toast(err?.message || t("字幕处理失败", "Caption processing failed"), "error");
    } finally {
      clearBusy();
    }
  };
  document.getElementById("btn-tl-transcribe")?.addEventListener("click", () => runCaptionAction("transcribe"));
  document.getElementById("btn-tl-burn")?.addEventListener("click", () => runCaptionAction("burn"));
  document.getElementById("btn-tl-cap-auto")?.addEventListener("click", () => runCaptionAction("auto"));
}

function fileToDataUrl(file: File): Promise<string> {
  if (file.size > 6 * 1024 * 1024) {
    return Promise.reject(
      new Error(
        t(
          `图片过大（${(file.size / 1024 / 1024).toFixed(1)} MB），侧栏直传上限为 6 MB（受 MCP Stdio 10 MB 单帧限制），大图请直接填写本地文件路径。`,
          `Image too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Side-pane upload limit is 6 MB (MCP Stdio 10 MB frame cap); enter the local file path instead.`
        )
      )
    );
  }
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(t("读取文件失败", "Failed to read file")));
    r.readAsDataURL(file);
  });
}
