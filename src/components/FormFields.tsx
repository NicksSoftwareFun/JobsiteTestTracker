import type { CheckboxPairValue, FieldDef, FieldValue, SavedList, TableRow, Template, WeatherSnapshot } from '../types';
import SignaturePad from './SignaturePad';
import PhotoField from './PhotoField';
import TableField from './TableField';
import WeatherField from './WeatherField';

/** Answers for a 'choice' field when the template doesn't list its own. */
export const DEFAULT_CHOICES = ['Yes', 'No', 'N/A'];

/** Weather typed by hand on reports made before the weather card. */
export function legacyWeather(values: Record<string, FieldValue>): string {
  return [
    ['Weather', values.weather],
    ['High / Low', values.highLowTemp],
    ['Precipitation', values.precipitation],
  ]
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([l, v]) => `${l}: ${v}`)
    .join(' · ');
}

// Generic, schema-driven form. Renders any Template's sections and fields, so
// built-in and user-defined custom templates use the exact same UI.

interface Props {
  template: Template;
  values: Record<string, FieldValue>;
  onChange: (key: string, value: FieldValue) => void;
  /** field keys flagged as missing/required (highlighted red) */
  errorKeys?: Set<string>;
  /** saved named lists (for table fields), keyed handlers below */
  savedLists?: SavedList[];
  onSaveList?: (fieldKey: string, name: string, rows: TableRow[]) => void;
  onDeleteList?: (id: string) => void;
}

export default function FormFields({
  template,
  values,
  onChange,
  errorKeys,
  savedLists,
  onSaveList,
  onDeleteList,
}: Props) {
  return (
    <>
      {template.sections.map((section) => (
        <div className="card" key={section.id}>
          {section.title && <div className="section-title">{section.title}</div>}
          {section.fieldKeys.map((key) => {
            const field = template.fields.find((f) => f.key === key);
            if (!field) return null;
            return (
              <FieldControl
                key={key}
                field={field}
                value={values[key]}
                values={values}
                error={errorKeys?.has(key)}
                onChange={(v) => onChange(key, v)}
                savedLists={savedLists?.filter((l) => l.fieldKey === key)}
                onSaveList={onSaveList ? (name, rows) => onSaveList(key, name, rows) : undefined}
                onDeleteList={onDeleteList}
              />
            );
          })}
        </div>
      ))}
    </>
  );
}

function FieldControl({
  field,
  value,
  values,
  error,
  onChange,
  savedLists,
  onSaveList,
  onDeleteList,
}: {
  field: FieldDef;
  value: FieldValue;
  /** the whole report, for fields that read others (weather → ZIP + date) */
  values: Record<string, FieldValue>;
  error?: boolean;
  onChange: (v: FieldValue) => void;
  savedLists?: SavedList[];
  onSaveList?: (name: string, rows: TableRow[]) => void;
  onDeleteList?: (id: string) => void;
}) {
  const cls = `field${error ? ' field-error' : ''}`;
  const req = field.required ? <span className="req"> *</span> : null;
  switch (field.type) {
    case 'multiline':
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <textarea
            value={(value as string) ?? ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    case 'date':
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <input
            type="date"
            value={(value as string) ?? ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    case 'time':
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <input
            type="time"
            value={(value as string) ?? ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    case 'checkboxPair': {
      const v = (value as CheckboxPairValue) ?? { left: false, right: false };
      const opts = field.options ?? ['Option A', 'Option B'];
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <div className="checkpair">
            <label>
              <input
                type="checkbox"
                checked={v.left}
                onChange={(e) => onChange({ ...v, left: e.target.checked })}
              />
              {opts[0]}
            </label>
            <label>
              <input
                type="checkbox"
                checked={v.right}
                onChange={(e) => onChange({ ...v, right: e.target.checked })}
              />
              {opts[1]}
            </label>
          </div>
        </div>
      );
    }
    case 'signature':
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <SignaturePad
            value={value as string | undefined}
            onChange={(dataUrl) => onChange(dataUrl)}
          />
        </div>
      );
    case 'photos':
      return (
        <PhotoField
          label={field.label}
          value={value as string[] | undefined}
          onChange={(photos) => onChange(photos)}
        />
      );
    case 'choice': {
      const choices = field.choices?.length ? field.choices : DEFAULT_CHOICES;
      const current = typeof value === 'string' ? value : '';
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <div className="choice-row" role="radiogroup" aria-label={field.label}>
            {choices.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={current === c}
                className={`choice-opt${current === c ? ' on' : ''}`}
                // Tapping the selected answer again clears it.
                onClick={() => onChange(current === c ? '' : c)}
              >
                <span className="choice-dot" aria-hidden="true" />
                {c}
              </button>
            ))}
          </div>
        </div>
      );
    }
    case 'weather':
      return (
        <WeatherField
          label={field.label}
          value={value && typeof value === 'object' && 'slots' in value ? (value as WeatherSnapshot) : undefined}
          zip={String(values[field.zipKey ?? 'jobZip'] ?? '')}
          date={String(values[field.dateKey ?? 'date'] ?? '')}
          onChange={(v) => onChange(v)}
          legacy={legacyWeather(values)}
        />
      );
    case 'table':
      return (
        <TableField
          label={field.label}
          columns={field.columns}
          countLabel={field.countLabel}
          value={value as TableRow[] | undefined}
          onChange={(rows) => onChange(rows)}
          savedLists={savedLists}
          onSaveList={onSaveList}
          onDeleteList={onDeleteList}
        />
      );
    default:
      return (
        <div className={cls}>
          <label>{field.label}{req}</label>
          <input
            type="text"
            value={(value as string) ?? ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
  }
}
