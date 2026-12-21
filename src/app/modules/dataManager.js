import config from '../data/config.json';

import txobj from '../data/taxons.json';
//import wdquery from '../data/wdquery.json';

import { parse } from 'wkt';
import { saveAs } from 'file-saver';

import { Datos, Crafts, Sesion } from '../main.js';
import { lista, val, numIfn, geomToGeoJSON, getCapaMapa, getMapaTesela, normalizarTesela, normalizarInfoSpeciesProvincia, normalizarFichaParcela } from './forestexp.js';
import { pintarTeselas } from './patches.js';
import { pintarParcelas } from './plots.js';
import { pintarArboles } from './trees.js';
import { getAllSubclasses } from './util.js';
import { getCeldaBounds, getCeldaGridMatrix } from './grid.js';

const MAX_HILOS = 8; // número máximo de peticiones a la red o a la Cache API

/////////
// UTILES
function descomponerCraftsResources(id, uris) {
	// array a devolver con la descomposición
	let devolver = [];
	// array de huérfanos (para combinar)
	let huerfanos = [];

	// organizo las uris por sus namespaces
	let nsuris = {};
	// analizo cada uri y la meto por su namespace
	for (let uri of uris) {
		// si no es un string me salgo
		if (typeof uri != "string")
			continue;	
		// obtengo namespace
		const indfin = Math.max( uri.lastIndexOf('/'), uri.lastIndexOf('#') );
		const ns = uri.substring(0, indfin + 1);
		// guardo
		if (nsuris[ns] == undefined)
			nsuris[ns] = [];
		nsuris[ns].push(uri);
	}
	
	// analizo cada namespace encontrado
	const nss = Object.keys(nsuris);
	for (let i=0; i<nss.length; i++) {
		// obtengo el namespace y sus uris
		const mins = nss[i];
		const misuris = nsuris[mins];
		// preparo lotes de 200
		const lote = 200;
		for (let ind=0; misuris.length > ind*lote; ind++) {
			const begin = ind*lote;
			const end = misuris.length > (ind + 1)*lote? (ind + 1)*lote : misuris.length;
			// si este lote es inferior a 10, los meto en huérfanos
			if (end - begin < 10) 
				huerfanos = huerfanos.concat( misuris.slice( begin, end ) );
			else {
				// creo un objeto para este lote
				let obj = {};
				obj.id = id;
				obj.ns = mins;
				obj.nspref = 'p'; // arbitrario
				obj.iris = [];
				// meto cada iri con prefijo en el lote
				for (let j=begin; j<end; j++) {
					const uri = misuris[j];
					const prefuri = 'p:' + uri.substring(mins.length);
					obj.iris.push(prefuri);				
				}
				// y guardo el objeto en devolver
				devolver.push(obj);
			}
		}
	}
	
	// proceso los huérfanos en lotes de 40
	const lote = 40;
	for (let ind=0; huerfanos.length > ind*lote; ind++) {
		const begin = ind*lote;
		const end = huerfanos.length > (ind + 1)*lote? (ind + 1)*lote : huerfanos.length;
		// creo un objeto para este lote
		let obj = {};
		obj.id = id;
		obj.iris = huerfanos.slice( begin, end );
		// y guardo el objeto en devolver
		devolver.push(obj);
	}
		
	// devuelvo la descomposición
	return devolver;
}
// extraigo un objeto con el mapeo de urls cacheadas a iris de un id determinado
function getCachedObjectMapping(id, iris) {
	// inicializo las cosas a retornar
	const objcache = {}; // el objeto de resultados: url cacheada a array de iris
	const pendingiris = [];  // las iris no cacheadas
	for (const iri of iris) {
		const curl = Crafts.getCacheUrl(id, iri);
		if (!curl) // no se encontró
			pendingiris.push(iri); 
		else { // la guardo con la url de la caché
			if (!objcache[curl])
				objcache[curl] = [];
			objcache[curl].push(iri);
		}
	}
	return [objcache, pendingiris];
}
// cacheando ad hoc
function cacheandoAdhoc(id, objcachear) {
	// extraigo uris
	const uris = Object.keys(objcachear);
	if (uris.length == 0)
		return; // nada que guardar
	// organizo las uris por sus namespaces
	let nsuris = {};
	// analizo cada uri y la meto por su namespace
	for (let i=0; i<uris.length; i++) {
		const uri = uris[i];
		// obtengo namespace
		const indfin = Math.max( uri.lastIndexOf('/'), uri.lastIndexOf('#') );
		const ns = uri.substring(0, indfin + 1);
		// guardo
		if (!nsuris[ns])
			nsuris[ns] = [];
		nsuris[ns].push(uri);
	}
	
	// analizo cada namespace encontrado
	const nss = Object.keys(nsuris);
	for (let i=0; i<nss.length; i++) {
		// obtengo el namespace y sus uris
		const mins = nss[i];
		const misuris = nsuris[mins];
		
		// sin lotes
		// preparo la url y el objeto a guardar
		let url = config.craftsConfig.api + "/object?id=" + id;
		const objguardar = {};
		for (let uri of misuris) {
			url += '&i=p:' + uri.substring(mins.length);
			objguardar[uri] = objcachear[uri];
		}
		// completo la url
		url += "&ns=" + mins + "&nspref=i";			
		// guardo en la caché
		Crafts.cacheandoAdhoc(url, objguardar);
	}
}
// util para usos y taxones
function initClass(objbase, cluri) {
	if (!objbase[cluri]) {
		objbase[cluri] = {
			"uri": cluri, 
			"subclasses": [], 
			"superclasses": []
		};
	}
}

//////////////////////////////////////
// INICIALIZACIONES PROVEEDOR DE DATOS
// obtengo todos los usos para las teselas
async function getUsesInfo() {
	// miro si están los usos en la caché
	const usosurl = config.craftsConfig.api + "/object?id=misusos";
	await Crafts.getCacheData(usosurl).then(data => {
		// guardo
		Datos.usos = data;
    })
    .catch(async error => {
  		console.debug("No están los usos en la caché...");

  		// usos alineados con ILU con sus etiquetas, especies y uso ILU de cabecera (NO CACHEABLE)
  		const datosUsos = await Crafts.getData(config.craftsConfig.queryNopars, { queryName: "uses" }, true);
  		for (const row of datosUsos.results.bindings) {
  			const uuri = val(row, 'use');
  			initClass(Datos.usos, uuri);
  			const uso = Datos.usos[uuri];
  			uso.label = {};
  			if (val(row, 'labelEs'))
  				uso.label.es = val(row, 'labelEs');
  			if (val(row, 'labelEn'))
  				uso.label.en = val(row, 'labelEn');
  			if (val(row, 'scheme'))
  				uso.scheme = val(row, 'scheme');
  			if (val(row, 'top'))
  				uso.top = val(row, 'top');
  			// especies (algunos usos del COS2018): puede haber una fila por especie
  			if (val(row, 'species')) {
  				uso.species = uso.species || [];
  				if (!uso.species.includes(val(row, 'species')))
  					uso.species.push(val(row, 'species'));
  			}
  		}

		// jerarquía de usos a partir del padre de cada uso (cada uso tiene un único padre, hasta los cinco de ILU)
		for (let row of datosUsos.results.bindings) {
			const supuri = val(row, 'parent');
			const suburi = val(row, 'use');
			if (!supuri)
				continue;
			// inicializo clases
			initClass(Datos.usos, supuri);
			initClass(Datos.usos, suburi);
			// guardo subclase (sin repetir)
			if (!Datos.usos[supuri].subclasses.includes(suburi))
				Datos.usos[supuri].subclasses.push(suburi);
			// guardo superclase (sin repetir)
			if (!Datos.usos[suburi].superclasses.includes(supuri))
				Datos.usos[suburi].superclasses.push(supuri);
		}
		// obtengo usos expandidos
		let evuuris = Object.keys(Datos.usos);
		while(evuuris.length > 0) {
			let newevuuris = [];
			for (let uuri of evuuris) {
				// recupero uso
				const uso = Datos.usos[uuri];
				// obtengo la uri de cualquier subuso sin expandir
				const algsubuuri = uso.subclasses.find(subuuri => Datos.usos[subuuri].expuris === undefined);
				// si no está definida, puedo hacer la expansión de uris
				if (algsubuuri == undefined) {
					// inicializo con la uri del propio uso
					uso.expuris = [uuri];
					// y ahora incluimos las de la subclases
					for (let subuuri of uso.subclasses)
						uso.expuris = [...new Set([...uso.expuris, ...Datos.usos[subuuri].expuris])];
				}
				else // hay que esperar a la siguiente iteración
					newevuuris.push(uuri);
			}
			// evito un bucle infinito si hubiera un ciclo
			if (newevuuris.length == evuuris.length) {
				console.error("Ciclo en la jerarquía de usos: " + newevuuris.join(", "));
				break;
			}
			// actualizo lista de tipos a evaluar
			evuuris = newevuuris;
		}

		// guardo en la caché
		Crafts.cacheandoAdhoc(usosurl, Datos.usos);
    });
}


