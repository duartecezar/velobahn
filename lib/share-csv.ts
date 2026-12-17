/** A file made on the phone: the CSV export (lib/trips-csv.ts), or a backup (lib/backup.ts). */
export interface MadeFile {
  name: string;
  text: string;
  /** Its MIME type; a CSV without one. */
  type?: string;
}

/** Share the file when supported, otherwise download it; cancelling shares makes no download. */
export async function shareOrDownload(csv: MadeFile): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([csv.text], csv.name, { type: csv.type ?? "text/csv;charset=utf-8" });
  try {
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: csv.name });
      return "shared";
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError") return "cancelled";
    // Capability checks and sharing can both fail: try a download instead.
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = csv.name;
    (document.querySelector("dialog[open]") ?? document.body).append(link);
    link.click();
    return "downloaded";
  } finally {
    link.remove();
    // Give the browser time to consume the file before releasing it, even if clicking failed.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
