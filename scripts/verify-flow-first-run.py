"""Offline check for the built Craft Flow UI. Requires Python Playwright and Chrome.

From the plugin directory, run python3 scripts/verify-flow-first-run.py [release.zip].
Uses no account, system permissions, browser extensions or generation service.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PROMPT = "纸船 <白色> & 雨后湖面"
HOME = "https://flow.google.com/"
PROJECT = HOME + "project/11111111-1111-1111-1111-111111111111"


def verify(browser, uri, driver, screenshots=False):
    failures = []

    def send(command, args=None, name=None):
        driver.stdin.write(json.dumps(dict(command=command, args=args, name=name)) + "\n")
        driver.stdin.flush()
        reply = json.loads(driver.stdout.readline())
        if "error" in reply:
            failures.append(reply["error"])
            raise AssertionError(reply["error"])
        return reply["value"]

    def route(request):
        url = request.request.url
        if url == uri or url.startswith(("data:", "blob:")):
            return request.continue_()
        failures.append("Blocked non-fixture request: " + url.split("?")[0])
        request.abort()

    def load(width, locale, music=False):
        context = browser.new_context(
            offline=True, service_workers="block", accept_downloads=False,
            viewport={"width": width, "height": 840}, locale=locale,
            device_scale_factor=2 if music and screenshots else 1,
        )
        context.route("**/*", route)
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on("pageerror", lambda e: failures.append(str(e)))
        page.expose_function("callFixture", lambda name, args: send("call", args, name))
        page.add_init_script("""
          window.__CRAFT_FLOW_MOCK__ = {
            locale:navigator.language, theme:innerWidth < 600 ? 'dark' : 'light',
            capabilities:{message:false},
            callServerTool:async (name, args={}) => {
              if (name === "studio_plugin_update") {
                (window.updateCalls ||= []).push(args);
                return args.action === "install"
                  ? {state:"installed",version:"9.0.0",backup:"v-test"}
                  : {state:"available",platform:"Windows x64",version:"9.0.0",channel:"preview",size:1000000,id:"offer"};
              }
              if (args.action === "macPoll" && window.holdNextPoll) {
                window.holdNextPoll = false;
                await new Promise(resolve => window.releasePoll = resolve);
                delete window.releasePoll;
              }
              const result = await window.callFixture(name, args);
              if (args.action === "macPoll") window.latestPoll = result;
              return result;
            }
          };
        """)
        if music:
            page.add_init_script("""
              const bridge = window.__CRAFT_FLOW_MOCK__;
              const fallback = bridge.callServerTool;
              const project = {id:"local-song", title:"Paper Boat", layers:[], mode:"audio", rev:1};
              window.musicActions = [];
              bridge.callServerTool = async (name,args={})=>{
                if (name === "studio_bootstrap")
                  return {...await fallback(name,args), runtimeHealth:{musicSession:true}, apiStatus:{configured:false}};
                if (name === "studio_create_project" && args.mode==="audio") return {project};
                if (name === "studio_flow_music" && args.projectId===project.id) {
                  window.musicActions.push(args.action);
                  if(args.action === "reviewExisting")
                    return {profile:"studio_mori",title:"月下纸舟",durationSec:35,selectionId:"local-review"};
                  if(args.action === "collectExisting" && args.selectionId==="local-review"){
                    const audio={id:"sample",title:"月下纸舟",kind:"music",path:"example.mp3",durationSec:35};
                    return {audio,project:{...project,rev:2,audioTracks:[audio],timeline:{clips:[],bgmPath:audio.path}}};
                  }
                }
                if(name === "studio_load_asset" && args.path==="example.mp3") return {};
                return fallback(name,args);
              };
            """)
        page.goto(uri)
        return page

    def fits(page):
        assert page.locator(".cf-flow-panel").evaluate("e=>e.scrollWidth<=e.clientWidth")
        assert page.url == uri and len(page.context.pages) == 1
        assert not failures, failures

    def check_price(page, text, label):
        page.locator("#flow-confirm").click()
        expect(page.locator(".cf-flow-price strong")).to_have_text(text)
        expect(page.locator("#flow-confirm")).to_have_text(label)
        assert "generate" not in send("log")["actions"]
        fits(page)

    try:
        # Exercise the actual built panel without opening a website or sending music.
        for width, locale in [(460, "zh-CN"), (720, "en-US")]:
            page = load(width, locale, music=True)
            page.locator('[data-module="audio"]').first.click()
            page.locator("#btn-music-existing").click()
            card = page.locator(".cf-aud-studio .cf-card").first
            expect(card).to_contain_text("@studio_mori · 月下纸舟 · 35s")
            assert card.evaluate("e=>e.scrollWidth<=e.clientWidth")
            assert page.evaluate("musicActions") == ["reviewExisting"]
            if screenshots and width == 460:
                (ROOT / ".tmp").mkdir(exist_ok=True)
                card.screenshot(path=ROOT / ".tmp/music-review.png", animations="disabled")
            page.locator("#btn-music-receive").click()
            expect(page.locator("[data-aud-assign]")).to_be_disabled()
            expect(page.locator("#btn-music-receive")).to_have_count(0)
            assert page.evaluate("musicActions") == ["reviewExisting","collectExisting"]
            assert not failures, failures
            page.context.close()
        # The update itself uses a local fixture, including an unsigned Windows
        # build. No request is allowed to escape the offline app.
        for width, locale in [(375, "zh-CN"), (720, "en-US")]:
            page = load(width, locale)
            page.locator("#btn-api-settings").click()
            diag = page.locator("#cf-diagnostics")
            page.evaluate("""Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{
                writeText:async text=>{if(innerWidth < 600)throw Error('denied'); window.copied=text}
            }})""")
            page.locator("#btn-cf-diagnostics").click()
            expect(diag.locator("textarea")).to_be_visible()
            expect(diag.locator("[role=status]")).to_contain_text("手动复制" if width < 600 else "Copied")
            value = diag.locator("textarea").input_value()
            assert "Craft Flow " in value and "Downloads " in value and "@" not in value
            if width >= 600:
                assert value == page.evaluate("window.copied")
            update = page.locator("#cf-update")
            page.locator('[data-update="check"]').click()
            expect(update).to_contain_text("9.0.0")
            page.locator('[data-update="review"]').click()
            expect(update).to_contain_text("尚未签名" if width < 600 else "unsigned")
            assert update.evaluate("e=>e.scrollWidth<=e.clientWidth")
            page.locator('[data-update="cancel"]').click()
            assert page.evaluate("window.updateCalls") == [{"action":"check"}]
            if width < 600:
                page.locator('[data-update-file]').set_input_files({
                    "name": "sample.zip", "mimeType": "application/zip", "buffer": b"x"*1000000})
                expect(update).to_contain_text("sample.zip")
                assert page.evaluate("window.updateCalls.length") == 1
            else:
                page.locator('[data-update="review"]').click()
            page.locator('[data-update="install"]').click()
            expect(update).to_contain_text("v-test")
            assert page.evaluate("window.updateCalls.length") == 2
            assert page.evaluate("window.updateCalls.at(-1).action") == "install"
            assert page.evaluate("window.updateCalls.at(-1).id") == "offer"
            assert page.evaluate("atob(window.updateCalls.at(-1).archive || '').length") == (1000000 if width < 600 else 0)
            page.context.close()
        send("newUser")
        page = load(375, "zh-CN")
        panel = page.locator(".cf-flow-panel")
        draft = page.locator("#flow-draft")
        start = page.locator("[data-mac-open=macStart]")
        resume = page.locator("[data-mac-open=macContinue]")
        page.locator("[data-flow-output=video]").click()
        page.locator("#cf-intake-prompt").fill(PROMPT)
        page.locator("[data-studio-launch=video]").click()
        expect(panel).to_contain_text("google.com/chrome")
        expect(start).to_have_count(0)
        expect(page.locator("#flow-confirm")).to_have_count(0)
        expect(draft).to_have_value(PROMPT)
        fits(page)
        send("mac", "permission")
        page.locator("[data-studio=status]").click()
        page.locator("[data-mac-open=macPermission]").click()
        expect(panel).to_contain_text("正在等待授权")
        expect(panel).to_contain_text("应用程序")
        assert send("log")["opened"] == ["permissions"]
        send("mac", "ready")
        expect(page.locator("[data-first-steps] li")).to_have_count(3)
        start.click()
        expect(page.locator("[data-show-login]")).to_be_visible()
        expect(panel).to_contain_text("Google 验证")
        assert "new" not in send("log")["ops"]
        page.locator("[data-show-login]").click()
        expect(panel).to_contain_text("插件会继续等待")
        expect(page.locator("[data-select-login]")).to_be_visible()
        send("delay")
        expect(panel).to_contain_text("Flow 首次使用提示")
        expect(panel).to_contain_text("当前账号无法使用 Flow")
        send("site", "welcome")
        expect(panel).to_contain_text("「开始使用」")
        expect(panel).to_contain_text("不会代你同意条款")
        expect(page.locator("[data-show-login]")).to_have_text("查看 Flow 窗口")
        expect(page.locator("[data-create-login]")).to_have_count(0)
        fits(page)
        send("expire")
        expect(resume).to_have_text("继续登录")
        expect(panel).to_contain_text("30 分钟内")
        send("site", "home")
        resume.click()
        create = page.locator("[data-create-login]")
        switch = page.locator("[data-use-window]")
        expect(create).to_have_text("确认账号并新建项目")
        expect(panel).to_contain_text("核对账号和权益")
        expect(panel).to_contain_text("不扣积分")
        expect(panel).to_contain_text("flow.google.com")
        expect(switch).to_have_text("使用当前 Flow 窗口")
        expect(page.locator("[data-show-login]")).to_be_visible()
        expect(page.locator("[data-select-login]")).to_be_visible()
        expect(page.locator("[data-stop-login]")).to_be_visible()
        fits(page)

        # A user click while the read-only check is in flight must never
        # carry over to a different home document (e.g. account change).
        page.evaluate("window.holdNextPoll = true")
        page.wait_for_function("typeof window.releasePoll === 'function'")
        send("site", "changedHome")
        create.click()
        expect(create).to_be_disabled()
        page.evaluate("window.releasePoll()")
        expect(panel).to_contain_text("重新核对账号")
        expect(create).to_be_enabled()
        assert "macCreate" not in send("log")["actions"]
        switch.click()
        expect(panel).to_contain_text("没有切换窗口")
        expect(switch).to_be_enabled()
        expect(create).to_have_count(0)
        send("allowSwitch")
        switch.click()
        expect(create).to_be_enabled()
        expect(draft).to_have_value(PROMPT)
        assert "new" not in send("log")["ops"]
        create.click()
        expect(resume).to_have_text("继续连接项目")
        expect(switch).to_have_count(0)
        expect(create).to_have_count(0)
        expect(panel).to_contain_text("还没收到项目创建结果")
        page.locator("#btn-close-modal").click()
        page.locator("#btn-open-flow").click()
        expect(resume).to_have_text("继续连接项目")
        expect(draft).to_have_value(PROMPT)
        fits(page)
        send("site", "welcome")
        resume.click()
        expect(panel).to_contain_text("「开始使用」")
        expect(panel).to_contain_text("不会重复新建")
        show = page.locator("[data-show-login]")
        expect(show).to_have_text("查看 Flow 窗口")
        show.click()
        expect(panel).to_contain_text("插件会继续等待")
        expect(panel).to_contain_text("「开始使用」")
        send("delay")
        page.wait_for_function("window.latestPoll?.stage === 'creating' && window.latestPoll.welcome && window.latestPoll.delayed")
        expect(panel).to_contain_text("「开始使用」")
        expect(create).to_have_count(0)
        expect(switch).to_have_count(0)
        send("site", "project")
        expect(page.locator(".cf-flow-ready")).to_be_visible()
        expect(panel).to_contain_text("Test studio")
        expect(draft).to_have_value(PROMPT)
        expect(page.locator("[data-studio-mode=video].is-active")).to_be_visible()
        log = send("log")
        assert log["saved"] == PROJECT and log["opened"] == ["permissions", HOME], log
        for action, count in {"macStart":1, "macContinue":2, "macUseWindow":2, "macCreate":1, "macStop":0}.items():
            assert log["actions"].count(action) == count, log
        assert log["ops"].count("new") == 1 and "quote" not in log["ops"], log
        check_price(page, "8 积分", "确认生成")
        draft.fill(PROMPT + "，近景")
        expect(page.locator(".cf-flow-price strong")).to_have_count(0)
        expect(page.locator("#flow-confirm")).to_have_text("查看所需积分")
        check_price(page, "8 积分", "确认生成")
        page.context.close()

        # An existing API setup must not hide Flow. A fresh service reuses
        # the saved project, not the previous panel's quote or authorization.
        send("restart")
        page = load(1100, "en-US")
        page.locator("#btn-open-flow").click()
        page.locator("[data-mac-open=macResume]").click()
        expect(page.locator(".cf-flow-ready")).to_be_visible()
        expect(page.locator("[data-mac-open=macStart]")).to_have_count(0)
        expect(page.locator(".cf-flow-price strong")).to_have_count(0)
        page.locator("#flow-draft").fill(PROMPT)
        check_price(page, "0 credits", "Confirm generation")
        page.locator("#flow-confirm").click()
        expect(page.locator("[data-recover]")).to_be_visible()
        expect(page.locator("#flow-confirm")).to_have_count(0)
        fits(page)
        log = send("log")
        assert log["opened"] == ["permissions", HOME, PROJECT], log
        assert log["ops"].count("new") == 1 and log["ops"].count("quote") == 3, log
        assert log["actions"].count("generate") == 1, log
        assert log["submitted"] == [dict(mode="image", prompt=PROMPT, credits=0)], log
        page.context.close()

        # A second simulated user chooses an existing project in a different
        # window. A failed first selection must leave the original login intact.
        send("newUser")
        page = load(480, "zh-CN")
        page.locator("#btn-open-flow").click()
        page.locator("#flow-draft").fill(PROMPT)
        page.locator("[data-mac-open=macStart]").click()
        select = page.locator("[data-select-login]")
        select.click()
        expect(page.locator("[data-mac-open=macContinue]")).to_be_visible()
        expect(page.locator(".cf-flow-panel")).to_contain_text("请在 Flow 左侧选择「所有媒体」")
        assert send("log")["saved"] == ""
        send("site", "foreground")
        select.click()
        expect(page.locator(".cf-flow-ready")).to_be_visible()
        expect(page.locator(".cf-flow-panel")).to_contain_text("Another studio")
        expect(page.locator("#flow-draft")).to_have_value(PROMPT)
        fits(page)
        final = send("log")
        assert final["saved"] == PROJECT[:-1] + "2", final
        assert final["actions"].count("macSelect") == 2 and "macStop" not in final["actions"], final
        assert final["ops"].count("new") == 1 and final["submitted"] == log["submitted"], final
        page.context.close()

        # A closed login window needs an explicit reopen. Losing the replacement
        # window after creation cannot authorize another new project.
        send("newUser")
        send("site", "closed")
        page = load(320, "zh-CN")
        page.locator("#btn-open-flow").click()
        page.locator("#flow-draft").fill(PROMPT)
        page.locator("[data-mac-open=macStart]").click()
        resume = page.locator("[data-mac-open=macContinue]")
        expect(resume).to_have_text("重新打开 Chrome")
        assert send("log")["opened"] == final["opened"] + [HOME]
        fits(page)
        send("site", "home")
        resume.click()
        create = page.locator("[data-create-login]")
        expect(create).to_be_enabled()
        fits(page)
        # The same click must go through exactly once if a pending poll
        # returns the same document. No second click is needed.
        page.evaluate("window.holdNextPoll = true")
        page.wait_for_function("typeof window.releasePoll === 'function'")
        create.click()
        expect(create).to_be_disabled()
        page.evaluate("window.releasePoll()")
        expect(resume).to_have_text("继续连接项目")
        send("site", "closed")
        resume.click()
        expect(resume).to_have_text("打开 Flow 首页")
        expect(page.locator(".cf-flow-panel")).to_contain_text("不会重复新建")
        assert send("log")["opened"] == final["opened"] + [HOME, HOME]
        fits(page)
        resume.click()
        expect(resume).to_have_text("打开 Flow 首页")
        send("site", "foreground")
        page.locator("[data-select-login]").click()
        expect(page.locator(".cf-flow-ready")).to_be_visible()
        expect(page.locator("#flow-draft")).to_have_value(PROMPT)
        recovered = send("log")
        assert recovered["opened"] == final["opened"] + [HOME, HOME, HOME], recovered
        assert recovered["ops"].count("new") == 2 and recovered["submitted"] == log["submitted"], recovered
        assert recovered["saved"] == PROJECT[:-1] + "2", recovered
        fits(page)
        page.context.close()

        # A signed-in user already has the desired profile open. Neither a
        # failed attempt nor a successful direct selection should open Chrome.
        send("newUser")
        page = load(320, "en-US")
        page.locator("#btn-open-flow").click()
        direct = page.locator("[data-mac-open=macUseWindow]")
        expect(direct).to_have_text("Use current Flow window")
        direct.click()
        expect(page.locator(".cf-flow-panel")).to_contain_text("bring the home page to the front")
        expect(direct).to_be_enabled()
        send("site", "home")
        send("allowSwitch")
        direct.click()
        expect(page.locator("[data-create-login]")).to_be_enabled()
        fits(page)
        page.locator("[data-stop-login]").click()
        expect(direct).to_be_enabled()
        page.wait_for_function("async () => (await window.callFixture('studio_google_flow', {action:'status'})).paused === undefined")
        selected = send("log")
        assert selected["opened"] == recovered["opened"] and selected["saved"] == "", selected
        assert selected["ops"].count("new") == 2 and selected["submitted"] == log["submitted"], selected
        assert selected["actions"].count("macUseWindow") == 4 and selected["actions"].count("macStop") == 1, selected
        page.context.close()
        assert not failures, failures
    finally:
        for failure in failures:
            print(failure, file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?")
    parser.add_argument("--if-available", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--screenshots", action="store_true", help="Save sample music review under .tmp/")
    options = parser.parse_args()
    try:
        from playwright.sync_api import sync_playwright, expect
    except ImportError:
        if not options.if_available:
            raise
        print("Python Playwright is not installed", file=sys.stderr)
        sys.exit(77)

    with TemporaryDirectory(prefix="cf-first-run-") as temp, sync_playwright() as pw:
        html = (ROOT / "dist/app.html").read_bytes()
        if options.archive:
            with ZipFile(options.archive) as archive:
                entry = "craft-flow/dist/app.html"
                assert archive.namelist().count(entry) == 1
                assert archive.read(entry) == html, "ZIP UI differs from dist/app.html"
        app = Path(temp) / "app.html"
        app.write_bytes(html)
        try:
            args = ["--disable-background-networking", "--disable-sync", "--no-first-run"]
            # A headless Mac may lack a display link. Keep offline UI checks independent of vsync.
            if sys.platform == "darwin":
                args.extend(["--disable-gpu-vsync", "--disable-frame-rate-limit", "--disable-gpu"])
            browser = pw.chromium.launch(channel="chrome", headless=True, args=args)
        except Exception as error:
            if not options.if_available or "not found" not in str(error).lower():
                raise
            print("Local Google Chrome is not installed", file=sys.stderr)
            sys.exit(77)
        try:
            with subprocess.Popen(
                [os.getenv("CRAFT_FLOW_TEST_NODE", "node"), "tests/flow-first-run.test.mjs", "--driver"],
                cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                env={"PATH":os.environ["PATH"], "HOME":temp},
            ) as driver:
                verify(browser, app.as_uri(), driver, options.screenshots)
        finally:
            browser.close()
    print("Offline UI passed. Mac controls, website, sign-in and credit operations were simulated.")
