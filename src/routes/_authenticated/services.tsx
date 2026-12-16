import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { AppShell, PageHeader, BrandButton } from "@/components/app-shell";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Pencil, Trash2, Clock } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import {
  listServiceTypes, createServiceType, updateServiceType, deleteServiceType,
} from "@/lib/entities.functions";

const servicesQO = queryOptions({
  queryKey: ["service-types"],
  queryFn: () => listServiceTypes(),
});

export const Route = createFileRoute("/_authenticated/services")({
  head: () => ({ meta: [
    { title: "Service Types | WRRCS.com" },
    { name: "description", content: "Manage cleaning service types and their scheduled durations." },
    { property: "og:title", content: "Service Types | WRRCS.com" },
    { property: "og:description", content: "Manage cleaning service types and their scheduled durations." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(servicesQO),
  component: ServicesPage,
});

type ServiceType = {
  id: string;
  name: string;
  default_duration_minutes: number;
  description: string | null;
  color: string;
  active: boolean;
  is_taxable: boolean;
};

type FormState = {
  id?: string;
  name: string;
  hours: string;
  minutes: string;
  description: string;
  color: string;
  is_taxable: boolean;
};

const EMPTY: FormState = {
  name: "",
  hours: "2",
  minutes: "0",
  description: "",
  color: "#6366f1",
  is_taxable: false,
};

function ServicesPage() {
  const { data } = useSuspenseQuery(servicesQO);
  const router = useRouter();
  const createFn = useServerFn(createServiceType);
  const updateFn = useServerFn(updateServiceType);
  const deleteFn = useServerFn(deleteServiceType);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);

  const openNew = () => { setForm(EMPTY); setOpen(true); };
  const openEdit = (s: ServiceType) => {
    setForm({
      id: s.id,
      name: s.name,
      hours: String(Math.floor(s.default_duration_minutes / 60)),
      minutes: String(s.default_duration_minutes % 60),
      description: s.description ?? "",
      color: s.color,
      is_taxable: s.is_taxable,
    });
    setOpen(true);
  };

  const save = async () => {
    const duration = Number(form.hours) * 60 + Number(form.minutes);
    if (form.minutes.trim() === "" || !Number.isInteger(Number(form.minutes)) || Number(form.minutes) < 0 || Number(form.minutes) > 59 || !Number.isInteger(duration) || duration < 1 || duration > 1440) {
      toast.error("Choose a duration between 1 minute and 24 hours");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        default_duration_minutes: duration,
        description: form.description,
        color: form.color,
        is_taxable: form.is_taxable,
      };
      if (form.id) {
        await updateFn({ data: { ...payload, id: form.id } });
        toast.success("Service updated");
      } else {
        await createFn({ data: payload });
        toast.success("Service created");
      }
      setOpen(false);
      router.invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (s: ServiceType) => {
    if (!confirm(`Delete "${s.name}"?`)) return;
    try {
      await deleteFn({ data: { id: s.id } });
      toast.success("Service deleted");
      router.invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete");
    }
  };

  const services = data as ServiceType[];

  return (
    <AppShell>
      <PageHeader
        title="Service Types"
        subtitle="Catalog of cleaning services you offer"
        action={<BrandButton onClick={openNew}>New service</BrandButton>}
      />
      <div className="max-w-6xl mx-auto w-full px-6 md:px-8 py-8">
        {services.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground text-sm">No services yet.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {services.map((s) => (
              <div key={s.id} className="bg-card rounded-xl ring-1 ring-border overflow-hidden shadow-sm hover:shadow-md transition-shadow">
                <div className="h-2" style={{ backgroundColor: s.color }} />
                <div className="p-5">
                  <div className="flex items-center gap-2.5 mb-3">
                    <div className="size-3 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                    <h3 className="font-medium tracking-tight truncate">{s.name}</h3>
                  </div>
                  {s.description && (
                    <p className="text-sm text-muted-foreground mb-4 line-clamp-2">{s.description}</p>
                  )}
                  <div className="flex items-center gap-4 text-sm text-muted-foreground mb-4">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="size-3.5" />
                      {formatDuration(s.default_duration_minutes)}
                    </span>
                    <span>{s.is_taxable ? "Tax setting enabled" : "No default sales tax"}</span>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => openEdit(s)}>
                      <Pencil className="size-3.5 mr-1.5" /> Edit
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => remove(s)} className="text-destructive hover:text-destructive">
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form.id ? "Edit service" : "New service"}</DialogTitle>
            <DialogDescription>Set the default duration for this service.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Residential Clean" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="service-hours">Hours</Label>
                <Select value={form.hours} onValueChange={(hours) => setForm({ ...form, hours, minutes: hours === "24" ? "0" : form.minutes })}>
                  <SelectTrigger id="service-hours"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 25 }, (_, n) => <SelectItem key={n} value={String(n)}>{n} {n === 1 ? "hour" : "hours"}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="service-minutes">Minutes</Label>
                <Input id="service-minutes" type="number" min={0} max={form.hours === "24" ? 0 : 59} step={1} value={form.minutes}
                  onChange={(e) => setForm({ ...form, minutes: e.target.value })} />
              </div>
            </div>
            <div>
              <Label htmlFor="desc">Description</Label>
              <Textarea id="desc" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="flex items-start gap-3 rounded-lg border border-border/60 p-3">
              <Switch id="service-taxable" checked={form.is_taxable} onCheckedChange={(is_taxable) => setForm({ ...form, is_taxable })} />
              <div>
                <Label htmlFor="service-taxable">Taxable service or product</Label>
                <p className="mt-1 text-xs text-muted-foreground">Off for ordinary janitorial cleaning. Invoices still start at 0% tax unless you enter a rate.</p>
              </div>
            </div>
            <div>
              <Label htmlFor="color">Color</Label>
              <div className="flex items-center gap-3">
                <input id="color" type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })}
                  className="size-10 rounded-lg border border-input cursor-pointer" />
                <Input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className="flex-1" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving || !form.name.trim()}>{saving ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

function formatDuration(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}
