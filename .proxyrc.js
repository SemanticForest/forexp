// Servidor de desarrollo de Parcel (dic-26)
// 1) Las rutas de la aplicación (/map, /plot/...) sirven app/index.html, como hace el servidor en producción; así un solo
//    «npx parcel» sirve las landings (/, /es, /pt) y la aplicación.
// 2) /crafts/... se reenvía a CRAFTS con el token añadido, como hace el proxy (nginx) en producción, para que el token no
//    llegue al navegador. Sólo GET y HEAD, y sólo la API forestexp. Destino: CRAFTS_DEV_URL (por defecto
//    http://localhost:8000); token: el fichero .crafts-token de esta carpeta (fuera de git) o la variable CRAFTS_TOKEN.
//    En config.json, craftsConfig.api es entonces '/crafts/apis/forestexp' y no lleva auth.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const DESTINO = process.env.CRAFTS_DEV_URL || 'http://localhost:8000';
const RUTAS = /^\/apis\/forestexp(\/(query|resource|resources))?$/;
// cabeceras de la petición que se pasan a CRAFTS (ni cookies ni otro Authorization)
const CABECERAS = ['accept', 'accept-encoding', 'accept-language', 'if-none-match', 'if-modified-since', 'cache-control'];

function token() {
	try {
		return fs.readFileSync(path.join(__dirname, '.crafts-token'), 'utf8').trim();
	} catch (err) {
		return (process.env.CRAFTS_TOKEN || '').trim();
	}
}

module.exports = function (app) {
	app.use((req, res, next) => {
		const ruta = req.url.split('?')[0];
		// el servidor de Parcel mira req.originalUrl antes que req.url: hay que cambiar las dos
		if (/^\/(map|plot)(\/|$)/.test(ruta))
			req.url = req.originalUrl = '/app/index.html';
		next();
	});

	app.use('/crafts', (req, res) => {
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			res.writeHead(405, { Allow: 'GET, HEAD' });
			return res.end();
		}
		const url = new URL(req.url, DESTINO);
		if (!RUTAS.test(url.pathname)) {
			res.writeHead(404);
			return res.end();
		}
		const cabeceras = {};
		for (const c of CABECERAS)
			if (req.headers[c] != null)
				cabeceras[c] = req.headers[c];
		const t = token();
		if (t)
			cabeceras.authorization = t.startsWith('Bearer ')? t : 'Bearer ' + t;
		const peticion = (url.protocol === 'https:' ? https : http).request(url, { method: req.method, headers: cabeceras }, respuesta => {
			res.writeHead(respuesta.statusCode, respuesta.headers);
			respuesta.pipe(res);
		});
		peticion.on('error', err => {
			if (!res.headersSent)
				res.writeHead(502, { 'Content-Type': 'text/plain' });
			res.end('Proxy de desarrollo: ' + err.message);
		});
		// si el navegador cancela (actualización obsoleta), cancelo también la petición a CRAFTS
		res.on('close', () => peticion.destroy());
		peticion.end();
	});
};
