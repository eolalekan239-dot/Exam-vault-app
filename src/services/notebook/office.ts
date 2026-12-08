/**
 * Reads the text of zipped document formats: Word (.docx), PowerPoint (.pptx), Excel (.xlsx),
 * OpenDocument (.odt, .odp, .ods) and EPUB books. Each is a zip of XML files; the text is in a
 * few of them.
 */
import { strFromU8, unzipSync, type Unzipped } from 'fflate';

import { decodeEntities } from '@/services/newsSync';
import { cleanText, htmlToText, tighten, xmlInner } from '@/services/notebook/text';

export type ZipKind = 'docx' | 'pptx' | 'xlsx' | 'odf' | 'epub';

const read = (files: Unzipped, name: string) => (files[name] ? strFromU8(files[name]) : '');

const byNumber = (prefix: RegExp) => (a: string, b: string) => Number(prefix.exec(a)?.[1] ?? 0) - Number(prefix.exec(b)?.[1] ?? 0);

/** Opens a zip, keeping only the XML-like files that can hold text. */
export function openZip(bytes: Uint8Array): Unzipped {
  return unzipSync(bytes, { filter: (file) => /\.(xml|rels|xhtml|html?|opf|ncx)$/i.test(file.name) || file.name === 'mimetype' });
}

/** Which kind of zipped document this is, from the files inside. */
export function zipKind(files: Unzipped): ZipKind | null {
  if (files['word/document.xml']) return 'docx';
  if (Object.keys(files).some((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) return 'pptx';
  if (files['xl/workbook.xml']) return 'xlsx';
  const mime = read(files, 'mimetype');
  if (mime.includes('epub') || files['META-INF/container.xml']) return mime.includes('opendocument') ? 'odf' : 'epub';
  if (files['content.xml']) return 'odf';
  return null;
}

/** Word: paragraphs, with headings and list items marked, and table cells joined by bars. */
export function docxText(files: Unzipped) {
  const xml = read(files, 'word/document.xml');
  const body = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const lines: string[] = [];
  for (const block of body.match(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g) ?? []) {
    if (block.startsWith('<w:tbl')) {
      for (const row of block.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? []) {
        const cells = (row.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) ?? []).map((cell) => paragraphs(cell).join(' ').trim());
        if (cells.some(Boolean)) lines.push(cells.join(' | '));
      }
      lines.push('');
      continue;
    }
    const text = runText(block).trim();
    if (!text) {
      lines.push('');
      continue;
    }
    const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(block)?.[1] ?? '';
    const level = /^(?:heading|titre|überschrift)\s*(\d)/i.exec(style)?.[1] ?? (/^title$/i.test(style) ? '1' : null);
    if (level) lines.push('', `${'#'.repeat(Math.min(Number(level), 3))} ${text}`, '');
    else if (/<w:numPr\b/.test(block) || /list/i.test(style)) lines.push(`- ${text}`);
    else lines.push(text);
  }
  const notes = read(files, 'word/footnotes.xml');
  const footnotes = notes ? paragraphs(notes).filter((p) => p.trim().length > 2) : [];
  return cleanText([...lines, ...(footnotes.length ? ['', '## Footnotes', ...footnotes] : [])].join('\n'));
}

function runText(paragraph: string) {
  return decodeEntities(
    paragraph
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
      .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, '')
      .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, '')
      .replace(/<(?!\/?w:t\b)[^>]+>/g, '')
      .replace(/<\/?w:t\b[^>]*>/g, ''),
  );
}

function paragraphs(xml: string) {
  return (xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []).map(runText);
}

/** PowerPoint: each slide's text in order, then its speaker notes. */
export function pptxText(files: Unzipped) {
  const slides = Object.keys(files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort(byNumber(/slide(\d+)\.xml$/));
  const out: string[] = [];
  slides.forEach((name, i) => {
    const number = /slide(\d+)\.xml$/.exec(name)?.[1];
    const text = drawingText(read(files, name));
    const notes = drawingText(read(files, `ppt/notesSlides/notesSlide${number}.xml`))
      .split('\n')
      .filter((line) => line.trim() && !/^\d+$/.test(line.trim()))
      .join('\n');
    out.push(`## Slide ${i + 1}`, text || '(No text on this slide.)');
    if (notes) out.push(`Speaker notes: ${notes}`);
    out.push('');
  });
  return cleanText(out.join('\n'));
}

/** Text in DrawingML: <a:p> paragraphs of <a:t> runs, and tables as rows of cells. */
function drawingText(xml: string) {
  const lines: string[] = [];
  for (const block of xml.match(/<a:tbl\b[\s\S]*?<\/a:tbl>|<a:p\b[\s\S]*?<\/a:p>/g) ?? []) {
    if (block.startsWith('<a:tbl')) {
      for (const row of block.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) ?? []) {
        const cells = (row.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) ?? []).map((cell) => (cell.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? []).map(drawingParagraph).join(' ').trim());
        if (cells.some(Boolean)) lines.push(cells.join(' | '));
      }
      continue;
    }
    const text = drawingParagraph(block);
    if (text) lines.push(text);
  }
  return lines.join('\n');
}

function drawingParagraph(p: string) {
  return decodeEntities(
    p
      .replace(/<a:br\b[^>]*\/>/g, '\n')
      .replace(/<(?!\/?a:t\b)[^>]+>/g, '')
      .replace(/<\/?a:t\b[^>]*>/g, ''),
  ).trim();
}

