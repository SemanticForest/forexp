// Servidor de desarrollo de Parcel (dic-26): las rutas de la aplicación (/map, /plot/...) sirven app/index.html, como
// hace el servidor en producción; así un solo «npx parcel» sirve las landings (/, /es, /pt) y la aplicación
module.exports = function (app) {
	app.use((req, res, next) => {
		const ruta = req.url.split('?')[0];
		// el servidor de Parcel mira req.originalUrl antes que req.url: hay que cambiar las dos
		if (/^\/(map|plot)(\/|$)/.test(ruta))
			req.url = req.originalUrl = '/app/index.html';
		next();
	});
};
