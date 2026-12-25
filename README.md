# Forest Explorer

Forest Explorer es una aplicación web para explorar los bosques de España: las parcelas y los pies de los Inventarios
Forestales Nacionales, la cartografía forestal y los datos de semanticforest, en un mapa interactivo en español e inglés.
En producción en <https://forestexplorer.gsic.uva.es>.

La versión original, del proyecto Cross-Forest, está en <https://github.com/Cross-Forest/forestexplorer> y ya no evoluciona.

## Versiones

- **2.x** (rama `main`): la versión en producción, sobre la API `forexpNG` de CRAFTS. La 2.2 corresponde a `forexpV22.tgz`.
- **3** (rama `v3`, en desarrollo): la nueva versión, sobre la API `forestexp` de CRAFTS 3 (IFN2, IFN3 e IFN4, MFE25, MCA y MFE50,
  existencias por municipio, clima y DASOLIDAR).

## Puesta en marcha

Hace falta Node.js. La configuración (`src/app/data/config.json`) no está en el repositorio porque lleva las credenciales de
CRAFTS y Firebase: se parte de `src/app/data/config.example.json`.

```bash
npm install
cp src/app/data/config.example.json src/app/data/config.json   # y se rellenan los tokens
npx parcel                         # desarrollo, en http://localhost:1234: landings (/, /es, /pt) y aplicación (/map, /plot/...)
npx parcel build                   # producción, en dist/
```

Las entradas están en `source` de `package.json` (las tres landings y `src/app/index.html`). En desarrollo, `.proxyrc.js` hace
que las rutas de la aplicación sirvan `app/index.html`, como el servidor en producción.

## Licencia

Apache 2.0 (ver `LICENSE`).