// obtengo los códigos de los inventarios y mapas (etiquetas de las IRIs de las fichas)
async function getCodesInfo() {
	const codurl = config.craftsConfig.api + "/object?id=miscodigos";
	await Crafts.getCacheData(codurl).then(data => {
		Datos.codigos = data;
	})
	.catch(async error => {
		console.debug("No están los códigos en la caché...");
		const datos = await Crafts.getData(config.craftsConfig.queryNopars, { queryName: "codes" }, true);
		Datos.codigos = {};
		for (const row of datos.results.bindings) {
			const iri = val(row, 'iri');
			const cod = { label: {} };
			if (val(row, 'labelEs'))
				cod.label.es = val(row, 'labelEs');
			if (val(row, 'labelEn'))
				cod.label.en = val(row, 'labelEn');
			if (val(row, 'code'))
				cod.code = val(row, 'code');
			if (val(row, 'scheme'))
				cod.scheme = val(row, 'scheme');
			Datos.codigos[iri] = cod;
		}
		Crafts.cacheandoAdhoc(codurl, Datos.codigos);
	});
}


// info de todos los taxones
async function getTaxonsInfo() {
	// miro si están los taxones en la caché
	const txurl = config.craftsConfig.api + "/object?id=mistaxones";
	await Crafts.getCacheData(txurl).then(data => {
		// guardo 
		Datos.taxones = data;		
    })
    .catch(async error => {
  		console.debug("No están los taxones en la caché...");
  		
  		// 13/5/2026 debido al problema con Wikidata, leo directamente del fichero
		//console.time("Carga taxones de fichero");
		Datos.taxones = txobj;
		// guardo en la caché
		Crafts.cacheandoAdhoc(txurl, Datos.taxones);
		//console.timeEnd("Carga taxones de fichero");
		
		
  		/*
  		// procesamiento anterior para extraer los datos de los endpoints
  		// obtengo info de subclases de los taxones a partir de plantae
		// preparo objeto para la petición a CRAFTS de pares de superclase-subclase a partir de config.txPlantae
		const qobj = { 'ancestor': config.txPlantae };
		const datos = await Crafts.getData(config.craftsConfig.querySubclasses, qobj, true); // (NO CACHEABLE)
		// fue todo bien, inicializo clase de plantae
		initClass(Datos.taxones, config.txPlantae);
		// analizo cada fila de los resultados
		for (let row of datos.results.bindings) {
			// obtengo datos
			const supuri = row.sup.value;
			const suburi = row.sub.value;
			// inicializo clases
			initClass(Datos.taxones, supuri);
			initClass(Datos.taxones, suburi);
			// guardo subclase
			Datos.taxones[supuri].subclasses.push(suburi);
			// guardo superclase
			Datos.taxones[suburi].superclasses.push(supuri);
		}
		// obtengo taxones expandidos
		let evsuris = Object.keys(Datos.taxones);
		while(evsuris.length > 0) {
			let newevsuris = [];
			for (let suri of evsuris) {
				// recupero taxon
				const taxon = Datos.taxones[suri];
				// obtengo la uri de cualquier subespecie sin expandir
				const algsubsuri = taxon.subclasses.find(subsuri => Datos.taxones[subsuri].expuris === undefined);
				// si no está definida, puedo hacer la expansión de uris
				if (algsubsuri == undefined) {
					// inicializo con la uri de la propia taxon
					taxon.expuris = [suri];
					// y ahora incluimos las de la subclases
					for (let subsuri of taxon.subclasses)
						taxon.expuris = [...new Set([...taxon.expuris, ...Datos.taxones[subsuri].expuris])];
				}
				else // hay que esperar a la siguiente iteración
					newevsuris.push(suri);
			}
			// actualizo lista de tipos a evaluar
			evsuris = newevsuris;
		}
		// obtengo taxones expandidos superiores
		evsuris = Object.keys(Datos.taxones);
		while(evsuris.length > 0) {
			let newevsuris = [];
			for (let suri of evsuris) {
				// recupero taxon
				const taxon = Datos.taxones[suri];
				// obtengo la uri de cualquier supertaxon sin expandir
				const algsupersuri = taxon.superclasses.find(supersuri => Datos.taxones[supersuri].superexpuris === undefined);
				// si no está definida, puedo hacer la expansión de uris
				if (algsupersuri == undefined) {
					// inicializo con la uri de la propia taxon
					taxon.superexpuris = [suri];
					// y ahora incluimos las de la superclases
					for (let supersuri of taxon.superclasses)
						taxon.superexpuris = [...new Set([...taxon.superexpuris, ...Datos.taxones[supersuri].superexpuris])];
				}
				else // hay que esperar a la siguiente iteración
					newevsuris.push(suri);
			}			
			// actualizo lista de tipos a evaluar
			evsuris = newevsuris;
		}
	
		// obtengo el número de individuos directos de cada especie
		const suris = Object.keys(Datos.taxones); 
		// inicializo a 0 el número de individuos por cada versión de inventario
		for (let suri of suris) {
			Datos.taxones[ suri ].indivs = {};
			for (let ifn of config.ifnVersions) 
				Datos.taxones[suri].indivs[ifn] = { 'count': 0 };		
		}
	
		// extraigo el número de individuos directos de cada taxón con queryCountTreesPerTaxon (para los diferentes ifn)
		for (let ifn of config.ifnVersions) {		
			// preparo objeto para la petición a CRAFTS con la versión del ifn
			const qobj = { 'ifn': ifn };
			const datos = await Crafts.getData(config.craftsConfig.queryCountTreesPerTaxon, qobj, true); // (NO CACHEABLE)	
			// analizo fila a fila
			for (let row of datos.results.bindings) {
				// obtengo datos
				const cluri = row.tx.value;
				const count = Number(row.ntrees.value);
				// guardo sólo si existe
				if (Datos.taxones[cluri] != undefined && Datos.taxones[cluri].indivs[ifn] != undefined)
					Datos.taxones[cluri].indivs[ifn].count = count;
			}
		}
		// calculo suma de todos los individuos por edición del ifn (incluyo los de las subclases)
		for (let suri of suris) {
			for (let ifn of config.ifnVersions) {
				let nindivs = Datos.taxones[suri].indivs[ifn].count; // los directos
				// sumo los individuos de las subclases
				const suburis = getAllSubclasses(suri, Datos.taxones);
				for (let suburi of suburis)
					nindivs += Datos.taxones[suburi].indivs[ifn].count;
				// guardo la suma de todos
				Datos.taxones[suri].indivs[ifn].countALL = nindivs;
			}
		}
	
		// ahora obtengo la información de cada taxón
		// para los taxones pendientes hago la llamada a CRAFTS
		// pero no hago las peticiones en paralelo para no inundar a Wikidata
	
		// pido descomponer en objetos para la llamada resources de CRAFTS	
		const objrs = descomponerCraftsResources('Species', suris);
		// ya tengo los objetos a pedir, lanzo las peticiones en secuencia a CRAFTS
		for (const objr of objrs) {
			// hago la llamada a CRAFTS	y espero resultados (NO CACHEABLE)	
			let datos = await Crafts.getData(config.craftsConfig.resourcesTemplate, objr, true);
			// convierto en array si es necesario
			if (!Array.isArray(datos))
				datos = [ datos ];
			// actualizo taxon a taxon
			for (let dato of datos)
				Object.assign(Datos.taxones[dato.iri], dato);
		}
		
		
		
  		// 13/5/2026 	NUEVA EXTRACCIÓN DEBIDO A LOS PROBLEMAS CON WIKIDATA
  		
		// extracción de las IRIs de Wikidata, ahora trabajaremos con ellas
		//const wds = [...new Set(
		//	Object.values(Datos.taxones).map(item => item.wikidata)
		//)];
		//const blobwds =  new Blob([JSON.stringify(wds, null, 2)], {type: "text/plain;charset=utf-8"});
		//saveAs(blobwds, "wds.json");
		
		// preparo un objeto con las entidades de Wikidata
		const wikients = {};
		// inicialización de opciones
		const options = {
			method: 'GET',
			headers: { 'Content-Type': 'application/json' }
		};
		// trabajo con la consulta
		// tarda bastante porque las peticiones se hacen en secuencia 
		// (no importa porque sólo lo haremos una vez para preparar el fichero)
		for (const binding of wdquery.results.bindings) {
			//console.log(binding.tx.value);			
			const tx = binding.tx.value;
			const txobj = {
				wikipedia : { "en" : binding.wikipediaEN.value },
				images : []
			};
			if (binding.wikipediaES)
				txobj.wikipedia.es = binding.wikipediaES.value;
			if (binding.wikispecies)
				txobj.wikispecies = binding.wikispecies.value;
			if (binding.gbif)
				txobj.gbif = binding.gbif.value;
			// aquí extraigo los datos de la API de wikimedia
			// inglés
			const titen = txobj.wikipedia.en.slice(txobj.wikipedia.en.lastIndexOf("/") + 1);
			const respen = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + titen, options);
			if (respen.ok) {
				const datos = await respen.json();
				if (datos.thumbnail)
					txobj.images.push(datos.thumbnail.source);
				if (datos.extract)
					txobj.extract = { "en" : datos.extract };
			}
			// español
			if (txobj.wikipedia.es) {		
				const tites = txobj.wikipedia.es.slice(txobj.wikipedia.es.lastIndexOf("/") + 1);
				const respes = await fetch("https://es.wikipedia.org/api/rest_v1/page/summary/" + tites, options);
				if (respes.ok) {
					const datos = await respes.json();
					if (datos.thumbnail) {
						// guardo la imagen si no está repetida
						if (txobj.images.length == 0 || txobj.images[0] !== datos.thumbnail.source)
							txobj.images.push(datos.thumbnail.source);
					}
					if (datos.extract) {
						if (!txobj.extract)
							txobj.extract = {};		
						txobj.extract.es = datos.extract;
					}
				}
			}	
			// guardo
			wikients[tx] = txobj;
		}
		//console.log(wikients);
			
		// consolido los resultados
		for (const tx in Datos.taxones) {
			const wdiri = Datos.taxones[tx].wikidata;		
			if (wdiri !== undefined && wikients[wdiri] !== undefined)
				Object.assign(Datos.taxones[tx], wikients[wdiri]);
		}
		
		// guardo los taxones
		const blobtx =  new Blob([JSON.stringify(Datos.taxones, null, 2)], {type: "text/plain;charset=utf-8"});
		saveAs(blobtx, "taxons.json");		
		
		// guardo en la caché		
		//Crafts.cacheandoAdhoc(txurl, Datos.taxones);
		*/
    });	
}
 

