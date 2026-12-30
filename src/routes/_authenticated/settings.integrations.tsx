import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app-shell";
import {
  listIntegrations,
  setIntegrationConnected,
  rotateGodaddyWebhookToken,
  type IntegrationRow,
  type IntegrationProvider,
} from "@/lib/integrations.functions";
import { getVenmoSettings, saveVenmoSettings } from "@/lib/venmo.functions";
import { sendTestLeadWebhook } from "@/lib/leads.functions";
import {
  getTurnoStatus,
  connectTurno,
  rotateTurnoSecret,
  updateTurnoTiming,
  disconnectTurno,
  listIntegrationErrors,
  resolveIntegrationError,
} from "@/lib/turno.functions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Copy, Check, Link2, Building2, CreditCard, Wallet, Globe, Home, RefreshCw, AlertTriangle, MessageSquare } from "lucide-react";
import { getOutgoingMmsSetting, setOutgoingMms } from "@/lib/sms.functions";
import { getWebsiteAckSettings, saveWebsiteAckSettings, type WebsiteAckSettings } from "@/lib/integrations.functions";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  head: () => ({ meta: [{title:"Business integrations | WRRCS"},{name:"description",content:"Manage WRRCS business services and Google Photos setup."},{property:"og:title",content:"Business integrations | WRRCS"},{property:"og:description",content:"Manage WRRCS business services and Google Photos setup."},{property:"og:type",content:"website"},{name:"twitter:card",content:"summary"}] }),
  component: IntegrationsPage,
  errorComponent: ({ error }) => <div className="p-8 text-sm text-destructive">{(error as Error).message}</div>,
});

const META: Record<IntegrationProvider, { name: string; icon: typeof Building2; description: string; phase: string }> = {
  stripe: { name: "Stripe", icon: CreditCard, description: "Accept card and ACH payments on invoices.", phase: "Phase 2" },
  venmo: { name: "Venmo", icon: Wallet, description: "Send Venmo payment requests via pay-link deep links on invoices.", phase: "Available now" },
  godaddy: { name: "Website Integration", icon: Globe, description: "Capture leads from your website contact form.", phase: "Available now" },
  turno: { name: "Turno", icon: Home, description: "Auto-schedule Airbnb turnovers when Turno sends a reservation webhook.", phase: "Available now" },
};

function IntegrationsPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listIntegrations);
  const toggleFn = useServerFn(setIntegrationConnected);

  const { data: integrations = [] } = useQuery<IntegrationRow[]>({
    queryKey: ["integrations"],
    queryFn: () => listFn(),
  });

  const byProvider = new Map(integrations.map((i) => [i.provider, i]));
  const providers: IntegrationProvider[] = ["stripe", "venmo", "godaddy", "turno"];

  const toggle = async (provider: IntegrationProvider, connected: boolean) => {
    try {
      await toggleFn({ data: { provider, connected } });
      toast.success(connected ? "Connected" : "Disconnected");
      qc.invalidateQueries({ queryKey: ["integrations"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  return (
    <>
      <PageHeader title="Integrations" subtitle="Connect WRRCS.com to your other business tools" />
      <div className="max-w-5xl mx-auto w-full px-6 md:px-8 py-8 space-y-4">
        <div className="bg-card rounded-xl ring-1 ring-black/5 p-6 space-y-2">
          <h3 className="font-medium">Google Photos · Setup required</h3>
          <p className="text-sm text-muted-foreground">Business account: threechicksllc@gmail.com. No account is connected and no photos are transferred automatically.</p>
          <ol className="list-decimal ml-5 space-y-1 text-sm">
            <li>Create a Google Cloud project and enable the Photos Library API.</li>
            <li>Configure Google Auth Platform branding and an External audience. Add threechicksllc@gmail.com as a test user.</li>
            <li>Add Photos append-only and read-only app-created-data scopes.</li>
            <li>Create a Web application OAuth client. Use the exact authorized redirect URL provided by the secure connection setup; do not guess it.</li>
            <li>Complete secure authorization with the business account. Keep the client secret out of chat.</li>
            <li>For a lasting connection, move beyond Testing and complete Google's required verification. Testing refresh tokens can expire after seven days.</li>
          </ol>
          <p className="text-xs text-muted-foreground">WRRCS can create and manage its own albums, not your existing personal library. Images count toward Google storage and transfers consume WRRCS processing and data usage. Live sending remains unavailable until authorization and transfer testing are complete.</p>
          <a className="text-sm text-brand underline" href="https://developers.google.com/photos/library/guides/get-started" target="_blank" rel="noreferrer">Google Photos configuration guide</a>
        </div>
        {providers.map((p) => {
          const row = byProvider.get(p);
          const meta = META[p];
          const Icon = meta.icon;
          return (
            <div key={p} className="bg-card rounded-xl ring-1 ring-black/5 p-6">
              <div className="flex items-start gap-4">
                <div className="size-10 rounded-lg bg-clay-100 grid place-items-center shrink-0">
                  <Icon className="size-5 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-medium">{meta.name}</h3>
                    {row?.is_connected ? (
                      <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-green-100 text-green-800 font-medium">Connected</span>
                    ) : (
                      <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-clay-200 text-muted-foreground font-medium">Not connected</span>
                    )}
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{meta.phase}</span>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">{meta.description}</p>

                  {p === "venmo" && <VenmoSection onChanged={() => qc.invalidateQueries({ queryKey: ["integrations"] })} />}
                  {p === "godaddy" && row && (
                    <GodaddySection row={row} onChanged={() => qc.invalidateQueries({ queryKey: ["integrations"] })} />
                  )}
                  {p === "turno" && <TurnoSection />}
                </div>
                <div className="shrink-0">
                  {p === "godaddy" || p === "venmo" || p === "turno" ? null : row?.is_connected ? (
                    <Button variant="outline" onClick={() => toggle(p, false)}>Disconnect</Button>
                  ) : (
                    <Button
                      onClick={() => toggle(p, true)}
                      className="bg-brand text-brand-foreground hover:opacity-90"
                    >Connect</Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        <TwilioSection />
      </div>
    </>
  );
}

function TwilioSection() {
  const qc = useQueryClient();
  const getFn = useServerFn(getOutgoingMmsSetting);
  const setFn = useServerFn(setOutgoingMms);
  const { data, isLoading } = useQuery({ queryKey: ["sms-mms-setting"], queryFn: () => getFn() });
  const [asking, setAsking] = useState(false);
  const [verified, setVerified] = useState(false);
  const [saving, setSaving] = useState(false);
  const enabled = data?.enabled === true;

  const save = async (next: boolean) => {
    setSaving(true);
    try {
      const saved = await setFn({ data: { enabled: next, campaign_confirmed: next && verified } });
      qc.setQueryData(["sms-mms-setting"], saved);
      toast.success(saved.enabled ? "Picture messaging is on" : "Picture messaging is off");
      setAsking(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The setting could not be saved.");
    } finally { setSaving(false); setVerified(false); }
  };

  return (
    <div className="bg-card rounded-xl ring-1 ring-black/5 p-6">
      <div className="flex items-start gap-4">
        <div className="size-10 rounded-lg bg-clay-100 grid place-items-center shrink-0">
          <MessageSquare className="size-5 text-muted-foreground" />
        </div>
        <div className="flex-1 min-w-0 space-y-3">
          <div>
            <h3 className="font-medium">Twilio</h3>
            <p className="text-sm text-muted-foreground mt-1">Business text messaging in Messages. This setting applies to this business only.</p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border/60 p-3">
            <div className="min-w-0">
              <Label htmlFor="outgoing-mms" className="font-medium">Enable Outgoing MMS</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isLoading ? "Checking…" : enabled ? "On — owners and managers can send pictures from Messages." : "Off — picture messaging is awaiting activation. Text messages are not affected."}
              </p>
              {data?.changed_at && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  Last turned {enabled ? "on" : "off"} by {data.changed_by_name ?? "a team member"} on {new Date(data.changed_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.
                </p>
              )}
              {data && !data.can_manage && <p className="text-xs text-muted-foreground mt-0.5">Only owners and managers can change this.</p>}
            </div>
            <Switch
              id="outgoing-mms"
              checked={enabled}
              disabled={isLoading || saving || !data?.can_manage}
              onCheckedChange={(next) => { if (next) { setVerified(false); setAsking(true); } else void save(false); }}
            />
          </div>
        </div>
      </div>

      <AlertDialog open={asking} onOpenChange={(open) => { if (!saving) { setAsking(open); if (!open) setVerified(false); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enable outgoing picture messages?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>Owners and managers will be able to send pictures to customers from Messages. Each message still needs its own confirmation. Your name and the time are recorded.</p>
                <label className="flex items-start gap-2 text-foreground">
                  <Checkbox className="mt-0.5" checked={verified} onCheckedChange={(v) => setVerified(v === true)} />
                  <span>I have verified that our approved messaging campaign covers picture messages to our customers.</span>
                </label>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <Button onClick={() => void save(true)} disabled={!verified || saving}>{saving ? "Saving…" : "Enable picture messaging"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}



function GodaddySection({ row, onChanged }: { row: IntegrationRow; onChanged: () => void }) {
  const rotateFn = useServerFn(rotateGodaddyWebhookToken);
  const toggleFn = useServerFn(setIntegrationConnected);
  const testFn = useServerFn(sendTestLeadWebhook);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const webhookUrl = row.webhook_token
    ? `${origin}/api/public/hooks/lead/${(row as any).tenant_id ?? ""}?token=${row.webhook_token}`
    : null;

  const [computedUrl, setComputedUrl] = useState<string | null>(webhookUrl);

  const generate = async () => {
    setBusy(true);
    try {
      const r = await rotateFn();
      const url = `${origin}/api/public/hooks/lead/${r.tenant_id}?token=${r.token}`;
      setComputedUrl(url);
      if (!row.is_connected) await toggleFn({ data: { provider: "godaddy", connected: true } });
      toast.success("Webhook URL generated");
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!computedUrl) return;
    await navigator.clipboard.writeText(computedUrl);
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };

  const disconnect = async () => {
    await toggleFn({ data: { provider: "godaddy", connected: false } });
    setComputedUrl(null);
    onChanged();
  };

  const test = async () => {
    setTesting(true);
    try {
      await testFn({ data: { origin } });
      toast.success("Test lead sent — check the Leads page");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Test failed");
    } finally { setTesting(false); }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="p-4 rounded-lg bg-clay-50 ring-1 ring-black/5 space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Website lead capture</p>
          <p className="text-xs text-muted-foreground mt-1">
            Keep this existing URL private. Your website service can forward mapped submissions here.
            Submissions are saved as Leads only and never create customers automatically. The only email is the optional customer acknowledgment below.
            Keep Cloudflare forwarding disabled until publication and explicit approval. Existing Outlook delivery stays unchanged.
          </p>
        </div>
        {computedUrl ? (
          <>
            <div className="flex gap-2">
              <input readOnly value={computedUrl} className="flex-1 font-mono text-xs px-3 py-2 rounded-lg bg-background border border-input" />
              <Button variant="outline" onClick={copy}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={test} disabled={testing} className="bg-brand text-brand-foreground hover:opacity-90">
                {testing ? "Testing…" : "Test Webhook"}
              </Button>
              <Button variant="outline" onClick={generate} disabled={busy}>Rotate URL</Button>
              <Button variant="ghost" onClick={disconnect}>Disable</Button>
            </div>
            <div className="text-xs text-muted-foreground pt-2 border-t border-border/40">
              <p className="font-medium text-foreground mb-2">Cloudflare forwarding preparation — not activated</p>
              <ol className="list-decimal ml-5 space-y-1">
                <li>Store the existing full URL as a secret in the Cloudflare website service. Do not rotate it or include it in public page code.</li>
                <li>Prepare a server-side <code>POST</code> with <code>Content-Type: application/json</code>.</li>
                <li>Map <code>Name → name</code>, <code>Email → email</code>, <code>Phone → phone</code>, <code>Service → service</code>, and <code>Notes → message</code>; set <code>source</code> to <code>website</code>.</li>
                <li>Map City → city, Frequency → frequency, Size → property_size and Date → requested_service_date. Send complete Notes → message; do not shorten notes. Keep Fax as the website's spam-trap field.</li>
                <li>Include a unique submission_id for each submission and reuse it on retries; send submitted_at as an ISO timestamp with timezone. The app saves Leads only and sends no notifications. Keep forwarding disabled until publication and explicit activation approval; preserve existing Outlook delivery.</li>
              </ol>
            </div>
          </>
        ) : (
          <Button onClick={generate} disabled={busy} className="bg-brand text-brand-foreground hover:opacity-90">
            <Link2 className="size-4 mr-1.5" /> Generate webhook URL
          </Button>
        )}
      </div>
      <WebsiteAckSection />
    </div>
  );
}

const ACK_FIELDS = [
  ["business_name", "Business name shown to customers"], ["reply_to", "Replies go to"], ["phone", "Phone in the sign-off"],
  ["website", "Website in the sign-off"], ["logo_url", "Logo web address"], ["accent_color", "Color (for example #0b6e4f)"],
] as const;
type AckDetails = Pick<WebsiteAckSettings, "business_name" | "sign_off" | "reply_to" | "phone" | "website" | "logo_url" | "accent_color">;

function WebsiteAckSection() {
  const qc = useQueryClient();
  const getFn = useServerFn(getWebsiteAckSettings);
  const saveFn = useServerFn(saveWebsiteAckSettings);
  const { data, isLoading } = useQuery({ queryKey: ["website-ack-settings"], queryFn: () => getFn() });
  const [asking, setAsking] = useState(false);
  const [approved, setApproved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<AckDetails | null>(null);
  const enabled = data?.enabled === true;
  const details: AckDetails | null = draft ?? data ?? null;

  const save = async (input: { enabled?: boolean; details?: AckDetails }, done: string) => {
    setSaving(true);
    try {
      const saved = await saveFn({ data: { ...input, confirmed: input.enabled === true && approved } });
      qc.setQueryData(["website-ack-settings"], saved);
      if (input.details) setDraft(null);
      toast.success(input.enabled === undefined ? done : saved.enabled ? "Estimate acknowledgments are on" : "Estimate acknowledgments are off");
      setAsking(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The setting could not be saved.");
    } finally { setSaving(false); setApproved(false); }
  };

  return (
    <div className="p-4 rounded-lg bg-clay-50 ring-1 ring-black/5 space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <Label htmlFor="website-ack" className="font-medium">Enable Website Estimate Acknowledgments</Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isLoading ? "Checking…" : enabled
              ? "On — each new website estimate request with an email address gets one acknowledgment email."
              : "Off — no acknowledgment emails are sent. Website leads are still saved."}
          </p>
          {data?.changed_at && (
            <p className="text-xs text-muted-foreground mt-0.5">
              Last turned {enabled ? "on" : "off"} by {data.changed_by_name ?? "a team member"} on {new Date(data.changed_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.
            </p>
          )}
          {data && !data.can_manage && <p className="text-xs text-muted-foreground mt-0.5">Only owners and managers can change this.</p>}
        </div>
        <Switch
          id="website-ack"
          checked={enabled}
          disabled={isLoading || saving || !data?.can_manage}
          onCheckedChange={(next) => { if (next) { setApproved(false); setAsking(true); } else void save({ enabled: false }, ""); }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        This setting applies to this business only. Repeated deliveries of the same request, hand-entered leads, earlier leads and Practice Mode never send an email.
        Each email carries an unsubscribe link; someone who uses it stops receiving every app email from this business except sign-in emails.
      </p>
      {details && data?.can_manage && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium text-foreground">Email details for this business</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {ACK_FIELDS.map(([key, label]) => (
              <label key={key} className="grid gap-1 min-w-0">
                <span className="text-muted-foreground">{label}</span>
                <input value={details[key]} maxLength={500} onChange={(e) => setDraft({ ...details, [key]: e.target.value })}
                  className="px-3 py-2 rounded-lg bg-background border border-input text-sm min-w-0" />
              </label>
            ))}
            <label className="grid gap-1 sm:col-span-2">
              <span className="text-muted-foreground">Sign-off (one line each)</span>
              <textarea value={details.sign_off} rows={2} maxLength={300} onChange={(e) => setDraft({ ...details, sign_off: e.target.value })}
                className="px-3 py-2 rounded-lg bg-background border border-input text-sm" />
            </label>
          </div>
          <Button variant="outline" className="mt-3" disabled={!draft || saving} onClick={() => draft && void save({ details: draft }, "Email details saved")}>
            {saving ? "Saving…" : "Save email details"}
          </Button>
        </details>
      )}

      <AlertDialog open={asking} onOpenChange={(open) => { if (!saving) { setAsking(open); if (!open) setApproved(false); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enable website estimate acknowledgments?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>From now on, each new website estimate request with an email address automatically receives one acknowledgment email from this business. Requests received earlier are not emailed. Your name and the time are recorded.</p>
                <label className="flex items-start gap-2 text-foreground">
                  <Checkbox className="mt-0.5" checked={approved} onCheckedChange={(v) => setApproved(v === true)} />
                  <span>I approve sending this automatic acknowledgment to people who submit a website estimate request.</span>
                </label>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <Button onClick={() => void save({ enabled: true }, "")} disabled={!approved || saving}>{saving ? "Saving…" : "Enable acknowledgments"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}


function VenmoSection({ onChanged }: { onChanged: () => void }) {
  const qc = useQueryClient();
  const getFn = useServerFn(getVenmoSettings);
  const saveFn = useServerFn(saveVenmoSettings);
  const toggleFn = useServerFn(setIntegrationConnected);

  const { data } = useQuery({ queryKey: ["venmo-settings"], queryFn: () => getFn() });
  const [handle, setHandle] = useState("");
  const [testMode, setTestMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (data && !initialized) {
      setHandle(data.handle ?? "");
      setTestMode(data.test_mode);
      setInitialized(true);
    }
  }, [data, initialized]);

  const save = async () => {
    const clean = handle.trim().replace(/^@/, "");
    if (!clean) { toast.error("Enter your Venmo handle"); return; }
    setBusy(true);
    try {
      await saveFn({ data: { handle: clean, test_mode: testMode } });
      toast.success("Venmo settings saved");
      qc.invalidateQueries({ queryKey: ["venmo-settings"] });
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const disconnect = async () => {
    if (!confirm("Disconnect Venmo? Pay-link buttons on invoices will stop working.")) return;
    setBusy(true);
    try {
      await toggleFn({ data: { provider: "venmo", connected: false } });
      toast.success("Venmo disconnected");
      qc.invalidateQueries({ queryKey: ["venmo-settings"] });
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-4 p-4 rounded-lg bg-clay-50 ring-1 ring-black/5 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        {data?.is_connected ? (
          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-green-100 text-green-800 font-medium">Connected</span>
        ) : (
          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-clay-200 text-muted-foreground font-medium">Not connected</span>
        )}
        {data?.test_mode && (
          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">Test mode</span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Venmo's Business API is closed to most integrators, so WRRCS.com uses Venmo pay-link deep links: a
        <code className="mx-1 px-1 rounded bg-clay-200 text-[11px]">venmo.com/&lt;handle&gt;</code>
        URL that opens the Venmo app pre-filled with the invoice amount and number. You mark payments as received manually from the invoice.
      </p>
      <div>
        <Label className="text-xs">Your Venmo handle</Label>
        <div className="flex gap-2 mt-1">
          <div className="flex-1 flex items-center rounded-lg border border-input bg-background px-3">
            <span className="text-muted-foreground text-sm">@</span>
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="WashRinseRepeat"
              className="flex-1 bg-transparent py-2 text-sm outline-none"
            />
          </div>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={testMode}
          onChange={(e) => setTestMode(e.target.checked)}
          className="size-4 rounded border-input"
        />
        <span>Test mode — prefix notes with <code className="px-1 rounded bg-clay-200 text-[11px]">[TEST]</code> and skip real payment tracking</span>
      </label>
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy} className="bg-brand text-brand-foreground hover:opacity-90">
          {data?.is_connected ? "Save" : "Connect Venmo"}
        </Button>
        {data?.is_connected && (
          <Button variant="outline" onClick={disconnect} disabled={busy}>Disconnect</Button>
        )}
      </div>
    </div>
  );
}

function TurnoSection() {
  const qc = useQueryClient();
  const statusFn = useServerFn(getTurnoStatus);
  const connectFn = useServerFn(connectTurno);
  const rotateFn = useServerFn(rotateTurnoSecret);
  const timingFn = useServerFn(updateTurnoTiming);
  const disconnectFn = useServerFn(disconnectTurno);
  const errorsFn = useServerFn(listIntegrationErrors);
  const resolveFn = useServerFn(resolveIntegrationError);

  const { data: status } = useQuery({ queryKey: ["turno-status"], queryFn: () => statusFn() });
  const { data: allErrors = [] } = useQuery({ queryKey: ["integration-errors"], queryFn: () => errorsFn() });
  const turnoErrors = allErrors.filter((e) => e.source === "turno");

  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [grace, setGrace] = useState<number | null>(null);
  const [duration, setDuration] = useState<number | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const webhookUrl = status?.tenant_id ? `${origin}/api/public/hooks/turno/${status.tenant_id}` : "";

  const connect = async () => {
    setBusy(true);
    try {
      await connectFn();
      toast.success("Turno webhook enabled — copy the URL and secret into Turno");
      qc.invalidateQueries({ queryKey: ["turno-status"] });
      qc.invalidateQueries({ queryKey: ["integrations"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setBusy(false); }
  };

  const rotate = async () => {
    if (!confirm("Rotate the webhook secret? Turno webhooks using the old secret will start failing until you update Turno.")) return;
    setBusy(true);
    try {
      await rotateFn();
      toast.success("New secret generated — update Turno with the new value");
      qc.invalidateQueries({ queryKey: ["turno-status"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setBusy(false); }
  };

  const disconnect = async () => {
    if (!confirm("Disconnect Turno? Incoming webhooks will be rejected until you reconnect.")) return;
    setBusy(true);
    try {
      await disconnectFn();
      toast.success("Turno disconnected");
      qc.invalidateQueries({ queryKey: ["turno-status"] });
      qc.invalidateQueries({ queryKey: ["integrations"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setBusy(false); }
  };

  const saveTiming = async () => {
    const g = grace ?? status?.grace_hours ?? 2;
    const d = duration ?? status?.duration_hours ?? 3;
    try {
      await timingFn({ data: { grace_hours: g, duration_hours: d } });
      toast.success("Timing saved");
      qc.invalidateQueries({ queryKey: ["turno-status"] });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
  };

  const copyUrl = async () => { await navigator.clipboard.writeText(webhookUrl); setCopiedUrl(true); setTimeout(() => setCopiedUrl(false), 1500); };
  const copySecret = async () => {
    if (!status?.webhook_secret) return;
    await navigator.clipboard.writeText(status.webhook_secret);
    setCopiedSecret(true); setTimeout(() => setCopiedSecret(false), 1500);
  };

  const resolve = async (id: string) => {
    try { await resolveFn({ data: { id } }); qc.invalidateQueries({ queryKey: ["integration-errors"] }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="p-4 rounded-lg bg-clay-50 ring-1 ring-black/5 space-y-3">
        {!status?.connected ? (
          <>
            <p className="text-xs text-muted-foreground">
              WRRCS.com listens for Turno reservation webhooks and auto-schedules turnovers. No Turno API key required —
              you'll paste a webhook URL and secret into Turno (or a Zapier/Make step forwarding Turno events).
            </p>
            <Button onClick={connect} disabled={busy} className="bg-brand text-brand-foreground hover:opacity-90">
              <Link2 className="size-4 mr-1.5" /> Enable Turno webhook
            </Button>
          </>
        ) : (
          <>
            <div>
              <Label className="text-xs">Webhook URL (paste into Turno)</Label>
              <div className="flex gap-2 mt-1">
                <input readOnly value={webhookUrl} className="flex-1 font-mono text-xs px-3 py-2 rounded-lg bg-background border border-input" />
                <Button variant="outline" onClick={copyUrl}>{copiedUrl ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
              </div>
            </div>
            <div>
              <Label className="text-xs">Signing secret (paste into Turno)</Label>
              <div className="flex gap-2 mt-1">
                <input readOnly value={status.webhook_secret ?? ""} className="flex-1 font-mono text-xs px-3 py-2 rounded-lg bg-background border border-input" />
                <Button variant="outline" onClick={copySecret}>{copiedSecret ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Turno should send <code>X-Turno-Signature</code> = hex(HMAC-SHA256(body, secret)).
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Grace period after checkout (hours)</Label>
                <input type="number" min={0} max={24} step={0.5}
                  defaultValue={status.grace_hours}
                  onChange={(e) => setGrace(Number(e.target.value))}
                  className="w-full mt-1 px-3 py-2 rounded-lg bg-background border border-input text-sm" />
              </div>
              <div>
                <Label className="text-xs">Default turnover duration (hours)</Label>
                <input type="number" min={0.5} max={24} step={0.5}
                  defaultValue={status.duration_hours}
                  onChange={(e) => setDuration(Number(e.target.value))}
                  className="w-full mt-1 px-3 py-2 rounded-lg bg-background border border-input text-sm" />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={saveTiming} className="bg-brand text-brand-foreground hover:opacity-90">Save timing</Button>
              <Button variant="outline" onClick={rotate} disabled={busy}><RefreshCw className="size-3 mr-1" /> Rotate secret</Button>
              <Button variant="ghost" onClick={disconnect} disabled={busy}>Disconnect</Button>
            </div>
          </>
        )}
      </div>

      {turnoErrors.length > 0 && (
        <div className="p-4 rounded-lg bg-destructive/5 ring-1 ring-destructive/20 space-y-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-destructive" />
            <p className="text-sm font-medium text-destructive">{turnoErrors.length} Turno event{turnoErrors.length === 1 ? "" : "s"} need attention</p>
          </div>
          <ul className="space-y-2">
            {turnoErrors.map((e) => (
              <li key={e.id} className="flex items-start gap-3 text-sm">
                <div className="flex-1 min-w-0">
                  <div className="text-xs text-muted-foreground">{new Date(e.created_at).toLocaleString()}</div>
                  <div>{e.error_message}</div>
                </div>
                <Button size="sm" variant="outline" onClick={() => resolve(e.id)}>Mark resolved</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

