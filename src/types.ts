// Shared data model for the QC / Test Report app.
//
// The app is template-driven: a Template describes the fields of a form, and
// everything else (the editor form, PDF export) is generated from that schema.
// The Pressure Test Record is the first built-in template; users can also build
// their own custom templates with custom fields.

export type FieldType =
  | 'text'
  | 'multiline'
  | 'date'
  | 'time'
  | 'checkboxPair'
  | 'signature'
  | 'photos'
  | 'table'
  /** pick one answer from `choices` (e.g. Yes / No / N/A) */
  | 'choice'
  /** weather card for the job site, loaded from the National Weather Service */
  | 'weather';

/** A column in a 'table' field. numeric columns get a total under the table. */
export interface TableColumn {
  key: string;
  label: string;
  numeric?: boolean;
  /** how a numeric column's total is worked out: 'sum' adds the rows up
   *  (default, e.g. personnel); 'max' takes the largest value — e.g. Hours,
   *  where the total is the length of the workday, not everyone's hours added */
  total?: 'sum' | 'max';
}
export type TableRow = Record<string, string>;

/** Which block a field belongs to for autofill purposes. */
export type AutofillGroup = 'project' | 'perTest';

/** Auto-populated default for a new report. */
export type DefaultValue = 'today' | 'now' | 'weekday' | null;

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  /** 'project' fields are saved to the project and autofilled into new reports. */
  autofill: AutofillGroup;
  default?: DefaultValue;
  /** must be filled before a report can be marked complete */
  required?: boolean;
  /** Labels for the two boxes of a checkboxPair, e.g. ['FIELD', 'SHOP']. */
  options?: [string, string];
  /** columns for a 'table' field */
  columns?: TableColumn[];
  /** 'table': also show the number of filled-in rows under this label,
   *  e.g. "Total crew size" for a list of workers */
  countLabel?: string;
  /** answers for a 'choice' field; defaults to Yes / No / N/A */
  choices?: string[];
  /** 'weather': keys of the fields holding the job site ZIP code and the
   *  report date the weather is for */
  zipKey?: string;
  dateKey?: string;
}

/** Weather at one time of day on the report date. */
export interface WeatherSlot {
  /** e.g. "7:00 AM" (job site local time) */
  label: string;
  /** ISO instant of the slot */
  time: string;
  /** measured by the nearest station, forecast, or no data */
  source: 'observed' | 'forecast' | 'unavailable';
  condition: string;
  isDay: boolean;
  tempF: number | null;
  windMph: number | null;
  /** direction the wind blows FROM, in degrees (null when calm/unknown) */
  windFromDeg: number | null;
  humidity: number | null;
}

/** Weather card data saved with the report, so the PDF never changes later
 *  unless someone taps "Update weather". */
export interface WeatherSnapshot {
  zip: string;
  /** e.g. "Greencastle, IN" */
  place: string;
  /** report date (YYYY-MM-DD) the data is for */
  date: string;
  /** rain for the day in inches */
  rainIn: number | null;
  /** how the rain total was worked out */
  rainBasis: 'observed' | 'forecast' | 'observed + forecast' | null;
  slots: WeatherSlot[];
  /** ms timestamp of the fetch ("Updated …") */
  fetchedAt: number;
  source: string;
}

export interface SectionDef {
  id: string;
  title?: string;
  fieldKeys: string[];
}

export interface Template {
  id: string;
  name: string;
  builtIn: boolean;
  sections: SectionDef[];
  fields: FieldDef[];
  createdAt: number;
}

/** value shapes per field type. 'photos' fields hold an array of PhotoItem
 *  (legacy reports may still hold a plain string[] of data URLs). */
export type CheckboxPairValue = { left: boolean; right: boolean };
export interface PhotoItem {
  src: string;
  caption?: string;
}
export type FieldValue =
  | string
  | CheckboxPairValue
  | string[]
  | PhotoItem[]
  | TableRow[]
  | WeatherSnapshot
  | undefined;

export interface DrawingState {
  /** stable id (used for React keys and per-page markup) */
  id: string;
  /** optional human label, e.g. the source PDF page */
  name?: string;
  /** rendered drawing image (data URL) used as the canvas background */
  backgroundDataUrl: string;
  bgWidth: number;
  bgHeight: number;
  /** fabric.js serialized markup (highlights, text boxes, arrows) */
  fabricJson: unknown | null;
}

/** An uploaded supporting document (PTP, toolbox talk, etc.) included in the
 *  exported PDF between the main report page and the marked-up plans. Stored as
 *  a data URL so it round-trips through IndexedDB and the backup file. */
export interface Attachment {
  id: string;
  name: string;
  /** MIME type, e.g. 'application/pdf' or 'image/png' */
  type: string;
  /** base64 data URL of the file contents */
  dataUrl: string;
}

/** A reusable, named set of table rows (e.g. a labor crew roster or a
 *  subcontractor list) saved to the on-device library. Keyed by the table
 *  field it belongs to so each table has its own independent library. */
export interface SavedList {
  id: string;
  /** the table field key this list is for, e.g. 'warwickLabor' */
  fieldKey: string;
  name: string;
  rows: TableRow[];
  createdAt: number;
}

/** A reusable drawing page saved to the on-device library (like a template). */
export interface SavedDrawing {
  id: string;
  name: string;
  backgroundDataUrl: string;
  bgWidth: number;
  bgHeight: number;
  createdAt: number;
}

export interface Report {
  id: string;
  templateId: string;
  templateName: string;
  projectId: string | null;
  title: string;
  values: Record<string, FieldValue>;
  /** user-editable title suffix; display = "<templateName> - <reportTitle>" */
  reportTitle?: string;
  /** uploaded supporting documents (PTPs, toolbox talks) — included in the PDF
   *  between the main page and the drawings */
  attachments?: Attachment[];
  /** one or more markup-able drawing pages */
  drawings: DrawingState[];
  /** legacy single-drawing field (migrated into `drawings` on load) */
  drawing?: DrawingState | null;
  createdAt: number;
  updatedAt: number;
  status: 'draft' | 'completed';
}

export interface Project {
  id: string;
  name: string;
  /** saved admin-block values, used to autofill new reports */
  adminValues: Record<string, FieldValue>;
  /** remembered OneDrive destination note per project (user story 3) */
  oneDriveHint?: string;
  updatedAt: number;
}