// obtengo los datos de provincias
async function getProvincesInfo() {
	// miro si están las provincias en la caché
	const provurl = config.craftsConfig.api + "/object?id=misprovs";
	await Crafts.getCacheData(provurl).then(data => {
		// guardo
		Datos.provs = data;
    })
    .catch(async error => {
  		console.debug("No están las provincias en la caché...");

		// 1) regiones NUTS3 de Portugal continental, con su geometría (COS2018 en forestexp)
		let nuts3 = [];
		const datos = await Crafts.getData(config.craftsConfig.queryNopars,
			{ queryName: "nuts3Portugal" }, true); // no la cacheo
		for (let row of datos.results.bindings) {
			const prov = {
				iri: val(row, 'nuts3'),
				label: val(row, 'name'),
				isPortuguese: true,
				geometry: geomToGeoJSON(val(row, 'geom'))
			};
			Datos.provs[prov.iri] = prov;
			nuts3.push(prov.iri);
		}

		// 2) provincias base de España (con sus provincias en cada inventario) y sus geometrías
		const prbase = [];
		const datos2 = await Crafts.getData(config.craftsConfig.queryNopars,
			{ queryName: "provinces" }, true); // no la cacheo
		for (const row of datos2.results.bindings) {
			const prov = {
				iri: val(row, 'province'),
				label: val(row, 'name'),
				adminCode: val(row, 'adminCode'),
				autonomyName: val(row, 'autonomyName'),
				west: Number(val(row, 'west')),
				east: Number(val(row, 'east')),
				south: Number(val(row, 'south')),
				north: Number(val(row, 'north'))
			};
			// provincia de cada inventario
			for (const ifn of config.ifnVersions) {
				const priri = val(row, 'provinceIfn' + numIfn(ifn));
				if (priri)
					prov[ifn] = { iri: priri };
			}
			Datos.provs[prov.iri] = prov;
			prbase.push(prov.iri);
		}
		const datos3 = await Crafts.getData(config.craftsConfig.queryProvinceGeometries,
			{ level: config.provinceGeometryLevel }, true); // no la cacheo
		for (const row of datos3.results.bindings) {
			const prov = Datos.provs[val(row, 'province')];
			if (prov)
				prov.geometry = geomToGeoJSON(val(row, 'geom'));
		}

		// 3) datos de las regiones NUTS3 de Portugal y de las provincias de cada inventario

		// inicializo las promesas
		let promesas = [];

		// NUTS3

		// existencias del IFN6 de Portugal por formación dominante (elemento NUTS3Portugal)
		const objrs = descomponerCraftsResources('NUTS3Portugal', nuts3);
		// ya tengo los objetos a pedir, lanzo las peticiones en paralelo a CRAFTS
		for (let objr of objrs) {
			// creo una promesa para cada petición
			promesas.push( new Promise(async function(resolve, reject) {
				try {
					// hago la llamada a CRAFTS	y espero resultados (NO CACHEABLE)
					let datos = await Crafts.getData(config.craftsConfig.resourcesTemplate, objr, true);
					// actualizo nuts3 a nuts3
					for (let dato of lista(datos)) {
						if (Datos.provs[dato.iri] && dato.infoSpecies)
							Datos.provs[dato.iri].infoSpecies = normalizarInfoSpeciesProvincia(dato.infoSpecies);
					}
					// resuelvo la promesa
					resolve(true);
				} catch(err) {
					reject(err);
				}
			}) );
		}

		// provincias de cada inventario (ProvinceIfn2, ProvinceIfn3, ProvinceIfn4)
		for (const ifn of config.ifnVersions) {
			// IRI de la provincia del inventario -> provincia base
			const deInventario = {};
			for (const pruri of prbase) {
				if (Datos.provs[pruri][ifn])
					deInventario[Datos.provs[pruri][ifn].iri] = pruri;
			}
			const objrs2 = descomponerCraftsResources('ProvinceIfn' + numIfn(ifn), Object.keys(deInventario));
			for (const objr of objrs2) {
				promesas.push( new Promise(async function(resolve, reject) {
					try {
						// hago la llamada a CRAFTS y espero resultados (NO CACHEABLE)
						const datos = await Crafts.getData(config.craftsConfig.resourcesTemplate, objr, true);
						for (const dato of lista(datos)) {
							const pruri = dato.baseProvince || deInventario[dato.iri];
							const prifn = Datos.provs[pruri] ? Datos.provs[pruri][ifn] : undefined;
							if (!prifn)
								continue;
							if (dato.infoSpecies)
								prifn.infoSpecies = normalizarInfoSpeciesProvincia(dato.infoSpecies);
							if (dato.begins)
								prifn.begins = dato.begins;
							if (dato.ends)
								prifn.ends = dato.ends;
							if (dato.numberPlots != null)
								prifn.nallplots = dato.numberPlots;
							// superficie forestal total (en el IFN4 no está por especie)
							if (dato.forestSurfaceHa != null)
								prifn.forestSurfaceTotal = dato.forestSurfaceHa;
						}
						resolve(true);
					} catch(err) {
						reject(err);
					}
				}) );
			}
		}

		// espero a que terminen todas las promesas
		await Promise.all(promesas);

		// 4) número de parcelas por provincia base y taxón en cada inventario
		const txuris = Object.keys(Datos.taxones);
		for (let ifn of config.ifnVersions) {
			for (let pruri of prbase) {
				const prov = Datos.provs[pruri];
				if (prov[ifn]) {
					prov[ifn].nplots = {};
					for (let txuri of txuris)
						prov[ifn].nplots[txuri] = 0;
				}
			}
		}
		const objifns = {};
		for (const ifn of config.ifnVersions)
			objifns[ifn] = true;
		// hago la llamada a CRAFTS y espero resultados (NO CACHEABLE)
		const datos4 = await Crafts.getData(config.craftsConfig.queryCountPlotsPerTaxonProv, objifns, true);
		for (const row of datos4.results.bindings) {
			const prov = Datos.provs[val(row, 'province')];
			const ifn = val(row, 'source');
			if (prov && prov[ifn] && prov[ifn].nplots)
				prov[ifn].nplots[val(row, 'taxon')] = Number(val(row, 'numberPlots'));
		}

		// guardo en la caché
		Crafts.cacheandoAdhoc(provurl, Datos.provs);
  	});
}


