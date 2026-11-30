import { describe, expect, it } from "vitest";
import { jobNotesAndAccess } from "../../src/lib/job-notes";

describe("appointment notes shown when a job opens", () => {
  it("puts the unit from job notes above the access fields", () => {
    const { rows } = jobNotesAndAccess({
      notes: "Padden Creek # K-102  2 bed 2 bath",
      property_specs: {
        key_location: "Lockbox 4417",
        access_notes: "Side door, code 4417#",
        pets: null,
        parking_notes: "",
        special_instructions: null,
      },
      client_notes: [],
    });
    expect(rows).toEqual([
      { label: "Job notes", text: "Padden Creek # K-102  2 bed 2 bath" },
      { label: "Door / key", text: "Lockbox 4417" },
      { label: "Access notes", text: "Side door, code 4417#" },
    ]);
  });

  it("drops blank access fields instead of showing empty rows", () => {
    const { rows, hasAny } = jobNotesAndAccess({
      notes: "   ",
      property_specs: { key_location: null, access_notes: "  ", pets: null, parking_notes: null, special_instructions: null },
      client_notes: [],
    });
    expect(rows).toEqual([]);
    expect(hasAny).toBe(false);
  });

  it("still counts a client note as something worth showing", () => {
    const { hasAny, clientNotes } = jobNotesAndAccess({
      notes: null,
      property_specs: null,
      client_notes: [{ id: "n1", note: "Gate is sticky — lift while opening", created_at: "2026-11-01T18:00:00.000Z" }],
    });
    expect(clientNotes).toHaveLength(1);
    expect(hasAny).toBe(true);
  });
});
