import { DocModel, Run } from './model';
import { toBase64 } from './util';

const escape = (s: string) => s.replace(/([\\`*_[\]])/g, '\\$1');

function inline(runs: Run[]): string {
  return runs.map((r) => {
    const text = escape(r.text).replace(/\n/g, '  \n');
    const lead = /^\s*/.exec(text)![0];
    const trail = /\s*$/.exec(text)![0];
    const core = text.trim();
    if (!core) return text;
    const mark = r.bold && r.italic ? '***' : r.bold ? '**' : r.italic ? '*' : '';
    return `${lead}${mark}${core}${mark}${trail}`;
  }).join('');
}

export function writeMarkdown(model: DocModel): string {
  const parts: string[] = [];
  for (const b of model.blocks) {
    switch (b.type) {
      case 'heading': parts.push(`${'#'.repeat(b.level)} ${inline(b.runs).replace(/\n/g, ' ')}`); break;
      case 'paragraph': parts.push(inline(b.runs)); break;
      case 'list': parts.push(b.items.map((item, i) => `${b.ordered ? `${i + 1}.` : '-'} ${inline(item).replace(/\n/g, ' ')}`).join('\n')); break;
      case 'table': {
        const cols = Math.max(1, ...b.rows.map((r) => r.length));
        const row = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
        const [first, ...rest] = b.rows;
        parts.push([row(first ?? []), `|${' --- |'.repeat(cols)}`, ...rest.map(row)].join('\n'));
        break;
      }
      case 'code': parts.push(`\`\`\`\n${b.text}\n\`\`\``); break;
      case 'rule': parts.push('---'); break;
      case 'image': parts.push(`![imagen](data:${b.mime};base64,${toBase64(b.data)})`); break;
    }
  }
  return `${parts.join('\n\n')}\n`;
}
