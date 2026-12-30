import asyncio,json,re,base64,zlib,struct
from pathlib import Path
from urllib.request import urlopen
from playwright.async_api import async_playwright,expect
from lovable_playwright_defaults import signed_in_context
# Simulated only: every texting request is answered here with fictional data. Nothing is sent or saved.
OUT=Path(__file__).parent
MODULE=urlopen('http://localhost:8080/src/lib/sms.functions.ts').read().decode()
IDS=dict(re.findall(r'export const (\w+) = .*?createClientRpc\("([a-f0-9]+)"',MODULE))
for need in ['sendSms','retrySms','prepareSmsPictures','listClientPhotosForSms','getThread']: assert need in IDS,need
def png(w,h,rgb):
 raw=b''.join(b'\x00'+bytes(rgb)*w for _ in range(h))
 def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
 return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b'')
BIG=png(3200,2400,(40,120,200)); SMALL=png(40,30,(200,80,40))
(OUT/'big-a.png').write_bytes(BIG);(OUT/'big-b.png').write_bytes(png(2400,3200,(20,160,90)))
DATA='data:image/png;base64,'+base64.b64encode(SMALL).decode()
TIME='2026-12-30T06:00:00Z'
CLIENT='00000000-0000-4000-8000-000000000010'
CONV=[dict(key=CLIENT,client_id=CLIENT,client_name='Fictional client',counterparty_number='+12025550101',last_message='Fictional',last_message_at=TIME,last_direction='inbound',unread_count=0,sender_kind='client')]
def msg(i,direction,body,status,**extra):
 return dict(id=f'00000000-0000-4000-8000-0000000001{i:02d}',tenant_id='fictional',client_id=CLIENT,direction=direction,from_number='+12025550101',to_number='+12025550100',body=body,status=status,twilio_sid=None,sent_by=None,read_at=TIME,created_at=TIME,error_message=extra.get('error'),attachments=extra.get('attachments',[]),outgoing=extra.get('outgoing',[]))
