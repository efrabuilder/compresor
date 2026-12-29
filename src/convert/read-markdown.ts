import { marked } from 'marked';
import { Block, DocModel, Run, tidy } from './model';

interface Token {
  type: string;
  raw?: string;
  text?: string;
  depth?: number;
  ordered?: boolean;
  items?: Token[];
  tokens?: Token[];
  header?: Token[];
  rows?: Token[][];
}
type Style = { bold?: boolean; italic?: boolean };

const entities = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

function inline(tokens: Token[] | undefined, style: Style, out: Run[]) {
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'strong': inline(t.tokens, { ...style, bold: true }, out); break;
      case 'em': inline(t.tokens, { ...style, italic: true }, out); break;
      case 'del': case 'link': inline(t.tokens, style, out); break;
      case 'br': out.push({ text: '\n', ...style }); break;
      case 'image': out.push({ text: t.text ? `[${t.text}]` : '', ...style }); break;
      case 'html': out.push({ text: (t.text ?? t.raw ?? '').replace(/<[^>]*>/g, ''), ...style }); break;
      default:
        if (t.tokens?.length) inline(t.tokens, style, out);
        else out.push({ text: entities(t.text ?? t.raw ?? ''), ...style });
    }
  }
}

const runsOf = (tokens: Token[] | undefined, style: Style = {}) => {
  const out: Run[] = [];
  inline(tokens, style, out);
  return tidy(out);
};

function list(token: Token, out: Block[]) {
  const items: Run[][] = [];
  const nested: Block[] = [];
  for (const item of token.items ?? []) {
    const own = (item.tokens ?? []).filter((t) => t.type === 'text' || t.type === 'paragraph');
    items.push(tidy(own.flatMap((t, i) => [...(i ? [{ text: '\n' }] : []), ...runsOf(t.tokens ?? [t])])));
    for (const sub of item.tokens ?? []) if (sub.type === 'list') list(sub, nested);
  }
  out.push({ type: 'list', ordered: !!token.ordered, items }, ...nested);
}

function blocks(tokens: Token[], out: Block[]) {
  for (const t of tokens) {
    switch (t.type) {
      case 'heading': out.push({ type: 'heading', level: Math.min(6, Math.max(1, t.depth ?? 1)) as 1, runs: runsOf(t.tokens) }); break;
      case 'paragraph': case 'text': {
        const runs = runsOf(t.tokens ?? [t]);
        if (runs.length) out.push({ type: 'paragraph', runs });
        break;
      }
      case 'list': list(t, out); break;
      case 'code': out.push({ type: 'code', text: t.text ?? '' }); break;
      case 'blockquote': blocks(t.tokens ?? [], out); break;
      case 'hr': out.push({ type: 'rule' }); break;
      case 'table': {
        const cell = (c: Token) => runsOf(c.tokens ?? [c]).map((r) => r.text).join('');
        out.push({ type: 'table', header: true, rows: [(t.header ?? []).map(cell), ...(t.rows ?? []).map((r) => r.map(cell))] });
        break;
      }
      case 'html': {
        const text = entities((t.text ?? t.raw ?? '').replace(/<[^>]*>/g, '')).trim();
        if (text) out.push({ type: 'paragraph', runs: [{ text }] });
        break;
      }
    }
  }
}

export function readMarkdown(source: string): DocModel {
  const out: Block[] = [];
  blocks(marked.lexer(source) as unknown as Token[], out);
  return { blocks: out };
}
