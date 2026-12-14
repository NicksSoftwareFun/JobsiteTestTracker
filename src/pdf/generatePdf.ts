// Build the combined closeout PDF with pdf-lib:
//   page 1 = branded report on a SINGLE page, signatures included (schema-driven,
//            native text — crisp & legible, compact two-column layout)
//   page 2 = the marked-up drawing rendered as a high-resolution image
//
// Being schema-driven means custom templates render through the same path.

import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { Attachment, CheckboxPairValue, DrawingState, PhotoItem, Report, TableRow, Template, WeatherSnapshot } from '../types';
import { compass, iconKind, svgToPng, weatherIconSvg, windArrowSvg } from '../weather/icons';
import { formatUpdated } from '../weather/nws';
import { DEFAULT_CHOICES, legacyWeather } from '../components/FormFields';
import { displayDate, displayTime, normalizePhotos, reportDisplayName } from '../utils';
import logoUrl from '../assets/warwick-logo.png';

const NAVY = rgb(0.122, 0.227, 0.373);
const BLACK = rgb(0.1, 0.1, 0.1);
const LINE = rgb(0.6, 0.6, 0.6);

const GRAY = rgb(0.4, 0.4, 0.4);
const BAR = rgb(0.93, 0.94, 0.95);

/** pdf-lib's standard fonts only cover Latin-1; swap anything else for '?'. */
const latin1 = (t: string) => t.replace(/[^\u0000-\u00ff]/g, '?');

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 44;
const COL_GAP = 22;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  return new Uint8Array(await res.arrayBuffer());
}

function ellipsize(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t + '…', size) > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const rawLine of text.split('\n')) {
    let cur = '';
    for (const word of rawLine.split(/\s+/)) {
      const trial = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(trial, size) > maxWidth && cur) {
        lines.push(cur);
        cur = word;
      } else {
        cur = trial;
      }
    }
    lines.push(cur);
  }
  return lines;
}

function displayValue(type: string, value: unknown): string {
  if (type === 'date') return displayDate(value as string);
  if (type === 'time') return displayTime(value as string);
  return value == null ? '' : String(value);
}

export interface GenerateArgs {
  template: Template;
  report: Report;
  /** each drawing page (background + markup) composited to a PNG data URL */
  drawingImages?: string[];
  /** uploaded supporting documents, inserted before the drawings */
  attachments?: Attachment[];
  /** how many photos per page in the export (1, 2, or 4) */
  photosPerPage?: number;
}

