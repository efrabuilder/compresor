/** Tipo y tamaño de un PNG o JPEG a partir de sus bytes. */
export function imageInfo(d: Uint8Array): { mime: 'image/png' | 'image/jpeg'; width: number; height: number } | null {
  if (d.length > 24 && d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    return { mime: 'image/png', width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (d.length > 4 && d[0] === 0xff && d[1] === 0xd8) {
    let p = 2;
    while (p + 9 < d.length) {
      if (d[p] !== 0xff) { p++; continue; }
      const marker = d[p + 1];
      if (marker === 0xff) { p++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: 'image/jpeg', height: (d[p + 5] << 8) | d[p + 6], width: (d[p + 7] << 8) | d[p + 8] };
      }
      p += 2 + ((d[p + 2] << 8) | d[p + 3]);
    }
  }
  return null;
}