def pic(n,i): return dict(id=f'00000000-0000-4000-8000-00000000{n:02d}{i:02d}',content_type='image/jpeg',media_index=i)
BASE=[msg(1,'inbound','Fictional incoming picture','received',attachments=[dict(pic(1,0),status='saved')]),
 msg(2,'outbound','Fictional delivered reply','delivered',outgoing=[pic(2,0)]),
 msg(3,'outbound','Fictional refused reply','failed',error='Fictional refusal reason'),
 msg(4,'outbound','Fictional unknown reply','unconfirmed')]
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
   page=await context.new_page();errors=[];calls=dict(send=[],retry=[],prepare=[],upload=[]);state=dict(sent=False,retried=False)
   page.on('pageerror',lambda e:errors.append(str(e)))
   page.on('console',lambda m:m.type=='error' and errors.append(m.text))
   async def stub(route):
    name=next((n for n,i in IDS.items() if i in route.request.url),None)
    if name=='listConversations':value=CONV
    elif name=='getThread':
     value=[dict(m) for m in BASE]
     if state['retried']:value[2]=dict(value[2],status='sent',error_message=None)
     if state['sent']:value.append(msg(5,'outbound','Fictional new picture message','sent',outgoing=[pic(5,0),pic(5,1)]))
    elif name=='getSmsAttachmentUrl':value={'url':DATA}
    elif name=='getOutgoingMmsSetting':value={'enabled':True,'can_manage':True,'changed_at':None,'changed_by_name':None}
    elif name=='getUnreadCount':value=0
    elif name=='markThreadRead':value={'ok':True}
    elif name=='prepareSmsPictures':
     calls['prepare'].append(route.request.post_data or '');value={'exists':False,'slots':[{'path':f'fictional/out/key/{i}.jpg','token':'fictional'} for i in range(2)]}
    elif name=='sendSms':calls['send'].append(route.request.post_data or '');state['sent']=True;value={'ok':True,'saved':True,'status':'sent'}
    elif name=='retrySms':calls['retry'].append(route.request.post_data or '');state['retried']=True;value={'ok':True,'saved':True,'status':'sent'}
    elif name=='listClientPhotosForSms':value=[dict(id=f'fictional-photo-{i}',photo_type='after',uploaded_at=TIME,thumb_url=DATA,send_url=DATA) for i in range(3)]
    else:await route.continue_();return
    await route.fulfill(status=200,headers={'content-type':'application/json','x-tss-serialized':'true'},body=wire(value))
   async def upload(route):
    body=route.request.post_data_buffer or b''
    calls['upload'].append(body)
    await route.fulfill(status=200,headers={'content-type':'application/json','access-control-allow-origin':'*'},body=json.dumps({'Key':'fictional'}))
   await context.route('**/_serverFn/**',stub)
   await context.route('**/storage/v1/object/upload/sign/**',upload)
   try:
    await page.goto('http://localhost:8080/messages',wait_until='domcontentloaded')
    await page.get_by_role('button',name=re.compile('Fictional client')).click()
    # incoming and outgoing pictures in one conversation, with statuses
    await expect(page.get_by_text('Fictional incoming picture',exact=True)).to_be_visible()
    await expect(page.get_by_text(re.compile(r'· Delivered$'))).to_be_visible()
    await expect(page.get_by_text(re.compile(r'· Failed$'))).to_be_visible()
    await expect(page.get_by_text('Fictional refusal reason',exact=True)).to_be_visible()
    await expect(page.get_by_text(re.compile(r'· Not confirmed$'))).to_be_visible()
    await expect(page.get_by_role('button',name='Check and retry',exact=True)).to_be_visible()
    bubbles=page.get_by_role('button',name='View attachment 1',exact=True)
    await expect(bubbles).to_have_count(2)
    await bubbles.nth(0).click(); await expect(page.get_by_role('img',name='Incoming attachment 1',exact=True)).to_be_visible()
    await bubbles.nth(1).click(); await expect(page.get_by_role('img',name='Sent picture 1',exact=True)).to_be_visible()
    # choose two large pictures, preview, remove one
    send=page.get_by_role('button',name='Send message',exact=True)
    await expect(send).to_be_disabled()
    await page.get_by_label('Add pictures').set_input_files([str(OUT/'big-a.png'),str(OUT/'big-b.png')])
    await expect(page.get_by_role('img',name='Picture 2 to send',exact=True)).to_be_visible()
    await page.get_by_role('button',name='Remove picture 2',exact=True).click()
    await expect(page.get_by_role('img',name='Picture 2 to send',exact=True)).to_have_count(0)
    # add one saved cleaning photo without downloading it
    await page.get_by_role('button',name='Cleaning photos',exact=True).click()
    dialog=page.get_by_role('dialog',name='Cleaning photos')
    await dialog.get_by_role('button',name=re.compile(r'^Cleaning photo 2,')).click()
    await dialog.get_by_role('button',name='Add 1 picture',exact=True).click()
    await expect(page.get_by_role('img',name='Picture 2 to send',exact=True)).to_be_visible()
    if width==390: await expect(page.get_by_text('Take photo',exact=True)).to_be_visible()
    await page.get_by_label('Message text').fill('Fictional new picture message')
    # confirmation names the recipient; Cancel sends nothing
    await send.click()
    confirm=page.get_by_role('alertdialog',name='Send this message?')
    await expect(confirm.get_by_text('Fictional client',exact=True)).to_be_visible()
    await expect(confirm.get_by_text('+12025550101')).to_be_visible()
    await expect(confirm.get_by_text('2 pictures will be sent with this message.',exact=True)).to_be_visible()
    await page.screenshot(path=str(OUT/f'confirm-{width}.png'))
    await confirm.get_by_role('button',name='Cancel',exact=True).click()
    await expect(confirm).to_have_count(0)
    assert not calls['send'] and not calls['upload'],'Cancel still sent'
    await send.click()
    await page.get_by_role('alertdialog',name='Send this message?').get_by_role('button',name='Send now',exact=True).click()
    await expect(page.get_by_role('button',name='View attachment 2',exact=True)).to_be_visible()
    await expect(page.get_by_label('Message text')).to_have_value('')
    await expect(page.get_by_role('img',name='Picture 1 to send',exact=True)).to_have_count(0)
    assert len(calls['send'])==1 and len(calls['prepare'])==1,calls
    assert 'media_count' in calls['send'][0] and 'send_key' in calls['send'][0]
    assert len(calls['upload'])==2,len(calls['upload'])
    for b in calls['upload']:
     assert b.find(b'\xff\xd8\xff')>=0,'not a JPEG'
     assert len(b)<470_000,f'picture not shrunk: {len(b)}'
    # safe retry from the conversation
    await page.get_by_role('button',name='Retry',exact=True).click()
    await expect(page.get_by_text('Fictional refusal reason',exact=True)).to_have_count(0)
    assert len(calls['retry'])==1
    await page.screenshot(path=str(OUT/f'thread-{width}.png'))
    cached=await page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('atlas-offline-cache:')).map(k => localStorage.getItem(k)).join('')")
    assert 'data:image/png' not in cached,'Private picture link was persisted'
    assert not errors,errors
    print(f'PASS {width}px: pictures in/out in one thread, statuses, preview/remove, cleaning photo, recipient confirmation, shrink to {max(len(b) for b in calls["upload"])//1000} KB max, one send, safe retry; all simulated')
   except Exception:
    print('FAILED at',page.url);print((await page.locator('body').aria_snapshot())[-3500:]);print(errors[:5]);raise
   finally:await context.close()
  await browser.close()
asyncio.run(main())
