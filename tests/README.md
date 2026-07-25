# Pruebas end-to-end

Requieren servir la carpeta y tener Playwright instalado:

```bash
npx http-server -p 8123 -c-1 .      # en otra terminal
npm install playwright
node tests/01-arranque-sin-conexion.mjs
```

En una maquina normal el navegador lo resuelve Playwright solo. Si hace falta
apuntar a un Chromium concreto: `CHROMIUM_PATH=/ruta/al/chrome node tests/...`.

| Prueba | Que verifica |
|---|---|
| `01-arranque-sin-conexion.mjs` | Las 4 paginas cargan sin ninguna peticion a CDN externos, los iconos se convierten a SVG, Public Sans se sirve localmente, y tras registrar el service worker la app sigue abriendo en modo avion. |
