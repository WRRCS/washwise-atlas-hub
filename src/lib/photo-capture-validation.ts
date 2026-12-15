export function validCapturedImage(file:{size:number;type:string}) { return file.size>0 && file.size<=200*1024*1024 && (!file.type || file.type.startsWith('image/')); }
/**
 * Rejects only captures that are plainly not a photo (empty, oversized, wrong type).
 * It must not test-decode: browsers that can't open a format (e.g. HEIC) still upload the
 * original as-is, and the server verifies the image when it is registered.
 */
export async function validateCapturedPhoto(file:Blob) {
 if(!validCapturedImage(file))throw Object.assign(new Error('Photo capture failed. Please retake the photo.'),{permanent:true});
}

/** Undefined identifies a legacy queue entry; new entries must retain their captured identity. */
export function capturedPhotoIdentityMatches(captured:string|null|undefined,current:string|null){return captured===undefined||captured===current;}
