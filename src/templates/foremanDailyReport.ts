import type { Template } from '../types';
import { adminFields, adminSection } from './adminBlock';

// Built-in template from the Warwick "Daily Construction Report" (Foreman Daily
// Report). Uses the shared admin block; the daily header and the labor /
// subcontractor / equipment lists are form-specific sections.
//
// The labor and subcontractor lists are free-text areas (one entry per line)
// since the app has no table field type yet.

export const foremanDailyReport: Template = {
  id: 'builtin.foreman-daily-report',
  name: 'Foreman Daily Report',
  builtIn: true,
  createdAt: 0,
  sections: [
    adminSection,
    {
      id: 'day',
      title: 'Day',
      fieldKeys: ['date', 'foreman', 'dayOfWeek'],
    },
    {
      id: 'weather',
      title: 'Weather',
      fieldKeys: ['jobZip', 'siteWeather'],
    },
    {
      id: 'general',
      title: 'General Information',
      fieldKeys: ['scheduleDelays', 'weatherImpacts', 'accidentsOnSite', 'injuriesReported'],
    },
    {
      id: 'labor',
      title: 'Warwick Labor On Site',
      fieldKeys: ['warwickLabor'],
    },
    {
      id: 'subs',
      title: 'Subcontractors On Site',
      fieldKeys: ['subcontractorsOnSite'],
    },
    {
      id: 'equipment',
      title: 'Equipment / System Tests and Start-ups',
      fieldKeys: ['equipmentTests'],
    },
    {
      id: 'notes',
      title: 'General Notes',
      fieldKeys: ['generalNotes'],
    },
    {
      id: 'photos',
      title: 'Photographic Record',
      fieldKeys: ['photos'],
    },
    {
      id: 'signoff',
      title: 'Sign-off',
      fieldKeys: ['foremanSignature'],
    },
  ],
  fields: [
    ...adminFields,

    // Daily header
    { key: 'date', label: 'Date', type: 'date', autofill: 'perTest', default: 'today', required: true },
    { key: 'foreman', label: 'Foreman', type: 'text', autofill: 'perTest' },
    { key: 'dayOfWeek', label: 'Day of the Week', type: 'text', autofill: 'perTest', default: 'weekday' },

    // Weather card, loaded from the National Weather Service for the job site
    // ZIP code. The ZIP is job data: saved with "Save admin data" and autofilled.
    // (Replaces the old hand-typed weather / high-low / precipitation fields,
    // whose values still show on older reports.)
    { key: 'jobZip', label: 'Job Site ZIP Code', type: 'text', autofill: 'project' },
    { key: 'siteWeather', label: 'Weather', type: 'weather', autofill: 'perTest', zipKey: 'jobZip', dateKey: 'date' },

    // General information (Yes / No / N/A)
    { key: 'scheduleDelays', label: 'Any schedule delays', type: 'choice', autofill: 'perTest' },
    { key: 'weatherImpacts', label: 'Any weather impacts', type: 'choice', autofill: 'perTest' },
    { key: 'accidentsOnSite', label: 'Any accidents on site', type: 'choice', autofill: 'perTest' },
    { key: 'injuriesReported', label: 'Any injuries reported', type: 'choice', autofill: 'perTest' },

    // Labor (table with crew size and Total Hours). Can be saved/loaded as a named list
    // (crew roster) independently of the admin data.
    {
      key: 'warwickLabor',
      label: 'Warwick Labor On Site',
      type: 'table',
      autofill: 'perTest',
      countLabel: 'Total crew size',
      columns: [
        { key: 'name', label: 'Name' },
        // Total Hours = length of the workday (longest shift), not everyone's
        // hours added up: a crew all on 4-hour days totals 4.
        { key: 'hours', label: 'Hours', numeric: true, total: 'max' },
        { key: 'notes', label: 'Notes' },
      ],
    },

    // Subcontractors (table with auto total personnel). Can be saved/loaded as a
    // named list independently of the admin data.
    {
      key: 'subcontractorsOnSite',
      label: 'Subcontractors On Site',
      type: 'table',
      autofill: 'perTest',
      columns: [
        { key: 'company', label: 'Company' },
        { key: 'personnel', label: 'Personnel', numeric: true },
        { key: 'notes', label: 'Notes' },
      ],
    },

    // Equipment
    { key: 'equipmentTests', label: 'Equipment / System Tests and Start-ups', type: 'multiline', autofill: 'perTest' },

    // General notes (large free-text area below Equipment / System)
    { key: 'generalNotes', label: 'General Notes', type: 'multiline', autofill: 'perTest' },

    // Photos + sign-off
    { key: 'photos', label: 'Photographic Record(s)', type: 'photos', autofill: 'perTest' },
    { key: 'foremanSignature', label: 'Foreman Signature', type: 'signature', autofill: 'perTest' },
  ],
};
