"""Offline smoke test for dist/app.html + dist/server.cjs. Run after building.

python3 scripts/verify-workflow-sharing.py [--screenshots ../checks/ui]
Requires Python Playwright, Chrome and Node. Uses a fresh temporary home for
each locale. Local fixtures supply community HTTP responses.
"""
import argparse
from contextlib import contextmanager
from hashlib import sha256
import json
import os
import re
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Timer

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
APP = (DIST / "app.html").as_uri()
PACK = "community-paper-boat"
BASE = "https://raw.githubusercontent.com/ZSeven-W/craft-flow-community/main/"
SOURCE = BASE + f"packs/{PACK}/flow.json"
PROJECT = {
    "id": "qa-studio", "rev": 1, "title": "Private-Title", "mode": "timeline",
    "layers": [], "svgPrompt": "Private-Prompt",
    "timeline": {"clips": [
        {"id": "one", "path": "/Private-Photo/one.jpg", "durationSec": 2, "motion": "zoom-out"},
        {"id": "two", "path": "C:\\Private-Photo\\two.jpg", "durationSec": 4, "motion": "pan-left"},
    ], "transitionSec": 0.3},
}

# Only the network boundary is replaced. Parsing, cache fallback, SHA checks,
# install receipts, source conflict detection and recipe writes use shipped code.
PRELOAD = """
const fs = require('node:fs');
function blocked() {
  fs.appendFileSync('requests.log', 'blocked\\n');
  throw Error('Unexpected external request');
}
require('node:net').Socket.prototype.connect = blocked;
globalThis.fetch = async (url, options = {}) => {
  const routes = JSON.parse(fs.readFileSync('fixtures.json', 'utf8'));
  if (options.method !== 'GET' || !Object.hasOwn(routes, url)) return blocked();
  fs.appendFileSync('requests.log', url + '\\n');
  return routes[url] ? new Response(routes[url]) : new Response('', {status:503});
};
"""

BRIDGE = """
Object.defineProperty(navigator, 'clipboard', {value:{
  writeText:async text => {
    if (innerWidth < 600) throw Error('Clipboard permission denied');
    window.copied = text;
  }
}});
document.execCommand = () => false;
window.open = () => { window.externalLink = true; return null; };
window.__CRAFT_FLOW_MOCK__ = {
  locale:navigator.language, theme:innerWidth < 600 ? 'dark' : 'light',
  capabilities:{message:false}, callServerTool:(name,args={})=>window.callFixture(name,args)
};
"""


def fixture(home, version="1.0.0", offline=False):
    card = dict(id=PACK, name="Paper Boat", zhName="纸船短片", category="film",
                version=version, author="Studio QA", description="替换照片，推近两秒。",
                enDescription="Replace the photo for a two-second push in.",
                runtime="declarative", community=True, noApiKey=True)
    manifest = dict(card, schemaVersion=1, projectScope="new", nextModule="timeline",
                    inputs=[dict(id="photo", label="照片", enLabel="Photo", type="image", required=True)],
                    steps=[dict(id="render", action="timeline.render", args=dict(
                        width=1280, height=720, transitionSec=0.3,
                        clips=[dict(id="one", label="Photo", path="{{inputs.photo}}",
                                    durationSec=2, motion="zoom-in")]))])
    text = json.dumps(manifest, ensure_ascii=False)
    digest = sha256(text.encode()).hexdigest()
    row = dict(card, sourceUrl=SOURCE, sha256=digest)
    registry = json.dumps(dict(schemaVersion=1, packs=[row]))
    (home / "fixtures.json").write_text(json.dumps({
        BASE + "registry.json": None if offline else registry, SOURCE: text,
    }), encoding="utf-8")
    return text.encode(), digest


