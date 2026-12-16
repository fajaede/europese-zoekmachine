'use client';

import { useRef, useState } from 'react';
import { findImageSlots, hasOwnImages, processImage, type SiteEdits } from './site-images';

type Props = {
  html: string;
  edits: SiteEdits;
  /** gets the current edits: processing a photo takes a moment, other edits may come in between */
  onChange: (update: (current: SiteEdits) => SiteEdits) => void;
  onDownloadZip: () => void;
  storageWarning: boolean;
};

const PHOTO_MAX = 1920;
const LOGO_MAX = 512;

export default function ImagePanel({ html, edits, onChange, onDownloadZip, storageWarning }: Props) {
  const slots = findImageSlots(html);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const targetRef = useRef<string | null>(null);

  function pick(target: string) {
    targetRef.current = target;
    setError(null);
    inputRef.current?.click();
  }

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    const target = targetRef.current;
    if (!file || !target) return;
    setBusy(target);
    try {
      if (target === 'logo') {
        const logo = await processImage(file, LOGO_MAX, true);
        onChange((current) => ({ ...current, logo }));
      } else {
        const image = await processImage(file, PHOTO_MAX, false);
        onChange((current) => ({ ...current, images: { ...current.images, [target]: image } }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'De afbeelding kon niet worden verwerkt.');
    } finally {
      setBusy(null);
    }
  }

  function reset(target: string) {
    if (target === 'logo') {
      onChange((current) => ({ ...current, logo: undefined }));
    } else {
      onChange((current) => {
        const images = { ...current.images };
        delete images[target];
        return { ...current, images };
      });
    }
  }

  const buttonClass =
    'rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50';

  return (
    <section className="mt-4 rounded-2xl border border-slate-200 bg-white/80 p-4" aria-labelledby="own-images-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="own-images-title" className="text-sm font-bold text-slate-800">
          Eigen foto&apos;s en logo
        </h2>
        <p className="text-xs text-slate-500">
          Je bestanden blijven in je browser: ze worden verkleind en gaan niet naar onze server.
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => void handleFile(event)}
      />

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        <li className="rounded-xl border border-slate-200 bg-slate-50 p-2">
          <div className="flex h-24 items-center justify-center rounded-lg bg-white">
            {edits.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- local data URL, not optimisable
              <img src={edits.logo} alt="Je logo" className="max-h-20 max-w-full object-contain" />
            ) : (
              <span className="text-xs text-slate-400">Geen logo</span>
            )}
          </div>
          <p className="mt-1.5 truncate text-xs font-semibold text-slate-700">Logo</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <button type="button" className={buttonClass} disabled={busy !== null} onClick={() => pick('logo')}>
              {busy === 'logo' ? 'Bezig…' : edits.logo ? 'Vervangen' : 'Toevoegen'}
            </button>
            {edits.logo && (
              <button type="button" className={buttonClass} onClick={() => reset('logo')}>
                Verwijderen
              </button>
            )}
          </div>
        </li>

        {slots.map((slot) => {
          const own = edits.images[slot.id];
          return (
            <li key={slot.id} className={`rounded-xl border p-2 ${own ? 'border-orange-300 bg-orange-50' : 'border-slate-200 bg-slate-50'}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- remote Unsplash thumb or local data URL */}
              <img src={own || slot.thumb} alt="" className="h-24 w-full rounded-lg object-cover" loading="lazy" />
              <p className="mt-1.5 truncate text-xs font-semibold text-slate-700" title={slot.label}>
                {own ? 'Eigen foto' : slot.label}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button type="button" className={buttonClass} disabled={busy !== null} onClick={() => pick(slot.id)}>
                  {busy === slot.id ? 'Bezig…' : 'Vervangen'}
                </button>
                {own && (
                  <button type="button" className={buttonClass} onClick={() => reset(slot.id)}>
                    Origineel
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {slots.length === 0 && (
        <p className="mt-2 text-xs text-slate-500">Deze website heeft geen foto&apos;s om te vervangen.</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {storageWarning && (
        <p role="status" className="mt-3 text-xs text-amber-700">
          Je browser heeft geen ruimte meer om deze website met je foto&apos;s te bewaren. Download hem als ZIP, anders
          ben je je foto&apos;s kwijt na het vernieuwen van de pagina.
        </p>
      )}
      {hasOwnImages(edits) && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onDownloadZip}
            className="rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 cursor-pointer"
          >
            Download ZIP
          </button>
          <span className="text-xs text-slate-500">
            Je foto&apos;s zijn al gekoppeld: open index.html en het werkt. Voor je webhosting upload je de inhoud van de map
            voor-hosting.
          </span>
        </div>
      )}
    </section>
  );
}
