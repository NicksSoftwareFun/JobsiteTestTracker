import { useEffect, useMemo, useRef, useState } from 'react';
import type { Attachment, DrawingState, FieldValue, Project, Report, SavedDrawing, SavedList, TableRow, Template } from '../types';
import {
  deleteReport,
  deleteSavedList,
  getProject,
  getProjects,
  getReport,
  getSavedLists,
  saveDrawing,
  saveList,
  saveProject,
  saveReport,
} from '../db';
import { getTemplateById } from '../templates';
import { uid } from '../utils';
import { buildReportPdf } from '../pdf/report';
import { printPdfBytes } from '../pdf/print';
import FormFields from './FormFields';
import DrawingCanvas from './DrawingCanvas';
import ExportDialog from './ExportDialog';
import PdfPagePicker, { type SelectedPage } from './PdfPagePicker';
import SavedDrawingsPicker from './SavedDrawingsPicker';
import { isImage, isPdf, useFileDrop } from './useFileDrop';
import { onBeforeUpdateReload } from '../update';

/** Migrate legacy single `drawing` into the `drawings` array; ensure ids. */
function normalizeDrawings(r: Report): DrawingState[] {
  const list = r.drawings ?? (r.drawing ? [r.drawing] : []);
  return list.map((d) => ({ ...d, id: d.id || uid('dr_') }));
}

/** A report is "empty/abandoned" if nothing was entered beyond auto-filled
 *  date/time and the bundled sample drawing. Used to discard untouched reports. */
function isReportEmpty(r: Report, template: Template): boolean {
  if (r.reportTitle && r.reportTitle.trim()) return false;
  if (r.attachments && r.attachments.length) return false; // uploaded a document
  for (const f of template.fields) {
    const v = r.values[f.key];
    if (f.type === 'date' || f.type === 'time') continue; // auto-filled
    if (f.default) continue; // auto-filled on creation (e.g. Day of the Week)
    if (f.type === 'weather') continue; // loads by itself once a ZIP is entered
    if (f.type === 'checkboxPair') {
      const cv = v as { left?: boolean; right?: boolean } | undefined;
      if (cv && (cv.left || cv.right)) return false;
    } else if (f.type === 'photos') {
      if (Array.isArray(v) && v.length) return false;
    } else if (f.type === 'table') {
      if (Array.isArray(v) && (v as Record<string, string>[]).some((row) => Object.values(row).some((c) => String(c).trim()))) return false;
    } else if (typeof v === 'string' && v.trim()) {
      return false; // text, multiline, signature
    }
  }
  for (const d of r.drawings ?? []) {
    if (d.name && d.name !== 'Sample drawing') return false; // user-added page
    const j = d.fabricJson as { objects?: unknown[] } | null;
    if (j && Array.isArray(j.objects) && j.objects.length) return false; // has markup
  }
  return true;
}

interface Props {
  reportId: string;
  onBack: () => void;
}