@contextmanager
def server(home):
    home.mkdir()
    preload = home / "offline.cjs"
    preload.write_text(PRELOAD, encoding="utf-8")
    project = home / "data" / "projects" / PROJECT["id"] / "project.json"
    project.parent.mkdir(parents=True)
    project.write_text(json.dumps(PROJECT), encoding="utf-8")
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "SYSTEMROOT") if k in os.environ}
    env.update(HOME=str(home), USERPROFILE=str(home), TMPDIR=str(home),
               TMP=str(home), TEMP=str(home), NO_PROXY="*")
    node = os.environ.get("CRAFT_FLOW_TEST_NODE", "node")
    registry = (DIST.parent / "src" / "engines" / "registry.mjs").as_uri()
    modules = json.loads(subprocess.check_output([
        node, "--input-type=module", "-e",
        "const {STUDIO_MODULES} = await import(process.argv[1]); console.log(JSON.stringify(STUDIO_MODULES))",
        registry], cwd=home, env=env, timeout=10))
    proc = subprocess.Popen([node, "--require", str(preload), str(DIST / "server.cjs"), "--data-dir=data"],
                            cwd=home, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            text=True, encoding="utf-8")
    counter = 0

    def rpc(method, params):
        nonlocal counter
        counter += 1
        msg = dict(jsonrpc="2.0", method=method, params=params)
        if not method.startswith("notifications/"):
            msg["id"] = counter
        proc.stdin.write(json.dumps(msg) + "\n")
        proc.stdin.flush()
        if "id" not in msg:
            return
        watchdog = Timer(15, proc.kill)
        watchdog.start()
        try:
            while line := proc.stdout.readline():
                reply = json.loads(line)
                if reply.get("id") == counter:
                    assert "error" not in reply, reply
                    return reply["result"]
            raise AssertionError(f"MCP stopped while processing {method}")
        finally:
            watchdog.cancel()

    try:
        rpc("initialize", dict(protocolVersion="2024-11-05", capabilities={},
                               clientInfo=dict(name="workflow-ui-test", version="1")))
        rpc("notifications/initialized", {})

        def call(name, args):
            return rpc("tools/call", {"name": name, "arguments": args})

        yield call, modules
        assert json.loads(project.read_text(encoding="utf-8")) == PROJECT
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        proc.stdout.close()


