import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { capturedPhotoIdentityMatches } from "./photo-capture-validation";
import { mapWithConcurrency } from "./photo-upload-queue";
import { ownsPhotoUpload, photoUploadPrefix, photoUploadStem, photoReadScope } from "@/lib/photo-ownership";

export type PhotoType = "before" | "after" | "other" | "damage";

export const finishPhotoUploadBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    job_id: z.string().uuid(),
    photo_ids: z.array(z.string().uuid()).min(1).max(2000),
    /** Photos from the Leaving screen, which also belong on the "cleaning is complete" draft. */
    draft_photo_ids: z.array(z.string().uuid()).max(2000).default([]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: profile } = await context.supabase.from("profiles").select("tenant_id").eq("id", context.userId).single();
    const { data: rows, error } = await context.supabase.from("job_photos").select("id").eq("job_id", data.job_id).eq("uploaded_by", context.userId).in("id", data.photo_ids);
    if (error) throw new Error(error.message);
    if (!profile || rows?.length !== new Set(data.photo_ids).size) throw new Error("Photo batch has not been saved by this cleaner");
    const draftIds = data.draft_photo_ids.filter((id) => data.photo_ids.includes(id));
    if (draftIds.length) {
      // Leaving photos now finish sending after the cleaner leaves, so add them to the
      // unsent draft this cleaner's Leaving created. Cleaners cannot edit drafts themselves.
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin as any;
        const { data: draft } = await admin.from("client_message_drafts").select("id, photo_ids")
          .eq("tenant_id", profile.tenant_id).eq("job_id", data.job_id).eq("created_by", context.userId).eq("status", "draft")
          .order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (draft) {
          const merged = [...new Set([...((draft.photo_ids as string[] | null) ?? []), ...draftIds])];
          await admin.from("client_message_drafts").update({ photo_ids: merged }).eq("id", draft.id);
        }
      } catch (e) { console.error("Draft photo attach failed", e instanceof Error ? e.message : "Unknown error"); }
    }
    const { announceSavedPhotoBatch } = await import("./photo-upload-push.server");
    await announceSavedPhotoBatch(context.supabase, profile.tenant_id, data.job_id, context.userId, data.photo_ids);
    return { ok: true };
  });

export type JobPhotoRow = {
  id: string;
  job_id: string;
  storage_path: string;
  caption: string | null;
  photo_type: PhotoType;
  taken_at: string | null;
  uploaded_at: string;
  uploaded_by: string | null;
  url: string | null;
  /** Small square preview for grids; full-size `url` stays the original for viewing/downloads. */
  thumb_url: string | null;
  uploader_name: string | null;
  attribution_review_reason: string | null;
};

export const createJobPhotoUploadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      job_id: z.string().uuid(),
      file_name: z.string().trim().min(1).max(200),
      /** The phone's own id for this photo, so a resend reuses the copy already stored. */
      upload_id: z.string().regex(/^[A-Za-z0-9-]{6,64}$/).optional(),
      assignment_id: z.string().uuid().nullable().optional(),
      property_id: z.string().uuid().nullable().optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ path: string; token: string | null; signedUrl: string | null; already_stored: boolean }> => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    // Verify the caller may add photos to this job (assigned, or owner/manager).
    const [{ data: job }, { data: assigned }, { data: isMgr }] = await Promise.all([
      context.supabase.from("jobs").select("id, tenant_id, property_id").eq("id", data.job_id).maybeSingle(),
      context.supabase.from("job_employees").select("id")
        .eq("job_id", data.job_id).eq("employee_id", context.userId).maybeSingle(),
      context.supabase.rpc("is_owner_or_manager"),
    ]);
    if (!job || job.tenant_id !== prof.tenant_id) throw new Error("Job not found");
    if (!assigned && !isMgr) throw new Error("You're not assigned to this job");
    if (!capturedPhotoIdentityMatches(data.property_id,job.property_id)) throw new Error("The original appointment property changed. The photo is still kept on this device for review.");
    if (!capturedPhotoIdentityMatches(data.assignment_id,assigned?.id ?? null)) throw new Error("The original cleaner assignment changed. The photo is still kept on this device for review.");
    const safe = data.file_name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const folder = photoUploadPrefix(prof.tenant_id, data.job_id, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // "-p-" marks phone-tracked uploads: a resend finds and reuses its stored copy, and
    // the stuck-photo check only reports these, never old random-name retries.
    const stem = data.upload_id ? photoUploadStem(assigned?.id ?? null, data.upload_id) : `${assigned?.id ?? "staff"}-${crypto.randomUUID()}`;
    if (data.upload_id) {
      const { data: found } = await supabaseAdmin.storage.from("job-photos").list(folder.slice(0, -1), { search: stem, limit: 10 });
      const stored = found?.find((f) => f.name.startsWith(`${stem}-`) && Number(f.metadata?.["size"] ?? 0) > 0);
      if (stored) return { path: `${folder}${stored.name}`, token: null, signedUrl: null, already_stored: true };
    }
    const path = `${folder}${stem}-${safe}`;
    const { data: signed, error } = await supabaseAdmin.storage
      .from("job-photos")
      .createSignedUploadUrl(path, { upsert: true });
    if (error) throw new Error(error.message);
    return { path, token: signed.token, signedUrl: signed.signedUrl, already_stored: false };
  });

