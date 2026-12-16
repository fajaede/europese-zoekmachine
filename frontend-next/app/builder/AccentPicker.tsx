'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { applyAccent, findAccent } from './accent-color';

type Props = {
  html: string;
  accent?: string;
  onChange: (accent: string | undefined) => void;
};

const PRESETS: { value: string; label: string }[] = [
  { value: '#2457dc', label: 'Blauw' },
  { value: '#0f766e', label: 'Petrol' },
  { value: '#15803d', label: 'Groen' },
  { value: '#c2410c', label: 'Oranje' },
  { value: '#b91c1c', label: 'Rood' },
  { value: '#be185d', label: 'Roze' },
  { value: '#7c3aed', label: 'Paars' },
];

export default function AccentPicker({ html, accent, onChange }: Props) {
  const original = useMemo(() => findAccent(html), [html]);
  // the colour field fires for every movement: show it at once, apply it when it rests
  const [draft, setDraft] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const used = useMemo(() => (accent ? applyAccent(html, accent).accent : null), [html, accent]);
  if (!original) return null;

  function choose(value: string | undefined) {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setDraft(null);
    onChange(value);
  }

  function drag(value: string) {
    setDraft(value);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => choose(value), 200);
  }

  const current = (draft ?? accent ?? original).toLowerCase();

  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-white/80 px-4 py-3" aria-labelledby="accent-title">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="accent-title" className="text-sm font-bold text-slate-800">
          Accentkleur
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => choose(preset.value)}
              aria-label={preset.label}
              aria-pressed={current === preset.value}
              title={preset.label}
              style={{ backgroundColor: preset.value }}
              className={`h-7 w-7 rounded-full cursor-pointer ring-offset-2 transition-shadow focus-visible:ring-2 focus-visible:ring-slate-500 ${
                current === preset.value ? 'ring-2 ring-slate-800' : 'hover:ring-2 hover:ring-slate-300'
              }`}
            />
          ))}
          <label className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white py-1 pl-1.5 pr-3 text-xs font-semibold text-slate-700 cursor-pointer hover:bg-slate-50">
            <input
              type="color"
              value={current}
              onChange={(event) => drag(event.target.value)}
              className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0"
            />
            Eigen kleur
          </label>
          {accent && (
            <button
              type="button"
              onClick={() => choose(undefined)}
              className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Origineel
            </button>
          )}
        </div>
      </div>
      {accent && used && used !== accent.toLowerCase() && (
        <p role="status" className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: used }} />
          Iets aangepast naar {used}, zodat tekst en knoppen goed leesbaar blijven.
        </p>
      )}
    </section>
  );
}
