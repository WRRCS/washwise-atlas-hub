import { createRoot } from 'react-dom/client';
import { PhotoAssistanceProvider, PhotoCameraIndicator } from '../../../src/components/photo-assistance';
import { photoUploadQueue } from '../../../src/lib/photo-upload-queue';
import { saveOutboxItem, deleteOutboxItems } from '../../../src/lib/photo-outbox';
import { PHOTO_ASSIST_EVENT } from '../../../src/lib/photo-reminder';
const viewer='fictional-phase3-cleaner';
const w=window as any;
const root=document.createElement('div'); root.id='photo-phase3-root'; document.body.append(root);
let held: {id:string;resolve:(id:string)=>void;reject:(e:Error)=>void}[]=[];
let sent=0; let ids:string[]=[];
const paint=()=>createRoot(root).render(<PhotoAssistanceProvider userId={viewer}><header className="fixed right-4 top-4 z-40 flex h-8 items-center gap-3 bg-background"><PhotoCameraIndicator/><span>Fictional cleaner</span></header></PhotoAssistanceProvider>);
w.phase3={
 mount: paint,
 async seed(n:number){ids=Array.from({length:n},(_,i)=>`fixture-photo-${i}`);for(const id of ids) await saveOutboxItem({id,scope:`${viewer}:fixture-job`,viewerId:viewer,file:new Blob(['fictional']),meta:{},createdAt:Date.now()});
 const q=photoUploadQueue(`${viewer}:fixture-job`,{upload:async item=>new Promise<string>((resolve,reject)=>held.push({id:item.id,resolve,reject})),storage:{save:async()=>{},drop:async id=>deleteOutboxItems([id])}});q.addStored(ids);return n;},
 fail(){held.splice(0).forEach(x=>x.reject(new Error('simulated connection loss')));},
 retryCount:()=>sent,
 finish(){held.splice(0).forEach(x=>x.resolve(x.id));},
 clockAck(){window.dispatchEvent(new CustomEvent(PHOTO_ASSIST_EVENT,{detail:{userId:viewer,clockOut:true}}));},
 async clear(){await deleteOutboxItems(ids);},
};
import { onSendAllPhotos } from '../../../src/lib/photo-send-all';
onSendAllPhotos(()=>sent++);
