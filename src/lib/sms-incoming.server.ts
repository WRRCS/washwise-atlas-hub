import { z } from 'zod';
import { verifyTwilioSignature } from './twilio-signature.server';

export const SMS_MEDIA_LIMIT = 5 * 1024 * 1024;
export const SMS_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'];
const inputSchema = z.object({
  AccountSid: z.string().regex(/^AC[0-9a-fA-F]{32}$/),
  MessageSid: z.string().regex(/^(SM|MM)[0-9a-fA-F]{32}$/),
  From: z.string().regex(/^\+[0-9]{7,15}$/), To: z.string().regex(/^\+[0-9]{7,15}$/),
  Body: z.string().max(16000).default(''),
  NumMedia: z.coerce.number().int().min(0).max(10).default(0),
});
export type IncomingConfig = { enabled: boolean; account_sid: string; phone_number: string; auth_token_secret_name: string; connector_secret_name: string };
export type IncomingStore = {
  config(tenant: string): Promise<IncomingConfig | null>;
  receive(tenant: string, input: z.infer<typeof inputSchema>): Promise<string>;
  complete(tenant: string, sid: string): Promise<boolean>;
  attachment(tenant: string, message: string, index: number): Promise<string | null>;
  saveAttachment(tenant: string, message: string, index: number, type: string, status: string, path: string | null): Promise<void>;
  upload(path: string, stream: ReadableStream<Uint8Array>, type: string): Promise<void>;
  finish(tenant: string, sid: string): Promise<void>;
};
const twiml = () => new Response('<Response/>', { headers: { 'Content-Type': 'text/xml; charset=utf-8' } });

// Never fetch the supplied URL. Extract only a resource bound to the verified account and message.
export function mediaResource(raw: string, account: string, message: string): string | null {
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/^\/2010-04-01\/Accounts\/(AC[0-9a-fA-F]{32})\/Messages\/((?:SM|MM)[0-9a-fA-F]{32})\/Media\/(ME[0-9a-fA-F]{32})$/);
    if (url.protocol !== 'https:' || url.hostname !== 'api.twilio.com' || url.port || url.username || url.password || url.search || url.hash || !match || match[1] !== account || match[2] !== message) return null;
    return `/Messages/${message}/Media/${match[3]}`;
  } catch { return null; }
}
export function mediaBytesMatch(bytes: Uint8Array, type: string): boolean {
  const ascii = (start: number, count: number) => String.fromCharCode(...bytes.slice(start, start + count));
  if (type === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === 'image/png') return bytes.slice(0,8).join(',') === '137,80,78,71,13,10,26,10';
  if (type === 'image/gif') return ['GIF87a','GIF89a'].includes(ascii(0,6));
  if (type === 'image/webp') return ascii(0,4) === 'RIFF' && ascii(8,4) === 'WEBP';
  if (type === 'application/pdf') return ascii(0,5) === '%PDF-';
  return false;
}