export const registerJobPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      job_id: z.string().uuid(),
      storage_path: z.string().min(1),
      caption: z.string().trim().max(300).optional(),
      photo_type: z.enum(["before", "after", "other", "damage"]).default("other"),
      taken_at: z.string().optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    if (!ownsPhotoUpload(data.storage_path, prof.tenant_id, data.job_id, context.userId)) throw new Error("Photo belongs to a different login or appointment. Please upload again.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { requireStoredPhoto } = await import("./photo-upload-validation.server");
    await requireStoredPhoto(supabaseAdmin, data.storage_path);
    const { data: existing } = await context.supabase.from("job_photos").select("id").eq("storage_path", data.storage_path).eq("uploaded_by", context.userId).maybeSingle();
    if (existing) return existing;
    const { data: row, error } = await context.supabase
      .from("job_photos")
      .insert({
        tenant_id: prof.tenant_id,
        job_id: data.job_id,
        storage_path: data.storage_path,
        caption: data.caption || null,
        photo_type: data.photo_type,
        taken_at: data.taken_at ?? null,
        uploaded_by: context.userId,
      })
      .select("id").single();
    if (error) {
      if (error.code === "23505") {
        const {data:existing}=await context.supabase.from("job_photos").select("id").eq("storage_path",data.storage_path).eq("uploaded_by",context.userId).maybeSingle();
        if(existing)return existing;
      }
      throw new Error(error.message);
    }
    return row;
  });

