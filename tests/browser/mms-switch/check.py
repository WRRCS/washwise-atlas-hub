import asyncio,json,re
from urllib.request import urlopen
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
# Simulated only: the setting and texting requests are answered here with fictional data. Nothing is saved or sent.
MODULE=urlopen('http://localhost:8080/src/lib/sms.functions.ts').read().decode()
IDS=dict(re.findall(r'export const (\w+) = .*?createClientRpc\("([a-f0-9]+)"',MODULE))
for need in ['getOutgoingMmsSetting','setOutgoingMms','listConversations','getThread']: assert need in IDS,need
TIME='2026-12-30T06:00:00Z'; CLIENT='00000000-0000-4000-8000-000000000010'
CONV=[dict(key=CLIENT,client_id=CLIENT,client_name='Fictional client',counterparty_number='+12025550101',last_message='Fictional',last_message_at=TIME,last_direction='inbound',unread_count=0,sender_kind='client')]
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
   page=await context.new_page();errors=[];calls=[];state=dict(on=False)
   page.on('pageerror',lambda e:errors.append(str(e)))
   def setting(): return dict(enabled=state['on'],can_manage=True,changed_at=TIME if state['on'] else None,changed_by_name='Fictional Owner' if state['on'] else None)
   async def stub(route):
    name=next((n for n,i in IDS.items() if i in route.request.url),None)
    if name=='getOutgoingMmsSetting':value=setting()
    elif name=='setOutgoingMms':
     body=route.request.post_data or '';calls.append(body);state['on']='"campaign_confirmed"' in body and not re.search(r'"enabled"[^}]*?"s":3',body);value=setting()
    elif name=='listConversations':value=CONV
    elif name=='getThread':value=[]
    elif name=='getUnreadCount':value=0
    elif name=='markThreadRead':value={'ok':True}
    elif name in ('sendSms','retrySms','prepareSmsPictures'):raise AssertionError('texting request made')
    else:await route.continue_();return
    await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire(value))
   await context.route('**/_serverFn/**',stub)
   try:
    # Messages while off: no picture controls, a short explanation, text box still there
    await page.goto('http://localhost:8080/messages',wait_until='domcontentloaded')
    await page.get_by_role('button',name=re.compile('Fictional client')).click()
    await expect(page.get_by_text('Picture messaging is awaiting activation. Text messages send as usual.',exact=True)).to_be_visible()
    await expect(page.get_by_label('Message text')).to_be_visible()
    await expect(page.get_by_text('Add pictures',exact=True)).to_have_count(0)
    await expect(page.get_by_role('button',name='Cleaning photos',exact=True)).to_have_count(0)
    # Settings: off by default, enabling needs the acknowledgement
    await page.goto('http://localhost:8080/settings/integrations',wait_until='domcontentloaded')
    switch=page.get_by_role('switch',name='Enable Outgoing MMS',exact=True)
    await expect(switch).to_be_enabled()
    await expect(switch).not_to_be_checked()
    await expect(page.get_by_text(re.compile(r'^Off — picture messaging is awaiting activation'))).to_be_visible()
    await switch.click()
    dialog=page.get_by_role('alertdialog',name='Enable outgoing picture messages?')
    enable=dialog.get_by_role('button',name='Enable picture messaging',exact=True)
    await expect(enable).to_be_disabled()
    await dialog.get_by_role('button',name='Cancel',exact=True).click()
    await expect(dialog).to_have_count(0)
    await expect(switch).not_to_be_checked()
    assert not calls,'Cancel changed the setting'
    await switch.click()
    await dialog.get_by_role('checkbox').click()
    await enable.click()
    await expect(switch).to_be_checked()
    await expect(page.get_by_text(re.compile(r'Last turned on by Fictional Owner on'))).to_be_visible()
    assert len(calls)==1,calls
    await page.screenshot(path=f'/tmp/browser/mms-switch/on-{width}.png')
    await switch.click()
    await expect(switch).not_to_be_checked()
    assert len(calls)==2,calls
    assert not errors,errors
    print(f'PASS {width}px')
   except Exception:
    print('FAILED at',page.url);print((await page.locator('body').aria_snapshot())[-3000:]);print(errors[:5],calls);raise
   finally:await context.close()
  await browser.close()
asyncio.run(main())
