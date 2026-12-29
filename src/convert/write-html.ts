import { DocModel, Run } from './model';
import { escapeHtml, toBase64 } from './util';

function inline(runs: Run[]): string {
  return runs.map((r) => {
    let html = escapeHtml(r.text).replace(/\n/g, '<br>');
    if (r.bold) html = `<strong>${html}</strong>`;
    if (r.italic) html = `<em>${html}</em>`;
    return html;
  }).join('');
}

const STYLE = `body{font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.55}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #888;padding:.3rem .5rem;text-align:left}
pre{background:#f2f2f2;padding:.6rem;overflow:auto}img{max-width:100%;height:auto}`;

export function writeHtml(model: DocModel, title = 'Documento'): string {
  const body = model.blocks.map((b) => {
    switch (b.type) {
      case 'heading': return `<h${b.level}>${inline(b.runs)}</h${b.level}>`;
      case 'paragraph': return `<p>${inline(b.runs)}</p>`;
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        return `<${tag}>${b.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`;
      }
      case 'table': {
        const rows = b.rows.map((r, i) => {
          const cell = b.header && i === 0 ? 'th' : 'td';
          return `<tr>${r.map((c) => `<${cell}>${escapeHtml(c)}</${cell}>`).join('')}</tr>`;
        });
        return `<table>${rows.join('')}</table>`;
      }
      case 'code': return `<pre>${escapeHtml(b.text)}</pre>`;
      case 'rule': return '<hr>';
      case 'image': return `<p><img alt="" src="data:${b.mime};base64,${toBase64(b.data)}"></p>`;
    }
  });
  return `<!doctype html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n<title>${escapeHtml(model.title ?? title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n${body.join('\n')}\n</body>\n</html>\n`;
}
