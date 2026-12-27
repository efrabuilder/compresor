# Compresor sin pérdida

App web para reducir el tamaño de archivos sin perder contenido. Todo se procesa en el navegador: sin API, sin subidas y sin librerías en la app.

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
src/ui/     interfaz
src/worker.ts  procesa sin congelar la página
tests/      pruebas
```

## Publicar

En GitHub: **Settings → Pages → Source: GitHub Actions**. Cada `push` a `main` publica la app.
