import config from '../data/config.json';
import Mustache from 'mustache';

// dic-26: las trazas de cada petición (red, caché, en vuelo) llenaban la consola (11 MB en una sesión larga, con URL de miles
// de caracteres) y costaban tiempo; sólo salen con localStorage.feDepurar = '1' o con "depurar": true en config.json
const DEPURAR = (() => { try { return config.depurar === true || localStorage.getItem('feDepurar') === '1'; } catch (e) { return false; } })();


/////////////// SOLR

function TextEngine(suggestPath, selectPath) {
	// inicialización de opciones (dic-26: sin Content-Type, que en un GET no pinta nada y obliga a una petición OPTIONS previa)
	const options = {
			method: 'GET',
			headers: {}
		};
			
	// test 
	this.test = async function() {
		// pruebo las sugerencias
		//console.debug(suggestPath);
		const sug = await fetch(suggestPath, options);
		if (sug.ok) { // if HTTP-status is 200-299
			// fue bien, pruebo la selección
			//console.debug(selectPath);
			const sel = await fetch(selectPath, options);
			if (sel.ok)
				return Promise.resolve(true);
			else {
				// logging del error
				const mens = 'SOLR error - url: ' + selectPath
					+ ' - code: ' + sel.status + ' - mens: ' + sel.statusText;
				// rechazo la promesa
				return Promise.reject(mens);				
			}		
		} 
		else {
			// logging del error
			const mens = 'SOLR error - url: ' + suggestPath
				+ ' - code: ' + sug.status + ' - mens: ' + sug.statusText;
			// rechazo la promesa
			return Promise.reject(mens);
		}
	}
	
	// petición sugerencias
	this.getSuggestions = async function(input) {
		// preparo la url de la petición
		// dic-26: codifico la entrada («&», «#», «+», espacios…), que va tal cual en la plantilla ({{{input}}})
		const url = suggestPath + Mustache.render(config.solrConfig.suggestTemplate, {'input': encodeURIComponent(input)} );
		// hago petición
		const datos = await this.getData(url);
		return datos;
	}
	
	// petición documento
	this.getDocument = async function(id) {
		// preparo la url de la petición
		const url = selectPath + Mustache.render(config.solrConfig.selectTemplate, {'id': id} );
		// hago petición
		const datos = await this.getData(url);			
		return datos;
	}
	
	this.getData = async function(url) {
		// hago log de la url
		//console.debug(url);
		// hago la petición
		const response = await fetch(url, options);
		if (response.ok) { // if HTTP-status is 200-299
			// petición exitosa
			const datos = await response.json();
			// devuelvo los datos
			return Promise.resolve(datos);		
		} else  { // logging del error
			const eobj = {
				status: response.status,
				url: url,
				mens: 'SOLR error - url: ' + url
				+ ' - code: ' + response.status + ' - mens: ' + response.statusText
			};
			// rechazo la promesa
			return Promise.reject(eobj);
		}	
	}	
}



/////////////// CRAFTS

// leo el cuerpo de un error de CRAFTS aunque no sea JSON
async function leerError(response) {
	const texto = await response.text().catch(() => '');
	try {
		return JSON.parse(texto);
	} catch (e) {
		return { message: texto || response.statusText };
	}
}

// dic-26: error de una petición cancelada (la actualización del mapa que la pidió quedó obsoleta)
function errorCancelado() {
	return new DOMException('Petición cancelada', 'AbortError');
}
// margen antes de cancelar de verdad una petición que ya nadie espera: la actualización siguiente suele pedir las mismas
// URLs (la mayoría de las celdas siguen en la vista) y se suma a ella en vez de repetirla
const GRACIA_CANCELAR = 1500;

