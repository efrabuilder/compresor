import mammoth from 'mammoth';
import { DocModel } from './model';
import { readHtml } from './read-html';

export async function readDocx(data: Uint8Array): Promise<DocModel> {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const { value } = await mammoth.convertToHtml({ arrayBuffer: buffer });
  return readHtml(value);
}
