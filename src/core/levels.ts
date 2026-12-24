export type Level = 'alta' | 'media' | 'baja';

/** Colores máximos de la paleta PNG por nivel. */
export const PNG_COLORS: Record<Level, number> = { alta: 256, media: 64, baja: 16 };

/** Factor por el que se multiplican las tablas de cuantización de un JPEG. */
export const JPEG_FACTOR: Record<Level, number> = { alta: 1.5, media: 2.2, baja: 3.5 };

export function describeQuality(psnr: number): string {
  if (!Number.isFinite(psnr)) return 'sin pérdida visible';
  const label = psnr >= 40 ? 'excelente' : psnr >= 35 ? 'muy buena' : psnr >= 30 ? 'buena' : 'baja';
  return `calidad ${label} (${psnr.toFixed(1)} dB)`;
}

export function psnrFrom(squaredError: number, samples: number): number {
  return squaredError === 0 ? Infinity : 10 * Math.log10((255 * 255 * samples) / squaredError);
}
