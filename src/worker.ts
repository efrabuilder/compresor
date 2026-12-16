import { compressFile } from './core/compress';

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  self.postMessage(await compressFile(file.name, bytes, new Date(file.lastModified)));
};
