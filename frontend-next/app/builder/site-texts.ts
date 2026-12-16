// Own texts for a generated site, in the browser. Every text of the generated page has a fixed
// number (its position in the original HTML), so edits survive a reload and never touch the layout:
// new text is always inserted as plain text, never as HTML.

export type TextSlot = {
  id: string;
  label: string;
  text: string;
};

export type TextSection = {
  id: string;
  title: string;
  slots: TextSlot[];
  /** false for the search engine texts, which are not part of the page itself */
  rewritable: boolean;
};

export type SiteTexts = {
  sections: TextSection[];
  /** fill-in fields such as "[telefoonnummer]" */
  fields: string[];
};

const FIELD = /\[[^\][=<>{}"']{3,60}\]/g;
const SKIP = 'script, style, noscript, template, svg, textarea';
const REGION = 'section, header, footer, .topbar, .marquee';

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

/** All visible text nodes in page order; the index is the id of a text. */
function textNodes(doc: Document): Text[] {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (/[\p{L}\p{N}]/u.test(node.data) && !node.parentElement?.closest(SKIP)) nodes.push(node);
  }
  return nodes;
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function regionOf(node: Text): Element {
  let region: Element | null = null;
  let child: Element = node.parentElement as Element;
  for (let element: Element | null = node.parentElement; element && element.tagName !== 'BODY'; element = element.parentElement) {
    if (element.matches(REGION)) region = element;
    if (element.tagName !== 'MAIN') child = element;
  }
  return region ?? child;
}

function regionTitle(region: Element, firstText: string): string {
  if (region.matches('footer')) return 'Footer';
  if (region.matches('header') && !region.querySelector('h1')) return 'Navigatie';
  if (region.matches('.topbar')) return 'Infobalk';
  if (region.matches('.marquee')) return 'Strook met termen';
  const heading = clean(region.querySelector('h1, h2, h3')?.textContent ?? '') || firstText;
  return heading.length > 60 ? `${heading.slice(0, 57)}…` : heading;
}

function labelOf(node: Text): string {
  const parent = node.parentElement as Element;
  if (parent.closest('h1')) return 'Hoofdkop';
  if (parent.closest('h2, h3, h4, h5, h6')) return 'Kop';
  if (parent.closest('a, button')) return 'Knop of link';
  if (parent.closest('summary')) return 'Vraag';
  if (parent.closest('label')) return 'Veldnaam';
  if (parent.closest('td, th')) return 'Tabel';
  if (parent.closest('li')) return 'Lijst';
  return 'Tekst';
}

function metaDescription(doc: Document): Element | null {
  return doc.querySelector('meta[name="description" i]');
}

export function findTexts(html: string): SiteTexts {
  const doc = parse(html);
  const sections = new Map<Element, TextSection>();

  textNodes(doc).forEach((node, index) => {
    // a decorative copy follows the text that it repeats
    if (node.parentElement?.closest('[aria-hidden="true"]')) return;
    const region = regionOf(node);
    let section = sections.get(region);
    if (!section) {
      section = { id: `s${index}`, title: regionTitle(region, clean(node.data)), slots: [], rewritable: true };
      sections.set(region, section);
    }
    section.slots.push({ id: String(index), label: labelOf(node), text: clean(node.data) });
  });

  const search: TextSlot[] = [];
  if (clean(doc.title)) search.push({ id: 'title', label: 'Titel in Google (tot ± 60 tekens)', text: clean(doc.title) });
  const description = clean(metaDescription(doc)?.getAttribute('content') ?? '');
  if (description) search.push({ id: 'description', label: 'Omschrijving in Google (tot ± 155 tekens)', text: description });

  const list = [...sections.values()];
  if (search.length > 0) list.push({ id: 'seo', title: 'Zoekmachines', slots: search, rewritable: false });

  const fields = new Map<string, string>();
  for (const slot of list.flatMap((section) => section.slots)) {
    for (const [field] of slot.text.matchAll(FIELD)) {
      if (!fields.has(field.toLowerCase())) fields.set(field.toLowerCase(), field);
    }
  }
  return { sections: list, fields: [...fields.values()] };
}

function hasValues(record: Record<string, string> | undefined): record is Record<string, string> {
  return Boolean(record && Object.keys(record).length > 0);
}

/** The page with the visitor's texts and filled-in fields. */
export function applyTexts(html: string, texts?: Record<string, string>, fields?: Record<string, string>): string {
  if (!hasValues(texts) && !hasValues(fields)) return html;
  const doc = parse(html);

  if (hasValues(texts)) {
    const nodes = textNodes(doc);
    const originals = nodes.map((node) => clean(node.data));
    const copies = new Map<string, string>();
    const write = (node: Text, text: string) => {
      const [before] = /^\s*/.exec(node.data) ?? [''];
      const [after] = /\s*$/.exec(node.data) ?? [''];
      node.data = `${before}${text}${after}`;
    };
    nodes.forEach((node, index) => {
      const text = texts[String(index)];
      if (text === undefined) return;
      copies.set(originals[index], text);
      write(node, text);
    });
    nodes.forEach((node, index) => {
      const text = copies.get(originals[index]);
      if (text !== undefined && node.parentElement?.closest('[aria-hidden="true"]')) write(node, text);
    });
    if (texts.title !== undefined) {
      doc.title = texts.title;
      doc.querySelector('meta[property="og:title"]')?.setAttribute('content', texts.title);
    }
    if (texts.description !== undefined) {
      metaDescription(doc)?.setAttribute('content', texts.description);
      doc.querySelector('meta[property="og:description"]')?.setAttribute('content', texts.description);
    }
  }

  if (hasValues(fields)) fillFields(doc, fields);
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}

function fillFields(doc: Document, fields: Record<string, string>) {
  const values = new Map(
    Object.entries(fields)
      .filter(([, value]) => value.trim())
      .map(([field, value]) => [field.toLowerCase(), value.trim()]),
  );
  const fill = (text: string, encode: (value: string) => string = (value) => value) =>
    text.replace(FIELD, (field) => {
      const value = values.get(field.toLowerCase());
      return value === undefined ? field : encode(value);
    });

  for (const node of textNodes(doc)) node.data = fill(node.data);
  doc.title = fill(doc.title);

  for (const element of doc.querySelectorAll('*')) {
    for (const attribute of [...element.attributes]) {
      if (attribute.name === 'style' || attribute.name === 'class' || attribute.name === 'id') continue;
      let value = attribute.value;
      if (attribute.name === 'href') {
        // "%5Btelefoonnummer%5D" in a map link is the same field
        value = value.replace(/%5B(.*?)%5D/gi, (match, name: string) => {
          try {
            const field = `[${decodeURIComponent(name.replace(/\+/g, ' '))}]`;
            return values.has(field.toLowerCase()) ? field : match;
          } catch {
            return match;
          }
        });
        if (!new RegExp(FIELD.source).test(value)) continue;
        const phone = /^(?:tel:|https:\/\/wa\.me\/)/i.test(value);
        value = fill(value, phone ? (text) => text.replace(/\(0\)/g, '').replace(/[^\d+]/g, '') : /^mailto:/i.test(value) ? undefined : encodeURIComponent);
      } else {
        value = fill(value);
      }
      if (value !== attribute.value) element.setAttribute(attribute.name, value);
    }
  }

  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data: unknown = JSON.parse(script.textContent ?? '', (_key, item: unknown) => (typeof item === 'string' ? fill(item) : item));
      script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
    } catch {
      // not valid JSON: leave it as it is
    }
  }
}
