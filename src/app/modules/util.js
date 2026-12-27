import config from '../data/config.json';
import dict from '../data/dictionary.json';
import mix from 'mix-css-color';


// PARSING LOCATIONS
function string2loc(cad) {
	const cachos = cad.split(",");
	if (cachos.length == 3) {
		const latpars = cachos[0];
		const lngpars = cachos[1];
		const zpars = cachos[2].split("z")[0];
		// compruebo que los valores estén bien antes de reajustar
		if ( !isNaN( Number(latpars) ) ) {
			if ( !isNaN( Number(lngpars) ) ) {
				if ( Number.isInteger( Number(zpars) ) ) {
					if ( Number(latpars) >= -90 &&  Number(latpars) <= 90 ) {
						// LOCALIZACIÓN CORRECTA
						let obj = {
							lat: Number(latpars),
							lng: Number(lngpars),
							z: Number(zpars)
						}
						return obj;					
					}				
				}
			}		
		}
	}
	// si no consigo hacer el parsing con éxito
	return null;
}
function loc2string(loc) {
	// aquí no hago comprobaciones del objeto loc
	return loc.lat.toFixed(6) + ',' + loc.lng.toFixed(6) + ',' + loc.z + 'z';
}


// la uso para comprobar si cadgrande incluye cadpeq utilizando cadenas normalizadas
function indexOfNormalized(cadgrande, cadpeq) {
	// normalizo cadenas según: https://stackoverflow.com/questions/990904/remove-accents-diacritics-in-a-string-in-javascript
	// adicionalmente las pongo en minúsculas para comparar
	const cgnorm = cadgrande.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
	const cpnorm = cadpeq.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
	return cgnorm.indexOf(cpnorm);
}

function getColor(valor, valormax, colores) {
	if (isNaN(valor))
		return colores[0];
	const ncols = colores.length;
	if (ncols == 0)
		return undefined;
	const delta = valormax / ncols;
	// valores fuera de rango
	if (valor <= 0)
		return colores[0];
	else if (valor >= valormax)
		return colores[ncols -1];
	// uso rangos
	for (let ind=0; ind < ncols; ind++) {
		// devuelvo color si está en el escalón adecuado
		if (valor >= ind*delta && valor < (ind+1)*delta)
			return colores[ind];	
	}
	return undefined;
}

// me baso en la librería mix-css-color
// dic-26: mezcla ponderada (pesos opcionales: sin ellos, a partes iguales) y para cualquier número de colores; antes, con 4
// colores, se repetía el segundo y no entraba el cuarto. Se va acumulando: cada color nuevo entra con su peso frente a la suma
// de los anteriores
function getColorMix(colores, pesos) {
	if (!colores || colores.length == 0)
		return undefined;
	const w = (pesos && pesos.length == colores.length && pesos.every(p => p > 0))? pesos : colores.map(() => 1);
	let color = colores[0];
	let acum = w[0];
	for (let i = 1; i < colores.length; i++) {
		color = mix(color, colores[i], 100 * acum / (acum + w[i])).hex;
		acum += w[i];
	}
	return color;
}

// cad es una cadena con un prefijo, ej. ifn:Class1
function expandPrefix(cad, prefixes) {
	for (let pr in prefixes) {
		if (cad.startsWith(pr + ':'))
			return cad.replace(pr + ':', prefixes[pr]);
	}
	// no hubo suerte
	return cad;
}

// cad es una cadena expandida, ej. https://datos.iepnb.es/def/sector-publico/medio-ambiente/ifn/Class1
function applyPrefix(cad, prefixes) {
	for (let pr in prefixes) {
		if (cad.startsWith( prefixes[pr]))
			return pr + ':' + cad.replace(prefixes[pr], '');
	}
	// no hubo suerte
	return cad;
}

