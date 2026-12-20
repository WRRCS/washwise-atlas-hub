"""Read-only responsive regression against the actual Schedule and job screens.

Run from /tmp/browser/cleaning-details after requesting Leslie Walker's session.
No credentials, screenshots or client access codes belong in the repository.
"""
import argparse
import asyncio
import os
import re
from datetime import datetime, timedelta
from pathlib import Path

from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context

OUT = Path(__file__).parent
VIEWPORTS = [(1280, 800), (890, 782), (390, 844), (320, 568)]
PLACE = os.environ.get("CLEANING_TEST_PLACE", "BBWSD")
TITLE = os.environ.get("CLEANING_TEST_TITLE", "Commercial Clean")
DATE = datetime.strptime(os.environ.get("CLEANING_TEST_DATE", "2026-11-21"), "%Y-%m-%d")
ACTIVE_JOB = os.environ.get("CLEANING_TEST_ACTIVE_JOB", "d575555d-0717-4f9f-b2e7-b99808db4e13")
expect.set_options(timeout=15_000)


def week_label(start):
    end = start + timedelta(days=6)
    return f"{start:%b} {start.day} — {end:%b} {end.day}, {end.year}"


async def visible_inside(locator, container):
    """Playwright visibility alone does not detect clipping below a scrollport."""
    await expect(locator).to_be_visible()
    item, frame = await locator.bounding_box(), await container.bounding_box()
    assert item is not None and frame is not None, "Missing visible geometry"
    assert item["y"] >= frame["y"] - 1, "Information clipped above the window"
    assert item["y"] + item["height"] <= frame["y"] + frame["height"] + 1, "Information clipped below the window"
    assert item["x"] >= frame["x"] - 1, "Information clipped on the left"
    assert item["x"] + item["width"] <= frame["x"] + frame["width"] + 1, "Information clipped on the right"


async def layout_contract(dialog, width, height):
    frame = await dialog.bounding_box()
    assert frame is not None
    assert frame["x"] >= 0 and frame["x"] + frame["width"] <= width + 1, "Window exceeds screen width"
    assert frame["y"] >= 0 and frame["y"] + frame["height"] <= height + 1, "Window exceeds screen height"
    assert await dialog.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "Horizontal overflow in cleaning details"
    assert await dialog.evaluate("e => getComputedStyle(e).display") == "block", "Grid is stretching the detail sections"
    assert await dialog.locator("header").evaluate("e => getComputedStyle(e).position") not in ("sticky", "fixed"), "Header traps the detail scroll area"


async def open_fixture(page):
    await page.goto("http://localhost:8080/calendar", wait_until="domcontentloaded")
    # A client-only employee link also ensures capabilities have finished loading.
    await expect(page.get_by_role("link", name="My jobs", exact=True).filter(visible=True)).to_be_visible()
    await expect(page.get_by_role("button", name="Today", exact=True)).to_be_visible()
    week = page.get_by_text(re.compile(r"^[A-Z][a-z]{2} \d+ — [A-Z][a-z]{2} \d+, \d{4}$"))
    await expect(week).to_be_visible()
    label = await week.inner_text()
    left, right = label.split(" — ")
    start = datetime.strptime(f"{left}, {right[-4:]}", "%b %d, %Y")
    # The end year's label also covers a December-to-January week.
    if start.month == 12 and right.startswith("Jan"):
        start = start.replace(year=start.year - 1)
    target = DATE - timedelta(days=DATE.weekday())
    jumps = (target - start).days // 7
    assert abs(jumps) <= 104, "Fixture is too old; select another authorized Leslie Walker cleaning"
    for _ in range(abs(jumps)):
        start += timedelta(days=7 if jumps > 0 else -7)
        await page.get_by_role("button", name="→" if jumps > 0 else "←", exact=True).click()
        await expect(week).to_have_text(week_label(start))
    row = page.locator(".schedule-row").filter(has=page.get_by_text(re.compile(r"^Leslie(?: Walker)?$")))
    card = row.get_by_role("button").filter(has_text=PLACE)
    # Deliberately do not choose an arbitrary match or a different employee.
    await expect(card).to_have_count(1)
    await card.click()
    dialog = page.get_by_role("dialog", name="Job details", exact=True)
    await expect(dialog).to_be_visible()
    await expect(dialog.get_by_role("heading", name=TITLE, exact=True)).to_be_visible()
    return card, dialog


async def prove_original_regressions(dialog, width, height):
    # Local browser-only mutations, never source edits or saved appointment changes.
    for defect, css in [
        ("stretched grid", '[role="dialog"] { display: grid !important; }'),
        ("sticky header", '[role="dialog"] header { position: sticky !important; top: 0; }'),
    ]:
        style = await dialog.page.add_style_tag(content=css)
        rejected = False
        try:
            await layout_contract(dialog, width, height)
        except AssertionError:
            rejected = True
        finally:
            await style.evaluate("e => e.remove()")
        assert rejected, f"Regression test did not detect {defect}"
        await layout_contract(dialog, width, height)
        print(f"PASS negative control: detected {defect}")


