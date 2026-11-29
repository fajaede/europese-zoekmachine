// Visible FAQ on the homepage. The same questions and answers feed the FAQPage JSON-LD (homeFaqSchema), so the
// structured data always matches what visitors see, as Google requires.
export const HOME_FAQ: { q: string; a: string }[] = [
  {
    q: "Wat is fajaede.eu?",
    a: "fajaede.eu is een onafhankelijke Europese zoekmachine (fajaedeAI+). Je doorzoekt het web in een eigen Europese index, veilig en neutraal, zonder tracking of profilering.",
  },
  {
    q: "Volgt fajaede.eu wat ik zoek?",
    a: "Nee. fajaede.eu maakt geen profielen en gebruikt geen trackingcookies, alleen strikt noodzakelijke opslag. Wat er precies wordt verwerkt, staat in het privacybeleid en het cookiebeleid.",
  },
  {
    q: "Hoe voeg ik mijn website toe aan de zoekmachine?",
    a: "Vul op deze pagina bij 'Help de index groeien' het adres van je website in. Zo help je mee aan een onafhankelijke Europese zoekindex.",
  },
  {
    q: "Wat is de fajaede Website Builder?",
    a: "Met de Website Builder laat je in een paar minuten een complete website maken met AI: je kiest een stijl, beschrijft je bedrijf en ontvangt je site. De eerste website is gratis.",
  },
  {
    q: "Wat is FajaedeSEO?",
    a: "FajaedeSEO is een slimme WordPress-plugin voor SEO-automatisering. Het helpt website-eigenaren hun processen te automatiseren en hun organische vindbaarheid efficiënt te verbeteren.",
  },
];

export const homeFaqSchema = {
  "@type": "FAQPage",
  "@id": "https://www.fajaede.eu/#faq",
  mainEntity: HOME_FAQ.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
};

export default function HomeFaq() {
  return (
    <section aria-labelledby="home-faq-title" className="bg-slate-50 px-4 pb-16">
      <div className="mx-auto max-w-3xl">
        <h2 id="home-faq-title" className="mb-5 text-2xl font-bold text-slate-900">
          Veelgestelde vragen
        </h2>
        <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
          {HOME_FAQ.map(({ q, a }) => (
            <details key={q} className="group px-5 py-4">
              <summary className="cursor-pointer list-none font-semibold text-slate-800 marker:hidden">
                <span className="mr-2 inline-block text-orange-600 transition-transform group-open:rotate-90">›</span>
                {q}
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
