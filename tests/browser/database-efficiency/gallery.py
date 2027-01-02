import asyncio,re,time
from pathlib import Path
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  ctx=await signed_in_context(browser,viewport={'width':1280,'height':1800})
  page=await ctx.new_page(); errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)))
  try:
   start=time.perf_counter()
   await page.goto('http://localhost:8080/jobs/4763fafd-0020-4b36-9d14-c923038992fb',wait_until='domcontentloaded')
   await expect(page.get_by_role('tab',name='Photos',exact=True)).to_be_visible()
   await page.get_by_role('tab',name='Photos',exact=True).click()
   await expect(page.get_by_role('checkbox',name=re.compile('^Select photo '))).to_have_count(16)
   print('PASS Leslie Walker gallery: 16 own saved photo records; ready ms',round((time.perf_counter()-start)*1000))
   await page.wait_for_function("() => {const checks=[...document.querySelectorAll('[role=checkbox][aria-label^=\"Select photo \"]')]; return checks.length===16 && checks.every(c=>{const im=c.closest('div.group')?.querySelector('img');return im?.complete && im.naturalWidth>0})}")
   print('PASS all 16 existing photo thumbnails loaded; no capture, deletion or messages')
   if errors: raise AssertionError(';'.join(errors))
  except Exception:
   print('FAILED',page.url);print(await page.locator('body').aria_snapshot());raise
  finally: await browser.close()
asyncio.run(main())