export const completeJobWithPhotos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      job_id: z.string().uuid(),
      photos: z.array(z.object({
        storage_path: z.string().min(1),
        caption: z.string().trim().max(300).optional(),
        photo_type: z.enum(["before", "after", "other", "damage"]).default("other"),
      })).default([]),
      entry_id: z.string().uuid().optional(),
      // false = "Leaving": job done, but the cleaner stays clocked in (drive time keeps counting).
      end_shift: z.boolean().default(true),
      notes: z.string().trim().max(2000).optional(),
      clock_out_gps: z.object({
        latitude: z.number(),
        longitude: z.number(),
        accuracy_meters: z.number().nullable().optional(),
      }).nullable().optional(),
      supplies_used: z.array(z.object({
        item_id: z.string().uuid(),
        quantity: z.coerce.number().positive(),
      })).default([]),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    const endedAt = new Date().toISOString();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { requireStoredPhoto } = await import("./photo-upload-validation.server");
    for (const photo of data.photos) {
      if (!ownsPhotoUpload(photo.storage_path, prof.tenant_id, data.job_id, context.userId)) throw new Error("Photo belongs to a different login or appointment. Please upload again.");
      await requireStoredPhoto(supabaseAdmin, photo.storage_path);
    }

    const photoIds: string[] = [];
    const newlySavedPhotoIds: string[] = [];
    if (data.photos.length) {
      const { data: existingPhotos, error: existingError } = await context.supabase.from("job_photos").select("id, storage_path").eq("job_id", data.job_id).eq("uploaded_by", context.userId).in("storage_path", data.photos.map(p => p.storage_path));
      if (existingError) throw new Error(existingError.message);
      const registered = new Set((existingPhotos ?? []).map(p => p.storage_path));
      for (const p of existingPhotos ?? []) photoIds.push(p.id);
      const rows = data.photos.filter(p => {
        if (registered.has(p.storage_path)) return false;
        registered.add(p.storage_path); return true;
      }).map((p) => ({
        tenant_id: prof.tenant_id,
        job_id: data.job_id,
        storage_path: p.storage_path,
        caption: p.caption || null,
        photo_type: p.photo_type,
        uploaded_by: context.userId,
      }));
      const { data: inserted, error: pe } = rows.length ? await context.supabase.from("job_photos").insert(rows).select("id") : { data: [], error: null };
      if (pe) throw new Error(pe.message);
      for (const r of inserted ?? []) { photoIds.push(r.id as string); newlySavedPhotoIds.push(r.id as string); }
    }

    if (data.entry_id && data.end_shift) {
      const gps = data.clock_out_gps ?? null;
      const { error: te } = await context.supabase
        .from("time_entries")
        .update({
          ended_at: endedAt,
          notes: data.notes ?? null,
          clock_out_latitude: gps?.latitude ?? null,
          clock_out_longitude: gps?.longitude ?? null,
          clock_out_accuracy_meters: gps?.accuracy_meters ?? null,
        })
        .eq("id", data.entry_id)
        .eq("user_id", context.userId);
      if (te) throw new Error(te.message);
    } else if (data.notes) {
      // "Leaving" without ending the shift: keep the timer running but still
      // save the cleaner's note onto their open time entry for this job.
      const { error: te } = await context.supabase
        .from("time_entries")
        .update({ notes: data.notes })
        .eq("user_id", context.userId)
        .eq("job_id", data.job_id)
        .is("ended_at", null);
      if (te) throw new Error(te.message);
    }

    if (data.supplies_used.length) {
      const rows = data.supplies_used.map((s) => ({
        tenant_id: prof.tenant_id,
        item_id: s.item_id,
        change_amount: -Math.abs(s.quantity),
        reason: "job_usage",
        job_id: data.job_id,
        created_by: context.userId,
      }));
      const { error: se } = await context.supabase.from("inventory_transactions").insert(rows);
      if (se) throw new Error(se.message);
    }

    await (context.supabase as any).from("job_visits").update({ left_at: endedAt })
      .eq("employee_id", context.userId).eq("job_id", data.job_id).is("left_at", null);
    if (data.end_shift) {
      await context.supabase.from("time_entries").update({ ended_at: endedAt })
        .eq("user_id", context.userId).eq("job_id", data.job_id).is("ended_at", null);
    }

    const { error: je } = await context.supabase
      .from("jobs")
      .update({ status: "completed", actual_end: endedAt })
      .eq("id", data.job_id);
    if (je) throw new Error(je.message);

    // Prepare a "job complete" message for the client — saved as a DRAFT only.
    // Nothing goes out until an owner or manager reviews and sends it.
    try {
      const { data: job } = await context.supabase
        .from("jobs")
        .select("client_id, scheduled_start, client:clients(bill_monthly)")
        .eq("id", data.job_id)
        .maybeSingle();
      // Month-end-only clients hear from us once a month with their invoice, not after each visit.
      const { wantsPerVisitClientDraft } = await import("./month-end-billing");
      const client = (job as { client?: { bill_monthly?: boolean | null } | null } | null)?.client;
      if (job?.client_id && wantsPerVisitClientDraft(client)) {
        const when = job.scheduled_start
          ? new Date(job.scheduled_start).toLocaleDateString("en-US", {
              month: "long",
              day: "numeric",
            })
          : "today";
        await context.supabase.from("client_message_drafts").insert({
          tenant_id: prof.tenant_id,
          client_id: job.client_id,
          job_id: data.job_id,
          subject: "Your cleaning is complete",
          body:
            `Hi! Our team finished your service on ${when}.` +
            (photoIds.length ? ` We've attached ${photoIds.length} photo${photoIds.length === 1 ? "" : "s"} from the visit.` : "") +
            `\n\nThank you for your business — please let us know if there's anything you'd like us to revisit.`,
          photo_ids: photoIds,
          created_by: context.userId,
        } as never);
      }
    } catch {
      /* a draft failure must never block finishing the job */
    }

    if (newlySavedPhotoIds.length) {
      try {
        const { announceSavedPhotoBatch } = await import("./photo-upload-push.server");
        await announceSavedPhotoBatch(context.supabase, prof.tenant_id, data.job_id, context.userId, newlySavedPhotoIds);
      } catch (error) { console.error("Photo email preparation failed", error instanceof Error ? error.message : "Unknown error"); }
    }
    return { ok: true };
  });


