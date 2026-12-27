"""Test the built Flow account picker with a local, network-blocked fixture.

Run python3 scripts/verify-flow-accounts.py [release.zip] with Python Playwright
and Chrome. No real window selection, accounts, credentials or credits are used.
"""
import argparse
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PANEL = ".cf-flow-panel"
SWITCH = "[data-flow-accounts]"
CURRENT = "[data-flow-account-current]"
BALANCE = "[data-flow-account-credits]"
ACCOUNT = "[data-flow-account]"
ADD = "[data-flow-add-account]"
FIRST = "river.lan@example.com"
SECOND = "studio.mori@example.com"
DRAFT = "雨后的纸船，逆光下泛着蓝色光泽"


def verify(browser, uri, fixture, screenshots):
    failures = []

    def route(request):
        url = request.request.url
        if url == uri or url.startswith(("data:", "blob:")):
            return request.continue_()
        failures.append("Blocked non-fixture request: " + url.split("?")[0])
        request.abort()

    def update(page, **values):
        page.evaluate("opts => { Object.assign(accountFixture,opts); }", values)

    def load(locale="zh-CN", width=320, demo=False, **values):
        context = browser.new_context(
            offline=True, service_workers="block", accept_downloads=False, locale=locale,
            viewport={"width": width, "height": 900}, device_scale_factor=2 if demo else 1,
        )
        context.route("**/*", route)
        if hasattr(context, "route_web_socket"):
            context.route_web_socket("**/*", lambda ws: ws.close())
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: failures.append(str(e)))
        page.clock.install(time="2026-01-01T00:00:00Z")
        page.clock.pause_at("2026-01-01T00:00:10Z")
        page.add_init_script(fixture)
        page.goto(uri)
        update(page, **values)
        login = "登录 Google Flow" if locale.startswith("zh") else "Sign in to Google Flow"
        launcher = page.locator("#btn-open-flow")
        expect(launcher).to_have_accessible_name(login)
        expect(launcher).to_have_attribute("aria-haspopup", "dialog")
        assert launcher.evaluate("""e => e.scrollWidth <= e.clientWidth &&
            e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth""")
        assert calls(page) == []
        launcher.click()
        expect(page.locator(PANEL)).to_be_visible()
        return page

    def calls(page):
        log = page.evaluate("({calls:accountFixture.calls, errors:accountFixture.errors})")
        assert not failures and not log["errors"], (failures, log)
        assert page.url == uri and len(page.context.pages) == 1
        return log["calls"]

    def fits(page):
        panel = page.locator(PANEL)
        expect(panel).to_be_visible()
        assert panel.evaluate("""e => e.scrollWidth <= e.clientWidth &&
            e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth""")

    def finish(page, *expected):
        fits(page)
        before = calls(page)
        assert before == list(expected), before
        # Returning from a choice, error or pause must not leak a timer.
        page.clock.fast_forward(130_000)
        assert calls(page) == before, calls(page)
        page.context.close()

    def menu(page):
        page.locator(SWITCH).click()
        expect(page.locator(ADD)).to_be_enabled()
        expect(page.locator("#flow-confirm:enabled, #flow-draft:visible")).to_have_count(0)
        fits(page)

    def windows_panel(page):
        expect(page.locator("[data-flow-windows-preview]")).to_be_visible()
        expect(page.locator("[data-mac-open=macPermission]")).to_have_count(0)
        expect(page.locator("[data-flow-backend]")).to_have_count(0)
        panel_text = page.locator(PANEL).text_content()
        assert all(word not in panel_text for word in ("Mac", "macOS", "辅助功能", "Accessibility settings")), panel_text
        fits(page)

    def entry(page, email):
        return page.locator(ACCOUNT).filter(has_text=email)

    def quote(page, draft=DRAFT):
        update(page, draft=draft)
        page.locator("#flow-draft").fill(draft)
        page.locator("#flow-confirm").click()
        expect(page.locator(".cf-flow-price strong")).to_be_visible()

    # A real zero is distinct from an absent reading. A quote for a video
    # must not replace the balance, even if the two numbers are different.
    page = load()
    expect(page.locator("[data-flow-windows-preview]")).to_have_count(0)
    expect(page.locator(SWITCH)).to_contain_text("切换账号")
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    expect(page.locator(BALANCE)).to_contain_text("0 积分")
    page.locator("#flow-draft").fill("原账号的图片草稿")
    page.locator("[data-studio-mode=video]").click()
    quote(page)
    expect(page.locator(".cf-flow-price strong")).to_have_text("8 积分")
    expect(page.locator(BALANCE)).to_contain_text("0 积分")
    fits(page)
    menu(page)
    expect(entry(page, FIRST)).to_have_attribute("aria-current", "true")
    expect(entry(page, FIRST)).to_be_disabled()
    expect(entry(page, SECOND)).to_contain_text("25,050")
    # Refresh rotates opaque IDs. The next selection must use the new ID.
    page.locator("[data-flow-accounts-refresh]").click()
    entry(page, SECOND).click()
    expect(page.locator(CURRENT)).to_contain_text(SECOND)
    expect(page.locator(BALANCE)).to_contain_text("25,050")
    expect(page.locator("#flow-draft")).to_have_value("")
    expect(page.locator(".cf-flow-price strong")).to_have_count(0)
    expect(page.locator("#flow-confirm")).to_be_disabled()
    page.locator("[data-studio-mode=image]").click()
    expect(page.locator("#flow-draft")).to_have_value("")
    quote(page, "新账号的图片")
    finish(page, "status", "quote", "macAccounts", "macAccounts", "macSwitch", "quote")

    # The launcher's source textarea used to restore account A's prompt
    # after switching to B, closing the modal and opening it again.
    for source in ("image", "video"):
        page = load()
        if source == "video":
            page.locator("#btn-close-modal").click()
            page.locator("[data-module=video]").first.click()
            page.locator("#btn-open-flow").click()
        field = page.locator("textarea[data-flow-compose]")
        expect(field).to_have_attribute("data-flow-compose", source)
        page.locator("#flow-draft").fill(DRAFT)
        expect(field).to_have_value(DRAFT)
        menu(page)
        entry(page, SECOND).click()
        expect(page.locator(CURRENT)).to_contain_text(SECOND)
        page.locator("#btn-close-modal").click()
        expect(field).to_have_value("")
        page.locator("#btn-open-flow").click()
        expect(page.locator(CURRENT)).to_contain_text(SECOND)
        expect(page.locator("#flow-draft")).to_have_value("")
        expect(page.locator("#flow-confirm")).to_be_disabled()
        status = ["status"] * (2 if source == "video" else 1)
        finish(page, *status, "macAccounts", "macSwitch", "status")

    # Forgetting a connection also discards the visible Flow prompt.
    page = load()
    expect(page.locator("#btn-open-flow")).to_have_text("Google Flow")
    page.locator("#flow-draft").fill(DRAFT)
    page.locator("[data-studio=disconnect]").click()
    expect(page.locator("[data-mac-open=macStart]")).to_be_enabled()
    page.locator("#btn-close-modal").click()
    expect(page.locator("#cf-intake-prompt")).to_have_value("")
    expect(page.locator("#btn-open-flow")).to_have_text("登录 Google Flow")
    with page.expect_file_chooser() as picker:
        page.get_by_role("button", name="导入", exact=True).click()
    assert picker.value.element.get_attribute("id") == "cf-flow-download"
    picker.value.set_files([])
    expect(page.locator(PANEL)).to_have_count(0)
    page.locator("#btn-open-flow").click()
    expect(page.locator("#flow-draft")).to_have_value("")
    finish(page, "status", "disconnect", "status")

    # Cancelling preserves the original draft, but invalidates its price.
    page = load()
    quote(page)
    menu(page)
    page.locator("[data-flow-accounts-close]").click()
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    expect(page.locator("#flow-draft")).to_have_value(DRAFT)
    expect(page.locator("#flow-confirm")).to_have_text("查看所需积分")
    finish(page, "status", "quote", "macAccounts", "status")

    # Opening the picker with an unknown balance must not turn it into 0.
    # Long untrusted project titles are text, never markup.
    page = load("en-US", incomplete=True)
    page.evaluate("""() => {
        delete accountFixture.accounts[0].credits;
        accountFixture.accounts[1].title = '<b data-unsafe>Test</b>' + 'x'.repeat(115);
        accountFixture.accounts[1].email = 'x'.repeat(56) + '@example.com';
    }""")
    page.locator("[data-studio=status]").click()
    expect(page.locator(BALANCE)).to_have_text("Balance unavailable")
    menu(page)
    expect(page.locator(ADD)).to_contain_text("Add account")
    expect(page.locator("[data-unsafe]")).to_have_count(0)
    expect(entry(page, FIRST)).to_contain_text("Balance unavailable")
    expect(page.locator(PANEL)).to_contain_text("Some accounts could not be verified")
    # Forgetting is explicit, cancellable and never disconnects the current account.
    forget = page.locator("[data-flow-forget-account]").last
    forget.click()
    page.locator("[data-flow-forget-cancel]").click()
    assert calls(page) == ["status", "status", "macAccounts"]
    expect(page.locator(ACCOUNT)).to_have_count(3)
    forget.click()
    page.locator("[data-flow-forget-confirm]").click()
    expect(page.locator(ACCOUNT)).to_have_count(2)
    expect(entry(page, FIRST)).to_be_visible()
    finish(page, "status", "status", "macAccounts", "macForgetAccount")

    # A remembered closed project requires explicit selection. It only
    # resumes an existing project, never requests creation or generation.
    page = load(width=640)
    menu(page)
    closed = entry(page, "m…a@example.com")
    expect(closed).to_contain_text("Chrome")
    expect(closed.locator("[data-flow-balance]")).to_have_count(0)
    closed.click()
    expect(page.locator("[data-stop-login]")).to_be_visible()
    page.locator("#btn-close-modal").click()
    page.locator("#btn-open-flow").click()
    page.locator("[data-mac-open=macContinue]").click()
    expect(page.locator("[data-create-login], [data-use-window]")).to_have_count(0)
    page.clock.fast_forward(1500)
    expect(page.locator(PANEL)).to_contain_text("旧时光")
    expect(page.locator(CURRENT)).to_contain_text("mina@example.com")
    finish(page, "status", "macAccounts", "macSwitch", "status", "macContinue", "macPoll")

    # Add account and cancel. Preserve the current connection and never
    # request a new project on the user's behalf.
    page = load()
    menu(page)
    page.locator(ADD).click()
    expect(page.locator("[data-stop-login]")).to_be_visible()
    page.clock.fast_forward(1500)
    page.locator("[data-stop-login]").click()
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    finish(page, "status", "macAccounts", "macAddAccount", "macPoll", "macStop", "status")

    # Some users cancel before the host returns a task ID. In this case
    # Stop must apply to that exact task before the old project is restored.
    page = load(hold="macAddAccount")
    page.locator("#flow-draft").fill(DRAFT)
    menu(page)
    page.locator(ADD).click()
    page.locator("[data-stop-login]").click()
    expect(page.locator("#flow-confirm:enabled")).to_have_count(0)
    assert calls(page) == ["status", "macAccounts", "macAddAccount"]
    page.evaluate("accountFixture.release()")
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    expect(page.locator("#flow-draft")).to_have_value(DRAFT)
    finish(page, "status", "macAccounts", "macAddAccount", "macStop", "status")

    page = load()
    menu(page)
    page.locator(ADD).click()
    page.clock.fast_forward(1500)
    # Adopt a different project already open, without creating one.
    page.locator("[data-select-login]").click()
    expect(page.locator(CURRENT)).to_contain_text(SECOND)
    finish(page, "status", "macAccounts", "macAddAccount", "macPoll", "macSelect")

    # Ambiguous picker responses must not offer a usable selection.
    page = load(duplicate=True)
    page.locator(SWITCH).click()
    expect(page.locator(PANEL)).to_contain_text("无法核对账号列表")
    expect(page.locator(ACCOUNT)).to_have_count(0)
    finish(page, "status", "macAccounts", "status")

    # Failed switch cannot unlock the old quote or confirm generation.
    page = load(fail="macSwitch")
    quote(page)
    menu(page)
    entry(page, SECOND).click()
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    expect(page.locator(".cf-flow-price strong")).to_have_count(0)
    expect(page.locator("#flow-confirm")).to_have_text("查看所需积分")
    finish(page, "status", "quote", "macAccounts", "macSwitch", "status")

    # An in-flight response cannot reopen a picker the user dismissed.
    page = load(hold="macAccounts")
    page.locator(SWITCH).click()
    assert page.evaluate("typeof accountFixture.release === 'function'")
    page.locator("#btn-close-modal").click()
    page.evaluate("() => { accountFixture.hold=''; accountFixture.release(); }")
    expect(page.locator(PANEL)).to_have_count(0)
    page.locator("#btn-open-flow").click()
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    expect(page.locator(ACCOUNT)).to_have_count(0)
    finish(page, "status", "macAccounts", "status")

    # No verified email means no quote. A verified alternative can be used.
    page = load(unverified=True)
    page.locator("#flow-draft").fill(DRAFT)
    expect(page.locator("#flow-confirm:enabled")).to_have_count(0)
    expect(page.locator(".cf-flow-ready")).to_have_count(0)
    expect(page.locator(PANEL)).not_to_contain_text("内置浏览器")
    menu(page)
    entry(page, SECOND).click()
    expect(page.locator(CURRENT)).to_contain_text(SECOND)
    finish(page, "status", "macAccounts", "macSwitch")

    # A blocked read must not masquerade as an empty library or lose a draft.
    for issue, hint in [("BACKGROUND", "其他 Chrome 窗口"), ("MENU", "设置菜单"), ("PAGE", "加载完成")]:
        page = load(unverified=True, accountIssue=issue)
        expect(page.locator(PANEL)).to_contain_text(hint)
        expect(page.locator(".cf-flow-ready")).to_have_count(0)
        page.locator("#flow-draft").fill(DRAFT)
        expect(page.locator("#flow-confirm")).to_be_disabled()
        update(page, unverified=False)
        page.locator("[data-studio=status]").click()
        expect(page.locator(CURRENT)).to_have_text(FIRST)
        expect(page.locator(".cf-flow-ready")).to_contain_text("可见图片 0 张")
        expect(page.locator("#flow-draft")).to_have_value(DRAFT)
        expect(page.locator("#flow-confirm")).to_be_enabled()
        finish(page, "status", "status")

    # Selecting a different owner from an unverified project clears its draft.
    page = load(unverified=True, accountIssue="BACKGROUND")
    page.locator("#flow-draft").fill(DRAFT)
    page.locator("[data-flow-projects]").click()
    entry(page, SECOND).click()
    expect(page.locator(CURRENT)).to_have_text(SECOND)
    expect(page.locator("#flow-draft")).to_have_value("")
    finish(page, "status", "macProjects", "macSwitch")

    page = load(multipleProjects=True)
    expect(page.locator(PANEL)).to_contain_text("多个 Chrome 窗口")
    expect(page.locator("[data-mac-open=macResume]")).to_have_count(0)
    page.locator("[data-studio=macConnect]").click()
    expect(page.locator(CURRENT)).to_have_text(FIRST)
    finish(page, "status", "macConnect")

    page = load(active=-1, frontMissing=True, ambiguous=True)
    page.locator("#flow-draft").fill(DRAFT)
    page.locator("[data-studio=macConnect]").click()
    page.locator("[data-flow-projects]").click()
    expect(page.locator(PANEL)).to_contain_text("同名项目已隐藏")
    expect(page.locator(ADD)).to_have_count(0)
    expect(page.locator("[data-flow-forget-account]")).to_have_count(0)
    page.locator("[data-flow-accounts-refresh]").click()
    entry(page, SECOND).click()
    expect(page.locator(CURRENT)).to_have_text(SECOND)
    expect(page.locator("#flow-draft")).to_have_value(DRAFT)
    finish(page, "status", "macConnect", "macProjects", "macProjects", "macSwitch")

    # The picker also works without an existing project binding.
    page = load(active=-1)
    page.evaluate("accountFixture.accounts[1].remembered = false")
    menu(page)
    second_id = entry(page, SECOND).get_attribute("data-flow-account")
    expect(page.locator(f'[data-flow-forget-account="{second_id}"]')).to_have_count(0)
    entry(page, SECOND).click()
    expect(page.locator(CURRENT)).to_contain_text(SECOND)
    finish(page, "status", "macAccounts", "macSwitch")

    # No saved accounts on a new machine. An empty account list must not
    # fabricate an identity, create a project, or open a browser on its own.
    page = load("en-US", active=-1, accounts=[])
    expect(page.locator("#btn-open-flow")).to_have_text("Sign in to Google Flow")
    expect(page.locator("#btn-import-flow")).to_have_text("Import")
    menu(page)
    expect(page.locator(PANEL)).to_contain_text("No accounts to switch to yet")
    expect(page.locator(ACCOUNT)).to_have_count(0)
    page.locator("[data-flow-accounts-close]").click()
    expect(page.locator("[data-mac-open=macStart]")).to_be_enabled()
    finish(page, "status", "macAccounts", "status")

    # Pausing a queued task must not let users switch the account under it.
    page = load(recovery=True)
    expect(page.locator("#btn-open-flow")).to_have_text("Google Flow")
    expect(page.locator(SWITCH + ":enabled")).to_have_count(0)
    page.locator("[data-resume-tracking]").click()
    page.clock.fast_forward(1)
    expect(page.locator("[data-flow-tracking]")).to_be_visible()
    expect(page.locator(SWITCH + ":enabled")).to_have_count(0)
    page.locator("[data-pause-tracking]").click()
    expect(page.locator("[data-recover]")).to_be_visible()
    expect(page.locator(SWITCH + ":enabled")).to_have_count(0)
    finish(page, "status", "macTrack")

    page = load(active=-1, desktop="mac", backend="chrome",
                backends={"chrome":"ready", "edge":"ready", "ego-lite":"ready"})
    edge = page.locator("[data-flow-backend=edge]")
    edge.click()
    expect(edge).to_be_disabled()
    expect(page.locator(PANEL)).to_contain_text("agent-browser")
    finish(page, "status", "macSetBackend", "status")

    # Windows preview uses the same actions but never requests Mac-only
    # permissions. All support states have a working, read-only recheck.
    for state, notice in (("chrome", "未找到 Google Chrome 或 Microsoft Edge"), ("permission", "普通用户"),
                          ("unavailable", "Windows 版")):
        page = load(active=-1, desktop="windows", support=state)
        windows_panel(page)
        expect(page.locator(PANEL)).to_contain_text(notice)
        expect(page.locator("[data-mac-open=macStart], #flow-confirm")).to_have_count(0)
        update(page, support=None)
        page.locator("[data-studio=status]").click()
        expect(page.locator("[data-mac-open=macStart]")).to_be_enabled()
        windows_panel(page)
        finish(page, "status", "status")

    page = load(active=-1, desktop="windows")
    windows_panel(page)
    expect(page.locator("#btn-open-flow")).to_have_text("登录 Google Flow")
    expect(page.locator(PANEL)).to_contain_text("无需扩展或 API Key")
    page.locator("[data-mac-open=macStart]").click()
    page.clock.fast_forward(1500)
    windows_panel(page)
    page.locator("[data-select-login]").click()
    expect(page.locator(CURRENT)).to_contain_text(SECOND)
    expect(page.locator("#btn-open-flow")).to_have_text("Google Flow")
    expect(page.locator(BALANCE)).to_contain_text("25,050")
    expect(page.locator(PANEL)).to_contain_text("Windows 的「下载」文件夹")
    windows_panel(page)
    page.locator("[data-studio-mode=video]").click()
    quote(page)
    expect(page.locator(".cf-flow-price strong")).to_have_text("8 积分")
    windows_panel(page)
    menu(page)
    windows_panel(page)
    entry(page, FIRST).click()
    expect(page.locator(CURRENT)).to_contain_text(FIRST)
    expect(page.locator(".cf-flow-price strong")).to_have_count(0)
    windows_panel(page)
    finish(page, "status", "macStart", "macPoll", "macSelect", "quote", "macAccounts", "macSwitch")

    page = load("en-US", desktop="windows")
    page.locator(".cf-flow-privacy summary").click()
    expect(page.locator(PANEL)).to_contain_text("Windows UI Automation")
    expect(page.locator(PANEL)).to_contain_text("Windows Downloads")
    windows_panel(page)
    menu(page)
    page.locator("[data-flow-forget-account]").last.click()
    windows_panel(page)
    expect(page.locator(PANEL)).to_contain_text("on this device")
    page.locator("[data-flow-forget-cancel]").click()
    finish(page, "status", "macAccounts")

    # Manual Chats selection preserves the draft, never unlocks submission,
    # and requires a fresh price check after the user chooses the command.
    for locale, kind, button in (("zh-CN", "image", "查看所需积分"), ("en-US", "video", "Check credits")):
        page = load(locale, desktop="windows", manualCommand=True, draft=DRAFT)
        page.locator("[data-studio-mode=" + kind + "]").click()
        page.locator("#flow-draft").fill(DRAFT)
        page.locator("#flow-confirm").click()
        expect(page.locator(PANEL)).to_contain_text("/" + kind)
        expect(page.locator("#flow-confirm")).to_have_text(button)
        expect(page.locator("#flow-draft")).to_have_value(DRAFT)
        expect(page.locator(".cf-flow-price strong")).to_have_count(0)
        windows_panel(page)
        update(page, manualCommand=False)
        page.locator("#flow-confirm").click()
        expect(page.locator(".cf-flow-price strong")).to_be_visible()
        finish(page, "status", "quote", "status", "quote")

    page = load("en-US", desktop="windows", recovery=True)
    windows_panel(page)
    page.locator("[data-resume-tracking]").click()
    page.clock.fast_forward(1)
    expect(page.locator("[data-flow-tracking]")).to_be_visible()
    windows_panel(page)
    page.locator("[data-pause-tracking]").click()
    windows_panel(page)
    finish(page, "status", "macTrack")

    if screenshots:
        folder = ROOT / ".tmp"
        folder.mkdir(exist_ok=True)
        page = load(width=470, demo=True, active=1)
        page.locator("#flow-draft").fill("一只白色纸船漂过山间小溪，水面映着清晨的薄雾。")
        expect(page.locator(CURRENT)).to_contain_text(SECOND)
        page.locator(PANEL).screenshot(path=folder / "rc034-account.png", animations="disabled")
        page.evaluate("accountFixture.accounts[0].credits = 50")
        menu(page)
        page.locator(PANEL).screenshot(path=folder / "rc034-switch.png", animations="disabled")
        finish(page, "status", "macAccounts")

        page = load(width=470, demo=True, active=-1, desktop="windows")
        windows_panel(page)
        page.locator(PANEL).screenshot(path=folder / "windows-signin.png", animations="disabled")
        finish(page, "status")
        page = load(width=470, demo=True, active=1, desktop="windows")
        page.locator("#flow-draft").fill("一只白色纸船漂过山间小溪，水面映着清晨的薄雾。")
        windows_panel(page)
        page.locator(PANEL).screenshot(path=folder / "windows-account.png", animations="disabled")
        page.evaluate("accountFixture.accounts[0].credits = 50")
        menu(page)
        windows_panel(page)
        page.locator(PANEL).screenshot(path=folder / "windows-switch.png", animations="disabled")
        finish(page, "status", "macAccounts")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?")
    parser.add_argument("--screenshots", action="store_true", help="Save Chinese demo panels under .tmp/")
    parser.add_argument("--if-available", action="store_true", help=argparse.SUPPRESS)
    options = parser.parse_args()
    try:
        from playwright.sync_api import Page, expect, sync_playwright
        if not hasattr(Page, "clock"):
            raise ImportError("Python Playwright with virtual clock support is required")
    except ImportError as error:
        if not options.if_available:
            raise
        print(error, file=sys.stderr)
        sys.exit(77)

    with TemporaryDirectory(prefix="cf-accounts-") as temp, sync_playwright() as pw:
        html = (ROOT / "dist/app.html").read_bytes()
        if options.archive:
            with ZipFile(options.archive) as archive:
                entry = "craft-flow/dist/app.html"
                assert archive.namelist().count(entry) == 1
                assert archive.read(entry) == html, "ZIP UI differs from dist/app.html"
        app = Path(temp) / "app.html"
        app.write_bytes(html)
        fixture = subprocess.check_output(
            [os.getenv("CRAFT_FLOW_TEST_NODE", "node"), "tests/flow-accounts-ui.test.mjs", "--fixture"],
            cwd=ROOT, text=True, env={"PATH": os.environ["PATH"], "HOME": temp},
        )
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
            verify(browser, app.as_uri(), fixture, options.screenshots)
        finally:
            browser.close()
    print("Offline UI passed. Mac and Windows setup, account selection, balances, quotes and project connections were simulated.")
