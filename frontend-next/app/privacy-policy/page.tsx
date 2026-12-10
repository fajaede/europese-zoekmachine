import type { Metadata } from "next";
import Link from "next/link";
import PageJsonLd from "../components/PageJsonLd";

export const metadata: Metadata = {
  title: "Privacybeleid | fajaede.eu",
  description: "Welke gegevens fajaede.eu, de Builder en de Developer API verwerken, waarom, hoe lang en met wie, en welke rechten u heeft.",
  alternates: { canonical: "/privacy-policy" },
};

export default function PrivacyPolicy() {
  return (
    <>
    <PageJsonLd path="/privacy-policy" name={"Privacybeleid | fajaede.eu"} description={"Welke gegevens fajaede.eu, de Builder en de Developer API verwerken, waarom, hoe lang en met wie, en welke rechten u heeft."} />
    <main
      style={{
        maxWidth: 960,
        margin: "0 auto",
        padding: "48px 20px",
        fontFamily: "system-ui, sans-serif",
        lineHeight: 1.7,
        color: "#334155",
      }}
    >
      <Link href="/" style={{ color: "#0f172a", textDecoration: "none", fontWeight: 500, display: 'inline-block', marginBottom: '24px' }}>
        &larr; Terug naar de zoekmachine
      </Link>
      <h1 style={{ fontSize: 32, margin: "0 0 12px", color: "#1e293b" }}>
        Privacybeleid voor fajaede.eu
      </h1>
      <p style={{ color: "#64748b", marginTop: 0 }}>
        <strong>Laatst bijgewerkt:</strong> 10 december 2026
      </p>

      <h2 style={{ fontSize: 24, marginTop: 40, color: "#1e293b", borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>1. Wie zijn wij?</h2>
      <p>
        fajaede.eu (&quot;wij&quot;, &quot;ons&quot; of &quot;onze&quot;) is een dienst van fajaede. Wij
        respecteren uw privacy en zetten ons in om uw persoonlijke gegevens te
        beschermen.
      </p>
      <p style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
        <strong>Verwerkingsverantwoordelijke:</strong>
        <br />
        fajaede
        <br />
        Lodewijk de Koninckstraat 31
        <br />
        2600 Berchem, Antwerpen
        <br />
        België
        <br />
        BE1032407424
      </p>

      <h2 style={{ fontSize: 24, marginTop: 40, color: "#1e293b", borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
        2. Welke gegevens verzamelen wij?
      </h2>
      <p>
        Wanneer u onze zoekmachine gebruikt, kunnen wij de volgende informatie
        verzamelen:
      </p>
      <ul>
        <li>
          <strong>Zoekopdrachten:</strong> De zoektermen die u invoert. Deze
          worden anoniem verwerkt om zoekresultaten en AI-samenvattingen te
          genereren.
        </li>
        <li>
          <strong>Technische gegevens:</strong> Wij kunnen standaard serverlogs
          bijhouden, die uw IP-adres, browsertype en het tijdstip van uw
          zoekopdracht kunnen bevatten. Deze gegevens worden gebruikt voor
          beveiliging en het opsporen van fouten.
        </li>
        <li>
          <strong>Website Builder-account:</strong> Als u de Builder gebruikt,
          verwerken wij uw e-mailadres, verificatie- en sessiegegevens, uw
          creditsaldo en gegevens over aanvragen en betalingen. De Builder
          gebruikt een noodzakelijke, HttpOnly-sessiecookie. Wij bewaren geen
          kaart- of bankgegevens.
        </li>
      </ul>

      <h2 style={{ fontSize: 24, marginTop: 40, color: "#1e293b", borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
        3. Waarom verzamelen wij deze gegevens?
      </h2>
      <p>Wij gebruiken uw gegevens voor de volgende doeleinden:</p>
      <ul>
        <li>
          <strong>Het leveren van onze dienst:</strong> Om uw zoekopdrachten te
          verwerken en relevante resultaten en AI-samenvattingen te tonen.
        </li>
        <li>
          <strong>Beveiliging en onderhoud:</strong> Om onze systemen te
          beveiligen en de technische prestaties te garanderen.
        </li>
      </ul>

      <h2 style={{ fontSize: 24, marginTop: 40, color: "#1e293b", borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
        4. Delen van gegevens met derden
      </h2>
      <p>
        Wanneer u de AI-samenvattingsfunctie gebruikt, verwerken wij uw vraag,
        relevante zoekresultaten uit onze zoekindex en, indien aanwezig, uw
        conversatiegeschiedenis om een antwoord te genereren. Deze gegevens
        worden eerst naar de OpenAI API verzonden. Als de OpenAI-aanroep mislukt,
        kan onze backend dezelfde prompt en conversatiegeschiedenis via een
        Ollama-model op onze infrastructuur verwerken. Voor de AI-ondersteunde
        SEO-functie kunnen maximaal 1.000 tekens van de door u aangeleverde
        content naar OpenAI worden verzonden om SEO-metadata te genereren.
        <br /><br />
        Uw invoer kan persoonsgegevens bevatten. Deel geen gevoelige
        persoonsgegevens in uw vraag of aangeleverde content, tenzij dit
        noodzakelijk is. Wij passen in deze functies momenteel geen automatische
        anonimisering toe voordat gegevens naar de AI-dienst worden verzonden.
        <br /><br />
        OpenAI vermeldt dat API-inputs en -outputs standaard niet worden gebruikt
        om modellen te trainen, tenzij de klant daar expliciet voor kiest.
        OpenAI kan API-inputs en -outputs voor bepaalde endpoints en functies
        standaard tot 30 dagen bewaren voor misbruikmonitoring, behoudens
        toepasselijke uitzonderingen. De instellingen en voorwaarden van ons
        OpenAI-account bepalen welke bewaarbeperkingen gelden.
        <br /><br />
        Als de OpenAI API-aanroep mislukt, kan onze backend de vraag,
        relevante zoekcontext en eventuele conversatiegeschiedenis als fallback
        verwerken met Ollama. Ollama draait lokaal op onze eigen server via
        localhost:11434 en gebruikt het lokaal geïnstalleerde model phi3:mini.
        Deze fallback-aanvraag wordt niet naar Ollama Cloud gestuurd.
        <br /><br />
        Wij verwerken deze gegevens uitsluitend om de door u gevraagde
        AI-samenvattingen en SEO-metadata te leveren. De rechtsgrond voor deze
        verwerking is de uitvoering van de overeenkomst met u, voor zover de
        verwerking noodzakelijk is om deze dienst te leveren.
        <br /><br />
        Voor AI-samenvattingen ontvangen OpenAI en, alleen wanneer de
        OpenAI-aanroep mislukt, onze lokaal draaiende Ollama-service de gegevens
        die nodig zijn om de aanvraag te verwerken. Voor de SEO-functie ontvangt
        OpenAI maximaal 1.000 tekens van de aangeleverde content. OpenAI
        gebruikt API-inputs en -outputs standaard niet om modellen te trainen,
        tenzij de klant expliciet kiest voor gegevensdeling. Voor API-gebruik
        kunnen abuse-monitoringlogs met prompts en antwoorden standaard tot
        30 dagen worden bewaard, behoudens toepasselijke uitzonderingen en
        accountinstellingen.
        <br /><br />
        OpenAI treedt voor klantgegevens op als verwerker onder zijn Data
        Processing Addendum. Voor doorgiften van EER-gegevens buiten de EER
        voorziet dat addendum in passende waarborgen, waaronder toepasselijke
        standaardcontractbepalingen of een adequaatheidsbesluit. Onze
        OpenAI-verzoeken worden niet uitsluitend binnen de EER verwerkt, tenzij
        een regionale verwerkingsconfiguratie daadwerkelijk is ingeschakeld.
        <br /><br />
        Als u de Website Builder gebruikt, sturen wij de door u opgegeven
        bedrijfsgegevens naar OpenAI om de HTML-website te genereren. De
        gegenereerde HTML wordt niet door ons account opgeslagen. Mollie
        verwerkt de betaling voor creditpakketten; de betaling wordt op onze
        server gecontroleerd voordat credits worden toegevoegd. Mollie verwerkt
        betaalgegevens volgens zijn eigen privacybeleid. Wij ontvangen geen
        kaart- of bankrekeningnummers. De verwerking van account- en
        betaalgegevens is nodig om de Builder, credits en betaling te leveren
        en om aan toepasselijke wettelijke verplichtingen te voldoen.
        <br /><br />
        Vinkt u bij uw Developer API-registratie aan waarvoor u de API wilt
        gebruiken, dan bewaren wij die keuze bij uw API-key zolang de key
        bestaat. Wij gebruiken die keuzes alleen opgeteld, om te bepalen welke
        onderdelen we als volgende bouwen (gerechtvaardigd belang:
        productontwikkeling). Het aanvinken is vrijwillig.
        <br /><br />
        Koopt u een Developer API-pas als bedrijf, dan verwerken wij uw
        bedrijfsnaam, adres en btw-nummer om een factuur op te maken en
        bewaren wij deze gegevens zolang de boekhoudwetgeving dat vereist.
        <br /><br />
        Om misbruik van de Builder te voorkomen, gebruiken wij op het
        e-mailformulier Cloudflare Turnstile. Cloudflare verwerkt daarbij
        technische browsergegevens en uw IP-adres, uitsluitend om bots te
        herkennen (gerechtvaardigd belang: beveiliging). Daarnaast bewaren wij
        tijdelijk een gehashte versie van uw IP-adres en e-mailadres om
        aanvraaglimieten te handhaven; deze tellers worden na maximaal twee
        dagen verwijderd. Foto&apos;s in gegenereerde websites worden
        rechtstreeks van Unsplash (images.unsplash.com) geladen, waarbij
        Unsplash uw IP-adres ziet. Meer over cookies leest u in ons{" "}
        <Link href="/cookie-policy">cookiebeleid</Link>.
        <br /><br />
        De Ollama-fallback wordt op onze eigen server verwerkt met het lokale
        model phi3:mini; deze fallback-aanvraag wordt niet naar Ollama Cloud
        gestuurd. Wij bewaren prompts en antwoorden op onze server niet langer
        dan noodzakelijk is voor de levering van de dienst en voor de
        beveiliging, foutopsporing en wettelijke verplichtingen van Fajaede.
      </p>

      <h2 style={{ fontSize: 24, marginTop: 40, color: "#1e293b", borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>5. Uw rechten</h2>
      <p>
        Onder de AVG heeft u recht op inzage, rectificatie, verwijdering en
        beperking van de verwerking van uw persoonsgegevens. Zoekopdrachten
        worden anoniem verwerkt; voor Builder-account- en betaalgegevens kunt u
        deze rechten uitoefenen door contact met ons op te nemen. Wij kunnen
        gegevens bewaren wanneer dat nodig is om aan wettelijke verplichtingen
        te voldoen.
      </p>

      <h2 style={{ fontSize: 24, marginTop: 40, color: "#1e293b", borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>6. Contact</h2>
      <p>
        Als u vragen heeft over dit privacybeleid, kunt u contact met ons
        opnemen via de contactgegevens vermeld onder punt 1.
      </p>
    </main>
    </>
  );
}