import asyncio,json,re,base64
from pathlib import Path
from urllib.request import urlopen
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
OUT=Path(__file__).parent
MODULE=urlopen('http://localhost:8080/src/lib/sms.functions.ts').read().decode()
IDS=dict(re.findall(r'export const (\w+) = .*?createClientRpc\("([a-f0-9]+)"',MODULE))
TIME='2026-12-30T06:00:00Z'
PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1sAAAAASUVORK5CYII='
CLIENT='00000000-0000-4000-8000-000000000010'
CONV=[dict(key=CLIENT,client_id=CLIENT,client_name='Fictional client',counterparty_number='+12025550101',last_message='Fictional text and pictures',last_message_at=TIME,last_direction='inbound',unread_count=1,sender_kind='client'),dict(key='+12025550102',client_id=None,client_name=None,counterparty_number='+12025550102',last_message='Fictional unknown sender',last_message_at=TIME,last_direction='inbound',unread_count=0,sender_kind='ambiguous'),dict(key='+12025550103',client_id=None,client_name=None,counterparty_number='+12025550103',last_message='Fictional employee text',last_message_at=TIME,last_direction='inbound',unread_count=0,sender_kind='employee')]
THREAD=[dict(id='fictional-message',tenant_id='fictional',client_id=CLIENT,direction='inbound',from_number='+12025550101',to_number='+12025550100',body='Fictional text and pictures',status='received',twilio_sid=None,sent_by=None,read_at=TIME,created_at=TIME,attachments=[dict(id=f'fictional-{i}',content_type='image/png',status=status,media_index=i) for i,status in enumerate(['saved','saved','unsupported','failed'])])]
def wire(value):
 counter=[0]
 def enc(x):
  if x is None:return {'t':2,'s':0}
  if isinstance(x,bool):return {'t':2,'s':2 if x else 3}
  if isinstance(x,str):return {'t':1,'s':x}
  if isinstance(x,(int,float)):return {'t':0,'s':x}
  i=counter[0];counter[0]+=1
  if isinstance(x,list):return {'t':9,'i':i,'a':[enc(v) for v in x],'o':0}
  return {'t':10,'i':i,'p':{'k':list(x),'v':[enc(v) for v in x.values()]},'o':0}
 root=enc({'result':value,'error':None,'context':{}});root['p']['v'][1]={'t':2,'s':1};root['p']['v'][2]['t']=11
 return json.dumps(root)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  for width in [1280,390]:
   context=await signed_in_context(browser,viewport={'width':width,'height':1800 if width==1280 else 844})
   page=await context.new_page();errors=[];sent=[]
   page.on('pageerror',lambda e:errors.append(str(e)))
   page.on('console',lambda m:m.type=='error' and errors.append(m.text))
   async def stub(route):
    name=next((n for n,i in IDS.items() if i in route.request.url),None)
    if name=='listConversations':value=CONV
    elif name=='getThread':value=THREAD
    elif name=='getSmsAttachmentUrl':value={'url':PNG}
    elif name=='getUnreadCount':value=1
    elif name=='markThreadRead':value={'ok':True}
    elif name=='sendSms':sent.append(True);value={'ok':True}
    else:await route.continue_();return
    await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire(value))
   await context.route('**/_serverFn/**',stub)
   try:
    await page.goto('http://localhost:8080/messages',wait_until='domcontentloaded')
    await expect(page.get_by_role('heading',name='Messages',exact=True)).to_be_visible()
    await expect(page.get_by_text('Shared number — identity needs review',exact=True)).to_be_visible()
    await expect(page.get_by_text('Employee number',exact=True)).to_be_visible()
    await page.get_by_role('button',name=re.compile('Fictional client')).click()
    await expect(page.get_by_text('Unsupported attachment — not downloaded',exact=True)).to_be_visible()
    await expect(page.get_by_text('Attachment not saved yet — delivery retry required',exact=True)).to_be_visible()
    await page.get_by_role('button',name='View attachment 1',exact=True).click()
    await expect(page.get_by_role('img',name='Incoming attachment 1',exact=True)).to_be_visible()
    await expect(page.get_by_role('link',name='Open attachment 1',exact=True)).to_be_visible()
    await page.get_by_role('button',name='View attachment 2',exact=True).click()
    await expect(page.get_by_role('img',name='Incoming attachment 2',exact=True)).to_be_visible()
    await expect(page.get_by_role('button',name='Send message',exact=True)).to_be_disabled()
    await page.screenshot(path=str(OUT/f'inbox-{width}.png'))
    cached=await page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('atlas-offline-cache:')).map(k => localStorage.getItem(k)).join('')")
    assert 'data:image/png' not in cached,'Private attachment URL was persisted'
    if width==390:
     await page.get_by_role('button',name='Back to conversations',exact=True).click()
     await expect(page.get_by_text('Employee number',exact=True)).to_be_visible()
    assert not errors,errors
    assert not sent,'A send action was exercised'
    print(f'PASS {width}px: text, multiple private pictures, unsupported/failed notices, sender labels; no sends or record writes')
    await page.goto('http://localhost:8080/settings/integrations',wait_until='domcontentloaded')
    await expect(page.get_by_role('heading',name='Website Integration',exact=True)).to_be_visible()
    assert not errors,errors
   except Exception:
    print('FAILED at',page.url);print(await page.locator('body').aria_snapshot());await page.screenshot(path=str(OUT/'failure.png'));raise
   finally:await context.close()
  await browser.close()
asyncio.run(main())
