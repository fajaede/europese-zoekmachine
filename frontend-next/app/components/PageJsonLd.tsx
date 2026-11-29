// JSON-LD for one page: its WebPage (linked to the site-wide WebSite and Organization from layout.tsx) and a
// breadcrumb. Extra nodes, such as a FAQPage whose questions are visible on that page, go in `extra`.
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.fajaede.eu";

type Props = {
  path: string;
  name: string;
  description: string;
  extra?: Record<string, unknown>[];
};

export function pageUrl(path: string): string {
  return path === "/" ? SITE : `${SITE}${path}`;
}

export default function PageJsonLd({ path, name, description, extra = [] }: Props) {
  const url = pageUrl(path);
  const webPage: Record<string, unknown> = {
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name,
    description,
    inLanguage: "nl",
    isPartOf: { "@id": `${SITE}/#website` },
    publisher: { "@id": "https://www.fajaede.nl/#organization" },
  };
  const graph: Record<string, unknown>[] = [webPage];
  if (path !== "/") {
    webPage.breadcrumb = { "@id": `${url}#breadcrumb` };
    graph.push({
      "@type": "BreadcrumbList",
      "@id": `${url}#breadcrumb`,
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "fajaede.eu", item: SITE },
        { "@type": "ListItem", position: 2, name: name.replace(/\s*\|\s*fajaede\.eu$/, ""), item: url },
      ],
    });
  }
  graph.push(...extra);
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c"),
      }}
    />
  );
}
