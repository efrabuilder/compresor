import { imageInfo } from './image-size';
import { Block, DocModel, Run, tidy } from './model';
import { fromBase64 } from './util';

const INLINE = new Set(['A', 'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'CODE', 'SUP', 'SUB', 'SMALL', 'BR', 'LABEL', 'FONT', 'MARK', 'S', 'DEL', 'ABBR', 'CITE', 'Q', 'TIME']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE', 'SVG']);

type Style = { bold?: boolean; italic?: boolean };

function inline(node: Node, style: Style, out: Run[]) {
  if (node.nodeType === 3) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ');
    if (text) out.push({ text, ...style });
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  if (SKIP.has(el.tagName.toUpperCase())) return;
  const tag = el.tagName.toUpperCase();
  if (tag === 'BR') { out.push({ text: '\n', ...style }); return; }
  if (tag === 'IMG') return;
  const next = { ...style };
  if (tag === 'STRONG' || tag === 'B') next.bold = true;
  if (tag === 'EM' || tag === 'I') next.italic = true;
  for (const child of el.childNodes) inline(child, next, out);
}

function imageOf(el: Element): Block | null {
  const match = /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(el.getAttribute('src') ?? '');
  if (!match) return null;
  try {
    const data = fromBase64(match[1]);
    const info = imageInfo(data);
    return info ? { type: 'image', data, ...info } : null;
  } catch {
    return null;
  }
}

function images(el: Element, out: Block[]) {
  for (const img of el.querySelectorAll('img')) {
    const block = imageOf(img);
    if (block) out.push(block);
  }
}

function listBlock(el: Element, out: Block[]) {
  const items: Run[][] = [];
  const nested: Block[] = [];
  for (const li of el.children) {
    if (li.tagName.toUpperCase() !== 'LI') continue;
    const runs: Run[] = [];
    for (const child of li.childNodes) {
      const tag = child.nodeType === 1 ? (child as Element).tagName.toUpperCase() : '';
      if (tag === 'UL' || tag === 'OL') listBlock(child as Element, nested);
      else inline(child, {}, runs);
    }
    items.push(tidy(runs));
    images(li, nested);
  }
  out.push({ type: 'list', ordered: el.tagName.toUpperCase() === 'OL', items }, ...nested);
}

function walk(parent: Node, out: Block[]) {
  let buffer: Run[] = [];
  const flush = () => {
    const runs = tidy(buffer);
    if (runs.length) out.push({ type: 'paragraph', runs });
    buffer = [];
  };
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) { inline(node, {}, buffer); continue; }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) continue;
    if (INLINE.has(tag)) { inline(el, {}, buffer); continue; }
    flush();
    if (/^H[1-6]$/.test(tag)) {
      const runs: Run[] = [];
      inline(el, {}, runs);
      const tidied = tidy(runs);
      if (tidied.length) out.push({ type: 'heading', level: Number(tag[1]) as 1, runs: tidied });
      images(el, out);
    } else if (tag === 'P') {
      const runs: Run[] = [];
      inline(el, {}, runs);
      const tidied = tidy(runs);
      if (tidied.length) out.push({ type: 'paragraph', runs: tidied });
      images(el, out);
    } else if (tag === 'UL' || tag === 'OL') {
      listBlock(el, out);
    } else if (tag === 'TABLE') {
      const rows = [...el.querySelectorAll('tr')].map((tr) =>
        [...tr.children].filter((c) => /^(TD|TH)$/i.test(c.tagName)).map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()));
      const hasHead = !!el.querySelector('th');
      if (rows.length) out.push({ type: 'table', rows, header: hasHead });
    } else if (tag === 'PRE') {
      out.push({ type: 'code', text: (el.textContent ?? '').replace(/\n$/, '') });
    } else if (tag === 'HR') {
      out.push({ type: 'rule' });
    } else if (tag === 'IMG') {
      const image = imageOf(el);
      if (image) out.push(image);
    } else {
      walk(el, out);
    }
  }
  flush();
}

export function readHtml(html: string): DocModel {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks: Block[] = [];
  walk(doc.body, blocks);
  return { title: doc.title.trim() || undefined, blocks };
}