//////////
// PATCHES
//////////
// función clave para obtener los candidatos para cachear datos de teselas
// (las etiquetas de las celdas llevan el mapa: z7_x10_y20_mfe50)
function getCeldasTeselasCandidatas(arriba, ocgm, cz, mapa) {
	// extraigo las capas del mapa y del COS2018 (que va en las mismas celdas): el rango de zooms con las mismas capas
	const capas = [getCapaMapa(mapa, cz), getCapaMapa(config.mapaPortugal, cz)].filter(c => c);
	// en las capas con "areamin" no permito cachear hacia arriba
	// (de otra manera aberraciones por cambio área mínima)
	const zini = capas.some(c => c.areamin)? cz : Math.max(...capas.map(c => c.zmin));
	// hacia abajo preinicializo al zoom máximo
	let zfin = Math.min(...capas.map(c => c.zmax));
	// sólo permito un máximo de 3 niveles para evitar explosión
	if (zfin > cz + 3)
		zfin = cz +3;
	// obtengo candidatos sin incluir el zoom cz
	let objc = {};
	for (let z=zini; z<=zfin; z++) {
		// aquí es donde miro si es hacia arriba o hacia abajo
		if ( (arriba && z < cz) || (!arriba && z > cz) ) {
			if (ocgm[z]) { // sólo procedo si existe el nivel correspondiente de zoom
				objc[z] = []; // un array por nivel de zoom
				for (let x=ocgm[z].cellW; x<=ocgm[z].cellE; x++) {
					for (let y=ocgm[z].cellS; y<=ocgm[z].cellN; y++) {
						const et = 'z' + z + '_x' + x + '_y' + y + '_' + mapa;
						objc[z].push(et); // le enchufo la etiqueta
					}
				}
			}
		}
	}
	return objc;
}
// área mínima de las teselas (m2) en las capas con "areamin" (las de los zooms más bajos)
function getAreaMinCelda(zoom) {
	const potencia = Math.pow(4, zoom - 6); // debe ser entre 4 (2D) en vez de 2 (1D)
	return config.minAreaStep6 / potencia;
}
// consultas de una celda: la del mapa español y, si la celda toca Portugal, la del COS2018
function getQueriesCeldaTeselas(cellX, cellY, zoom, mapa) {
	const bounds = getCeldaBounds(cellX, cellY, zoom);
	const qobjs = [];
	for (const m of [mapa, config.mapaPortugal]) {
		if (!m || !config.mapas[m])
			continue;
		const cfg = config.mapas[m];
		// la consulta de Portugal sólo si la celda toca su zona
		if (cfg.zona && !L.latLngBounds(cfg.zona).intersects(bounds))
			continue;
		const capa = getCapaMapa(m, zoom);
		if (!capa)
			continue;
		const qobj = {
			"query": cfg.query,
			"layer": capa.layer,
			"latSouth": bounds.getSouth(),
			"latNorth": bounds.getNorth(),
			"lngWest": bounds.getWest(),
			"lngEast": bounds.getEast(),
			"limit": 10000
		};
		if (capa.areamin)
			qobj.minAreaHa = getAreaMinCelda(zoom) / 10000;
		qobjs.push({ mapa: m, capa: capa.layer, qobj: qobj });
	}
	return qobjs;
}
async function discoverPatchesInCell(objcell, sesion) {
	// área mínima por si tengo que inferir de las celdas de zooms más altos
	const capaCelda = getCapaMapa(objcell.mapa, objcell.zoom);
	const areamin = capaCelda && capaCelda.areamin? getAreaMinCelda(objcell.zoom) : null;

	// preinicializo la celda si no existe
	if (!Datos.celdasTeselas[objcell.et])
		Datos.celdasTeselas[objcell.et] = { "pending": true };

	// OBTENGO CANDIDATOS PARA EL CACHEO
	// obtengo matriz de grids para esta celda (pero sólo para los zooms usados)
	const ocgm = getCeldaGridMatrix(objcell.cellX, objcell.cellY, objcell.zoom, sesion.zoomUsados);
	// aquí tengo las celdas candidatas por nivel de zoom (generales y específicas, incluyendo la etiqueta de mycell)
	const candgen = getCeldasTeselasCandidatas(true, ocgm, objcell.zoom, objcell.mapa);
	const candesp = getCeldasTeselasCandidatas(false, ocgm, objcell.zoom, objcell.mapa);

	// compruebo si hay que obtener las teselas de la celda
	if (Datos.celdasTeselas[objcell.et].pending) {
		// obtengo las teselas de la celda
		// inicializo turis como un objeto para guardar las teselas recuperadas
		let turis = {};

		// si la celda no está en una zona válida (Iberia o Canarias) me ahorro las consultas
		let valida = false;
		const celdabounds = getCeldaBounds(objcell.cellX, objcell.cellY, objcell.zoom);
		for (let zona of config.zonasValidas) {
			const zonabounds = L.latLngBounds(zona);
			if (zonabounds.intersects( celdabounds ) )
				valida = true;
		}
		if (valida) {
			// intento cachear datos
			let bingo = false;
			// para el cacheo tengo en cuenta si es la CAPA LOWRES
			// 1) posible inferencia: tengo los datos de la celda del nivel superior (no posible en LOWRES)
			// (en la llamada a getCeldasTeselasCandidatas ya se tiene en cuenta que en LOWRES no se puede cachear de arriba)
			for (const z in candgen) {
				if (!bingo) {
					bingo = true; // inicializo para este bucle
					for (const et of candgen[z]) { // necesito todas las celdas de z
						if (!Datos.celdasTeselas[et] || Datos.celdasTeselas[et].pending) {
							bingo = false;
							break; // rompo bucle
						}
					}
					// guardo datos en caso de bingo
					if (bingo) {
						for (const et of candgen[z]) { // necesito todas las celdas de z
							for (let turi of Datos.celdasTeselas[et]) {
								// sólo incluyo las teselas contenidas en la celda
								const tev = Datos.teselas[turi];
								if (celdabounds.getWest() <= tev.east && celdabounds.getEast() >= tev.west
										&& celdabounds.getNorth() >= tev.south && celdabounds.getSouth() <= tev.north)
									turis[turi] = true;
							}
						}
					}
				}
			}
			// 2) posible inferencia: tengo todos los datos de las celdas específicas
			if (!bingo) {
				for (const z in candesp) {
					if (!bingo) {
						bingo = true; // inicializo para este bucle
						for (const et of candesp[z]) { // necesito todas las celdas de z
							if (!Datos.celdasTeselas[et] || Datos.celdasTeselas[et].pending) {
								bingo = false;
								break; // rompo bucle
							}
						}
						// guardo datos en caso de bingo
						if (bingo) {
							for (const et of candesp[z]) { // necesito todas las celdas de z
								for (let turi of Datos.celdasTeselas[et]) {
									// sólo las que superen el área mínima de tenerlo
									if (!areamin || Datos.teselas[turi].area >= areamin)
										turis[turi] = true;
								}
							}
						}
					}
				}
			}

			// no hubo suerte, obtengo las teselas de la celda (mapa español y, en su caso, Portugal)
			if (!bingo) {
				for (const { mapa, capa, qobj } of getQueriesCeldaTeselas(objcell.cellX, objcell.cellY, objcell.zoom, objcell.mapa)) {
					let indpag = 0;
					let maspags = false;
					do {
						// ajuste offset
						qobj.offset = indpag * qobj.limit;

						// hago la llamada a CRAFTS	y espero resultados (cacheable)
						const datos = await Crafts.getData(config.craftsConfig.queryPatchesinbox, qobj,
							false, sesion.infoTeselas);

						// proceso los resultados (válido incluso con 0 resultados)
						for (let row of datos.results.bindings) {
							if (!row.patch || row.patch.type !== "uri")
								continue;
							const turi = row.patch.value;
							// sólo las teselas del mapa de la consulta (por si acaso)
							if (!turi.startsWith(config.mapas[mapa].prefix))
								continue;
							// inicializo la tesela si no estaba antes
							if (!Datos.teselas[turi]) {
								Datos.teselas[turi] = {
									'iri': turi,
									'mapa': mapa,
									'west': Number(val(row, 'west')),
									'east': Number(val(row, 'east')),
									'north': Number(val(row, 'north')),
									'south': Number(val(row, 'south')),
									// área en m2 (forestexp la da en ha)
									'area': 10000 * Number(val(row, 'areaHa')),
									'pending': true // marco que está pendiente recuperar sus datos
								};
							}
							// geometría de la capa (en la consulta, una por capa, pues L0 y L1 comparten IRI, y L2 y L3)
							if (val(row, 'geom')) {
								const tesela = Datos.teselas[turi];
								tesela.geometries = tesela.geometries || {};
								if (!tesela.geometries[capa])
									tesela.geometries[capa] = geomToGeoJSON(val(row, 'geom'));
							}
							// guardo la uri de la tesela
							turis[turi] = true; // si turi estuviera repetida se sobre-escribiría
						}

						// detecto si hay más páginas
						maspags = !(datos.results.bindings.length < qobj.limit);
						// incremento el índice
						indpag++;
					} while(maspags);
				}
			}
		}

		// guardo turis en mi celda
		Datos.celdasTeselas[objcell.et] = Object.keys(turis); // aquí me quedo sólo con las claves
	}

	// actualizo progreso
	if (sesion.progreso && objcell.idtimeout == sesion.idTimeoutActualizar) {
		sesion.infoTeselas.celdasMediadas.push(1);
		sesion.progreso(true, sesion);
	}

	// fue todo bien, resuelvo la promesa
	return Promise.resolve();
}
// marco si una tesela es forestal (para no recalcular colores y popups del resto al filtrar por taxón)
function marcarTeselaForestal(tesela) {
	if (tesela.soilUse && Datos.usos[config.forestuse]) {
		const tesusos = lista(tesela.soilUse);
		tesela.forestal = Datos.usos[config.forestuse].expuris.filter(uuri => tesusos.includes(uuri)).length > 0;
	}
}
// copia de la tesela para la caché ad hoc (sin las geometrías de los mapas españoles, que vienen en patchesInBox)
function teselaParaCache(tesela) {
	const { geometries, ...resto } = tesela;
	return resto;
}
async function processPatches(idtimeout, objcells, dpcpromises, sesion) {
	// espero a que terminen las promesas de discoverPatchesInCell
	await Promise.all(dpcpromises);

	if (idtimeout != sesion.idTimeoutActualizar)
		return;

	// obtengo las uris de todas las teselas, sin repetir (una tesela puede estar en varias celdas)
	const allturis = [...new Set(objcells.flatMap(objcell => Datos.celdasTeselas[objcell.et] || []))];

	// obtengo las teselas listas y las que no tengo datos
	const { readyturis, pendturis } = allturis.reduce((acc, turi) => {
		const tesela = Datos.teselas[turi];
		if (!tesela) return acc;
		if (!tesela.pending) acc.readyturis.push(turi);
		else acc.pendturis.push(turi);
		return acc;
	}, { readyturis: [], pendturis: [] });

	// obtengo el número de teselas pintadas
	const pintadas = readyturis.filter( turi => Sesion.tesPintadas[turi] ).length;

	// consulto en la caché por si tuviera alguna tesela
	// trabajo con misteselas, que ya tiene los datos de teselas procesados (por rendimiento)
	const [objcache, pendingturis] = getCachedObjectMapping('misteselas', pendturis);
	const cacheturis = Object.values(objcache).flat();

	// inicializo logging datos teselas y actualizo progreso
	if (sesion.progreso) {
		sesion.infoTeselas.teselasTotales = allturis.length;
		sesion.infoTeselas.teselasCompletadas = readyturis.length;
		sesion.infoTeselas.teselasPintadas = pintadas;
		sesion.progreso(true, sesion);
	}

	console.info("Extrayendo teselas. #total: " + allturis.length + " #pintadas: " + pintadas  + " #cargadas: " + readyturis.length
		+ " #pendientes (caché): " + cacheturis.length + " #pendientes (crafts): " + pendingturis.length);

	// inicializo promesas y objeto con las teselas extraídas con crafts a cachear
	let promesas = [];
	let objtescachear = {};

	// 1) empiezo con las peticiones a CRAFTS
	if (pendingturis.length > 0) {
		// agrupo por mapa (cada mapa tiene su elemento en forestexp) y descompongo en objetos para la llamada resources
		const pormapa = {};
		for (const turi of pendingturis) {
			const mapa = Datos.teselas[turi].mapa || getMapaTesela(turi);
			if (!mapa)
				continue;
			pormapa[mapa] = pormapa[mapa] || [];
			pormapa[mapa].push(turi);
		}
		let objrs = [];
		for (const mapa in pormapa)
			objrs = objrs.concat( descomponerCraftsResources(config.mapas[mapa].element, pormapa[mapa]) );
		// permito un paralelismo de MAX_HILOS
		const pagina = Math.ceil(objrs.length/MAX_HILOS);
		for (let i=0; i<MAX_HILOS; i++) {
			// una promesa por cada hilo
			promesas.push( new Promise(async function(resolve, reject) {
				try {
					// voy página a página (y mientras siga en la misma sesión)
					for (let j=0; j<pagina && (i + j*MAX_HILOS) < objrs.length && idtimeout == sesion.idTimeoutActualizar; j++) {
						// inicializo teselas para el render
						const pintarturis = [];
						// recupero objr
						const objr = objrs[i + j*MAX_HILOS];
						// hago la llamada a CRAFTS	y espero resultados (no cacheable)
						const datos = await Crafts.getData(config.craftsConfig.resourcesTemplate, objr,
							true, sesion.infoTeselas);
						// y actualizo tesela a tesela
						for (let dato of lista(datos)) {
							const tesela = Datos.teselas[dato.iri];
							if (tesela && tesela.pending) {
								normalizarTesela(tesela, dato);
								marcarTeselaForestal(tesela);
								// quito el flag de pending
								delete tesela.pending;
								// guardo en el objeto teselas a cachear
								objtescachear[dato.iri] = teselaParaCache(tesela);
								// guardo para pintar
								pintarturis.push(dato.iri);
							}
						}
						// actualizo progreso sólo si me toca
						if (sesion.progreso && idtimeout == sesion.idTimeoutActualizar) {
							sesion.infoTeselas.teselasCompletadas += pintarturis.length;
							sesion.progreso(true, sesion);
						}
						// render sólo si me toca de este bloque de teselas
						if (sesion.infoTeselas.pintar && idtimeout == sesion.idTimeoutActualizar) {
							sesion.infoTeselas.teselasPintadas += pintarTeselas(pintarturis);
							sesion.progreso(true, sesion);
						}
					}
					// resuelvo la promesa
					resolve(true);
				} catch(err) {
					reject(err);
				}
			}) );
		}
	}

	// 2) sigo con la caché (todo paralelo)
	const curls = Object.keys(objcache);
	if(curls.length > 0) {
		const promesaCache = Promise.all(
			curls.map(async curl => {
				try {
      				// inicializo teselas para el render
					const pintarturis = [];
					// hago la llamada a la caché
					let misteselas = await Crafts.getCacheData(curl, sesion.infoTeselas);
					// navego por las puris de objcache[curl]
					for (let puri of objcache[curl]) {
						if (Datos.teselas[puri].pending && misteselas[puri]) {
							// guardo datos (ya listos), conservando las geometrías que vinieron en patchesInBox
							const geometries = Datos.teselas[puri].geometries;
							Datos.teselas[puri] = misteselas[puri];
							if (geometries)
								Datos.teselas[puri].geometries = geometries;
							// e incluyo para pintar
							pintarturis.push(puri);
						}
					}
					// actualizo progreso sólo si me toca
					if (sesion.progreso && idtimeout == sesion.idTimeoutActualizar) {
						sesion.infoTeselas.teselasCompletadas += pintarturis.length;
						sesion.progreso(true, sesion);
					}
					// render sólo si me toca de este bloque de teselas
					if (sesion.infoTeselas.pintar && idtimeout == sesion.idTimeoutActualizar) {
						sesion.infoTeselas.teselasPintadas += pintarTeselas(pintarturis);
						sesion.progreso(true, sesion);
					}
				} catch (err) {
					console.error('Error processing URL: ', curl, err);
				}
			})
		);
		// añado a las promesas
		promesas.push(promesaCache);
	}

	// 3) termino con el render de las teselas listas
	// sólo hago el rendering si me toca (idtimeout es el mismo que sesion.idTimeoutActualizar)
	if (sesion.infoTeselas.pintar && idtimeout == sesion.idTimeoutActualizar) {
		// pinto teselas listas
		sesion.infoTeselas.teselasPintadas += pintarTeselas(readyturis);
		sesion.progreso(true, sesion);
	}

	// espero a que terminen las promesas pendientes
	await Promise.all(promesas);

	// guardo en la caché objtescachear
	cacheandoAdhoc('misteselas', objtescachear);

	// aseguro pintar todas las teselas (por si venció algún timeout)
	if (sesion.infoTeselas.pintar && idtimeout == sesion.idTimeoutActualizar) {
		// pintado restos (por si se escapó alguna con los timeouts)
		sesion.infoTeselas.teselasPintadas += pintarTeselas(pendturis);
		sesion.progreso(true, sesion);
	}

	// me salgo si saltó el timeout
	if (idtimeout != sesion.idTimeoutActualizar)
		return;

	// fue todo bien, resuelvo la promesa
	return Promise.resolve();
}



