import forge from 'node-forge';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib';
import type { Corner } from './index';

const SIGNATURE_BYTES = 12288; // espacio reservado para la firma (cabe un certificado con su cadena)
const MAX_SIZE = 64 * 1024 * 1024;

const binary = (data: Uint8Array) => {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return s;
};

export interface Identity {
  key: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
  chain: forge.pki.Certificate[];
}

/** Lee un .p12/.pfx. Solo admite claves RSA (las más comunes). */
export function readP12(data: Uint8Array, password: string): Identity {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(binary(data)), false, password);
  } catch (error) {
    const message = (error as Error).message;
    if (/password|mac/i.test(message)) throw new Error('Contraseña del certificado incorrecta');
    throw new Error('No se pudo leer el certificado (¿es un archivo .p12 o .pfx?)');
  }
  const keys = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((b) => b.cert).filter((c): c is forge.pki.Certificate => !!c);
  const key = keys[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!key || !('n' in key)) throw new Error('El certificado no contiene una clave RSA (otros tipos no están soportados)');
  const own = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.compareTo(key.n) === 0);
  if (!own) throw new Error('El archivo no incluye el certificado de la clave');
  return { key, cert: own, chain: certs.filter((c) => c !== own) };
}

export const commonName = (cert: forge.pki.Certificate) =>
  (cert.subject.getField('CN')?.value as string | undefined) ?? (cert.subject.getField('E')?.value as string | undefined) ?? 'Firmante';

export function describeIdentity(id: Identity) {
  const now = new Date();
  return { name: commonName(id.cert), expires: id.cert.validity.notAfter, expired: id.cert.validity.notAfter < now || id.cert.validity.notBefore > now };
}

export interface SignOptions {
  reason?: string;
  location?: string;
  stamp?: { page: number; position: Corner };
}

