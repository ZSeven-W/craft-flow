import { t } from "../i18n";
import previews from "./plaza-frames.json";

// All images and UI attributes come from the checked-in gallery. Catalog
// refreshes may select a reviewed entry but cannot supply a URL or image.
export function renderPlazaPreview(pack: { origin?: string; id?: string; sha256?: string; localConflict?: boolean }) {
  if (pack.origin !== "community" || pack.localConflict) return "";
  const preview = previews.find(p => p.id === pack.id && p.sha256 === pack.sha256);
  if (!preview) return "";
  const { frames, width, height, seconds, id } = preview;
  const count = width > height ? 1 : width === height ? 2 : 3;
  const thumbnails = frames.slice(0, count).map(frame =>
    `<img alt="" loading="lazy" src="data:image/webp;base64,${frame.webp}">`).join("");
  return `<div class="cf-filmstrip">
    <button type="button" class="cf-filmstrip-cover" data-flow-preview="${id}" aria-expanded="false">
      ${thumbnails}
      <span>${t("成片预览", "Preview frames")} · ${seconds} s</span>
    </button>
    <div class="cf-filmstrip-view" data-flow-preview-view hidden>
      <img alt="">
      <div class="cf-filmstrip-nav">
        <span class="mono" aria-live="polite"></span>
        <div role="group" aria-label="${t("选择镜头", "Select shot")}">
          ${frames.map((_, i) => `<button type="button" data-flow-frame="${i}" aria-label="${t("镜头", "Shot")} ${i + 1}">${i + 1}</button>`).join("")}
          <button type="button" data-flow-preview-close aria-label="${t("收起预览", "Close preview")}">×</button>
        </div>
      </div>
    </div>
  </div>`;
}

export function bindPlazaPreviews(scope: ParentNode) {
  scope.querySelectorAll<HTMLButtonElement>("button[data-flow-preview]").forEach(trigger => {
    const preview = previews.find(p => p.id === trigger.dataset.flowPreview);
    const view = trigger.parentElement?.querySelector<HTMLElement>("[data-flow-preview-view]");
    if (!preview || !view) return;
    const buttons = view.querySelectorAll<HTMLButtonElement>("button[data-flow-frame]");
    const image = view.querySelector("img")!;
    function show(index: number) {
      const frame = preview!.frames[index];
      image.src = "data:image/webp;base64," + frame.webp;
      image.alt = t("成片镜头", "Preview shot") + " " + (index + 1);
      view!.querySelector("span")!.textContent = `${preview!.width}×${preview!.height} · ${frame.at} s`;
      buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    }
    function toggle(open: boolean) {
      trigger.hidden = open;
      trigger.setAttribute("aria-expanded", String(open));
      view!.hidden = !open;
      if (open) show(0);
      (open ? buttons[0] : trigger).focus({ preventScroll: true });
    }
    trigger.addEventListener("click", () => toggle(true));
    buttons.forEach((button, i) => button.addEventListener("click", () => show(i)));
    view.querySelector("[data-flow-preview-close]")!.addEventListener("click", () => toggle(false));
    view.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        toggle(false);
      }
    });
  });
}