def verify(browser, home, call, modules, width, locale, screenshots):
    zh = locale.startswith("zh")
    workflows = home / ".craft-flow" / "workflows"
    requests = home / "requests.log"
    failures, created, statuses, previews = [], [], [], []
    initial, digest = fixture(home)

    def dispatch(name, args):
        if name == "studio_google_account" and args == {"action": "status"}:
            return {"state": "signed_out"}
        if name == "studio_bootstrap":
            # Do not ask the server to detect browsers, credentials or the host runtime.
            data = call("studio_refresh_workflows", {})["structuredContent"]
            assert Path(data["workflowRoots"]["user"]).resolve() == workflows
            assert data["plaza"]["communityStatus"]["state"] == "empty"
            return dict(data, requestedMode="flows", requestedFlowsTab="installed",
                        modules=modules, activeProject=PROJECT, apiStatus={"configured": False})
        action = args.get("action")
        if name == "studio_refresh_workflows" and args in ({}, {"community": "refresh"}):
            result = call(name, args)
            statuses.append(result["structuredContent"]["plaza"]["communityStatus"]["state"])
            return result
        if name == "studio_manage_flow_packs" and (
            action in {"recipe_preview", "recipe_save"} or
            (action in {"install", "inspect_source"} and args.get("workflowId") == PACK
             and args.get("communitySha256") and not {"sourceUrl", "localDir", "remoteRegistryUrl"} & args.keys())
        ):
            result = call(name, args)
            data = result.get("structuredContent") or {}
            if action == "recipe_preview" and "recipe" in data:
                assert "Private-" not in json.dumps(args), "Private data passed to preview"
                previews.append(data["recipe"])
            if action == "recipe_save":
                assert args["sha256"] == previews[-1]["sha256"] and args["text"] == previews[-1]["text"]
                created.append(data["created"]["id"])
            return result
        raise AssertionError(f"Unexpected tool {name} / {action} (blocked)")

    def bridge(name, args):
        try:
            return dispatch(name, args)
        except Exception as exc:
            failures.append(str(exc))
            raise

    def route(r):
        if r.request.url == APP or r.request.url.startswith(("data:", "blob:")):
            r.continue_()
        else:
            failures.append("External browser request blocked")
            r.abort()

    context = browser.new_context(offline=True, service_workers="block", accept_downloads=True,
                                  viewport={"width": width, "height": 900}, locale=locale)
    context.route("**/*", route)
    context.route_web_socket("**/*", lambda ws: ws.close())
    page = context.new_page()
    page.set_default_timeout(6000)
    page.on("pageerror", lambda e: failures.append(str(e)))
    page.expose_function("callFixture", bridge)
    page.add_init_script(BRIDGE)
    loc = page.locator

    def shot(label):
        if screenshots:
            if label != "failure":
                expect(loc("#toasts .cf-toast")).to_have_count(0, timeout=8000)
            page.screenshot(path=screenshots / f"{locale}-{width}-{label}.png", animations="disabled")

    def fits(selector):
        clipped = loc(selector).evaluate_all("""nodes => nodes.filter(e => {
          const r = e.getBoundingClientRect();
          return r.width && (r.left < -1 || r.right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 1);
        }).map(e=>e.id || e.className)""")
        assert not clipped, (locale, width, "horizontal overflow", clipped)
        assert page.url == APP and len(context.pages) == 1 and not page.evaluate("!!window.externalLink")
        assert not failures, failures

    try:
        page.goto(APP)
        plaza = loc("#btn-flows-tab-plaza")
        search = loc("#inp-plaza-search")
        cards = loc(".cf-plaza-card")
        expect(plaza).to_contain_text("广场" if zh else "Plaza")
        plaza.click()
        expect(loc('[data-plaza-cat="keyless"]')).to_contain_text("免 Key" if zh else "No API Key")
        expect(cards.first).to_be_visible()
        n = cards.count()
        assert n > 2
        loc('[data-plaza-cat="keyless"]').click()
        assert 0 < cards.count() < n
        search.fill("WeChat")
        expect(cards).to_have_count(1)
        expect(cards.locator("h4")).to_contain_text("微信" if zh else "WeChat")
        search.fill("qa-not-a-pack")
        expect(loc(".cf-plaza-empty")).to_contain_text("没有匹配" if zh else "No matching workflows")
        search.fill("")
        loc('[data-plaza-cat="all"]').click()
        expect(cards).to_have_count(n)
        assert not requests.exists(), "Bootstrap/filtering must stay offline"
        shot("plaza")
        fits(".cf-module-main,.cf-plaza-header,.cf-plaza-card,#inp-plaza-search")

        sync = loc("#btn-plaza-refresh-community")
        status = loc("#cf-community-status")
        install = loc(f'[data-plaza-install="{PACK}"]')
        inspect = loc(f'[data-wf-inspect="{PACK}"]')
        sync.click()
        expect(install).to_have_attribute("data-community-sha256", digest)
        expect(inspect).to_have_attribute("data-community-sha256", digest)
        expect(status).to_contain_text("社区已更新" if zh else "Community updated")
        assert statuses == ["fresh"]
        loc('[data-plaza-cat="community"]').click()
        expect(cards).to_have_count(1)
        search.fill(PACK)
        expect(cards).to_have_count(1)
        expect(cards.locator("h4")).to_contain_text("纸船短片" if zh else "Paper Boat")
        shot("community")
        fits(".cf-module-main,.cf-plaza-header,.cf-plaza-card,#btn-plaza-refresh-community")
        inspect.click()
        expect(loc("#modal-root")).to_contain_text("timeline.render")
        loc("#btn-close-modal").click()
        install.click()
        expect(loc(f'[data-plaza-open="{PACK}"]')).to_be_visible()
        original = workflows / PACK / "flow.json"
        assert original.read_bytes() == initial

        # The current version stays usable when GitHub is unavailable.
        fixture(home, offline=True)
        sync.click()
        expect(status).to_contain_text("刷新失败" if zh else "Refresh failed")
        assert statuses[-1] == "error"
        expect(loc(f'[data-plaza-open="{PACK}"]')).to_be_visible()
        shot("cached")
        updated, new_digest = fixture(home, version="1.1.0")
        sync.click()
        expect(install).to_have_attribute("data-community-sha256", new_digest)
        expect(cards).to_have_attribute("data-community-state", "update")
        install.click()
        expect(loc("#btn-confirm-modal-go")).to_be_visible()
        assert original.read_bytes() == initial
        loc("#btn-confirm-modal-go").click()
        expect(loc(f'[data-plaza-open="{PACK}"]')).to_be_visible()
        assert original.read_bytes() == updated

        # The previous local digest expires when the file changes while the
        # update confirmation is open. Confirming must not overwrite the edit.
        _, next_digest = fixture(home, version="1.2.0")
        sync.click()
        expect(install).to_have_attribute("data-community-sha256", next_digest)
        install.click()
        expect(loc("#btn-confirm-modal-go")).to_be_visible()
        custom = updated + b"\n"
        original.write_bytes(custom)
        loc("#btn-confirm-modal-go").click()
        expect(loc("#toasts .is-error").last).to_be_visible()
        assert original.read_bytes() == custom
        # A regular local refresh still flags the edit without any HTTP access.
        loc("#btn-flows-tab-installed").click()
        loc("#btn-wf-refresh").click()
        expect(loc("#toasts")).to_contain_text("已同步" if zh else "Synced")
        plaza.click()
        search.fill(PACK)
        expect(cards).to_have_attribute("data-community-state", "conflict")
        expect(cards.locator("[data-plaza-install],[data-plaza-uninstall]")).to_have_count(0)
        expect(inspect).to_be_visible()
        assert statuses[-1] == "cached" and original.read_bytes() == custom
        shot("conflict")

        # A real project snapshot should contain the edit decisions, not its paths,
        # title or prompt. The host supplies only the project ID for extraction.
        loc("#btn-flows-tab-installed").click()
        loc("#btn-wf-save-as").click()
        loc("#sel-recipe-from").select_option("project")
        loc("#sel-recipe-kind").select_option("timeline")
        loc("#inp-recipe-name").fill("Two Shots")
        loc("#inp-recipe-author").fill("Studio QA")
        loc("#btn-recipe-preview").click()
        text = loc("#recipe-text")
        expect(loc("#btn-recipe-save")).to_be_visible()
        recipe = text.input_value()
        assert "Private-" not in recipe and "pan-left" in recipe and "Two Shots" in recipe
        assert not created and len(previews) == 1
        overview = loc(".cf-recipe-overview")
        expect(overview).to_contain_text("镜头 1" if zh else "Shot 1")
        expect(overview).to_contain_text("FFmpeg")
        if not zh:
            assert not re.search(r"[\u4e00-\u9fff]", overview.inner_text()), overview.inner_text()
        fits(".cf-module-main,#recipe-text,#btn-recipe-save")
        shot("preview")
        loc("#btn-recipe-save").click()
        active = loc(".cf-flow-card.is-active")
        expect(active).to_be_visible()
        expect(active).to_have_attribute("data-wf-select", created[0])
        saved = workflows / created[0] / "flow.json"
        preserved = saved.read_bytes()
        assert b"Private-" not in preserved and b"pan-left" in preserved

        # Share a configured form. Never put the input asset in the clipboard.
        photo = loc("input[data-wf-input]").first
        photo.fill("/Private-Photo/new.jpg")
        loc("#btn-wf-share").click()
        expect(loc("#btn-recipe-save")).to_be_visible()
        shared = text.input_value()
        assert "Private-" not in shared and "pan-left" in shared
        assert json.loads(shared)["author"] == "Studio QA"
        assert text.get_attribute("readonly") is not None
        loc("#btn-recipe-copy").click()
        if width < 600:
            page.wait_for_function("""() => {
              const e=document.querySelector('#recipe-text');
              return e && e.selectionStart===0 && e.selectionEnd===e.value.length;
            }""")
        else:
            page.wait_for_function("() => !!window.copied")
            assert page.evaluate("window.copied") == shared
        with page.expect_download() as capture:
            loc("#btn-recipe-download").click()
        download = capture.value
        assert download.suggested_filename.endswith(".json")
        assert download.path().read_text(encoding="utf-8") == shared
        loc("#btn-recipe-close").click()

        # A broken import must not leave the previous preview saveable. Use both
        # upload and paste in each locale and import the same name twice.
        for via_file in (False, True):
            plaza.click()
            loc("#btn-plaza-toggle-import").click()
            raw = loc("#inp-recipe-text")
            if via_file:
                loc("#inp-recipe-file").set_input_files({
                    "name": "story.json", "mimeType": "application/json", "buffer": shared.encode()})
                expect(raw).to_have_value(shared)
            else:
                raw.fill("{broken")
                loc("#btn-recipe-preview").click()
                expect(loc(".cf-recipe [role=alert]")).to_be_visible()
                expect(loc("#btn-recipe-save")).to_have_count(0)
                raw.fill(shared)
            count = len(created)
            loc("#btn-recipe-preview").click()
            expect(loc("#btn-recipe-save")).to_have_text("保存并做同款" if zh else "Save & remix")
            assert len(created) == count and saved.read_bytes() == preserved
            if not via_file:
                shot("import")
            fits(".cf-module-main,#btn-recipe-save")
            loc("#btn-recipe-save").click()
            expect(active).to_be_visible()
            assert len(created) == count + 1 and len(set(created)) == len(created)
            expect(active).to_have_attribute("data-wf-select", created[-1])
            expect(photo).to_have_value("")
            assert saved.read_bytes() == preserved and original.read_bytes() == custom
            assert all((workflows / uid / "flow.json").is_file() for uid in created)
        if not zh:
            expect(loc(".cf-flow-runner-grid .cf-card-sub").first).to_have_text(json.loads(recipe)["enDescription"])
        fits(".cf-module-main,#btn-wf-share")
        shot("ready")
        # A built-in script is shared by reference, without its code or the
        # source file. A newly saved preset must still require local approval.
        loc('[data-wf-select="wechat-sticker-pack"]').click()
        sheet = loc('[data-wf-input="sheetPath"]')
        preset = loc('[data-wf-input="platformPreset"]')
        sheet.fill("/Private-Photo/sheet.png")
        preset.select_option("telegram")
        loc("#btn-wf-share").click()
        expect(overview).to_contain_text("内置脚本" if zh else "built-in script")
        portable = json.loads(text.input_value())
        assert portable["runtime"] == "builtin-preset"
        assert portable["builtinPreset"] == "wechat-sticker-pack"
        assert portable["settings"]["platformPreset"] == "telegram"
        assert not {"scriptCode", "entry", "trusted", "files"} & portable.keys()
        assert "Private-" not in text.input_value()
        loc("#btn-recipe-save").click()
        expect(loc(".cf-trust-gate")).to_be_visible()
        expect(loc("#btn-wf-run")).to_be_disabled()
        expect(preset).to_have_value("telegram")
        expect(sheet).to_have_value("")
        expect(active).to_have_attribute("data-wf-select", created[-1])
        assert len(set(created)) == len(created) == 4
        fits(".cf-module-main,.cf-trust-gate,#btn-wf-run")
        shot("script")
        urls = requests.read_text(encoding="utf-8").splitlines()
        assert set(urls) == {BASE + "registry.json", SOURCE} and urls.count(BASE + "registry.json") == 4, urls
        print(f"PASS {locale} {width}px, {n} bundled, community {statuses}, "
              f"{len(previews)} previews, {len(created)} distinct copies, 0 runs")
    except Exception:
        shot("failure")
        print("Failures:", failures, "statuses:", statuses, "toasts:", loc("#toasts").inner_text())
        raise
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshots", type=Path)
    options = parser.parse_args()
    if options.screenshots:
        options.screenshots.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="cf-offline-ui-") as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, downloads_path=tmp,
            args=["--disable-gpu", "--disable-gpu-vsync", "--disable-frame-rate-limit",
                  "--disable-background-networking", "--disable-sync", "--no-first-run",
                  "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            for width, locale in [(520, "zh-CN"), (360, "en-US"), (1240, "en-US")]:
                home = Path(tmp).resolve() / f"{locale}-{width}"
                with server(home) as (call, modules):
                    verify(browser, home, call, modules, width, locale, options.screenshots)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
