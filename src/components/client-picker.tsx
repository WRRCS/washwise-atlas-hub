import { useState } from "react";
import { ArrowLeft, Check, ChevronDown, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { clientPickerOpenMode, clientPickerOptions, pickerClientName, type ClientPickerMode, type PickerClient } from "@/lib/client-picker";

/**
 * Searchable client dropdown for scheduling. Lists Current clients only; the
 * pinned footer switches to Previous clients for one-off cleanings. Every time
 * it opens it starts on Current again unless a Previous client is selected.
 */
export function ClientPicker({ clients, value, onChange }: { clients: PickerClient[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ClientPickerMode>("current");
  const [search, setSearch] = useState("");
  const selected = value ? clients.find((c) => c.id === value) : undefined;
  const options = clientPickerOptions(clients, mode);
  const switchTo = (next: ClientPickerMode) => { setMode(next); setSearch(""); };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) { setMode(clientPickerOpenMode(clients, value)); setSearch(""); }
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-label="Client"
          aria-expanded={open}
          className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm flex items-center justify-between gap-2 text-left"
        >
          <span className={selected ? "truncate" : "truncate text-muted-foreground"}>
            {selected ? pickerClientName(selected) : "Select a client…"}
            {selected && selected.is_active === false && <span className="ml-2 text-[10px] uppercase text-muted-foreground">previous</span>}
          </span>
          <ChevronDown className="size-4 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="p-0 w-(--radix-popover-trigger-width) min-w-64" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
        <Command>
          <CommandInput value={search} onValueChange={setSearch} placeholder={mode === "current" ? "Search clients…" : "Search previous clients…"} />
          {mode === "previous" && (
            <div className="px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground border-b">Previous clients</div>
          )}
          <CommandList className="max-h-64" data-testid={`client-picker-${mode}`}>
            <CommandEmpty>{mode === "current" ? "No current client found." : "No previous client found."}</CommandEmpty>
            {options.map((c) => (
              <CommandItem
                key={c.id}
                value={`${pickerClientName(c)} ${c.id}`}
                data-client-id={c.id}
                onSelect={() => { onChange(c.id); setOpen(false); }}
              >
                <Check className={c.id === value ? "size-4 mr-2" : "size-4 mr-2 opacity-0"} />
                {pickerClientName(c)}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
        <div className="border-t p-1">
          {mode === "current" ? (
            <button type="button" onClick={() => switchTo("previous")} className="w-full flex items-center gap-2 rounded-sm px-2 py-2 text-sm font-medium text-brand hover:bg-accent text-left">
              <Plus className="size-4" /> Select a Previous Client
            </button>
          ) : (
            <button type="button" onClick={() => switchTo("current")} className="w-full flex items-center gap-2 rounded-sm px-2 py-2 text-sm font-medium text-brand hover:bg-accent text-left">
              <ArrowLeft className="size-4" /> Back to Current Clients
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
