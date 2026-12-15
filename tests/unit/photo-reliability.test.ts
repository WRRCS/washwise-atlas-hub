import { validCapturedImage,validateCapturedPhoto,capturedPhotoIdentityMatches } from '../../src/lib/photo-capture-validation';
import { describe,it,expect,vi } from 'vitest';
import { UploadQueue,photoRetryDelay,photoUploadQueue,disposeAllPhotoQueues,getPhotoQueues } from '../../src/lib/photo-upload-queue';
import { reuseSignedUrls } from '../../src/lib/photo-url-reuse';
import { shouldAlertUnresolvedPhotos,turnoNeedsReview } from '../../src/lib/photo-sync';
const tick=()=>new Promise(r=>setTimeout(r,0));
describe('durable photo reliability',()=>{
 it('rejects a retry under a changed assignment or property without changing the original metadata',()=>{expect(capturedPhotoIdentityMatches('assignment-a','assignment-a')).toBe(true);expect(capturedPhotoIdentityMatches('assignment-a','assignment-b')).toBe(false);expect(capturedPhotoIdentityMatches('property-a','property-b')).toBe(false);expect(capturedPhotoIdentityMatches(undefined,'legacy')).toBe(true);});
 it('rejects empty, oversized and nonimage captures',()=>{expect(validCapturedImage({size:0,type:'image/jpeg'})).toBe(false);expect(validCapturedImage({size:201*1024*1024,type:'image/jpeg'})).toBe(false);expect(validCapturedImage({size:10,type:'text/html'})).toBe(false);expect(validCapturedImage({size:100,type:'image/jpeg'})).toBe(true);});
 it('never uploads before the phone copy commits',async()=>{
  let commit!:()=>void;const writing=new Promise<void>(r=>{commit=r;});const upload=vi.fn(async()=> 'saved');
  const q=new UploadQueue({upload,storage:{save:()=>writing,drop:async()=>{}}});q.add([{id:'shot',file:new Blob(['image']),meta:{}}]);await tick();expect(upload).not.toHaveBeenCalled();expect(q.getItems()[0]?.status).toBe('storing');commit();await tick();expect(upload).toHaveBeenCalledOnce();expect(q.getItems()[0]?.status).toBe('saved');
 });
 it('does not claim a quota-failed local write is saved or upload it',async()=>{
  const upload=vi.fn(async()=> 'saved');const q=new UploadQueue({upload,storage:{save:async()=>{throw new Error('quota');},drop:async()=>{}}});q.add([{id:'shot',file:new Blob(['image']),meta:{}}]);await tick();expect(upload).not.toHaveBeenCalled();expect(q.getItems()[0]?.locallyStored).toBe(false);expect(q.getItems()[0]?.status).toBe('failed');
 });
 it('uses progressive bounded retries and periodic checks do not hammer failed uploads',async()=>{
  expect([1,2,3,20].map(photoRetryDelay)).toEqual([5000,10000,20000,300000]);let attempts=0;const q=new UploadQueue({upload:async()=>{attempts++;throw new Error('network');}});q.add([{id:'shot',file:new Blob(['image']),meta:{}}]);await tick();q.resume(false);await tick();expect(attempts).toBe(1);q.resume(true);await tick();expect(attempts).toBe(2);
 });
 it('retains 75 unique shots through a failed network and retry, with exact identities',async()=>{
  let signal=false;const retained=new Map<string,unknown>();const sent=new Map<string,unknown>();const q=new UploadQueue({upload:async i=>{if(!signal)throw new Error('offline');sent.set(i.id,i.meta);return i.id;},storage:{save:async i=>{retained.set(i.id,i.meta);},drop:async id=>{retained.delete(id);}}},2);
  const entries=Array.from({length:75},(_,i)=>({id:`photo-${i}`,file:new Blob(['image']),meta:{employee_id:'cleaner-a',job_id:'job-a',assignment_id:'assignment-a',property_id:'property-a',photo_type:i%2?'before':'after',taken_at:'2026-12-14T18:00:00Z'}}));q.add(entries);q.add(entries);for(let i=0;i<5;i++)await tick();expect(retained.size).toBe(75);expect(q.getItems()).toHaveLength(75);signal=true;q.resume();for(let i=0;i<10;i++)await tick();expect(sent.size).toBe(75);expect(retained.size).toBe(0);expect([...sent.values()]).toEqual(entries.map(e=>e.meta));expect(q.getItems().every(i=>i.status==='saved')).toBe(true);
 });
 it('clears in-memory originals on account change and does not restart them',async()=>{
  disposeAllPhotoQueues();const q=photoUploadQueue('cleaner-a:job-a',{upload:async()=>{throw new Error('offline');}});q.add([{id:'photo',file:new Blob(['private-image']),meta:{}}]);await tick();disposeAllPhotoQueues();expect(q.getItems()).toEqual([]);expect(getPhotoQueues()).toEqual([]);q.resume();expect(q.getItems()).toEqual([]);
 });
 it('evicts a URL when the current signing request failed',()=>{
  const cache=new Map();reuseSignedUrls([{id:'p',storage_path:'path',url:'old',thumb_url:'thumb'}],cache,0);expect(reuseSignedUrls([{id:'p',storage_path:'path',url:null,thumb_url:null}],cache,1000)[0]?.url).toBeNull();expect(cache.size).toBe(0);
 });
});
describe('admin photo review rules',()=>{
 it('alerts only when completion is at least thirty minutes old and photos remain unresolved',()=>{
  const now=Date.parse('2026-12-15T00:00:00Z');expect(shouldAlertUnresolvedPhotos('2026-12-14T23:30:00Z',['p'],[],now)).toBe(true);expect(shouldAlertUnresolvedPhotos('2026-12-14T23:31:00Z',['p'],[],now)).toBe(false);expect(shouldAlertUnresolvedPhotos(null,['p'],[],now)).toBe(false);expect(shouldAlertUnresolvedPhotos('2026-12-14T23:00:00Z',[],[],now)).toBe(false);
 });
 it('new images require manual Turno review without clearing the previous confirmation',()=>{
  expect(turnoNeedsReview(null,[],['one'])).toBe(true);expect(turnoNeedsReview('confirmed',['one'],['one'])).toBe(false);expect(turnoNeedsReview('confirmed',['one'],['one','two'])).toBe(true);
 });
 it('sends photos the browser cannot open (e.g. HEIC) instead of failing them for good',async()=>{
  const g=globalThis as any;const had='document' in g;const prev=g.document;
  g.document={createElement:()=>{throw new Error('must not decode');}};
  try{await expect(validateCapturedPhoto(new Blob(['not-decodable'],{type:'image/heic'}))).resolves.toBeUndefined();
   await expect(validateCapturedPhoto(new Blob([],{type:'image/heic'}))).rejects.toMatchObject({permanent:true});}
  finally{if(had)g.document=prev;else delete g.document;}
 });
});