const latin = (font: { encodeText(t: string): unknown }, text: string) =>
  [...text].map((ch) => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join('');

/** Firma digital PKCS#7 desprendida (adbe.pkcs7.detached): Adobe y otros lectores la validan. */
export async function signDigitally(data: Uint8Array, id: Identity, opts: SignOptions = {}): Promise<Uint8Array> {
  if (data.length > MAX_SIZE) throw new Error('El PDF es demasiado grande para firmarlo (máximo 64 MB)');
  let doc: PDFDocument;
  try { doc = await PDFDocument.load(data); } catch (error) {
    throw new Error(/encrypt/i.test((error as Error).message) ? 'El PDF tiene contraseña: quítela antes de firmar' : 'No se pudo leer el PDF');
  }
  const ctx = doc.context;
  const now = new Date();
  const name = commonName(id.cert);

  if (opts.stamp) {
    const page = doc.getPage(opts.stamp.page - 1);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const lines = [`Firmado digitalmente por ${name}`, `Fecha: ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`].map((l) => latin(font, l));
    const size = 8;
    const w = Math.max(...lines.map((l) => font.widthOfTextAtSize(l, size))) + 12;
    const h = lines.length * 11 + 8;
    const { width, height } = page.getSize();
    const p = opts.stamp.position;
    const x = p.endsWith('derecha') ? width - 36 - w : p.endsWith('izquierda') ? 36 : (width - w) / 2;
    const y = p.startsWith('arriba') ? height - 36 - h : 36;
    page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.7, color: rgb(1, 1, 1) });
    lines.forEach((l, i) => page.drawText(l, { x: x + 6, y: y + h - 12 - i * 11, size, font }));
  }

  const sig = ctx.obj({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached',
    ByteRange: [0, 1000000000, 1000000000, 1000000000],
    Contents: PDFHexString.of('0'.repeat(SIGNATURE_BYTES * 2)),
    M: PDFString.fromDate(now), Name: PDFString.of(name),
    ...(opts.reason ? { Reason: PDFString.of(opts.reason) } : {}),
    ...(opts.location ? { Location: PDFString.of(opts.location) } : {}),
  });
  const sigRef = ctx.register(sig);
  const pageRef = doc.getPage(opts.stamp ? opts.stamp.page - 1 : 0).ref;
  const widget = ctx.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [0, 0, 0, 0], V: sigRef, T: PDFString.of(`Firma ${Date.now() % 100000}`), F: 132, P: pageRef,
  });
  const widgetRef = ctx.register(widget);
  const page = doc.getPage(opts.stamp ? opts.stamp.page - 1 : 0);
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (annots) annots.push(widgetRef); else page.node.set(PDFName.of('Annots'), ctx.obj([widgetRef]));

  const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (form) {
    const fields = form.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (fields) fields.push(widgetRef); else form.set(PDFName.of('Fields'), ctx.obj([widgetRef]));
    form.set(PDFName.of('SigFlags'), ctx.obj(3));
  } else {
    doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [widgetRef], SigFlags: 3 }));
  }

  const bytes = await doc.save({ useObjectStreams: false });
  const text = new TextDecoder('latin1').decode(bytes);
  const contents = /\/Contents\s*<(0+)>/.exec(text);
  const range = /\/ByteRange\s*\[([^\]]*)\]/.exec(text);
  if (!contents || !range) throw new Error('No se pudo preparar la firma');
  const start = contents.index + contents[0].indexOf('<');
  const end = contents.index + contents[0].length;
  const byteRange = [0, start, end, bytes.length - end];
  const filled = `/ByteRange [${byteRange.join(' ')}`.padEnd(range[0].length - 1) + ']';
  if (filled.length !== range[0].length) throw new Error('No se pudo preparar la firma');
  bytes.set(new TextEncoder().encode(filled), range.index);

  const signed = new Uint8Array(bytes.length - (end - start));
  signed.set(bytes.subarray(0, start), 0);
  signed.set(bytes.subarray(end), start);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(binary(signed));
  for (const c of [id.cert, ...id.chain]) p7.addCertificate(c);
  p7.addSigner({
    key: id.key,
    certificate: id.cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: now as unknown as string },
    ],
  });
  p7.sign({ detached: true });
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  if (der.length > SIGNATURE_BYTES) throw new Error('El certificado es demasiado grande para incrustarse');
  const hex = forge.util.bytesToHex(der).padEnd(SIGNATURE_BYTES * 2, '0');
  bytes.set(new TextEncoder().encode(hex), start + 1);
  return bytes;
}

/* ---------- Crear un certificado propio (autofirmado) ---------- */

export interface NewIdentity { p12: Uint8Array; cert: Uint8Array }

export async function createIdentity(opts: { name: string; email?: string; password: string; years: number }): Promise<NewIdentity> {
  const name = opts.name.trim();
  if (!name) throw new Error('Escriba el nombre del firmante');
  if (opts.password.length < 4) throw new Error('La contraseña debe tener al menos 4 caracteres');
  const years = Math.min(20, Math.max(1, Math.trunc(opts.years) || 5));
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const privateKey = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(binary(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)))));
  const publicKey = forge.pki.publicKeyFromAsn1(forge.asn1.fromDer(binary(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)))));
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = `01${forge.util.bytesToHex(forge.random.getBytesSync(8))}`;
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + years * 365.25 * 86400_000);
  const subject = [{ name: 'commonName', value: name }, ...(opts.email?.trim() ? [{ name: 'emailAddress', value: opts.email.trim() }] : [])];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(privateKey, forge.md.sha256.create());
  // 3DES: el formato que importan sin problemas Windows, Adobe y macOS.
  const p12 = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(privateKey, [cert], opts.password, { algorithm: '3des' })).getBytes();
  return {
    p12: Uint8Array.from(p12, (c) => c.charCodeAt(0)),
    cert: Uint8Array.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), (c) => c.charCodeAt(0)),
  };
}
