"""Offline check of the built Flow queue UI with a simulated host and clock.

Run python3 scripts/verify-flow-queue.py [release.zip] with local Playwright and
Chrome. No website, account, generation service or real download is involved.
"""
import argparse
import base64
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
POLL = 6000
BUSY_RETRIES = 12
DAY = 86_400_000


def verify(browser, uri, fixture, screenshots=False):
    failures = []

    def route(request):
        url = request.request.url
        if url == uri or url.startswith(("data:", "blob:")):
            return request.continue_()
        failures.append("Blocked non-fixture request: " + url.split("?")[0])
        request.abort()

    def update(page, **values):
        page.evaluate("opts => { Object.assign(queueFixture, opts); }", values)

    def load(locale="zh-CN", age=0, demo=False, launch=True, **receipt):
        context = browser.new_context(
            offline=True, service_workers="block", accept_downloads=False,
            viewport={"width": 450 if demo else 320, "height": 840},
            device_scale_factor=2 if demo else 1, locale=locale,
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
        if receipt or age:
            update(page, submitted=True, **receipt)
            page.evaluate("ms => { queueFixture.expires -= ms; queueFixture.reviewUntil -= ms; }", age)
        if launch:
            page.locator("#btn-open-flow").click()
        return page

    def calls(page):
        log = page.evaluate("({calls:queueFixture.calls, errors:queueFixture.errors})")
        assert not failures and not log["errors"], (failures, log)
        assert page.url == uri and len(page.context.pages) == 1
        return log["calls"]

    def fits(page):
        panel = page.locator(".cf-flow-panel")
        expect(panel).to_be_visible()
        assert panel.evaluate("""e => e.scrollWidth <= e.clientWidth &&
            e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth""")

    def resume(page):
        page.locator("[data-resume-tracking]").click()
        page.clock.fast_forward(1)  # Resume schedules an immediate check.

    def quiet(page, expected):
        before = calls(page)
        assert before == expected, before
        page.clock.fast_forward(60_000)
        assert calls(page) == before, calls(page)

    def manual(page, expected, disabled=False, close=True):
        check = page.locator("[data-recover]")
        expect(check).to_be_visible()
        assert check.is_disabled() == disabled
        expect(page.locator("[data-resume-tracking], #flow-confirm")).to_have_count(0)
        if disabled:
            expect(page.locator("[data-review-collect]:enabled, [data-open-original]:enabled")).to_have_count(0)
        fits(page)
        quiet(page, expected)
        if close:
            page.context.close()

    def imported(page, expected):
        expect(page.locator("#btn-proj-picker .cf-picker-title")).to_have_text("Imported")
        quiet(page, expected)
        page.context.close()

    def attempted(page):
        expect(page.locator(".cf-flow-panel")).to_contain_text("已尝试下载")
        expect(page.locator(".cf-flow-panel")).to_contain_text("无法确认导入结果")

    def review(page, expected):
        page.locator("[data-recover]").click()
        expect(page.locator("[data-recover]")).to_be_enabled()
        fits(page)
        quiet(page, expected + ["macReview"])
        return expected + ["macReview"]

    # Refresh must not call Flow, even when a pending receipt is visible.
    page = load(launch=False, stage="queued")
    page.locator("#btn-flow-tasks").click()
    expect(page.locator(".cf-tasks")).to_contain_text("<Paper boat>")
    expect(page.locator(".cf-tasks")).to_contain_text("下载未完成")
    assert page.locator(".cf-tasks").evaluate("e => e.scrollWidth <= e.clientWidth")
    page.locator("#btn-tasks-refresh").click()
    expect(page.locator("[data-task-row=p0]")).to_be_visible()
    quiet(page, [])
    page.locator("[data-task-row=p0]").click()
    expect(page.locator("[data-resume-tracking]")).to_be_visible()
    quiet(page, ["status"])
    page.context.close()

    page = load(launch=False, locale="en-US")
    page.locator("#btn-studio-settings").click()
    page.locator("[data-update=check]").click()
    page.locator("[data-update=stable]").click()
    expect(page.locator("#cf-update")).to_contain_text("Switch to stable 0.5.11")
    expect(page.locator("#cf-update")).not_to_contain_text("0.0 MB")
    page.locator("[data-update=review]").click()
    expect(page.locator("[data-update=install]")).to_be_visible()
    page.locator("[data-update=cancel]").click()
    assert page.evaluate("queueFixture.updateCalls") == ["check", "stable"]
    quiet(page, [])
    page.context.close()

    page = load()
    page.locator("[data-studio-mode=image]").click()
    page.locator("#flow-draft").fill("纸船与湖面")
    page.locator("#flow-confirm").click()
    expect(page.locator(".cf-flow-price strong")).to_have_text("0 积分")
    assert calls(page) == ["status", "quote"]
    page.locator("#flow-confirm").click()
    expect(page.locator("[data-flow-tracking]")).to_be_visible()
    fits(page)
    page.clock.fast_forward(POLL - 1)
    submit = ["status", "quote", "generate"]
    assert calls(page) == submit
    page.clock.fast_forward(1)
    expect(page.locator("[data-track-state]")).to_contain_text("排队")

    # Advance each tick separately so asynchronous checks must keep scheduling
    # after the old 5–6 minute cutoff. No response resets the 30-minute clock.
    for _ in range(65):
        page.clock.fast_forward(POLL)
    expect(page.locator("[data-track-clock]")).to_contain_text("06:36")
    expect(page.locator("[data-track-clock]")).to_contain_text("自动检查剩余约 24 分钟")
    update(page, stage="rendering")
    for _ in range(3):
        page.clock.fast_forward(POLL)
    expect(page.locator("[data-track-state]")).to_contain_text("94%")
    fits(page)
    update(page, percent=100)
    page.clock.fast_forward(POLL)
    expect(page.locator("[data-track-state]")).to_contain_text("100%")
    assert calls(page) == submit + ["macTrack"] * 70
    update(page, stage="ready")
    page.clock.fast_forward(POLL)
    imported(page, submit + ["macTrack"] * 71 + ["macImport"])

    page = load(stage="queued")
    resume(page)
    page.locator("[data-pause-tracking]").click()
    expect(page.locator("[data-resume-tracking]")).to_be_visible()
    fits(page)
    quiet(page, ["status", "macTrack"])
    paused = review(page, ["status", "macTrack"])
    expect(page.locator("[data-resume-tracking]")).to_be_enabled()
    resume(page)

    # Deliver a late ready response after dismissal. Import requires resuming
    # the same receipt, even if a poll was already in flight.
    update(page, stage="ready", hold=True)
    page.clock.fast_forward(POLL)
    assert page.evaluate("typeof queueFixture.release === 'function'")
    page.locator("#btn-close-modal").click()
    page.evaluate("() => { queueFixture.hold = false; queueFixture.release(); }")
    before_close = paused + ["macTrack"] * 2
    quiet(page, before_close)
    page.locator("#btn-open-flow").click()
    expect(page.locator("[data-resume-tracking]")).to_be_visible()
    quiet(page, before_close + ["status"])
    resume(page)
    imported(page, before_close + ["status", "macTrack", "macImport"])

    # An acknowledged submission can show Try again, render and then succeed.
    # The waiting panel and background list must keep their original deadline.
    page = load(stage="waiting", siteNotice=True)
    resume(page)
    expect(page.locator("[data-track-state]")).to_contain_text("正在继续查收")
    expect(page.locator("#flow-confirm")).to_have_count(0)
    fits(page)
    update(page, stage="rendering", percent=38)
    page.clock.fast_forward(POLL)
    expect(page.locator("[data-track-state]")).to_contain_text("38%")
    update(page, stage="ready")
    page.clock.fast_forward(POLL)
    imported(page, ["status", "macTrack", "macTrack", "macTrack", "macImport"])

    # A project-backed panel can hand the same receipt to the host on close.
    # The panel may neither resubmit nor keep polling alongside the host.
    page = load(stage="waiting", siteNotice=True, canBackground=True, age=29 * 60_000)
    resume(page)
    expect(page.locator("[data-track-state]")).to_contain_text("正在继续查收")
    expect(page.locator("[data-track-clock]")).to_contain_text("自动检查剩余约 1 分钟")
    expect(page.locator(".cf-flow-panel")).to_contain_text("关闭面板后")
    page.locator("#btn-close-modal").click()
    quiet(page, ["status", "macTrack", "macBackground"])
    assert page.evaluate("queueFixture.handedOff")
    page.context.close()

    page = load(launch=False, siteNotice=True, locale="en-US")
    page.locator("#btn-flow-tasks").click()
    expect(page.locator(".cf-tasks")).to_contain_text("Still checking")
    update(page, importing=True)
    page.locator("#btn-tasks-refresh").click()
    expect(page.locator(".cf-tasks")).to_contain_text("Retrieving the original")
    expect(page.locator("[data-task-row=p0]")).to_have_count(0)
    quiet(page, [])
    page.context.close()

    # Older services can already have marked the receipt as stopped. Never
    # resume those tasks automatically or assign a subsequent manual result.
    page = load(checkError="FLOW_SITE_ERROR")
    resume(page)
    expect(page.locator(".cf-flow-panel")).to_contain_text("未点击重试")
    manual(page, ["status", "macTrack"])
    page = load(launch=False, siteError=True, locale="en-US")
    page.locator("#btn-flow-tasks").click()
    expect(page.locator(".cf-tasks")).to_contain_text("Flow showed an error")
    quiet(page, [])
    page.locator("[data-task-row=p0]").click()
    expect(page.locator(".cf-flow-panel")).to_contain_text("paused without retrying")
    manual(page, ["status"], close=False)
    review(page, ["status"])
    page.context.close()

    # Allow a stale 60s reader lock to clear. After the last retry, a busy
    # result or a failed import must both stop for manual review.
    for busy in (BUSY_RETRIES, BUSY_RETRIES + 1):
        page = load(mode="video", stage="ready", failImport=True, busy=busy)
        resume(page)
        for _ in range(BUSY_RETRIES):
            page.clock.fast_forward(POLL)
        expected = ["status"] + ["macTrack"] * (BUSY_RETRIES + 1)
        if busy == BUSY_RETRIES:
            expected.extend(["macImport", "status"])
            attempted(page)
        manual(page, expected)

    # One status read distinguishes an attempted download, a save conflict
    # before the download, and a lost acknowledgement with no receipt left.
    failed = ["status", "macTrack", "macImport", "status"]
    for issue, hint in [("folder", "本次未发起下载"), ("timeout", "60 秒内未匹配到原件")]:
        page = load(stage="ready", failImport=True, downloadIssue=issue)
        resume(page)
        expect(page.locator(".cf-flow-panel [role=alert]")).to_contain_text(hint)
        manual(page, failed)
    page = load(stage="ready", conflict=True)
    resume(page)
    expect(page.locator(".cf-flow-panel")).to_contain_text("未保存的修改")
    expect(page.locator(".cf-flow-panel")).not_to_contain_text("已尝试下载")
    manual(page, failed)
    page = load(stage="ready", failImport=True, lostReceipt=True)
    resume(page)
    expect(page.locator(".cf-flow-panel")).to_contain_text("本机已无这次生成的记录")
    expect(page.locator("[data-recover], [data-review-collect]")).to_have_count(0)
    quiet(page, failed)
    page.context.close()

    # A duplicate is terminal for automatic import. Both the live error
    # and a later manual lookup should point to the existing original.
    page = load(checkError="FLOW_DUPLICATE", blocked="duplicate")
    resume(page)
    expect(page.locator(".cf-flow-review")).to_contain_text("同名作品")
    calls_after_review = review(page, ["status", "macTrack"])
    expect(page.locator(".cf-flow-review")).to_contain_text("同名作品")
    expect(page.locator(".cf-flow-panel [data-flow-pick]")).to_be_enabled()
    expect(page.locator("[data-review-collect]")).to_have_count(0)
    manual(page, calls_after_review)
    for reason, hint in (("duplicate", "same name"), ("filename", "filename cannot be verified")):
        page = load(locale="en-US", blocked=reason)
        expected = review(page, ["status"])
        expect(page.locator(".cf-flow-review")).to_contain_text(hint)
        expect(page.locator(".cf-flow-panel [data-flow-pick]")).to_be_enabled()
        manual(page, expected)

    for invalid in (dict(stage="unknown"), dict(stage="ready", stale=True), dict(checkError="FLOW_UNKNOWN")):
        page = load(**invalid)
        resume(page)
        manual(page, ["status", "macTrack"])

    for blocked in (dict(other=True), dict(uncertain=True)):
        page = load(mode="video", **blocked)
        if blocked.get("other"):
            expect(page.locator(".cf-flow-review")).to_contain_text("没有本地工程")
            expect(page.locator("[data-flow-pick]").last).to_be_enabled()
        manual(page, ["status"], disabled=bool(blocked.get("other")))

    # Switch the active bootstrap project while a ready response is in flight.
    page = load(stage="ready", hold=True)
    resume(page)
    page.evaluate("() => { queueFixture.project.id = 'other'; queueFixture.release(); }")
    manual(page, ["status", "macTrack"], disabled=True)

    # A 30-minute timeout ends automation, not the user's chance to fetch an
    # original. Even a single matching item requires another deliberate click.
    single = dict(title='小纸船 <湖面> & "雨后" ' + "A" * 90, index=17)
    page = load(stage="queued", items=[single])
    resume(page)
    page.clock.fast_forward(1_800_000)
    manual(page, ["status", "macTrack"], close=False)
    expect(page.locator(".cf-flow-panel")).to_contain_text("自动检查已结束")
    expect(page.locator("[data-recover]")).to_contain_text("查找")
    found = review(page, ["status", "macTrack"])
    expect(page.locator("[data-review-deadline]")).to_contain_text("可查找到")
    expect(page.locator("[data-review-title]")).to_have_text(single["title"])
    expect(page.locator("[data-review-collect]")).to_contain_text("取回原图")
    page.locator("[data-review-collect]").click()
    imported(page, found + ["macCollect"])

    # Reopen the day after submission. Indices need not match list
    # positions, and refreshing must not silently restore a stale choice.
    items = [dict(title="Paper boat " + "1" * 90, index=0), dict(title="Lake & reeds", index=29)]
    page = load(locale="en-US", age=DAY, mode="video", items=items)
    manual(page, ["status"], close=False)
    expect(page.locator("[data-recover]")).to_contain_text("Find completed work")
    found = review(page, ["status"])
    select = page.locator("[data-review-select]")
    collect = page.locator("[data-review-collect]")
    expect(select).to_have_value("")
    expect(collect).to_be_disabled()
    expect(collect).to_contain_text("Import original video")
    select.select_option("0")
    expect(collect).to_be_enabled()
    expect(page.locator("[data-review-title]")).to_have_text(items[0]["title"])
    fits(page)
    found = review(page, found)
    expect(select).to_have_value("")
    expect(collect).to_be_disabled()
    select.select_option("29")
    quiet(page, found)
    collect.click()
    assert page.evaluate("queueFixture.collected") == 29
    imported(page, found + ["macCollect"])

    # Looking up a pending, missing, or inaccessible result never opens the
    # original project. An explicit open does not start another lookup.
    page = load(age=DAY, pending=True)
    expected = ["status"]
    for opts, message in (({}, "仍在生成"), (dict(pending=False), "暂未找到新作品"),
                          (dict(reviewError="FLOW_UNKNOWN"), "暂时无法查找"),
                          (dict(reviewError=None, needsOpen=True), "未找到原项目")):
        update(page, **opts)
        expected = review(page, expected)
        expect(page.locator(".cf-flow-panel")).to_contain_text(message)
        expect(page.locator("[data-review-collect]")).to_have_count(0)
    page.locator("[data-open-original]").click()
    expected.append("macOpenOriginal")
    quiet(page, expected)
    update(page, needsOpen=False, items=[single], failCollect=True)
    expected = review(page, expected)
    page.locator("[data-review-collect]").click()
    expected.extend(["macCollect", "status"])
    attempted(page)
    manual(page, expected, close=False)
    expect(page.locator("[data-review-collect]:enabled")).to_have_count(0)
    page.locator("#btn-close-modal").click()
    page.locator("#btn-open-flow").click()
    expected = review(page, expected + ["status"])
    expect(page.locator(".cf-flow-panel")).to_contain_text("已尝试下载")
    expect(page.locator("[data-review-title]")).to_have_text(single["title"])

    # Clearing a receipt needs confirmation and must be cancellable.
    page.locator("[data-end-recovery]").click()
    expect(page.locator("[data-confirm-end-recovery]")).to_be_visible()
    fits(page)
    page.locator("[data-cancel-end-recovery]").click()
    quiet(page, expected)
    page.locator("[data-end-recovery]").click()
    page.locator("[data-confirm-end-recovery]").click()
    expect(page.locator("#flow-confirm")).to_be_visible()
    quiet(page, expected + ["macEndRecovery", "status"])
    page.context.close()

    # A stale status response must not make a week-old receipt usable.
    manual(load(age=8 * DAY), ["status"], disabled=True)

    # Both local fallback paths use only an in-memory PNG and mock host.
    for use_picker in (False, True):
        page = load(age=8 * DAY if use_picker else DAY)
        png = page.evaluate("""() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            return queueFixture.localImage = canvas.toDataURL();
        }""")
        if use_picker:
            with page.expect_file_chooser() as picker:
                page.locator(".cf-flow-panel [data-flow-pick]").click()
            picker.value.set_files(dict(name="local.png", mimeType="image/png",
                                        buffer=base64.b64decode(png.split(",")[1])))
        else:
            page.locator(".cf-flow-panel [data-flow-drop]").evaluate("""target => {
                const bytes = Uint8Array.from(atob(queueFixture.localImage.split(',')[1]), c=>c.charCodeAt(0));
                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(new File([bytes], 'local.png', {type:'image/png'}));
                target.dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles:true}));
            }""")
        imported(page, ["status", "image"])

    if screenshots:
        # Capture the actual panels, with short synthetic titles instead of
        # the long strings used to check wrapping above.
        folder = ROOT / ".tmp"
        folder.mkdir(exist_ok=True)
        page = load(launch=False, demo=True, siteNotice=True, stage="waiting", sampleTitle="清晨的纸船")
        page.locator("#btn-flow-tasks").click()
        expect(page.locator(".cf-tasks")).to_contain_text("仍在查收")
        page.locator(".cf-tasks").screenshot(path=folder / "flow-tasks.png", animations="disabled")
        page.context.close()
        page = load(demo=True, stage="waiting", siteNotice=True, canBackground=True)
        resume(page)
        expect(page.locator("[data-track-state]")).to_contain_text("正在继续查收")
        page.locator(".cf-flow-panel").screenshot(path=folder / "flow-site-error.png", animations="disabled")
        page.context.close()
        for mode, titles in (
            ("image", ["晨光中的白色纸船，漂过薄雾笼罩的湖面"]),
            ("video", ["纸船轻轻摇曳，镜头缓缓向前", "雨后湖边，白色纸船划过夕阳的倒影"]),
        ):
            page = load(demo=True, mode=mode, age=DAY if mode == "video" else 0,
                        items=[dict(index=i, title=title) for i, title in enumerate(titles)])
            expected = ["status"]
            if mode == "image":
                resume(page)
                page.clock.fast_forward(1_800_000)
                expected.append("macTrack")
            review(page, expected)
            page.locator(".cf-flow-panel").screenshot(
                path=folder / f"rc033-review-{mode}.png", animations="disabled")
            page.context.close()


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

    with TemporaryDirectory(prefix="cf-queue-") as temp, sync_playwright() as pw:
        html = (ROOT / "dist/app.html").read_bytes()
        if options.archive:
            with ZipFile(options.archive) as archive:
                entry = "craft-flow/dist/app.html"
                assert archive.namelist().count(entry) == 1
                assert archive.read(entry) == html, "ZIP UI differs from dist/app.html"
        app = Path(temp) / "app.html"
        app.write_bytes(html)
        fixture = subprocess.check_output(
            [os.getenv("CRAFT_FLOW_TEST_NODE", "node"), "tests/flow-queue-ui.test.mjs", "--fixture"],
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
    print("Offline UI passed. Queue elapsed time, host responses and downloads were simulated.")
