import asyncio
from pathlib import Path
from playwright.async_api import async_playwright,expect
OUT=Path(__file__).parent
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  for count in (1,150):
   context=await browser.new_context(viewport={'width':390,'height':844})
   page=await context.new_page()
   page.on('pageerror',lambda e:print('PAGEERROR:',e))
   try:
    await page.goto('http://localhost:8080/auth',wait_until='domcontentloaded')
    await expect(page.get_by_role('button',name='Sign in',exact=True)).to_be_visible()
    await page.add_script_tag(content=(OUT/'harness.js').read_text())
    await page.evaluate('phase3.mount()')
    await expect(page.get_by_role('button',name='photos waiting to upload')).to_have_count(0)
    await page.evaluate(f'phase3.seed({count})')
    badge=page.get_by_role('button',name=f'{count} photos waiting to upload')
    await expect(badge).to_be_visible()
    await badge.click()
    await expect(page.get_by_role('dialog',name='Photo uploads',exact=True)).to_be_visible()
    await page.get_by_role('button',name='Remind Me Later',exact=True).click()
    await expect(badge).to_be_visible()
    await expect(page.get_by_role('dialog')).to_have_count(0)
    await page.evaluate('phase3.clockAck()')
    await expect(page.get_by_text('Clock-out is saved. Your hours will not change.',exact=True)).to_be_visible()
    await page.keyboard.press('Escape')
    await expect(page.get_by_role('dialog')).to_be_visible()
    await page.get_by_role('button',name='Send All Now',exact=True).click()
    await expect(page.get_by_role('dialog')).to_have_count(0)
    assert await page.evaluate('phase3.retryCount()')==1
    await page.screenshot(path=str(OUT/f'fixture-{count}.png'))
    print(f'PASS fictional {count} photos: badge, dismiss keeps indicator, saved-clock acknowledgment cannot Escape, Send All signals sender')
    if count == 1:
     await page.clock.install()
     await page.evaluate('phase3.finish()')
     await expect(page.get_by_role('button',name='All photos uploaded successfully.',exact=True)).to_be_visible()
     await page.clock.run_for(5100)
     await expect(page.get_by_role('button',name='All photos uploaded successfully.',exact=True)).to_have_count(0)
     print('PASS fictional successful completion hides after five seconds')
    else:
     await page.evaluate('phase3.fail()')
     await expect(page.get_by_role('button',name=f'{count} photos waiting to upload')).to_be_visible()
    await page.evaluate('phase3.clear()')
   except Exception:
    print('FAILED',page.url);print(await page.locator('body').aria_snapshot());raise
   finally: await context.close()
  await browser.close()
asyncio.run(main())
