import { useT, activeLocales } from "@/lib/i18n";
import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AppShell, PageHeader, BrandButton } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Minus, Plus, Trash2, PackagePlus, Pencil, ChevronDown, ChevronRight } from "lucide-react";
import { toggleCaddyEmployee, uniqueCaddyEmployees } from "@/lib/caddy-expansion";
import {
  getCaddyOverview, saveCaddyItem, setCaddyLevel, deleteCaddyItem, sendCaddyUpdate,
  stockCaddyFromTemplate, saveCaddyTemplateItem, deleteCaddyTemplateItem,
  type CaddyItem, type CaddyEmployee, type CaddyTemplateItem,
} from "@/lib/caddy.functions";

const caddyQO = queryOptions({ queryKey: ["caddies"], queryFn: () => getCaddyOverview() });

export const Route = createFileRoute("/_authenticated/caddies")({
  loader: ({ context }) => context.queryClient.ensureQueryData(caddyQO),
  component: CaddiesPage,
  head: () => ({
    meta: [
      { title: "Caddy supplies | WRRCS" },
      { name: "description", content: "Track what every cleaner carries in their caddy and restock it in a tap." },
      { property: "og:title", content: "Caddy supplies" },
      { property: "og:description", content: "Track what every cleaner carries in their caddy and restock it in a tap." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  errorComponent: ({ error }) => (
    <AppShell><div className="p-8 text-red-600">Error: {(error as Error).message}</div></AppShell>
  ),
});

const UNITS = ["each", "can", "bottle", "roll", "pack", "box"];

const LEVELS = [
  { pct: 100, label: "Full" },
  { pct: 75, label: "3/4" },
  { pct: 50, label: "Half" },
  { pct: 25, label: "1/4" },
  { pct: 0, label: "Out" },
];

function CaddiesPage() {
  const { data } = useSuspenseQuery(caddyQO);
  const saveItem = useServerFn(saveCaddyItem);
  const setLevel = useServerFn(setCaddyLevel);
  const delItem = useServerFn(deleteCaddyItem);
  const stock = useServerFn(stockCaddyFromTemplate);
  const sendUpdate = useServerFn(sendCaddyUpdate);
  const [sending, setSending] = useState(false);
  const onSendUpdate = async () => {
    setSending(true);
    try { await sendUpdate(); toast.success(t("Supplies update sent to the office")); }
    catch (e) { toast.error(e instanceof Error ? e.message : t("Failed")); }
    finally { setSending(false); }
  };
  const t = useT();

  const [addFor, setAddFor] = useState<CaddyEmployee | null>(null);
  const [editItem, setEditItem] = useState<CaddyItem | null>(null);
  const [showTemplate, setShowTemplate] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [seen, setSeen] = useState<Record<string, string>>({});
  useEffect(() => {
    try { setSeen(JSON.parse(localStorage.getItem(`caddy-seen-${data.myId}`) || "{}")); } catch { /* ignore */ }
  }, [data.myId]);
  const lastUpdate = (emp: CaddyEmployee) =>
    emp.items.reduce<string>((m, i) => (i.updated_at && i.updated_at > m ? i.updated_at : m), "");
  const isNew = (emp: CaddyEmployee) => {
    if (!data.isManager || emp.id === data.myId) return false;
    const last = lastUpdate(emp);
    return !!last && (!seen[emp.id] || last > seen[emp.id]);
  };
  const markSeen = (emp: CaddyEmployee) => {
    const next = { ...seen, [emp.id]: lastUpdate(emp) || new Date().toISOString() };
    setSeen(next);
    try { localStorage.setItem(`caddy-seen-${data.myId}`, JSON.stringify(next)); } catch { /* ignore */ }
  };

  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["caddies"] }); };

  const pickLevel = async (item: CaddyItem, pct: number) => {
    qc.setQueryData(caddyQO.queryKey, (old: any) => old && ({
      ...old,
      employees: old.employees.map((e: CaddyEmployee) => ({
        ...e,
        items: e.items.map((i) => (i.id === item.id ? { ...i, level_pct: pct } : i)),
      })),
    }));
    try {
      await setLevel({ data: { id: item.id, level_pct: pct } });
      refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : t("Failed")); }
  };

  const onDelete = async (item: CaddyItem) => {
    if (!confirm(t("Remove \"{name}\" from this caddy?").replace("{name}", item.name))) return;
    try {
      await delItem({ data: { id: item.id } });
      toast.success(t("Removed"));
      refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : t("Failed")); }
  };

  const onStock = async (emp: CaddyEmployee) => {
    try {
      const res = await stock({ data: { employee_id: emp.id } });
      toast.success(res.added ? t(res.added === 1 ? "Added {n} standard item" : "Added {n} standard items").replace("{n}", String(res.added)) : t("Already has every standard item"));
      refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : t("Failed")); }
  };

  return (
    <AppShell>
      <PageHeader
        title={t("Caddy supplies")}
        subtitle={t("Tap how full each item is — Full, 3/4, Half, 1/4 or Out")}
        action={data.isManager ? (
          <BrandButton onClick={() => setShowTemplate(true)}>
            <Pencil className="size-4 mr-1.5" />{t("Standard caddy list")}
          </BrandButton>
        ) : undefined}
      />
      <div className="max-w-5xl mx-auto w-full px-6 md:px-8 py-8 space-y-6">
        {data.employees.length === 0 && (
          <div className="text-muted-foreground">{t("No team members yet.")}</div>
        )}
        {uniqueCaddyEmployees(data.employees).map((emp) => (
          <div key={emp.id} data-employee-id={emp.id} className={`bg-white rounded-xl overflow-hidden ${isNew(emp) ? "ring-2 ring-amber-400" : "ring-1 ring-black/5"}`}>
            <div className={`px-4 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-3 ${isNew(emp) ? "bg-amber-50" : ""}`}>
              <Button
                type="button"
                variant="ghost"
                className="h-auto min-h-11 w-full justify-start flex-wrap whitespace-normal gap-2 font-medium text-left"
                aria-expanded={expanded.has(emp.id)}
                aria-controls={`caddy-supplies-${emp.id}`}
                onClick={() => setExpanded((current) => toggleCaddyEmployee(current, emp.id))}
              >
                {expanded.has(emp.id) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                {emp.full_name}{emp.id === data.myId ? ` (${t("you")})` : ""}
                {isNew(emp) && (
                  <span className="text-[11px] font-semibold uppercase tracking-wide rounded-full bg-amber-400 text-amber-950 px-2 py-0.5">
                    {t("Updated")} {new Date(lastUpdate(emp)).toLocaleString(activeLocales()[0] ?? "en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </span>
                )}
              </Button>
            </div>
            {expanded.has(emp.id) && <div id={`caddy-supplies-${emp.id}`}>
              <div className="px-4 py-3 flex flex-wrap items-center gap-2">
                {isNew(emp) && (
                  <Button variant="ghost" size="sm" onClick={() => markSeen(emp)}>{t("Mark seen")}</Button>
                )}
                {data.isManager && <Button variant="outline" size="sm" onClick={() => onStock(emp)}>
                  <PackagePlus className="size-4 mr-1.5" />{t("Stock standard")}
                </Button>}
                {data.isManager && <Button variant="outline" size="sm" onClick={() => setAddFor(emp)}>
                  <Plus className="size-4 mr-1.5" />{t("Add item")}
                </Button>}
                {emp.id === data.myId && emp.items.length > 0 && (
                  <Button size="sm" onClick={onSendUpdate} disabled={sending}>
                    {sending ? t("Sending…") : t("Send supplies update")}
                  </Button>
                )}
              </div>
            {emp.items.length === 0 ? (
              <div className="px-4 py-8 text-center text-muted-foreground text-sm">
                {t(data.isManager ? "Caddy is empty — tap “Stock standard” to fill it with the standard list." : "No supplies assigned yet. Please ask the office to stock your caddy.")}
              </div>
            ) : (
              <ul className="divide-y divide-border/60">
                {emp.items.map((it) => (
                  <li key={it.id} className="px-4 py-3 flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[10rem]">
                      <div className="truncate">
                        {it.name}
                        {it.qty > 1 && <span className="text-muted-foreground text-sm"> ×{it.qty} {it.unit}</span>}
                      </div>
                      {it.notes && <div className="text-xs text-muted-foreground truncate">{it.notes}</div>}
                    </div>
                    <div className="flex items-center gap-1">
                      <div className="flex rounded-lg ring-1 ring-black/10 overflow-hidden">
                        {LEVELS.map((l) => {
                          const active = it.level_pct === l.pct;
                          return (
                            <button
                              key={l.pct}
                              type="button"
                              aria-pressed={active}
                              onClick={() => pickLevel(it, l.pct)}
                              className={`px-3 h-10 min-w-[2.75rem] text-xs touch-manipulation font-medium border-r last:border-r-0 border-black/10 transition-colors ${
                                active
                                  ? l.pct === 0
                                    ? "bg-red-600 text-white"
                                    : "bg-brand text-brand-foreground"
                                  : "bg-background hover:bg-muted"
                              }`}
                            >
                              {t(l.label)}
                            </button>
                          );
                        })}
                      </div>
                      {data.isManager && <Button variant="ghost" size="icon" className="size-8" aria-label={t("Edit")} onClick={() => setEditItem(it)}>
                        <Pencil className="size-4" />
                      </Button>}
                      {data.isManager && (
                        <Button variant="ghost" size="icon" className="size-8 text-red-600" onClick={() => onDelete(it)}>
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            </div>}
          </div>
        ))}
      </div>

      {data.isManager && (addFor || editItem) && (
        <ItemDialog
          item={editItem}
          employeeId={editItem?.employee_id ?? addFor?.id ?? ""}
          onClose={() => { setAddFor(null); setEditItem(null); }}
          onSaved={() => { setAddFor(null); setEditItem(null); refresh(); }}
          save={saveItem}
        />
      )}

      {data.isManager && showTemplate && (
        <TemplateDialog
          template={data.template}
          onClose={() => setShowTemplate(false)}
          onChanged={refresh}
        />
      )}
    </AppShell>
  );
}

function ItemDialog({ item, employeeId, onClose, onSaved, save }: {
  item: CaddyItem | null;
  employeeId: string;
  onClose: () => void;
  onSaved: () => void;
  save: (args: any) => Promise<any>;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState(item?.unit ?? "each");
  const [qty, setQty] = useState(String(item?.qty ?? 1));
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const t = useT();

  const submit = async () => {
    if (!name.trim()) { toast.error(t("Name is required")); return; }
    setBusy(true);
    try {
      await save({ data: { id: item?.id, employee_id: employeeId, name, unit, qty: Number(qty) || 0, notes: notes || null } });
      toast.success(t("Saved"));
      onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : t("Failed")); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t(item ? "Edit caddy item" : "Add caddy item")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("Item")}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Bar Keepers Friend" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("Quantity")}</Label>
              <Input type="text" inputMode="decimal" value={qty} onFocus={(e) => e.target.select()} onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ""))} />
            </div>
            <div>
              <Label>{t("Unit")}</Label>
              <select
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              >
                {UNITS.map((u) => <option key={u} value={u}>{t(u)}</option>)}
              </select>
            </div>
          </div>
          <div>
            <Label>{t("Notes (optional)")}</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("Cancel")}</Button>
          <BrandButton onClick={() => { if (!busy) void submit(); }}>{t("Save")}</BrandButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TemplateDialog({ template, onClose, onChanged }: {
  template: CaddyTemplateItem[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const save = useServerFn(saveCaddyTemplateItem);
  const remove = useServerFn(deleteCaddyTemplateItem);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("each");
  const [qty, setQty] = useState("1");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!name.trim()) { toast.error("Name is required"); return; }
    setBusy(true);
    try {
      await save({ data: { name, unit, default_qty: Number(qty) || 0 } });
      setName(""); setQty("1");
      toast.success("Added to the standard list");
      onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setBusy(false); }
  };

  const updateQty = async (t: CaddyTemplateItem, next: number) => {
    try {
      await save({ data: { id: t.id, name: t.name, unit: t.unit, default_qty: Math.max(0, next) } });
      onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
  };

  const del = async (t: CaddyTemplateItem) => {
    if (!confirm(`Remove "${t.name}" from the standard caddy list?`)) return;
    try {
      await remove({ data: { id: t.id } });
      toast.success("Removed");
      onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Standard caddy list</DialogTitle></DialogHeader>
        <ul className="max-h-72 overflow-auto divide-y divide-border/60 rounded-md ring-1 ring-black/5">
          {template.map((t) => (
            <li key={t.id} className="px-3 py-2 flex items-center gap-2">
              <span className="flex-1 truncate text-sm">{t.name}</span>
              <Button variant="outline" size="icon" className="size-7" onClick={() => updateQty(t, t.default_qty - 1)}>
                <Minus className="size-3.5" />
              </Button>
              <span className="w-16 text-center text-sm tabular-nums">{t.default_qty} {t.unit}</span>
              <Button variant="outline" size="icon" className="size-7" onClick={() => updateQty(t, t.default_qty + 1)}>
                <Plus className="size-3.5" />
              </Button>
              <Button variant="ghost" size="icon" className="size-7 text-red-600" onClick={() => del(t)}>
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
          {template.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">No standard items yet.</li>}
        </ul>
        <div className="grid grid-cols-[1fr_auto_auto] gap-2 items-end pt-2">
          <div>
            <Label>Add item</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Magic erasers" />
          </div>
          <div className="w-20">
            <Label>Qty</Label>
            <Input type="number" min={0} value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <div className="w-28">
            <Label>Unit</Label>
            <select
              className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            >
              {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <BrandButton onClick={() => { if (!busy) void add(); }}>Add</BrandButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