function getDate(fecha) {
	if (!fecha)
		return null;
	// quiero la fecha de campo (la última si hay varias)
	let fech = null;
	let fechlab = null;
	const fechels = Array.isArray(fecha)? fecha : [fecha];
	for (let fechel of fechels) {
		let fel = getFechaEl(fechel);
		if (fel) {
			if (!fech || fel > fech) {
				fech = fel;
				fechlab = formateaFecha(fechel);
			}
		}	
	}
	return fechlab;
}
function getFechaEl(fecha) {
	if (fecha) {
		// si es un año, fecha con 1 de enero
		if(!isNaN(Number(fecha)) && fecha > 1950 && fecha < 2050 )
			return new Date(fecha, 1);
		if (fecha && !isNaN(Date.parse(fecha)))
			return new Date(Date.parse(fecha));
	}
	return null;
}
function formateaFecha(fecha) {
	if(!isNaN(Number(fecha)) && fecha > 1950 && fecha < 2050 )
		return Number(fecha);
	const dops = { year: 'numeric', month: 'numeric', day: 'numeric' };
	return new Date(Date.parse(fecha)).toLocaleDateString(getLiteral(dict.local), dops);
}

function getLiteral(litobj, def) {
	// si no está definido el objeto, valor por defecto
	if (litobj == undefined)
		return def;
		
	// 5/3/21 si es un array, convierto a un objeto
	if (Array.isArray(litobj)) {
		let aux = {};
		for (let i=0; i<litobj.length; i++) {
			const el = litobj[i];
			if (typeof el === 'object') {
				// incluyo en aux los pares clave-valor
				const claves = Object.keys(el);
				for (let j=0; j<claves.length; j++) {
					const clave = claves[j];
					aux[clave] = el[clave];				
				}
			}
			else // si no es un objeto, meto directamente el valor con "nolang"
				aux[config.nolang] = el;
		}
		// cambio el objeto a analizar
		litobj = aux;
	} else if (typeof litobj !== 'object') { // y si es un literal lo convierto
		let aux = {}
		aux[config.nolang] = litobj;
		litobj = aux;
	}	
	
	// 2023-11 permito elegir el idioma
	let lang = getPreferredLang();	
	// devuelvo la cadena en el lenguaje elegido si existe
	if (litobj[lang])
		return litobj[lang];
	// en otro caso devuelvo la cadena sin etiqueta de idioma
	if (litobj[config.nolang]) 
		return litobj[config.nolang];
	// pruebo en latín...
	if (litobj['la']) 
		return litobj['la'];
	// cadena por defecto en otro caso...
	if (def)
		return def;	
	// pruebo con el resto de lenguas de la configuración
	for (let ltag of config.langs) {
		if (ltag !== lang && litobj[ltag])
			return litobj[ltag];
	}
	// nada que hacer...
	return undefined;
}
// obtengo lenguaje preferido
function getPreferredLang() {
	//let lang = (typeof Sesion !== 'undefined' && Sesion && Sesion.lang)? Sesion.lang : null;
	let lang = localStorage.getItem('lang');
	if (!lang) {
		// elijo automáticamente a partir del lenguaje del navegador
		const preflangs = window.navigator.languages || [window.navigator.language || window.navigator.userLanguage];
		for (let ltag of preflangs) {
			const langev = ltag.substring(0, 2);
			if (config.langs.includes(langev)) {
				lang = langev;
				break;
			}
		}
		if (!lang)
			lang = config.langs[0]; // inglés
	}
	return lang;
}


function uriToLiteral(uri, prefeliminar) {
	if (uri && typeof uri === 'string') {
		// extraigo la última parte de la uri
		let lit = "";
		if (uri.split("#").length > 1)
			lit = uri.split("#")[uri.split("#").length -1];
		else {
			lit = uri.split("/")[uri.split("/").length -1];
			if (lit === "")
				lit = uri.split("/")[uri.split("/").length -2];
		}
		if (prefeliminar) // prefijo a quitar
			lit = lit.split(prefeliminar)[lit.split(prefeliminar).length - 1];		
		/*
		// sustituyo - y _ por espacio para que se corten las etiquetas
		lit = lit.replace(/-/g, " "); 
		lit = lit.replace(/_/g, " ");*/
		return lit;
	}
	return null;
}

function firstUppercase(lit) {
	if (lit != undefined && lit.length > 0)
		return lit.charAt(0).toUpperCase() + lit.slice(1);
	else
		return lit;
}

function firstLowercase(lit) {
	if (lit != undefined && lit.length > 0)
		return lit.charAt(0).toLowerCase() + lit.slice(1);
	else
		return lit;
}

function getAllSubclasses(curi, target) {
	let curis = new Set();
	let ituris = [curi];

	while (ituris.length > 0) {
		// Add the URIs from the current iteration
		ituris.forEach(uri => curis.add(uri));

		// Prepare the URIs for the next iteration
		let nituris = [];
		for (let evuri of ituris) {
			nituris = nituris.concat(target[evuri].subclasses);
		}
		// Remove duplicates using Set
		ituris = [...new Set(nituris)];
	}

	// Remove curi from the list
	curis.delete(curi);

	// Convert Set to an array and return
	return [...curis];
}


