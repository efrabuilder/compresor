import { equal } from './bytes';
import { optimizeJpeg } from './jpeg';
import { lossyJpeg } from './jpeg-lossy';
import { describeQuality, Level } from './levels';
import { optimizePng } from './png';
import { quantizePng } from './png-lossy';
import { createZip, readZip, safeNames } from './zip';

export const MAX_FILE_SIZE = 200 * 1024 * 1024;

export type Status = 'optimizado' | 'zip' | 'sin-cambios';

/**
 * exacto: al extraer se obtiene el mismo archivo (mismo hash).
 * imagen: mismos píxeles, otro hash.
 * maxima: reduce más aceptando una pérdida leve de calidad, otro hash.
 */
export type Mode = 'exacto' | 'imagen' | 'maxima';

export interface Result {
  name: string;
  data: Uint8Array;
  originalSize: number;
  status: Status;
  note?: string;
  sha256?: string; // del archivo original
}

export async function sha256(data: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifiedZip(name: string, data: Uint8Array, modified?: Date) {
  const zip = await createZip([{ name, data, modified }]);
  const [entry] = await readZip(zip);
  if (!equal(entry.data, data)) throw new Error('La verificación del ZIP falló');
  return zip;
}

/** Un fallo en la reducción con pérdida no debe impedir la optimización sin pérdida. */
async function attempt<T>(run: () => T | Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

/** Nunca modifica el original: ante cualquier duda lo devuelve intacto. */
export async function compressFile(
  name: string, data: Uint8Array, modified?: Date, mode: Mode = 'exacto', level: Level = 'media',
): Promise<Result> {
  const [safe] = safeNames([name]);
  const original: Result = { name: safe, data, originalSize: data.length, status: 'sin-cambios', sha256: await sha256(data) };
  if (data.length > MAX_FILE_SIZE) return { ...original, note: 'Supera los 200 MB' };

  try {
    // El tipo se decide por el contenido, no por la extensión.
    const isPng = data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
    const isJpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    if (mode !== 'exacto' && (isPng || isJpeg)) {
      // En máxima reducción el resultado sin pérdida solo es la alternativa: en imágenes grandes basta su versión rápida.
      const exact = isPng ? await optimizePng(data, mode === 'maxima' ? 262144 : Infinity) : optimizeJpeg(data);
      const lossy = mode === 'maxima'
        ? await attempt(() => (isPng ? quantizePng(data, level) : lossyJpeg(data, level)))
        : null;
      const useLossy = lossy && (!exact || lossy.data.length < exact.length);
      const smaller = useLossy ? lossy.data : exact;
      if (!smaller || smaller.length >= data.length) return { ...original, note: 'No se puede reducir más con este modo' };
      return { ...original, data: smaller, status: 'optimizado', note: useLossy ? describeQuality(lossy.psnr) : undefined };
    }
    const zip = await verifiedZip(safe, data, modified);
    return zip.length < data.length
      ? { ...original, name: `${safe}.zip`, data: zip, status: 'zip' }
      : { ...original, note: 'Ya viene comprimido' };
  } catch (error) {
    return { ...original, note: error instanceof Error ? error.message : 'Error desconocido' };
  }
}