////////
// PLOTS
////////

// función clave para obtener los candidatos para cachear datos de parcelas
function getCeldasParcelasCandidatas(arriba, ocgm, cz, ifn) {	
	// calculo rango de zooms permitidos
	const zini = config.zParcela;
	// hacia abajo permito un máximo de 3 niveles para evitar explosión
	const zfin = cz + 3 > config.zMaxCelda? config.zMaxCelda : cz + 3;
	// obtengo candidatos sin incluir el zoom cz
	let objc = {};
	for (let z=zini; z<=zfin; z++) {
		// aquí es donde miro si es hacia arriba o hacia abajo
		if ( (arriba && z < cz) || (!arriba && z > cz) ) {
			if (ocgm[z]) { // sólo procedo si existe el nivel correspondiente de zoom
				objc[z] = []; // un array por nivel de zoom
				for (let x=ocgm[z].cellW; x<=ocgm[z].cellE; x++) {
					for (let y=ocgm[z].cellS; y<=ocgm[z].cellN; y++) {
						const et = 'z' + z + '_x' + x + '_y' + y + '_' + ifn;
						objc[z].push(et); // le enchufo la etiqueta
					}
				}
			}		
		}
	}
	return objc;
}
function getQueryCeldaParcelas(objcell) {
	// preparo objeto consulta celda
	const bounds = getCeldaBounds(objcell.cellX, objcell.cellY, objcell.zoom);
	let qobj = {
		"latSouth" : bounds.getSouth(),
		"latNorth" : bounds.getNorth(),
		"lngWest" : bounds.getWest(),
		"lngEast" : bounds.getEast(),
		"limit" : 10000
	};
	// sólo el inventario de la celda (parámetros ifn2, ifn3 e ifn4)
	qobj[objcell.ifn] = true;
	return qobj;
}
// guardo los datos de una fila de plotsInBox en la parcela
function procesarFilaParcela(row, ifn, puris) {
	const puri = val(row, 'plot');
	if (!puri || row.plot.type !== "uri")
		return;
	// inicializo parcela si no existe
	if (!Datos.parcelas[puri])
		Datos.parcelas[puri] = { 'iri': puri };
	const parcela = Datos.parcelas[puri];
	if (!parcela.lat) {
		// cubre también el caso en que existe la parcela, pero falta esta info básica
		// (si se extrayeron los datos de los árboles desde otra parcela anterior o siguiente)
		parcela.lat = Number(val(row, 'lat'));
		parcela.lng = Number(val(row, 'lng'));
		parcela.ifn = ifn;
		parcela.prov = val(row, 'province');
		parcela.nt = {};
		parcela.ba = {};
		parcela.vwb = {};
		parcela.vwob = {};
		// parcelas de los otros inventarios (plotifn2, plotifn3, plotifn4)
		for (const ifnev of config.ifnVersions) {
			const otra = val(row, 'plotIfn' + numIfn(ifnev));
			if (ifnev !== ifn && otra)
				parcela['plot' + ifnev] = otra;
		}
		if (val(row, 'dataCapture'))
			parcela.dataCapture = val(row, 'dataCapture');
	}
	// existencias por hectárea de la especie de la fila (si existe)
	const species = val(row, 'species');
	if (species) {
		parcela.nt[species] = Number(val(row, 'numberTreesPerHa'));
		parcela.ba[species] = Number(val(row, 'basalAreaM2PerHa'));
		parcela.vwb[species] = Number(val(row, 'volumeWithBarkM3PerHa'));
		parcela.vwob[species] = Number(val(row, 'volumeWithoutBarkM3PerHa'));
	}
	// guardo la uri de la parcela
	puris[puri] = true; // si puri estuviera repetida se sobre-escribiría
}
// rehago "discoverPlotsInCell" como en Descarga IFN (más eficiente)
async function discoverPlotsInCell(objcell, sesion) {
	// preparo qobj por si tengo que hacer una petición a CRAFTS
	let qobj = getQueryCeldaParcelas(objcell);
	
	// preinicializo la celda si no existe
	if (!Datos.celdasParcelas[objcell.et])
		Datos.celdasParcelas[objcell.et] = { "pending": true };	
	
	// OBTENGO CANDIDATOS PARA EL CACHEO
	// obtengo matriz de grids para esta celda (pero sólo para los zooms usados)
	const ocgm = getCeldaGridMatrix(objcell.cellX, objcell.cellY, objcell.zoom, sesion.zoomUsados);
	// aquí tengo las celdas candidatas por nivel de zoom (generales y específicas, incluyendo la etiqueta de mycell)
	const candgen = getCeldasParcelasCandidatas(true, ocgm, objcell.zoom, objcell.ifn);
	const candesp = getCeldasParcelasCandidatas(false, ocgm, objcell.zoom, objcell.ifn);
	
	// compruebo si hay que obtener las parcelas de la celda
	if (Datos.celdasParcelas[objcell.et].pending) {
		// obtengo las parcelas de la celda		
		// inicializo puris como un objeto para guardar las parcelas recuperadas
		let puris = {};
		
		// si la celda no está en una zona válida (Iberia o Canarias) me ahorro las consultas
		let valida = false;
		const celdabounds = getCeldaBounds(objcell.cellX, objcell.cellY, objcell.zoom);
		for (let zona of config.zonasValidas) {
			const zonabounds = L.latLngBounds(zona);
			if (zonabounds.intersects( celdabounds ) )
				valida = true;
		}
		if (valida) {
			// intento cachear datos
			let bingo = false;
			// 1) posible inferencia: tengo los datos de la celda del nivel superior
			for (const z in candgen) {
				if (!bingo) {
					bingo = true; // inicializo para este bucle
					for (const et of candgen[z]) { // necesito todas las celdas de z
						if (!Datos.celdasParcelas[et] || Datos.celdasParcelas[et].pending) {
							bingo = false;
							break; // rompo bucle
						}
					}
					// guardo datos en caso de bingo
					if (bingo) {
						//console.info("Cacheo gen para celda " + objcell.et); //
						for (const et of candgen[z]) { // necesito todas las celdas de z
							for (let puri of Datos.celdasParcelas[et]) {
								// sólo incluyo las parcelas contenidas en la celda								
								const pev = Datos.parcelas[puri];
								if (celdabounds.getWest() <= pev.lng && celdabounds.getEast() >= pev.lng
										&& celdabounds.getNorth() >= pev.lat && celdabounds.getSouth() <= pev.lat)
									puris[puri] = true;
							}
						}
					}
				}
			}
			// 2) posible inferencia: tengo todos los datos de las celdas específicas
			if (!bingo) {
				for (const z in candesp) {
					if (!bingo) {			
						bingo = true; // inicializo para este bucle
						for (const et of candesp[z]) { // necesito todas las celdas de z
							if (!Datos.celdasParcelas[et] || Datos.celdasParcelas[et].pending) {
								bingo = false;
								break; // rompo bucle
							}
						}
						// guardo datos en caso de bingo
						if (bingo) {
							//console.info("Cacheo esp para celda " + objcell.et); //
							for (const et of candesp[z]) { // necesito todas las celdas de z
								for (let puri of Datos.celdasParcelas[et])
									puris[puri] = true;
							}
						}
					}
				}
			}
		
			// no hubo suerte, obtengo las parcelas de la celda para la primera página
			if (!bingo) {			
				//console.log(objcell.et + " - obteniendo lista de parcelas..."); // TODO			
				let indpag = 0;
				let maspags = false;
				do {
					// ajuste offset
					qobj.offset = indpag * qobj.limit;

					// hago la llamada a CRAFTS	y espero resultados (cacheable)
					const datos = await Crafts.getData(config.craftsConfig.queryPlotsinbox, qobj,
						false, sesion.infoParcelas);

					// proceso los resultados (válido incluso con 0 resultados)
					for (let row of datos.results.bindings)
						procesarFilaParcela(row, objcell.ifn, puris);

					// detecto si hay más páginas
					maspags = !(datos.results.bindings.length < qobj.limit);
					// incremento el índice
					indpag++;
				} while(maspags);
			}
		}
		
		// guardo puris en mi celda
		Datos.celdasParcelas[objcell.et] = Object.keys(puris); // aquí me quedo sólo con las claves		
	}
	
	//console.log(objcell.et + " - #parcelas: " + Datos.celdasParcelas[objcell.et].length); // TODO
	
	// me salgo si saltó el timeout
	if (objcell.idtimeout != sesion.idTimeoutActualizar) 
		return;
		
	// actualizo estadísticos y progreso
	sesion.infoParcelas.celdasCompletadas.push(1);
	sesion.infoParcelas.parcelasCompletadas.push(Datos.celdasParcelas[objcell.et].length);
	if (sesion.progreso)
		sesion.progreso(true, sesion);	

	// pinto las parcelas si estoy en modo parcela (no árbol)
	if (sesion.infoParcelas.pintar && !sesion.infoParcelas.modoArbol)
		pintarParcelas(Datos.celdasParcelas[objcell.et]); 

	// fue todo bien
	if (!sesion.infoParcelas.modoArbol) // resuelvo la promesa en modo parcela
		return Promise.resolve();
	else // en modo árbol hay que recuperarlos
		await processTrees(objcell.idtimeout, Datos.celdasParcelas[objcell.et], objcell.ifn, sesion);
}

