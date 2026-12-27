import { describe, expect, it } from 'vitest';
import { Picked, walk } from '../src/ui/folders';

const fileEntry = (path: string, name: string) => ({
  isFile: true, isDirectory: false, fullPath: path, name,
  file: (ok: (f: File) => void) => ok(new File(['x'], name)),
}) as unknown as FileSystemEntry;

// readEntries entrega los elementos en tandas de 2 y termina con una tanda vacía.
const dirEntry = (path: string, children: FileSystemEntry[]) => ({
  isFile: false, isDirectory: true, fullPath: path, name: path.split('/').pop(),
  createReader: () => {
    let next = 0;
    return { readEntries: (ok: (e: FileSystemEntry[]) => void) => { ok(children.slice(next, next += 2)); } };
  },
}) as unknown as FileSystemEntry;

describe('carpetas', () => {
  it('recorre subcarpetas y todas las tandas', async () => {
    const tree = dirEntry('/fotos', [
      fileEntry('/fotos/a.png', 'a.png'),
      fileEntry('/fotos/b.png', 'b.png'),
      dirEntry('/fotos/viaje', [fileEntry('/fotos/viaje/c.jpg', 'c.jpg'), fileEntry('/fotos/viaje/d.jpg', 'd.jpg'), fileEntry('/fotos/viaje/e.jpg', 'e.jpg')]),
    ]);
    const out: Picked[] = [];
    await walk(tree, out);
    expect(out.map((p) => p.path).sort()).toEqual(['fotos/a.png', 'fotos/b.png', 'fotos/viaje/c.jpg', 'fotos/viaje/d.jpg', 'fotos/viaje/e.jpg']);
  });

  it('un archivo suelto conserva su nombre', async () => {
    const out: Picked[] = [];
    await walk(fileEntry('/suelto.txt', 'suelto.txt'), out);
    expect(out[0].path).toBe('suelto.txt');
  });
});