export async function generateReportPdf({
  template,
  report,
  drawingImages = [],
  attachments = [],
  photosPerPage = 2,
}: GenerateArgs): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - 40;
  const contentW = PAGE_W - MARGIN * 2;
  const colW = (contentW - COL_GAP) / 2;

  const ensure = (needed: number) => {
    if (y - needed < MARGIN) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - 34;
    }
  };

  // --- Header: logo + title ---
  try {
    const logo = await doc.embedPng(await fetchBytes(logoUrl));
    const w = 180;
    const h = (logo.height / logo.width) * w;
    page.drawImage(logo, { x: MARGIN, y: y - h, width: w, height: h });
    y -= h + 18;
  } catch {
    /* logo optional */
  }
  const heading = reportDisplayName(template.name, report.reportTitle).toUpperCase();
  page.drawText(heading, { x: MARGIN, y, size: 13, font: bold, color: BLACK });
  y -= 22;

  // --- Two-column layout engine ---
  let col = 0;
  let pendingH = 0;

  const flushRow = () => {
    if (col === 1) {
      y -= pendingH;
      col = 0;
    }
  };

  const cell = (h: number, render: (x: number, top: number, w: number) => void) => {
    if (col === 1 && h !== pendingH) flushRow();
    if (col === 0) ensure(h);
    const x = MARGIN + col * (colW + COL_GAP);
    render(x, y, colW);
    if (col === 0) {
      col = 1;
      pendingH = h;
    } else {
      y -= h;
      col = 0;
    }
  };

  const fullRow = (h: number, render: (x: number, top: number, w: number) => void) => {
    flushRow();
    ensure(h);
    render(MARGIN, y, contentW);
    y -= h;
  };

  const sectionTitle = (t: string) => {
    flushRow();
    ensure(20);
    page.drawText(t.toUpperCase(), { x: MARGIN, y, size: 8.5, font: bold, color: NAVY });
    y -= 4;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1, color: NAVY });
    y -= 14;
  };

  const labeledCell = (x: number, top: number, w: number, label: string, value: string) => {
    page.drawText(label, { x, y: top, size: 7.5, font: bold, color: NAVY });
    page.drawText(ellipsize(value, font, 9, w), { x, y: top - 13, size: 9, font, color: BLACK });
    page.drawLine({ start: { x, y: top - 16 }, end: { x: x + w, y: top - 16 }, thickness: 0.5, color: LINE });
  };

  const checkboxCell = (
    x: number,
    top: number,
    w: number,
    label: string,
    opts: [string, string],
    v: CheckboxPairValue,
  ) => {
    page.drawText(label, { x, y: top, size: 7.5, font: bold, color: NAVY });
    let cx = x;
    const draw = (checked: boolean, text: string) => {
      page.drawText(checked ? '[X]' : '[  ]', { x: cx, y: top - 13, size: 9, font: bold, color: BLACK });
      cx += 22;
      page.drawText(text, { x: cx, y: top - 13, size: 9, font, color: BLACK });
      cx += font.widthOfTextAtSize(text, 9) + 22;
    };
    draw(v?.left ?? false, opts[0]);
    draw(v?.right ?? false, opts[1]);
    page.drawLine({ start: { x, y: top - 16 }, end: { x: x + w, y: top - 16 }, thickness: 0.5, color: LINE });
  };

  const signatureCell = async (x: number, top: number, w: number, label: string, dataUrl?: string) => {
    const boxH = 34;
    if (dataUrl) {
      try {
        const png = await doc.embedPng(dataUrl);
        const scale = Math.min(w / png.width, boxH / png.height);
        page.drawImage(png, { x, y: top - boxH, width: png.width * scale, height: png.height * scale });
      } catch {
        /* ignore bad signature data */
      }
    }
    page.drawLine({ start: { x, y: top - boxH - 2 }, end: { x: x + w, y: top - boxH - 2 }, thickness: 0.6, color: LINE });
    page.drawText(label, { x, y: top - boxH - 12, size: 7.5, font, color: BLACK });
  };

  const multilineFull = (x: number, top: number, w: number, label: string, value: string) => {
    page.drawText(label, { x, y: top, size: 8.5, font: bold, color: NAVY });
    const boxTop = top - 12;
    const boxH = 52;
    page.drawRectangle({ x, y: boxTop - boxH, width: w, height: boxH, borderColor: LINE, borderWidth: 0.75 });
    let ty = boxTop - 12;
    for (const ln of wrap(value || '', font, 9, w - 12).slice(0, 3)) {
      page.drawText(ln, { x: x + 6, y: ty, size: 9, font, color: BLACK });
      ty -= 12;
    }
  };

  // --- Render sections ---
  const SIMPLE_H = 26;
  const SIG_H = 62;
  const MULTI_H = 78;

  for (const section of template.sections) {
    if (section.title) sectionTitle(section.title);
    for (const key of section.fieldKeys) {
      const field = template.fields.find((f) => f.key === key);
      if (!field) continue;
      const raw = report.values[key];
      switch (field.type) {
        case 'multiline':
          fullRow(MULTI_H, (x, top, w) => multilineFull(x, top, w, field.label, (raw as string) || ''));
          break;
        case 'checkboxPair':
          cell(SIMPLE_H, (x, top, w) =>
            checkboxCell(x, top, w, field.label, field.options ?? ['', ''], (raw as CheckboxPairValue) ?? { left: false, right: false }),
          );
          break;
        case 'signature':
          // eslint-disable-next-line no-await-in-loop
          await new Promise<void>((resolve) => {
            cell(SIG_H, (x, top, w) => {
              void signatureCell(x, top, w, field.label, raw as string | undefined).then(resolve);
            });
          });
          break;
        case 'photos': {
          // Photos render on their own page(s) at the end; note the count here.
          const n = Array.isArray(raw) ? raw.length : 0;
          cell(SIMPLE_H, (x, top, w) =>
            labeledCell(x, top, w, field.label, n ? `${n} photo${n === 1 ? '' : 's'} attached (see end)` : 'None'),
          );
          break;
        }
        case 'choice': {
          const choices = field.choices?.length ? field.choices : DEFAULT_CHOICES;
          const picked = typeof raw === 'string' ? raw : '';
          cell(SIMPLE_H, (x, top, w) => {
            page.drawText(ellipsize(latin1(field.label), bold, 7.5, w), { x, y: top, size: 7.5, font: bold, color: NAVY });
            let cx = x + 4;
            for (const c of choices) {
              const on = c === picked;
              page.drawCircle({ x: cx, y: top - 10, size: 3.6, borderColor: on ? NAVY : LINE, borderWidth: 0.9, color: on ? NAVY : undefined });
              const t = latin1(c);
              page.drawText(t, { x: cx + 7, y: top - 13, size: 9, font: on ? bold : font, color: BLACK });
              cx += 7 + (on ? bold : font).widthOfTextAtSize(t, 9) + 16;
            }
            page.drawLine({ start: { x, y: top - 16 }, end: { x: x + w, y: top - 16 }, thickness: 0.5, color: LINE });
          });
          break;
        }
        case 'weather': {
          const wx = raw && typeof raw === 'object' && 'slots' in raw ? (raw as WeatherSnapshot) : null;
          if (!wx) {
            const legacy = legacyWeather(report.values);
            cell(SIMPLE_H, (x, top, w) => labeledCell(x, top, w, field.label, latin1(legacy || 'Not loaded')));
            break;
          }
          // Rasterize this card's icons first (drawing below is synchronous).
          const icons = await Promise.all(
            wx.slots.map(async (s) => {
              const icon = await doc.embedPng(await svgToPng(weatherIconSvg(iconKind(s.condition, s.isDay)), 96));
              const arrow = s.windFromDeg != null ? await doc.embedPng(await svgToPng(windArrowSvg(s.windFromDeg), 48)) : null;
              return { icon, arrow };
            }),
          );
          const H = 104;
          fullRow(H, (x, top, w) => {
            const boxTop = top + 4;
            page.drawRectangle({ x, y: boxTop - H + 6, width: w, height: H - 6, borderColor: LINE, borderWidth: 0.75 });
            // header bar: rain total + source
            page.drawRectangle({ x: x + 0.5, y: boxTop - 18, width: w - 1, height: 17.5, color: BAR });
            const rain = `Rain: ${wx.rainIn != null ? `${wx.rainIn.toFixed(2)} inches` : 'n/a'}`;
            page.drawText(rain, { x: x + 8, y: boxTop - 12.5, size: 8.5, font: bold, color: BLACK });
            if (wx.rainBasis)
              page.drawText(`(${wx.rainBasis})`, { x: x + 14 + bold.widthOfTextAtSize(rain, 8.5), y: boxTop - 12.5, size: 7, font, color: GRAY });
            const src = latin1(`${wx.place} ${wx.zip} · ${wx.source}`);
            page.drawText(src, { x: x + w - 8 - font.widthOfTextAtSize(src, 7.5), y: boxTop - 12.5, size: 7.5, font, color: GRAY });
            // three time slots
            const sw = w / 3;
            wx.slots.forEach((s, i) => {
              const sx = x + i * sw + 8;
              const rowTop = boxTop - 32;
              page.drawText(s.label, { x: sx, y: rowTop, size: 8.5, font: bold, color: BLACK });
              if (s.source === 'forecast')
                page.drawText('forecast', { x: sx, y: rowTop - 9, size: 6.5, font, color: GRAY });
              const cond = s.source === 'unavailable' ? 'No data' : s.condition;
              page.drawText(ellipsize(latin1(cond), bold, 8.5, sw - 60), { x: sx + 50, y: rowTop, size: 8.5, font: bold, color: NAVY });
              page.drawImage(icons[i].icon, { x: sx + 2, y: rowTop - 44, width: 36, height: 36 });
              const vals: [string, string][] = [
                ['Temperature: ', s.tempF != null ? `${s.tempF}°F` : '-'],
                ['Wind: ', s.windMph != null ? `${s.windMph}mph${s.windFromDeg != null ? ` ${compass(s.windFromDeg)}` : ''}` : '-'],
                ['Humidity: ', s.humidity != null ? `${s.humidity}%` : '-'],
              ];
              vals.forEach(([l, v], j) => {
                const vy = rowTop - 14 - j * 12;
                page.drawText(l, { x: sx + 50, y: vy, size: 8, font, color: GRAY });
                let vx = sx + 50 + font.widthOfTextAtSize(l, 8) + 2;
                if (j === 1 && icons[i].arrow) {
                  page.drawImage(icons[i].arrow!, { x: vx, y: vy - 1.5, width: 8.5, height: 8.5 });
                  vx += 10;
                }
                page.drawText(v, { x: vx, y: vy, size: 8, font: bold, color: BLACK });
              });
            });
            page.drawText(`Updated ${formatUpdated(wx.fetchedAt)}`, { x: x + 8, y: boxTop - H + 12, size: 7, font, color: GRAY });
          });
          break;
        }
        case 'table': {
          flushRow();
          const cols = field.columns ?? [];
          // Leave out blank rows (e.g. an extra row added but never filled in).
          const rows = ((Array.isArray(raw) ? raw : []) as TableRow[]).filter((r) =>
            Object.values(r).some((v) => String(v ?? '').trim()),
          );
          const rowH = 15;
          ensure(20);
          page.drawText(field.label, { x: MARGIN, y, size: 8.5, font: bold, color: NAVY });
          y -= 14;
          // column widths: numeric fixed, text share the remainder
          const numW = 60;
          const textCount = cols.filter((c) => !c.numeric).length || 1;
          const textW = (contentW - cols.filter((c) => c.numeric).length * numW) / textCount;
          const widths = cols.map((c) => (c.numeric ? numW : textW));
          const colX: number[] = [];
          let cx = MARGIN;
          widths.forEach((w) => { colX.push(cx); cx += w; });
          const line = (yy: number) =>
            page.drawLine({ start: { x: MARGIN, y: yy }, end: { x: MARGIN + contentW, y: yy }, thickness: 0.5, color: LINE });
          // header
          ensure(rowH);
          cols.forEach((c, i) => page.drawText(c.label, { x: colX[i] + 2, y: y - 10, size: 8, font: bold, color: BLACK }));
          line(y - rowH + 1); y -= rowH;
          // rows
          for (const r of rows) {
            ensure(rowH);
            cols.forEach((c, i) => {
              const t = ellipsize(String(r[c.key] ?? ''), font, 8, widths[i] - 4);
              page.drawText(t, { x: colX[i] + 2, y: y - 10, size: 8, font, color: BLACK });
            });
            line(y - rowH + 1); y -= rowH;
          }
          // totals: filled-in row count (e.g. crew size) + numeric column sums
          const numCols = cols.filter((c) => c.numeric);
          if (numCols.length || field.countLabel) {
            ensure(rowH);
            const totalLabel = field.countLabel ? `${field.countLabel}: ${rows.length}` : 'Total';
            page.drawText(ellipsize(totalLabel, bold, 8, widths[0] - 4), { x: MARGIN + 2, y: y - 10, size: 8, font: bold, color: BLACK });
            numCols.forEach((c) => {
              const idx = cols.findIndex((cc) => cc.key === c.key);
              const sum = rows.reduce((a, r) => {
                const n = parseFloat(String(r[c.key] ?? '').replace(/[^0-9.\-]/g, ''));
                return a + (Number.isFinite(n) ? n : 0);
              }, 0);
              const s = Number.isInteger(sum) ? String(sum) : sum.toFixed(2);
              page.drawText(s, { x: colX[idx] + 2, y: y - 10, size: 8, font: bold, color: BLACK });
            });
            y -= rowH;
          }
          y -= 6;
          break;
        }
        default:
          cell(SIMPLE_H, (x, top, w) => labeledCell(x, top, w, field.label, displayValue(field.type, raw)));
      }
    }
    flushRow();
    y -= 6;
  }

  // Gather attached photos up front so we can both note and render them.
  const photos: PhotoItem[] = [];
  for (const f of template.fields) {
    if (f.type === 'photos') photos.push(...normalizePhotos(report.values[f.key]));
  }

  // Blank drawing/photo pages are simply not added. When either is absent, note
  // it at the bottom of the first page so the omission is explicit.
  const notes: string[] = [];
  if (drawingImages.length === 0) notes.push('No Drawings Included');
  if (photos.length === 0) notes.push('No Photos Included');
  if (notes.length) {
    const first = doc.getPage(0);
    let ny = MARGIN;
    for (const n of [...notes].reverse()) {
      first.drawText(n, { x: MARGIN, y: ny, size: 10, font: bold, color: rgb(0.45, 0.45, 0.45) });
      ny += 15;
    }
  }

  // Uploaded attachments (PTPs, toolbox talks, etc.) go right after the main
  // report page(s) and before the marked-up drawings. PDFs keep their real
  // vector pages; images render one per page.
  for (const att of attachments) {
    try {
      if (att.type.includes('pdf')) {
        const src = await PDFDocument.load(att.dataUrl);
        const copied = await doc.copyPages(src, src.getPageIndices());
        copied.forEach((p) => doc.addPage(p));
      } else if (att.type.startsWith('image/')) {
        await addImageAttachmentPage(doc, bold, att.dataUrl, att.name);
      } else {
        addAttachmentNotePage(doc, bold, `Attachment "${att.name}" (${att.type}) could not be embedded.`);
      }
    } catch {
      addAttachmentNotePage(
        doc,
        bold,
        `Attachment "${att.name}" could not be embedded — it may be password-protected.`,
      );
    }
  }

  // One page per marked-up drawing.
  for (let i = 0; i < drawingImages.length; i++) {
    const label =
      drawingImages.length > 1
        ? `TESTED AREA — MARKED-UP DRAWING (${i + 1} of ${drawingImages.length})`
        : 'TESTED AREA — MARKED-UP DRAWING';
    await addDrawingPage(doc, bold, drawingImages[i], label);
  }

  // Attached photos on their own page(s).
  if (photos.length) await addPhotoPages(doc, font, bold, photos, photosPerPage);

  // Footer page numbers ("1 of 3") on every page, bottom-right.
  const allPages = doc.getPages();
  const total = allPages.length;
  allPages.forEach((p, i) => {
    const label = `${i + 1} of ${total}`;
    const size = 9;
    const w = font.widthOfTextAtSize(label, size);
    p.drawText(label, {
      x: p.getWidth() - MARGIN - w,
      y: 20,
      size,
      font,
      color: rgb(0.45, 0.45, 0.45),
    });
  });

  return doc.save();
}

