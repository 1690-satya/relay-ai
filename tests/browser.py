import os
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROME_PATH"))
    for width in (390, 1280):
        page = browser.new_page(viewport=dict(width=width, height=900))
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: print(e))
        page.goto(os.getenv("RELAY_URL", Path("Relay.html").resolve().as_uri()))
        if width < 800:
            page.select_option("#mobileSample","1")
        else:
            page.click("#sample1")
        assert "Radio bridge" in page.inner_text("#preview")
        page.click("#openCase")
        page.wait_for_selector("h2:text('Certificate expiry')")
        page.click("#Start")
        page.click("#tour")
        assert "Did the new release" in page.inner_text(".lesson h1")
        page.click("#advance")
        if os.getenv("RELAY_URL"):
            page.go_back()
            page.wait_for_selector("h1:text('new release')")
            page.go_forward()
        assert "E4" in page.inner_text(".lessonCard")
        page.click("#advance")
        page.click("#omit")
        assert "Unresolved" in page.inner_text("#verdict")
        page.click("#advance")
        with page.expect_download() as report:
            page.click("#tourReport")
        assert "E5" in report.value.path().read_text()
        page.click("#Start")
        page.click("#openDocs")
        page.click("#askSample")
        page.click("#send")
        assert "five minutes" in page.inner_text("#conversation")
        page.click("#removeDocs")
        page.click("#tabEvidence")
        page.wait_for_selector("#filter")
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        if os.getenv("RELAY_CAPTURE"):
            page.screenshot(path=f"/tmp/relay{width}.png", full_page=True)
        page.click("#lab")
        page.click("#drop")
        assert "Unresolved" in page.inner_text("#replayResult")
        page.click("#resetLab")
        page.click("#comparePrompts")
        assert "E4" in page.inner_text("#answers")
        page.select_option("#operation", "change")
        page.click("#evaluate")
        assert "Blocked" in page.inner_text("#gateVerdict")
        page.select_option("#operation", "handoff")
        page.click("#evaluate")
        page.click("#deny")
        assert not page.locator("#handoff").count()
        page.click("#evaluate")
        page.click("#approve")
        with page.expect_download() as review:
            page.click("#handoff")
        assert "Approved handoff" in review.value.path().read_text()
        if os.getenv("RELAY_URL"):
            page.wait_for_selector("#span4")
            assert page.locator(".spanRow").count() == 7
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        page.click("#returnCase")
        page.click("#station2")
        assert "Retrieve runbooks" in page.inner_text("#inspect")
        page.click("#tabDocuments")
        page.click("#exampleDoc")
        page.fill("#question", "When do we notify the database engineer?")
        page.click("#send")
        assert "five minutes" in page.inner_text("#conversation")
        page.click("#conversation summary")
        page.set_input_files(
            "#documents",
            dict(
                name="radio.md",
                mimeType="text/markdown",
                buffer=b"Quartz dispatch escalation requires a supervisor.",
            ),
        )
        page.wait_for_selector("#docList summary:text('radio.md')")
        page.fill("#question", "Quartz")
        page.click("#send")
        assert "supervisor" in page.inner_text("#conversation")
        page.click("#removeDocs")
        assert "supervisor" not in page.inner_text("#conversation")
        page.click("#tabHypotheses")
        page.click("#compareCase")
        page.wait_for_selector("h1:text('Dispatch gateway')")
        page.click("#tabHypotheses")
        page.click("#chatOther")
        assert "Upstream throttling" in page.inner_text("#conversation")
        assert "2 matching" in page.inner_text("#conversation")
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        if os.getenv("RELAY_CAPTURE"):
            page.screenshot(path=f"/tmp/mixed{width}.png", full_page=True)
        page.click("#guide")
        page.click("#part2")
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        if os.getenv("RELAY_CAPTURE"):
            page.screenshot(path=f"/tmp/walk{width}.png", full_page=True)
        page.click("#omit")
        assert "Unresolved" in page.inner_text("#verdict")
        assert "P1" in page.inner_text("#verdict")
        page.click("#pickE4")
        assert "Database pool exhaustion" in page.inner_text("#verdict")
        page.click("#reset")
        page.click("#advance")
        page.click("#advance")
        page.click("#filter")
        assert page.locator(".event:visible").count() == 2
        page.click("#new")
        page.set_input_files(
            "#importLog",
            dict(
                name="sample.log",
                mimeType="text/plain",
                buffer=b"12:30 ERROR ENOTFOUND",
            ),
        )
        page.wait_for_selector("#msg:text('Check the log')")
        assert page.input_value("#logs") == "12:30 ERROR ENOTFOUND"
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        page.select_option("#preset", "1")
        page.click("form .primary")
        page.wait_for_selector("h2:text('Certificate expiry')")
        with page.expect_download() as dl:
            page.click("#report")
        assert "E3" in dl.value.path().read_text()
        page.reload()
        page.click("#History")
        page.click("#list0")
        page.click("#Benchmarks")
        page.wait_for_selector("h2:text('12 / 12')")
        page.wait_for_selector("p:text('12 / 12 citation sets correct')")
        print(width, "passed")
    browser.close()
