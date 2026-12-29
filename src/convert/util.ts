export function toBase64(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

export const fromBase64 = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function splitName(name: string): { dir: string; stem: string; ext: string } {
  const slash = name.lastIndexOf('/');
  const dir = slash >= 0 ? name.slice(0, slash + 1) : '';
  const file = name.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { dir, stem: file.slice(0, dot), ext: file.slice(dot + 1) } : { dir, stem: file, ext: '' };
}

export const decodeText = (data: Uint8Array): string => {
  // UTF-8 con o sin BOM; si no es válido se asume Windows-1252.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
};

export const encodeText = (text: string) => new TextEncoder().encode(text);
