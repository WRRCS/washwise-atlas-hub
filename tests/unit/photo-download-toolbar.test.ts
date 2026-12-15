import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { usePhotoDownloads } from "@/components/photo-download-controls";
import type { DownloadPhoto, PhotoExportContext } from "@/lib/photo-downloads";

const photos: DownloadPhoto[] = [
  { id: "p1", storage_path: "a/1.jpg", url: null, uploaded_by: "u1", uploader_name: "Zoe", photo_type: "before" },
  { id: "p2", storage_path: "a/2.jpg", url: null, uploaded_by: "u1", uploader_name: "Zoe", photo_type: "after" },
];
const context: PhotoExportContext = { date: "2026-12-15", property: "Airstream" };

function Toolbar({ showDownloadAll, allCleaners }: { showDownloadAll?: boolean; allCleaners?: boolean }) {
  const { toolbar } = usePhotoDownloads(photos, context, { showDownloadAll, allCleaners });
  return createElement("div", null, toolbar);
}

const render = (props: { showDownloadAll?: boolean; allCleaners?: boolean }) =>
  renderToStaticMarkup(createElement(Toolbar, props));

describe("appointment photo toolbar", () => {
  it("hides the Download all button when a manager reviews an appointment", () => {
    const html = render({ showDownloadAll: false });
    expect(html).not.toContain("Download all");
    expect(html).toContain("Select all");
    expect(html).toContain("BEFORE (1)");
    expect(html).toContain("AFTER (1)");
  });

  it("hides the all-cleaners Download all button on the combined appointment view", () => {
    const html = render({ showDownloadAll: false, allCleaners: true });
    expect(html).not.toContain("Download all cleaners");
    expect(html).toContain("Select all");
  });

  it("keeps the Download all button for cleaners", () => {
    expect(render({})).toContain("Download all (2)");
  });
});