export const listJobPhotos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ job_id: z.string().uuid(), employee_id: z.string().uuid().optional(), all_cleaners: z.boolean().default(false) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<JobPhotoRow[]> => {
    // Each cleaner sees only their own photos. Owners/managers see everyone's,
    // and can ask for one cleaner's collection with employee_id.
    const { data: isMgr, error: roleError } = await context.supabase.rpc("is_owner_or_manager" as never);
    if (roleError) throw new Error(roleError.message);
    const employeeId = photoReadScope(context.userId, !!isMgr, data.employee_id, data.all_cleaners);
    let q = context.supabase
      .from("job_photos")
      .select("id, job_id, storage_path, caption, photo_type, taken_at, uploaded_at, uploaded_by, attribution_review_reason")
      .eq("job_id", data.job_id)
      .order("uploaded_at", { ascending: true });
    if (employeeId) q = q.eq("uploaded_by", employeeId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const uploaderIds = Array.from(new Set((rows ?? []).map((r) => r.uploaded_by).filter((v): v is string => !!v)));
    const nameMap = new Map<string, string | null>();
    if (uploaderIds.length) {
      const { data: profs } = await context.supabase.from("profiles").select("id, full_name").in("id", uploaderIds);
      (profs ?? []).forEach((p) => nameMap.set(p.id, p.full_name));
    }

    const list = rows ?? [];
    const bucket = context.supabase.storage.from("job-photos");
    const [fullRes, thumbs] = await Promise.all([
      list.length ? bucket.createSignedUrls(list.map(p => p.storage_path), 3600) : Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[] }),
      mapWithConcurrency(list, 3, p => bucket.createSignedUrl(p.storage_path, 3600, { transform: { width: 400, height: 400, resize: "cover", quality: 70 } })
        .then(r => r.data?.signedUrl ?? null, () => null)),
    ]);
    if ("error" in fullRes && fullRes.error) throw new Error("Photo URLs could not be refreshed. Please retry.");
    const fullByPath = new Map((fullRes.data ?? []).map(f => [f.path, f.signedUrl] as const));
    const signed = list.map((p, i) => {
      return {
        ...p,
        photo_type: p.photo_type as PhotoType,
        url: fullByPath.get(p.storage_path) || null,
        thumb_url: thumbs[i],
        uploader_name: nameMap.get(p.uploaded_by ?? "") ?? null,
      } as JobPhotoRow;
    });
    return signed;
  });

export const deleteJobPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: photo } = await context.supabase
      .from("job_photos").select("storage_path, uploaded_by").eq("id", data.id).maybeSingle();
    if (!photo) throw new Error("Photo not found");
    const { data: isManager } = await context.supabase.rpc("is_owner_or_manager");
    if (!isManager && photo.uploaded_by !== context.userId) throw new Error("You can only delete your own photos");
    if (photo?.storage_path) {
      await context.supabase.storage.from("job-photos").remove([photo.storage_path]);
    }
    const { error } = await context.supabase.from("job_photos").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const logPhotoShare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ photo_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: photo, error: pe } = await context.supabase
      .from("job_photos").select("job_id, tenant_id").eq("id", data.photo_id).maybeSingle();
    if (pe) throw new Error(pe.message);
    if (!photo) throw new Error("Photo not found");
    const { error } = await context.supabase.from("photo_share_log").insert({
      tenant_id: photo.tenant_id,
      job_id: photo.job_id,
      photo_id: data.photo_id,
      shared_by: context.userId,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
