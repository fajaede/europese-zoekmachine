"use client";

import Image from "next/image";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";

type Hit = {
  id?: string;
  title?: string;
  url?: string;
  summary?: string;
  content?: string;
  source?: string;
  language?: string;
  country?: string;
  category?: string;
  image_url?: string;
  video_url?: string;
};

type CrawlResponse = {
  message: string;
};

type CrawlError = {
  detail: string;
};
export type Message = {
  role: "user" | "assistant";
  content: string;
};

function safeWebUrl(value?: string): string | null {
  if (!value || value.length > 2048) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    const isIpLiteral = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || parsed.hostname.startsWith("[");
    if (isIpLiteral || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname === "metadata.google.internal") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function safeImageUrl(value?: string): string | null {
  const safeUrl = safeWebUrl(value);
  return safeUrl && new URL(safeUrl).protocol === "https:" ? safeUrl : null;
}

function youtubeEmbedUrl(value?: string): string | null {
  const safeUrl = safeWebUrl(value);
  if (!safeUrl) return null;
  const parsed = new URL(safeUrl);
  const host = parsed.hostname.toLowerCase();
  let videoId: string | null = null;

  if (host === "youtu.be") videoId = parsed.pathname.split("/").filter(Boolean)[0] ?? null;
  if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) {
    if (parsed.pathname === "/watch") videoId = parsed.searchParams.get("v");
    else if (parsed.pathname.startsWith("/embed/")) videoId = parsed.pathname.split("/")[2] ?? null;
    else if (parsed.pathname.startsWith("/shorts/")) videoId = parsed.pathname.split("/")[2] ?? null;
  }

  return videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)
    ? `https://www.youtube-nocookie.com/embed/${videoId}`
    : null;
}

const fallbackImages = [
  "https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=500&auto=format&fit=crop&q=60",
  "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=500&auto=format&fit=crop&q=60",
  "https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=500&auto=format&fit=crop&q=60",
  "https://images.unsplash.com/photo-1507608869274-d3177c8bb4c7?w=500&auto=format&fit=crop&q=60",
  "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=500&auto=format&fit=crop&q=60",
];

