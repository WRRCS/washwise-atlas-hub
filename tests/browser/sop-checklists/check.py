# View-only check as Leslie Walker (employee): nothing is ticked, saved or sent.
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
OUT = Path(__file__).parent
OPEN = 'c13853be-b376-4160-bca3-fd6eebc0f9ef'      # upcoming, 7-line checklist
PAST = 'f5e5c931-7e8c-4930-8f35-b8248376d290'      # completed before the fix, no personal record
LOCKED = '4577bbb6-6c4e-4396-9fd7-1bd02bc3076d'    # she left long ago: read-only record, 12 lines
async def main():
 async with async_playwright() as p:
  browser = await p.chromium.launch(headless=True)
  context = await signed_in_context(browser, viewport={"width":390,"height":844})
  page = await context.new_page()
  page.on('pageerror', lambda e: print('PAGEERROR:', e))
  try:
   await page.goto(f'http://localhost:8080/jobs/{OPEN}', wait_until='domcontentloaded')
   await expect(page.get_by_text('0 / 7 complete')).to_be_visible()
   await expect(page.get_by_text('No checklist items for this service.')).to_have_count(0)
   boxes = page.locator('#sop-checklist ~ ul button[aria-pressed]')
   await expect(boxes).to_have_count(7)
   await expect(boxes.first).to_be_enabled()
   await page.screenshot(path=str(OUT/'open.png'), full_page=True)
   print('check ok: upcoming cleaning shows her own 7-line checklist, tickable')
   await page.goto(f'http://localhost:8080/jobs/{PAST}', wait_until='domcontentloaded')
   await expect(page.get_by_text('No checklist was recorded for you on this cleaning.')).to_be_visible()
   print('check ok: old completed cleaning says none was recorded, not "no checklist items"')
   await page.goto(f'http://localhost:8080/jobs/{LOCKED}', wait_until='domcontentloaded')
   await expect(page.get_by_text('This checklist is saved as a record and can no longer be changed.')).to_be_visible()
   boxes = page.locator('#sop-checklist ~ ul button[aria-pressed]')
   await expect(boxes).to_have_count(12)
   await expect(boxes.first).to_be_disabled()
   await page.screenshot(path=str(OUT/'locked.png'), full_page=True)
   print('check ok: checklist is read-only more than 5 minutes after her Leaving')
  except Exception:
   print('FAILED at', page.url); print(await page.locator('body').aria_snapshot()); raise
  finally:
   await browser.close()
asyncio.run(main())
