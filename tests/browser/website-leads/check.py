import asyncio,json,re
from pathlib import Path
from urllib.request import urlopen
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
OUT=Path(__file__).parent
MODULE=urlopen('http://localhost:8080/src/lib/leads.functions.ts').read().decode()
IDS=dict(re.findall(r'export const (\w+) = .*?createClientRpc\("([a-f0-9]+)"',MODULE))
LEAD='00000000-0000-4000-8000-000000000010'
CLIENT='00000000-0000-4000-8000-000000000011'
TIME='2026-12-30T07:30:00Z'
BASE=dict(id=LEAD,client_id=None,source='website',status='new',assigned_to=None,assigned_to_name=None,service_interest='Deep clean',notes='Fictional complete customer notes\n'+('long note '*500),last_contacted_at=None,created_at=TIME,submitted_at=TIME,name='Fictional Website Person',email='fiction@example.com',phone='+12025550180',client_name='Fictional Website Person',client_email='fiction@example.com',client_phone='+12025550180',needs_reply=True)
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
   page=await context.new_page();errors=[];updates=[];conversions=[];status='new'
   page.on('pageerror',lambda e:errors.append(str(e)))
   page.on('console',lambda m:m.type=='error' and errors.append(m.text))
   page.on('response',lambda r:r.status>=400 and '_serverFn' in r.url and errors.append(f'HTTP {r.status}'))
   async def stub(route):
    nonlocal status
    name=next((n for n,i in IDS.items() if i in route.request.url),None)
    if name=='listLeads':value=[dict(BASE,status=status)]
    elif name=='getLead':value=dict(BASE,status=status,tenant_id='fictional',updated_at=TIME,payload={'custom_field':'preserved'},client=None,city='Fictional City',cleaning_frequency='Monthly',property_size='2450 sq ft',requested_service_date='2027-01-20',timezone='America/Los_Angeles',matches=[dict(id=CLIENT,name='Fictional existing customer',matched_email=True,matched_phone=True)])
    elif name=='countNewWebsiteLeads':value=1
    elif name=='updateLeadStatus':updates.append(route.request.post_data);status='estimate_sent';value={'ok':True}
    elif name=='convertLeadToClient':conversions.append(route.request.post_data);value={'ok':True,'client_id':None}
    elif name=='countNewLeads':value=1
    elif name=='listNeedsReply':value=[]
    else:await route.continue_();return
    await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire(value))
   await context.route('**/_serverFn/**',stub)
   try:
    await page.goto('http://localhost:8080/dashboard',wait_until='domcontentloaded')
    indicator=page.get_by_role('link',name=re.compile('New Website Leads'))
    await expect(indicator).to_contain_text('1')
    await indicator.click()
    await expect(page.get_by_role('heading',name='Leads',exact=True)).to_be_visible()
    await expect(page.get_by_label('Lead source')).to_have_value('website')
    row=page.get_by_role('row').filter(has_text='Fictional Website Person')
    await expect(row).to_contain_text('fiction@example.com')
    await expect(row).to_contain_text('+12025550180')
    await expect(row).to_contain_text('Dec 29, 2026')
    await page.screenshot(path=str(OUT/f'list-{width}.png'))
    await row.click()
    await expect(page.get_by_role('heading',name='Fictional Website Person',exact=True)).to_be_visible()
    await expect(page.get_by_text('Fictional City',exact=False)).to_be_visible()
    await expect(page.get_by_text('2450 sq ft',exact=False)).to_be_visible()
    await expect(page.get_by_text('2027-01-20',exact=False)).to_be_visible()
    await expect(page.get_by_role('heading',name='Potential existing customers',exact=True)).to_be_visible()
    await expect(page.get_by_role('button',name='Follow-Up Needed',exact=True)).to_be_visible()
    await page.get_by_role('button',name='Estimate Sent',exact=True).click()
    await expect(page.get_by_role('button',name='Estimate Sent',exact=True)).to_be_disabled()
    await expect(page.get_by_text('Fictional complete customer notes',exact=False)).to_be_visible()
    await page.screenshot(path=str(OUT/f'detail-{width}.png'))
    page.once('dialog',lambda dialog:dialog.dismiss())
    await page.get_by_role('button',name='Convert to Customer',exact=True).click()
    assert len(conversions)==0,'Cancel must not convert'
    page.once('dialog',lambda dialog:dialog.accept())
    await page.get_by_role('button',name='Convert to Customer',exact=True).click()
    await expect(page.get_by_text('Converted to client',exact=True)).to_be_visible()
    assert len(conversions)==1 and len(updates)==1
    assert not errors,errors
    print(f'PASS {width}: dashboard link, contact fields, Pacific time, match review, pipeline and confirmed conversion; no real writes')
   except Exception:
    print('FAILED at',page.url);print(await page.locator('body').aria_snapshot());await page.screenshot(path=str(OUT/'failure.png'));raise
   finally:await context.close()
  await browser.close()
asyncio.run(main())
