# Compresor sin pérdida

App web para reducir el tamaño de archivos sin perder contenido. Todo se procesa en el navegador: sin API y sin subidas. La compresión es código propio; la pestaña **Convertir** usa librerías incluidas en la app (pdf.js, pdf-lib, docx, mammoth, marked, read/write-excel-file).

## Uso

Requiere Node.js 22 o superior.

```bash
npm install
npm run dev      # abrir la dirección que muestra la terminal
npm test
npm run build
```

## Qué hace con cada archivo

| Modo | Tipo | Método | Resultado |
|---|---|---|---|
| Hash idéntico (predeterminado) | Todos | ZIP con compresor DEFLATE propio | Al extraer, mismo SHA-256 |
| Optimizar imagen | PNG | Refiltra y recomprime | Mismos píxeles, hash distinto |
| Optimizar imagen | JPEG secuencial | Optimiza tablas Huffman | Mismos coeficientes, hash distinto |
| Máxima reducción | PNG | Paleta reducida (256, 64 o 16 colores) | Pierde detalle de color, hash distinto |
| Máxima reducción | JPEG secuencial | Reescala las tablas de cuantización | Pierde detalle, hash distinto |

Un archivo comprimido nunca tiene el hash del original; lo que se conserva es el hash del archivo extraído.
Para comprobarlo en PowerShell: `Get-FileHash archivo`.

Si el resultado no pesa menos o algo falla, se conserva el original.

## Convertir (pestaña «Convertir»)

| Origen | Destinos |
|---|---|
| PDF | Word (.docx), TXT, HTML, Markdown, PNG/JPG/WebP (ZIP con una imagen por página) |
| Word (.docx) | PDF, HTML, Markdown, TXT, Excel, CSV, JSON (tablas) |
| HTML, Markdown | Word, PDF, y entre sí, TXT; tablas a Excel/CSV/JSON |
| TXT | Word, PDF, HTML, Markdown |
| Excel, CSV, TSV, JSON | entre sí, PDF, Word, HTML, Markdown, TXT |
| PNG, JPG, WebP, GIF, BMP, AVIF, SVG | PNG, JPG, WebP, AVIF*, BMP, GIF y PDF |

\* AVIF solo si el navegador sabe crearlo.

Limitaciones: la salida es .docx (no el antiguo .doc); no se leen .doc, .odt ni .rtf; los PDF escaneados no se pueden convertir (no hay OCR); del PDF se recupera texto, títulos, listas, negrita y cursiva, no columnas, tablas ni imágenes; el PDF generado usa fuentes estándar (solo caracteres latinos). El archivo original nunca se modifica.

## Herramientas PDF

Pestaña «Herramientas PDF»: unir, dividir (por página o por grupos), extraer, eliminar, reordenar y rotar páginas, insertar números de página y marca de agua, firmar (firma dibujada o imagen), firma digital con certificado .p12/.pfx (PKCS#7, validable en Adobe), crear un certificado propio y proteger con contraseña. Cada PDF se muestra con miniaturas de sus páginas: se marcan con clic (extraer, eliminar, rotar), se reordenan arrastrando y, para firmar, se elige la página y se hace clic en el punto exacto donde irá la firma o el sello. También se puede escribir el rango (`1-3,5`, `4-` o `n` para la última).

Límites: «Firmar» estampa una imagen; solo «Firma digital» usa un certificado (solo claves RSA; un certificado autofirmado aparece como «identidad desconocida» hasta que se confíe en él); la contraseña usa RC4 de 128 bits (impide abrir el archivo, pero no es un cifrado moderno); los PDF que ya tienen contraseña no se pueden editar.

### Firmar desde el celular (QR)

Solo funciona con la app publicada en Vercel. Un intermediario propio (`api/`) guarda la firma dibujada en el celular durante 2 a 10 minutos y la entrega una sola vez al computador.

1. En Vercel: proyecto → **Storage** → crear una base Redis (plan gratuito) y conectarla al proyecto. Se admite la integración «Redis» (variable `REDIS_URL`) y Upstash por REST (`KV_REST_API_URL` y `KV_REST_API_TOKEN`, o `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`).
2. Volver a desplegar.

No funciona en GitHub Pages ni en `npm run dev` (allí no existe `/api`).

## Máxima reducción

Es el único modo con pérdida. Tiene tres niveles (alta, media y baja) y la app muestra la calidad estimada en dB:
más de 40 es excelente, 35–40 muy buena, 30–35 buena. Si no logra un archivo más pequeño que el modo sin pérdida, usa ese.
Con fotos en PNG puede notarse el cambio de color en degradados; para fotos conviene JPG.

## Carpetas

El botón **Elegir carpeta** y arrastrar carpetas procesan también las subcarpetas.
**Descargar todo en ZIP** conserva la estructura de carpetas.

## Límites

- JPEG progresivo o multi-imagen (MPF) y PNG animado o entrelazado quedan sin cambios.
- PDF, DOCX, video y audio solo se empaquetan en ZIP, y suelen reducirse poco.
- Un PNG ya optimizado con herramientas especializadas puede no reducirse.
- Máximo 200 MB por archivo. Sobre 16 MB se usa solo el compresor del navegador.

## Estructura

```
src/core/   compresión (sin dependencias de la interfaz)
api/ intermediario de Vercel para la firma con QR
src/pdftools/ herramientas de PDF (unir, dividir, firmar…)
src/convert/ lectores y escritores de formatos (modelo común de documento)
src/ui/     interfaz
src/worker.ts  procesa sin congelar la página
tests/      pruebas
```

## Publicar

En GitHub: **Settings → Pages → Source: GitHub Actions**. Cada `push` a `main` publica la app.
