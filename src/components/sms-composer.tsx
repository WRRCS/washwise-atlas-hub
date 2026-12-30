import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { format } from "date-fns";
import { Camera, ImagePlus, Images, Send, X, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { sendSms, prepareSmsPictures, listClientPhotosForSms, getOutgoingMmsSetting } from "@/lib/sms.functions";
import { prepareSmsPicture, SMS_PICTURE_LIMIT } from "@/lib/sms-image";

type Picture = { id: string; blob: Blob; preview: string };
type Props = { clientId: string | null; number: string; recipientName: string | null; onChanged: () => void };

export function SmsComposer({ clientId, number, recipientName, onChanged }: Props) {
  const sendFn = useServerFn(sendSms);
  const prepareFn = useServerFn(prepareSmsPictures);
  const settingFn = useServerFn(getOutgoingMmsSetting);
  // Pictures are offered only once this business has switched picture messaging on; the server enforces it either way.
  const setting = useQuery({ queryKey: ["sms-mms-setting"], queryFn: () => settingFn() });
  const picturesOn = setting.data?.enabled === true;
  const [draft, setDraft] = useState("");
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [busy, setBusy] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [choosing, setChoosing] = useState(false);
  // One key per composed message; any edit makes a new message, so a retry of the same one cannot send twice.
  const sendKey = useRef<string | null>(null);
  const live = useRef<Picture[]>([]);
  live.current = pictures;
  useEffect(() => () => { live.current.forEach((p) => URL.revokeObjectURL(p.preview)); }, []);

  const edited = () => { sendKey.current = null; };
  const addBlobs = async (blobs: Blob[]) => {
    const room = SMS_PICTURE_LIMIT - live.current.length;
    if (blobs.length > room) toast.error(`A message can carry up to ${SMS_PICTURE_LIMIT} pictures.`);
    const chosen = blobs.slice(0, Math.max(0, room));
    setBusy((n) => n + chosen.length);
    for (const blob of chosen) {
      try {
        const ready = await prepareSmsPicture(blob);
        edited();
        setPictures((list) => list.length >= SMS_PICTURE_LIMIT ? list : [...list, { id: crypto.randomUUID(), blob: ready, preview: URL.createObjectURL(ready) }]);
      } catch (err) { toast.error(err instanceof Error ? err.message : "This picture could not be added."); }
      finally { setBusy((n) => n - 1); }
    }
  };
  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void addBlobs(files); };
  const remove = (id: string) => { edited(); setPictures((list) => { const gone = list.find((p) => p.id === id); if (gone) URL.revokeObjectURL(gone.preview); return list.filter((p) => p.id !== id); }); };

  const canSend = !sending && busy === 0 && (!!draft.trim() || pictures.length > 0);
  const clear = () => { pictures.forEach((p) => URL.revokeObjectURL(p.preview)); setPictures([]); setDraft(""); sendKey.current = null; };

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const key = sendKey.current ?? (sendKey.current = crypto.randomUUID());
    try {
      if (pictures.length) {
        const { exists, slots } = await prepareFn({ data: { send_key: key, count: pictures.length } });
        if (!exists) {
          for (const [i, slot] of slots.entries()) {
            const picture = pictures[i];
            if (!picture) throw new Error("A picture could not be uploaded.");
            const { error } = await supabase.storage.from("sms-attachments").uploadToSignedUrl(slot.path, slot.token, picture.blob, { contentType: "image/jpeg", upsert: true });
            if (error) throw new Error("A picture could not be uploaded. Nothing was sent — please try again.");
          }
        }
      }
      const result = await sendFn({ data: { client_id: clientId, to_number: clientId ? null : number, body: draft, send_key: key, media_count: pictures.length } });
      // Once the message is saved it lives in the conversation, where Retry is safe.
      if (result.saved) clear();
      if (!result.ok) toast.error(result.message ?? "This message was not sent.");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send");
      onChanged();
    } finally { setSending(false); }
  };

  const count = pictures.length;
  return (
    <div className="border-t border-border/60 p-3 sm:p-4 space-y-2">
      {(count > 0 || busy > 0) && (
        <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Pictures to send">
          {pictures.map((p, i) => (
            <li key={p.id} className="relative shrink-0">
              <img src={p.preview} alt={`Picture ${i + 1} to send`} width={72} height={72} className="size-18 rounded-lg object-cover ring-1 ring-black/10" />
              <button type="button" aria-label={`Remove picture ${i + 1}`} onClick={() => remove(p.id)} disabled={sending} className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-foreground text-background shadow-sm">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
          {busy > 0 && <li className="grid size-18 shrink-0 place-items-center rounded-lg bg-muted text-[10px] text-muted-foreground">Preparing…</li>}
        </ul>
      )}
      {!picturesOn && !setting.isLoading && <p className="text-xs text-muted-foreground">Picture messaging is awaiting activation. Text messages send as usual.</p>}
      {picturesOn && <div className="flex flex-wrap gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs font-medium hover:bg-accent">
          <ImagePlus className="size-4" /> Add pictures
          <input type="file" accept="image/*" multiple className="sr-only" onChange={onFiles} disabled={sending} />
        </label>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-2.5 py-1.5 text-xs font-medium hover:bg-accent sm:hidden">
          <Camera className="size-4" /> Take photo
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onFiles} disabled={sending} />
        </label>
        {clientId && (
          <Button type="button" variant="outline" size="sm" className="h-auto gap-1.5 px-2.5 py-1.5 text-xs" onClick={() => setChoosing(true)} disabled={sending}>
            <Images className="size-4" /> Cleaning photos
          </Button>
        )}
      </div>}
      <div className="flex gap-2">
        <textarea
          className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm resize-none"
          rows={1}
          placeholder="Type a message…"
          aria-label="Message text"
          value={draft}
          disabled={sending}
          onChange={(e) => { edited(); setDraft(e.target.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (canSend) setConfirming(true); } }}
        />
        <Button aria-label="Send message" onClick={() => setConfirming(true)} disabled={!canSend}>
          <Send className="size-4" />
        </Button>
      </div>
      {sending && <p className="text-xs text-muted-foreground" role="status">Sending…</p>}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send this message?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p className="text-foreground"><span className="text-muted-foreground">To: </span><strong>{recipientName ?? number}</strong>{recipientName ? ` · ${number}` : ""}</p>
                {draft.trim() && <p className="whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-foreground">{draft}</p>}
                {count > 0 && <p>{count === 1 ? "1 picture" : `${count} pictures`} will be sent with this message.</p>}
                <p>This sends a real text from the business number.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void send()}>Send now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {clientId && choosing && <CleaningPhotoPicker clientId={clientId} room={SMS_PICTURE_LIMIT - count} onClose={() => setChoosing(false)} onPick={(blobs) => { setChoosing(false); void addBlobs(blobs); }} />}
    </div>
  );
}

