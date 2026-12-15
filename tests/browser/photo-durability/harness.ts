import { UploadQueue } from '../../../src/lib/photo-upload-queue';
import { saveOutboxItem,loadViewerOutbox,deleteOutboxItems,outboxScope } from '../../../src/lib/photo-outbox';
const w=window as any;
w.photoHarness={
 async capture(){
  const canvas=document.createElement('canvas');canvas.width=32;canvas.height=24;canvas.getContext('2d')!.fillRect(0,0,32,24);
  const blob=await new Promise<Blob>(r=>canvas.toBlob(b=>r(b!),'image/jpeg'));
  for(const viewer of ['test-cleaner-a','test-cleaner-b'])for(let i=0;i<(viewer.endsWith('a')?75:25);i++)await saveOutboxItem({id:`${viewer}-${i}`,viewerId:viewer,scope:outboxScope(viewer,viewer.endsWith('a')?'test-job-a':'test-job-b'),file:blob,meta:{employee_id:viewer,assignment_id:`${viewer}-assignment`,property_id:'test-property',photo_type:i%2?'before':'after',taken_at:'2026-12-14T18:00:00Z'},createdAt:Date.now()-8*86400000});
  return [(await loadViewerOutbox('test-cleaner-a')).length,(await loadViewerOutbox('test-cleaner-b')).length];
 },
 async restore(){return [(await loadViewerOutbox('test-cleaner-a')).length,(await loadViewerOutbox('test-cleaner-b')).length];},
 async send(){
  const retained=await loadViewerOutbox('test-cleaner-a');let signal=false;const received=new Map();
  const queue=new UploadQueue({upload:async(item:any)=>{if(!signal)throw new Error('simulated connection interruption');if(item.meta.employee_id!=='test-cleaner-a'||item.meta.assignment_id!=='test-cleaner-a-assignment')throw new Error('wrong identity');received.set(item.id,item.meta);return item.id;},storage:{save:async()=>{},drop:async(id:string)=>deleteOutboxItems([id])}},2);
  const entries=retained.map(r=>({id:r.id,file:r.file,meta:r.meta}));queue.add(entries,{stored:true});queue.add(entries,{stored:true});
  await new Promise(r=>setTimeout(r,0));const failed=queue.getItems().filter(i=>i.status==='failed').length;signal=true;queue.resume();
  for(let i=0;i<20&&queue.busy;i++)await new Promise(r=>setTimeout(r,0));
  const remaining=(await loadViewerOutbox('test-cleaner-a')).length;const b=(await loadViewerOutbox('test-cleaner-b')).length;
  await deleteOutboxItems((await loadViewerOutbox('test-cleaner-b')).map(r=>r.id));
  return {failed,sent:received.size,remaining,otherCleanerRetained:b,categories:[...new Set([...received.values()].map((m:any)=>m.photo_type))]};
 }
};
