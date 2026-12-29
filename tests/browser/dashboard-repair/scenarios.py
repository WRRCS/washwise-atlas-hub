import asyncio,json
from pathlib import Path
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
OUT=Path(__file__).parent
MONITOR=Path(OUT/'monitor-url.txt').read_text().strip()
TIME='2026-12-29T08:00:00Z'
BASE=dict(employee_id='fictional-cleaner',name='Fictional cleaner',appointments=1,pending=2,failed=1,review=0,oldest_date=TIME,last_report=TIME,bytes=None,jobs=[dict(job_id='fictional-job',label='Fictional home',date=TIME,status='completed',pending=2,failed=1,review=0,last_report=TIME)],last_success_at=None,last_attempt_at=None,last_error=None,retry_attempts=0,compression='unknown',compression_reason=None,server_uploaded=0,server_last_upload=None,alerts=[])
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
 root=enc({'result':value,'error':None,'context':{}})
 root['p']['v'][1]={'t':2,'s':1}
 root['p']['v'][2]['t']=11
 return json.dumps(root)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  context=await signed_in_context(browser,viewport={'width':1280,'height':1800})
  page=await context.new_page(); errors=[]; console=[]; activity_url=[None]
  page.on('pageerror',lambda e:errors.append(str(e)))
  page.on('console',lambda m:m.type=='error' and console.append(m.text))
  async def record(r):
   if '_serverFn' in r.url:
    try:
     text=await r.text()
     if 'action_type' in text and 'description' in text:activity_url[0]=r.url
    except Exception:pass
  page.on('response',record)
  try:
   await page.goto('http://localhost:8080/dashboard',wait_until='domcontentloaded')
   await expect(page.get_by_role('heading',name='Recent Activity',exact=True)).to_be_visible()
   await expect(page.get_by_text('Loading photo upload reports…',exact=True)).to_have_count(0)
   for width in [1280,390]:
    await page.set_viewport_size({'width':width,'height':1800 if width==1280 else 844})
    for name,report in [('legacy',{'employees':[BASE]}),('null-history',{'employees':[{**BASE,'reminders':None,'push_available':True}]}),('no-push',{'employees':[{**BASE,'reminders':[],'push_available':False}]}),('missing',{}),('malformed',{'employees':[{**BASE,'pending':None}]}),('empty',{'employees':[]})]:
     async def serve(route,request,report=report):await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire(report))
     await context.route(MONITOR,serve)
     await page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('atlas-offline-cache:')).forEach(k => localStorage.removeItem(k))")
     await page.reload(wait_until='domcontentloaded')
     await expect(page.get_by_role('heading',name='Dashboard',exact=True)).to_be_visible()
     await expect(page.get_by_text('Loading photo upload reports…',exact=True)).to_have_count(0)
     await expect(page.get_by_role('heading',name='Recent Activity',exact=True)).to_be_visible()
     if name in ['legacy','null-history','no-push']:
      await expect(page.get_by_role('button',name='Remind All (0 eligible)',exact=True)).to_be_disabled()
      await expect(page.get_by_role('button',name='Send Reminder',exact=True)).to_be_disabled()
      await expect(page.get_by_text('2 pending',exact=False).filter(visible=True)).to_have_count(1)
      if name=='legacy':await expect(page.get_by_text('Reminder history unavailable — refresh required before sending',exact=True)).to_be_visible()
      await page.get_by_role('button',name='Fictional cleaner',exact=False).click()
      await expect(page.get_by_text('Photo shrinking:',exact=False)).to_be_visible()
     elif name=='empty':await expect(page.get_by_role('region',name='Photo Uploads Needing Attention',exact=True)).to_have_count(0)
     else:
      await expect(page.get_by_text('Some photo upload information is unavailable.',exact=False)).to_be_visible()
      await expect(page.get_by_text('Count unavailable',exact=True)).to_be_visible()
     assert not errors,errors
     await page.screenshot(path=str(OUT/f'{name}-{width}.png'))
     print(f'PASS {name} report, {width}px; other dashboard sections visible')
     await context.unroute(MONITOR,serve)
   # Force one activity record to fail during render; its boundary must retain every other section.
   assert activity_url[0], 'Activity endpoint was not captured'
   async def bad_activity(route):
    await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire([dict(id='fictional-activity',action_type='job_created',description='Fictional invalid activity',created_at='not-a-date')]))
   await context.close()
   context=await signed_in_context(browser,viewport={'width':390,'height':844})
   page=await context.new_page()
   await context.route(activity_url[0],bad_activity)
   await page.goto('http://localhost:8080/dashboard',wait_until='domcontentloaded')
   await expect(page.get_by_text('This section could not load. Other dashboard sections are still available.',exact=True)).to_be_visible()
   await expect(page.get_by_role('heading',name="Today's jobs",exact=False)).to_be_visible()
   await expect(page.get_by_role('heading',name='Low Inventory Alerts',exact=True)).to_be_visible()
   await expect(page.get_by_role('heading',name='Money owed',exact=True)).to_be_visible()
   await page.screenshot(path=str(OUT/'isolated-failure.png'))
   print('PASS deliberately failing activity section stays isolated')
   await context.unroute(activity_url[0],bad_activity)
   await context.close()
   context=await signed_in_context(browser,viewport={'width':390,'height':844})
   page=await context.new_page()
   errors.clear();console.clear()
   page.on('pageerror',lambda e:errors.append(str(e)))
   page.on('console',lambda m:m.type=='error' and console.append(m.text))
   await page.goto('http://localhost:8080/dashboard',wait_until='domcontentloaded')
   await expect(page.get_by_role('heading',name='Recent Activity',exact=True)).to_be_visible()
   await expect(page.get_by_text('Loading photo upload reports…',exact=True)).to_have_count(0)
   await expect(page.get_by_text('This section could not load.',exact=False)).to_have_count(0)
   assert not errors,errors
   assert not console,console
   print('PASS restored real dashboard has no browser runtime or console errors')
  except Exception:
   print('FAILED at',page.url);print(await page.locator('body').aria_snapshot());await page.screenshot(path=str(OUT/'scenario-failure.png'));raise
  finally:await browser.close()
asyncio.run(main())
