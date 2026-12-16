import { applyAccent } from './accent-color';
import { applyTexts } from './site-texts';

// Own photos and logo for a generated site. Everything happens in the browser: uploaded files are
// resized and re-encoded with a canvas (so only plain pixels remain) and never sent to our server.

export type SiteEdits = {
  /** Unsplash photo id -> replacement image as a data URL */
  images: Record<string, string>;
  /** logo as a data URL */
  logo?: string;
  /** own accent colour, #rrggbb */
  accent?: string;
  /** text number -> own text, see site-texts.ts */
  texts?: Record<string, string>;
  /** fill-in field, e.g. "[telefoonnummer]" -> value */
  fields?: Record<string, string>;
};

export type ImageSlot = {
  id: string;
  label: string;
  thumb: string;
};

const UNSPLASH = /https:\/\/images\.unsplash\.com\/photo-([0-9a-f]+-[0-9a-f]+)[^\s"')<>]*/gi;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/** True when there are own image files, so a ZIP with an images folder makes sense. */
export function hasOwnImages(edits: SiteEdits | undefined): boolean {
  return Boolean(edits && (edits.logo || Object.keys(edits.images).length > 0));
}

/** The photos of the generated page, one slot per photo (a photo can appear more than once). */
export function findImageSlots(html: string): ImageSlot[] {
  const slots = new Map<string, ImageSlot>();
  for (const match of html.matchAll(UNSPLASH)) {
    const id = match[1];
    if (slots.has(id)) continue;
    const thumb = match[0].replace(/&amp;/g, '&').replace(/([?&])w=\d+/, '$1w=400');
    slots.set(id, { id, label: altFor(html, match.index ?? 0), thumb });
  }
  let n = 0;
  return [...slots.values()].map((slot) => ({ ...slot, label: slot.label || `Foto ${++n}` }));
}

function altFor(html: string, position: number): string {
  const tagStart = html.lastIndexOf('<', position);
  const tagEnd = html.indexOf('>', position);
  if (tagStart < 0 || tagEnd < 0) return '';
  const tag = html.slice(tagStart, tagEnd + 1);
  if (!/^<img\b/i.test(tag)) return 'Achtergrond';
  const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]?.trim() ?? '';
  return alt.length > 60 ? `${alt.slice(0, 57)}…` : alt;
}

function extensionOf(dataUrl: string): string {
  const type = /^data:image\/([a-z]+)/i.exec(dataUrl)?.[1]?.toLowerCase();
  return type === 'jpeg' ? 'jpg' : type || 'img';
}

/**
 * The page with the edits applied. `inline` puts the images in the HTML itself (one file);
 * `files` points to images/… and returns those files for a ZIP.
 */
export function applyEdits(
  html: string,
  edits: SiteEdits | undefined,
  mode: 'inline' | 'files' = 'inline',
): { html: string; files: { name: string; dataUrl: string }[] } {
  const files: { name: string; dataUrl: string }[] = [];
  if (!edits) return { html, files };
  // colours and texts first: the page is still small, without data URLs
  const colored = edits.accent ? applyAccent(html, edits.accent).html : html;
  const page = applyTexts(colored, edits.texts, edits.fields);
  if (!hasOwnImages(edits)) return { html: page, files };

  const names = new Map<string, string>();
  let counter = 0;
  let out = page.replace(UNSPLASH, (url: string, id: string) => {
    const replacement = edits.images[id];
    if (!replacement) return url;
    if (mode === 'inline') return replacement;
    let name = names.get(id);
    if (!name) {
      name = `images/foto-${++counter}.${extensionOf(replacement)}`;
      names.set(id, name);
      files.push({ name, dataUrl: replacement });
    }
    return name;
  });

  if (edits.logo) {
    let logoSrc = edits.logo;
    if (mode === 'files') {
      logoSrc = `images/logo.${extensionOf(edits.logo)}`;
      files.push({ name: logoSrc, dataUrl: edits.logo });
    }
    out = insertLogo(out, logoSrc);
  }
  return { html: out, files };
}

/** Puts the logo in the site's logo link (or the first link in the header) and uses it as favicon. */
function insertLogo(html: string, src: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const target =
    doc.querySelector('a.logo, .logo a, .logo, .brand, header a[href="#home"], header a') ??
    doc.querySelector('header, nav');
  if (target) {
    target.querySelectorAll('.logo-mark').forEach((mark) => mark.remove());
    const img = doc.createElement('img');
    img.setAttribute('src', src);
    img.setAttribute('alt', 'Logo');
    img.setAttribute('class', 'fj-logo');
    img.setAttribute('style', 'height:40px;width:auto;max-width:180px;display:inline-block;vertical-align:middle;margin-right:10px;object-fit:contain');
    target.insertBefore(img, target.firstChild);
  }
  doc.querySelectorAll('link[rel~="icon"]').forEach((link) => link.remove());
  const icon = doc.createElement('link');
  icon.setAttribute('rel', 'icon');
  icon.setAttribute('href', src);
  doc.head.appendChild(icon);
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}

/** Resizes and re-encodes an uploaded image; returns a data URL. Throws an Error with a Dutch message. */
export async function processImage(file: File, maxSize: number, keepAlpha: boolean): Promise<string> {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new Error('Kies een JPG-, PNG- of WebP-afbeelding.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Deze afbeelding is groter dan 15 MB.');
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Deze afbeelding kon niet worden gelezen.');
  }
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Je browser kan de afbeelding niet verwerken.');
  if (!keepAlpha) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  let blob = await toBlob(canvas, 'image/webp', 0.82);
  if (!blob || blob.type !== 'image/webp') {
    // browsers without WebP encoding (older Safari)
    blob = await toBlob(canvas, keepAlpha ? 'image/png' : 'image/jpeg', 0.85);
  }
  if (!blob) throw new Error('De afbeelding kon niet worden opgeslagen.');
  return blobToDataUrl(blob);
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('De afbeelding kon niet worden gelezen.'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// --- minimal ZIP writer (stored, no compression: WebP/JPEG are compressed already) -----------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function makeZip(entries: { name: string; data: Uint8Array }[]): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, entry.data);

    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint16(8, 0x0800, true);
    header.setUint16(10, 0, true);
    header.setUint16(12, dosTime, true);
    header.setUint16(14, dosDate, true);
    header.setUint32(16, crc, true);
    header.setUint32(20, size, true);
    header.setUint32(24, size, true);
    header.setUint16(28, name.length, true);
    header.setUint32(42, offset, true);
    central.push(new Uint8Array(header.buffer), name);

    offset += 30 + name.length + size;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/zip' });
}
