import { equal } from './bytes';
import { optimizeJpeg } from './jpeg';
import { optimizePng } from './png';
import { createZip, readZip, safeNames } from './zip';

export const MAX_FILE_SIZE = 200 * 1024 * 1024;

export type Status = 'optimizado' | 'zip' | 'sin-cambios';

export interface Result {
  name: string;
  data: Uint8Array;
  originalSize: number;
  status: Status;
  note?: string;
}

async function verifiedZip(name: string, data: Uint8Array, modified?: Date) {
  const zip = await createZip([{ name, data, modified }]);
  const [entry] = await readZip(zip);
  if (!equal(entry.data, data)) throw new Error('La verificación del ZIP falló');
  return zip;
}

/** Nunca modifica el original: ante cualquier duda lo devuelve intacto. */
export async function compressFile(name: string, data: Uint8Array, modified?: Date): Promise<Result> {
  const [safe] = safeNames([name]);
  const original: Result = { name: safe, data, originalSize: data.length, status: 'sin-cambios' };
  if (data.length > MAX_FILE_SIZE) return { ...original, note: 'Supera los 200 MB' };

  try {
    // El tipo se decide por el contenido, no por la extensión.
    const isPng = data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
    const isJpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    if (isPng || isJpeg) {
      const smaller = isPng ? await optimizePng(data) : optimizeJpeg(data);
      return smaller
        ? { ...original, data: smaller, status: 'optimizado' }
        : { ...original, note: 'No se puede reducir más sin pérdida' };
    }
    const zip = await verifiedZip(safe, data, modified);
    return zip.length < data.length
      ? { ...original, name: `${safe}.zip`, data: zip, status: 'zip' }
      : { ...original, note: 'Ya viene comprimido' };
  } catch (error) {
    return { ...original, note: error instanceof Error ? error.message : 'Error desconocido' };
  }
}