export default function ReportEditor({ reportId, onBack }: Props) {
  const [report, setReport] = useState<Report | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [savedLists, setSavedLists] = useState<SavedList[]>([]);
  const [savedNote, setSavedNote] = useState('');
  const [exportState, setExportState] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [errorKeys, setErrorKeys] = useState<Set<string>>(new Set());
  const [activeIdx, setActiveIdx] = useState(0);
  const [pdfPickerFile, setPdfPickerFile] = useState<File | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  // Drag-and-drop from the computer's file explorer.
  const attachDrop = useFileDrop({
    accept: (f) => isPdf(f) || isImage(f),
    acceptsLabel: 'PDFs and images',
    onFiles: (files) => void addAttachments(files),
  });
  const drawingDrop = useFileDrop({
    accept: isPdf,
    acceptsLabel: 'PDFs',
    onFiles: (files) => {
      // The page picker handles one PDF at a time.
      setPdfPickerFile(files[0]);
      if (files.length > 1)
        drawingDrop.addDropNote(
          `Opened "${files[0].name}". Drop the other PDFs one at a time after picking pages: ${files
            .slice(1)
            .map((f) => f.name)
            .join(', ')}`,
        );
    },
  });

  // A file dropped anywhere else on the page would make the browser open it and
  // navigate away from the report, so swallow stray drops while editing.
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);
  const saveTimer = useRef<number | undefined>(undefined);
  // Always-current report, so callbacks captured by children (e.g. the drawing
  // canvas's fabric event listeners, bound once at mount) merge into the latest
  // state instead of an old closure.
  const reportRef = useRef<Report | null>(null);
  // Before an update reload (banner "Refresh now"), write any pending edits
  // straight away instead of waiting for the debounced autosave.
  useEffect(
    () =>
      onBeforeUpdateReload(async () => {
        window.clearTimeout(saveTimer.current);
        if (reportRef.current) await saveReport(reportRef.current);
      }),
    [],
  );
  // Once the user saves, completes, or generates, keep the report even if the
  // field-emptiness check would consider it empty.
  const keepRef = useRef(false);
  const activeIdxRef = useRef(0);
  useEffect(() => {
    activeIdxRef.current = activeIdx;
  }, [activeIdx]);

  useEffect(() => {
    void (async () => {
      const r = await getReport(reportId);
      if (!r) return;
      // migrate legacy single drawing → drawings array
      const normalized: Report = { ...r, drawings: normalizeDrawings(r), drawing: null };
      reportRef.current = normalized;
      setReport(normalized);
      setActiveIdx(0);
      setTemplate((await getTemplateById(r.templateId)) ?? null);
      setProjects(await getProjects());
      setSavedLists(await getSavedLists());
    })();
  }, [reportId]);

  // Save the current rows of a table field as a named, reusable list.
  const handleSaveList = async (fieldKey: string, name: string, rows: TableRow[]) => {
    await saveList({ id: uid('list_'), fieldKey, name, rows, createdAt: Date.now() });
    setSavedLists(await getSavedLists());
    setSavedNote(`Saved list "${name}".`);
  };

  const handleDeleteList = async (id: string) => {
    await deleteSavedList(id);
    setSavedLists(await getSavedLists());
  };

  const adminFields = useMemo(
    () => (template ? template.fields.filter((f) => f.autofill === 'project') : []),
    [template],
  );
  const adminKeys = useMemo(() => adminFields.map((f) => f.key), [adminFields]);

  // autosave (debounced). All mutations flow through here and update reportRef
  // synchronously so stale child callbacks still merge into the latest report.
  const persist = (next: Report) => {
    reportRef.current = next;
    setReport(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void saveReport(next), 400);
  };

  const setValue = (key: string, value: FieldValue) => {
    const cur = reportRef.current;
    if (!cur) return;
    persist({ ...cur, values: { ...cur.values, [key]: value }, updatedAt: Date.now() });
  };

  const setReportTitle = (reportTitle: string) => {
    const cur = reportRef.current;
    if (!cur) return;
    persist({ ...cur, reportTitle, updatedAt: Date.now() });
  };

  // Called by DrawingCanvas as the active page's markup/background changes.
  const updateActiveDrawing = (d: DrawingState) => {
    const cur = reportRef.current;
    if (!cur) return;
    const drawings = cur.drawings.map((existing, i) =>
      i === activeIdxRef.current ? { ...d, id: existing.id, name: existing.name } : existing,
    );
    persist({ ...cur, drawings, updatedAt: Date.now() });
  };

  // Append rendered PDF pages as new drawings + save each to the reusable library.
  const addPages = async (pages: SelectedPage[], baseName: string) => {
    const cur = reportRef.current;
    if (!cur) return;
    const newDrawings: DrawingState[] = pages.map((p) => ({
      id: uid('dr_'),
      name: `${baseName} (p${p.pageNumber})`,
      backgroundDataUrl: p.dataUrl,
      bgWidth: p.width,
      bgHeight: p.height,
      fabricJson: null,
    }));
    for (const p of pages) {
      const sd: SavedDrawing = {
        id: uid('sd_'),
        name: `${baseName} (p${p.pageNumber})`,
        backgroundDataUrl: p.dataUrl,
        bgWidth: p.width,
        bgHeight: p.height,
        createdAt: Date.now(),
      };
      await saveDrawing(sd);
    }
    const drawings = [...cur.drawings, ...newDrawings];
    persist({ ...cur, drawings, updatedAt: Date.now() });
    setActiveIdx(drawings.length - newDrawings.length);
  };

  const addSavedDrawings = (saved: SavedDrawing[]) => {
    const cur = reportRef.current;
    if (!cur) return;
    const newDrawings: DrawingState[] = saved.map((s) => ({
      id: uid('dr_'),
      name: s.name,
      backgroundDataUrl: s.backgroundDataUrl,
      bgWidth: s.bgWidth,
      bgHeight: s.bgHeight,
      fabricJson: null,
    }));
    const drawings = [...cur.drawings, ...newDrawings];
    persist({ ...cur, drawings, updatedAt: Date.now() });
    setActiveIdx(drawings.length - newDrawings.length);
  };

  const removeDrawing = (i: number) => {
    const cur = reportRef.current;
    if (!cur) return;
    const drawings = cur.drawings.filter((_, idx) => idx !== i);
    persist({ ...cur, drawings, updatedAt: Date.now() });
    setActiveIdx((a) => Math.max(0, Math.min(a, drawings.length - 1)));
  };

  // Upload supporting documents (PTPs, toolbox talks). PDFs and images are
  // stored as data URLs and included in the export before the drawings.
  const addAttachments = async (files: File[]) => {
    const cur = reportRef.current;
    if (!cur) return;
    const read = (file: File) =>
      new Promise<Attachment>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () =>
          resolve({ id: uid('att_'), name: file.name, type: file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/octet-stream'), dataUrl: String(r.result) });
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
    const added: Attachment[] = [];
    for (const f of files) {
      try {
        added.push(await read(f));
      } catch {
        /* skip unreadable file */
      }
    }
    const latest = reportRef.current;
    if (!latest) return;
    persist({ ...latest, attachments: [...(latest.attachments ?? []), ...added], updatedAt: Date.now() });
  };

  const removeAttachment = (id: string) => {
    const cur = reportRef.current;
    if (!cur) return;
    persist({ ...cur, attachments: (cur.attachments ?? []).filter((a) => a.id !== id), updatedAt: Date.now() });
  };

  const applyProjectAdmin = async (p: Project) => {
    const cur = reportRef.current;
    if (!cur) return;
    const merged = { ...cur.values };
    for (const k of adminKeys) {
      if (merged[k] == null || merged[k] === '') merged[k] = p.adminValues[k];
    }
    persist({ ...cur, projectId: p.id, values: merged, updatedAt: Date.now() });
    setSavedNote(`Autofilled admin data from "${p.name}".`);
  };

  const saveAdminData = async () => {
    const cur = reportRef.current;
    if (!cur) return;
    // Name the saved job by Project Name, then Job Number.
    const name =
      String(cur.values['projectName'] ?? '').trim() ||
      String(cur.values['jobNumber'] ?? '').trim() ||
      'Untitled project';
    let project = projects.find((p) => p.name === name) ?? (cur.projectId ? await getProject(cur.projectId) : undefined);
    if (!project) {
      project = { id: uid('proj_'), name, adminValues: {}, updatedAt: Date.now() };
    }
    const adminValues: Record<string, FieldValue> = { ...project.adminValues };
    for (const k of adminKeys) adminValues[k] = cur.values[k];
    const updated: Project = { ...project, name, adminValues, updatedAt: Date.now() };
    await saveProject(updated);
    setProjects(await getProjects());
    persist({ ...cur, projectId: updated.id, updatedAt: Date.now() });
    setSavedNote(`Saved admin data to "${name}" — it will autofill future reports.`);
  };

  const isBlank = (v: FieldValue) =>
    v == null ||
    v === '' ||
    (Array.isArray(v) && v.length === 0);

  const markSaved = async (status: Report['status']) => {
    const cur = reportRef.current;
    if (!cur || !template) return;
    if (status === 'completed') {
      const missing = template.fields.filter((f) => f.required && isBlank(cur.values[f.key]));
      if (missing.length) {
        setErrorKeys(new Set(missing.map((f) => f.key)));
        setSavedNote(`Please fill required fields before completing: ${missing.map((f) => f.label).join(', ')}.`);
        return;
      }
    }
    setErrorKeys(new Set());
    keepRef.current = true;
    const next = { ...cur, status, updatedAt: Date.now() };
    await saveReport(next);
    persist(next);
    setSavedNote(status === 'completed' ? 'Marked complete & saved.' : 'Saved.');
  };

  // Discard the report if the user exits without entering anything.
  const handleBack = async () => {
    const cur = reportRef.current;
    window.clearTimeout(saveTimer.current);
    if (cur && template) {
      if (!keepRef.current && isReportEmpty(cur, template)) {
        await deleteReport(cur.id);
      } else {
        await saveReport(cur);
      }
    }
    onBack();
  };

  const generate = async () => {
    const cur = reportRef.current;
    if (!cur || !template) return;
    setGenerating(true);
    try {
      keepRef.current = true;
      await saveReport(cur);
      const { bytes, name } = await buildReportPdf(cur, template);
      setExportState({ bytes, name });
    } finally {
      setGenerating(false);
    }
  };

  // Build the same PDF and hand it to the device's built-in print function.
  const printReport = async () => {
    const cur = reportRef.current;
    if (!cur || !template) return;
    setPrinting(true);
    try {
      keepRef.current = true;
      await saveReport(cur);
      const { bytes } = await buildReportPdf(cur, template);
      printPdfBytes(bytes);
    } finally {
      setPrinting(false);
    }
  };

  if (!report || !template) {
    return <div className="content">Loading…</div>;
  }

  return (
    <div className="content">
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn sm" onClick={handleBack}>
          ← Back
        </button>
        <span className="spacer" style={{ flex: 1 }} />
        <span className={`badge ${report.status}`}>{report.status}</span>
        <button className="btn sm" onClick={() => markSaved('draft')}>
          Save draft
        </button>
        <button className="btn sm navy" onClick={() => markSaved('completed')}>
          Mark complete
        </button>
        <button className="btn sm primary" onClick={generate} disabled={generating}>
          {generating ? 'Generating…' : 'Generate PDF'}
        </button>
        <button className="btn sm" onClick={printReport} disabled={printing} title="Print using your device's built-in printer / AirPrint">
          {printing ? 'Preparing…' : '🖨 Print'}
        </button>
      </div>

      <div className="field" style={{ margin: '4px 0 12px' }}>
        <label>Report title</label>
        <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'nowrap' }}>
          <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{template.name} -</span>
          <input
            type="text"
            style={{ flex: 1 }}
            placeholder="e.g. HHW M301.A"
            value={report.reportTitle ?? ''}
            onChange={(e) => setReportTitle(e.target.value)}
          />
        </div>
      </div>

      {/* Load saved job data (admin autofill) */}
      <div className="card">
        <div className="section-title">Load Saved Job</div>
        <div className="field" style={{ maxWidth: 360, marginBottom: 0 }}>
          <label>Autofill admin data from a saved job</label>
          <select
            className="text-input"
            value={report.projectId ?? ''}
            onChange={(e) => {
              const p = projects.find((x) => x.id === e.target.value);
              if (p) void applyProjectAdmin(p);
            }}
          >
            <option value="">— none —</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="banner">
        <span>💾</span>
        <div className="spacer" style={{ flex: 1 }}>
          <strong>Save admin data to autofill later?</strong>
          <div className="hint">
            Stores {adminFields.map((f) => f.label).join(', ')} for this job so
            future reports autofill them automatically.
          </div>
        </div>
        <button className="btn sm primary" onClick={saveAdminData}>
          Save admin data
        </button>
      </div>

      {savedNote && <p className="hint">{savedNote}</p>}

      {/* Schema-driven form */}
      <FormFields
        template={template}
        values={report.values}
        onChange={setValue}
        errorKeys={errorKeys}
        savedLists={savedLists}
        onSaveList={handleSaveList}
        onDeleteList={handleDeleteList}
      />

      {/* Attachments — PTPs, toolbox talks, etc. (added to the PDF before plans) */}
      <div className={`card drop-zone${attachDrop.dragOver ? ' dragging' : ''}`} {...attachDrop.dropProps}>
        <div className="section-title">Attachments (PTPs, Toolbox Talks, etc.)</div>
        <div className="row" style={{ marginBottom: 10 }}>
          <label className="btn sm navy">
            + Upload attachments
            <input
              type="file"
              accept="application/pdf,image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length) void addAttachments(files);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <span className="hint drop-hint">or drag &amp; drop PDFs / images onto this box</span>
        </div>
        {attachDrop.dragOver && <div className="drop-overlay">Drop files to attach</div>}
        {attachDrop.dropNote && <p className="status-note">{attachDrop.dropNote}</p>}
        {(report.attachments ?? []).length === 0 ? (
          <p className="hint">
            Upload PDFs or images (PTPs, toolbox talks, permits…). They are added to the
            exported PDF right after the report page and before the marked-up plans.
          </p>
        ) : (
          <div>
            {(report.attachments ?? []).map((a) => (
              <div className="list-item" key={a.id}>
                <div className="meta">
                  <div className="name">
                    {a.type.includes('pdf') ? '📄' : '🖼️'} {a.name}
                  </div>
                  <div className="sub">{a.type.includes('pdf') ? 'PDF' : 'Image'}</div>
                </div>
                <button
                  className="btn sm danger"
                  title="Remove attachment"
                  onClick={() => removeAttachment(a.id)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Drawing markup — one or more pages */}
      <div className={`card drop-zone${drawingDrop.dragOver ? ' dragging' : ''}`} {...drawingDrop.dropProps}>
        <div className="section-title">Tested Area — Drawings</div>

        <div className="row" style={{ marginBottom: 10 }}>
          <label className="btn sm navy">
            + Add pages from PDF
            <input
              type="file"
              accept="application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setPdfPickerFile(f);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <button className="btn sm" onClick={() => setShowLibrary(true)}>
            + Add from saved drawings
          </button>
          <span className="hint drop-hint">or drag &amp; drop a PDF onto this box</span>
        </div>
        {drawingDrop.dragOver && <div className="drop-overlay">Drop a PDF to pick pages</div>}
        {drawingDrop.dropNote && <p className="status-note">{drawingDrop.dropNote}</p>}

        {report.drawings.length === 0 ? (
          <p className="hint">
            No drawings yet. Add pages from a PDF (select one or several) or pick from
            your saved drawings. Each page can be marked up and is included in the
            exported PDF.
          </p>
        ) : (
          <>
            {/* page switcher */}
            <div className="drawing-strip">
              {report.drawings.map((d, i) => (
                <div
                  key={d.id}
                  className={`strip-thumb${i === activeIdx ? ' active' : ''}`}
                  onClick={() => setActiveIdx(i)}
                  title={d.name || `Drawing ${i + 1}`}
                >
                  <img src={d.backgroundDataUrl} alt={d.name || `Drawing ${i + 1}`} />
                  <span className="strip-num">{i + 1}</span>
                  <button
                    className="thumb-del"
                    title="Remove page"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm('Remove this drawing page from the report?'))
                        removeDrawing(i);
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            {report.drawings[activeIdx] && (
              <DrawingCanvas
                key={report.drawings[activeIdx].id}
                value={report.drawings[activeIdx]}
                onChange={updateActiveDrawing}
              />
            )}
          </>
        )}
      </div>

      {pdfPickerFile && (
        <PdfPagePicker
          file={pdfPickerFile}
          onCancel={() => setPdfPickerFile(null)}
          onConfirm={(pages) => {
            const base = pdfPickerFile.name.replace(/\.pdf$/i, '');
            setPdfPickerFile(null);
            void addPages(pages, base);
          }}
        />
      )}

      {showLibrary && (
        <SavedDrawingsPicker
          onCancel={() => setShowLibrary(false)}
          onPick={(saved) => {
            setShowLibrary(false);
            addSavedDrawings(saved);
          }}
        />
      )}

      {exportState && (
        <ExportDialog
          pdfBytes={exportState.bytes}
          fileName={exportState.name}
          onClose={() => setExportState(null)}
        />
      )}
    </div>
  );
}