async def check_viewport(browser, width, height, prove):
    context = await signed_in_context(browser, viewport={"width": width, "height": height})
    page = await context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: message.type == "error" and print("CONSOLE ERROR:", message.text))
    try:
        card, dialog = await open_fixture(page)
        await layout_contract(dialog, width, height)
        await visible_inside(dialog.get_by_role("heading", name=TITLE, exact=True), dialog)
        subtitle = dialog.locator("header").get_by_text(re.compile(re.escape(PLACE) + r".* · "))
        await visible_inside(subtitle, dialog)
        assert re.search(r"\d{4}.*\d+:\d{2}", await subtitle.inner_text()), "Cleaning date/time missing"
        await page.screenshot(path=str(OUT / f"{width}-opened.png"))
        if prove:
            await prove_original_regressions(dialog, width, height)

        notes = dialog.get_by_role("heading", name="Notes & access", exact=True)
        await notes.scroll_into_view_if_needed()
        await visible_inside(notes, dialog)
        await expect(dialog.get_by_text("Client notes", exact=True)).to_be_visible()
        note_list = notes.locator("..").get_by_role("list")
        await expect(note_list.get_by_role("listitem")).not_to_have_count(0)
        await note_list.scroll_into_view_if_needed()
        await visible_inside(note_list, dialog)
        address = dialog.get_by_role("link", name=re.compile(r"^" + re.escape(PLACE) + " — "))
        await address.scroll_into_view_if_needed()
        await visible_inside(address, dialog)
        await expect(address).to_have_attribute("href", re.compile(r"^https://www.google.com/maps/dir/\?api=1&destination=.+"))
        await page.screenshot(path=str(OUT / f"{width}-address.png"))

        for name in ["Photos", "Location", "SOP Checklist"]:
            tab = dialog.get_by_role("tab", name=name, exact=True)
            await tab.scroll_into_view_if_needed()
            await visible_inside(tab, dialog)
            await tab.click()
            await expect(tab).to_have_attribute("aria-selected", "true")
            panel = dialog.get_by_role("tabpanel", name=name, exact=True)
            await expect(panel).to_be_visible()
        assignment = dialog.get_by_role("heading", name="Assignment", exact=True)
        await assignment.scroll_into_view_if_needed()
        await visible_inside(assignment, dialog)
        # Exercise an actual wheel gesture over the dialog, not only DOM scrolling.
        frame = await dialog.bounding_box()
        await page.mouse.move(frame["x"] + frame["width"] / 2, frame["y"] + frame["height"] / 2)
        await page.mouse.wheel(0, 10000)
        await page.wait_for_function("""() => {
          const e = document.querySelector('[role="dialog"]');
          return e && e.scrollTop > 0 && e.scrollHeight - e.clientHeight - e.scrollTop < 2;
        }""")
        header_bottom = await dialog.locator("header").evaluate("e => e.getBoundingClientRect().bottom")
        assert header_bottom < frame["y"], "Header still covers lower information after scrolling"
        await layout_contract(dialog, width, height)
        await page.screenshot(path=str(OUT / f"{width}-scrolled.png"))
        await dialog.get_by_role("button", name="Close", exact=True).click()
        await expect(dialog).not_to_be_visible()
        await card.click()
        await expect(dialog.get_by_role("button", name="Back", exact=True)).to_be_visible()
        await dialog.get_by_role("button", name="Back", exact=True).click()
        await expect(dialog).not_to_be_visible()

        await page.goto(f"http://localhost:8080/jobs/{ACTIVE_JOB}", wait_until="domcontentloaded")
        await expect(page.get_by_role("heading", name=TITLE, exact=True)).to_be_visible()
        # Leslie must remain clocked out; this suite never starts or ends work.
        await expect(page.get_by_role("button", name="Clock in for the day", exact=True)).to_be_visible()
        heading = await page.get_by_role("heading", name=TITLE, exact=True).bounding_box()
        clock = await page.get_by_role("button", name="Clock in for the day", exact=True).bounding_box()
        assert heading["y"] + heading["height"] <= clock["y"], "Clock actions crowd out job title"
        assert await page.locator("header").evaluate("e => getComputedStyle(e).position") not in ("sticky", "fixed")
        assert await page.locator("body").evaluate("e => e.scrollWidth <= innerWidth + 1"), "Direct job page overflows horizontally"
        assert not errors, f"Page errors: {errors}"
        print(f"PASS {width}x{height}: title/date/address, notes, three tabs, wheel scroll, Close/Back, in-progress page")
    except Exception:
        print("FAILED at", width, height, page.url)
        print(await page.locator("body").aria_snapshot())
        await page.screenshot(path=str(OUT / f"{width}-failure.png"))
        raise
    finally:
        await context.close()


async def main(prove):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        try:
            for width, height in VIEWPORTS:
                await check_viewport(browser, width, height, prove)
        finally:
            await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--prove-regression", action="store_true", help="Verify both original layout defects fail the contract")
    args = parser.parse_args()
    asyncio.run(main(args.prove_regression))