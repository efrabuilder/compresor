import { DocModel, plain } from './model';

/** Texto plano: un párrafo por bloque, separados por una línea en blanco. */
export function writeText(model: DocModel): string {
  const parts: string[] = [];
  for (const b of model.blocks) {
    switch (b.type) {
      case 'heading': case 'paragraph': parts.push(plain(b.runs)); break;
      case 'list': parts.push(b.items.map((item, i) => `${b.ordered ? `${i + 1}.` : '-'} ${plain(item)}`).join('\n')); break;
      case 'table': parts.push(b.rows.map((r) => r.join('\t')).join('\n')); break;
      case 'code': parts.push(b.text); break;
      case 'rule': parts.push('----------'); break;
      case 'image': break;
    }
  }
  return `${parts.filter(Boolean).join('\n\n')}\n`;
}
