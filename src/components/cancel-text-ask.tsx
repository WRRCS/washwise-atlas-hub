import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { previewCancelTexts } from "@/lib/jobs.functions";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export type CancelPromptResult = "modify" | "notify" | null;

/**
 * Before a published cleaning is canceled or deleted, distinguish a real
 * cancellation from a schedule edit. A cancellation is queued for Publish;
 * a modification is silent. Closing the dialog aborts the action.
 */
export function useAskCancelText() {
  const preview = useServerFn(previewCancelTexts);
  const [names, setNames] = useState<string[] | null>(null);
  const resolver = useRef<((v: CancelPromptResult) => void) | null>(null);
  const finish = (v: CancelPromptResult) => { resolver.current?.(v); resolver.current = null; setNames(null); };

  const ask = async (jobId: string): Promise<CancelPromptResult> => {
    const r = await preview({ data: { id: jobId } }).catch(() => ({ names: [] as string[] }));
    if (!r.names.length) return "modify";
    return new Promise<CancelPromptResult>((resolve) => { resolver.current = resolve; setNames(r.names); });
  };

  const dialog = (
    <AlertDialog open={names !== null} onOpenChange={(o) => { if (!o) finish(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Is this a cancelation to notify the team or a modification to their schedule?</AlertDialogTitle>
          <AlertDialogDescription>
            Choose Schedule modification while you are updating the schedule — no cancellation text will be sent.
            Choose Cancelation to hold a text for {names?.join(", ")} and send it only when you publish this week's schedule.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel onClick={() => finish(null)}>Go back</AlertDialogCancel>
          <AlertDialogCancel onClick={() => finish("modify")}>Schedule modification</AlertDialogCancel>
          <AlertDialogAction onClick={() => finish("notify")}>Cancelation — notify on Publish</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog };
}
