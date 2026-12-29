import asyncio
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
OUT = Path(__file__).parent
async def main():
 async with async_playwright() as p:
  browser = await p.chromium.launch(headless=True)
  context = await signed_in_context(browser, viewport={"width":1280,"height":1800})
  page = await context.new_page()
  page.on('pageerror', lambda e: print('PAGEERROR:', e))
  page.on('console', lambda m: print('CONSOLE ERROR:', m.text) if m.type == 'error' else None)
  try:
   await page.goto('http://localhost:8080/caddies', wait_until='domcontentloaded')
   await expect(page.get_by_role('button', name='Leslie Walker (you)', exact=True)).to_be_visible()
   await page.get_by_role('button', name='Leslie Walker (you)', exact=True).click()
   await expect(page.get_by_role('button', name='Leslie Walker (you)', exact=True)).to_have_attribute('aria-expanded', 'true')
   for name in ['Stock standard','Add item','Edit','Standard caddy list']:
    await expect(page.get_by_role('button', name=name, exact=True)).to_have_count(0)
   await expect(page.get_by_role('button', name='Send supplies update', exact=True)).to_be_visible()
   for row in await page.get_by_role('listitem').all():
    await expect(row.get_by_role('button')).to_have_count(5)
   await page.reload(wait_until='domcontentloaded')
   await expect(page.get_by_role('button', name='Leslie Walker (you)', exact=True)).to_have_attribute('aria-expanded', 'false')
   await page.get_by_role('button', name='Leslie Walker (you)', exact=True).click()
   await expect(page.get_by_role('button', name='Send supplies update', exact=True)).to_be_visible()
   await page.screenshot(path=str(OUT/'desktop.png'))
   print('check ok: Leslie Walker has no inventory management controls on desktop')
   await page.set_viewport_size({"width":390,"height":844})
   await expect(page.get_by_role('button', name='Leslie Walker (you)', exact=True)).to_be_visible()
   assert await page.get_by_role('main').evaluate('(el) => el.scrollWidth <= window.innerWidth'), 'Mobile caddy content overflows'
   await page.screenshot(path=str(OUT/'mobile.png'))
   print('check ok: employee caddy view visible on mobile')
  except Exception:
   print('FAILED at', page.url)
   print(await page.locator('body').aria_snapshot())
   await page.screenshot(path=str(OUT/'failure.png'))
   raise
  await browser.close()
asyncio.run(main())
