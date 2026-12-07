// Files the app makes for the share sheet (CSV downloads, brochure PDFs, the
// Excel template) all go in one cache folder, so they can be wiped on
// sign-out and on app start — they may hold the signed-in person's data.
import { Directory, File, Paths } from "expo-file-system";

const EXPORTS_FOLDER = "exports";

/** A file in the exports folder (the folder is made if needed). */
export function exportFile(fileName: string): File {
  const dir = new Directory(Paths.cache, EXPORTS_FOLDER);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, fileName);
}

// Older app versions wrote these straight into the cache folder.
const OLD_EXPORT_FILE = /\.(csv|pdf|xlsx)$/i;

/** Deletes every exported file. Never throws. */
export function clearExportFiles(): void {
  try {
    const dir = new Directory(Paths.cache, EXPORTS_FOLDER);
    if (dir.exists) dir.delete();
  } catch { /* nothing to clean, or the phone refused — try again next time */ }
  try {
    for (const item of new Directory(Paths.cache).list()) {
      if (item instanceof File && OLD_EXPORT_FILE.test(item.name)) {
        try { item.delete(); } catch { /* skip this one */ }
      }
    }
  } catch { /* cache not readable */ }
}
