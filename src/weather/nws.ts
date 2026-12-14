// Job site weather from the US National Weather Service (api.weather.gov):
// free, no API key, public-domain data, and fine for business use. The ZIP
// code is turned into a location with Zippopotam.us (also free, no key).
//
// For the report date, the card shows 7:00 AM, 12:00 PM and 4:00 PM (job site
// local time). Times that have already happened use what the nearest weather
// station measured; later times use the NWS hourly forecast. NWS keeps about
// 7 days of station readings, so older dates can't be filled in.

import type { WeatherSlot, WeatherSnapshot } from '../types';

const SLOT_HOURS: { hour: number; label: string }[] = [
  { hour: 7, label: '7:00 AM' },
  { hour: 12, label: '12:00 PM' },
  { hour: 16, label: '4:00 PM' },
];

export const WEATHER_SOURCE = 'National Weather Service';

export class WeatherError extends Error {}

/** "Oct 26, 2026 at 6:47 AM" */
export function formatUpdated(ms: number): string {
  const d = new Date(ms);
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

async function getJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/geo+json, application/json' } });
    if (!res.ok) throw new WeatherError(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof WeatherError) throw e;
    throw new WeatherError(navigator.onLine ? "Couldn't reach the weather service." : "You're offline.");
  } finally {
    window.clearTimeout(timer);
  }
}

// ---- time helpers (job site time zone, which may differ from the device's) ----

/** Offset (ms) of `tz` from UTC at instant `utcMs`. */
function tzOffset(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - utcMs;
}

/** UTC ms for wall-clock `hour`:00 on `date` (YYYY-MM-DD) in time zone `tz`. */
export function zonedTime(date: string, hour: number, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hour);
  let utc = guess - tzOffset(guess, tz);
  utc = guess - tzOffset(utc, tz); // settle across DST changes
  return utc;
}

/** "PT6H" / "P1DT3H" → ms. */
function isoDurationMs(dur: string): number {
  const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(dur);
  if (!m) return 0;
  return ((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3] || 0)) * 60000;
}

// ---- unit / text helpers ----

const CARDINAL: Record<string, number> = {
  N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
  S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
};

interface Qv { value: number | null; unitCode?: string }

const round = (n: number | null, dp = 0) => (n == null ? null : Math.round(n * 10 ** dp) / 10 ** dp);
const cToF = (c: number | null) => (c == null ? null : (c * 9) / 5 + 32);
function speedMph(q: Qv | undefined): number | null {
  if (!q || q.value == null) return null;
  if (q.unitCode?.endsWith('km_h-1')) return q.value / 1.609344;
  if (q.unitCode?.endsWith('m_s-1')) return q.value * 2.236936;
  return q.value;
}
function mm(q: Qv | undefined): number {
  if (!q || q.value == null) return 0;
  return q.unitCode?.endsWith(':m') ? q.value * 1000 : q.value;
}
const isNight = (iconUrl?: string | null) => !!iconUrl && /\/night\//.test(iconUrl);

// ---- API shapes (only the parts used) ----

interface ZipResp { places: { 'place name': string; latitude: string; longitude: string; 'state abbreviation': string }[] }
interface PointResp { properties: { forecastHourly: string; forecastGridData: string; observationStations: string; timeZone: string } }
interface HourlyResp {
  properties: {
    periods: {
      startTime: string;
      endTime: string;
      temperature: number;
      temperatureUnit: string;
      windSpeed: string;
      windDirection: string;
      relativeHumidity?: Qv;
      shortForecast: string;
      isDaytime: boolean;
    }[];
  };
}
interface GridResp { properties: { quantitativePrecipitation: { uom?: string; values: { validTime: string; value: number | null }[] } } }
interface StationsResp { features: { properties: { stationIdentifier: string } }[] }
interface Obs {
  timestamp: string;
  textDescription: string;
  icon: string | null;
  temperature: Qv;
  windSpeed: Qv;
  windDirection: Qv;
  relativeHumidity: Qv;
  precipitationLastHour: Qv;
}
interface ObsResp { features: { properties: Obs }[] }

/** Rain measured in [from, to): station readings report rain since the last
 *  routine (hourly) reading, so keep the largest value per routine period. */
