import { shrinkPhoto } from './local-photo-thumb';
export function validCapturedImage(file:{size:number;type:string}) { return file.size>0 && file.size<=200*1024*1024 && (!file.type || file.type.startsWith('image/')); }
/** Validate decode using the existing serialized, memory-bounded image processor. */
export async function validateCapturedPhoto(file:Blob) {
 if(!validCapturedImage(file))throw Object.assign(new Error('Photo capture failed. Please retake the photo.'),{permanent:true});
 if(typeof document==='undefined')return;
 const preview=await shrinkPhoto(file,32,0.6);
 if(!preview?.size)throw Object.assign(new Error('This image could not be decoded. The original is kept on this device; retake or replace it.'),{permanent:true});
}

/** Undefined identifies a legacy queue entry; new entries must retain their captured identity. */
export function capturedPhotoIdentityMatches(captured:string|null|undefined,current:string|null){return captured===undefined||captured===current;}