function CraftsAPI(craftsConfig) {
	// dic-26: peticiones en vuelo por URL ({ promesa, control, interesados, temporizador }): dos peticiones iguales a la vez
	// comparten la misma descarga, y sólo se cancela cuando ya no la espera nadie
	const enVuelo = new Map();
	
	//const CACHE_VERSION = 1;
	// dic-26: el nombre de la caché lleva también la fecha de los datos de la API (Last-Modified de su configuración,
	// que CRAFTS calcula con sus ficheros y los de las APIs que compone): al publicar datos nuevos, la caché anterior
	// se borra entera al arrancar (sin Last-Modified, como antes, sólo con versionCode)
	let cacheName = 'forexp-cache-' + config.versionCode;
	// máximo de entradas de la caché: al arrancar se borran las más antiguas (la Cache API las da en orden de guardado)
	const MAX_ENTRADAS = config.maxCacheEntries ?? 20000;
	// ya no purgo la caché
	//const CACHE_LIFE = 604800000; // 7*24*3600*1000 ms, una semana como máximo
	let datacache;
	let cacheurls; // urls a considerar organizada con claves por id
	let cacheindex; // índice organizada con claves por id de cada iri a las urls para que ocupe menos

	// inicialización de opciones
	// dic-26: sin Content-Type (en un GET no pinta nada y obliga a una petición OPTIONS previa), y con Authorization sólo si
	// hay token en la configuración (detrás del proxy del mismo origen, que lo pone él, no lo hay)
	const options = {
			method: 'GET',
			headers: craftsConfig.auth? { 'Authorization': craftsConfig.auth } : {}
		};
			
	// test 
	this.test = async function() {
		// ajusto método
		options.method = 'GET';
		// hago log de la url de prueba
		console.debug(craftsConfig.api);
		const response = await fetch(craftsConfig.api, { ...options, cache: 'no-cache' });
		if (response.ok) {// if HTTP-status is 200-299
			// fecha de los datos de la API (dic-26)
			const fecha = Date.parse(response.headers.get('Last-Modified'));
			if (!isNaN(fecha))
				cacheName += '-' + fecha;
			console.info('Caché de datos: ' + cacheName);
			//await this.initCache(); // aprovecho para inicializar la caché y las urls guardadas
			// abro la caché
			datacache = await caches.open(cacheName);
			return Promise.resolve(true);
		}
		else  {
			// logging del error
			// leo la respuesta del error
			const resperr = await leerError(response);
			const eobj = {
				message: 'CRAFTS error: ' + resperr.message,
				error: {
					url: craftsConfig.api,
					status: response.status,
					statusText: response.statusText			
				}
			};
			// rechazo la promesa
			return Promise.reject(eobj);
		}
	}
	
	// inicializo caché
	this.initCache = async function() {
		if (!datacache)
			datacache = await caches.open(cacheName);
							
		console.time("Indexado caché");
		// extraigo las urls (dic-26: si hay más de MAX_ENTRADAS, las más antiguas se borran y no se indexan)
		const claves = await datacache.keys();
		const sobrantes = claves.length > MAX_ENTRADAS? claves.slice(0, claves.length - MAX_ENTRADAS) : [];
		const urls = claves.slice(sobrantes.length).map(key => key.url);
		// inicializo cacheurls
		cacheurls = {};
		// filtro urls y organizo cacheurls
		for (const elind of config.craftsCacheIndex) {
			// me quedo sólo con las urls que pasan el filtro
			const cfurls = urls.filter(url => url.startsWith(config.craftsConfig.api + elind.pref));
			// organizo en cacheurls
			for (const curl of cfurls) {
				// extraigo el id
				const urlobj = new URL(curl);
				const id = urlobj.searchParams.get('id');
				// guardo
				if (!cacheurls[id])
					cacheurls[id] = [];
				cacheurls[id].push(curl);
			}
		}
		// inicializo el índice
		cacheindex = {};
		let nicurls = 0;
		// preparo el índice
		for (const id in cacheurls) {
			// inicializo id en el índice
			cacheindex[id] = {};
			// indexo cada url
			for (let i=0; i<cacheurls[id].length; i++) {
				const curl = cacheurls[id][i];
				nicurls++;				
				// obtengo el nombre del query parameter para las iris
				let irisqp = config.craftsCacheIndex[0].iris; // valor por defecto
				for (let i=0; i<config.craftsCacheIndex.length; i++) {
					if (curl.startsWith(config.craftsConfig.api + config.craftsCacheIndex[i].pref)) {
						irisqp = config.craftsCacheIndex[i].iris;
						break;
					}
				}				
				// hago el parsing de la url
				const urlobj = new URL(curl);		
				const ns = urlobj.searchParams.get('ns');
				for (const iri of urlobj.searchParams.getAll(irisqp)) {
					if (!ns)
						cacheindex[id][iri] = i; // guardo el índice para que ocupe menos
					else {
						const realiri = ns + iri.split(":")[1];
						cacheindex[id][realiri] = i; // guardo el índice para que ocupe menos
					}
				}		
			}		
		}
		console.info("Caché - #entradas: " + urls.length + " #indexadas: " + nicurls + " #a borrar (las más antiguas): " + sobrantes.length);
		console.timeEnd("Indexado caché");
		// borro las sobrantes poco a poco, sin estorbar
		if (sobrantes.length > 0)
			borrarEntradas(sobrantes);
		
		// borrado cachés antiguas
		caches.keys().then((cacheNames) =>
			Promise.all(
				cacheNames.map((nombre) => {
					if (nombre !== cacheName) {
						console.log("Deleting out of date cache:", nombre);
						return caches.delete(nombre);
					}
				}),
			),
		);
	}
	
	// borrado de entradas de la caché en lotes, cuando el navegador está libre
	async function borrarEntradas(peticiones) {
		const LOTE = 200;
		for (let i = 0; i < peticiones.length; i += LOTE) {
			await new Promise(resolve => (window.requestIdleCallback || setTimeout)(resolve));
			await Promise.all(peticiones.slice(i, i + LOTE).map(p => datacache.delete(p).catch(() => false)));
		}
		console.info("Caché - borradas las " + peticiones.length + " entradas más antiguas");
	}

	this.cacheandoAdhoc = async function(url, obj) {	
		if (!datacache)
			await this.initCache();
		if (DEPURAR) console.debug("cacheando ad hoc: " + url);
		// dic-26: si no cabe (cuota del navegador), sólo aviso
		await datacache.put(url, new Response(JSON.stringify(obj)))
			.catch(err => console.warn('No se pudo guardar en la caché: ' + url.slice(0, 120), err));
	}
	
	this.getCacheUrl = function(id, iri) {
		if (!cacheindex)
			return undefined;
		if (!cacheindex[id])
			return undefined;
		return cacheurls[id][ cacheindex[id][iri] ];
	}
	
	this.getCacheData = async function(url, cachinfo) {
		const cacheresp = await datacache.match(url);
		if (cacheresp) {
			if (DEPURAR) console.debug("cacheado: " + url);
			if (cachinfo)
				cachinfo.urlsCache.push(1);
			const datos = await cacheresp.json();
			return Promise.resolve(datos);
			//return Promise.resolve(datos.data);
		}
		else
			return Promise.reject("No está en la caché");
	}
	
	// lanzo la petición de url a la red (compartida por todos los que la esperen)
	function lanzarPeticion(url, nocachear) {
		const control = new AbortController();
		const ev = { control, interesados: 0, temporizador: null };
		ev.promesa = (async () => {
			const response = await fetch(url, { method: 'GET', headers: options.headers, signal: control.signal });
			if (response.ok) { // if HTTP-status is 200-299
				// si hay caché, guardo la respuesta
				if (!nocachear && datacache)
					datacache.put(url, response.clone()).catch(err => console.warn('No se pudo guardar en la caché: ' + url, err));
				return await response.json();
			}
			// logging del error: leo la respuesta del error
			const resperr = await leerError(response);
			throw {
				message: 'CRAFTS error: ' + resperr.message,
				error: {
					url: url,
					status: response.status,
					statusText: response.statusText
				}
			};
		})();
		// al terminar (bien, mal o cancelada) deja de estar en vuelo
		ev.promesa.finally(() => {
			if (enVuelo.get(url) === ev)
				enVuelo.delete(url);
		}).catch(() => {});
		enVuelo.set(url, ev);
		return ev;
	}
	// dejo de esperar una petición: si ya no la espera nadie, la cancelo pasado GRACIA_CANCELAR (si no se suma otro antes)
	function soltarPeticion(url, ev) {
		ev.interesados--;
		if (ev.interesados <= 0 && !ev.temporizador) {
			ev.temporizador = setTimeout(() => {
				ev.temporizador = null;
				if (ev.interesados <= 0) {
					if (enVuelo.get(url) === ev)
						enVuelo.delete(url);
					ev.control.abort();
				}
			}, GRACIA_CANCELAR);
		}
	}
	// espero una petición en vuelo; con signal, la dejo de esperar (AbortError) en cuanto se cancele
	function esperarPeticion(url, ev, signal) {
		ev.interesados++;
		if (ev.temporizador) {
			clearTimeout(ev.temporizador);
			ev.temporizador = null;
		}
		return new Promise((resolve, reject) => {
			let hecho = false;
			const alCancelar = () => {
				if (hecho) return;
				hecho = true;
				soltarPeticion(url, ev);
				reject(errorCancelado());
			};
			if (signal)
				signal.addEventListener('abort', alCancelar, { once: true });
			ev.promesa.then(datos => {
				if (hecho) return;
				hecho = true;
				ev.interesados--;
				if (signal) signal.removeEventListener('abort', alCancelar);
				resolve(datos);
			}, err => {
				if (hecho) return;
				hecho = true;
				ev.interesados--;
				if (signal) signal.removeEventListener('abort', alCancelar);
				reject(err);
			});
		});
	}

	// petición tipo GET de CRAFTS
	// dic-26: signal (opcional) es la de la actualización del mapa que la pide: al cancelarse, la promesa se rechaza con
	// un AbortError (la descarga sigue si otra actualización la espera)
	this.getData = async function(template, objpars, nocachear, cachinfo, signal) {
		// preparo la url de la petición
		const url = craftsConfig.api + Mustache.render(template, objpars);
		if (signal && signal.aborted)
			throw errorCancelado();
		
		// si ya está en vuelo, me sumo (no está en la caché)
		let ev = enVuelo.get(url);
		// si hay caché, intento recuperarlo
		if (!ev && !nocachear) {
			// inicializo la caché si hiciera falta
			if (!datacache)
				await this.initCache();		
			// pido emparejamiento
			const cacheresp = await datacache.match(url);
			if (cacheresp) {
				if (DEPURAR) console.debug("cacheado: " + url);
				if (cachinfo)
					cachinfo.urlsCache.push(1);
				const datos = await cacheresp.json();
				return Promise.resolve(datos);
				//return Promise.resolve(datos.data);			
			}
			if (signal && signal.aborted)
				throw errorCancelado();
			// pudo salir mientras miraba en la caché
			ev = enVuelo.get(url);
		}
		
		// voy a la red (o me sumo a la petición en vuelo)
		if (!ev) {
			if (DEPURAR) console.debug("red: " + url);
			if (cachinfo)
				cachinfo.urlsRed.push(1);
			ev = lanzarPeticion(url, nocachear);
		}
		else
			if (DEPURAR) console.debug("en vuelo: " + url);
		return esperarPeticion(url, ev, signal);
	}
}

export { CraftsAPI, TextEngine };