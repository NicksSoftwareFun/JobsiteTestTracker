// Weather icons drawn once as SVG: shown inline in the app, and rasterized to
// PNG for the exported PDF (pdf-lib can't draw emoji or arrow characters).

export type WeatherIconKind =
  | 'sun'
  | 'moon'
  | 'partly-day'
  | 'partly-night'
  | 'cloud'
  | 'rain'
  | 'snow'
  | 'sleet'
  | 'thunder'
  | 'fog'
  | 'none';

/** Pick an icon from the NWS condition text (e.g. "Mostly Clear", "Light Rain"). */
export function iconKind(condition: string, isDay: boolean): WeatherIconKind {
  const c = condition.toLowerCase();
  if (!c || c === '—') return 'none';
  if (/thunder|t-storm|tstorm/.test(c)) return 'thunder';
  if (/snow|flurr|blizzard/.test(c)) return 'snow';
  if (/sleet|freezing|ice pellet|hail|wintry/.test(c)) return 'sleet';
  if (/rain|shower|drizzle/.test(c)) return 'rain';
  if (/fog|haze|smoke|mist|dust/.test(c)) return 'fog';
  if (/partly|mostly cloudy|considerable cloud/.test(c)) return isDay ? 'partly-day' : 'partly-night';
  if (/cloud|overcast/.test(c)) return 'cloud';
  return isDay ? 'sun' : 'moon';
}

const SUN = '#f5a623';
const CLOUD_FILL = '#e3e7ec';
const CLOUD_LINE = '#8f9aa6';
const RAIN = '#3b82f6';

const rays = (cx: number, cy: number, r1: number, r2: number) =>
  Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const p = (r: number) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
    return `<path d="M${p(r1)}L${p(r2)}" stroke="${SUN}" stroke-width="3" stroke-linecap="round"/>`;
  }).join('');
const sun = (cx: number, cy: number, r: number) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${SUN}" stroke-width="3"/>${rays(cx, cy, r + 4, r + 9)}`;
const moon = (cx: number, cy: number, r: number) =>
  `<path d="M${cx + r * 0.35} ${cy - r}a${r} ${r} 0 1 0 ${r * 0.65} ${r * 1.55}A${r * 0.8} ${r * 0.8} 0 0 1 ${cx + r * 0.35} ${cy - r}z" fill="#c9d3e0" stroke="#8796ab" stroke-width="2"/>`;
const cloud = (dy = 0) =>
  `<path d="M14 ${34 + dy}h22a7 7 0 0 0 0-14 10 10 0 0 0-19-2 8 8 0 0 0-3 16z" fill="${CLOUD_FILL}" stroke="${CLOUD_LINE}" stroke-width="2.2" stroke-linejoin="round"/>`;

const BODIES: Record<WeatherIconKind, string> = {
  sun: sun(24, 24, 8),
  moon: moon(22, 24, 11),
  'partly-day': `<g transform="translate(-4 -6) scale(.8)">${sun(24, 24, 7)}</g>${cloud(4)}`,
  'partly-night': `<g transform="translate(-2 -6) scale(.75)">${moon(22, 24, 11)}</g>${cloud(4)}`,
  cloud: cloud(),
  rain: `${cloud(-6)}<path d="M17 34l-3 7M25 34l-3 7M33 34l-3 7" stroke="${RAIN}" stroke-width="2.6" stroke-linecap="round"/>`,
  snow: `${cloud(-6)}<g fill="${RAIN}"><circle cx="16" cy="37" r="2"/><circle cx="24" cy="41" r="2"/><circle cx="32" cy="37" r="2"/></g>`,
  sleet: `${cloud(-6)}<path d="M17 34l-3 7M31 34l-3 7" stroke="${RAIN}" stroke-width="2.6" stroke-linecap="round"/><circle cx="24" cy="39" r="2" fill="${RAIN}"/>`,
  thunder: `${cloud(-6)}<path d="M26 30l-6 9h5l-3 7 8-10h-5l3-6z" fill="${SUN}" stroke="#d48806" stroke-width="1" stroke-linejoin="round"/>`,
  fog: `<path d="M9 18h30M6 25h36M9 32h30M13 39h22" stroke="${CLOUD_LINE}" stroke-width="3" stroke-linecap="round"/>`,
  none: `<path d="M14 24h20" stroke="${CLOUD_LINE}" stroke-width="3" stroke-linecap="round"/>`,
};

export function weatherIconSvg(kind: WeatherIconKind): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">${BODIES[kind]}</svg>`;
}

/** Arrow pointing the way the wind is blowing (it comes FROM `fromDeg`). */
export function windArrowSvg(fromDeg: number, color = '#3b5b85'): string {
  const towards = (fromDeg + 180) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><g transform="rotate(${towards} 12 12)"><path d="M12 3l6 9h-4v9h-4v-9H6z" fill="${color}"/></g></svg>`;
}

/** 16-point compass name for a wind direction, e.g. 315 → "NW". */
export function compass(deg: number): string {
  const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

/** Rasterize an SVG string to a PNG data URL (for embedding in the PDF). */
export function svgToPng(svg: string, px: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = px;
      canvas.height = px;
      canvas.getContext('2d')!.drawImage(img, 0, 0, px, px);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
