/** Notes a cleaner needs the moment an appointment opens: which unit, which door, what to watch for. */
export type JobAccessSpecs = {
  key_location: string | null;
  access_notes: string | null;
  pets: string | null;
  parking_notes: string | null;
  special_instructions: string | null;
};

export type JobNoteRow = { label: string; text: string };

export type JobNotesSource = {
  notes?: string | null;
  property_specs?: JobAccessSpecs | null;
  client_notes?: Array<{ id: string; note: string; created_at: string }> | null;
};

/** Job notes first (that is where the unit number lives), then the client's access fields, blanks dropped. */
export function jobNotesAndAccess(job: JobNotesSource) {
  const rows: JobNoteRow[] = [];
  if (job.notes?.trim()) rows.push({ label: "Job notes", text: job.notes.trim() });
  const s = job.property_specs;
  if (s) {
    for (const [label, value] of [
      ["Door / key", s.key_location],
      ["Access notes", s.access_notes],
      ["Pets", s.pets],
      ["Parking", s.parking_notes],
      ["Special instructions", s.special_instructions],
    ] as const) {
      if (value?.trim()) rows.push({ label, text: value.trim() });
    }
  }
  const clientNotes = job.client_notes ?? [];
  return { rows, clientNotes, hasAny: rows.length > 0 || clientNotes.length > 0 };
}

/** The unit typed in New Job's Apartment box is saved as an "Apartment: X" line in job notes. */
export function jobApartment(notes: string | null | undefined): string | null {
  const m = notes?.match(/^\s*Apartment:\s*(.+?)\s*$/im);
  return m ? m[1] : null;
}