// https://stackoverflow.com/questions/10420352/converting-file-size-in-bytes-to-human-readable-string/14919494
function humanFileSize(bytes, si=false, dp=1) {
  const thresh = si ? 1000 : 1024;
  
  if (Math.abs(bytes) < thresh) {
    return bytes + ' B';
  }

  const units = si 
    ? ['kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'] 
    : ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
  let u = -1;
  const r = 10**dp;

  do {
    bytes /= thresh;
    ++u;
  } while (Math.round(Math.abs(bytes) * r) / r >= thresh && u < units.length - 1);


  return bytes.toFixed(dp) + ' ' + units[u];
}


///////////////
// CONFIG MODAL
function configurarModal(opciones, titulo, body, footer) {
	// inicializo el header con el título 
	const urlicon = new URL('../images/icon.png', import.meta.url); 
	let header = '<img src="' + urlicon + '" height="25" class="rounded me-2" alt="ForestExplorer"> \
		<h1 id="mimodaltitle" class="modal-title fs-5">'+titulo+'</h1>';
	
	// cojo refs
	const mimodalDialog = document.getElementById("mimodalDialog");
	const mimodal = document.getElementById("mimodal");
	const mimodalBody = document.getElementById("mimodalBody");
	const mimodalFooter = document.getElementById("mimodalFooter");
	const mimodalHeader = document.getElementById("mimodalHeader");
	
	// si hay opciones...
	if (opciones) {
		// tamaño grande o no
		if (opciones.lg)
	        mimodalDialog.classList.add("modal-lg");
		else
			mimodalDialog.classList.remove("modal-lg");
		// centrado vertical o no
		if (opciones.vertcent)
			mimodalDialog.classList.add("modal-dialog-centered");
		else
			mimodalDialog.classList.remove("modal-dialog-centered");
		// combino static con la preparación del header
		if (opciones.static) {
			mimodal.setAttribute("data-bs-backdrop", "static");
			mimodal.setAttribute("data-bs-keyboard", "false");
		}
		else {
			mimodal.removeAttribute("data-bs-backdrop");
			mimodal.removeAttribute("data-bs-keyboard");
			header += '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>';	
		}
		// no body?
		if (opciones.nobody)
			mimodalBody.classList.add("d-none");
		else
			mimodalBody.classList.remove("d-none");
		// no footer?		
		if (opciones.nofooter)
			mimodalFooter.classList.add("d-none");
		else
			mimodalFooter.classList.remove("d-none");
		// spinner o no
		if (opciones.spinner) {
			let mibody = '<div class="col-1"> \
						<div class="spinner-border text-secondary" role="status"> \
							<span class="visually-hidden">Loading...</span> \
	  					</div> \
					</div>';
			if (opciones.spinnerMessage)
				mibody += '<div class="col ms-3">'+opciones.spinnerMessage+'</div>';
			// pongo el body
			mimodalBody.innerHTML = mibody;
			// y activo bodyrow para alinear el spinner (aunque no esté en las opciones)
			opciones.bodyrow = true;
		}
		// row en el body o no
		if (opciones.bodyrow)
			mimodalBody.classList.add("row");
		else
			mimodalBody.classList.remove("row");
	}
	// si hay título, pongo el header que he preparado
	if (titulo)
		mimodalHeader.innerHTML = header;
	// si hay body...
	if (body) {
		mimodalBody.innerHTML = body;
		mimodalBody.classList.remove("d-none");
	}
	// si hay footer...
	if (footer) {
		mimodalFooter.innerHTML = footer;
		mimodalFooter.classList.remove("d-none");
	}
}


// dic-26: colores de los filtros de taxón (por posición) en la sesión del navegador, para que no cambien al recargar
function guardarColoresTaxonesSesion(colores) {
	try {
		sessionStorage.setItem('taxonesColoresSesion', JSON.stringify(colores));
	} catch (e) { /* sin almacenamiento */ }
}
function leerColoresTaxonesSesion() {
	try {
		const c = JSON.parse(sessionStorage.getItem('taxonesColoresSesion'));
		return Array.isArray(c)? c : null;
	} catch (e) {
		return null;
	}
}

