// app/builder/page.tsx
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import AccentPicker from './AccentPicker';
import ImagePanel from './ImagePanel';
import TextPanel from './TextPanel';
import PreviewFrame, { type Device } from './PreviewFrame';
import { applyEdits, dataUrlBytes, makeZip, type SiteEdits } from './site-images';

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';
const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      language?: string;
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile niet beschikbaar.'))));
    script.addEventListener('error', () => reject(new Error('Captcha kon niet worden geladen.')));
  });
}

type SiteBrief = {
  target_audience?: string;
  keywords?: string[];
  core_value?: string;
};

type BuilderResponse = {
  site_brief: SiteBrief;
  site_content: Record<string, unknown>; // Using unknown for better type safety
  html: string;
  validation_report: Record<string, unknown>;
};

// Generated sites stay in this browser only (localStorage), never on our server.
const SAVED_SITES_KEY = 'fajaede-builder-sites-v1';
const MAX_SAVED_SITES = 5;

type SavedSite = {
  id: string;
  created_at: string;
  label: string;
  result: BuilderResponse;
  edits?: SiteEdits;
};

const NO_EDITS: SiteEdits = { images: {} };

function readSavedSites(): SavedSite[] {
  try {
    const raw = window.localStorage.getItem(SAVED_SITES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (site): site is SavedSite =>
        typeof site?.id === 'string' && typeof site?.label === 'string' && typeof site?.result?.html === 'string',
    );
  } catch {
    return [];
  }
}

/** Saves the list; when the browser is full, the oldest sites are dropped until it fits. */
function writeSavedSites(sites: SavedSite[]): SavedSite[] {
  let list = sites.slice(0, MAX_SAVED_SITES);
  while (list.length > 0) {
    try {
      window.localStorage.setItem(SAVED_SITES_KEY, JSON.stringify(list));
      return list;
    } catch {
      list = list.slice(0, -1);
    }
  }
  try {
    window.localStorage.removeItem(SAVED_SITES_KEY);
  } catch {
    // storage blocked (private mode or settings): nothing is kept
  }
  return [];
}

const ZIP_README = [
  'index.html',
  "  Je website in een bestand, met je foto's erin. Dubbelklik om hem te bekijken.",
  '',
  'voor-hosting',
  '  Voor je webhosting: upload alles in deze map samen (index.html en de map images).',
  "  De foto's zijn al gekoppeld; je hoeft niets aan te passen.",
  '',
].join('\r\n');

function fileSlug(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'website';
}

function CopyIcon({ done }: { done: boolean }) {
  return done ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  );
}

type BuilderAccount = {
  authenticated: boolean;
  email?: string;
  free_available: boolean;
  credits: number;
  checkout_available: boolean;
  checkout_message: string;
};

