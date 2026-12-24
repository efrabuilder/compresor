import { compressFile, Mode } from './core/compress';
import type { Level } from './core/levels';
import { createZip, ZipEntry } from './core/zip';

export type Job =
  | { type: 'file'; file: File; mode: Mode; level: Level }
  | { type: 'zip'; entries: ZipEntry[] };

self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  if (job.type === 'zip') {
    self.postMessage(await createZip(job.entries));
    return;
  }
  const { file, mode, level } = job;
  const bytes = new Uint8Array(await file.arrayBuffer());
  self.postMessage(await compressFile(file.name, bytes, new Date(file.lastModified), mode, level));
};
