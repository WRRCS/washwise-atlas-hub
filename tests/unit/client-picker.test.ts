import { describe, expect, it } from "vitest";
import { clientPickerOpenMode, clientPickerOptions, schedulableClients } from "@/lib/client-picker";

const clients = [
  { id: "c", first_name: "Zed", last_name: "Current", is_active: true },
  { id: "p", first_name: "Old", last_name: "Client", is_active: false },
  { id: "a", first_name: "aly", last_name: "& Jason", is_active: true },
  { id: "u", first_name: "Unknown", last_name: "", is_active: null },
];

describe("scheduling client dropdown", () => {
  it("lists only Current clients by default, alphabetically", () => {
    expect(clientPickerOptions(clients, "current").map((c) => c.id)).toEqual(["a", "c"]);
  });
  it("lists only Previous clients in the previous view", () => {
    expect(clientPickerOptions(clients, "previous").map((c) => c.id)).toEqual(["p"]);
  });
  it("never shows a client whose classification is missing", () => {
    const shown = [...clientPickerOptions(clients, "current"), ...clientPickerOptions(clients, "previous")];
    expect(shown.some((c) => c.id === "u")).toBe(false);
  });
  it("opens on Current unless a Previous client is already selected", () => {
    expect(clientPickerOpenMode(clients, "")).toBe("current");
    expect(clientPickerOpenMode(clients, "a")).toBe("current");
    expect(clientPickerOpenMode(clients, "p")).toBe("previous");
  });
  it("offers main addresses for Current clients plus the selected Previous client only", () => {
    expect(schedulableClients(clients, "").map((c) => c.id)).toEqual(["c", "a"]);
    expect(schedulableClients(clients, "p").map((c) => c.id)).toEqual(["c", "p", "a"]);
  });
});
