export type Format =
  | 'pdf' | 'docx' | 'txt' | 'html' | 'md'
  | 'xlsx' | 'csv' | 'tsv' | 'json'
  | 'png' | 'jpg' | 'webp' | 'avif' | 'bmp' | 'gif' | 'svg';

export type Category = 'doc' | 'sheet' | 'image';

export const LABELS: Record<Format, string> = {
  pdf: 'PDF', docx: 'Word (.docx)', txt: 'Texto (.txt)', html: 'Página web (.html)', md: 'Markdown (.md)',
  xlsx: 'Excel (.xlsx)', csv: 'CSV', tsv: 'TSV', json: 'JSON',
  png: 'PNG', jpg: 'JPG', webp: 'WebP', avif: 'AVIF', bmp: 'BMP', gif: 'GIF', svg: 'SVG',
};

const ALIASES: Record<string, Format> = {
  pdf: 'pdf', docx: 'docx', txt: 'txt', text: 'txt', log: 'txt', html: 'html', htm: 'html', md: 'md', markdown: 'md',
  xlsx: 'xlsx', csv: 'csv', tsv: 'tsv', json: 'json',
  png: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp', avif: 'avif', bmp: 'bmp', gif: 'gif', svg: 'svg',
};

export function detectFormat(name: string): Format | null {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return name.includes('.') ? ALIASES[ext] ?? null : null;
}

export function categoryOf(format: Format): Category {
  if (['xlsx', 'csv', 'tsv', 'json'].includes(format)) return 'sheet';
  if (['png', 'jpg', 'webp', 'avif', 'bmp', 'gif', 'svg'].includes(format)) return 'image';
  return 'doc';
}

const DOCS: Format[] = ['docx', 'pdf', 'html', 'md', 'txt'];
const SHEETS: Format[] = ['xlsx', 'csv', 'tsv', 'json'];
const RASTER: Format[] = ['png', 'jpg', 'webp', 'avif', 'bmp', 'gif'];

/** Formatos a los que puede convertirse un archivo de entrada. */
export function targetsFor(format: Format): Format[] {
  switch (categoryOf(format)) {
    case 'image': return [...RASTER.filter((f) => f !== format), 'pdf'];
    case 'sheet': return [...SHEETS.filter((f) => f !== format), 'pdf', 'docx', 'html', 'md', 'txt'];
    default:
      if (format === 'pdf') return ['docx', 'txt', 'html', 'md', 'png', 'jpg', 'webp'];
      if (format === 'docx') return ['pdf', 'html', 'md', 'txt', 'xlsx', 'csv', 'json'];
      return [...DOCS.filter((f) => f !== format), ...(format === 'txt' ? [] : (['xlsx', 'csv', 'json'] as Format[]))];
  }
}
