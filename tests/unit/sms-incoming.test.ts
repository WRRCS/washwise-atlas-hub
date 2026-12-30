import { describe, it, expect, vi } from 'vitest';
import { getExpectedTwilioSignature } from 'twilio/lib/webhooks/webhooks';
import { handleIncomingSms, mediaResource, mediaBytesMatch, checkedMediaStream, SMS_MEDIA_LIMIT, type IncomingStore } from '../../src/lib/sms-incoming.server';

// Fictional values only. No live service calls or database rows.
const tenant='00000000-0000-4000-8000-000000000010';
const other='00000000-0000-4000-8000-000000000020';
const account=`AC${'1'.repeat(32)}`, sid=`MM${'2'.repeat(32)}`, media=`ME${'3'.repeat(32)}`;
const url=`https://example.invalid/api/public/twilio/sms/${tenant}/incoming`;
const token='fictional-test-only';
const resource=`https://api.twilio.com/2010-04-01/Accounts/${account}/Messages/${sid}/Media/${media}`;
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0,1]);
function harness() {
  const messages=new Map<string,string>(), attachments=new Map<number,string>(); let done=false;
  const store: IncomingStore={
    config: vi.fn(async t=>t===tenant?{enabled:true,account_sid:account,phone_number:'+12025550100',auth_token_secret_name:'TEST_TOKEN',connector_secret_name:'TEST_CONNECTOR'}:null),
    receive:vi.fn(async(t,input)=>{const key=`${t}:${input.MessageSid}`;if(!messages.has(key))messages.set(key,'message');return messages.get(key)!;}),
    complete:vi.fn(async()=>done), attachment:vi.fn(async(_t,_m,i)=>attachments.get(i)??null),
    saveAttachment:vi.fn(async(_t,_m,i,_type,status)=>{attachments.set(i,status);}),
    upload:vi.fn(async(_p,stream)=>{ const reader=stream.getReader();while(!(await reader.read()).done) {} }),
    finish:vi.fn(async()=>{done=true;}),
  };
  const fetcher=vi.fn(async()=>new Response(png,{headers:{'content-type':'image/png'}})) as unknown as typeof fetch;
  return {store,fetcher,messages,attachments};
}
function request(fields: Record<string,string>={}, options: {badSignature?:boolean,extra?:string}={}) {
  const values={AccountSid:account,MessageSid:sid,From:'+12025550101',To:'+12025550100',Body:'Fictional text',NumMedia:'0',...fields};
  const target=url+(options.extra??'');
  return new Request(target,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','x-twilio-signature':options.badSignature?'invalid':getExpectedTwilioSignature(token,target,values)},body:new URLSearchParams(values)});
}
const env={TEST_TOKEN:token,TEST_CONNECTOR:'fictional-connector',LOVABLE_API_KEY:'fictional-gateway'};
const picture={NumMedia:'1',MediaUrl0:resource,MediaContentType0:'image/png'};

describe('incoming business messaging preparation',()=>{
  it('saves an SMS once across delivery retries without fetching or sending anything',async()=>{
    const h=harness();expect((await handleIncomingSms(request(),tenant,h.store,env,h.fetcher)).status).toBe(200);
    expect((await handleIncomingSms(request(),tenant,h.store,env,h.fetcher)).status).toBe(200);
    expect(h.messages.size).toBe(1);expect(h.fetcher).not.toHaveBeenCalled();expect(h.store.finish).toHaveBeenCalledTimes(1);
  });
  it('streams a picture-only message to a tenant/message-specific private path',async()=>{
    const h=harness();expect((await handleIncomingSms(request({...picture,Body:''}),tenant,h.store,env,h.fetcher)).status).toBe(200);
    expect(h.attachments.get(0)).toBe('saved');expect(h.store.upload).toHaveBeenCalledWith(`${tenant}/message/0`,expect.any(ReadableStream),'image/png');
    expect(h.fetcher).toHaveBeenCalledWith(`https://connector-gateway.lovable.dev/twilio/Messages/${sid}/Media/${media}`,expect.objectContaining({redirect:'error'}));
  });
  it('saves text plus multiple supported attachments, then skips their re-download on retry',async()=>{
    const h=harness();const fields={...picture,NumMedia:'2',MediaUrl1:resource,MediaContentType1:'image/png'};
    await handleIncomingSms(request(fields),tenant,h.store,env,h.fetcher);await handleIncomingSms(request(fields),tenant,h.store,env,h.fetcher);
    expect(h.messages.size).toBe(1);expect(h.attachments.size).toBe(2);expect(h.fetcher).toHaveBeenCalledTimes(2);
  });
  it('preserves text and retries only failed attachments',async()=>{
    const h=harness();vi.mocked(h.fetcher).mockResolvedValueOnce(new Response('denied',{status:401}));
    expect((await handleIncomingSms(request(picture),tenant,h.store,env,h.fetcher)).status).toBe(503);
    expect(h.attachments.get(0)).toBe('failed');expect(h.store.finish).not.toHaveBeenCalled();
    expect((await handleIncomingSms(request(picture),tenant,h.store,env,h.fetcher)).status).toBe(200);
    expect(h.messages.size).toBe(1);expect(h.attachments.get(0)).toBe('saved');
  });
  it('reports unsupported attachments without downloading their URLs',async()=>{
    const h=harness();await handleIncomingSms(request({...picture,MediaContentType0:'image/svg+xml'}),tenant,h.store,env,h.fetcher);
    expect(h.attachments.get(0)).toBe('unsupported');expect(h.fetcher).not.toHaveBeenCalled();
  });
  it('rejects an invalid signature before saving a message or fetching media',async()=>{
    const h=harness();expect((await handleIncomingSms(request(picture,{badSignature:true}),tenant,h.store,env,h.fetcher)).status).toBe(403);
    expect(h.store.receive).not.toHaveBeenCalled();expect(h.fetcher).not.toHaveBeenCalled();
  });
  it('fails closed when the business-specific token is missing, regardless of a global token',async()=>{
    const h=harness();expect((await handleIncomingSms(request(),tenant,h.store,{TWILIO_AUTH_TOKEN:token},h.fetcher)).status).toBe(403);expect(h.store.receive).not.toHaveBeenCalled();
  });
  it('keeps unknown/unconfigured businesses disabled',async()=>{
    const h=harness();expect((await handleIncomingSms(request(),other,h.store,env,h.fetcher)).status).toBe(503);expect(h.store.receive).not.toHaveBeenCalled();
  });
  it.each([{AccountSid:`AC${'4'.repeat(32)}`},{To:'+12025550109'}])('does not store a signed message for a different account or number: %o',async(fields)=>{
    const h=harness();expect((await handleIncomingSms(request(fields),tenant,h.store,env,h.fetcher)).status).toBe(200);expect(h.store.receive).not.toHaveBeenCalled();
  });
  it('accepts additional provider parameters in official signature verification',async()=>{
    const h=harness();expect((await handleIncomingSms(request({FutureParameter:'accepted'}),tenant,h.store,env,h.fetcher)).status).toBe(200);
  });
  it('verifies the exact signed query string',async()=>{
    const h=harness();expect((await handleIncomingSms(request({}, {extra:'?source=mms'}),tenant,h.store,env,h.fetcher)).status).toBe(200);
  });
  it('does not complete a receipt when attachment access credentials are missing',async()=>{
    const h=harness();expect((await handleIncomingSms(request(picture),tenant,h.store,{TEST_TOKEN:token},h.fetcher)).status).toBe(503);expect(h.fetcher).not.toHaveBeenCalled();
  });
  it('refuses mismatched actual content even with a signed image content type',async()=>{
    const h=harness();vi.mocked(h.fetcher).mockResolvedValueOnce(new Response('<html>not a picture</html>',{headers:{'content-type':'image/png'}}));
    expect((await handleIncomingSms(request(picture),tenant,h.store,env,h.fetcher)).status).toBe(503);expect(h.store.upload).not.toHaveBeenCalled();
  });
  it('rejects more than ten attachments before storing',async()=>{
    const h=harness();expect((await handleIncomingSms(request({NumMedia:'11'}),tenant,h.store,env,h.fetcher)).status).toBe(400);expect(h.store.receive).not.toHaveBeenCalled();
  });
});
describe('private media resource and byte validation',()=>{
  it.each(['http://api.twilio.com','https://attacker.invalid','https://api.twilio.com.attacker.invalid','https://user:pass@api.twilio.com'])('refuses media URL host or credentials %s',base=>{
    expect(mediaResource(resource.replace('https://api.twilio.com',base),account,sid)).toBeNull();
  });
  it('binds media to the exact account and message and rejects query additions',()=>{
    expect(mediaResource(resource,account,sid)).not.toBeNull();expect(mediaResource(resource,`AC${'9'.repeat(32)}`,sid)).toBeNull();expect(mediaResource(resource,account,`SM${'9'.repeat(32)}`)).toBeNull();expect(mediaResource(resource+'?token=x',account,sid)).toBeNull();
  });
  it.each([['image/jpeg',new Uint8Array([255,216,255])],['image/png',png],['image/gif',new TextEncoder().encode('GIF89a')],['image/webp',new TextEncoder().encode('RIFF0000WEBP')],['application/pdf',new TextEncoder().encode('%PDF-1.4')]])('supports %s by actual bytes',(type,bytes)=>{expect(mediaBytesMatch(bytes,type)).toBe(true);expect(mediaBytesMatch(new Uint8Array([0]),type)).toBe(false);});
  it('caps declared file size',async()=>{
    await expect(checkedMediaStream(new Response(png,{headers:{'content-type':'image/png','content-length':String(SMS_MEDIA_LIMIT+1)}}),'image/png',{bytes:0})).rejects.toThrow('Media too large');
  });
  it('caps streams with no declared size',async()=>{
    const stream=new ReadableStream<Uint8Array>({start(c){c.enqueue(png);c.enqueue(new Uint8Array(SMS_MEDIA_LIMIT));c.close();}});
    const checked=await checkedMediaStream(new Response(stream,{headers:{'content-type':'image/png'}}),'image/png',{bytes:0});const reader=checked.getReader();await reader.read();await expect(reader.read()).rejects.toThrow('Media too large');
  });
  it('checks a signature split into small network chunks',async()=>{
    const stream=new ReadableStream<Uint8Array>({start(c){for(const b of png)c.enqueue(new Uint8Array([b]));c.close();}});
    const checked=await checkedMediaStream(new Response(stream,{headers:{'content-type':'image/png'}}),'image/png',{bytes:0});const reader=checked.getReader();let size=0;for(;;){const p=await reader.read();if(p.done)break;size+=p.value.length;}expect(size).toBe(png.length);
  });
});
