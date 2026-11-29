import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import LegalFooter from "./components/LegalFooter";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.fajaede.eu";

const description = "Europese zoekmachine zonder tracking of profilering, plus een websitebuilder met AI. Zoek veilig en neutraal in een eigen Europese index.";

export const metadata: Metadata = {
  title: "fajaede.eu | Europese zoekmachine zonder tracking",
  description,
  metadataBase: new URL(siteUrl),
  icons: {
    icon: "/icon-48x48.png",
  },
  openGraph: {
    siteName: "fajaede.eu",
    type: "website",
    locale: "nl_NL",
    images: [
      {
        url: "/images/searchfajaedeseo.jpg",
        secureUrl: "/images/searchfajaedeseo.jpg",
        width: 1200,
        height: 630,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "fajaede.eu | Europese zoekmachine zonder tracking",
    description,
    site: "@fajaedesr",
    creator: "@fajaedesr",
  },
  other: {
    "fb:app_id": "567594986640691",
    "geo.placename": "Berchem, Antwerpen",
    "geo.region": "BE-VAN",
    "geo.position": "51.2003;4.4269",
    "ICBM": "51.2003, 4.4269",
    "twitter:label1": "Written by",
    "twitter:data1": "Martinn Margaritha",
  },
  robots: {
    index: true,
    follow: true,
    "max-image-preview": "large",
    "max-snippet": -1,
    "max-video-preview": -1,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="nl"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* Start FajaedeSEO AI+ */}
        <meta itemProp="description" content={description} />
        <meta itemProp="image" content="/images/eu.jpg" />
        <meta property="fb:pages" content="fajaede1" />
        <meta property="article:publisher" content="https://www.facebook.com/fajaede1" />
        <script
          type="application/ld+json"
          className="fajaede-schema-graph fajaede-schema-graph--main"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "Organization",
                  "@id": "https://www.fajaede.nl/#organization",
                  "name": "fajaede",
                  "url": "https://www.fajaede.nl/",
                  "logo": { "@type": "ImageObject", "url": "https://www.fajaede.nl/wp-content/uploads/cropped-favicon-270x270.jpg", "width": 270, "height": 270 },
                  "image": "https://www.fajaede.eu/images/searchfajaedeseo.jpg",
                  "email": "info@fajaede.nl",
                  "telephone": "+32498397890",
                  "vatID": "BE1032407424",
                  "address": { "@type": "PostalAddress", "streetAddress": "Lodewijk de Koninckstraat 31", "addressLocality": "Berchem", "addressRegion": "Antwerpen", "postalCode": "2600", "addressCountry": "BE" },
                  "sameAs": ["https://www.fajaede.eu/", "https://psa.fajaede.nl/", "https://github.com/fajaede", "https://www.facebook.com/fajaede1", "https://twitter.com/fajaedesr"]
                },
                {
                  "@type": "WebSite",
                  "@id": `${siteUrl}/#website`,
                  "name": "fajaede.eu",
                  "url": siteUrl,
                  "inLanguage": "nl",
                  "description": description,
                  "publisher": { "@id": "https://www.fajaede.nl/#organization" }
                }
                // FAQPage lives on the homepage only (app/components/HomeFaq.tsx), where its questions are visible.
              ]
            }).replace(/</g, "\\u003c")
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <div className="flex-1">{children}</div>
        <LegalFooter />
      </body>
    </html>
  );
}