/** Excel: each sheet as rows of cells joined by commas, under its name. */
export function xlsxText(files: Unzipped) {
  const shared = (read(files, 'xl/sharedStrings.xml').match(/<si\b[\s\S]*?<\/si>/g) ?? []).map((si) =>
    decodeEntities((si.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')),
  );
  const workbook = read(files, 'xl/workbook.xml');
  const names = [...workbook.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => decodeEntities(m[1]));
  const sheets = Object.keys(files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort(byNumber(/sheet(\d+)\.xml$/));
  const out: string[] = [];
  sheets.forEach((name, i) => {
    const rows: string[] = [];
    for (const row of read(files, name).match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
      const cells: string[] = [];
      for (const cell of row.match(/<c\b[^>]*\/>|<c\b[\s\S]*?<\/c>/g) ?? []) {
        const type = /\bt="(\w+)"/.exec(cell)?.[1];
        const value = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1];
        let text = '';
        if (type === 's' && value !== undefined) text = shared[Number(value)] ?? '';
        else if (type === 'inlineStr') text = xmlInner(/<is>([\s\S]*?)<\/is>/.exec(cell)?.[1] ?? '');
        else if (value !== undefined) text = decodeEntities(value);
        cells.push(/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) rows.push(cells.join(', '));
    }
    if (rows.length) out.push(`## ${names[i] ?? `Sheet ${i + 1}`}`, ...rows, '');
  });
  return cleanText(out.join('\n'));
}

/** OpenDocument text, slides or sheets: content.xml paragraphs, headings, points and table rows. */
export function odfText(files: Unzipped) {
  const xml = read(files, 'content.xml');
  const body = /<office:body\b[^>]*>([\s\S]*)<\/office:body>/.exec(xml)?.[1] ?? xml;
  let slide = 0;
  const marked = body
    // Each table row becomes one line of cells.
    .replace(/<table:table-row\b[\s\S]*?<\/table:table-row>/g, (row) => {
      const cells = (row.match(/<table:table-cell\b[^>]*\/>|<table:table-cell\b[\s\S]*?<\/table:table-cell>/g) ?? []).map((cell) => odfInline(cell).replace(/\s+/g, ' ').trim());
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      return cells.length ? `\n${cells.join(' | ')}\n` : '\n';
    })
    .replace(/<draw:page(?=[\s>])[^>]*>/g, () => `\n\n## Slide ${++slide}\n`)
    .replace(/<text:h\b[^>]*text:outline-level="(\d)"[^>]*>/g, (_, n: string) => `\n\n${'#'.repeat(Math.min(Number(n), 3))} `)
    .replace(/<text:h\b[^>]*>/g, '\n\n## ')
    .replace(/<\/text:h>/g, '\n\n')
    // A point's first paragraph starts on the same line as its dash.
    .replace(/<text:list-item\b[^>]*>(\s*<text:(?:p|h)\b[^>]*>)?/g, '\n- ')
    .replace(/<\/?(text:p|table:table)\b[^>]*>/g, '\n');
  return tighten(cleanText(decodeEntities(odfInline(marked))));
}

/** ODF inline markup: tabs, spaces and line breaks; every other tag dropped. */
function odfInline(xml: string) {
  return xml
    .replace(/<text:(tab|s)\b[^>]*\/>/g, ' ')
    .replace(/<text:line-break\b[^>]*\/>/g, '\n')
    .replace(/<[^>]+>/g, '');
}

/** An EPUB book: its chapters in reading order. */
export function epubText(files: Unzipped) {
  const container = read(files, 'META-INF/container.xml');
  const opfPath = /full-path="([^"]+)"/.exec(container)?.[1] ?? Object.keys(files).find((n) => n.endsWith('.opf')) ?? '';
  const opf = read(files, opfPath);
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const manifest = new Map<string, string>();
  for (const item of opf.match(/<item\b[^>]*>/g) ?? []) {
    const id = /\bid="([^"]+)"/.exec(item)?.[1];
    const href = /\bhref="([^"]+)"/.exec(item)?.[1];
    if (id && href) manifest.set(id, base + decodeURIComponent(href));
  }
  let chapters = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => manifest.get(m[1])).filter((n): n is string => !!n && !!files[n]);
  if (!chapters.length) chapters = Object.keys(files).filter((n) => /\.x?html?$/i.test(n)).sort();
  const title = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/.exec(opf)?.[1];
  return { title: title ? xmlInner(title).trim() : undefined, text: cleanText(chapters.map((name) => htmlToText(read(files, name))).join('\n\n')) };
}

/** The text of a zipped document, or null when it isn't one this app reads. */
export function zipText(bytes: Uint8Array): { kind: ZipKind; text: string; title?: string; pages?: number } | null {
  const files = openZip(bytes);
  const kind = zipKind(files);
  switch (kind) {
    case 'docx':
      return { kind, text: docxText(files), title: coreTitle(files) };
    case 'pptx': {
      const pages = Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length;
      return { kind, text: pptxText(files), title: coreTitle(files), pages };
    }
    case 'xlsx':
      return { kind, text: xlsxText(files), title: coreTitle(files) };
    case 'odf':
      return { kind, text: odfText(files) };
    case 'epub':
      return { kind, ...epubText(files) };
    default:
      return null;
  }
}

/** The title saved in an Office file's properties, if it has a real one. */
function coreTitle(files: Unzipped) {
  const title = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(read(files, 'docProps/core.xml'))?.[1];
  const clean = title ? xmlInner(title).trim() : '';
  return clean && !/^(untitled|presentation|document|slide \d+|powerpoint presentation)$/i.test(clean) ? clean : undefined;
}