// pie a partir de una fila de treesInPlots
function filaArbol(row) {
	const tree = {
		'iri': val(row, 'tree'),
		'plot': val(row, 'plot'),
		'lat': Number(val(row, 'lat')),
		'lng': Number(val(row, 'lng')),
		'dbh1mm': Number(val(row, 'dbh1Mm')),
		'dbh2mm': Number(val(row, 'dbh2Mm')),
		'heightM': Number(val(row, 'heightM'))
	};
	if (val(row, 'species'))
		tree.species = val(row, 'species');
	if (val(row, 'dataCapture'))
		tree.dataCapture = val(row, 'dataCapture');
	// pies de los otros inventarios (treeifn2, treeifn3, treeifn4)
	// TODO: en casos MUY RAROS podría haber varios, así sólo guarda uno (https://github.com/SemanticForest/ifn2/issues/12)
	for (const ifnev of config.ifnVersions) {
		const otro = val(row, 'treeIfn' + numIfn(ifnev));
		if (otro)
			tree['tree' + ifnev] = otro;
	}
	return tree;
}

async function processTrees(idtimeout, allpuris, ifn, sesion) {	
	////////////////////////////
	// EXTRACCIÓN ÁRBOLES
	
	// si estoy en modo pintar extraigo los árboles de todos los inventarios	
	// en otro caso, sólo los del inventario ifn
	
	// obtengo las puris por inventario
	let purisifn = {};
	for (let ifnev of config.ifnVersions) {
		if (ifnev === ifn)
			purisifn[ifnev] = allpuris;
		else if (sesion.infoParcelas.pintar) {
			purisifn[ifnev] = [];
			for (let puri of allpuris) {
				if (Datos.parcelas[puri]["plot"+ifnev])
					purisifn[ifnev].push(Datos.parcelas[puri]["plot"+ifnev]);				
			}
		}
	}
	
	// extracción de datos	
	for (let ind = 0; ind < config.ifnVersions.length; ind++) {
		let ifnev = config.ifnVersions[ind];
		if (purisifn[ifnev] && purisifn[ifnev].length > 0) {
			// recupero las uris de las parcelas
			let purisev = purisifn[ifnev];
			
			// obtengo las parcelas listas y las que no tienen datos de árboles
			let { readypuris, pendpuris } = purisev.reduce((acc, puri) => {
				const parcela = Datos.parcelas[puri];
				if (!parcela) 
					acc.pendpuris.push(puri); // no existe, pero puedo pedir sus árboles
				else if (parcela.arbs) 
					acc.readypuris.push(puri);
				else
					acc.pendpuris.push(puri);
				return acc;
			}, { readypuris: [], pendpuris: [] });
		
			// consulto en la caché por si tuviera alguna parcela
			const [objcache, pendingpuris] = getCachedObjectMapping('treesInPlots', pendpuris);
			const cachepuris = Object.values(objcache).flat();
		
			///////////////////////
			// LLAMADA treesinplots
			console.info("Extrayendo árboles de parcelas "+ ifnev + ". #total parcelas: " + purisev.length + " #cargadas: " + readypuris.length 
				+ " #pendientes (caché): " + cachepuris.length + " #pendientes (crafts): " + pendingpuris.length);
		
			//inicializo las promesas
			let promesas = [];
	
			// 1) empiezo con las peticiones a CRAFTS
			if (pendingpuris.length > 0) {
				// hago llamadas con lotes de 60 uris
				const lote = 60;
				const pagina = Math.ceil(pendingpuris.length/(lote*MAX_HILOS));
				//console.info(idtimeout + " #count parcelas pendientes: " + pendingpuris.length + " tam pagina: " + pagina);	
				for (let i=0; i<MAX_HILOS; i++) {	
					// una promesa por cada hilo
					promesas.push( new Promise(async function(resolve, reject) {
						try {				
							// voy página a página (y mientras no salte el timeout)
							for (let j=0; j<pagina && lote*(i + j*MAX_HILOS) < pendingpuris.length && idtimeout == sesion.idTimeoutActualizar; j++) {
								//console.info(idtimeout + " #hilo: " + i + " #ind: " + lote*(i + j*MAX_HILOS));						
					
								// inicializo objeto de la petición a CRAFTS
								let objr = {
									plots: pendingpuris.slice(lote*(i + j*MAX_HILOS), lote*(1 + i + j*MAX_HILOS))
								};
								objr[ifnev] = true;
								// hago la llamada a CRAFTS	y espero resultados (cacheable)
								const datos = await Crafts.getData(config.craftsConfig.queryTreesinplots, objr,
									false, sesion.infoParcelas);							
								// inicializo el array de árboles por parcela (ya que ha habido respuesta buena)
								for (let puri of objr.plots) {
									// si no existiera, inicializo la parcela
									if (!Datos.parcelas[puri])
										Datos.parcelas[puri] = { iri : puri };
									// inicializo
									Datos.parcelas[puri].arbs = [];
								}
								// extraigo los resultados
								for (let row of datos.results.bindings) {
									const tree = filaArbol(row);
									// guardo
									if (!Datos.arboles[tree.iri])
										Datos.arboles[tree.iri] = tree;
									// evito duplicados
									if (!Datos.parcelas[tree.plot].arbs.includes(tree.iri))
										Datos.parcelas[tree.plot].arbs.push(tree.iri);
								}
							}
							// resuelvo la promesa
							resolve(true);
						} catch(err) {
							reject(err);
						}
					}) );
				}
			}

			// 2) sigo con la caché (todo paralelo)
			let curls = Object.keys(objcache);
			if(curls.length > 0) {
				const promesaCache = Promise.all(
					curls.map(async curl => {
						try {
							// hago la llamada a la caché
							let datos = await Crafts.getCacheData(curl, sesion.infoParcelas);
							// inicializo las parcelas a tratar
							let lotepuris = [];
							for (let puri of objcache[curl]) {
								// si no existiera, inicializo la parcela
								if (!Datos.parcelas[puri])
									Datos.parcelas[puri] = { iri : puri };
								if (!Datos.parcelas[puri].arbs) {// me aseguro de nuevo
									lotepuris.push(puri);
									Datos.parcelas[puri].arbs = [];
								}
							}
							// extraigo los resultados
							for (let row of datos.results.bindings) {
								const tree = filaArbol(row);
								// sólo guardo si es una de las parcelas del lote
								if (lotepuris.includes(tree.plot)) {
									if (!Datos.arboles[tree.iri])
										Datos.arboles[tree.iri] = tree;
									// evito duplicados
									if (!Datos.parcelas[tree.plot].arbs.includes(tree.iri))
										Datos.parcelas[tree.plot].arbs.push(tree.iri);					
								}
							}
						} catch (err) {
							console.error('Error processing URL: ', curl, err);
						}
					})
				);
				// añado a las promesas
				promesas.push(promesaCache);
			}

			// espero a que terminen las promesas pendientes
			await Promise.all(promesas);

			// me salgo si saltó el timeout
			if (idtimeout != sesion.idTimeoutActualizar) 
				return;
		}
	}
	
	// me salgo si saltó el timeout
	if (idtimeout != sesion.idTimeoutActualizar) 
		return;
		
	// actualizo estadísticos y progreso
	sesion.infoParcelas.celdasArbolesCompletadas.push(1);
	sesion.infoParcelas.parcelasArbolesCompletadas.push(allpuris.length);
	if (sesion.progreso)
		sesion.progreso(true, sesion);

	// pinto los árboles
	if (sesion.infoParcelas.pintar)
		pintarArboles(allpuris);
		
	// fue todo bien, resuelvo la promesa
	return Promise.resolve();
}