function observedRainMm(obs: Obs[], from: number, to: number): number {
  const times = obs.map((o) => new Date(o.timestamp));
  const minutes = new Map<number, number>();
  times.forEach((t) => minutes.set(t.getUTCMinutes(), (minutes.get(t.getUTCMinutes()) ?? 0) + 1));
  const routineMin = [...minutes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const buckets = new Map<number, number>();
  obs.forEach((o, i) => {
    const t = times[i].getTime();
    if (t < from || t >= to + 60 * 60000) return;
    const b = new Date(t);
    if (b.getUTCMinutes() > routineMin) b.setUTCHours(b.getUTCHours() + 1);
    b.setUTCMinutes(routineMin, 0, 0);
    const key = b.getTime();
    if (key - 60 * 60000 >= to) return;
    buckets.set(key, Math.max(buckets.get(key) ?? 0, mm(o.precipitationLastHour)));
  });
  return [...buckets.values()].reduce((a, b) => a + b, 0);
}

/** Forecast rain in [from, to) from the NWS grid's 6-hour precipitation amounts. */
function forecastRainMm(grid: GridResp, from: number, to: number): number {
  const scale = grid.properties.quantitativePrecipitation.uom?.endsWith(':m') ? 1000 : 1;
  let total = 0;
  for (const v of grid.properties.quantitativePrecipitation.values) {
    if (v.value == null) continue;
    const [start, dur] = v.validTime.split('/');
    const s = new Date(start).getTime();
    const e = s + isoDurationMs(dur);
    const overlap = Math.min(e, to) - Math.max(s, from);
    if (overlap > 0 && e > s) total += (v.value * scale * overlap) / (e - s);
  }
  return total;
}

/** Load the weather card for a US ZIP code and report date (YYYY-MM-DD). */
export async function fetchWeather(zip: string, date: string): Promise<WeatherSnapshot> {
  let z: ZipResp;
  try {
    z = await getJson<ZipResp>(`https://api.zippopotam.us/us/${zip}`);
  } catch (e) {
    if (e instanceof WeatherError && e.message === 'HTTP 404') throw new WeatherError(`ZIP code ${zip} wasn't found.`);
    throw e;
  }
  const p = z.places[0];
  const lat = Number(p.latitude).toFixed(4);
  const lon = Number(p.longitude).toFixed(4);
  const place = `${p['place name']}, ${p['state abbreviation']}`;

  const pt = (await getJson<PointResp>(`https://api.weather.gov/points/${lat},${lon}`)).properties;
  const tz = pt.timeZone;
  const now = Date.now();
  const dayStart = zonedTime(date, 0, tz);
  const dayEnd = zonedTime(date, 24, tz);
  const slotTimes = SLOT_HOURS.map((s) => ({ ...s, t: zonedTime(date, s.hour, tz) }));

  const needObs = dayStart < now;
  const needForecast = slotTimes.some((s) => s.t > now);
  const needGrid = dayEnd > now;

  // Station readings: try the nearest few stations until one has data.
  let obs: Obs[] = [];
  if (needObs) {
    const stations = await getJson<StationsResp>(`${pt.observationStations}?limit=3`);
    const start = new Date(dayStart - 2 * 60 * 60000).toISOString();
    const end = new Date(Math.min(dayEnd, now) + 60 * 60000).toISOString();
    for (const st of stations.features) {
      try {
        const r = await getJson<ObsResp>(
          `https://api.weather.gov/stations/${st.properties.stationIdentifier}/observations?start=${start}&end=${end}`,
        );
        obs = r.features.map((f) => f.properties).filter((o) => o.temperature?.value != null);
        if (obs.length) break;
      } catch {
        /* try the next station */
      }
    }
  }
  const hourly = needForecast ? await getJson<HourlyResp>(pt.forecastHourly).catch(() => null) : null;
  const grid = needGrid ? await getJson<GridResp>(pt.forecastGridData).catch(() => null) : null;

  const slots: WeatherSlot[] = slotTimes.map(({ label, t }) => {
    const base: WeatherSlot = {
      label,
      time: new Date(t).toISOString(),
      source: 'unavailable',
      condition: '',
      isDay: true,
      tempF: null,
      windMph: null,
      windFromDeg: null,
      humidity: null,
    };
    if (t <= now) {
      // Nearest station reading within 90 minutes of the slot.
      let best: Obs | null = null;
      let bestGap = 90 * 60000;
      for (const o of obs) {
        const gap = Math.abs(new Date(o.timestamp).getTime() - t);
        if (gap <= bestGap) {
          best = o;
          bestGap = gap;
        }
      }
      if (!best) return base;
      const calm = (best.windSpeed?.value ?? 0) === 0;
      return {
        ...base,
        source: 'observed',
        condition: best.textDescription || '—',
        isDay: !isNight(best.icon),
        tempF: round(cToF(best.temperature.value)),
        windMph: round(speedMph(best.windSpeed)),
        windFromDeg: calm ? null : best.windDirection?.value ?? null,
        humidity: round(best.relativeHumidity?.value ?? null),
      };
    }
    const period = hourly?.properties.periods.find(
      (pd) => new Date(pd.startTime).getTime() <= t && t < new Date(pd.endTime).getTime(),
    );
    if (!period) return base;
    const speeds = (period.windSpeed.match(/\d+/g) ?? []).map(Number);
    return {
      ...base,
      source: 'forecast',
      condition: period.shortForecast,
      isDay: period.isDaytime,
      tempF: period.temperatureUnit === 'C' ? round(cToF(period.temperature)) : period.temperature,
      windMph: speeds.length ? Math.max(...speeds) : null,
      windFromDeg: CARDINAL[period.windDirection] ?? null,
      humidity: round(period.relativeHumidity?.value ?? null),
    };
  });

  // Rain: measured so far today + forecast for the rest of the day.
  let rainMm = 0;
  const basis: string[] = [];
  if (needObs && obs.length) {
    rainMm += observedRainMm(obs, dayStart, Math.min(dayEnd, now));
    basis.push('observed');
  }
  if (needGrid && grid) {
    rainMm += forecastRainMm(grid, Math.max(dayStart, now), dayEnd);
    basis.push('forecast');
  }

  if (slots.every((s) => s.source === 'unavailable')) {
    throw new WeatherError(
      dayEnd < now - 6 * 24 * 60 * 60000
        ? 'The weather service only keeps about 7 days of readings, so this date can no longer be filled in.'
        : dayStart > now + 6 * 24 * 60 * 60000
          ? 'The forecast only covers about the next 7 days.'
          : 'No weather data is available for this date yet.',
    );
  }

  return {
    zip,
    place,
    date,
    rainIn: basis.length ? round(rainMm / 25.4, 2) : null,
    rainBasis: basis.length ? (basis.join(' + ') as WeatherSnapshot['rainBasis']) : null,
    slots,
    fetchedAt: now,
    source: WEATHER_SOURCE,
  };
}
