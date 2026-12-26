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

Hace falta Node.js. La configuración (`src/app/data/config.json`) no está en el repositorio: se parte de
`src/app/data/config.example.json`.

```bash
npm install
cp src/app/data/config.example.json src/app/data/config.json
echo '<token de lectura de forestexp>' > .crafts-token      # fuera de git; o la variable CRAFTS_TOKEN
npx parcel                         # desarrollo, en http://localhost:1234: landings (/, /es, /pt) y aplicación (/map, /plot/...)
npx parcel build                   # producción, en dist/
```

Las entradas están en `source` de `package.json` (las tres landings y `src/app/index.html`). En desarrollo, `.proxyrc.js` hace
que las rutas de la aplicación sirvan `app/index.html`, como el servidor en producción, y reenvía `/crafts/...` al CRAFTS de
`CRAFTS_DEV_URL` (por defecto `http://localhost:8000`) con el token de `.crafts-token`.

### CRAFTS en el mismo origen

La aplicación pide los datos a `/crafts/apis/forestexp`, en su mismo origen, y es el proxy quien añade el token de CRAFTS:
así el token no llega al navegador y no hay peticiones OPTIONS previas. En producción lo hace nginx con
`deploy/nginx-crafts.conf` (sólo GET de la API forestexp, con límite de peticiones por IP); el fichero explica cómo
instalarlo. Para probar en local contra el CRAFTS de producción: `CRAFTS_DEV_URL=https://crafts.gsic.uva.es npx parcel`.

## Licencia

Apache 2.0 (ver `LICENSE`).
