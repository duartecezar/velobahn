import type { CsvFile } from "./trips-csv";

/** Share the file when supported, otherwise download it; cancelling shares makes no download. */
export async function shareOrDownload(csv: CsvFile): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([csv.text], csv.name, { type: "text/csv;charset=utf-8" });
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
