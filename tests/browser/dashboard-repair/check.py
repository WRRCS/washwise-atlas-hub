import asyncio
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
OUT=Path(__file__).parent
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  context=await signed_in_context(browser,viewport={'width':1280,'height':1800})
  page=await context.new_page(); errors=[]
  page.on('pageerror',lambda e: errors.append(str(e)))
  page.on('console',lambda m: m.type=='error' and print('CONSOLE ERROR:',m.text))
  async def response(r):
   if '_serverFn' in r.url:
    try:
     body=await r.text()
     if 'employees' in body and 'server_uploaded' in body:
      (OUT/'monitor-response.txt').write_text(body)
      (OUT/'monitor-url.txt').write_text(r.url)
      print('Captured photo monitor response for fictional browser scenarios')
    except Exception: pass
  page.on('response',response)
  try:
   await page.goto('http://localhost:8080/dashboard',wait_until='domcontentloaded')
   await expect(page.get_by_role('heading',name='Dashboard',exact=True)).to_be_visible()
   await expect(page.get_by_role('heading',name="Today's jobs",exact=False)).to_be_visible()
   await expect(page.get_by_role('heading',name='Open shifts',exact=False)).to_be_visible()
   await expect(page.get_by_role('heading',name='Needs a reply',exact=False)).to_be_visible()
   await expect(page.get_by_role('heading',name='Quick actions',exact=True)).to_be_visible()
   await expect(page.get_by_role('heading',name='Recent Activity',exact=True)).to_be_visible()
   await expect(page.get_by_role('heading',name='Low Inventory Alerts',exact=True)).to_be_visible()
   await expect(page.get_by_text('Loading photo upload reports…',exact=True)).to_have_count(0)
   await expect(page.get_by_text('Failed to load dashboard:',exact=False)).to_have_count(0)
   print(await page.locator('body').aria_snapshot())
   await page.screenshot(path=str(OUT/'desktop.png'))
   print('PASS authorized administrator desktop dashboard')
   await page.set_viewport_size({'width':390,'height':844})
   await page.reload(wait_until='domcontentloaded')
   await expect(page.get_by_role('heading',name='Dashboard',exact=True)).to_be_visible()
   await expect(page.get_by_role('heading',name='Recent Activity',exact=True)).to_be_visible()
   await expect(page.get_by_text('Loading photo upload reports…',exact=True)).to_have_count(0)
   await page.screenshot(path=str(OUT/'mobile.png'))
   assert not errors, errors
   print('PASS authorized administrator mobile dashboard; no page runtime errors')
  except Exception:
   print('FAILED at',page.url);print(await page.locator('body').aria_snapshot());await page.screenshot(path=str(OUT/'failure.png'));raise
  finally: await browser.close()
asyncio.run(main())
