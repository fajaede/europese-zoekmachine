'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { findTexts, type TextSection } from './site-texts';
import type { SiteEdits } from './site-images';

type Props = {
  html: string;
  edits: SiteEdits;
  onChange: (update: (current: SiteEdits) => SiteEdits) => void;
  /** asks the AI for new texts (1 credit); throws an Error with a Dutch message */
  onRewrite: (texts: string[], instruction: string) => Promise<string[]>;
  /** null when not signed in */
  credits: number | null;
};

const MAX_REWRITE_CHARS = 12_000;
const MAX_REWRITE_TEXTS = 150;

const FIELD_CLASS =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20';
const BUTTON_CLASS =
  'rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50';

/** Keeps typing local; the page is updated when the visitor pauses or leaves the field. */
function DraftField({ label, value, placeholder, long, onCommit }: {
  label: string;
  value: string;
  placeholder?: string;
  long?: boolean;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  // typed but not yet on the page
  const pendingRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  function commit() {
    const next = pendingRef.current;
    pendingRef.current = null;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (next !== null && next !== value) onCommit(next);
  }

  function type(next: string) {
    setDraft(next);
    pendingRef.current = next;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(commit, 700);
  }

  const shared = {
    value: draft ?? value,
    placeholder,
    maxLength: 2000,
    className: FIELD_CLASS,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => type(event.target.value),
    onBlur: () => {
      commit();
      setDraft(null);
    },
  };
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-slate-500">{label}</span>
      {long ? <textarea rows={3} {...shared} /> : <input type="text" {...shared} />}
    </label>
  );
}

export default function TextPanel({ html, edits, onChange, onRewrite, credits }: Props) {
  const { sections, fields } = useMemo(() => findTexts(html), [html]);
  const texts = edits.texts ?? {};
  const values = edits.fields ?? {};
  const filled = fields.filter((field) => values[field]?.trim()).length;

  function setText(id: string, original: string, text: string) {
    onChange((current) => {
      const next = { ...current.texts };
      if (text === original) delete next[id];
      else next[id] = text;
      return { ...current, texts: next };
    });
  }

  function setField(field: string, value: string) {
    onChange((current) => {
      const next = { ...current.fields };
      if (value.trim()) next[field] = value;
      else delete next[field];
      return { ...current, fields: next };
    });
  }

  if (sections.length === 0) return null;

  return (
    <section className="mt-4 rounded-2xl border border-slate-200 bg-white/80 p-4" aria-labelledby="own-texts-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="own-texts-title" className="text-sm font-bold text-slate-800">
          Teksten aanpassen
        </h2>
        <p className="text-xs text-slate-500">Zelf aanpassen is gratis. Laten herschrijven door AI kost 1 credit (€0,50) per keer.</p>
      </div>

      {fields.length > 0 && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
          <h3 className="text-sm font-bold text-slate-800">
            Invulvelden <span className="font-normal text-slate-500">({filled} van {fields.length} ingevuld)</span>
          </h3>
          <p className="mb-3 text-xs text-slate-500">Vul één keer in; het komt overal op de website, ook in links en in de gegevens voor Google.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((field) => (
              <DraftField
                key={field}
                label={field.slice(1, -1)}
                value={values[field] ?? ''}
                placeholder={field}
                onCommit={(value) => setField(field, value)}
              />
            ))}
          </div>
        </div>
      )}

      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {sections.map((section) => (
          <SectionEditor
            key={section.id}
            section={section}
            texts={texts}
            onText={setText}
            onChange={onChange}
            onRewrite={onRewrite}
            credits={credits}
          />
        ))}
      </div>
    </section>
  );
}

function SectionEditor({ section, texts, onText, onChange, onRewrite, credits }: {
  section: TextSection;
  texts: Record<string, string>;
  onText: (id: string, original: string, text: string) => void;
  onChange: Props['onChange'];
  onRewrite: Props['onRewrite'];
  credits: number | null;
}) {
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the texts before the last rewrite, to undo it
  const [before, setBefore] = useState<Record<string, string> | null>(null);

  const changed = section.slots.filter((slot) => texts[slot.id] !== undefined).length;
  // an emptied text stays empty: the AI gets only texts that are there
  const current = section.slots.filter((slot) => (texts[slot.id] ?? slot.text).trim());
  const currentTexts = current.map((slot) => texts[slot.id] ?? slot.text);
  const tooLarge = current.length > MAX_REWRITE_TEXTS || currentTexts.reduce((sum, text) => sum + text.length, 0) > MAX_REWRITE_CHARS;

  function replaceSection(next: Record<string, string>) {
    onChange((edits) => {
      const all = { ...edits.texts };
      for (const slot of section.slots) {
        if (next[slot.id] === undefined || next[slot.id] === slot.text) delete all[slot.id];
        else all[slot.id] = next[slot.id];
      }
      return { ...edits, texts: all };
    });
  }

  function ownTexts(): Record<string, string> {
    return Object.fromEntries(section.slots.filter((slot) => texts[slot.id] !== undefined).map((slot) => [slot.id, texts[slot.id]]));
  }

  async function rewrite() {
    setBusy(true);
    setError(null);
    const previous = ownTexts();
    try {
      const result = await onRewrite(currentTexts, instruction.trim());
      const next = { ...previous };
      current.forEach((slot, index) => {
        next[slot.id] = result[index];
      });
      replaceSection(next);
      setBefore(previous);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Herschrijven is niet gelukt.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="group">
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
        <span className="min-w-0 truncate">{section.title}</span>
        <span className="shrink-0 text-xs font-normal text-slate-500">
          {changed > 0 ? `${changed} aangepast` : `${section.slots.length} ${section.slots.length === 1 ? 'tekst' : 'teksten'}`}
        </span>
      </summary>
      <div className="space-y-3 px-3 pb-4 pt-1">
        <fieldset disabled={busy} className="space-y-3 disabled:opacity-60">
          {section.slots.map((slot) => (
            <DraftField
              key={slot.id}
              label={slot.label}
              value={texts[slot.id] ?? slot.text}
              long={slot.text.length > 70}
              onCommit={(text) => onText(slot.id, slot.text, text)}
            />
          ))}
        </fieldset>
        {changed > 0 && (
          <button
            type="button"
            className={BUTTON_CLASS}
            disabled={busy}
            onClick={() => {
              replaceSection({});
              setBefore(null);
            }}
          >
            Originele teksten
          </button>
        )}

        {section.rewritable && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Laat AI dit onderdeel herschrijven</span>
              <input
                type="text"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                maxLength={500}
                placeholder="Bijv. korter en persoonlijker, met nadruk op snelle service"
                className={FIELD_CLASS}
              />
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void rewrite()}
                disabled={busy || tooLarge || instruction.trim().length < 3 || !credits}
                className="rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {busy ? 'Bezig met herschrijven…' : 'Herschrijf · 1 credit (€0,50)'}
              </button>
              {before && !busy && (
                <button
                  type="button"
                  className={BUTTON_CLASS}
                  onClick={() => {
                    replaceSection(before);
                    setBefore(null);
                  }}
                >
                  Ongedaan maken
                </button>
              )}
              <span className="text-xs text-slate-500">
                {tooLarge
                  ? 'Dit onderdeel is te groot om te laten herschrijven.'
                  : credits === null
                    ? 'Bevestig bovenaan eerst je e-mailadres.'
                    : credits < 1
                      ? 'Je hebt geen credits. Koop ze bovenaan de pagina.'
                      : `Nog ${credits} ${credits === 1 ? 'credit' : 'credits'}.`}
              </span>
            </div>
            {error && (
              <p role="alert" className="mt-2 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
