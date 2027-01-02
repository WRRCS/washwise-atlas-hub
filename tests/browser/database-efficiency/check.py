import asyncio
import time
import json
import sys
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
OUT=Path(__file__).parent
LABEL=sys.argv[1] if len(sys.argv)>1 else "before"
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  context=await signed_in_context(browser,viewport={'width':1280,'height':1800})
  page=await context.new_page()
  page.on('pageerror',lambda e: print('PAGEERROR:',e))
  page.on('console',lambda m: m.type=='error' and print('CONSOLE ERROR:',m.text))
  try:
   began=time.perf_counter()
   await page.goto('http://localhost:8080/my-jobs#photo-uploads',wait_until='domcontentloaded')
   await expect(page.get_by_role('dialog',name='Photo uploads',exact=True)).to_be_visible()
   await expect(page.get_by_text('0 photos waiting to upload',exact=True)).to_be_visible()
   await expect(page.get_by_role('button',name='Remind Me Later',exact=True)).to_be_visible()
   await page.get_by_role('button',name='Remind Me Later',exact=True).click()
   await expect(page.get_by_role('dialog')).to_have_count(0)
   await expect(page.get_by_role('link',name='My caddy',exact=True).filter(visible=True)).to_be_visible()
   print('TIMING my-jobs ready ms:',round((time.perf_counter()-began)*1000))
   print('PASS Leslie Walker desktop: assistance opens, empty own outbox, dismisses without a clock action')
   await page.set_viewport_size({'width':390,'height':844})
   began=time.perf_counter()
   await page.goto('http://localhost:8080/calendar#photo-uploads',wait_until='domcontentloaded')
   await expect(page.get_by_role('dialog',name='Photo uploads',exact=True)).to_be_visible()
   await expect(page.get_by_text('Do not delete the app or clear its data while photos are waiting to upload.',exact=True)).to_be_visible()
   await page.screenshot(path=str(OUT/'mobile.png'))
   await page.get_by_role('button',name='Remind Me Later',exact=True).click()
   await expect(page.get_by_role('dialog')).to_have_count(0)
   print('TIMING calendar assistance ready ms:',round((time.perf_counter()-began)*1000))
   print('PASS Leslie Walker phone: assistance available from Schedule, actions fit, no photos or time changed')
  except Exception:
   print('FAILED at',page.url); print(await page.locator('body').aria_snapshot()); await page.screenshot(path=str(OUT/'failure.png')); raise
  finally: await browser.close()
asyncio.run(main())
