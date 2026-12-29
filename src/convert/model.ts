/** Modelo intermedio: cualquier lector de documentos lo produce y cualquier escritor lo consume. */
export interface Run {
  text: string; // puede contener «\n» como salto de línea
  bold?: boolean;
  italic?: boolean;
}

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; runs: Run[] }
  | { type: 'paragraph'; runs: Run[] }
  | { type: 'list'; ordered: boolean; items: Run[][] }
  | { type: 'table'; rows: string[][]; header?: boolean }
  | { type: 'image'; data: Uint8Array; mime: 'image/png' | 'image/jpeg'; width: number; height: number }
  | { type: 'code'; text: string }
  | { type: 'rule' };

export interface DocModel {
  title?: string;
  blocks: Block[];
}

export const plain = (runs: Run[]) => runs.map((r) => r.text).join('');

/** Junta tramos contiguos con el mismo estilo y quita espacios sobrantes en los extremos. */
export function tidy(runs: Run[]): Run[] {
  const merged: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];
    if (last && !!last.bold === !!run.bold && !!last.italic === !!run.italic) last.text += run.text;
    else merged.push({ ...run });
  }
  if (merged.length) {
    merged[0].text = merged[0].text.replace(/^[ \t]+/, '');
    merged[merged.length - 1].text = merged[merged.length - 1].text.replace(/[ \t]+$/, '');
  }
  return merged.filter((r) => r.text);
}
