/**
 * One background sender for every cleaner photo, wherever it was taken
 * (appointment Photos tab or the Leaving screen). Photos are kept on the phone
 * until the server has them and resend themselves when signal returns.
 */
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { translateNow as t } from "@/lib/i18n";
import { StorageClient } from "@supabase/storage-js";
import { photoNeedsOfficeReview, validateCapturedPhoto } from "@/lib/photo-capture-validation";
import { stallGuardedFetch, UploadStalledError, withTimeout } from "@/lib/photo-transfer";
import { compressPhotoForUpload } from "@/lib/photo-compress";
import { isConnectionTrouble, isRecentPhotoScope, markRecentPhotoScope, notePhotoProgress, notePhotoUpload, noteScopeAttempt, noteScopeTransfer, noteScopeError, noteScopeSuccess, noteSentBytes, photoErrorCode } from "@/lib/photo-pace";
import { photoUploadQueue, withPhotoUploadSlot, type UploadQueue } from "@/lib/photo-upload-queue";
import { deleteOutboxItems, loadOutboxItem, outboxScope, saveOutboxItem } from "@/lib/photo-outbox";
import { createJobPhotoUploadUrl, finishPhotoUploadBatch, registerJobPhoto, type PhotoType } from "@/lib/photos.functions";

export type JobPhotoMeta = {
  photo_type: PhotoType;
  taken_at: string;
  caption?: string;
  /** Taken on the Leaving screen: also attached to the "cleaning is complete" draft. */
  leaving?: boolean;
  assignment_id?: string | null;
  property_id?: string | null;
};

const savedListeners = new Set<(jobId: string) => void>();
/** Lets the app refresh photo lists when a background photo is saved. */
export function onJobPhotoSaved(fn: (jobId: string) => void) {
  savedListeners.add(fn);
  return () => { savedListeners.delete(fn); };
}
const notifySaved = (jobId: string) => savedListeners.forEach((fn) => fn(jobId));

// Weak signal can fail the same photos over and over; one warning a minute is enough.
let lastFailureToast = 0;
function warnFailed(message: string) {
  const now = Date.now();
  if (now - lastFailureToast < 60_000) return;
  lastFailureToast = now;
  toast.error(`${t("Failed to save photo")}: ${t(message)}`);
}

const leavingSaved = new Set<string>();

const SIGN_IN_CHECK_MS = 20_000;
const SHRINK_MS = 120_000;
const PREPARE_MS = 45_000;
const CONFIRM_MS = 60_000;

/**
 * Sends the image file. Progress is watched, so the attempt is cancelled only when
 * no bytes move (see PHOTO_STALL_GUARD), never just for being slow.
 */
async function sendPhotoFile(path: string, token: string, file: File, accessToken: string, scope: string) {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  const options = { contentType: file.type || "image/jpeg" };
  if (url && key && typeof XMLHttpRequest !== "undefined") {
    const guarded = new StorageClient(`${url}/storage/v1`, { apikey: key, Authorization: `Bearer ${accessToken}` }, stallGuardedFetch(undefined, () => noteScopeTransfer(scope)));
    const { error } = await guarded.from("job-photos").uploadToSignedUrl(path, token, file, options);
    if (!error) return;
    const cause = (error as { originalError?: unknown }).originalError;
    if (cause instanceof UploadStalledError || /stalled/i.test(error.message)) throw new UploadStalledError();
    // Anything other than a stall (a refusal, or a request that could not start) gets one try with the standard sender.
  }
  // Standard sender (no progress reporting), bounded by a generous size-based limit.
  const limit = Math.min(15 * 60_000, 90_000 + (file.size / 10_000) * 1000);
  const { error } = await withTimeout(() => supabase.storage.from("job-photos").uploadToSignedUrl(path, token, file, options), limit);
  if (error) throw new Error(error.message);
}

