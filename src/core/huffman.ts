export interface HuffmanTable {
  counts: number[]; // cantidad de códigos por longitud (1..16)
  symbols: number[];
}

export function codesFor({ counts, symbols }: HuffmanTable) {
  const codes = new Map<number, { code: number; length: number }>();
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    for (let i = 0; i < counts[length - 1]; i++) codes.set(symbols[k++], { code: code++, length });
    code <<= 1;
  }
  return codes;
}

/** Tabla óptima de longitud máxima 16 (anexo K.2 de la norma JPEG). */
export function optimalTable(frequencies: number[]): HuffmanTable {
  const freq = [...frequencies, 1]; // el símbolo 256 reserva el código de solo unos
  const size = new Array<number>(257).fill(0);
  const next = new Array<number>(257).fill(-1);

  const smallest = (skip: number) => {
    let found = -1;
    for (let i = 0; i <= 256; i++) {
      if (i !== skip && freq[i] > 0 && (found < 0 || freq[i] <= freq[found])) found = i;
    }
    return found;
  };

  for (;;) {
    let a = smallest(-1);
    let b = smallest(a);
    if (b < 0) break;
    freq[a] += freq[b];
    freq[b] = 0;
    size[a]++;
    while (next[a] >= 0) size[(a = next[a])]++;
    next[a] = b;
    size[b]++;
    while (next[b] >= 0) size[(b = next[b])]++;
  }

  const bits = new Array<number>(258).fill(0);
  for (let i = 0; i <= 256; i++) if (size[i]) bits[size[i]]++;
  for (let i = 257; i > 16; i--) {
    while (bits[i] > 0) {
      let j = i - 2;
      while (bits[j] === 0) j--;
      bits[i] -= 2;
      bits[i - 1]++;
      bits[j + 1] += 2;
      bits[j]--;
    }
  }
  let longest = 16;
  while (bits[longest] === 0) longest--;
  bits[longest]--;

  const symbols: number[] = [];
  for (let length = 1; length <= 257; length++) {
    for (let s = 0; s < 256; s++) if (size[s] === length) symbols.push(s);
  }
  return { counts: bits.slice(1, 17), symbols };
}
