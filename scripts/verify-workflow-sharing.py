"""Offline smoke test for dist/app.html + dist/server.cjs. Run after building.

python3 scripts/verify-workflow-sharing.py [--screenshots ../checks/ui]
Requires Python Playwright, Chrome and Node. Uses a fresh temporary home for
each locale. Local fixtures supply community HTTP responses. GitHub links and
clipboard operations are recorded in the test page only.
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
# Pin a published catalog row directly. CI does not require the community repo.
PREVIEW_ID = "community-before-after"
PREVIEW_DIGEST = "529b9dc69030a40a6485882c9931a028eb11b0c6c981287410a1c29446330fca"
ISSUE_FORM = "https://github.com/ZSeven-W/craft-flow-community/issues/new?template="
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
window.copyAttempts = [];
window.opened = [];
Object.defineProperty(navigator, 'clipboard', {value:{
  writeText:async text => {
    window.copyAttempts.push(text);
    if (innerWidth < 600) throw Error('Clipboard permission denied');
    window.copied = text;
  }
}});
document.execCommand = () => false;
// noopener may return null even after success. Never overwrite the copied draft with a URL.
window.open = url => { window.opened.push(String(url)); return innerWidth < 600 ? {closed:false} : null; };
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


def preview_fixture(home, stale=False):
    # One exact match plus a new ID with the original digest. A second refresh
    # changes the matched ID's digest, so neither card may keep a preview.
    card = dict(id=PREVIEW_ID, name="Before & After", zhName="原图与成片对比", badge="A/B",
                category="film", author="Craft Flow", authorUrl="https://github.com/ZSeven-W",
                description="选两张构图相同的横图，先看原图，再叠化到成片。默认约 4.6 秒，输出 1280 × 720 无声 MP4。需 FFmpeg，使用本机素材。",
                enDescription="Compare two matched landscape shots with a dissolve. The default cut runs "
                              "about 4.6 seconds. Requires FFmpeg and renders a silent 1280 × 720 MP4 locally.",
                runtime="declarative", community=True, noApiKey=True,
                sourceUrl=BASE + f"packs/{PREVIEW_ID}/flow.json", sha256=PREVIEW_DIGEST, version="1.0.0")
    other_id = "community-unrelated"
    other = dict(card, id=other_id, sourceUrl=BASE + f"packs/{other_id}/flow.json",
                 name="Unrelated", zhName="其他工作流")
    if stale:
        card.update(sha256="a" * 64, version="1.0.1")
    registry = json.dumps(dict(schemaVersion=1, packs=[card, other]))
    (home / "fixtures.json").write_text(json.dumps({BASE + "registry.json": registry}), encoding="utf-8")
    return card["sha256"]


@contextmanager
def server(home):
    home.mkdir()
    preload = home / "offline.cjs"
    preload.write_text(PRELOAD, encoding="utf-8")
    project = home / "data" / "projects" / PROJECT["id"] / "project.json"
    project.parent.mkdir(parents=True)
    project.write_text(json.dumps(PROJECT), encoding="utf-8")
    # Recovery must not switch projects or silently repeat a generation.
    prior = project.parent.parent / "qa-interrupted" / "project.json"
    prior.parent.mkdir()
    prior.write_text(json.dumps(dict(id=prior.parent.name, workflowRuns=[
        dict(workflowId="gear-foundry", runId="wf_gear-foundry_test", status="cancelled_partial",
             reusableCount=5, planHash="a" * 64, imageHashes=["b" * 64] * 5,
             createdAt="2026-01-01T00:00:00Z"),
    ])), encoding="utf-8")
    index = home / "data" / "index.json"
    index.write_text(json.dumps(dict(activeProjectId=PROJECT["id"],
                                     projectIds=[PROJECT["id"], prior.parent.name])), encoding="utf-8")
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
        assert json.loads(index.read_text(encoding="utf-8"))["activeProjectId"] == PROJECT["id"]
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
    failures, created, statuses, previews, tool_calls = [], [], [], [], []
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
        tool_calls.append((name, action))
        if name == "studio_refresh_workflows" and args == {"recoveryFor": "gear-foundry"}:
            return call(name, args)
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

    def block_socket(socket):
        failures.append("External browser socket blocked")
        socket.close()

    context = browser.new_context(offline=True, service_workers="block", accept_downloads=True,
                                  viewport={"width": width, "height": 900}, locale=locale)
    context.route("**/*", route)
    context.route_web_socket("**/*", block_socket)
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
        assert page.url == APP and len(context.pages) == 1 and not page.evaluate("window.opened.length")
        assert not failures, failures

    def submission(idea=False):
        # Drafting is a local operation. No account, automatic clipboard write,
        # issue creation, attachment, project modification or generation.
        original_recipe = loc("#recipe-text").input_value()
        before = len(tool_calls), requests.read_bytes()
        copies = page.evaluate("window.copyAttempts.length")
        submit = loc("#btn-recipe-submit")
        preview = loc("#btn-submit-preview")
        copy = loc("#btn-submit-copy")
        github = loc("#btn-submit-github")
        markdown = loc("#submit-markdown")
        if idea:
            expect(submit).to_contain_text("建议" if zh else "idea")
        else:
            expect(submit).to_contain_text("投稿" if zh else "Submit")
        submit.click()
        name = loc("#inp-submit-name")
        author = loc("#inp-submit-author")
        expect(name).to_have_value(json.loads(original_recipe)["name"])
        expect(author).to_have_value(json.loads(original_recipe)["author"])
        expect(github).to_be_hidden()
        expect(copy).to_be_hidden()
        title = "Sticker sheet" if idea else "Two-shot dissolve"
        name.fill(title)
        author.fill("Studio QA")
        use = "Slice a sticker sheet." if idea else "Compare two versions of a product photo."
        loc("#inp-submit-use").fill(use)
        instructions = loc("#inp-submit-how")
        tests = loc("#inp-submit-tests")
        if not idea:
            preview.click()
            expect(loc(".cf-submission [role=alert]")).to_be_visible()
            expect(copy).to_be_hidden()
            for private in ("/Users/example/Private-Photo/start.png", r"C:\Private-Photo\start.png",
                            "qa@example.invalid", "api_key=not-a-real-key"):
                instructions.fill(private)
                preview.click()
                expect(loc(".cf-submission [role=alert]")).to_contain_text("移除" if zh else "personal")
                expect(markdown).to_be_hidden()
                expect(copy).to_be_hidden()
                expect(github).to_be_hidden()
        how = "Choose a green-screen sticker grid." if idea else "Select two landscape photos and render."
        instructions.fill(how)
        tests.fill("")
        fits(".cf-module-main,.cf-submission,#btn-submit-preview")
        preview.click()
        expect(markdown).to_be_visible()
        assert markdown.get_attribute("readonly") is not None
        body = markdown.input_value()
        assert body.startswith("## Craft Flow · " + title)
        assert all(value in body for value in ("Studio QA", use, how))
        assert "Private-" not in body and str(home) not in body
        assert "未测试" in body or "not tested" in body.lower()
        fence = "```"
        if idea:
            assert fence not in body and "builtinPreset" not in body and "baseDigest" not in body
        else:
            assert body.count(fence) == 2 and fence + "json\n" in body
            block = body.split(fence + "json\n")[1].split(fence)[0]
            document = json.loads(block)
            assert document["steps"] == json.loads(original_recipe)["steps"]
            assert document["name"] == title and document["author"] == "Studio QA"
            assert document["community"] and document["id"].startswith("community-")
            assert document["noApiKey"] and document["runtime"] == "declarative"
            assert "FFmpeg" in body and ("授权" if zh else "License") in body
            assert len(block.encode("utf-8")) <= 48000
        expect(github).to_be_hidden()
        assert page.evaluate("window.copyAttempts.length") == copies
        fits(".cf-module-main,.cf-submission,#btn-submit-copy")
        if not idea:
            shot("submission")
        copy.click()
        expect(github).to_be_visible()
        assert page.evaluate("window.copyAttempts.slice(-1)") == [body]
        assert page.evaluate("window.copyAttempts.length") == copies + 1
        if screenshots and not idea and width >= 600:
            (screenshots / "draft.md").write_text(page.evaluate("window.copied"), encoding="utf-8")
        if width < 600:
            expect(markdown).to_be_visible()
            assert markdown.evaluate("e=>e.selectionStart===0 && e.selectionEnd===e.value.length")
        else:
            assert page.evaluate("window.copied") == body
        assert not page.evaluate("window.opened.length")
        # The opener is a local recorder installed before any application JS.
        # Assert the exact static destination and no draft in the query string.
        github.click()
        template = "flow-pack-submission.yml" if idea else "workflow.yml"
        assert page.evaluate("window.opened.splice(0)") == [ISSUE_FORM + template]
        assert page.evaluate("window.copyAttempts.length") == copies + 1
        loc("#btn-submit-edit").click()
        expect(name).to_have_value(title)
        expect(github).to_be_hidden()
        if not idea:
            tests.fill("Reviewed the two shot settings locally.")
            shot("draft")
            preview.click()
            expect(markdown).to_be_visible()
            assert "Reviewed the two shot settings locally." in markdown.input_value()
            expect(github).to_be_hidden()
            assert page.evaluate("window.copyAttempts.length") == copies + 1
            loc("#btn-submit-edit").click()
        loc("#btn-submit-back").click()
        expect(loc("#btn-recipe-save")).to_be_visible()
        assert loc("#recipe-text").input_value() == original_recipe
        assert (len(tool_calls), requests.read_bytes()) == before
        fits(".cf-module-main,#btn-recipe-save")

    def check_frames():
        # This separate fixture never provides a flow.json response. Previewing
        # a result must not download, install, play or execute anything.
        plaza.click()
        search.fill("")
        loc('[data-plaza-cat="community"]').click()
        trigger = loc("button[data-flow-preview]")
        view = loc("[data-flow-preview-view]")
        frames = view.locator("button[data-flow-frame]")
        expected = preview_fixture(home)
        assets = DIST.parent / "src" / "ui" / "modules" / "plaza-frames.json"
        bundled = json.loads(assets.read_text(encoding="utf-8"))
        preview, = [row for row in bundled if row["id"] == PREVIEW_ID and row["sha256"] == expected]
        sources = ["data:image/webp;base64," + frame["webp"] for frame in preview["frames"]]
        assert len(set(sources)) >= 2
        sync.click()
        match = loc(f'[data-plaza-install="{PREVIEW_ID}"]')
        expect(match).to_have_attribute("data-community-sha256", expected)
        expect(cards).to_have_count(2)
        expect(trigger).to_have_count(1)
        expect(cards.filter(has=match).locator("button[data-flow-preview]")).to_have_count(1)
        expect(view).to_be_hidden()
        before = len(tool_calls), requests.read_bytes()
        trigger.click()
        expect(view).to_be_visible()
        expect(frames.first).to_have_attribute("aria-pressed", "true")
        expect(frames).to_have_count(len(sources))
        expect(view.locator("iframe,video,audio")).to_have_count(0)
        images = view.locator("img")
        expect(images.first).to_be_visible()
        assert images.evaluate_all("""async nodes => {
          await Promise.all(nodes.map(img => img.decode()));
          return nodes.every(img => img.src.startsWith('data:image/') && img.naturalWidth && img.naturalHeight);
        }""")

        def frame_source():
            return images.evaluate_all("""async elements => {
              const visible = elements.filter(e=>e.getBoundingClientRect().width > 0);
              const image = visible.sort((a,b)=>b.clientWidth-a.clientWidth)[0];
              await image.decode();
              return image.currentSrc;
            }""")

        assert frame_source() == sources[0], "First frame differs from the bundled preview"
        fits(".cf-module-main,.cf-plaza-card,[data-flow-preview-view]")
        shot("frames")
        frames.last.click()
        expect(frames.last).to_have_attribute("aria-pressed", "true")
        expect(frames.first).to_have_attribute("aria-pressed", "false")
        assert frame_source() == sources[-1], "Last frame differs from the bundled preview"
        loc("button[data-flow-preview-close]").click()
        expect(view).to_be_hidden()
        expect(trigger).to_be_focused()
        # A search re-renders just the grid. Newly inserted previews must
        # still respond to keyboard controls and restore focus on dismissal.
        search.fill(PREVIEW_ID)
        expect(cards).to_have_count(1)
        trigger.click()
        expect(frames.first).to_be_focused()
        expect(frames.first).to_have_attribute("aria-pressed", "true")
        frames.first.press("Escape")
        expect(view).to_be_hidden()
        expect(trigger).to_be_focused()
        search.fill("")
        assert (len(tool_calls), requests.read_bytes()) == before
        stale = preview_fixture(home, stale=True)
        sync.click()
        expect(match).to_have_attribute("data-community-sha256", stale)
        expect(cards).to_have_count(2)
        expect(trigger).to_have_count(0)
        expect(view).to_be_hidden()
        assert statuses[-2:] == ["fresh", "fresh"]
        fits(".cf-module-main,.cf-plaza-card")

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
        # These built-ins can run locally. Opening the optional paid mode and
        # cancelling it must not invoke a host tool, upload an image, or run.
        featured = loc(".cf-flagship-grid .cf-plaza-card")
        expect(featured).to_have_count(3)
        for workflow, count in (("gear-foundry", 10), ("sticker-factory", 4), ("commerce-director", 3)):
            open_pack = loc(f'[data-plaza-open="{workflow}"]')
            entry = featured.filter(has=open_pack)
            expect(entry).to_have_count(1)
            expect(entry).to_contain_text("AI 付费" if zh else "Paid AI")
            expect(open_pack).to_have_count(1)
            before = len(tool_calls)
            open_pack.click()
            expect(loc(f'.cf-flow-card.is-active[data-wf-select="{workflow}"]')).to_be_visible()
            local = loc('[data-flagship-mode="local"]')
            expect(local).to_have_attribute("aria-pressed", "true")
            loc('[data-flagship-mode="ai"]').click()
            if workflow == "gear-foundry":
                loc('[data-wf-input="theme"]').fill("Midnight")
            else:
                loc('[data-wf-input="imagePath"]').fill("/Private-Photo/mock.png")
            loc("#btn-wf-run").click()
            expect(loc("#modal-root")).to_contain_text(f"{count} 次生图" if zh else f"{count} image requests")
            loc("#btn-close-modal-ok").click()
            expect(loc("#btn-confirm-modal-go")).to_be_hidden()
            if workflow == "gear-foundry":
                loc("#flagship-find").click()
                loc("#flagship-source").select_option("0")
                expect(loc("#flagship-resume")).not_to_be_checked()
                loc("#btn-wf-run").click()
                expect(loc("#btn-confirm-modal-go")).to_be_hidden()
                loc("#flagship-resume").check()
                expect(loc("#flagship-source")).to_be_in_viewport()
                expect(loc("#flagship-resume")).to_be_in_viewport()
                fits(".cf-module-main,.cf-flagship,#flagship-source")
                shot("recovery")
                loc("#btn-wf-run").click()
                expect(loc("#modal-root")).to_contain_text("仅补 5 次生图" if zh else "Only 5 image requests")
                loc("#btn-close-modal-ok").click()
                assert tool_calls[before:] == [("studio_refresh_workflows", None)]
                before += 1
            local.click()
            fits(".cf-module-main,.cf-flow-runner-grid,.cf-flagship,#btn-wf-run")
            assert len(tool_calls) == before and not requests.exists()
            plaza.click()
        loc('[data-plaza-cat="keyless"]').click()
        assert 0 < cards.count() < n
        search.fill("WeChat")
        # Keep checking the original slicer and distinguish it from the factory.
        expect(cards).to_have_count(2)
        for workflow in ("wechat-sticker-pack", "sticker-factory"):
            match = cards.filter(has=loc(f'[data-plaza-open="{workflow}"]'))
            expect(match.locator("h4")).to_contain_text("微信" if zh else "WeChat")
        search.fill("wechat-sticker-pack")
        expect(cards).to_have_count(1)
        expect(cards.locator('[data-plaza-open="wechat-sticker-pack"]')).to_be_visible()
        search.fill("qa-not-a-pack")
        expect(loc(".cf-plaza-empty")).to_contain_text("没有匹配" if zh else "No matching workflows")
        search.fill("")
        loc('[data-plaza-cat="all"]').click()
        expect(cards).to_have_count(n)
        # The plaza's main submission CTA must start a local draft.
        start = loc('button[data-start-submission="local"]')
        expect(start).to_contain_text("准备投稿" if zh else "Prepare submission")
        start.click()
        expect(loc("#sel-recipe-from")).to_have_value("project")
        expect(loc("#btn-submit-github")).to_be_hidden()
        loc("#btn-recipe-close").click()
        expect(start).to_be_visible()
        assert not requests.exists(), "Bootstrap/filtering and starting a draft must stay offline"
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
        submission()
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
            page.wait_for_function("value => window.copied === value", arg=shared)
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
        submission(idea=True)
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
        check_frames()
        assert requests.read_text(encoding="utf-8").splitlines() == urls + [BASE + "registry.json"] * 2
        print(f"PASS {locale} {width}px, {n} bundled, community {statuses}, "
              f"{len(previews)} previews, {len(created)} distinct copies, 2 local drafts, embedded frames, 0 runs")
    except Exception:
        shot("failure")
        print("Failures:", failures, "statuses:", statuses, "toasts:", loc("#toasts").inner_text(),
              "alerts:", loc(".cf-recipe [role=alert]").all_inner_texts())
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
