import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { LEAD_STATUS_META, ackDisplay } from "@/lib/website-lead-contract";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { getLead, updateLeadStatus, convertLeadToClient, retryLeadAcknowledgment, leadSourceLabel, type LeadStatus } from "@/lib/leads.functions";
import { ArrowLeft, Check, UserCheck, Phone, Mail, MapPin } from "lucide-react";

export const Route = createFileRoute("/_authenticated/leads/$leadId")({
  head: () => ({ meta: [
    { title: "Lead details" }, { name: "description", content: "Review a website inquiry and manage its customer conversion." },
    { property: "og:title", content: "Lead details" }, { property: "og:description", content: "Review an inquiry and manage its customer conversion." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: LeadDetailPage,
  errorComponent: ({ error }) => <div className="p-8 text-sm text-destructive">{(error as Error).message}</div>,
});

const STATUS_META = LEAD_STATUS_META;

function fullName(c: { first_name: string | null; last_name: string | null } | null | undefined) {
  if (!c) return "Unknown";
  return [c.first_name, c.last_name].filter(Boolean).join(" ") || "Unknown";
}

function LeadDetailPage() {
  const { leadId } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const getFn = useServerFn(getLead);
  const updateFn = useServerFn(updateLeadStatus);
  const convertFn = useServerFn(convertLeadToClient);
  const retryAckFn = useServerFn(retryLeadAcknowledgment);

  const { data: lead, isLoading } = useQuery({
    queryKey: ["lead", leadId],
    queryFn: () => getFn({ data: { id: leadId } }),
  });

  const [note, setNote] = useState("");
  const [selectedClient, setSelectedClient] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const applyStatus = async (status: LeadStatus) => {
    setBusy(true);
    try {
      await updateFn({ data: { id: leadId, status, note: note || undefined } });
      toast.success(`Marked ${status}`);
      setNote("");
      qc.invalidateQueries({ queryKey: ["lead", leadId] });
      qc.invalidateQueries({ queryKey: ["leads"] });
      qc.invalidateQueries({ queryKey: ["new-leads-count"] });
      qc.invalidateQueries({ queryKey: ["new-website-leads-count"] });
      qc.invalidateQueries({ queryKey: ["dashboard-needs-reply"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const convert = async () => {
    if (!window.confirm(`Convert ${lead?.name ?? "this lead"} to a customer? Matching customer records will be reused, not overwritten. No message will be sent.`)) return;
    setBusy(true);
    try {
      const r = await convertFn({ data: { id: leadId, ...(selectedClient ? { client_id: selectedClient } : {}) } });
      toast.success("Converted to client");
      qc.invalidateQueries({ queryKey: ["leads"] });
      qc.invalidateQueries({ queryKey: ["new-leads-count"] });
      qc.invalidateQueries({ queryKey: ["new-website-leads-count"] });
      qc.invalidateQueries({ queryKey: ["dashboard-needs-reply"] });
      if (r.client_id) {
        navigate({ to: "/clients/$clientId", params: { clientId: r.client_id } });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const resendAck = async () => {
    if (!window.confirm(`Send the estimate acknowledgment email to ${lead?.email ?? "this lead"} again? If the earlier one did go out, a second copy is not sent.`)) return;
    setBusy(true);
    try {
      const r = await retryAckFn({ data: { id: leadId } });
      if (r.status === "sent") toast.success("Acknowledgment accepted by the email service");
      else toast.error(r.status === "failed" ? "The acknowledgment was not sent" : "Delivery is still unconfirmed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Nothing was sent");
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ["lead", leadId] });
      qc.invalidateQueries({ queryKey: ["leads"] });
    }
  };

  if (isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  if (!lead) return <div className="p-8 text-sm text-muted-foreground">Lead not found.</div>;

  const client = lead.client as any;
  const status = lead.status as LeadStatus;
  const payload = (lead.payload as Record<string, unknown> | null) ?? {};
  // Hand-logged leads (call, text, Airbnb message, referral) have no client record yet.
  const displayName = lead.name ?? (client ? fullName(client) : "Unknown");
  const email = lead.email ?? client?.email ?? null;
  const phone = lead.phone ?? client?.phone ?? null;
  const address =
    client?.service_address ??
    (typeof payload.address === "string" ? payload.address : null);
  const fmt = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: lead.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
  const ack = ackDisplay(lead.ack_status, lead.ack_claimed_at);
  const timeline: { label: string; content: string }[] = [];
  if (lead.notes) {
    for (const entry of String(lead.notes).split(/\n\n+/)) {
      timeline.push({ label: "Note", content: entry });
    }
  }

  return (
    <>
      <PageHeader
        title={displayName}
        subtitle={`Lead from ${leadSourceLabel(lead.source)} · ${STATUS_META[status].label}`}
        action={
          <Link to="/leads" className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1">
            <ArrowLeft className="size-4" /> Back
          </Link>
        }
      />
      <div className="max-w-4xl mx-auto w-full px-4 sm:px-6 md:px-8 py-6 space-y-6">
        <div className="bg-card rounded-xl ring-1 ring-black/5 p-6 grid gap-6 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Contact</p>
            <p className="font-medium">{displayName}</p>
            {email && <p className="text-sm text-muted-foreground flex items-center gap-2"><Mail className="size-3.5" />{email}</p>}
            {phone && <p className="text-sm text-muted-foreground flex items-center gap-2"><Phone className="size-3.5" />{phone}</p>}
            {address && <p className="text-sm text-muted-foreground flex items-start gap-2"><MapPin className="size-3.5 mt-0.5" />{address}</p>}
            {!email && !phone && (
              <p className="text-sm text-muted-foreground">No contact details were saved with this lead.</p>
            )}
          </div>
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Received</p>
            <p className="text-sm">{fmt(lead.submitted_at ?? lead.created_at)} ({lead.timezone})</p>
            {lead.service_interest && (<>
              <p className="text-xs uppercase tracking-wider text-muted-foreground mt-3">Service interest</p>
              <p className="text-sm">{lead.service_interest}</p>
            </>)}
            {[
              ["City", lead.city], ["Cleaning frequency", lead.cleaning_frequency],
              ["Property size / square footage", lead.property_size], ["Requested service date", lead.requested_service_date],
            ].map(([label, value]) => value ? <p key={label} className="text-sm"><span className="font-medium">{label}: </span>{value}</p> : null)}
            {lead.last_contacted_at && (<>
              <p className="text-xs uppercase tracking-wider text-muted-foreground mt-3">Last contacted</p>
              <p className="text-sm">{fmt(lead.last_contacted_at)}</p>
            </>)}
          </div>
        </div>

        {ack && <div className="bg-card rounded-xl ring-1 ring-black/5 p-6 space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <h3 className="text-sm font-semibold min-w-0">Estimate acknowledgment email</h3>
            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-wider ${ack.className}`}>{ack.label}</span>
          </div>
          <p className="text-sm text-muted-foreground">{ack.help}</p>
          {lead.ack_error && ack.canRetry && <p className="text-sm">{lead.ack_error}</p>}
          <p className="text-xs text-muted-foreground">
            {lead.ack_status_at ? `${ack.label} as of ${fmt(lead.ack_status_at)} (${lead.timezone})` : ""}
            {lead.ack_attempts > 1 ? ` · ${lead.ack_attempts} attempts` : ""}
          </p>
          {ack.canRetry && <Button variant="outline" disabled={busy} onClick={resendAck}>Send acknowledgment again</Button>}
        </div>}

        {lead.matches.length > 0 && <div className="bg-card rounded-xl ring-1 ring-black/5 p-6 space-y-3">
          <h3 className="text-sm font-semibold">Potential existing customers</h3>
          <p className="text-sm text-muted-foreground">Review email and telephone matches. Conversion reuses the selected customer without changing their information.</p>
          {lead.matches.map((match) => <label key={match.id} className="flex gap-2 items-start text-sm">
            <input type="radio" name="matching-customer" checked={selectedClient === match.id} onChange={() => setSelectedClient(match.id)} />
            {match.name || "Unnamed customer"} — {match.matched_email ? "Email match" : ""}{match.matched_email && match.matched_phone ? " and " : ""}{match.matched_phone ? "Phone match" : ""}
          </label>)}
          {lead.matches.length === 1 && <p className="text-xs text-muted-foreground">This matching customer will be reused when you confirm conversion.</p>}
        </div>}
        <div className="bg-card rounded-xl ring-1 ring-black/5 p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Update status</h3>
            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-wider ${STATUS_META[status].className}`}>
              {STATUS_META[status].label}
            </span>
          </div>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note about this interaction…"
            rows={2}
            maxLength={1000}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap gap-2">
            {(Object.keys(STATUS_META) as LeadStatus[]).filter((value) => value !== "won").map((value) =>
              <Button key={value} variant="outline" disabled={busy || status === value} onClick={() => applyStatus(value)}>{STATUS_META[value].label}</Button>)}
            <div className="flex-1" />
            {status !== "won" && (
              <Button onClick={convert} disabled={busy || (lead.matches.length > 1 && !selectedClient)} className="bg-brand text-brand-foreground hover:opacity-90">
                <UserCheck className="size-4 mr-1.5" /> Convert to Customer
              </Button>
            )}
            {status === "won" && lead.client_id && (
              <Button asChild variant="outline">
                <Link to="/clients/$clientId" params={{ clientId: lead.client_id }}>
                  <Check className="size-4 mr-1.5" /> View Client
                </Link>
              </Button>
            )}
          </div>
        </div>

        <div className="bg-card rounded-xl ring-1 ring-black/5 p-6 space-y-3">
          <h3 className="text-sm font-semibold">Timeline</h3>
          <ol className="space-y-2 text-sm">
            <li className="flex gap-3">
              <span className="text-xs text-muted-foreground w-24 shrink-0">{fmt(lead.created_at)}</span>
              <span>Lead received from {leadSourceLabel(lead.source)}</span>
            </li>
            {timeline.map((t, i) => (
              <li key={i} className="flex gap-3">
                <span className="text-xs text-muted-foreground w-24 shrink-0">{t.label}</span>
                <span className="whitespace-pre-wrap break-words min-w-0">{t.content}</span>
              </li>
            ))}
          </ol>
        </div>

        {Object.keys(payload).length > 0 && (
          <details className="bg-card rounded-xl ring-1 ring-black/5 p-6">
            <summary className="text-sm font-semibold cursor-pointer">Raw submission</summary>
            <pre className="mt-3 text-xs text-muted-foreground overflow-x-auto">
              {JSON.stringify(payload, null, 2)}
            </pre>
          </details>
        )}
      </div>
    </>
  );
}