export default function Home() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasSearched, setHasSearched] = useState(false);

  // State voor het aanmeldformulier
  const [submitUrl, setSubmitUrl] = useState("");
  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitMessage, setSubmitMessage] = useState("");

  // Conversatiegeschiedenis voor Fajaede Intelligence Layer
  const [chatHistory, setChatHistory] = useState<Message[]>([]);
  const [followUpQuery, setFollowUpQuery] = useState("");
  const [followUpLoading, setFollowUpLoading] = useState(false);

  // Tab beheer voor Afbeeldingen, Video's, Nieuws & Financieel
  const [activeTab, setActiveTab] = useState<"all" | "images" | "videos" | "news" | "finance">("all");
  // De laatst uitgevoerde zoekterm: tabs tonen resultaten voor deze term, ook als het invoerveld al is gewijzigd.
  const [searchedQuery, setSearchedQuery] = useState("");

  // Ref en effect voor automatisch scrollen binnen de chatbox (zonder de hele pagina te verschuiven)
  const chatContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (chatContainerRef.current) {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [chatHistory, followUpLoading]);

  // Unified API call function
  // Unified search function supporting tabs, history, and loading states
  const performSearch = async (
    searchQuery: string,
    currentTab: "all" | "images" | "videos" | "news" | "finance",
    historyList: Message[] = [],
    isFollowUp: boolean = false,
    includeAI: boolean = currentTab === "all"
  ) => {
    if (!isFollowUp) {
      setLoading(true);
      setError("");
      setHits([]); // Wis vorige resultaten onmiddellijk
    } else {
      setFollowUpLoading(true);
    }

    // --- Haal zoekresultaten op ---
    const searchParams = new URLSearchParams({
        q: searchQuery,
        limit: (currentTab === "images" || currentTab === "videos") ? "24" : "12"
      });
    if (currentTab === "news" || currentTab === "finance") {
      searchParams.append("category", currentTab);
    }
    const searchUrl = `/api/search?${searchParams.toString()}`;

    // Vervolgvragen halen alleen een nieuw AI-antwoord op, geen nieuwe zoekresultaten.
    const searchRequest = isFollowUp ? Promise.resolve() : fetch(searchUrl)
      .then(res => {
        if (!res.ok) {
          return res.json().then(err => { throw new Error(err.detail || `Zoekopdracht mislukt: ${res.status}`) });
        }
        return res.json();
      })
      .then(data => {
        if (!isFollowUp) {
          setHits(data.results || []);
        }
      })
      .catch(err => {
        if (!isFollowUp) {
          setError(err.message);
        }
      });

    // --- Haal AI-samenvatting parallel op ---
    let aiRequest = Promise.resolve();
    if (includeAI) {
      const aiUrl = `/api/summarize?${new URLSearchParams({
            q: searchQuery,
            history: JSON.stringify(historyList.filter(msg => msg.content !== "fajaedeAI+ is aan het denken...")),
          }).toString()}`;

      aiRequest = fetch(aiUrl)
        .then(res => {
          if (!res.ok) {
            return res.json().then(err => { throw new Error(err.detail || `AI-samenvatting mislukt: ${res.status}`) });
          }
          return res.json();
        })
        .then(data => {
          setChatHistory(prev => [
            ...prev.filter(msg => msg.content !== "fajaedeAI+ is aan het denken..."),
            { role: "assistant", content: data.ai }
          ]);
        })
        .catch(err => {
          setChatHistory(prev => {
            const filtered = prev.filter(msg => msg.content !== "fajaedeAI+ is aan het denken...");
            if (!filtered.some(msg => msg.content.includes(err.message))) {
              return [...filtered, { role: "assistant", content: `Fout: ${err.message}` }];
            }
            return filtered;
          });
        });
    } else {
      // Als er geen AI-verzoek was (andere tab), verwijder de "denken..." placeholder
      setChatHistory(prev => prev.filter(msg => msg.content !== "fajaedeAI+ is aan het denken..."));
    }

    // Wacht tot beide verzoeken zijn afgehandeld om de laadindicatoren uit te schakelen
    await Promise.allSettled([searchRequest, aiRequest]);

    if (isFollowUp) setFollowUpLoading(false);
    if (!isFollowUp) setLoading(false);
  }
  
  const runSearch = async (term: string) => {
    setHasSearched(true);
    setActiveTab("all"); // Reset naar 'Alle' tab bij nieuwe zoekopdracht
    // Toon direct een laadbericht voor de AI
    setChatHistory(prev => {
      // Voorkom dubbele laadberichten
      if (prev.some(msg => msg.content === "fajaedeAI+ is aan het denken...")) return prev;
      return [{ role: "assistant", content: "fajaedeAI+ is aan het denken..." }];
    });
    setSearchedQuery(term);
    await performSearch(term, "all", [], false, true);
  };

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    await runSearch(q);
  };

  // Zoekterm uit een link (/#q=...), bv. van de zoekpagina op fajaede.nl. Achter een # omdat de browser dat deel
  // nooit naar een server stuurt; daarna ook uit de adresbalk en de geschiedenis.
  useEffect(() => {
    const term = (new URLSearchParams(window.location.hash.slice(1)).get("q") || "").trim().slice(0, 200);
    if (!term) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    Promise.resolve().then(() => {
      setQ(term);
      return runSearch(term);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- alleen bij het openen van de pagina
  }, []);

  const handleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpQuery.trim() || followUpLoading) return;

    const userMsg: Message = { role: "user", content: followUpQuery };
    // Voeg de gebruikersvraag en een "denk"-placeholder toe voor betere UX
    const updatedHistory = [
      ...chatHistory, 
      userMsg, 
      { role: "assistant" as const, content: "fajaedeAI+ is aan het denken..." }
    ];
    setChatHistory(updatedHistory);
    
    const currentQuery = followUpQuery;
    setFollowUpQuery("");
    await performSearch(currentQuery, activeTab, updatedHistory, true, true);
  };

  const handleTabClick = async (tab: "all" | "images" | "videos" | "news" | "finance") => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    if (searchedQuery.trim()) {
      // Alleen de resultaten voor deze tab ophalen. Het AI-antwoord blijft staan en
      // wordt NIET opnieuw gegenereerd (bespaart AI-kosten).
      await performSearch(searchedQuery, tab, chatHistory, false, false);
    }
  };

  const handleSiteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submitUrl.trim()) return;

    setSubmitLoading(true);
    setSubmitMessage("");

    try {
      const res = await fetch('/api/crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: submitUrl }),
      });

      const data = await res.json();

      if (!res.ok) {
        const errorData = data as CrawlError;
        throw new Error(errorData.detail || 'Er is een onbekende fout opgetreden.');
      }

      const responseData = data as CrawlResponse;
      setSubmitMessage(responseData.message);
      setSubmitUrl(""); // Reset het veld na succes
    } catch (err) {
      setSubmitMessage(`Fout: ${err instanceof Error ? err.message : 'Kon de site niet aanmelden.'}`);
    } finally {
      setSubmitLoading(false);
    }
  };

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 overflow-hidden">
      {/* Premium achtergrond patroon en ambient glows */}
      <div className="absolute inset-0 -z-10 h-full w-full bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] bg-size-[20px_20px] opacity-70"></div>
      <div className="absolute top-[-10%] left-[-10%] h-150 w-150 rounded-full bg-orange-100/40 blur-[100px] -z-10"></div>
      <div className="absolute bottom-[-10%] right-[-10%] h-150 w-150 rounded-full bg-blue-100/30 blur-[120px] -z-10"></div>

      <div className="w-full max-w-4xl flex flex-col items-center text-center relative z-10">
        {/* Badge */}
        <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-orange-50 text-orange-700 border border-orange-100 mb-5 tracking-wider uppercase">
          <span aria-hidden="true" className="flex h-1.5 w-1.5 rounded-full bg-orange-500"></span>
          Europees · Privacyvriendelijk
        </div>

        {/* Logo / Header */}
        <h1 className="text-6xl md:text-8xl font-black text-slate-900 mb-6 tracking-tight">
          fajaede<span className="bg-linear-to-r from-orange-500 to-amber-500 bg-clip-text text-transparent">AI+</span>
          <span className="sr-only"> – Europese, privacyvriendelijke zoekmachine</span>
        </h1>
        <p className="text-lg md:text-xl text-slate-600 mb-10 max-w-2xl font-normal leading-relaxed">
          De onafhankelijke Europese zoekmachine. Veilig, neutraal en zonder profilering of tracking het web doorzoeken.
        </p>

        {/* Zoekbalk */}
        <form 
          onSubmit={handleSearch}
          className="w-full max-w-3xl relative flex items-center bg-white/80 backdrop-blur-md rounded-full shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-200/80 p-1.5 mb-10 focus-within:ring-2 focus-within:ring-orange-500/20 focus-within:border-orange-500 transition-all hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] hover:border-slate-300"
        >
          <input
            type="text"
            name="q"
            maxLength={200}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Zoek veilig en anoniem..."
            className="w-full pl-7 pr-14 md:pr-40 py-4 md:py-4.5 rounded-full focus:outline-none text-base md:text-lg text-slate-700 bg-transparent placeholder-slate-400"
            required
          />
          <button
            type="submit"
            disabled={loading}
            className="absolute right-2 top-1/2 -translate-y-1/2 bg-slate-900 hover:bg-slate-800 text-white w-11 h-11 md:w-auto md:h-auto md:px-7 md:py-3.5 rounded-full font-semibold transition-all shadow-md hover:shadow-lg text-base disabled:bg-slate-400 flex items-center justify-center gap-2 cursor-pointer"
          >
            {loading ? (
              <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            ) : (
              <svg className="h-5 w-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
              </svg>
            )}
            <span className="hidden md:inline">{loading ? "Laden..." : "Zoeken"}</span>
          </button>
        </form>

        {error && <p className="text-red-600 mb-6">{error}</p>}

        {/* Categorie Tabs (Direct onder de zoekbalk) */}
        {hasSearched && (
          <div className="w-full max-w-3xl flex justify-start gap-4 md:gap-6 border-b border-slate-200 pb-0 mb-6 text-sm font-semibold text-slate-500 overflow-x-auto">
            <button 
              onClick={() => handleTabClick("all")}
              className={`hover:text-orange-500 transition-colors pb-3 -mb-0.5 border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === "all" ? "text-orange-500 border-orange-500 font-bold" : "border-transparent text-slate-500"
              }`}
            >
              🔍 Alle
            </button>
            <button 
              onClick={() => handleTabClick("images")}
              className={`hover:text-orange-500 transition-colors pb-3 -mb-0.5 border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === "images" ? "text-orange-500 border-orange-500 font-bold" : "border-transparent text-slate-500"
              }`}
            >
              🖼️ Afbeeldingen
            </button>
            <button 
              onClick={() => handleTabClick("videos")}
              className={`hover:text-orange-500 transition-colors pb-3 -mb-0.5 border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === "videos" ? "text-orange-500 border-orange-500 font-bold" : "border-transparent text-slate-500"
              }`}
            >
              🎥 Video&apos;s
            </button>
            <button 
              onClick={() => handleTabClick("news")}
              className={`hover:text-orange-500 transition-colors pb-3 -mb-0.5 border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === "news" ? "text-orange-500 border-orange-500 font-bold" : "border-transparent text-slate-500"
              }`}
            >
              📰 Nieuws
            </button>
            <button 
              onClick={() => handleTabClick("finance")}
              className={`hover:text-orange-500 transition-colors pb-3 -mb-0.5 border-b-2 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === "finance" ? "text-orange-500 border-orange-500 font-bold" : "border-transparent text-slate-500"
              }`}
            >
              💼 Financieel
            </button>
          </div>
        )}

        {hasSearched ? (
          <div className={`w-full max-w-3xl text-left mb-12 flex flex-col gap-6 transition-all duration-300 ${loading ? 'opacity-60 pointer-events-none' : 'opacity-100'}`}>
            {chatHistory.length > 0 && (
              <div className="w-[calc(100%+2rem)] -mx-4 md:w-full md:mx-0 p-4 md:p-6 rounded-none md:rounded-3xl bg-linear-to-br from-slate-50 to-blue-50 shadow-sm flex flex-col gap-4">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200/60">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                  </svg>
                  <h2 className="m-0 text-sm font-bold text-slate-800 tracking-wide uppercase">
                    Fajaede Intelligence Layer
                  </h2>
                </div>
 
                {/* Chat Geschiedenis */}
                <div ref={chatContainerRef} className="flex flex-col gap-4 max-h-100 overflow-y-auto pr-2">
                  {chatHistory.map((msg, index) => (
                    <div 
                      key={index} 
                      className={`flex flex-col max-w-[85%] ${
                        msg.role === "user" ? "self-end items-end" : "self-start items-start"
                      }`}
                    >
                      <span className="text-[11px] font-bold text-slate-400 mb-1 uppercase tracking-wider">
                        {msg.role === "user" ? "Jij" : "fajaedeAI+"}
                      </span>
                      <div 
                        className={`p-4 rounded-2xl text-slate-700 text-sm leading-relaxed whitespace-pre-wrap shadow-sm ${
                          msg.role === "user" 
                            ? "bg-slate-800 text-white rounded-tr-none" 
                            : "bg-white rounded-tl-none"
                        } ${
                          msg.content === "fajaedeAI+ is aan het denken..."
                            ? "text-slate-500 italic animate-pulse"
                            : ""
                        }`}
                      >
                        {msg.content}
                      </div>
                    </div>
                  ))}
                  
                  {followUpLoading && (
                    <div className="flex flex-col items-start self-start max-w-[85%]">
                      <span className="text-[11px] font-bold text-slate-400 mb-1 uppercase tracking-wider">
                        fajaedeAI+
                      </span>
                      <div className="p-4 rounded-2xl text-slate-500 text-sm bg-white/50 border border-dashed border-slate-200 rounded-tl-none animate-pulse">
                        Aan het typen...
                      </div>
                    </div>
                  )}
                </div>

                {/* Vervolgvraag Invoerveld */}
                <div className="pt-2 border-t border-slate-200/60 mt-2">
                  <span className="text-sm font-bold text-slate-700 block mb-2">
                    Wat is je volgende vraag?
                  </span>
                  <form onSubmit={handleFollowUp} className="flex gap-2">
                    <input
                      type="text"
                      maxLength={500}
                      value={followUpQuery}
                      onChange={(e) => setFollowUpQuery(e.target.value)}
                      placeholder="Stel een vervolgvraag of vraag om verduidelijking..."
                      className="flex-1 px-5 py-3 border border-slate-200 rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-slate-800 shadow-sm text-sm"
                      disabled={followUpLoading}
                      required
                    />
                    <button
                      type="submit"
                      disabled={followUpLoading}
                      className="bg-slate-900 text-white p-3 rounded-full hover:bg-slate-700 transition-colors shadow-sm disabled:bg-slate-400 flex items-center justify-center min-w-10.5 h-10.5"
                      title="Stuur"
                    >
                      {followUpLoading ? (
                        <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                      ) : (
                        <svg className="h-5 w-5 text-white transform rotate-45 -mr-0.5 mt-0.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5"></path>
                        </svg>
                      )}
                    </button>
                  </form>
                </div>

                {/* Footer met disclaimer en feedback-acties */}
                <div className="flex justify-between items-center pt-3 border-t border-slate-200/60 text-[11px] text-slate-400 font-medium mt-1">
                  <div>
                    AI kan fouten maken, controleer dus de reacties.
                  </div>
                  <div className="flex items-center gap-3">
                    {/* Delen op FB */}
                    <a 
                      href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(typeof window !== "undefined" ? window.location.href : "")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Deel op Facebook"
                      className="hover:text-blue-600 transition-colors p-1 rounded hover:bg-slate-100/80 cursor-pointer flex items-center justify-center"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"></path>
                      </svg>
                    </a>

                    {/* Delen op X */}
                    <a 
                      href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(typeof window !== "undefined" ? window.location.href : "")}&text=${encodeURIComponent("Bekijk deze AI zoekresultaten op fajaedeAI+!")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Deel op X"
                      className="hover:text-black transition-colors p-1 rounded hover:bg-slate-100/80 cursor-pointer flex items-center justify-center"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 4l11.733 16h4.267l-11.733 -16z"></path>
                        <path d="M4 20l6.768 -6.768m2.46 -2.46l6.772 -6.772"></path>
                      </svg>
                    </a>

                    {/* Delen op WhatsApp */}
                    <a 
                      href={`https://api.whatsapp.com/send?text=${encodeURIComponent("Bekijk deze AI zoekresultaten op fajaedeAI+: " + (typeof window !== "undefined" ? window.location.href : ""))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Deel via WhatsApp"
                      className="hover:text-green-500 transition-colors p-1 rounded hover:bg-slate-100/80 cursor-pointer flex items-center justify-center"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>
                      </svg>
                    </a>

                    {/* Kopieer Link (Ketting-icoon) */}
                    <button 
                      title="Kopieer link" 
                      onClick={() => {
                        if (typeof window !== "undefined") {
                          navigator.clipboard.writeText(window.location.href);
                          alert("Link gekopieerd naar klembord!");
                        }
                      }}
                      className="hover:text-slate-700 transition-colors p-1 rounded hover:bg-slate-100/80 cursor-pointer flex items-center justify-center"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
                      </svg>
                    </button>

                    {/* Visuele Scheider */}
                    <span className="h-4 w-px bg-slate-200" />

                    {/* Duim Omhoog (Thumbs Up) */}
                    <button 
                      title="Nuttig"
                      onClick={() => alert("Bedankt voor je positieve feedback!")}
                      className="hover:text-green-600 transition-colors p-1 rounded hover:bg-slate-100/80 cursor-pointer"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path>
                      </svg>
                    </button>

                    {/* Duim Omlaag (Thumbs Down) */}
                    <button 
                      title="Niet nuttig"
                      onClick={() => alert("Bedankt voor je feedback! We gaan hiermee aan de slag om de reacties te verbeteren.")}
                      className="hover:text-red-600 transition-colors p-1 rounded hover:bg-slate-100/80 cursor-pointer"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"></path>
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            )}
            
            {searchedQuery && (
              <h2 className="sr-only">Zoekresultaten voor &quot;{searchedQuery}&quot;</h2>
            )}

            {/* Tekstuele resultaten (Alle / Nieuws / Financieel) */}
            {(activeTab === "all" || activeTab === "news" || activeTab === "finance") && (
              <div className="flex flex-col gap-4">
                {hits.map((hit, i) => {
                  const resultUrl = safeWebUrl(hit.url);
                  let sourceHost = "Onbekende bron";
                  if (resultUrl) sourceHost = new URL(resultUrl).hostname;
                  return (
                    <article key={hit.id || i} className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 hover:shadow-md transition-shadow">
                      <div className="text-xs text-slate-500 mb-2 font-medium">
                        {[sourceHost, hit.language, hit.country, hit.category].filter(Boolean).join(" · ")}
                        {sourceHost.includes("xn--") && <span className="ml-2 text-amber-700">Domein bevat punycode</span>}
                      </div>
                      <h3 className="text-xl font-semibold mb-2">
                        {resultUrl ? (
                          <a href={resultUrl} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="text-blue-700 hover:underline">
                            {hit.title || sourceHost}
                          </a>
                        ) : (
                          <span className="text-slate-700">{hit.title || "Ongeldige resultaat-URL"}</span>
                        )}
                      </h3>
                      <p className="text-slate-600 text-sm leading-relaxed">
                        {hit.summary || (hit.content ? hit.content.slice(0, 260) + "..." : "Geen snippet beschikbaar.")}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Afbeeldingen Resultaten Grid */}
            {activeTab === "images" && (() => {
              if (hits.length === 0) {
                return (
                  <div className="text-center py-12 text-slate-500 bg-white rounded-3xl border border-slate-200 p-6 w-full">
                    Geen afbeeldingen gevonden voor deze zoekopdracht.
                  </div>
                );
              }
              return (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4 w-full">
                  {hits.map((hit, i) => {
                    const imgSrc = safeImageUrl(hit.image_url) || fallbackImages[(3 + i) % fallbackImages.length];
                    const resultUrl = safeWebUrl(hit.url);

                    return (
                      <div key={hit.id || i} className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden hover:shadow-md transition-all group flex flex-col">
                        <div className="relative aspect-video w-full overflow-hidden bg-slate-100">
                          <Image
                            src={imgSrc}
                            alt={hit.title || "Afbeelding"}
                            fill
                            sizes="(max-width: 768px) 50vw, 33vw"
                            unoptimized
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={(e: React.SyntheticEvent<HTMLImageElement, Event>) => {
                              const text = ((hit.title || "") + " " + (hit.content || "")).toLowerCase();
                              let fallbackSrc = fallbackImages[(3 + i) % fallbackImages.length];
                              if (hit.category === "finance" || text.includes("geld") || text.includes("financieel") || text.includes("euro") || text.includes("business") || text.includes("bank")) {
                                fallbackSrc = fallbackImages[1];
                              } else if (hit.category === "news" || text.includes("nieuws") || text.includes("news") || text.includes("krant") || text.includes("politiek")) {
                                fallbackSrc = fallbackImages[2];
                              } else if (text.includes("tech") || text.includes("software") || text.includes("ai") || text.includes("crawler") || text.includes("code")) {
                                fallbackSrc = fallbackImages[0];
                              }
                              (e.target as HTMLImageElement).src = fallbackSrc;
                              (e.target as HTMLImageElement).onerror = null;
                            }}
                          />
                        </div>
                        <div className="p-3 flex-1 flex flex-col justify-between">
                          <h3 className="text-xs font-semibold text-slate-700 line-clamp-2 mb-1">
                            {hit.title || "Naamloze afbeelding"}
                          </h3>
                          {resultUrl && (
                            <a href={resultUrl} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="text-[10px] text-blue-600 hover:underline truncate block">
                              {new URL(resultUrl).hostname}
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Video's Resultaten Grid */}
            {activeTab === "videos" && (() => {
              if (hits.length === 0) {
                return (
                  <div className="text-center py-12 text-slate-500 bg-white rounded-3xl border border-slate-200 p-6 w-full">
                    Geen video&apos;s gevonden voor deze zoekopdracht.
                  </div>
                );
              }
              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                  {hits.map((hit, i) => {
                    const embedUrl = youtubeEmbedUrl(hit.video_url);
                    const thumbSrc = safeImageUrl(hit.image_url) || fallbackImages[i % fallbackImages.length];
                    const videoTarget = safeWebUrl(hit.video_url) || safeWebUrl(hit.url);
                    const pageTarget = safeWebUrl(hit.url);

                    return (
                      <div key={hit.id || i} className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden hover:shadow-md transition-shadow flex flex-col">
                        <div className="aspect-video w-full bg-slate-900 relative">
                          {embedUrl ? (
                            <iframe 
                              src={embedUrl}
                              className="w-full h-full border-0"
                              title={hit.title || "YouTube-video"}
                              sandbox="allow-scripts allow-presentation"
                              referrerPolicy="strict-origin-when-cross-origin"
                              allow="encrypted-media; picture-in-picture"
                              allowFullScreen
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center relative overflow-hidden">
                              <Image
                                src={thumbSrc}
                                alt={hit.title || "Video thumbnail"}
                                fill
                                unoptimized
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onError={(e: React.SyntheticEvent<HTMLImageElement, Event>) => {
                                  const fallbackVideoThumbnails = [
                                    "https://images.unsplash.com/photo-1536240478700-b869070f9279?w=600&auto=format&fit=crop&q=60", // Camera/Video production
                                    "https://images.unsplash.com/photo-1516035069371-29a1b244cc32?w=600&auto=format&fit=crop&q=60", // Media lens
                                    "https://images.unsplash.com/photo-1626814026160-2237a95fc5a0?w=600&auto=format&fit=crop&q=60", // Movie screen
                                  ];
                                  (e.target as HTMLImageElement).src = fallbackVideoThumbnails[i % fallbackVideoThumbnails.length];
                                  (e.target as HTMLImageElement).onerror = null;
                                }}
                              />
                              <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                                {videoTarget ? <a href={videoTarget} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="w-14 h-14 bg-orange-500 text-white rounded-full flex items-center justify-center shadow-lg hover:bg-orange-600 transition-all transform hover:scale-110 cursor-pointer">
                                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5">
                                    <polygon points="5 3 19 12 5 21 5 3"></polygon>
                                  </svg>
                                </a> : <span className="text-white text-xs">Video-URL ongeldig</span>}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="p-4 flex-1 flex flex-col justify-between">
                          <div>
                            <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1">
                              {hit.source || "Video bron"}
                            </div>
                            <h3 className="text-sm font-semibold text-slate-800 line-clamp-2">
                              {hit.title}
                            </h3>
                          </div>
                          {pageTarget && <a href={pageTarget} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="text-xs text-blue-600 hover:underline mt-2 block">Bronpagina openen</a>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        ) : (
          /* Fajaede Intelligence Layer / Features */
          <div className="w-full max-w-3xl mb-12 text-left flex flex-col gap-8">
            {/* Card 1: Privacy */}
            <div className="bg-white/70 backdrop-blur-sm p-6 md:p-8 rounded-3xl shadow-[0_4px_20px_rgb(0,0,0,0.02)] border border-slate-200/60 hover:-translate-y-1 hover:shadow-[0_12px_30px_rgb(0,0,0,0.06)] hover:border-slate-350 hover:bg-white transition-all duration-300 flex gap-4">
              <div className="shrink-0 w-12 h-12 bg-orange-50 rounded-2xl flex items-center justify-center text-orange-500 border border-orange-100">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="m9 11 2 2 4-4" />
                </svg>
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800 mb-1.5">Privacy Eerst</h2>
                <p className="text-slate-600 text-sm leading-relaxed">Geen tracking, geen profielen. Jouw data blijft van jou, beschermd onder strikte Europese privacywetten.</p>
              </div>
            </div>

            {/* Card 2: Meld je site aan */}
            <div className="bg-white/70 backdrop-blur-sm p-6 md:p-8 rounded-3xl shadow-[0_4px_20px_rgb(0,0,0,0.02)] border border-slate-200/60 hover:-translate-y-1 hover:shadow-[0_12px_30px_rgb(0,0,0,0.06)] hover:border-slate-350 hover:bg-white transition-all duration-300 flex flex-col gap-4">
              <div className="flex items-center gap-4">
                <div className="shrink-0 w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-600 border border-slate-200">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 14a3.5 3.5 0 0 0 5 0l4 -4a3.5 3.5 0 0 0 -5 -5l-4 4" />
                    <path d="M14 10a3.5 3.5 0 0 0 -5 0l-4 4a3.5 3.5 0 0 0 5 5l4 -4" />
                    <line x1="19" y1="5" x2="19" y2="5.01" />
                </svg>
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-800 mb-1.5">Help de index groeien</h2>
                  <p className="text-slate-600 text-sm leading-relaxed">Voeg jouw website toe aan fajaedeAI+ en help mee aan een onafhankelijke Europese zoekindex.</p>
                </div>
              </div>
              <form onSubmit={handleSiteSubmit} className="flex flex-col sm:flex-row gap-3 mt-2">
                <input
                  type="url"
                  maxLength={2048}
                  value={submitUrl}
                  onChange={(e) => setSubmitUrl(e.target.value)}
                  placeholder="https://www.jouwwebsite.eu"
                  className="flex-1 px-5 py-3 border border-slate-200 rounded-full focus:outline-none focus:ring-2 focus:ring-orange-500/40 bg-white text-slate-800 shadow-sm text-sm"
                  disabled={submitLoading}
                  required
                />
                <button
                  type="submit"
                  disabled={submitLoading}
                  className="bg-slate-900 text-white px-6 py-3 rounded-full hover:bg-slate-700 transition-colors shadow-sm disabled:bg-slate-400 flex items-center justify-center font-semibold"
                >
                  {submitLoading ? 'Bezig...' : 'Aanmelden'}
                </button>
              </form>
              {submitMessage && (
                <div className={`mt-3 text-xs p-3 rounded-lg ${submitMessage.startsWith('Fout:') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
                  {submitMessage}
                </div>
              )}
            </div>

            {/* Andere kaarten kunnen hieronder worden geplaatst */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Website Builder */}
              <Link
                href="/builder"
                className="group bg-white/70 backdrop-blur-sm p-6 rounded-3xl shadow-[0_4px_20px_rgb(0,0,0,0.02)] border border-slate-200/60 hover:-translate-y-1 hover:shadow-[0_12px_30px_rgb(0,0,0,0.06)] hover:border-orange-200 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 transition-all duration-300 flex gap-4"
              >
                <div className="shrink-0 w-12 h-12 bg-orange-50 rounded-2xl flex items-center justify-center text-orange-500 border border-orange-100">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <rect width="18" height="18" x="3" y="3" rx="2" />
                    <path d="M3 9h18" /><path d="M9 21V9" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-800 mb-1.5">Website Builder</h2>
                  <p className="text-slate-600 text-sm leading-relaxed">Genereer direct een complete website met AI. Je eerste website is gratis.</p>
                  <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-orange-600">
                    Probeer gratis
                    <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">→</span>
                  </span>
                </div>
              </Link>
              {/* Onafhankelijk */}
              <div className="bg-white/70 backdrop-blur-sm p-6 rounded-3xl shadow-[0_4px_20px_rgb(0,0,0,0.02)] border border-slate-200/60 hover:-translate-y-1 hover:shadow-[0_12px_30px_rgb(0,0,0,0.06)] hover:border-slate-350 hover:bg-white transition-all duration-300 flex gap-4">
                <div className="shrink-0 w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-600 border border-slate-200">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-800 mb-1.5">Neutraal & Onafhankelijk</h2>
                  <p className="text-slate-600 text-sm leading-relaxed">Onbevooroordeelde resultaten zonder commerciële profilering.</p>
                </div>
              </div>
            </div>
            <a
              href="https://github.com/fajaede/fjl-core"
              target="_blank"
              rel="noopener noreferrer"
              className="group bg-white/70 backdrop-blur-sm p-6 rounded-3xl shadow-[0_4px_20px_rgb(0,0,0,0.02)] border border-slate-200/60 hover:-translate-y-1 hover:shadow-[0_12px_30px_rgb(0,0,0,0.06)] hover:border-slate-350 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 transition-all duration-300 flex gap-4"
            >
              <div aria-hidden="true" className="shrink-0 w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-700 border border-slate-200">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 .9a11.1 11.1 0 0 0-3.51 21.63c.56.1.76-.24.76-.54v-2.08c-3.1.67-3.76-1.32-3.76-1.32-.5-1.29-1.23-1.64-1.23-1.64-1.01-.7.08-.69.08-.69 1.12.08 1.7 1.15 1.7 1.15.99 1.69 2.59 1.2 3.22.92.1-.72.39-1.2.7-1.47-2.47-.28-5.06-1.24-5.06-5.51 0-1.22.44-2.21 1.15-2.99-.12-.28-.5-1.42.11-2.95 0 0 .94-.3 3.05 1.14a10.6 10.6 0 0 1 5.55 0c2.11-1.44 3.05-1.14 3.05-1.14.61 1.53.23 2.67.11 2.95.72.78 1.15 1.77 1.15 2.99 0 4.28-2.6 5.22-5.08 5.5.4.35.75 1.02.75 2.06v3.08c0 .3.2.65.77.54A11.1 11.1 0 0 0 12 .9Z" />
                </svg>
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800 mb-1.5">FJL Core op GitHub</h2>
                <p className="text-slate-600 text-sm leading-relaxed">Open-source geheugen- en zoekengine, gebouwd in Zig.</p>
                <p className="text-slate-600 text-sm leading-relaxed">Doorzoek lokale Markdown- en tekstbestanden zonder cloud.</p>
                <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-orange-600">
                  Bekijk de code
                  <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">→</span>
                </span>
              </div>
            </a>
          </div>
        )}

        <section aria-label="PSA Trust Badge" className="mt-10">
          <a
            href="https://psa.fajaede.nl/report/PSA-4GRPTX"
            target="_blank"
            rel="noopener"
            title="PSA Trust Badge - bekijk het rapport"
            className="inline-block rounded-xl opacity-80 transition-opacity hover:opacity-100 focus-visible:opacity-100"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- external SVG badge, no optimisation needed */}
            <img
              src="https://psa.fajaede.nl/embed/psa?id=PSA-4GRPTX"
              width={140}
              height={140}
              alt="PSA Trust Badge"
              loading="lazy"
              style={{ border: 0 }}
            />
          </a>
        </section>
      </div>
    </main>
  );
}