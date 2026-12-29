import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { createIdentity, readP12, signDigitally } from '../src/pdftools/sign-digital';

async function sample() {
  const doc = await PDFDocument.create();
  doc.addPage([300, 400]).drawText('Contrato', { x: 50, y: 300 });
  doc.addPage([300, 400]);
  return new Uint8Array(await doc.save());
}

describe('firma digital', () => {
  it('crea un certificado, lo lee y firma un PDF', async () => {
    const made = await createIdentity({ name: 'Efraín Prueba', email: 'a@b.cr', password: 'clave1', years: 3 });
    expect(() => readP12(made.p12, 'mala')).toThrow(/Contraseña/);
    const id = readP12(made.p12, 'clave1');
    const out = await signDigitally(await sample(), id, { reason: 'Aprobado', location: 'Atenas', stamp: { page: 2, position: 'abajo-derecha' } });
    const text = new TextDecoder('latin1').decode(out);
    expect(text).toContain('/SubFilter /adbe.pkcs7.detached');
    expect(text).not.toMatch(/\/ByteRange \[ ?0 1000000000/);
    if (process.env.DSIG_OUT) { writeFileSync(`${process.env.DSIG_OUT}/firmado.pdf`, out); writeFileSync(`${process.env.DSIG_OUT}/test.p12`, made.p12); writeFileSync(`${process.env.DSIG_OUT}/test.cer`, made.cert); }
    expect(await PDFDocument.load(out)).toBeTruthy();
  });
  it('rechaza archivos que no son certificados', () => {
    expect(() => readP12(new Uint8Array([1, 2, 3]), 'x')).toThrow(/No se pudo leer/);
  });
});
