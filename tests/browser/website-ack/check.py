import asyncio,json,re
from urllib.request import urlopen
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
# Simulated only: settings, lead and retry requests are answered here with fictional data. Nothing is saved or sent.
def ids(path):
 return dict(re.findall(r'export const (\w+) = .*?createClientRpc\("([a-f0-9]+)"',urlopen('http://localhost:8080/src/lib/'+path).read().decode()))
IDS={**ids('integrations.functions.ts'),**ids('leads.functions.ts')}
for need in ['getWebsiteAckSettings','saveWebsiteAckSettings','listIntegrations','getLead','retryLeadAcknowledgment','listLeads']: assert need in IDS,need
TIME='2026-12-30T06:00:00Z'; LEAD='00000000-0000-4000-8000-000000000021'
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
   page=await context.new_page();errors=[];calls=[];retries=[];state=dict(on=False,ack='failed')
   page.on('pageerror',lambda e:errors.append(str(e)))
   page.on('dialog',lambda d:asyncio.ensure_future(d.accept()))
   def setting(): return dict(enabled=state['on'],can_manage=True,changed_at=TIME if state['on'] else None,changed_by_name='Fictional Owner' if state['on'] else None,business_name='Fictional Co',sign_off='The Team',reply_to='office@example.com',phone='(555) 555-0100',website='example.com',logo_url='',accent_color='')
   def lead(): return dict(id=LEAD,tenant_id='t',client_id=None,source='website',status='new',assigned_to=None,service_interest='Deep clean',notes='Fictional notes',payload={},last_contacted_at=None,created_at=TIME,updated_at=TIME,submitted_at=TIME,city='Fictional City',cleaning_frequency=None,property_size=None,requested_service_date=None,name='Fictional Person',email='person@example.com',phone=None,ack_status=state['ack'],ack_status_at=TIME,ack_claimed_at=TIME,ack_attempts=1 if state['ack']=='failed' else 2,ack_error='The email service refused this message.' if state['ack']=='failed' else None,assignee=None,client=None,matches=[],timezone='America/Los_Angeles')
   async def stub(route):
    name=next((n for n,i in IDS.items() if i in route.request.url),None)
    if name=='getWebsiteAckSettings':value=setting()
    elif name=='saveWebsiteAckSettings':
     body=route.request.post_data or '';calls.append(body);state['on']='"confirmed"' in body and bool(re.search(r'"enabled"',body)) and not state['on'];value=setting()
    elif name=='listIntegrations':value=[dict(id='i',provider='godaddy',is_connected=True,connected_at=TIME,external_account_id=None,webhook_token='fictional-token',updated_at=TIME)]
    elif name=='getLead':value=lead()
    elif name=='retryLeadAcknowledgment':retries.append(1);state['ack']='sent';value={'status':'sent'}
    elif name=='listLeads':value=[]
    elif name in ('sendTestLeadWebhook','rotateGodaddyWebhookToken','setIntegrationConnected'):raise AssertionError('unexpected request '+name)
    else:await route.continue_();return
    await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire(value))
   await context.route('**/_serverFn/**',stub)
   try:
    await page.goto('http://localhost:8080/settings/integrations',wait_until='domcontentloaded')
    switch=page.get_by_role('switch',name='Enable Website Estimate Acknowledgments',exact=True)
    await expect(switch).to_be_enabled()
    await expect(switch).not_to_be_checked()
    await expect(page.get_by_text(re.compile(r'^Off — no acknowledgment emails are sent'))).to_be_visible()
    await switch.click()
    dialog=page.get_by_role('alertdialog',name='Enable website estimate acknowledgments?')
    enable=dialog.get_by_role('button',name='Enable acknowledgments',exact=True)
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
    await switch.scroll_into_view_if_needed()
    await page.screenshot(path=f'/tmp/browser/website-ack/switch-{width}.png')
    await switch.click()
    await expect(switch).not_to_be_checked()
    assert len(calls)==2,calls
    over=await page.evaluate('document.documentElement.scrollWidth-document.documentElement.clientWidth'); assert over<=1,over
    # Lead: failed acknowledgment is flagged with time and reason; retry asks once and shows Sent
    await page.goto(f'http://localhost:8080/leads/{LEAD}',wait_until='domcontentloaded')
    card=page.get_by_role('main')
    await expect(card.get_by_role('heading',name='Estimate acknowledgment email',exact=True)).to_be_visible()
    await expect(card.get_by_text('Failed',exact=True)).to_be_visible()
    await expect(card.get_by_text('The email service refused this message.',exact=True)).to_be_visible()
    await expect(card.get_by_text(re.compile(r'Failed as of Dec 29, 2026, 10:00\sPM \(America/Los_Angeles\)'))).to_be_visible()
    await page.screenshot(path=f'/tmp/browser/website-ack/lead-{width}.png')
    await card.get_by_role('button',name='Send acknowledgment again',exact=True).click()
    await expect(card.get_by_text('Sent',exact=True)).to_be_visible()
    await expect(card.get_by_text(re.compile('Arrival in the customer.s inbox is not confirmed'))).to_be_visible()
    await expect(card.get_by_role('button',name='Send acknowledgment again',exact=True)).to_have_count(0)
    assert len(retries)==1,retries
    assert not errors,errors
    print(f'PASS {width}px')
   except Exception:
    print('FAILED at',page.url);print((await page.locator('body').aria_snapshot())[-3000:]);print(errors[:5],calls);raise
   finally:await context.close()
  await browser.close()
asyncio.run(main())