function CleaningPhotoPicker({ clientId, room, onClose, onPick }: { clientId: string; room: number; onClose: () => void; onPick: (blobs: Blob[]) => void }) {
  const listFn = useServerFn(listClientPhotosForSms);
  // Private links: kept in memory only (excluded from the saved offline cache).
  const photos = useQuery({ queryKey: ["sms-client-photos", clientId], queryFn: () => listFn({ data: { client_id: clientId } }), staleTime: 600_000, gcTime: 0 });
  const [picked, setPicked] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const toggle = (id: string) => setPicked((list) => list.includes(id) ? list.filter((x) => x !== id) : list.length >= room ? list : [...list, id]);
  const add = async () => {
    setLoading(true);
    try {
      const blobs: Blob[] = [];
      for (const id of picked) {
        const photo = photos.data?.find((p) => p.id === id);
        if (!photo) continue;
        const res = await fetch(photo.send_url);
        if (!res.ok) throw new Error("load");
        blobs.push(await res.blob());
      }
      onPick(blobs);
    } catch { toast.error("A cleaning photo could not be loaded. Please try again."); photos.refetch(); }
    finally { setLoading(false); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Cleaning photos</DialogTitle>
          <DialogDescription>Choose photos from this client's cleanings. A copy is sent; the saved photos are not changed.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] overflow-y-auto">
          {photos.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading photos…</p>
            : photos.isError ? <p className="p-4 text-sm text-destructive">Cleaning photos could not be loaded.</p>
            : !photos.data?.length ? <p className="p-4 text-sm text-muted-foreground">No cleaning photos saved for this client yet.</p>
            : <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {photos.data.map((p, i) => {
                  const on = picked.includes(p.id);
                  return (
                    <li key={p.id}>
                      <button type="button" aria-pressed={on} aria-label={`Cleaning photo ${i + 1}, ${format(new Date(p.uploaded_at), "MMM d, yyyy")}`} onClick={() => toggle(p.id)} className={`relative block w-full overflow-hidden rounded-lg ring-2 ${on ? "ring-brand" : "ring-transparent"}`}>
                        {p.thumb_url ? <img src={p.thumb_url} alt="" loading="lazy" width={150} height={150} className="aspect-square w-full bg-muted object-cover" /> : <span className="grid aspect-square w-full place-items-center bg-muted text-[10px] text-muted-foreground">Photo</span>}
                        {on && <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-brand text-brand-foreground"><Check className="size-3.5" /></span>}
                        <span className="block truncate bg-card px-1 py-0.5 text-[10px] text-muted-foreground">{format(new Date(p.uploaded_at), "MMM d")}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void add()} disabled={!picked.length || loading}>{loading ? "Adding…" : picked.length ? `Add ${picked.length} ${picked.length === 1 ? "picture" : "pictures"}` : "Add pictures"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