// dic-26: ESTILO DE PROVINCIAS Y MUNICIPIOS SOBRE LA IMAGEN DE SATÉLITE (se ajusta con config.estiloSatelite). El relleno es un
// velo del color del mapa normal, sólo donde hay algo que mostrar (con taxones, los que no tienen ninguno van sin velo); el borde,
// blanco y algo transparente, más fino en los municipios con zoom bajo (si no, a escala de España es todo frontera)
// umbralVelo: con taxones, sin velo si su densidad no llega a esa fracción del tope de la escala (presencia testimonial).
// teselas: tres tramos de zoom (hasta zMuyBajo, hasta zBajo y el resto); cada lista da el valor de cada tramo. parcelas: relleno
// de las que no pasan el filtro (con zoom hasta zBajo, más tenue, para que no emborronen)
const ESTILO_SATELITE = (() => {
	const def = { veloTaxones: 0.35, veloSinTaxones: 0.05, veloRealce: 0.1, opacidadBorde: 0.4, umbralVelo: 0.05,
		pesoProvincias: 1.5, zMunisFino: 6, zMunisMedio: 8, pesoMunisFino: 0.5, pesoMunisMedio: 0.9, pesoMunis: 1.3,
		teselas: { zMuyBajo: 7, zBajo: 10,
			taxon: { peso: [0.3, 0.6, 1], borde: [0.6, 0.8, 0.9], relleno: [0.45, 0.3, 0.25] },
			monteSinTaxon: { peso: [0.2, 0.4, 0.5], borde: [0.1, 0.35, 0.3], relleno: [0, 0.06, 0.08] },
			monte: { peso: [0.3, 0.4, 0.6], borde: [0.3, 0.45, 0.8], relleno: [0.12, 0.12, 0.12] },
			otrosUsos: { relleno: 0.18 } },
		parcelas: { rellenoFueraBajo: 0.3, rellenoFuera: 0.5 } };
	const cfg = config.estiloSatelite || {};
	const r = Object.assign({}, def, cfg);
	r.teselas = Object.assign({}, def.teselas, cfg.teselas || {});
	for (const k of ['taxon', 'monteSinTaxon', 'monte', 'otrosUsos'])
		r.teselas[k] = Object.assign({}, def.teselas[k], (cfg.teselas || {})[k] || {});
	r.parcelas = Object.assign({}, def.parcelas, cfg.parcelas || {});
	return r;
})();
// tramo de zoom de las teselas con satélite (0, 1 o 2)
function tramoTeselasSatelite(zoom) {
	const t = ESTILO_SATELITE.teselas;
	return zoom <= t.zMuyBajo? 0 : (zoom <= t.zBajo? 1 : 2);
}
function pesoMunisSatelite(zoom) {
	const e = ESTILO_SATELITE;
	return zoom <= e.zMunisFino? e.pesoMunisFino : (zoom <= e.zMunisMedio? e.pesoMunisMedio : e.pesoMunis);
}
function veloSatelite(hayDatos, conTaxones) {
	if (!hayDatos)
		return 0;
	return conTaxones? ESTILO_SATELITE.veloTaxones : ESTILO_SATELITE.veloSinTaxones;
}

// dic-26: cierra el popup abierto de una capa. Los de teselas, parcelas y árboles se generan al abrirse; si cambia el idioma,
// el nombre científico o los taxones seleccionados, el que está abierto quedaría desfasado (se hace como en provincias y municipios)
function cerrarPopupAbierto(capa) {
	capa?.eachLayer?.(l => { if (l.isPopupOpen?.()) l.closePopup(); });
}

// dic-26: número con un número fijo de decimales, en el formato del idioma (20,40 en español; 20.40 en inglés)
function numFijo(v, decs) {
	return Number(v).toLocaleString(getPreferredLang(), { minimumFractionDigits: decs, maximumFractionDigits: decs });
}

export { numFijo, cerrarPopupAbierto, ESTILO_SATELITE, pesoMunisSatelite, veloSatelite, tramoTeselasSatelite, guardarColoresTaxonesSesion, leerColoresTaxonesSesion, string2loc, loc2string, getPreferredLang, getDate, getLiteral, uriToLiteral, firstUppercase, indexOfNormalized, 
	getAllSubclasses, expandPrefix, applyPrefix, getColor, getColorMix, configurarModal };