async function addDrawingPage(doc: PDFDocument, bold: PDFFont, dataUrl: string, label: string) {
  const png = await doc.embedPng(dataUrl);
  const landscape = png.width >= png.height;
  const pw = landscape ? PAGE_H : PAGE_W;
  const ph = landscape ? PAGE_W : PAGE_H;
  const page = doc.addPage([pw, ph]);
  const topPad = 40;
  page.drawText(label, { x: MARGIN, y: ph - 28, size: 11, font: bold, color: NAVY });
  const availW = pw - MARGIN * 2;
  const availH = ph - MARGIN - topPad;
  const scale = Math.min(availW / png.width, availH / png.height);
  const w = png.width * scale;
  const h = png.height * scale;
  page.drawImage(png, { x: (pw - w) / 2, y: (ph - topPad - h) / 2, width: w, height: h });
}

/** Render an image attachment on its own page, labeled with its file name. */
async function addImageAttachmentPage(doc: PDFDocument, bold: PDFFont, dataUrl: string, name: string) {
  const img = dataUrl.startsWith('data:image/png') ? await doc.embedPng(dataUrl) : await doc.embedJpg(dataUrl);
  const landscape = img.width >= img.height;
  const pw = landscape ? PAGE_H : PAGE_W;
  const ph = landscape ? PAGE_W : PAGE_H;
  const page = doc.addPage([pw, ph]);
  const topPad = 40;
  page.drawText(ellipsize(`ATTACHMENT — ${name}`, bold, 11, pw - MARGIN * 2), {
    x: MARGIN,
    y: ph - 28,
    size: 11,
    font: bold,
    color: NAVY,
  });
  const availW = pw - MARGIN * 2;
  const availH = ph - MARGIN - topPad;
  const scale = Math.min(availW / img.width, availH / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  page.drawImage(img, { x: (pw - w) / 2, y: (ph - topPad - h) / 2, width: w, height: h });
}

/** Placeholder page when an attachment can't be embedded (e.g. encrypted PDF). */
function addAttachmentNotePage(doc: PDFDocument, bold: PDFFont, message: string) {
  const page = doc.addPage([PAGE_W, PAGE_H]);
  page.drawText('ATTACHMENT', { x: MARGIN, y: PAGE_H - 28, size: 11, font: bold, color: NAVY });
  page.drawText(ellipsize(message, bold, 11, PAGE_W - MARGIN * 2), {
    x: MARGIN,
    y: PAGE_H - 60,
    size: 11,
    font: bold,
    color: rgb(0.55, 0.2, 0.2),
  });
}

/** Lay attached photos out at 1, 2, or 4 per page, with optional captions. */
async function addPhotoPages(
  doc: PDFDocument,
  font: PDFFont,
  bold: PDFFont,
  photos: PhotoItem[],
  photosPerPage: number,
) {
  const per = photosPerPage === 1 ? 1 : photosPerPage === 4 ? 4 : 2;
  const cols = per === 4 ? 2 : 1;
  const rows = per === 1 ? 1 : 2;
  const gap = 18;
  const topPad = 44;
  const capH = 16; // caption strip under each photo
  const gridW = PAGE_W - MARGIN * 2;
  const gridH = PAGE_H - MARGIN - topPad;
  const cellW = (gridW - gap * (cols - 1)) / cols;
  const cellH = (gridH - gap * (rows - 1)) / rows;

  for (let i = 0; i < photos.length; i++) {
    if (i % per === 0) {
      const page = doc.addPage([PAGE_W, PAGE_H]);
      page.drawText('ATTACHED PHOTOS', { x: MARGIN, y: PAGE_H - 28, size: 11, font: bold, color: NAVY });
    }
    const page = doc.getPage(doc.getPageCount() - 1);
    const idx = i % per;
    const rc = idx % cols;
    const rr = Math.floor(idx / cols);
    const cellX = MARGIN + rc * (cellW + gap);
    const cellTop = PAGE_H - topPad - rr * (cellH + gap);
    const imgAreaH = cellH - capH;

    const src = photos[i].src;
    let img;
    try {
      img = src.startsWith('data:image/png') ? await doc.embedPng(src) : await doc.embedJpg(src);
    } catch {
      continue;
    }
    const scale = Math.min(cellW / img.width, imgAreaH / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    page.drawImage(img, { x: cellX + (cellW - w) / 2, y: cellTop - h, width: w, height: h });

    const caption = photos[i].caption?.trim();
    if (caption) {
      const size = 9;
      const text = caption.length > 90 ? caption.slice(0, 89) + '…' : caption;
      const tw = font.widthOfTextAtSize(text, size);
      page.drawText(text, {
        x: cellX + Math.max(0, (cellW - tw) / 2),
        y: cellTop - h - 13,
        size,
        font,
        color: BLACK,
      });
    }
  }
}

export function drawingHasContent(d: DrawingState | null | undefined): boolean {
  return !!d && !!d.backgroundDataUrl;
}
