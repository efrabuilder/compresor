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

| Tipo | Método | Verificación |
|---|---|---|
| PNG | Refiltra y recomprime los mismos píxeles | Compara píxeles y demás bloques |
| JPEG secuencial | Optimiza las tablas Huffman | Compara coeficientes codificados y metadatos |
| Otros | ZIP (DEFLATE) | Descomprime y compara byte a byte |

Si el resultado no pesa menos o algo falla, se conserva el original.

## Límites

- JPEG progresivo o multi-imagen (MPF) y PNG animado o entrelazado quedan sin cambios.
- PDF, DOCX, video y audio solo se empaquetan en ZIP, y suelen reducirse poco.
- Un PNG ya optimizado con herramientas especializadas puede no reducirse.
- Máximo 200 MB por archivo.

## Estructura

```
src/core/   compresión (sin dependencias de la interfaz)
src/ui/     interfaz
src/worker.ts  procesa sin congelar la página
tests/      pruebas
```

## Publicar

En GitHub: **Settings → Pages → Source: GitHub Actions**. Cada `push` a `main` publica la app.
