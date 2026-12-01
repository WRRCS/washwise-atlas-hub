import { describe, it, expect } from "vitest";
import { jobApartment } from "@/lib/job-notes";
describe("jobApartment", () => {
  it("reads the Apartment line from notes", () => expect(jobApartment("Apartment: K-102\nBring vacuum")).toBe("K-102"));
  it("returns null without one", () => expect(jobApartment("Unit notes only")).toBeNull());
});
