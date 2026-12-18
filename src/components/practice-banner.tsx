import { useEffect, useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FlaskConical, LogOut, Mail, MessageSquare, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { exitPractice, usePracticeMode } from "@/lib/practice-mode";
import { getPracticeStatus, listPracticePreviews, resetPracticeData } from "@/lib/practice.functions";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Leave Practice Mode and land back on the real dashboard (or the sign-in page). */
export function useExitPractice() {
  const navigate = useNavigate();
  return async () => {
    const outcome = await exitPractice();
    if (outcome === "restored") {
      toast.success("You are back in your real business.");
      navigate({ to: "/dashboard", replace: true });
    } else {
      toast.message("Practice Mode closed. Please sign in to your real account.");
      navigate({ to: "/auth", replace: true });
    }
  };
}

/** Orange bar across the top of every screen while a practice identity is signed in. */
export function PracticeBanner() {
  const practice = usePracticeMode();
  if (!practice) return null;
  return <PracticeBannerInner />;
}

function PracticeBannerInner() {
  const exit = useExitPractice();
  const router = useRouter();
  const queryClient = useQueryClient();
  const statusFn = useServerFn(getPracticeStatus);
  const previewsFn = useServerFn(listPracticePreviews);
  const resetFn = useServerFn(resetPracticeData);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showPreviews, setShowPreviews] = useState(false);
  const [busy, setBusy] = useState<"reset" | "exit" | null>(null);

  const { data: status } = useQuery({ queryKey: ["practice-status"], queryFn: () => statusFn(), staleTime: 60_000 });
  const { data: previews } = useQuery({ queryKey: ["practice-previews"], queryFn: () => previewsFn(), refetchInterval: 6_000 });
  const total = previews?.total ?? 0;

  // The real administrator behind this practice identity was archived or demoted: close practice.
  useEffect(() => {
    if (status && status.is_practice && !status.real_ok) void exit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.is_practice, status?.real_ok]);

  // Tell the administrator each time something was kept as a preview instead of being sent.
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!previews) return;
    if (seen.current !== null && total > seen.current) {
      const latest = previews.previews[0];
      toast.message(latest?.channel === "text" ? "Practice Mode: text preview saved" : "Practice Mode: email preview saved", {
        description: "Nothing was sent to anyone.",
        action: { label: "View", onClick: () => setShowPreviews(true) },
      });
    }
    seen.current = total;
  }, [previews, total]);

  const reset = async () => {
    setBusy("reset");
    try {
      await resetFn();
      seen.current = 0;
      await queryClient.invalidateQueries();
      await router.invalidate();
      toast.success("Practice data was reset to the original samples.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reset the practice data.");
    } finally {
      setBusy(null);
      setConfirmReset(false);
    }
  };

  const btn = "inline-flex items-center gap-1.5 rounded-md border border-practice-foreground/40 bg-practice-foreground/10 px-2 py-1 text-xs font-semibold hover:bg-practice-foreground/20 disabled:opacity-60";

  return (
    <>
      <div
        role="region"
        aria-label="Practice Mode"
        data-testid="practice-banner"
        className="print:hidden fixed top-0 inset-x-0 z-[60] h-(--practice-offset) bg-practice text-practice-foreground flex items-center gap-2 px-3 shadow-sm"
      >
        <FlaskConical className="size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm font-bold tracking-wide">
          PRACTICE MODE
          <span className="hidden lg:inline font-normal tracking-normal"> — sample data only. Nothing is sent, charged or saved to your real business.</span>
        </p>
        <button type="button" className={btn} onClick={() => setShowPreviews(true)} aria-label={`Simulated messages (${total})`}>
          <Mail className="size-3.5" aria-hidden />
          <span className="hidden sm:inline">Simulated messages</span> ({total})
        </button>
        <button type="button" className={btn} onClick={() => setConfirmReset(true)} disabled={busy !== null} aria-label="Reset Practice Data">
          <RotateCcw className="size-3.5" aria-hidden />
          <span className="sm:hidden">Reset</span><span className="hidden sm:inline">Reset Practice Data</span>
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy !== null}
          aria-label="Exit Practice Mode"
          onClick={async () => { setBusy("exit"); try { await exit(); } finally { setBusy(null); } }}
        >
          <LogOut className="size-3.5" aria-hidden />
          <span className="sm:hidden">Exit</span><span className="hidden sm:inline">Exit Practice Mode</span>
        </button>
      </div>

      <AlertDialog open={confirmReset} onOpenChange={(o) => { if (busy !== "reset") setConfirmReset(o); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset Practice Data?</AlertDialogTitle>
            <AlertDialogDescription>
              Everything you changed in Practice Mode is erased and the original sample customers, cleanings, invoices,
              payments and tips are put back. Your real business is not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "reset"}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy === "reset"} onClick={(e) => { e.preventDefault(); void reset(); }}>
              {busy === "reset" ? "Resetting…" : "Yes, reset practice data"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showPreviews} onOpenChange={setShowPreviews}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Simulated messages</DialogTitle>
            <DialogDescription>
              These emails and texts were written in Practice Mode. None of them was sent to anyone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 overflow-y-auto min-h-0">
            {(previews?.previews ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                Nothing yet. Send an invoice, a schedule or a text in Practice Mode and its preview appears here.
              </p>
            ) : (
              (previews?.previews ?? []).map((p) => (
                <article key={p.id} className="rounded-lg border border-border bg-card p-3 text-sm" data-testid="practice-preview">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 rounded bg-practice/15 px-1.5 py-0.5 font-semibold text-foreground">
                      {p.channel === "text" ? <MessageSquare className="size-3" aria-hidden /> : <Mail className="size-3" aria-hidden />}
                      {p.channel === "text" ? "Text preview" : "Email preview"}
                    </span>
                    <span>To: {p.recipient}</span>
                    <span>{new Date(p.created_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" })}</span>
                    <span className="font-semibold text-foreground">Not sent</span>
                  </div>
                  {p.subject && <p className="mt-2 font-medium">{p.subject}</p>}
                  <p className="mt-1 whitespace-pre-wrap break-words text-foreground/90">{p.body}</p>
                </article>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
