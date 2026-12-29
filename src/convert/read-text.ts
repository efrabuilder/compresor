import { DocModel, tidy } from './model';

/** Texto plano: los bloques separados por una línea en blanco son párrafos. */
export function readText(text: string): DocModel {
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((chunk) => chunk.replace(/^\n+|\n+$/g, ''))
    .filter((chunk) => chunk.trim())
    .map((chunk) => ({ type: 'paragraph' as const, runs: tidy([{ text: chunk }]) }));
  return { blocks };
}
