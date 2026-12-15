import { useEffect, useRef, useState } from "react";
import { Camera, Check, Undo2, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import type { PhotoType } from "@/lib/photos.functions";

const TYPES: PhotoType[] = ["before", "after", "damage", "other"];
const MAX_EDGE = 2560;

/**
 * Full-screen rear camera that stays open between shots: every shutter tap
 * captures one photo and hands it to `onCapture` right away (no "Use Photo").
 * Falls back to the phone's own camera picker when live camera access fails.
 */
export function ContinuousCamera({ initialType, count, onCapture, onUndo, canUndo, onDone, onFallback }: {
  initialType: PhotoType;
  count: number;
  onCapture: (file: File, type: PhotoType) => void;
  onUndo: () => void;
  canUndo: boolean;
  onDone: (type: PhotoType) => void;
  onFallback: () => void;
}) {
  const t = useT();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [type, setType] = useState<PhotoType>(initialType);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [lastThumb, setLastThumb] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    mounted.current = true;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t("This phone can't keep the camera open in the app."));
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (stopped) { s.getTracks().forEach((tr) => tr.stop()); return; }
        stream = s;
        const v = videoRef.current;
        s.getVideoTracks().forEach(track => track.addEventListener("ended", () => { if (!stopped) { setReady(false); setError(t("The camera couldn’t start. Use the regular camera below.")); } }));
        if (v) { v.srcObject = s; void v.play().catch(() => { if (!stopped) setError(t("The camera couldn’t start. Use the regular camera below.")); }); }
      })
      .catch((e: unknown) => {
        const name = e instanceof Error ? e.name : "";
        setError(name === "NotAllowedError" || name === "SecurityError"
          ? t("Camera access is turned off for this app. Allow camera access in your phone settings, or use the regular camera below.")
          : t("The camera couldn't start. Use the regular camera below."));
      });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      stopped = true;
      mounted.current = false;
      if (canvasRef.current) { canvasRef.current.width = 0; canvasRef.current.height = 0; }
      stream?.getTracks().forEach((tr) => tr.stop());
      document.body.style.overflow = prevOverflow;
    };
  }, [t]);

  // Clear the "last shot" preview once it's been undone.
  useEffect(() => { if (count === 0) setLastThumb(null); }, [count]);

  const shoot = () => {
    const v = videoRef.current;
    if (!v || !ready || busy.current || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return;
    busy.current = true;
    const scale = Math.min(1, MAX_EDGE / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
    const c = canvasRef.current ?? (canvasRef.current = document.createElement("canvas"));
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) { busy.current = false; setError(t("Photo capture failed. Please retake the photo.")); return; }
    ctx.drawImage(v, 0, 0, w, h);
    // Tiny preview so the phone never holds a full-size image on screen.
    const thumb = document.createElement("canvas");
    const ts = 120 / Math.max(w, h);
    thumb.width = Math.round(w * ts); thumb.height = Math.round(h * ts);
    thumb.getContext("2d")?.drawImage(c, 0, 0, thumb.width, thumb.height);
    setLastThumb(thumb.toDataURL("image/jpeg", 0.7));
    setFlash(true); setTimeout(() => setFlash(false), 120);
    const shotType = type;
    c.toBlob((blob) => {
      busy.current = false;
      c.width = 0; c.height = 0;
      if (!mounted.current) return;
      if (!blob || blob.size === 0) { setError(t("Photo capture failed. Please retake the photo.")); return; }
      const file = new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
      onCapture(file, shotType);
    }, "image/jpeg", 0.88);
  };

  const label = (pt: PhotoType) => t(pt === "before" ? "Before" : pt === "after" ? "After" : pt === "damage" ? "Damage" : "Other");

  return (
    <div className="fixed inset-0 z-[100] bg-black text-white flex flex-col" role="dialog" aria-modal="true" aria-label={t("Take job photos")}>
      <div className="flex items-center justify-between gap-2 px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-2">
        <span className="text-sm font-semibold" role="status">{count} {count === 1 ? t("photo") : t("photos")}</span>
        <button type="button" onClick={() => onDone(type)} className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-2 text-sm font-semibold">
          <Check className="size-4" /> {t("Done")}
        </button>
      </div>
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {error ? (
          <div className="absolute inset-0 grid place-items-center p-6 text-center">
            <div className="space-y-4 max-w-xs">
              <p className="text-sm">{error}</p>
              <button type="button" onClick={onFallback} className="inline-flex items-center gap-2 rounded-lg bg-white text-black px-4 py-3 text-sm font-semibold">
                <Camera className="size-4" /> {t("Use regular camera")}
              </button>
            </div>
          </div>
        ) : (
          <video ref={videoRef} onLoadedData={() => { const v = videoRef.current; setReady(!!v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0); }} onPlaying={() => { const v = videoRef.current; setReady(!!v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0); }} playsInline muted autoPlay className="absolute inset-0 w-full h-full object-cover" />
        )}
        {flash && <div className="absolute inset-0 bg-white/60 pointer-events-none" />}
      </div>
      <div className="px-3 pt-3 pb-[max(env(safe-area-inset-bottom),1rem)] space-y-3 bg-black">
        <div className="grid grid-cols-4 gap-1.5">
          {TYPES.map((pt) => (
            <button key={pt} type="button" aria-pressed={type === pt} onClick={() => setType(pt)}
              className={`rounded-md py-2 text-[11px] font-semibold uppercase tracking-wider ${type === pt ? "bg-brand text-brand-foreground" : "bg-white/15 text-white"}`}>
              {label(pt)}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 items-center">
          <div className="flex items-center gap-2">
            {lastThumb && <img src={lastThumb} alt={t("Last photo")} className="size-12 rounded-md object-cover ring-2 ring-white/70" />}
            <button type="button" onClick={onUndo} disabled={!canUndo} className="inline-flex flex-col items-center text-[10px] leading-tight disabled:opacity-30">
              <Undo2 className="size-5" /> {t("Undo last photo")}
            </button>
          </div>
          <div className="flex justify-center">
            <button type="button" onClick={shoot} disabled={!ready || !!error} aria-label={t("Take photo")}
              className="size-[72px] rounded-full border-4 border-white bg-white/90 active:scale-95 transition-transform disabled:opacity-40" />
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={() => onDone(type)} aria-label={t("Close camera")} className="p-2"><X className="size-6" /></button>
          </div>
        </div>
        <p className="text-center text-[11px] text-white/70">{t("Photos save in the background — keep shooting.")}</p>
      </div>
    </div>
  );
}