async function getPlotinfo(piri, ifn, logUrls) {
	if (!Datos.parcinfos[piri]) {
		const objr = { id: "PlotInfoIfn" + numIfn(ifn), iri: piri };	
		let pinfo = await Crafts.getData(config.craftsConfig.resourceTemplate, objr);
		if (Array.isArray(pinfo))
			pinfo = pinfo[0] || {};
		// nombre del municipio (el IFN4 lo trae; en el IFN2 y el IFN3, del elemento Municipality)
		if (pinfo.municipality && !pinfo.municipalityName) {
			try {
				let mun = await Crafts.getData(config.craftsConfig.resourceTemplate, { id: "Municipality", iri: pinfo.municipality });
				mun = Array.isArray(mun)? mun[0] : mun;
				if (mun && mun.name)
					pinfo.municipalityName = mun.name;
			} catch(err) {
				console.warn("Sin nombre del municipio " + pinfo.municipality, err);
			}
		}
		normalizarFichaParcela(pinfo);
		Datos.parcinfos[piri] = pinfo;
		if (logUrls)
			logUrls.red++;
		return;
	}
	if (logUrls)
		logUrls.cache++;
}

export { getUsesInfo, getCodesInfo, getTaxonsInfo, getProvincesInfo, discoverPatchesInCell, processPatches, 
	discoverPlotsInCell, getPlotinfo };