// Validate a small prefix, then stream into private storage with a shared per-message byte cap.
export async function checkedMediaStream(response: Response, type: string, budget: { bytes: number }): Promise<ReadableStream<Uint8Array>> {
  const headerType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (headerType !== type || !response.body) throw new Error('Invalid media response');
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > SMS_MEDIA_LIMIT - budget.bytes) throw new Error('Media too large');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < 12) {
      const part = await reader.read();
      if (part.done) break;
      chunks.push(part.value); size += part.value.byteLength;
      budget.bytes += part.value.byteLength;
      if (budget.bytes > SMS_MEDIA_LIMIT) throw new Error('Media too large');
    }
    const prefix = new Uint8Array(Math.min(size,12)); let offset=0;
    for (const chunk of chunks) { const piece=chunk.slice(0,12-offset); prefix.set(piece,offset); offset+=piece.length; if(offset===12)break; }
    if (!mediaBytesMatch(prefix,type)) throw new Error('Media type mismatch');
  } catch (e) { await reader.cancel(); throw e; }
  return new ReadableStream({
    async pull(controller) {
      const initial = chunks.shift();
      if (initial) { controller.enqueue(initial); return; }
      try {
        const part=await reader.read();
        if(part.done) { controller.close(); return; }
        budget.bytes+=part.value.byteLength;
        if(budget.bytes>SMS_MEDIA_LIMIT) throw new Error('Media too large');
        controller.enqueue(part.value);
      } catch(e) { await reader.cancel(); controller.error(e); }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

export async function handleIncomingSms(request: Request, tenant: string, store: IncomingStore, env: Record<string,string | undefined>, fetcher: typeof fetch = fetch): Promise<Response> {
  if (!z.string().uuid().safeParse(tenant).success) return new Response('Not found',{status:404});
  try {
    const cfg=await store.config(tenant);
    if (!cfg?.enabled) return new Response('Incoming messaging is disabled',{status:503});
    if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return new Response('Invalid form',{status:400});
    const text=await request.text();
    if(text.length>65536) return new Response('Form too large',{status:413});
    const values=new URLSearchParams(text), form=new FormData();
    values.forEach((v,k)=>form.append(k,v));
    if(!env[cfg.auth_token_secret_name] || !verifyTwilioSignature(request,form,env[cfg.auth_token_secret_name])) return new Response('Invalid signature',{status:403});
    const parsed=inputSchema.safeParse(Object.fromEntries(values));
    if(!parsed.success) return new Response('Invalid message',{status:400});
    const input=parsed.data;
    if(input.AccountSid!==cfg.account_sid || input.To!==cfg.phone_number) return twiml();
    const message=await store.receive(tenant,input);
    if(await store.complete(tenant,input.MessageSid)) return twiml();
    const budget={bytes:0};
    let failed=false;
    for(let index=0;index<input.NumMedia;index++) {
      const saved=await store.attachment(tenant,message,index);
      if(saved==='saved'||saved==='unsupported') continue;
      const type=(values.get(`MediaContentType${index}`)??'').toLowerCase();
      const resource=mediaResource(values.get(`MediaUrl${index}`)??'',input.AccountSid,input.MessageSid);
      if(!resource||!SMS_MEDIA_TYPES.includes(type)) {
        await store.saveAttachment(tenant,message,index,type,'unsupported',null); continue;
      }
      try {
        const connector=env[cfg.connector_secret_name], key=env['LOVABLE_API_KEY'];
        if(!connector||!key) throw new Error('Media access not configured');
        const response=await fetcher(`https://connector-gateway.lovable.dev/twilio${resource}`,{
          headers:{Authorization:`Bearer ${key}`,'X-Connection-Api-Key':connector}, redirect:'error', signal:AbortSignal.timeout(15000),
        });
        if(!response.ok) { await response.body?.cancel(); throw new Error('Media download failed'); }
        const stream=await checkedMediaStream(response,type,budget);
        const path=`${tenant}/${message}/${index}`;
        await store.upload(path,stream,type);
        await store.saveAttachment(tenant,message,index,type,'saved',path);
      } catch {
        failed=true;
        await store.saveAttachment(tenant,message,index,type,'failed',null);
      }
    }
    if(failed) return new Response('Attachment processing incomplete',{status:503});
    await store.finish(tenant,input.MessageSid);
    // Notification status is held in the receipt. No email, SMS, push or queue call here.
    return twiml();
  } catch { return new Response('Unable to save incoming message',{status:503}); }
}

export async function incomingSmsStore(): Promise<IncomingStore> {
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const check = (error: unknown) => { if(error) throw new Error('Incoming storage failed'); };
  return {
    async config(tenant) { const {data,error}=await db.from('sms_incoming_config').select('*').eq('tenant_id',tenant).maybeSingle(); check(error); return data; },
    async receive(tenant,input) { const {data,error}=await db.rpc('receive_sms_once',{_tenant:tenant,_sid:input.MessageSid,_from:input.From,_to:input.To,_body:input.Body,_media_count:input.NumMedia}); check(error); if(!data)throw new Error('Message not saved'); return data; },
    async complete(tenant,sid) { const {data,error}=await db.from('sms_incoming_receipts').select('complete').eq('tenant_id',tenant).eq('twilio_sid',sid).single(); check(error); return !!data?.complete; },
    async attachment(tenant,message,index) { const {data,error}=await db.from('sms_attachments').select('status').eq('tenant_id',tenant).eq('message_id',message).eq('media_index',index).maybeSingle();check(error);return data?.status??null; },
    async saveAttachment(tenant,message,index,type,status,path) { const {error}=await db.from('sms_attachments').upsert({tenant_id:tenant,message_id:message,media_index:index,content_type:type,status,storage_path:path},{onConflict:'message_id,media_index'});check(error); },
    async upload(path,stream,type) { const {error}=await db.storage.from('sms-attachments').upload(path,stream,{contentType:type,upsert:true,duplex:'half'} as any);check(error); },
    async finish(tenant,sid) { const {error}=await db.from('sms_incoming_receipts').update({complete:true}).eq('tenant_id',tenant).eq('twilio_sid',sid);check(error); },
  };
}
