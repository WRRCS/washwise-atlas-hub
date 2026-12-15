/**
 * Client lists for scheduling forms. Uses the same classification as the
 * Clients page tabs: clients.is_active (true = Current, false = Previous).
 */
export type PickerClient = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  is_active?: boolean | null;
};

export type ClientPickerMode = "current" | "previous";

export function pickerClientName(client: PickerClient): string {
  return [client.first_name, client.last_name].filter(Boolean).join(" ").trim() || "Client";
}

/**
 * One classification at a time, alphabetical. A client whose classification is
 * missing appears in neither list, so the list can never fall back to everyone.
 */
export function clientPickerOptions<T extends PickerClient>(clients: T[], mode: ClientPickerMode): T[] {
  const wanted = mode === "current";
  return clients
    .filter((c) => c.is_active === wanted)
    .sort((a, b) => pickerClientName(a).localeCompare(pickerClientName(b), undefined, { sensitivity: "base", numeric: true }));
}

/** Which list to show when the dropdown opens: Current, unless a Previous client is already chosen. */
export function clientPickerOpenMode(clients: PickerClient[], selectedId: string): ClientPickerMode {
  const selected = selectedId ? clients.find((c) => c.id === selectedId) : undefined;
  return selected && selected.is_active === false ? "previous" : "current";
}

/** Clients whose main address may be offered as a property: Current ones plus the one already chosen. */
export function schedulableClients<T extends PickerClient>(clients: T[], selectedId: string): T[] {
  return clients.filter((c) => c.is_active === true || (!!selectedId && c.id === selectedId));
}
