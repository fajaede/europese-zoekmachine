// A visitor's own accent colour for a generated site, applied in the browser (no new generation).
// Pages from our templates have two fixed variables. In older light pages the model wrote the CSS, so
// there the accent is detected and every shade of it is moved to the new hue. Luminance, and with it the
// contrast of text, is kept within safe limits: a colour that is too light becomes a bit darker.

type Rgb = [number, number, number];
type Hsl = [number, number, number];

/** Luminance limit for white text with a contrast of at least 4.5:1. */
const WHITE_TEXT_MAX = 0.183;
/** Lower limit on the dark design: 3:1 against its #07080c background. */
const ON_DARK_MIN = 0.11;
const HUE_WINDOW = 28;

const TEMPLATE_ROOT = /:root\{--accent:(#[0-9a-f]{6});--accent-2:(#[0-9a-f]{6})(;--light:1)?\}/i;
const STYLE_BLOCK = /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi;
const COLOR = /url\([^)]*\)|#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|(?:rgb|hsl)a?\([^()]*\)/gi;

function parseHex(hex: string): { rgb: Rgb; alpha: string } | null {
  let digits = hex.slice(1);
  if (digits.length < 6) digits = [...digits].map((d) => d + d).join('');
  const value = parseInt(digits.slice(0, 6), 16);
  if (Number.isNaN(value)) return null;
  const alpha = digits.length === 8 ? String(Math.round((parseInt(digits.slice(6), 16) / 255) * 1000) / 1000) : '';
  return { rgb: [(value >> 16) & 255, (value >> 8) & 255, value & 255], alpha };
}

function parseColor(text: string): { rgb: Rgb; alpha: string } | null {
  if (text.startsWith('#')) return parseHex(text);
  const match = /^(rgb|hsl)a?\(([^()]*)\)$/i.exec(text);
  if (!match) return null;
  const parts = match[2].trim().split(/[\s,/]+/);
  const numbers = parts.slice(0, 3).map(parseFloat);
  if (parts.length < 3 || parts.length > 4 || numbers.some(Number.isNaN)) return null;
  const alpha = parts[3] ?? '';
  if (match[1].toLowerCase() === 'hsl') {
    return { rgb: hslToRgb([((numbers[0] % 360) + 360) % 360, numbers[1] / 100, numbers[2] / 100]), alpha };
  }
  const rgb = numbers.map((n, i) => (parts[i].endsWith('%') ? n * 2.55 : n));
  return { rgb: rgb as Rgb, alpha };
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl([r, g, b]: Rgb): Hsl {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const light = (max + min) / 2;
  if (delta === 0) return [0, 0, light];
  const saturation = delta / (1 - Math.abs(2 * light - 1));
  let hue: number;
  if (max === red) hue = ((green - blue) / delta + 6) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  return [hue * 60, saturation, light];
}

function hslToRgb([hue, saturation, light]: Hsl): Rgb {
  const a = saturation * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return [channel(0), channel(8), channel(4)];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function chroma(rgb: Rgb): number {
  return (Math.max(...rgb) - Math.min(...rgb)) / 255;
}

/** The colour with this hue and saturation whose luminance is `target`. */
function withLuminance(hue: number, saturation: number, target: number): Rgb {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (luminance(hslToRgb([hue, saturation, middle])) < target) low = middle;
    else high = middle;
  }
  return hslToRgb([hue, saturation, low]);
}

function clampLuminance(rgb: Rgb, min: number, max: number): Rgb {
  const current = luminance(rgb);
  if (current >= min && current <= max) return rgb;
  const [hue, saturation] = rgbToHsl(rgb);
  // a small margin, so rounding to whole channels stays inside the limit
  return withLuminance(hue, saturation, current < min ? min * 1.02 : max * 0.98);
}

function isAccentCandidate(rgb: Rgb): boolean {
  const light = luminance(rgb);
  return chroma(rgb) >= 0.2 && light > 0.01 && light < 0.8;
}

/** The accent in CSS written by the model: button backgrounds count most, then names, then use. */
function detectAccent(css: string): { accent: Rgb; whiteText: boolean } | null {
  const variables = new Map<string, string>();
  const scores = new Map<string, number>();
  let whiteText = false;

  for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) {
    if (!variables.has(match[1])) variables.set(match[1], match[2].trim());
  }
  const colorsIn = (value: string, depth = 0): string[] => {
    const found: string[] = [];
    for (const [text] of value.matchAll(COLOR)) {
      const color = parseColor(text);
      if (color && isAccentCandidate(color.rgb)) found.push(toHex(color.rgb));
    }
    if (depth < 4) {
      for (const match of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
        found.push(...colorsIn(variables.get(match[1]) ?? '', depth + 1));
      }
    }
    return found;
  };
  const isLight = (value: string): boolean => {
    const name = /^var\(\s*(--[\w-]+)/.exec(value)?.[1];
    const text = (name ? variables.get(name) : value) ?? '';
    const color = parseColor(text.trim());
    return /^white\b/i.test(text) || (color !== null && luminance(color.rgb) > 0.8);
  };
  const add = (hex: string | undefined, points: number) => {
    if (hex) scores.set(hex, (scores.get(hex) ?? 0) + points);
  };

  for (const [name, value] of variables) {
    if (/accent|primary|brand|primair|hoofd/i.test(name)) add(colorsIn(value)[0], 3);
  }
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const mainButton = /btn|button|cta|knop/i.test(rule[1]) && !/ghost|outline|secondary|secundair|:hover|:focus/i.test(rule[1]);
    for (const declaration of rule[2].matchAll(/(?:^|;)\s*([a-z-]+)\s*:\s*([^;]+)/gi)) {
      if (declaration[1].startsWith('--')) continue;
      if (mainButton && declaration[1].toLowerCase() === 'color' && isLight(declaration[2])) whiteText = true;
      const colors = colorsIn(declaration[2]);
      if (mainButton && /^background/i.test(declaration[1])) add(colors[0], 10);
      for (const hex of colors) add(hex, 1);
    }
  }

  let best: string | null = null;
  for (const [hex, score] of scores) {
    if (best === null || score > (scores.get(best) ?? 0)) best = hex;
  }
  const accent = best ? parseHex(best)?.rgb : undefined;
  return accent ? { accent, whiteText } : null;
}

type Plan = {
  original: string;
  apply: (picked: Rgb) => { accent: string; html: string };
};

function planFor(html: string): Plan | null {
  const template = TEMPLATE_ROOT.exec(html);
  if (template) {
    const light = template[3] ?? '';
    return {
      original: template[1].toLowerCase(),
      apply: (picked) => {
        const accent = clampLuminance(picked, light ? 0 : ON_DARK_MIN, WHITE_TEXT_MAX);
        const [hue, saturation] = rgbToHsl(accent);
        // dark page: a bright second colour; light page: a dark shade that is readable on white
        const accent2 = withLuminance(hue, saturation, light ? Math.min(0.05, luminance(accent) * 0.45) : 0.5);
        const root = `:root{--accent:${toHex(accent)};--accent-2:${toHex(accent2)}${light}}`;
        return { accent: toHex(accent), html: html.replace(TEMPLATE_ROOT, root) };
      },
    };
  }

  const css = [...html.matchAll(STYLE_BLOCK)].map((match) => match[2]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const detected = detectAccent(css);
  if (!detected) return null;
  const original = detected.accent;
  const [baseHue, baseSaturation] = rgbToHsl(original);
  const baseLuminance = luminance(original);

  return {
    original: toHex(original),
    apply: (picked) => {
      // white text needs a dark accent; a light accent with dark text keeps its luminance
      const accent =
        detected.whiteText || baseLuminance <= WHITE_TEXT_MAX
          ? clampLuminance(picked, 0, WHITE_TEXT_MAX)
          : clampLuminance(picked, baseLuminance, baseLuminance);
      const [hue, saturation] = rgbToHsl(accent);
      const accentLuminance = luminance(accent);

      const recolor = (text: string): string => {
        const color = parseColor(text);
        if (!color) return text;
        const [colorHue, colorSaturation] = rgbToHsl(color.rgb);
        const distance = Math.abs(((colorHue - baseHue + 540) % 360) - 180);
        const light = luminance(color.rgb);
        // greys and near-black text colours stay as they are
        if (distance > HUE_WINDOW || chroma(color.rgb) < (light > 0.7 ? 0.02 : 0.2)) return text;
        let next: Rgb;
        if (toHex(color.rgb) === toHex(original)) {
          next = accent;
        } else {
          const target = light < baseLuminance ? light * Math.min(1, accentLuminance / baseLuminance) : light;
          next = withLuminance(hue, Math.min(1, saturation * Math.min(1, colorSaturation / baseSaturation)), target);
        }
        if (!color.alpha) return toHex(next);
        return `rgba(${next.map((c) => Math.round(c)).join(',')},${color.alpha})`;
      };
      const recolorAll = (text: string) => text.replace(COLOR, recolor);

      const out = html
        // only inside { … }, so an id selector such as #cafe is left alone
        .replace(STYLE_BLOCK, (_m, open: string, body: string, close: string) => open + body.replace(/\{[^{}]*\}/g, recolorAll) + close)
        .replace(/\s(?:style|fill|stroke|stop-color)\s*=\s*(?:"[^"]*"|'[^']*')/gi, recolorAll);
      return { accent: toHex(accent), html: out };
    },
  };
}

/** The page's own accent colour, or null when none was found. */
export function findAccent(html: string): string | null {
  return planFor(html)?.original ?? null;
}

/** The page in the picked colour; `accent` is the colour really used (adjusted to stay readable). */
export function applyAccent(html: string, picked: string): { html: string; accent: string | null } {
  if (!/^#[0-9a-f]{6}$/i.test(picked)) return { html, accent: null };
  const color = parseHex(picked);
  const plan = planFor(html);
  return color && plan ? plan.apply(color.rgb) : { html, accent: null };
}