export function jobPhotoQueue(viewerId: string, jobId: string): UploadQueue<JobPhotoMeta> {
  const scope = outboxScope(viewerId, jobId);
  return photoUploadQueue<JobPhotoMeta>(scope, {
    upload: async (queued) => withPhotoUploadSlot(async () => {
      noteScopeAttempt(scope);
      let sending = false, startedAt = 0, sentBytes = 0;
      try {
      // Every step below has a time limit, so a frozen request can never hold an upload place.
      const session = await withTimeout(() => supabase.auth.getSession().then((r) => r.data.session), SIGN_IN_CHECK_MS);
      // Signed out or expired: the photo stays on the phone and sends after the same cleaner signs back in.
      if (!session) throw Object.assign(new Error(t("Sign in again to finish sending photos. They are kept on this phone.")), { code: "signed_out" });
      if (session.user.id !== viewerId) {
        throw Object.assign(new Error(t("Your login changed. Please reopen the appointment and upload again.")), { permanent: true, code: "signed_out" });
      }
      // A photo waiting on the phone is read only now, one at a time, and released when this attempt ends.
      let item = queued;
      if (!queued.file) {
        const record = await loadOutboxItem<JobPhotoMeta>(queued.id);
        if (!record) throw Object.assign(new Error("Photo is no longer on this phone"), { gone: true });
        if (record.viewerId !== viewerId || record.scope !== scope) {
          throw Object.assign(new Error(t("Kept on this phone for office review.")), { permanent: true, review: true });
        }
        item = { ...queued, file: record.file, meta: record.meta };
      }
      const original = item.file as File;
      await validateCapturedPhoto(original);
      // Shrink just before sending; the phone keeps the original until the server has a copy.
      const file = await withTimeout(() => compressPhotoForUpload(original, item.id), SHRINK_MS).catch(() => original);
      // The server first checks whether an earlier (possibly interrupted) attempt already stored this photo.
      let prepared: Awaited<ReturnType<typeof createJobPhotoUploadUrl>>;
      try {
        prepared = await withTimeout((signal) => createJobPhotoUploadUrl({ data: { job_id: jobId, file_name: file.name || "photo.jpg", upload_id: item.id, assignment_id: item.meta.assignment_id, property_id: item.meta.property_id }, signal }), PREPARE_MS);
      } catch (e) {
        const message = e instanceof Error ? e.message : "";
        // Removed from the cleaning, or its property changed: keep the photo and flag it; never delete or redirect it.
        if (photoNeedsOfficeReview(message)) throw Object.assign(new Error(t("Kept on this phone for office review.")), { permanent: true, review: true });
        throw e;
      }
      const { path, token, already_stored } = prepared;
      if (!already_stored && token) {
        sending = true; startedAt = Date.now(); sentBytes = file.size;
        await sendPhotoFile(path, token, file, session.access_token, scope);
        sending = false;
        // Measured speed of this upload decides how many photos are sent at once.
        notePhotoUpload({ ok: true, bytes: sentBytes, ms: Date.now() - startedAt });
        noteSentBytes(sentBytes);
      }
      // If this confirmation is cut off after succeeding, the retry finds the stored copy and the existing record.
      const saved = await withTimeout((signal) => registerJobPhoto({
        data: {
          job_id: jobId,
          storage_path: path,
          photo_type: item.meta.photo_type,
          taken_at: item.meta.taken_at,
          caption: item.meta.caption?.trim() || undefined,
        },
        signal,
      }), CONFIRM_MS);
      if (item.meta.leaving) leavingSaved.add(saved.id);
      noteScopeSuccess(scope);
      notePhotoProgress();
      return saved.id;
      } catch (e) {
        const code = photoErrorCode(e, typeof navigator === "undefined" || navigator.onLine !== false);
        noteScopeError(scope, code);
        // Connection trouble (not a sign-in or office-review hold) drops sending to one photo at a time.
        if (isConnectionTrouble(code)) notePhotoUpload({ ok: false, bytes: sentBytes, ms: sending ? Date.now() - startedAt : 0 });
        throw e;
      }
    }, isRecentPhotoScope(scope)),
    onSaved: () => notifySaved(jobId),
    onFailed: warnFailed,
    storage: {
      // A photo taken in this session belongs to current work, so it goes ahead of older backlog.
      save: (item) => { markRecentPhotoScope(scope); notePhotoProgress(); return item.file ? saveOutboxItem({ id: item.id, scope, viewerId, file: item.file, meta: item.meta, createdAt: Date.now() }) : Promise.resolve(); },
      drop: (id) => deleteOutboxItems([id]),
    },
    onStorageError: () => toast.error(t("Photo is not saved on this device. Free some storage and tap Retry before closing the app.")),
    onDrained: (ids) => {
      notifySaved(jobId);
      // The compact upload status reports success without interrupting each shot.
      const draftIds = ids.filter((id) => leavingSaved.has(id));
      draftIds.forEach((id) => leavingSaved.delete(id));
      void finishPhotoUploadBatch({ data: { job_id: jobId, photo_ids: ids, draft_photo_ids: draftIds } })
        .catch(() => toast.error(t("Photos saved, but the owner email could not be prepared.")));
    },
  });
}
