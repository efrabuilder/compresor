// Compresor DEFLATE propio (RFC 1951), más intensivo que el del navegador:
// búsqueda exhaustiva de repeticiones y elección óptima con varias pasadas.
// La salida es DEFLATE estándar: la abre cualquier descompresor.

const WINDOW = 32768;
const BLOCK = 65536;

/** Cuanto más grande el dato, menos esfuerzo por byte para que el tiempo siga siendo razonable. */
function effort(size: number) {
  if (size > 4 << 20) return { chain: 48, passes: 2 };
  if (size > 1 << 20) return { chain: 256, passes: 3 };
  return { chain: 1024, passes: 4 };
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const LEN_CODE = new Uint8Array(259);
LEN_BASE.forEach((base, code) => LEN_CODE.fill(code, base));
const DIST_CODE = new Uint8Array(WINDOW + 1);
DIST_BASE.forEach((base, code) => DIST_CODE.fill(code, base));

class BitWriter {
  private bytes: number[] = [];
  private buffer = 0;
  private filled = 0;

  write(value: number, length: number) {
    this.buffer |= value << this.filled;
    this.filled += length;
    while (this.filled >= 8) {
      this.bytes.push(this.buffer & 255);
      this.buffer >>>= 8;
      this.filled -= 8;
    }
  }

  finish() {
    if (this.filled) this.bytes.push(this.buffer & 255);
    return Uint8Array.from(this.bytes);
  }
}

/** Longitudes Huffman con un máximo de bits. */
function codeLengths(frequencies: number[], limit: number): number[] {
  let freq = frequencies.slice();
  // DEFLATE necesita al menos dos símbolos para un código completo.
  for (let i = 0; freq.filter((f) => f > 0).length < 2; i++) if (!freq[i]) freq[i] = 1;

  for (;;) {
    const nodes = freq.flatMap((f, symbol) => (f ? [{ f, symbol, parent: -1 }] : []));
    nodes.sort((a, b) => a.f - b.f);
    const leaves = nodes.length;
    let leaf = 0;
    let inner = leaves;
    const take = () => (leaf < leaves && (inner >= nodes.length || nodes[leaf].f <= nodes[inner].f) ? leaf++ : inner++);
    while (nodes.length < 2 * leaves - 1) {
      const a = take();
      const b = take();
      nodes[a].parent = nodes[b].parent = nodes.length;
      nodes.push({ f: nodes[a].f + nodes[b].f, symbol: -1, parent: -1 });
    }
    const depth = new Array<number>(nodes.length).fill(0);
    for (let i = nodes.length - 2; i >= 0; i--) depth[i] = depth[nodes[i].parent] + 1;
    const lengths = new Array<number>(freq.length).fill(0);
    for (let i = 0; i < leaves; i++) lengths[nodes[i].symbol] = depth[i];
    if (lengths.every((l) => l <= limit)) return lengths;
    freq = freq.map((f) => (f ? (f >> 1) | 1 : 0));
  }
}

/** Códigos canónicos, ya invertidos para escribirlos desde el bit menos significativo. */
function codes(lengths: number[]): number[] {
  const count = new Array<number>(16).fill(0);
  for (const l of lengths) if (l) count[l]++;
  const next = new Array<number>(16).fill(0);
  for (let l = 1, code = 0; l < 16; l++) next[l] = code = (code + count[l - 1]) << 1;
  return lengths.map((l) => {
    if (!l) return 0;
    let code = next[l]++;
    let reversed = 0;
    for (let i = 0; i < l; i++, code >>= 1) reversed = (reversed << 1) | (code & 1);
    return reversed;
  });
}

interface Matches {
  start: Uint32Array; // primer par de cada posición
  pairs: number[]; // longitud, distancia
}

function findMatches(data: Uint8Array, from: number, to: number, head: Int32Array, prev: Int32Array, chainLimit: number): Matches {
  const start = new Uint32Array(to - from + 1);
  const pairs: number[] = [];
  const insert = (i: number) => {
    if (i + 2 >= data.length) return -1;
    const h = ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 0x7fff;
    const found = head[h];
    prev[i & (WINDOW - 1)] = found;
    head[h] = i;
    return found;
  };

  let skip = 0;
  for (let i = from; i < to; i++) {
    start[i - from] = pairs.length;
    let candidate = insert(i);
    if (skip > 0) { skip--; continue; }
    const max = Math.min(258, to - i);
    let best = 2;
    for (let chain = 0; chain < chainLimit && candidate >= 0 && i - candidate <= WINDOW && best < max; chain++) {
      if (data[candidate + best] === data[i + best]) {
        let length = 0;
        while (length < max && data[candidate + length] === data[i + length]) length++;
        if (length > best) {
          best = length;
          pairs.push(length, i - candidate);
        }
      }
      const older = prev[candidate & (WINDOW - 1)];
      if (older >= candidate) break;
      candidate = older;
    }
    if (best === 258) skip = 257; // tramo muy repetitivo: se toma entero
  }
  start[to - from] = pairs.length;
  return { start, pairs };
}

/** Camino de menor coste en bits. Devuelve [longitud, distancia] o [1, byte]. */
function parse(data: Uint8Array, from: number, size: number, m: Matches, litCost: number[], distCost: number[]) {
  const cost = new Float64Array(size + 1).fill(Infinity);
  const length = new Uint16Array(size + 1);
  const distance = new Uint16Array(size + 1);
  cost[0] = 0;
  const relax = (to: number, value: number, l: number, d: number) => {
    if (value < cost[to]) {
      cost[to] = value;
      length[to] = l;
      distance[to] = d;
    }
  };

  for (let i = 0; i < size; i++) {
    relax(i + 1, cost[i] + litCost[data[from + i]], 1, 0);
    let l = 3;
    for (let p = m.start[i]; p < m.start[i + 1]; p += 2) {
      const d = m.pairs[p + 1];
      const code = DIST_CODE[d];
      const base = cost[i] + distCost[code] + DIST_EXTRA[code];
      for (; l <= m.pairs[p]; l++) {
        const c = LEN_CODE[l];
        relax(i + l, base + litCost[257 + c] + LEN_EXTRA[c], l, d);
      }
    }
  }

  const steps: number[] = [];
  for (let i = size; i > 0; i -= length[i]) {
    if (length[i] === 1) steps.push(data[from + i - 1], 1);
    else steps.push(distance[i], length[i]);
  }
  return steps.reverse(); // queda [longitud, valor, ...]
}

function statistics(steps: number[]) {
  const lit = new Array<number>(286).fill(0);
  const dist = new Array<number>(30).fill(0);
  for (let i = 0; i < steps.length; i += 2) {
    if (steps[i] === 1) lit[steps[i + 1]]++;
    else {
      lit[257 + LEN_CODE[steps[i]]]++;
      dist[DIST_CODE[steps[i + 1]]]++;
    }
  }
  lit[256] = 1;
  return { lit, dist };
}

const estimate = (freq: number[]) => {
  const total = freq.reduce((a, b) => a + b, 0) || 1;
  return freq.map((f) => Math.log2(total / (f || 0.5)));
};

function writeBlock(out: BitWriter, steps: number[], final: boolean) {
  const { lit, dist } = statistics(steps);
  const litLengths = codeLengths(lit, 15);
  const distLengths = codeLengths(dist, 15);
  let hlit = 286;
  while (hlit > 257 && !litLengths[hlit - 1]) hlit--;
  let hdist = 30;
  while (hdist > 1 && !distLengths[hdist - 1]) hdist--;

  const all = [...litLengths.slice(0, hlit), ...distLengths.slice(0, hdist)];
  const runs: [symbol: number, extra: number, bits: number][] = [];
  for (let i = 0; i < all.length; ) {
    let n = 1;
    while (all[i + n] === all[i]) n++;
    const value = all[i];
    i += n;
    if (value) { runs.push([value, 0, 0]); n--; }
    while (n >= 3) {
      if (value) { const r = Math.min(n, 6); runs.push([16, r - 3, 2]); n -= r; }
      else if (n >= 11) { const r = Math.min(n, 138); runs.push([18, r - 11, 7]); n -= r; }
      else { runs.push([17, n - 3, 3]); n = 0; }
    }
    while (n--) runs.push([value, 0, 0]);
  }

  const clFreq = new Array<number>(19).fill(0);
  for (const [symbol] of runs) clFreq[symbol]++;
  const clLengths = codeLengths(clFreq, 7);
  let hclen = 19;
  while (hclen > 4 && !clLengths[CL_ORDER[hclen - 1]]) hclen--;

  out.write(final ? 1 : 0, 1);
  out.write(2, 2);
  out.write(hlit - 257, 5);
  out.write(hdist - 1, 5);
  out.write(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) out.write(clLengths[CL_ORDER[i]], 3);
  const clCodes = codes(clLengths);
  for (const [symbol, extra, bits] of runs) {
    out.write(clCodes[symbol], clLengths[symbol]);
    out.write(extra, bits);
  }

  const litCodes = codes(litLengths);
  const distCodes = codes(distLengths);
  const emit = (symbol: number) => out.write(litCodes[symbol], litLengths[symbol]);
  for (let i = 0; i < steps.length; i += 2) {
    const l = steps[i];
    const value = steps[i + 1];
    if (l === 1) { emit(value); continue; }
    const c = LEN_CODE[l];
    emit(257 + c);
    out.write(l - LEN_BASE[c], LEN_EXTRA[c]);
    const d = DIST_CODE[value];
    out.write(distCodes[d], distLengths[d]);
    out.write(value - DIST_BASE[d], DIST_EXTRA[d]);
  }
  emit(256);
}

export function deflateRawMax(data: Uint8Array): Uint8Array {
  const { chain, passes } = effort(data.length);
  const out = new BitWriter();
  const head = new Int32Array(32768).fill(-1);
  const prev = new Int32Array(WINDOW).fill(-1);
  let from = 0;
  do {
    const to = Math.min(data.length, from + BLOCK);
    const matches = findMatches(data, from, to, head, prev, chain);
    let litCost = Array.from({ length: 286 }, (_, i): number => (i < 256 ? 8 : 7));
    let distCost = new Array<number>(30).fill(5);
    let steps: number[] = [];
    for (let pass = 0; pass < passes; pass++) {
      steps = parse(data, from, to - from, matches, litCost, distCost);
      const stats = statistics(steps);
      litCost = estimate(stats.lit);
      distCost = estimate(stats.dist);
    }
    writeBlock(out, steps, to === data.length);
    from = to;
  } while (from < data.length);
  return out.finish();
}
