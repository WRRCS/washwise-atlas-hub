import asyncio
from pathlib import Path
from playwright.async_api import async_playwright,expect
ROOT=Path(__file__).parent
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  context=await browser.new_context(viewport={'width':390,'height':844})
  page=await context.new_page()
  page.on('pageerror',lambda e: print('PAGEERROR:',e))
  try:
   await page.goto('http://localhost:8080/auth',wait_until='domcontentloaded')
   await expect(page.get_by_role('button',name='Sign in',exact=True)).to_be_visible()
   await page.add_script_tag(content=(ROOT/'harness.js').read_text())
   await context.set_offline(True)
   captured=await page.evaluate('photoHarness.capture()')
   assert captured==[75,25],captured
   print('PASS: actual IndexedDB retained 75 + 25 distinct cleaner photos offline, including eight-day-old originals')
   await context.set_offline(False)
   await page.reload(wait_until='domcontentloaded')
   await expect(page.get_by_role('button',name='Sign in',exact=True)).to_be_visible()
   await page.add_script_tag(content=(ROOT/'harness.js').read_text())
   restored=await page.evaluate('photoHarness.restore()')
   assert restored==[75,25],restored
   print('PASS: refresh preserves all 100 original blobs and employee/appointment scopes')
   result=await page.evaluate('photoHarness.send()')
   assert result['sent']==75 and result['remaining']==0 and result['otherCleanerRetained']==25 and result['failed']==75,result
   assert set(result['categories'])=={'before','after'},result
   print('PASS: simulated interrupted upload/retry registers 75 unique originals, then removes only verified local copies')
   await page.screenshot(path=str(ROOT/'auth.png'))
  except Exception:
   print(await page.locator('body').aria_snapshot())
   raise
  finally: await browser.close()
asyncio.run(main())
