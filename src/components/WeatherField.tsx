import { useEffect, useRef, useState } from 'react';
import type { WeatherSnapshot } from '../types';
import { fetchWeather, formatUpdated, WeatherError } from '../weather/nws';
import { compass, iconKind, weatherIconSvg, windArrowSvg } from '../weather/icons';

// Weather card for the job site on the report date (styled after the daily
// report weather block in Autodesk Forma). Data is saved with the report, so the
// PDF stays the same later; "Update weather" refreshes it.

interface Props {
  label: string;
  value?: WeatherSnapshot;
  zip: string;
  date: string;
  onChange: (v: WeatherSnapshot) => void;
  /** weather typed by hand on reports made before the weather card existed */
  legacy?: string;
}

const validZip = (z: string) => /^\d{5}$/.test(z.trim());

export default function WeatherField({ label, value, zip, date, onChange, legacy }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const z = zip.trim();
  const stale = !value || value.zip !== z || value.date !== date;

  const load = async () => {
    if (!validZip(z) || !date) return;
    setLoading(true);
    setError('');
    try {
      onChangeRef.current(await fetchWeather(z, date));
    } catch (e) {
      setError(e instanceof WeatherError ? e.message : "Couldn't load the weather.");
    } finally {
      setLoading(false);
    }
  };

  // Load automatically once a ZIP code and date are filled in (or changed).
  useEffect(() => {
    if (!stale || !validZip(z) || !date) return;
    const t = window.setTimeout(() => void load(), 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [z, date, stale]);

  const hasForecast = value?.slots.some((s) => s.source === 'forecast');

  return (
    <div className="field">
      <label>{label}</label>
      {!validZip(z) ? (
        <p className="hint">Enter the 5-digit job site ZIP code above to load the weather.</p>
      ) : (
        <div className="wx-card">
          <div className="wx-head">
            <span>
              💧 Rain: <strong>{value?.rainIn != null ? `${value.rainIn.toFixed(2)} inches` : '—'}</strong>
              {value?.rainBasis && <span className="wx-basis"> ({value.rainBasis})</span>}
            </span>
            <span className="wx-src">
              {value ? `${value.place} ${value.zip} · ${value.source}` : 'National Weather Service'}
            </span>
          </div>

          {value && !stale && (
            <div className="wx-slots">
              {value.slots.map((s) => {
                const kind = iconKind(s.condition, s.isDay);
                return (
                  <div className="wx-slot" key={s.label}>
                    <div className="wx-top">
                      <span className="wx-time">{s.label}</span>
                      <span className="wx-cond">
                        {s.source === 'unavailable' ? 'No data' : s.condition}
                        {s.source === 'forecast' && <span className="wx-tag">forecast</span>}
                      </span>
                    </div>
                    <div className="wx-body">
                      <span
                        className="wx-icon"
                        aria-hidden="true"
                        dangerouslySetInnerHTML={{ __html: weatherIconSvg(kind) }}
                      />
                      <div className="wx-vals">
                        <div>
                          Temperature: <strong>{s.tempF != null ? `${s.tempF}°F` : '—'}</strong>
                        </div>
                        <div>
                          Wind:{' '}
                          {s.windFromDeg != null && (
                            <span
                              className="wx-arrow"
                              title={`From the ${compass(s.windFromDeg)}`}
                              dangerouslySetInnerHTML={{ __html: windArrowSvg(s.windFromDeg) }}
                            />
                          )}
                          <strong>{s.windMph != null ? `${s.windMph}mph` : '—'}</strong>
                        </div>
                        <div>
                          Humidity: <strong>{s.humidity != null ? `${s.humidity}%` : '—'}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="wx-foot">
            <span className="hint">
              {loading
                ? 'Loading weather…'
                : value && !stale
                  ? `Updated ${formatUpdated(value.fetchedAt)}`
                  : error
                    ? ''
                    : 'Weather loads automatically.'}
            </span>
            <button className="btn sm" type="button" onClick={() => void load()} disabled={loading || !date}>
              ↻ {value && !stale ? 'Update weather' : 'Load weather'}
            </button>
          </div>
          {error && <p className="status-note">{error}</p>}
          {hasForecast && !stale && !loading && (
            <p className="hint wx-note">
              Times marked “forecast” haven't happened yet. Tap Update weather later in the day to
              replace them with measured conditions.
            </p>
          )}
        </div>
      )}
      {legacy && !value && <p className="hint">Previously entered: {legacy}</p>}
    </div>
  );
}
