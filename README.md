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

Un archivo comprimido nunca tiene el hash del original; lo que se conserva es el hash del archivo extraído.
Para comprobarlo en PowerShell: `Get-FileHash archivo`.

Si el resultado no pesa menos o algo falla, se conserva el original.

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