const DEVICE_OPTIONS: { value: Device; label: string; icon: string }[] = [
  { value: 'desktop', label: 'Desktop', icon: 'M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM8 20h8M12 16v4' },
  { value: 'mobile', label: 'Mobiel', icon: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 18h2' },
];

type Design = 'licht' | 'modern';

const DESIGN_OPTIONS: { value: Design; label: string; hint: string; preview: string }[] = [
  {
    value: 'licht',
    label: 'Licht en rustig',
    hint: 'Veel witruimte, past bij elke branche.',
    preview: 'linear-gradient(135deg, #ffffff 0%, #f1f5f9 55%, #fed7aa 100%)',
  },
  {
    value: 'modern',
    label: 'Modern donker',
    hint: 'Donker met gloed en glas, ideaal voor tech, creatief en horeca.',
    preview:
      'radial-gradient(60% 90% at 20% 10%, rgba(106,76,245,.75), transparent 70%), radial-gradient(50% 80% at 90% 20%, rgba(34,195,238,.55), transparent 70%), #07080c',
  },
];

export default function BuilderPage() {
  const [siteType, setSiteType] = useState('general_business');
  const [industry, setIndustry] = useState('');
  const [design, setDesign] = useState<Design>('licht');
  const [style, setStyle] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [account, setAccount] = useState<BuilderAccount | null>(null);
  const [accountMessage, setAccountMessage] = useState('');
  const [accountError, setAccountError] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [waiveWithdrawal, setWaiveWithdrawal] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const captchaContainerRef = useRef<HTMLDivElement | null>(null);
  const captchaWidgetIdRef = useRef<string | null>(null);
  const showEmailForm = account !== null && !account.authenticated && !verificationToken;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BuilderResponse | null>(null);
  const [viewMode, setViewMode] = useState<'preview' | 'html' | 'brief'>('preview');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [savedSites, setSavedSites] = useState<SavedSite[]>([]);
  const [activeSiteId, setActiveSiteId] = useState<string | null>(null);
  const [edits, setEdits] = useState<SiteEdits>(NO_EDITS);
  const editsRef = useRef<SiteEdits>(NO_EDITS);
  const activeSiteRef = useRef<string | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [device, setDevice] = useState<Device>('desktop');
  // the page as shown and downloaded: the generated HTML with the visitor's own texts, colour, photos and logo
  const displayHtml = useMemo(() => (result ? applyEdits(result.html, edits).html : ''), [result, edits]);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    editsRef.current = edits;
    activeSiteRef.current = activeSiteId;
  }, [edits, activeSiteId]);

  // Restore the sites kept in this browser; the newest opens again after a reload.
  useEffect(() => {
    let cancelled = false;
    // read after the first render: localStorage does not exist during server rendering
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (window.innerWidth < 640) setDevice('mobile');
      const sites = readSavedSites();
      setSavedSites(sites);
      if (sites.length > 0) {
        setResult((current) => current ?? sites[0].result);
        setActiveSiteId((current) => current ?? sites[0].id);
        setEdits(sites[0].edits ?? NO_EDITS);
      }
    });
    return () => {
      cancelled = true;
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function copyHtml() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(displayHtml);
      setCopyError(false);
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  }

  function downloadName(): string {
    const active = savedSites.find((site) => site.id === activeSiteId);
    return fileSlug(active?.label || industry || siteType);
  }

  function saveBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadHtml() {
    if (!result) return;
    saveBlob(new Blob([displayHtml], { type: 'text/html;charset=utf-8' }), `${downloadName()}.html`);
  }

  function downloadZip() {
    if (!result) return;
    const { html, files } = applyEdits(result.html, edits, 'files');
    const encoder = new TextEncoder();
    // The first index.html holds its own photos: it also works when it is opened inside the ZIP or
    // moved without its folder. The hosting folder has loose, smaller files for a fast website.
    const zip = makeZip([
      { name: 'index.html', data: encoder.encode(displayHtml) },
      { name: 'LEESMIJ.txt', data: encoder.encode(ZIP_README) },
      { name: 'voor-hosting/index.html', data: encoder.encode(html) },
      ...files.map((file) => ({ name: `voor-hosting/${file.name}`, data: dataUrlBytes(file.dataUrl) })),
    ]);
    saveBlob(zip, `${downloadName()}.zip`);
  }

  function changeEdits(update: (current: SiteEdits) => SiteEdits) {
    // a photo or rewrite can finish after another site was opened: then only the saved site changes
    if (activeSiteId !== activeSiteRef.current) {
      setSavedSites(
        writeSavedSites(
          readSavedSites().map((site) => (site.id === activeSiteId ? { ...site, edits: update(site.edits ?? NO_EDITS) } : site)),
        ),
      );
      return;
    }
    const next = update(editsRef.current);
    editsRef.current = next;
    setEdits(next);
    if (!activeSiteId) {
      setStorageWarning(true);
      return;
    }
    const stored = writeSavedSites(
      readSavedSites().map((site) => (site.id === activeSiteId ? { ...site, edits: next } : site)),
    );
    setSavedSites(stored);
    const kept = stored.find((site) => site.id === activeSiteId);
    setStorageWarning(!kept || JSON.stringify(kept.edits ?? NO_EDITS) !== JSON.stringify(next));
  }

  async function rewriteTexts(texts: string[], instruction: string): Promise<string[]> {
    const active = savedSites.find((site) => site.id === activeSiteId);
    const response = await fetch('/api/builder/rewrite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts, instruction, industry: (active?.label ?? industry).slice(0, 100) }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(data?.texts) || data.texts.length !== texts.length) {
      throw new Error(typeof data?.detail === 'string' ? data.detail : 'Herschrijven is niet gelukt. Probeer het later opnieuw.');
    }
    void refreshAccount().catch(() => undefined);
    return data.texts as string[];
  }

  function saveSite(generated: BuilderResponse) {
    const label = industry.trim() || siteType.replace(/_/g, ' ');
    const site: SavedSite = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      created_at: new Date().toISOString(),
      label,
      result: generated,
    };
    setSavedSites(writeSavedSites([site, ...readSavedSites()]));
    setActiveSiteId(site.id);
    setEdits(NO_EDITS);
    setStorageWarning(false);
  }

  function openSite(site: SavedSite) {
    setResult(site.result);
    setActiveSiteId(site.id);
    setEdits(site.edits ?? NO_EDITS);
    setStorageWarning(false);
    setCopied(false);
    setCopyError(false);
  }

  function deleteSite(id: string) {
    const remaining = writeSavedSites(readSavedSites().filter((site) => site.id !== id));
    setSavedSites(remaining);
    if (id === activeSiteId) {
      setResult(remaining[0]?.result ?? null);
      setActiveSiteId(remaining[0]?.id ?? null);
      setEdits(remaining[0]?.edits ?? NO_EDITS);
      setStorageWarning(false);
    }
  }

  async function refreshAccount(): Promise<BuilderAccount> {
    const response = await fetch('/api/builder/account', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.detail || 'Kon accountstatus niet ophalen.');
    }
    setAccount(data as BuilderAccount);
    return data as BuilderAccount;
  }

  useEffect(() => {
    const loadPageState = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const token = params.get('verify');
        if (token) {
          setVerificationToken(token);
        }

        const currentAccount = await refreshAccount();
        if (params.get('payment') === 'return') {
          window.history.replaceState({}, '', '/builder');
          let updatedAccount = currentAccount;
          for (let attempt = 0; attempt < 5; attempt += 1) {
            if (updatedAccount.credits > currentAccount.credits) break;
            await new Promise((resolve) => setTimeout(resolve, 1500));
            updatedAccount = await refreshAccount();
          }
          setAccountMessage('Betaling gecontroleerd. Je credits zijn bijgewerkt als de betaling is geslaagd.');
        }
      } catch (loadError) {
        setAccountError(loadError instanceof Error ? loadError.message : 'Kon accountstatus niet ophalen.');
      }
    };

    void loadPageState();
  }, []);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !showEmailForm) return;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        const container = captchaContainerRef.current;
        if (cancelled || !container || captchaWidgetIdRef.current) return;
        captchaWidgetIdRef.current = turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          language: 'nl',
          callback: (token) => setCaptchaToken(token),
          'expired-callback': () => setCaptchaToken(''),
          'error-callback': () => setCaptchaToken(''),
        });
      })
      .catch((captchaError: unknown) => {
        if (!cancelled) {
          setAccountError(captchaError instanceof Error ? captchaError.message : 'Captcha kon niet worden geladen.');
        }
      });
    return () => {
      cancelled = true;
      if (captchaWidgetIdRef.current && window.turnstile) {
        window.turnstile.remove(captchaWidgetIdRef.current);
      }
      captchaWidgetIdRef.current = null;
      setCaptchaToken('');
    };
  }, [showEmailForm]);

  function resetCaptcha() {
    setCaptchaToken('');
    if (captchaWidgetIdRef.current && window.turnstile) {
      window.turnstile.reset(captchaWidgetIdRef.current);
    }
  }

  async function handleEmailVerification() {
    setAccountError(null);
    try {
      const response = await fetch('/api/builder/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: verificationToken }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || 'De verificatielink is ongeldig of verlopen.');
      }
      setVerificationToken('');
      window.history.replaceState({}, '', '/builder');
      setAccountMessage(data.message);
      await refreshAccount();
    } catch (verificationError) {
      setAccountError(verificationError instanceof Error ? verificationError.message : 'E-mailadres bevestigen is mislukt.');
    }
  }

  async function handleVerificationRequest(e: React.FormEvent) {
    e.preventDefault();
    setAccountError(null);
    setAccountMessage('');
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setAccountError('Bevestig eerst dat je geen robot bent.');
      return;
    }
    try {
      const response = await fetch('/api/builder/auth/request-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, captcha_token: captchaToken }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || 'De verificatiemail kon niet worden verzonden.');
      }
      setAccountMessage(data.message);
    } catch (requestError) {
      setAccountError(requestError instanceof Error ? requestError.message : 'Er ging iets mis.');
    } finally {
      // Turnstile tokens are single-use; get a fresh one for any next attempt.
      resetCaptcha();
    }
  }

  async function handleCheckout() {
    if (!acceptTerms || !waiveWithdrawal) {
      setAccountError('Vink eerst beide verklaringen aan om credits te kopen.');
      return;
    }
    setCheckoutLoading(true);
    setAccountError(null);
    try {
      const response = await fetch('/api/builder/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accept_terms: acceptTerms, waive_withdrawal: waiveWithdrawal }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || 'De betaling kon niet worden gestart.');
      }
      window.location.assign(data.checkout_url);
    } catch (checkoutError) {
      setAccountError(checkoutError instanceof Error ? checkoutError.message : 'De betaling kon niet worden gestart.');
    } finally {
      setCheckoutLoading(false);
    }
  }

  async function handleLogout(everywhere = false) {
    if (everywhere && !window.confirm('Op alle apparaten afmelden? Je tegoed blijft bewaard; je logt daarna opnieuw in via je e-mail.')) {
      return;
    }
    setAccountError(null);
    const response = await fetch(everywhere ? '/api/builder/auth/logout-all' : '/api/builder/auth/logout', { method: 'POST' });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setAccountError(data.detail || 'Afmelden is mislukt.');
      return;
    }
    setAccount((current) => current ? { ...current, authenticated: false, email: undefined, credits: 0, free_available: false } : current);
    setAccountMessage(everywhere ? 'Je bent op alle apparaten afgemeld. Je tegoed blijft bewaard.' : 'Je bent afgemeld.');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!account?.authenticated) {
      setError('Bevestig eerst je e-mailadres om te genereren.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      // Gebruik een relatief pad. De `rewrites` in next.config.js handelen de proxy naar de backend af.
      const res = await fetch('/api/builder/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          site_type: siteType,
          industry,
          design,
          // never empty: older backends required a style text of 2+ characters
          style: style.trim() || (design === 'modern' ? 'modern donker' : 'licht en rustig'),
          description,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        // Verbeterde foutafhandeling om specifieke FastAPI-validatiefouten te tonen
        let errorMessage = 'Er is een onbekende fout opgetreden bij het genereren.';
        if (data.detail) {
          // FastAPI validatiefouten zitten vaak in data.detail
          errorMessage =
            typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
        }
        setError(errorMessage);
        setResult(null);
        return;
      }

      setResult(data as BuilderResponse);
      saveSite(data as BuilderResponse);
      setCopied(false);
      setCopyError(false);
      await refreshAccount();
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Een onbekende fout is opgetreden.');
      }
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen bg-slate-50 px-4 py-8 md:py-12 overflow-hidden flex flex-col justify-between">
      {/* Ambient background glows */}
      <div className="absolute inset-0 -z-10 h-full w-full bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] bg-size-[20px_20px] opacity-70"></div>
      <div className="absolute top-[-10%] left-[-10%] h-150 w-150 rounded-full bg-orange-100/40 blur-[100px] -z-10"></div>
      <div className="absolute bottom-[-10%] right-[-10%] h-150 w-150 rounded-full bg-blue-100/30 blur-[120px] -z-10"></div>

      <div className="w-full max-w-7xl mx-auto flex-1 flex flex-col relative z-10">
        {/* Navigation & Header */}
        <header className="mb-8">
          <Link href="/" className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-orange-600 transition-colors mb-4 font-semibold group">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="transform group-hover:-translate-x-0.5 transition-transform">
              <path d="m15 18-6-6 6-6" />
            </svg>
            Terug naar Zoeken
          </Link>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <h1 className="text-4xl md:text-5xl font-black text-slate-900 tracking-tight mb-2">
              fajaede<span className="bg-linear-to-r from-orange-500 to-amber-500 bg-clip-text text-transparent">Builder</span>
              </h1>
              <p className="text-slate-600 max-w-2xl text-sm md:text-base leading-relaxed">
                Ontwerp direct complete, professionele HTML-websites op basis van een korte beschrijving met behulp van kunstmatige intelligentie.
              </p>
            </div>
            {result && (
              <div className="flex flex-wrap gap-2 self-start md:self-end">
                <button
                  type="button"
                  onClick={() => void copyHtml()}
                  aria-live="polite"
                  className="inline-flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-full text-sm font-semibold transition-all shadow-sm cursor-pointer"
                >
                  <CopyIcon done={copied} />
                  {copied ? 'Gekopieerd' : 'Kopieer HTML'}
                </button>
                <button
                  type="button"
                  onClick={downloadHtml}
                  className="inline-flex items-center gap-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-5 py-2.5 rounded-full text-sm font-semibold transition-all shadow-sm cursor-pointer"
                >
                  <DownloadIcon />
                  Download .html
                </button>
              </div>
            )}
          </div>
        </header>

        <section className="mb-8 grid gap-6 rounded-3xl border border-slate-200 bg-white/90 p-6 shadow-sm md:grid-cols-[1fr_auto] md:items-center md:p-8">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-orange-600">
              Simpel en transparant
            </p>
            <h2 className="text-2xl font-bold text-slate-900">Eén website gratis proberen</h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
              Na je gratis aanvraag betaal je €0,50 per generatie of herschreven onderdeel; zelf aanpassen is gratis. Laad 10 credits op voor €5,00.
              Eenmalige betaling, geen abonnement.
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50 p-5 text-center md:min-w-56">
            <p className="text-sm font-semibold text-slate-500">Creditpakket</p>
            <p className="mt-1 text-3xl font-black text-slate-900">€5,00</p>
            <p className="text-sm text-slate-600">10 aanvragen · €0,50 per stuk</p>
            <p className="mt-1 text-xs text-slate-500">Geen btw (vrijstellingsregeling kleine ondernemingen)</p>
          </div>

          <div className="md:col-span-2 border-t border-slate-200 pt-5">
            {account?.authenticated ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-800">{account.email}</p>
                  <p className="mt-1 text-sm text-slate-600">
                    {account.free_available
                      ? 'Je gratis aanvraag staat klaar.'
                      : `${account.credits} ${account.credits === 1 ? 'credit' : 'credits'} beschikbaar.`}
                  </p>
                </div>
                <div className="flex flex-col gap-3 sm:max-w-md">
                  <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
                    <input
                      type="checkbox"
                      checked={acceptTerms}
                      onChange={(event) => setAcceptTerms(event.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-orange-500"
                    />
                    <span>
                      Ik ga akkoord met de{' '}
                      <Link href="/algemene-voorwaarden" target="_blank" className="font-semibold text-orange-600 underline">
                        algemene voorwaarden
                      </Link>{' '}
                      en het{' '}
                      <Link href="/privacy-policy" target="_blank" className="font-semibold text-orange-600 underline">
                        privacybeleid
                      </Link>
                      .
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
                    <input
                      type="checkbox"
                      checked={waiveWithdrawal}
                      onChange={(event) => setWaiveWithdrawal(event.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-orange-500"
                    />
                    <span>
                      Ik wil dat de credits direct na betaling worden geleverd en erken dat ik daardoor mijn{' '}
                      <Link href="/algemene-voorwaarden#herroeping" target="_blank" className="font-semibold text-orange-600 underline">
                        herroepingsrecht
                      </Link>{' '}
                      verlies.
                    </span>
                  </label>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleCheckout}
                    disabled={!account.checkout_available || checkoutLoading || !acceptTerms || !waiveWithdrawal}
                    className="rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                  >
                    {checkoutLoading ? 'Bezig met openen…' : 'Koop 10 credits · €5,00'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="rounded-full border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50"
                  >
                    Afmelden
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout(true)}
                    className="rounded-full px-3 py-2.5 text-xs font-semibold text-slate-500 underline transition-colors hover:text-slate-800"
                  >
                    Overal afmelden
                  </button>
                </div>
                </div>
              </div>
            ) : verificationToken ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-slate-700">Bevestig dat jij dit e-mailadres hebt aangevraagd.</p>
                <button
                  type="button"
                  onClick={handleEmailVerification}
                  className="rounded-full bg-orange-500 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-600"
                >
                  Bevestig e-mailadres
                </button>
              </div>
            ) : (
              <form onSubmit={handleVerificationRequest} className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <div>
                  <label htmlFor="builder-email" className="mb-1.5 block text-sm font-semibold text-slate-700">
                    Bevestig je e-mailadres voor je gratis aanvraag
                  </label>
                  <input
                    id="builder-email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="jij@voorbeeld.nl"
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={Boolean(TURNSTILE_SITE_KEY) && !captchaToken}
                  className="self-end rounded-full bg-orange-500 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-orange-300"
                >
                  Stuur verificatielink
                </button>
                {TURNSTILE_SITE_KEY && (
                  <div ref={captchaContainerRef} className="min-h-16.25 sm:col-span-2" />
                )}
                <p className="text-xs leading-relaxed text-slate-500 sm:col-span-2">
                  Na bevestiging plaatsen we één noodzakelijke cookie om je ingelogd te houden. Meer in ons{' '}
                  <Link href="/cookie-policy" className="font-semibold text-orange-600 underline">
                    cookiebeleid
                  </Link>
                  .
                </p>
              </form>
            )}
            {accountMessage && <p role="status" className="mt-3 text-sm text-emerald-700">{accountMessage}</p>}
            {accountError && <p role="alert" className="mt-3 text-sm text-red-700">{accountError}</p>}
            {account?.authenticated && !account.checkout_available && (
              <p className="mt-3 text-xs text-amber-700">{account.checkout_message}</p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-slate-500">
              Je aanvraag start pas na e-mailbevestiging. Credits worden alleen afgeschreven als de website succesvol is gegenereerd.
            </p>
          </div>
        </section>

        {/* Main Dashboard Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start flex-1 w-full">
          
          {/* Left Column: Form Controls */}
          <div className="lg:col-span-5 xl:col-span-4 bg-white/80 backdrop-blur-md p-6 md:p-8 rounded-3xl border border-slate-200/60 shadow-[0_8px_30px_rgb(0,0,0,0.02)] flex flex-col gap-6">
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f97316" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              Website Details
            </h2>

            <form onSubmit={handleSubmit} className="flex flex-col gap-5">
              {/* Site Type */}
              <div className="flex flex-col">
                <label htmlFor="siteType" className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Type Website
                </label>
                <select
                  id="siteType"
                  name="siteType"
                  value={siteType}
                  onChange={(e) => setSiteType(e.target.value)}
                  className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 text-slate-700 text-sm font-semibold transition-all cursor-pointer"
                >
                  <option value="general_business">Algemene Bedrijfswebsite</option>
                  <option value="law_firm">Advocatenkantoor</option>
                  <option value="restaurant">Restaurant</option>
                  <option value="webshop">Webshop / E-commerce</option>
                  <option value="portfolio">Persoonlijk Portfolio</option>
                  <option value="medical">Medische Praktijk / Kliniek</option>
                </select>
              </div>

              {/* Industry */}
              <div className="flex flex-col">
                <label htmlFor="industry" className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Sector / Branche
                </label>
                <input
                  type="text"
                  id="industry"
                  name="industry"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  placeholder="Bijv. IT Consultancy, Horeca, Transport"
                  className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 text-slate-700 text-sm transition-all"
                  required
                />
              </div>

              {/* Design */}
              <fieldset className="flex flex-col">
                <legend className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Design Stijl
                </legend>
                <div className="grid grid-cols-2 gap-3">
                  {DESIGN_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      className={`flex flex-col gap-2 p-2 rounded-xl border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-orange-500/30 ${
                        design === option.value ? 'border-orange-500 bg-orange-50/60' : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="design"
                        value={option.value}
                        checked={design === option.value}
                        onChange={() => setDesign(option.value)}
                        className="sr-only"
                      />
                      <span aria-hidden="true" className="h-14 rounded-lg" style={{ background: option.preview }} />
                      <span className="text-sm font-bold text-slate-800">{option.label}</span>
                      <span className="text-xs text-slate-500 leading-snug">{option.hint}</span>
                    </label>
                  ))}
                </div>
                <label htmlFor="style" className="sr-only">Extra stijlwensen</label>
                <input
                  type="text"
                  id="style"
                  name="style"
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  maxLength={100}
                  placeholder="Extra wensen (optioneel), bijv. warm, luxe, speels"
                  className="mt-3 w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 text-slate-700 text-sm transition-all"
                />
              </fieldset>

              {/* Description */}
              <div className="flex flex-col">
                <label htmlFor="description" className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Bedrijfsbeschrijving
                </label>
                <textarea
                  id="description"
                  name="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Beschrijf wat het bedrijf doet, hun belangrijkste diensten, locatie en unieke eigenschappen..."
                  rows={5}
                  className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 text-slate-700 text-sm transition-all resize-none leading-relaxed"
                  required
                />
              </div>

              {/* Error Alert */}
              {error && (
                <div className="p-4 bg-red-50 border border-red-100 rounded-2xl text-xs text-red-600 flex items-start gap-2.5 leading-relaxed">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0 mt-0.5">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" x2="12" y1="8" y2="12" />
                    <line x1="12" x2="12.01" y1="16" y2="16" />
                  </svg>
                  <span>{error}</span>
                </div>
              )}

              {/* Submit Button */}
              <div className="flex flex-col gap-3 mt-2">
                <button
                  type="submit"
                  disabled={loading || !account?.authenticated || (!account.free_available && account.credits < 1)}
                  className="w-full bg-linear-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold py-3.5 px-6 rounded-full shadow-md hover:shadow-lg disabled:from-slate-400 disabled:to-slate-400 transition-all flex items-center justify-center gap-2 cursor-pointer text-sm md:text-base"
                >
                  {loading ? (
                    <>
                      <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      Genereren…
                    </>
                  ) : (
                    <>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3v12" />
                        <path d="m8 11 4 4 4-4" />
                        <path d="M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4" />
                      </svg>
                      {!account?.authenticated
                        ? 'Bevestig je e-mailadres om te starten'
                        : account.free_available
                          ? 'Genereer je gratis website'
                          : 'Genereer website · 1 credit (€0,50)'}
                    </>
                  )}
                </button>
                <p className="text-center text-xs leading-relaxed text-slate-500">
                  Je tegoed wordt pas afgeschreven als de generatie slaagt. Je kunt de HTML daarna bekijken, kopiëren en downloaden; je laatste {MAX_SAVED_SITES} websites blijven in deze browser bewaard.
                </p>
              </div>
            </form>
          </div>

          {/* Right Column: Live Preview & HTML Code */}
          <div className="lg:col-span-7 xl:col-span-8 flex flex-col h-full">
            {/* Header controls for Preview Window */}
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {result ? 'Resultaat beschikbaar' : 'Wacht op invoer'}
                </span>
              </div>
              
              {/* Tab Selector */}
              <div className="bg-slate-200/60 p-1 rounded-full flex gap-1">
                <button
                  onClick={() => setViewMode('preview')}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'preview'
                      ? 'bg-white text-slate-800 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Live Preview
                </button>
                <button
                  onClick={() => setViewMode('html')}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'html'
                      ? 'bg-white text-slate-800 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  HTML Code
                </button>
                <button
                  onClick={() => setViewMode('brief')}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'brief'
                      ? 'bg-white text-slate-800 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Briefing
                </button>
              </div>
            </div>

            {result && Array.isArray(result.validation_report?.warnings) && (
              <ul className="mb-4 space-y-1 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {(result.validation_report.warnings as unknown[])
                  .filter((warning): warning is string => typeof warning === 'string')
                  .map((warning) => (
                    <li key={warning}>⚠ {warning}</li>
                  ))}
              </ul>
            )}

            {copyError && (
              <p role="alert" className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                Kopiëren lukte niet in deze browser. Gebruik &quot;Download .html&quot; of selecteer de code in het tabblad HTML Code.
              </p>
            )}
            {savedSites.length > 0 && (
              <div className="mb-4 rounded-2xl border border-slate-200 bg-white/80 px-4 py-3">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-800">Mijn websites</h2>
                  <p className="text-xs text-slate-500">
                    Alleen in deze browser bewaard (laatste {MAX_SAVED_SITES}), niet op onze server.
                  </p>
                </div>
                <ul className="flex flex-wrap gap-2">
                  {savedSites.map((site) => (
                    <li
                      key={site.id}
                      className={`flex items-center rounded-full border text-xs font-semibold ${
                        site.id === activeSiteId ? 'border-orange-400 bg-orange-50 text-orange-800' : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openSite(site)}
                        aria-current={site.id === activeSiteId ? 'true' : undefined}
                        className="py-1.5 pl-3 pr-2 cursor-pointer"
                      >
                        {site.label}
                        <span className="ml-1.5 font-normal text-slate-500">
                          {new Date(site.created_at).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSite(site.id)}
                        aria-label={`Verwijder ${site.label}`}
                        title="Verwijderen uit deze browser"
                        className="rounded-full py-1.5 pl-1 pr-3 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result && (
              <AccentPicker
                key={activeSiteId ?? 'unsaved'}
                html={result.html}
                accent={edits.accent}
                onChange={(accent) => changeEdits((current) => ({ ...current, accent }))}
              />
            )}
            {/* Browser Preview Window */}
            <div className="w-full bg-slate-900 border border-slate-200/80 rounded-2xl overflow-hidden shadow-lg flex flex-col h-[75vh] min-h-150">
              {/* Browser Header Bar */}
              <div className="bg-slate-100 border-b border-slate-200 px-4 py-3 flex items-center gap-4 shrink-0">
                {/* Traffic lights dots */}
                <div className="flex gap-1.5 shrink-0">
                  <span className="w-3 h-3 rounded-full bg-rose-400"></span>
                  <span className="w-3 h-3 rounded-full bg-amber-400"></span>
                  <span className="w-3 h-3 rounded-full bg-emerald-400"></span>
                </div>
                {/* Fake Address bar */}
                <div className="flex-1 bg-white border border-slate-200 rounded-lg py-1 px-3 text-center text-xs text-slate-400 truncate select-none font-mono">
                  {result ? `fajaede.eu/builder/voorbeeld/${siteType}` : 'fajaede.eu/builder/voorbeeld'}
                </div>
                {result && viewMode === 'preview' && (
                  <div role="group" aria-label="Voorbeeld bekijken als" className="flex shrink-0 gap-1 rounded-lg bg-slate-200/70 p-0.5">
                    {DEVICE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setDevice(option.value)}
                        aria-pressed={device === option.value}
                        aria-label={option.label}
                        title={option.label}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                          device === option.value ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d={option.icon} />
                        </svg>
                        <span className="hidden sm:inline">{option.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Browser Canvas Body */}
              <div className="flex-1 bg-white relative overflow-hidden h-full">
                {!result ? (
                  /* Placeholder State when not generated */
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-8 bg-slate-50/50">
                    <div className="w-20 h-20 bg-orange-50 border border-orange-100 text-orange-500 rounded-3xl flex items-center justify-center mb-6 shadow-[0_4px_20px_rgb(0,0,0,0.02)]">
                      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <rect width="18" height="18" x="3" y="3" rx="2" />
                        <path d="M21 9H3" />
                        <path d="M21 14H3" />
                        <path d="M9 21V9" />
                      </svg>
                    </div>
                    <h3 className="text-xl font-bold text-slate-800 mb-2">Jouw AI-website verschijnt hier</h3>
                    <p className="text-slate-500 max-w-sm text-sm leading-relaxed">
                      Vul links de details van het MKB-bedrijf in en klik op de knop om direct een volledige, responsive website te genereren.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Active Preview */}
                    {viewMode === 'preview' && (
                      <PreviewFrame html={displayHtml} device={device} />
                    )}
                    {/* Active Code View */}
                    {viewMode === 'html' && (
                      <div className="relative w-full h-full">
                        <button
                          type="button"
                          onClick={() => void copyHtml()}
                          aria-label={copied ? 'HTML gekopieerd' : 'Kopieer HTML'}
                          title={copied ? 'Gekopieerd' : 'Kopieer HTML'}
                          className={`absolute top-3 right-5 z-10 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                            copied
                              ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                              : 'border-slate-600 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          <CopyIcon done={copied} />
                          {copied ? 'Gekopieerd' : 'Kopieer'}
                        </button>
                        <pre className="w-full h-full bg-slate-950 text-slate-200 p-6 pt-14 overflow-auto text-xs md:text-sm font-mono leading-relaxed select-text">
                          <code>{displayHtml}</code>
                        </pre>
                      </div>
                    )}
                    {/* Active Briefing View */}
                    {viewMode === 'brief' && (
                      <div className="w-full h-full bg-slate-50 p-6 overflow-auto">
                        <pre className="text-slate-800 text-xs md:text-sm font-mono leading-relaxed select-text">
                          <code>{JSON.stringify(result.site_brief, null, 2)}</code>
                        </pre>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            {result && (
              <TextPanel
                key={`texts-${activeSiteId ?? 'unsaved'}`}
                html={result.html}
                edits={edits}
                onChange={changeEdits}
                onRewrite={rewriteTexts}
                credits={account?.authenticated ? account.credits : null}
              />
            )}
            {result && (
              <ImagePanel
                html={result.html}
                edits={edits}
                onChange={changeEdits}
                onDownloadZip={downloadZip}
                storageWarning={storageWarning}
              />
            )}
          </div>

        </div>

        {/* Footer info */}
        {result && result.site_brief && (
          <div className="mt-8 bg-white/70 backdrop-blur-sm p-6 rounded-3xl border border-slate-200/60 shadow-[0_4px_20px_rgb(0,0,0,0.02)]">
            <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-4">Gegenereerde SEO Briefing</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm text-slate-600">
              <div>
                <span className="font-bold text-slate-800 block mb-1">Doelgroep</span>
                {result.site_brief.target_audience || 'Geen details'}
              </div>
              <div>
                <span className="font-bold text-slate-800 block mb-1">Keywords</span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {(result.site_brief.keywords || []).map((k: string, i: number) => (
                    <span key={i} className="px-2 py-0.5 bg-slate-100 text-slate-700 text-xs rounded font-semibold border border-slate-200">
                      {k}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <span className="font-bold text-slate-800 block mb-1">Kernboodschap</span>
                {result.site_brief.core_value || 'Geen details'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}