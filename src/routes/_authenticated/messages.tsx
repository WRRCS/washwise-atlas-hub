import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import { PageHeader } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MessageSquare, User, ArrowLeft } from "lucide-react";
import { SmsComposer } from "@/components/sms-composer";
import {
  listConversations,
  getThread,
  markThreadRead,
  retrySms,
  type ConversationRow,
  type SmsMessageRow,
  getSmsAttachmentUrl,
  type SmsAttachmentRow,
} from "@/lib/sms.functions";
import { myCapabilities } from "@/lib/entities.functions";

export const Route = createFileRoute("/_authenticated/messages")({
  validateSearch: (search: Record<string, unknown>) => ({
    clientId: typeof search.clientId === "string" ? search.clientId : undefined,
    phone: typeof search.phone === "string" ? search.phone : undefined,
    name: typeof search.name === "string" ? search.name : undefined,
  }),
  head: () => ({ meta: [{ title: "Business messages | WRRCS" }, { name: "description", content: "Private business text and picture conversations." }, { property: "og:title", content: "Business messages | WRRCS" }, { property: "og:description", content: "Private business text and picture conversations." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: MessagesPage,
  errorComponent: ({ error }) => (
    <div className="p-8 text-sm text-destructive">{(error as Error).message}</div>
  ),
});

type Selection = { client_id: string | null; counterparty_number: string };

function MessagesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const capsFn = useServerFn(myCapabilities);
  const capsQ = useQuery({ queryKey: ["my-capabilities"], queryFn: () => capsFn() });
  const canAccess = !!(capsQ.data?.isOwner || capsQ.data?.canManage);
  useEffect(() => {
    if (capsQ.data && !canAccess) {
      navigate({ to: "/my-jobs", replace: true });
    }
  }, [capsQ.data, canAccess, navigate]);
  const listFn = useServerFn(listConversations);
  const threadFn = useServerFn(getThread);
  const markReadFn = useServerFn(markThreadRead);
  const retryFn = useServerFn(retrySms);
  const [retrying, setRetrying] = useState<string | null>(null);




  const deepLink = Route.useSearch();
  const [selected, setSelected] = useState<Selection | null>(
    deepLink.clientId && deepLink.phone
      ? { client_id: deepLink.clientId, counterparty_number: deepLink.phone }
      : null,
  );

  const { data: conversations = [], isLoading } = useQuery<ConversationRow[]>({
    queryKey: ["sms-conversations"],
    queryFn: () => listFn(),
    refetchInterval: 15_000,
    enabled: canAccess,
  });

  const threadKey = selected ? (selected.client_id ?? selected.counterparty_number) : null;
  const { data: thread = [] } = useQuery<SmsMessageRow[]>({
    queryKey: ["sms-thread", threadKey],
    queryFn: () =>
      threadFn({
        data: {
          client_id: selected!.client_id,
          counterparty_number: selected!.counterparty_number,
        },
      }),
    enabled: canAccess && !!selected,
    refetchInterval: selected ? 10_000 : false,
  });

  useEffect(() => {
    if (!selected || !canAccess) return;
    markReadFn({
      data: { client_id: selected.client_id, counterparty_number: selected.counterparty_number },
    })
      .then(() => qc.invalidateQueries({ queryKey: ["sms-conversations"] }))
      .catch(() => {});
  }, [selected?.client_id, selected?.counterparty_number]);

  const selectedConvo = useMemo(
    () =>
      conversations.find((c) => (selected?.client_id ?? selected?.counterparty_number) === c.key),
    [conversations, selected],
  );

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["sms-thread", threadKey] });
    qc.invalidateQueries({ queryKey: ["sms-conversations"] });
  };
  const onRetry = async (id: string) => {
    setRetrying(id);
    try {
      const result = await retryFn({ data: { message_id: id } });
      if (!result.ok) toast.error(result.message ?? "This message was not sent.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetrying(null);
      refresh();
    }
  };

  if (capsQ.isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  if (!canAccess) return null;

  return (
    <>
      <PageHeader
        title="Messages"
        subtitle="Shared SMS inbox — every manager sees the same thread"
      />
      <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 md:px-8 py-6">
        <div className="bg-card rounded-xl ring-1 ring-black/5 overflow-hidden flex h-[calc(100vh-220px)] min-h-[420px]">
          <div className={`${selected ? "hidden sm:block" : "block"} w-full sm:w-72 border-r border-border/60 overflow-y-auto shrink-0`}>
            {isLoading ? (
              <div className="p-6 text-sm text-muted-foreground">Loading…</div>
            ) : conversations.length === 0 ? (
              <div className="p-8 text-center">
                <MessageSquare className="size-8 text-muted-foreground mx-auto mb-3" />
                <p className="text-sm text-muted-foreground">No conversations yet.</p>
              </div>
            ) : (
              conversations.map((c) => {
                const active = (selected?.client_id ?? selected?.counterparty_number) === c.key;
                return (
                  <button
                    key={c.key}
                    onClick={() =>
                      setSelected({
                        client_id: c.client_id,
                        counterparty_number: c.counterparty_number,
                      })
                    }
                    className={`w-full text-left px-4 py-3 border-b border-border/40 transition-colors ${
                      active ? "bg-brand/5" : "hover:bg-clay-100/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium truncate">
                        {c.client_name ?? c.counterparty_number}
                      </span>
                      {c.unread_count > 0 && (
                        <Badge className="bg-brand text-brand-foreground shrink-0">
                          {c.unread_count}
                        </Badge>
                      )}
                    </div>
                    {!c.client_name && (
                      <p className="text-[10px] text-muted-foreground mt-0.5">{c.sender_kind === "employee" ? "Employee number" : c.sender_kind === "ambiguous" ? "Shared number — identity needs review" : "Unknown sender"}</p>
                    )}
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {c.last_direction === "outbound" ? "You: " : ""}
                      {c.last_message}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      {formatDistanceToNow(new Date(c.last_message_at), { addSuffix: true })}
                    </p>
                  </button>
                );
              })
            )}
          </div>

          <div className={`${selected ? "flex" : "hidden sm:flex"} flex-1 flex-col min-w-0`}>
            {!selected ? (
              <div className="flex-1 grid place-items-center text-sm text-muted-foreground">
                Select a conversation
              </div>
            ) : (
              <>
                <div className="px-5 py-3 border-b border-border/60 flex items-center gap-2">
                  <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Back to conversations" onClick={() => setSelected(null)}><ArrowLeft className="size-4" /></Button>
                  <User className="size-4 text-muted-foreground" />
                  <span className="font-medium text-sm">
                    {selectedConvo?.client_name ?? selected.counterparty_number}
                  </span>
                  {selectedConvo?.client_name && (
                    <span className="text-xs text-muted-foreground">
                      {selected.counterparty_number}
                    </span>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto p-5 space-y-3">
                  {thread.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.direction === "outbound" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-sm ${
                          m.direction === "outbound"
                            ? "bg-brand text-brand-foreground rounded-br-sm"
                            : "bg-clay-100 text-foreground rounded-bl-sm"
                        }`}
                      >
                        {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                        {[...(m.attachments ?? [])].sort((a,b) => a.media_index-b.media_index).map(a => <SmsAttachment key={a.id} attachment={a} />)}
                        {[...(m.outgoing ?? [])].sort((a,b) => a.media_index-b.media_index).map(a => <SmsAttachment key={a.id} attachment={{ ...a, status: "saved" }} outgoing />)}
                        <p
                          className={`text-[10px] mt-1 ${m.direction === "outbound" ? "text-brand-foreground/70" : "text-muted-foreground"}`}
                        >
                          {format(new Date(m.created_at), "p")}
                          {m.direction === "outbound" && m.status && ` · ${outboundStatus(m.status).label}`}
                        </p>
                        {m.direction === "outbound" && outboundStatus(m.status).retry && (
                          <div className="mt-1.5 space-y-1">
                            {m.status === "failed" && m.error_message && <p className="text-[11px]">{m.error_message}</p>}
                            <Button size="sm" variant="secondary" disabled={retrying === m.id} onClick={() => onRetry(m.id)}>
                              {retrying === m.id ? "Checking…" : outboundStatus(m.status).retry}
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <SmsComposer
                  key={threadKey}
                  clientId={selected.client_id}
                  number={selected.counterparty_number}
                  recipientName={selectedConvo?.client_name ?? deepLink.name ?? null}
                  onChanged={refresh}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** Plain-language delivery status; retry is offered only where it cannot create a duplicate. */
function outboundStatus(status: string): { label: string; retry?: string } {
  switch (status) {
    case "sending": return { label: "Sending…" };
    case "queued": case "accepted": case "scheduled": case "sent": return { label: "Sent" };
    case "delivered": case "read": return { label: "Delivered" };
    case "failed": case "undelivered": return { label: "Failed", retry: "Retry" };
    case "unconfirmed": return { label: "Not confirmed", retry: "Check and retry" };
    default: return { label: status };
  }
}

function SmsAttachment({ attachment, outgoing = false }: { attachment: SmsAttachmentRow; outgoing?: boolean }) {
  const getUrl = useServerFn(getSmsAttachmentUrl);
  const [opened, setOpened] = useState(false);
  const query = useQuery({ queryKey: ["sms-attachment-url", attachment.id], queryFn: () => getUrl({ data: { id: attachment.id, outgoing } }), enabled: opened && attachment.status === "saved", staleTime: 240000, gcTime: 0 });
  if (attachment.status !== "saved") return <p className="mt-2 text-xs">{attachment.status === "unsupported" ? "Unsupported attachment — not downloaded" : "Attachment not saved yet — delivery retry required"}</p>;
  return <div className="mt-2 space-y-2">
    <Button size="sm" variant="outline" className="text-foreground" onClick={() => { setOpened(true); if(opened) query.refetch(); }}>View attachment {attachment.media_index + 1}</Button>
    {opened && query.isFetching && <p className="text-xs">Loading attachment…</p>}
    {opened && query.isError && <p className="text-xs">Attachment unavailable. Tap View attachment to retry.</p>}
    {opened && query.data && <>
      {attachment.content_type.startsWith("image/") && <img src={query.data.url} alt={`${outgoing ? "Sent picture" : "Incoming attachment"} ${attachment.media_index + 1}`} width={320} height={240} className="max-w-full h-auto rounded object-contain" onError={() => { setOpened(false); }} />}
      <a href={query.data.url} target="_blank" rel="noopener noreferrer" className="block text-xs underline">Open attachment {attachment.media_index + 1}</a>
    </>}
  </div>;
}
