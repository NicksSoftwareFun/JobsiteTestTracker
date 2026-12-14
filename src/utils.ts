// Small shared helpers.

interface SaveFilePickerOptions {
  suggestedName?: string;
  id?: string;
  startIn?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
}
type ShowSaveFilePicker = (opts?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;

export type SaveResult = 'saved' | 'downloaded' | 'fallback' | 'cancelled';

/**
 * Save a Blob, letting the user choose the folder + filename when the browser
 * supports it (desktop Chromium/Edge via the File System Access API). Passing a
 * stable `id` makes the browser reopen the picker in the last-used folder, so
 * the location is remembered across saves and sessions. Where the picker isn't
 * available (iPad Safari, Firefox), it falls back to a normal download.
 *
 * The browser creates the (empty) file as soon as a location is picked, so a
 * failed write would otherwise leave a 0 KB file behind. Writes are retried
 * (cloud-sync clients like OneDrive or antivirus can briefly lock a new file)
 * and verified by size; if they still fail, the empty file is removed where
 * possible and the PDF goes to Downloads instead ('fallback').
 */
export async function saveFileWithPicker(
  blob: Blob,
  suggestedName: string,
  /** called once a location is picked and the file is being written */
  onWriting?: () => void,
): Promise<SaveResult> {
  if (!blob.size) throw new Error('The PDF came out empty, so nothing was saved. Please try again.');
  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePicker }).showSaveFilePicker;
  if (typeof picker !== 'function') {
    downloadBlob(blob, suggestedName);
    return 'downloaded';
  }

  let handle: FileSystemFileHandle;
  try {
    handle = await picker({
      suggestedName,
      id: 'qc-report-save', // Chromium remembers the folder per id
      startIn: 'documents',
      types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }],
    });
  } catch (e) {
    // Only a dismissed picker is a real cancel.
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    downloadBlob(blob, suggestedName);
    return 'downloaded';
  }

  onWriting?.();
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
      if ((await handle.getFile()).size === blob.size) return 'saved';
    } catch {
      /* retry below */
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, 700 * attempt));
  }

  await (handle as FileSystemFileHandle & { remove?: () => Promise<void> }).remove?.().catch(() => {});
  downloadBlob(blob, suggestedName);
  return 'fallback';
}

/** Trigger a browser download of a Blob under the given filename. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Total for a numeric table column: the sum of the rows, or for columns
 *  marked total: 'max' (like Hours) the largest value. */
export function columnTotal(rows: Record<string, string>[], col: { key: string; total?: 'sum' | 'max' }): number {
  const nums = rows
    .map((r) => parseFloat(String(r[col.key] ?? '').replace(/[^0-9.\-]/g, '')))
    .filter((n) => Number.isFinite(n));
  if (!nums.length) return 0;
  return col.total === 'max' ? Math.max(...nums) : nums.reduce((a, b) => a + b, 0);
}

/** "8" for whole numbers, "6.50" otherwise. */
export const formatTotal = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Display name for a report: "<template> - <title>" (title optional). */
export function reportDisplayName(templateName: string, reportTitle?: string): string {
  const t = reportTitle?.trim();
  return t ? `${templateName} - ${t}` : templateName;
}

/** Strip characters that are illegal in filenames, keeping spaces/dots/dashes. */
export function safeFileName(s: string): string {
  return s.replace(/[/\\?%*:|"<>]/g, '-').replace(/\s+/g, ' ').trim();
}

/** Normalize a photos field value (string[] legacy or PhotoItem[]) to items. */
export function normalizePhotos(v: unknown): { src: string; caption?: string }[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[])
    .map((it) =>
      typeof it === 'string'
        ? { src: it }
        : { src: (it as { src?: string }).src ?? '', caption: (it as { caption?: string }).caption },
    )
    .filter((x) => x.src);
}

export function uid(prefix = ''): string {
  return (
    prefix +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 8)
  );
}

/** YYYY-MM-DD for <input type="date"> */
export function todayISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Full weekday name for today, e.g. "Monday". Autofilled like the date. */
export function todayWeekday(): string {
  return new Date().toLocaleDateString(undefined, { weekday: 'long' });
}

/** HH:MM (24h) for <input type="time"> */
export function nowTime(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Human display for a stored date value (YYYY-MM-DD -> M/D/YYYY). */
export function displayDate(iso: string | undefined): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[2])}/${Number(m[3])}/${m[1]}`;
}

/** Human display for a 24h time value (HH:MM -> h:MM AM/PM). */
export function displayTime(hm: string | undefined): string {
  if (!hm) return '';
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm);
  if (!m) return hm;
  let h = Number(m[1]);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m[2]} ${ampm}`;
}
