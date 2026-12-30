import asyncio
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
# Real server, owner session: asks for picture upload slots directly. Refused before anything is stored or sent.
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  context=await signed_in_context(browser,viewport={'width':1280,'height':1800})
  page=await context.new_page()
  await page.goto('http://localhost:8080/settings/integrations',wait_until='domcontentloaded')
  await expect(page.get_by_role('switch',name='Enable Outgoing MMS',exact=True)).not_to_be_checked()
  await expect(page.get_by_role('switch',name='Enable Outgoing MMS',exact=True)).to_be_enabled()
  out=await page.evaluate("""async()=>{const m=await import('/src/lib/sms.functions.ts');
   const r={};
   try{r.setting=await m.getOutgoingMmsSetting()}catch(e){r.setting='ERR '+e.message}
   try{await m.prepareSmsPictures({data:{send_key:crypto.randomUUID(),count:1}});r.prepare='ALLOWED'}catch(e){r.prepare=e.message}
   try{await m.setOutgoingMms({data:{enabled:true,campaign_confirmed:false}});r.enable='ALLOWED'}catch(e){r.enable=e.message}
   return r}""")
  print(out)
  assert out['setting']['enabled'] is False and out['prepare'].startswith('Picture messaging is awaiting activation') and out['enable']!='ALLOWED'
  print('PASS direct requests refused')
  await browser.close()
asyncio.run(main())
