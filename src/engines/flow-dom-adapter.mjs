// Shared in-page DOM/ARIA inspection & action scripts for Google Flow.
// Reused by both Ego-lite (ego-browser page.evaluate) and Microsoft Edge
// (agent-browser eval --stdin). Mirrors the safety invariants of flow-mac-ui.mjs:
// - Never reads passwords, cookies, or browser profiles.
// - Never silently submits or retries an uncertain generation.
// - Reuses the exact control patterns from flow-controls.mjs & flow-price.mjs.
import { controls, flowModels } from "./flow-controls.mjs";
import { flowPriceLabel } from "./flow-price.mjs";

export const PROJECT_URL_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?project\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/;
export const PROJECT_CHAT_URL_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?project\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/chat(?:\/.*)?$/;
export const HOME_URL_RE = /^https:\/\/flow\.google\.com\/(?:u\/(?:0|[1-9]\d?)\/)?(?:\?[^#]*)?$/;
export const FLOW_ORIGIN_HOSTS = ["flow.google.com", "accounts.google.com", "labs.google"];

function serializeRegexMap(map) {
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = { source: v.source, flags: v.flags };
  }
  return out;
}

export function buildFlowDomConfig() {
  return {
    controls: serializeRegexMap(controls),
    priceLabel: { source: flowPriceLabel.source, flags: flowPriceLabel.flags },
    models: flowModels,
    projectRe: { source: PROJECT_URL_RE.source, flags: PROJECT_URL_RE.flags },
    projectChatRe: { source: PROJECT_CHAT_URL_RE.source, flags: PROJECT_CHAT_URL_RE.flags },
    homeRe: { source: HOME_URL_RE.source, flags: HOME_URL_RE.flags },
  };
}

/**
 * Generates a self-contained JS expression that executes `op` inside the
 * currently loaded Google Flow document and returns a JSON-serializable result.
 * Works identically in `agent-browser eval --stdin` and `ego-browser page.evaluate`.
 */
export function buildFlowPageScript(payload) {
  const cfg = buildFlowDomConfig();
  return `(() => {
    const CFG = ${JSON.stringify(cfg)};
    const Q = ${JSON.stringify(payload)};
    const mk = (r) => new RegExp(r.source, r.flags);
    const C = Object.fromEntries(Object.entries(CFG.controls).map(([k, v]) => [k, mk(v)]));
    const PRICE_RE = mk(CFG.priceLabel);
    const PROJECT_RE = mk(CFG.projectRe);
    const PROJECT_CHAT_RE = mk(CFG.projectChatRe);
    const HOME_RE = mk(CFG.homeRe);
    const MODELS = CFG.models;

    function stop(code) { const e = new Error(code); e.code = code; throw e; }
    function clean(s) { return String(s || "").replace(/[\\u200b\\ufeff]/g, "").replace(/\\s+/g, " ").trim(); }
    function canonical(u) { return String(u || "").replace(/\\/$/, ""); }
    function unique(items, code) { if (items.length !== 1) stop(code || "PAGE"); return items[0]; }
    function sleepSync(ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) { /* short bounded wait */ }
    }
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    function isVisible(el) {
      if (!el || !(el instanceof Element)) return false;
      if (el.closest("[aria-hidden='true'], [hidden]")) return false;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0 || el.getClientRects().length > 0;
    }

    function roleOf(el) {
      const explicit = el.getAttribute("role");
      if (explicit) {
        const first = explicit.trim().split(/\\s+/)[0].toLowerCase();
        if (first) return first;
      }
      const tag = el.tagName.toLowerCase();
      if (tag === "button" || (tag === "input" && ["button", "submit", "reset"].includes(el.type))) return "button";
      if (tag === "a" && el.hasAttribute("href")) return "link";
      if (tag === "textarea") return "textbox";
      if (tag === "input" && el.type === "radio") return "radio";
      if (tag === "input" && el.type === "checkbox") return "checkbox";
      if (tag === "input" && (!el.type || ["text", "search", "url", "email"].includes(el.type))) return "textbox";
      if (tag === "select") return "combobox";
      if (tag === "option") return "option";
      if (tag === "ul" || tag === "ol") return "list";
      if (tag === "li") return "listitem";
      if (tag === "img") return "img";
      if (tag === "dialog") return "dialog";
      if (/^h[1-6]$/.test(tag)) return "heading";
      if (el.isContentEditable && el.getAttribute("contenteditable") !== "false" && el.parentElement && !el.parentElement.isContentEditable) return "textbox";
      return "";
    }

    function headingLevel(el) {
      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) return Number(tag[1]);
      const lv = Number(el.getAttribute("aria-level"));
      return Number.isInteger(lv) && lv >= 1 ? lv : 0;
    }

    function visibleText(el) {
      if (!el) return "";
      const parts = [];
      const walk = (node, isRoot) => {
        if (!node) return;
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.nodeValue || "");
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const tag = node.tagName.toLowerCase();
        if (tag === "mat-icon" || tag === "svg" || tag === "script" || tag === "style") return;
        if (!isRoot && (node.getAttribute("aria-hidden") === "true" || node.hasAttribute("hidden"))) return;
        if (!isRoot) {
          const cls = typeof node.className === "string" ? node.className : "";
          if (/(?:google-symbols|material-symbols|material-icons|mdc-button__ripple|mat-mdc-button-touch-target|mat-focus-indicator)/.test(cls)) return;
        }
        const st = getComputedStyle(node);
        if (st.display === "none" || st.visibility === "hidden") return;
        for (const child of node.childNodes) walk(child, false);
      };
      walk(el, true);
      return clean(parts.join(" "));
    }

    function labelOf(el) {
      const ariaLabel = el.getAttribute("aria-label");
      if (ariaLabel && clean(ariaLabel)) return clean(ariaLabel);
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const joined = labelledBy.split(/\\s+/)
          .map((id) => visibleText(document.getElementById(id)))
          .join(" ");
        if (clean(joined)) return clean(joined);
      }
      if (el.tagName === "IMG") {
        const alt = el.getAttribute("alt");
        if (alt && clean(alt)) return clean(alt);
      }
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const ph = el.getAttribute("placeholder");
        if (ph && clean(ph)) return clean(ph);
      }
      const title = el.getAttribute("title");
      if (title && clean(title) && (roleOf(el) === "img" || !visibleText(el))) return clean(title);
      if (el.isContentEditable) {
        const ph = el.getAttribute("data-placeholder") || el.getAttribute("aria-placeholder");
        if (ph && clean(ph)) return clean(ph);
      }
      return visibleText(el);
    }

    function inputValueOf(el) {
      if (!el) return "";
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return String(el.value || "");
      return String(el.innerText || el.textContent || "");
    }

    function isEnabled(el) {
      if (!el) return false;
      if (el.disabled === true) return false;
      if (el.getAttribute("aria-disabled") === "true") return false;
      if (el.hasAttribute("disabled")) return false;
      return true;
    }

    function isChecked(el) {
      if (el.getAttribute("aria-checked") === "true") return true;
      if (el.getAttribute("aria-pressed") === "true") return true;
      if (el.getAttribute("aria-selected") === "true") return true;
      if (el.getAttribute("data-state") === "checked" || el.getAttribute("data-state") === "on") return true;
      if (el.tagName === "INPUT" && el.checked) return true;
      return false;
    }

    function setInputValue(el, value) {
      el.focus();
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, value);
        else el.value = value;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      if (el.isContentEditable) {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        if (document.execCommand) {
          document.execCommand("insertText", false, value);
        } else {
          el.textContent = value;
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
        }
        return true;
      }
      return false;
    }

    function clickEl(el) {
      if (!el || !isEnabled(el)) stop("CONTROL");
      el.scrollIntoView?.({ block: "center", inline: "center" });
      el.click();
    }

    function contextMenuEl(el) {
      if (!el) stop("ITEM");
      el.scrollIntoView?.({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      const opts = { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window };
      el.dispatchEvent(new MouseEvent("mouseover", opts));
      el.dispatchEvent(new MouseEvent("mousemove", opts));
      el.dispatchEvent(new MouseEvent("mousedown", opts));
      el.dispatchEvent(new MouseEvent("mouseup", opts));
      el.dispatchEvent(new MouseEvent("contextmenu", opts));
    }

    function allVisible() {
      return Array.from(document.querySelectorAll(
        "button, a[href], textarea, input, select, [role], h1, h2, h3, h4, h5, h6, [contenteditable='true'], [contenteditable='']"
      )).filter(isVisible);
    }

    function collectItems() {
      const items = [];
      const seen = new Set();
      const pending = [];
      const seenPending = new Set();

      const imgs = Array.from(document.querySelectorAll("img, [role='img']")).filter(isVisible);
      for (const node of imgs) {
        const name = labelOf(node);
        const mode = C.videoTile.test(name) ? "video" : C.imageTile.test(name) ? "image" : null;
        if (!mode) continue;
        // Walk up to the enclosing labeled tile container
        let tile = node.parentElement;
        let title = "";
        for (let i = 0; i < 8 && tile && tile !== document.body; i++, tile = tile.parentElement) {
          const aria = clean(tile.getAttribute("aria-label") || "");
          if (aria && !C.movie.test(aria) && !C.videoTile.test(aria) && !C.imageTile.test(aria)) {
            title = aria;
            break;
          }
        }
        if (!title || !tile || seen.has(tile)) continue;
        seen.add(tile);
        items.push({ title, mode, element: tile });
      }

      const movies = Array.from(document.querySelectorAll("[aria-label]")).filter((el) => isVisible(el) && C.movie.test(clean(el.getAttribute("aria-label"))));
      for (const node of movies) {
        let tile = node.parentElement;
        let title = "";
        for (let i = 0; i < 6 && tile && tile !== document.body; i++, tile = tile.parentElement) {
          const aria = clean(tile.getAttribute("aria-label") || "");
          if (aria && !C.movie.test(aria)) {
            title = aria;
            break;
          }
        }
        if (!title || !tile || seen.has(tile)) continue;
        seen.add(tile);
        items.push({ title, mode: "video", element: tile });
      }

      // Detect queued / in-progress percentage indicators
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let tNode;
      const text = [];
      let count = 0;
      while ((tNode = walker.nextNode()) && ++count < 5000) {
        const val = clean(tNode.nodeValue);
        if (!val) continue;
        const parent = tNode.parentElement;
        if (!parent || !isVisible(parent)) continue;
        text.push(val);
        if (C.queued.test(val)) {
          const tile = parent.closest("[aria-label]") || parent;
          if (!seenPending.has(tile)) {
            seenPending.add(tile);
            pending.push({ element: tile, queued: true, percent: null, ours: false });
          }
        } else if (/^(?:100|[1-9]?\\d)%$/.test(val)) {
          const tile = parent.closest("[aria-label]");
          if (tile && !seenPending.has(tile)) {
            seenPending.add(tile);
            const tileText = clean(tile.innerText || "");
            pending.push({
              element: tile,
              queued: false,
              percent: parseInt(val, 10),
              ours: Boolean(Q.prompt && tileText.includes(Q.prompt)),
            });
          }
        }
      }
      return { items, pending, text };
    }

    function snapshot() {
      const els = allVisible();
      const nodes = [];
      const radio = [];
      const panels = [];
      const menus = [];
      for (const e of els) {
        const role = roleOf(e);
        if (!role) continue;
        const name = labelOf(e);
        if ((role === "group" || role === "dialog") && C.account.test(name)) {
          panels.push(e);
          continue;
        }
        if ((role === "radio" || role === "tab") && isChecked(e)) radio.push(name);
        if (role === "menuitem" || role === "menuitemradio") menus.push({ role, name, e });
        nodes.push({ role, name, e, level: role === "heading" ? headingLevel(e) : 0 });
      }
      const find = (role, re) => nodes.filter((n) => n.role === role && re.test(n.name));
      const get = (role, re) => unique(find(role, re), "CONTROL").e;
      const buttons = (re) => find("button", re);
      const { items, pending, text } = collectItems();

      const headings = find("heading", /.*/);
      const primary = headings.filter((n) => n.level === 1);
      const chatsLinks = find("link", C.chats);
      const mediaLinks = find("link", C.media);
      const chatBox = find("textbox", C.chat);
      const directBox = find("textbox", C.direct);
      const classicBox = find("textbox", C.prompt);
      const modern = Boolean(chatsLinks.length || chatBox.length || directBox.length);
      const welcome = Boolean(find("button", C.welcome).length && !find("button", C.start).length);

      let title = "";
      let kind = "classic";
      if (welcome) {
        return { welcome: true, title: "", kind: "classic", layout: "classic", items, pending, text, radio, panels, menus, find, get, buttons, hasAgentSettings: false, siteNotice: false };
      }
      if (modern) {
        const caption = /^Google Flow(?: [-–] |： *)(.{1,160})$/.exec(document.title || "");
        const matched = caption?.[1]?.trim() || "";
        const primaryOk = !primary.length || (primary.length === 1 && primary[0].name === matched);
        if (!matched || !primaryOk || chatsLinks.length !== 1 || mediaLinks.length !== 1 ||
            chatBox.length + directBox.length !== 1 || classicBox.length) stop("PAGE");
        title = matched;
        kind = chatBox.length ? "chat" : (/(?:video|视频|影片)/i.test(directBox[0].name) ? "video" : "image");
      } else {
        const heading = primary.length === 1 ? primary[0] : (headings.length === 1 ? headings[0] : null);
        if (!heading) stop("PAGE");
        title = heading.name;
      }
      if (!/^.{1,160}$/.test(title)) stop("PAGE");
      const layout = modern ? "chats" : "classic";
      if (Q.ref?.layout && Q.ref.layout !== layout) stop("CHANGED");
      if (Q.ref?.title && Q.ref.title !== title) stop("CHANGED");

      const agentCtrls = buttons(C.agentSettings);
      if (agentCtrls.length > 1 || (agentCtrls.length && buttons(C.trigger).length)) stop("DRAFT");
      const siteNotice = text.some((v) => C.siteError.test(v)) && buttons(C.retry).length > 0;
      if (siteNotice && (Q.op === "quote" || Q.op === "submit")) stop("SITE_ERROR");
      return { welcome: false, title, kind, layout, items, pending, text, radio, panels, menus, find, get, buttons, hasAgentSettings: agentCtrls.length === 1, siteNotice };
    }

    function media(s) { return s.items.map((i) => ({ title: i.title, mode: i.mode })); }
    function modeRe() { return Q.mode === "video" ? C.videoMode : C.imageMode; }
    function selected(s, re) { return s.radio.filter((x) => re.test(x)).length === 1; }
    function safeMode(s) {
      if (s.kind === "classic") {
        const cb = s.find("checkbox", C.agent);
        return !s.hasAgentSettings && (cb.length === 0 || !isChecked(cb[0].e));
      }
      return s.kind === Q.mode && !s.buttons(C.chatSettings).length && s.buttons(C.remove).length === 1;
    }

    function editor(s, empty, allowSwitch) {
      const submit = s.get("button", C.start);
      if (s.kind === "classic") {
        const settings = s.buttons(C.trigger);
        if (settings.length !== 1) {
          const toggles = s.find("checkbox", C.agent).concat(s.buttons(C.agent));
          const prompts = s.find("textbox", C.prompt);
          const agentActive = settings.length === 0 && s.hasAgentSettings && toggles.length <= 1 &&
            (prompts.length === 1 || (prompts.length === 0 && toggles.length === 1 && isChecked(toggles[0].e)));
          if (!agentActive) stop("CONTROL");
          if (empty) stop("DRAFT");
          return { kind: "agent", submit };
        }
        const input = s.get("textbox", C.prompt);
        if (empty) {
          if (isEnabled(submit) || clean(inputValueOf(input)) || s.buttons(C.clear).length || !safeMode(s)) stop("DRAFT");
        }
        return { kind: "classic", input, submit };
      }
      const input = s.get("textbox", s.kind === "chat" ? C.chat : C.direct);
      if (s.kind === "chat") {
        unique(s.buttons(C.chatSettings), "CONTROL");
        if (s.buttons(C.trigger).length || s.buttons(C.remove).length) stop("CONTROL");
      } else {
        unique(s.buttons(C.trigger), "CONTROL");
        if (s.buttons(C.chatSettings).length || s.buttons(C.remove).length !== 1) stop("CONTROL");
      }
      if (empty) {
        if (isEnabled(submit) || clean(inputValueOf(input)) || s.buttons(C.clear).length) stop("DRAFT");
        if (!allowSwitch && s.kind !== Q.mode) {
          if (Q.op !== "quote") stop("CHANGED");
          stop(Q.mode === "video" ? "DIRECT_VIDEO" : "DIRECT_IMAGE");
        }
      }
      return { kind: s.kind, input, submit };
    }

    function readAccountPanel(group) {
      const emails = [];
      const amounts = [];
      const closes = [];
      const switches = [];
      const emailRe = /^[^@\\s<>]+@[^@\\s<>]+\\.[^@\\s<>]+$/;
      const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = walker.nextNode())) {
        const v = clean(tn.nodeValue);
        if (emailRe.test(v) && v.length <= 254 && !emails.includes(v)) emails.push(v);
      }
      for (const el of group.querySelectorAll("button, a[href], [role='button'], [role='link']")) {
        if (!isVisible(el)) continue;
        const r = roleOf(el);
        const name = labelOf(el);
        if (r === "button" && C.close.test(name)) closes.push(el);
        if (r === "link") {
          if (C.switch.test(name)) switches.push(el);
          const m = C.balance.exec(name);
          if (m) amounts.push(Number(m[1].replace(/[.,]/g, "")));
        }
      }
      const account = {};
      if (emails.length === 1 && switches.length === 1 && closes.length === 1) account.email = emails[0];
      if (amounts.length === 1 && Number.isSafeInteger(amounts[0])) account.credits = amounts[0];
      return { account, close: closes.length === 1 ? closes[0] : null };
    }

    async function waitFor(ready, initialMs, tries = 6) {
      await wait(initialMs);
      let s = snapshot();
      for (let i = 0; i < tries && !ready(s); i++) {
        await wait(200);
        s = snapshot();
      }
      return s;
    }

    async function verifyAccount(before) {
      if (before.panels.length || before.menus.length || before.find("radio", C.one).length) stop("MENU");
      const btn = unique(before.find("button", C.details), "ACCOUNT");
      clickEl(btn.e);
      let panel = null;
      let account = null;
      for (let attempt = 0; attempt < 9; attempt++) {
        await wait(attempt === 0 ? 280 : 180);
        const cur = snapshot();
        if (!cur.panels.length) continue;
        panel = readAccountPanel(unique(cur.panels, "ACCOUNT"));
        account = panel.account;
        if (account.email && (account.credits !== undefined || attempt >= 5)) break;
      }
      if (!panel || !panel.close) stop("ACCOUNT");
      clickEl(panel.close);
      const after = await waitFor((s) => !s.panels.length, 180);
      if (after.panels.length || !account.email || after.title !== before.title ||
          (Q.expectedEmail && account.email.toLowerCase() !== Q.expectedEmail.toLowerCase())) stop("ACCOUNT");
      return { account, snapshot: after };
    }

    function priceOf(s) {
      const mRe = modeRe();
      const direct = s.layout === "chats";
      const ok = direct ? safeMode(s) : selected(s, mRe);
      if (!ok || !selected(s, C.one) || s.menus.length ||
          s.radio.some((v) => /^[×x]\\s*\\d+$/i.test(v) && !C.one.test(v)) ||
          (direct && s.find("radio", C.modes).length)) stop("COST");
      const link = unique(s.find("link", PRICE_RE), "COST");
      const credits = Number(link.name.replace(/[^\\d]/g, ""));
      if (!Number.isSafeInteger(credits)) stop("COST");
      const settings = s.radio.filter((v) => !C.one.test(v) && !mRe.test(v));
      const aspect = s.buttons(C.aspect);
      if (aspect.length) settings.push(unique(aspect, "COST").name.split(/[：:]\\s*/).slice(1).join(":"));
      if (settings.filter((v) => /^\\d+:\\d+$/.test(v)).length !== 1) stop("COST");
      if (Q.mode === "video") {
        const durations = Array.from(new Set(s.text.filter((t) => /^\\d+\\s*(?:Sec|秒)$/i.test(t))));
        const len = unique(durations, "COST");
        if (settings.filter((v) => /^\\d{3,4}p\\b/i.test(v)).length !== 1) stop("COST");
        settings.push(len);
      }
      const allowed = MODELS[Q.mode];
      const model = Q.model || allowed[0];
      const details = [model].concat(settings.map((x) => x.replace(/^(\\d{3,4}p)\\s+.*$/, "$1"))).join(" · ");
      const result = { credits, details, settings };
      if (direct) result.direct = s.kind;
      return result;
    }

    async function selectDirect(s) {
      const manual = Q.mode === "video" ? "DIRECT_VIDEO" : "DIRECT_IMAGE";
      const optionRe = Q.mode === "video" ? C.video : C.image;
      const clearCheck = (v, picking = false) => {
        if (v.pending.length || v.panels.length || v.menus.length ||
            v.find("radio", C.one).length || v.buttons(C.clear).length > (picking ? 1 : 0)) stop("DRAFT");
      };
      clearCheck(s);
      if (s.kind !== "chat") {
        editor(s, true, true);
        clickEl(unique(s.buttons(C.remove), "CONTROL").e);
        s = await waitFor((v) => v.kind === "chat", 250);
        if (s.kind !== "chat") stop(manual);
        clearCheck(s);
      }
      const field = editor(s, false);
      if (isEnabled(field.submit) || clean(inputValueOf(field.input))) stop("DRAFT");
      const input = field.input;
      if (!isEnabled(input) || !setInputValue(input, "/")) stop(manual);
      try {
        const picker = await waitFor((v) => v.find("option", optionRe).length || v.find("button", optionRe).length || v.find("listitem", optionRe).length, 250);
        const options = picker.find("option", optionRe)
          .concat(picker.find("button", optionRe))
          .concat(picker.find("listitem", optionRe))
          .concat(picker.find("menuitem", optionRe));
        if (options.length !== 1) stop(manual);
        clickEl(options[0].e);
        const next = await waitFor((v) => v.kind !== "chat", 280);
        if (next.kind !== Q.mode) stop(manual);
        clearCheck(next);
        return next;
      } catch (err) {
        try {
          if (clean(inputValueOf(input)) === "/") setInputValue(input, "");
        } catch {}
        if (err.code === "CONTROL") stop(manual);
        throw err;
      }
    }

    return (async () => {
      try {
        const url = location.href;
        if (Q.op === "probe") {
          return {
            url,
            title: document.title || "",
            isProject: PROJECT_RE.test(url),
            isHome: HOME_RE.test(url),
          };
        }
        // Also handle the home page Projects tab automatically when following
        // onboarding so users don't get stuck on Quick Flows.
        if (Q.op === "new" || (Q.op === "follow" && HOME_RE.test(url))) {
          if (!HOME_RE.test(url)) stop("CHANGED");
          if (Q.url || Q.created) return { waiting: true };
          const els = allVisible();
          const welcome = els.some((e) => roleOf(e) === "button" && C.welcome.test(labelOf(e)));
          const newBtns = els.filter((e) => roleOf(e) === "button" && C.newProject.test(labelOf(e)) && isEnabled(e));
          const projects = els.some((e) => (roleOf(e) === "radio" || roleOf(e) === "tab") && /^(Projects|项目|專案)$/.test(labelOf(e)));
          const blocked = els.some((e) => ["dialog", "alertdialog", "menu"].includes(roleOf(e)));
          if (welcome) return { waiting: true, welcome: true };
          if (Q.op === "follow" && !blocked && projects && !newBtns.length) return { waiting: true, needsProjects: true };
          if (blocked || !projects || newBtns.length !== 1) return { waiting: true };
          const homeDoc = url.split("?")[0];
          if (Q.op === "follow") return { homeDoc };
          if (Q.homeDoc !== homeDoc) stop("CHANGED");
          clickEl(newBtns[0]);
          return { created: true };
        }
        if (Q.op === "follow" && PROJECT_CHAT_RE.test(url)) {
          if (!Q.created || Q.url) return { waiting: true };
          // Newly created Flow projects open on /project/<uuid>/chat/new.
          // Click "All media" (所有媒体) so the library URL becomes canonical.
          const mediaLinks = allVisible().filter((e) => roleOf(e) === "link" && C.media.test(labelOf(e)));
          if (mediaLinks.length === 1) clickEl(mediaLinks[0]);
          return { waiting: true };
        }
        if (Q.op === "follow" && !PROJECT_RE.test(url) && !HOME_RE.test(url)) {
          return { waiting: true };
        }
        if (!PROJECT_RE.test(url)) stop(Q.ref ? "CHANGED" : "CONNECT");
        if (Q.url && canonical(url) !== canonical(Q.url)) stop("CHANGED");
        if (Q.ref?.url && canonical(url) !== canonical(Q.ref.url)) stop("CHANGED");

        if (Q.op === "account") {
          const before = snapshot();
          editor(before, false);
          const result = await verifyAccount(before);
          return {
            account: result.account,
            url,
            layout: before.layout,
            title: before.title,
            items: media(result.snapshot),
            pending: result.snapshot.pending.length,
          };
        }

        let first = snapshot();
        if (first.welcome) return { waiting: true, welcome: true };
        editor(first, false);
        if (["connect", "find", "follow"].includes(Q.op)) {
          return { url, layout: first.layout, title: first.title, items: media(first), pending: first.pending.length };
        }
        if (Q.op === "status") {
          return { items: media(first), pending: first.pending.length };
        }
        if (Q.op === "wait") {
          const mine = first.pending.filter((i) => i.ours);
          if (first.pending.length > 1 || mine.length > 1) stop("ITEM");
          const prog = mine.length ? mine[0] : (Q.onlyPending && first.pending.length === 1 ? first.pending[0] : null);
          const res = {
            items: media(first),
            pending: first.pending.length,
            queued: first.pending.some((t) => t.queued),
            percent: prog ? prog.percent : null,
            deferred: false,
          };
          if (first.siteNotice) res.siteNotice = true;
          return res;
        }
        if (Q.op === "wakeQueue") {
          return { raised: false, deferred: false };
        }
        if (Q.op === "download") {
          if (Q.expectedItems && (first.pending.length || JSON.stringify(media(first)) !== JSON.stringify(Q.expectedItems))) stop("ITEM");
          const target = (s) => unique(s.items.filter((i) => i.mode === Q.mode && i.title === Q.title), "ITEM");
          if (first.menus.length || first.find("radio", C.one).length) stop("MENU");
          const tile = target(first);
          contextMenuEl(tile.element);
          const menu = await waitFor((s) => s.menus.some((m) => C.download.test(m.name)), 350);
          if (Q.expectedItems && (menu.pending.length || JSON.stringify(media(menu)) !== JSON.stringify(Q.expectedItems))) stop("ITEM");
          const dlItem = unique(menu.menus.filter((m) => C.download.test(m.name)), "CONTROL");
          clickEl(dlItem.e);
          const sub = await waitFor((s) => s.menus.some((m) => C.original.test(m.name)), 420);
          if (Q.expectedItems && (sub.pending.length || JSON.stringify(media(sub)) !== JSON.stringify(Q.expectedItems))) stop("ITEM");
          const origItem = unique(sub.menus.filter((m) => C.original.test(m.name)), "ORIGINAL");
          clickEl(origItem.e);
          return { downloaded: true };
        }
        if (Q.op !== "quote" && Q.op !== "submit") stop("CONTROL");

        let verified = null;
        if (Q.expectedEmail) {
          verified = await verifyAccount(first);
          first = verified.snapshot;
        }
        if (Q.op === "quote" && first.layout === "chats" && first.kind !== Q.mode) {
          first = await selectDirect(first);
        }
        if (first.pending.length) stop("BUSY");
        editor(first, true);
        if (first.menus.length || first.find("radio", C.one).length) stop("MENU");
        const allowed = MODELS[Q.mode];
        const model = Q.model || allowed[0];
        if (!allowed.includes(model)) stop("MODEL");
        const direct = first.layout === "chats";
        if (Q.op === "submit" && (direct ? !Q.expected || Q.expected.direct !== Q.mode : Q.expected && Q.expected.direct)) stop("CHANGED");
        const mRe = modeRe();
        const modeOk = (s) => (direct ? safeMode(s) : selected(s, mRe));

        let quote = null;
        clickEl(unique(first.buttons(C.trigger), "CONTROL").e);
        try {
          let s = await waitFor((v) => v.find("radio", direct ? C.one : mRe).length, 420);
          if (!modeOk(s)) {
            if (direct || Q.op === "submit") stop("CHANGED");
            clickEl(s.get("radio", mRe));
            s = await waitFor((v) => selected(v, mRe), 500);
          }
          if (!modeOk(s)) stop("COST");
          clickEl(unique(s.buttons(C.family), "CONTROL").e);
          const pickModels = (v) => v.menus.filter((x) => x.name.replace(/^🍌\\s*/, "") === model);
          if (Q.listModels && Q.op === "quote") {
            const choices = await waitFor((v) => v.menus.length, 400);
            const available = allowed.filter((m) => {
              const matches = choices.menus.filter((x) => x.name.replace(/^🍌\\s*/, "") === m);
              return matches.length === 1 && isEnabled(matches[0].e);
            });
            clickEl(unique(choices.buttons(C.family), "CONTROL").e);
            const closed = await waitFor((v) => !v.menus.length, 350);
            if (closed.menus.length) stop("MENU");
            if (!available.length) stop("MODEL");
            return { models: available, account: verified?.account };
          }
          const fam = unique(pickModels(await waitFor((v) => pickModels(v).length, 400)), "MODEL");
          clickEl(fam.e);
          s = await waitFor((v) => !v.menus.length && modeOk(v), 500);
          if (!modeOk(s) || s.menus.length) stop("COST");
          if (!selected(s, C.one)) {
            if (Q.op === "submit") stop("CHANGED");
            clickEl(s.get("radio", C.one));
            s = await waitFor((v) => selected(v, C.one), 450);
          }
          quote = priceOf(s);
          await wait(460);
          if (JSON.stringify(priceOf(snapshot())) !== JSON.stringify(quote)) stop("COST");
        } finally {
          const cur = snapshot();
          if (cur.find("radio", C.one).length) {
            try { clickEl(unique(cur.buttons(C.trigger), "CONTROL").e); } catch {}
          }
        }
        if (Q.op === "quote") return verified ? Object.assign({ account: verified.account }, quote) : quote;
        if (!Q.prompt || !Q.expected || JSON.stringify(quote) !== JSON.stringify(Q.expected) || !(Q.expires > Date.now())) stop("CHANGED");
        await wait(300);
        const before = snapshot();
        const input = editor(before, true).input;
        if (before.pending.length || before.menus.length || before.find("radio", C.one).length) stop("MENU");
        if (!Array.isArray(Q.before) || JSON.stringify(media(before)) !== JSON.stringify(Q.before)) stop("CHANGED");
        if (!setInputValue(input, Q.prompt)) stop("INPUT");
        await wait(550);
        const after = snapshot();
        const ready = editor(after, false);
        if (ready.kind === "agent") stop("DRAFT");
        if (ready.input !== input || clean(inputValueOf(ready.input)) !== clean(Q.prompt) ||
            !safeMode(after) || !isEnabled(ready.submit) ||
            JSON.stringify(media(before)) !== JSON.stringify(media(after)) ||
            !(Q.expires > Date.now())) stop("INPUT");
        // After this line a missing acknowledgement is never a safe retry.
        try {
          if (Q.clickId) {
            // Scope the native click to this exact element, page and quote.
            if (!ready.submit.matches("button") || location.href !== url) stop("CHANGED");
            const button = ready.submit;
            const ackKey = Q.clickAck ? "__craftFlowClickAck_" + Q.clickId : null;
            const clear = () => {
              if (button.dataset.craftFlowConfirm === Q.clickId) delete button.dataset.craftFlowConfirm;
            };
            button.dataset.craftFlowConfirm = Q.clickId;
            const guard = event => {
              if (!button.contains(event.target)) return;
              let valid = false;
              try {
                const live = snapshot(), field = editor(live, false);
                valid = button.dataset.craftFlowConfirm === Q.clickId && event.isTrusted &&
                  location.href === url && Date.now() < Q.expires && field.submit === button &&
                  field.input === input && clean(inputValueOf(input)) === clean(Q.prompt) && safeMode(live) &&
                  !live.pending.length && !live.menus.length && JSON.stringify(media(live)) === JSON.stringify(Q.before);
              } catch {}
              clear();
              window.removeEventListener("click", guard, true);
              if (!valid) { event.preventDefault(); event.stopImmediatePropagation(); }
              // CDP acknowledges dispatch even when this guard cancels the click.
              // Keep only the decision, scoped to this document and one trusted click.
              if (ackKey && event.isTrusted) {
                if (!valid && event.defaultPrevented) document[ackKey] = "blocked";
                if (valid && !event.defaultPrevented) document[ackKey] = "allowed";
              }
            };
            window.addEventListener("click", guard, true);
            setTimeout(() => {
              clear();
              window.removeEventListener("click", guard, true);
              if (ackKey) delete document[ackKey];
            }, 10000);
            return {
              needsTrustedClick: true,
              clickId: Q.clickId,
              items: media(after),
            };
          }
          stop("CHANGED");
        } catch {
          stop("UNCERTAIN");
        }
      } catch (err) {
        return { error: err?.code || "PAGE" };
      }
    })();
  })()`;
}
