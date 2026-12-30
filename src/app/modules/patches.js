import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { patchPopupTemplate } from '../data/htmlTemplates.js';
import fechasMapas from '../data/fechasMapas.json';

import Mustache from 'mustache';

import { Sesion, Datos, Layers } from '../main.js';
import { Mimapa } from './map.js';
import { correspondenciaTaxon, taxaMapa, getTaxonLabel, conjuntoExpuris, conjuntoCorrespondencia } from './taxons.js';
import { getLiteral, getDate, uriToLiteral, firstUppercase, getColor, getColorMix, getPreferredLang, applyPrefix, ESTILO_SATELITE, tramoTeselasSatelite, cerrarPopupAbierto } from './util.js';
import { GeoJSON } from 'leaflet';
import { tolCapa, simplificarGeoJSON } from './forestexp.js';
import { traza } from './log.js';

// TESELAS
// dic-26: trazo de los bordes de las teselas (sin la capa satélite). Los del monte (arbolado y desarbolado) se ven bien, para
// distinguir las teselas; los del resto (agrícola, improductivo, agua...) son más tenues: en el MFE25 las carreteras, caminos y
// parcelas agrícolas son teselas estrechas y con el borde opaco se realzaban demasiado. Se pueden ajustar con
// config.estiloTeselas ({ peso, opacidadMonte, opacidadResto })
// dic-26: smoothFactor = tolerancia (en píxeles de pantalla) con la que Leaflet simplifica cada polígono al pintarlo
// (1 por defecto); más alto, menos puntos que pintar en cada repintado
const ESTILO_TESELAS = Object.assign({ peso: 0.5, opacidadMonte: 0.9, opacidadResto: 0.45, relleno: 0.4, zFino: 7, pesoFino: 0.3,
		smoothFactor: 1.5 },
	config.estiloTeselas || {});
// dic-26: con zoom muy bajo (hasta zFino) los bordes formaban una trama muy densa: más finos
function pesoTeselas() {
	return Mimapa.getZoom() <= ESTILO_TESELAS.zFino? ESTILO_TESELAS.pesoFino : ESTILO_TESELAS.peso;
}
let pesoAplicado = null;
function ajustarPesoTeselas() {
	// capa satélite (dic-26): su estilo cambia con el tramo de zoom; se rehace entero sólo al cambiar de tramo
	if (Sesion.estado.mapType === config.mapConfig.mapType[1]) {
		const clave = 'sat' + tramoTeselasSatelite(Mimapa.getZoom());
		if (clave === pesoAplicado)
			return;
		pesoAplicado = clave;
		for (const [iri, capa] of Object.entries(Sesion.tesPintadas))
			if (capa && typeof capa === 'object' && capa.setStyle)
				capa.setStyle(estiloTeselaSatelite(Datos.teselas[iri]));
		return;
	}
	const peso = pesoTeselas();
	if (peso === pesoAplicado)
		return;
	pesoAplicado = peso;
	for (const capa of Object.values(Sesion.tesPintadas))
		if (capa && typeof capa === 'object' && capa.setStyle)
			capa.setStyle({ weight: peso });
}
function opacidadBorde(tesela) {
	if (!tesela || tesela.soilUse == undefined)
		return ESTILO_TESELAS.opacidadResto;
	const tesusos = Array.isArray(tesela.soilUse)? tesela.soilUse : [ tesela.soilUse ];
	return tesusos.some(u => usoForestal(u))? ESTILO_TESELAS.opacidadMonte : ESTILO_TESELAS.opacidadResto;
}

// dic-26: ESTILO DE LAS TESELAS SOBRE LA IMAGEN DE SATÉLITE. Antes todas iban con borde blanco opaco y era una malla de campos y
// carreteras que no dejaba ver el monte. Ahora sólo destaca el monte (verde claro) y, con filtro de taxones, las teselas con
// alguno de ellos (borde y relleno ligero de su color, mezcla ponderada); el monte sin ellos, con borde blanco tenue, y el resto
// de usos casi no se ve
// (2ª vuelta) los usos que no son monte, sin borde y con un velo casi transparente del color de su uso en el mapa normal (arena,
// gris azulado, azul), para leer los usos sin tapar la imagen. Grosor, opacidad del borde y relleno por tramos de zoom, en
// config.estiloSatelite.teselas (con zoom muy bajo, borde fino y más relleno, que es lo que da el color)
function estiloTeselaSatelite(tesela) {
	const T = ESTILO_SATELITE.teselas;
	if (!tesela || tesela.soilUse == undefined)
		return { fillColor: '#FFFFFF', fillOpacity: 0, color: '#FFFFFF', opacity: 0, weight: 0.4 };
	const i = tramoTeselasSatelite(Mimapa.getZoom());
	const tramo = e => ({ weight: e.peso[i], opacity: e.borde[i], fillOpacity: e.relleno[i] });
	const tesusos = Array.isArray(tesela.soilUse)? tesela.soilUse : [ tesela.soilUse ];
	if (!tesusos.some(u => usoForestal(u)))
		return { fillColor: colorTesela(tesela, false, true), fillOpacity: T.otrosUsos.relleno, color: '#FFFFFF', opacity: 0, weight: 0.4 };
	const verde = config.colores[config.coltesforind][2];
	if (Sesion.taxones.length > 0) {
		const coinc = tesela.forestal? coincidenciasTaxones(tesela, tesusos) : [];
		if (coinc.length == 0) // monte sin los taxones: borde verde tenue (se distinguen las teselas de monte)
			return { fillColor: verde, color: verde, ...tramo(T.monteSinTaxon) };
		const paleta = c => config.colores[Sesion.taxonesColores[c.ind]];
		const pesos = coinc.map(c => c.porc);
		return {
			fillColor: getColorMix(coinc.map(c => getColor(c.porc + 10, 100, paleta(c))), pesos),
			color: getColorMix(coinc.map(c => paleta(c)[4]), pesos), ...tramo(T.taxon)
		};
	}
	return { fillColor: verde, color: verde, ...tramo(T.monte) };
}
// realce de la tesela con el popup abierto (y su vuelta): según el mapa base
function realceTesela(layer, iri, activo) {
	const sat = Sesion.estado.mapType === config.mapConfig.mapType[1];
	if (activo)
		layer.setStyle(sat? { fillOpacity: 0.35, weight: 1.5, opacity: 1 } : { fillOpacity: ESTILO_TESELAS.relleno + 0.1, weight: 1.5, opacity: 1 });
	else {
		const t = Datos.teselas[iri];
		layer.setStyle(sat? estiloTeselaSatelite(t)
			: { fillOpacity: ESTILO_TESELAS.relleno, weight: pesoTeselas(), opacity: t? opacidadBorde(t) : ESTILO_TESELAS.opacidadResto });
	}
}

let escuchaZoomTeselas = false;
function inicializarTeselas() {
	// grosor de los bordes según el zoom (dic-26): se ajusta al terminar cada zoom
	if (!escuchaZoomTeselas) {
		Mimapa.on('zoomend', ajustarPesoTeselas);
		escuchaZoomTeselas = true;
	}
	pesoAplicado = null;
	// devuelvo la capa GEOJSON para las teselas
	return new GeoJSON(null, {
		// simplificación al pintar (dic-26; ver ESTILO_TESELAS)
		smoothFactor: ESTILO_TESELAS.smoothFactor,
		// registro la capa de Leaflet de cada tesela en cuanto se crea
		onEachFeature: function(feature, layer) {
			Sesion.tesPintadas[feature.properties.iri] = layer;
		},
		style: function(feature) {			
			if (Sesion.estado.mapType === config.mapConfig.mapType[1]) // capa satélite
				return estiloTeselaSatelite(Datos.teselas[feature.properties.iri]);
			else {
				// recupero objeto tesela
				const otes = Datos.teselas[feature.properties.iri];
				return {
					fillColor: colorTesela(otes, false), // color de relleno  
					weight: pesoTeselas(),
					opacity: opacidadBorde(otes),
					color: colorTesela(otes, true), // color de borde
					fillOpacity: ESTILO_TESELAS.relleno // dic-26: antes 0,3; con las parcelas encima, el mapa quedaba apagado
				};
			}
		}
	}).addTo(Mimapa);
}
// dic-26: porcentaje de cada taxón filtrado en una tesela de monte ([{ind, porc}], sólo los que están)
function coincidenciasTaxones(tesela, tesusos) {
	const coinc = [];
	for (let ind =0; ind < Sesion.taxones.length; ind++) {
		const tx = Sesion.taxones[ind];
		// calculo porcentaje de cada taxón filtrado para la tesela				
		let porc = 0;
		// cada mapa está anotado con los taxones de su inventario (MCA: IFN2; MFE50 y COS: IFN3; MFE25: IFN4): uso la
		// correspondencia de las expuris de tx con ese inventario
		const corr = Sesion.taxonesCorrExpuris[ind] || {};
		const txexpuris = conjuntoExpuris(corr[taxaMapa(tesela.mapa)]);
		//const txexpurisifn3 = corrtxmulti? corrtxmulti[ind] : correspondenciaTaxonMulti(Datos.taxones[tx].expuris, "ifn3");
		if (tesela.infoSpecies) { // caso español, analizo especies de la tesela
			const infosar = Array.isArray(tesela.infoSpecies)? tesela.infoSpecies : [ tesela.infoSpecies ];
			for (let is of infosar) {
				// si hay coincidencia con la especie filtrada, adentro
				if (txexpuris.has(is.species))
					porc += is.percOccupation;
			}
		}
		else if (tesela.infoSoil) { // 2021-05-24 revisión caso portugués, la información de especie puede estar en el uso...
			const infosoilar = Array.isArray(tesela.infoSoil)? tesela.infoSoil : [ tesela.infoSoil ];
			// tesela agregada con porcentajes de uso
			for (let isoil of infosoilar) {
				if (Datos.usos[isoil.soilUse] && Datos.usos[isoil.soilUse].species) {
					const spa = Array.isArray(Datos.usos[isoil.soilUse].species)? Datos.usos[isoil.soilUse].species : [Datos.usos[isoil.soilUse].species];
					// si hay coincidencia con la especie filtrada, adentro
					if (spa.some(sp => txexpuris.has(sp)))
						porc += isoil.percOccupation;
				}
			}			
		}
		else { // caso portugués, no es tesela agregada => utilizo sin más el uso
			for (let tuso of tesusos) {
				if (Datos.usos[tuso] && Datos.usos[tuso].species) {
					const spa = Array.isArray(Datos.usos[tuso].species)? Datos.usos[tuso].species : [ Datos.usos[tuso].species ];
					if (spa.some(sp => txexpuris.has(sp)))
						porc = 70; // pongo 70 por defecto (no puedo deducir más)
				}		
			}
		}				
		if (porc > 0)
			coinc.push({ ind: ind, porc: porc });
	}
	return coinc;
}
// dic-26: las expuris se miran en un Set (conjuntoExpuris, de taxons.js): con includes, pintar con un taxón grande era muy lento
const TESELAS_SIN_USO_AVISADAS = new Set();
function colorTesela(tesela, esBorde, comoMapaNormal) {
	// capa satélite (por el cambio de color desde taxon); comoMapaNormal: el color del mapa normal (dic-26, para los velos de satélite)
	if (!comoMapaNormal && Sesion.estado.mapType === config.mapConfig.mapType[1]) // capa satélite
		return esBorde? config.colores[config.coltesimpind][1] : config.colores[config.coltesimpind][6];	
	
	// caso por defecto
	// ¿hay uso?
	if (tesela.soilUse == undefined || Datos.usos[config.forestuse] == undefined) {
		// dic-26: las teselas del MCA sin uso son de la fuente (Bizkaia y otras once sin atributos, y los grupos que forman en
		// L2 y L3; ver INCIDENCIAS.md del MCA): se pintan sin datos y sin aviso. Las demás avisan una sola vez cada una
		if (tesela.soilUse == undefined && tesela.mapa !== 'mca' && !TESELAS_SIN_USO_AVISADAS.has(tesela.iri)) {
			TESELAS_SIN_USO_AVISADAS.add(tesela.iri);
			console.warn("PROBLEMA CON USO DE TESELA "+tesela.iri);
		}
		if (Datos.usos[config.forestuse] == undefined)
			console.warn("PROBLEMA CON LOS DATOS DE USOS DEL DATASET");
		// devuelvo un color, en cualquier caso
		if (esBorde)
			return config.colores[config.colindefind][4];
		else
			return config.colores[config.colindefind][3];
	}
	
	// incluyo los usos de la tesela en un array
	const tesusos = Array.isArray(tesela.soilUse)? tesela.soilUse : [ tesela.soilUse ];

	// niveles por defecto
	let nivBorde = 3;
	let nivNormal = 2;
	let nivFiltrado = 7;
	let nivNoFiltrado = 1;
	let nivBordeNoFiltrado = 2;
	
	// valores por defecto
	let ind0 = config.colindefind; // valor por defecto (color gris)
	let ind1 = esBorde? nivBorde : nivNormal; // valor por defecto (intensidad)
	
	// compruebo tipo de uso
	//if (Datos.usos[config.forestuse].expuris.filter(uuri => tesusos.includes(uuri)).length > 0) { // uso forestal
	if (tesela.forestal) { // uso forestal
		// SELECCIÓN DE COLORES SI HAY FILTRO DE TAXÓN
		if (Sesion.taxones.length > 0) {	
			const coinc = coincidenciasTaxones(tesela, tesusos);
			// color de cada taxón (relleno con un 10% de bonus, saturando al 100%) y, si hay varios, mezcla ponderada por su
			// porcentaje en la tesela (dic-26; antes, a partes iguales)
			if (coinc.length > 0) {
				const paleta = c => config.colores[Sesion.taxonesColores[c.ind]];
				const cols = coinc.map(c => esBorde? paleta(c)[nivBorde] : getColor(c.porc + 10, 100, paleta(c)));
				return getColorMix(cols, coinc.map(c => c.porc));
			}
		}
		// SELECCIÓN DE COLOR SIN FILTRO DE TAXÓN
		ind0 = config.coltesforind; // verde claro (color de teselas de monte)
		// ajuste segundo índice		
		ind1 = esBorde? nivBorde : 5;
	}
	else if (config.grassuse && Datos.usos[config.grassuse] && Datos.usos[config.grassuse].expuris.find(uuri => tesusos.includes(uuri))) { // pastos
		ind0 = config.coltespasind; // salvia (color homogéneo de los pastos de todos los mapas; dic-26)
		// la salvia es poco saturada: relleno dos tonos más que los demás usos (dic-26: con el tono 3 se confundía con el
		// improductivo); el borde, en el tono 3, de luminosidad parecida al del monte (verde 3), para que no se remarque más
		ind1 = esBorde? 3 : 4;
	}
	else if (Datos.usos[config.treelessuse].expuris.find(uuri => tesusos.includes(uuri))) { // uso sin árboles
		ind0 = config.coltesforind; // verde (color de teselas de monte)
		ind1 = esBorde? nivBorde : 1; // verde muy claro
	}
	else if (Datos.usos[config.agricuse].expuris.find(uuri => tesusos.includes(uuri))) { // uso agrícola
		ind0 = config.coltesagrind; // arena (dic-26)
		ind1 = esBorde? nivBorde : nivNormal;
	}
	else if (Datos.usos[config.impruse].expuris.find(uuri => tesusos.includes(uuri))) { // improductivo
		ind0 = config.coltesimpind; // gris
		ind1 = nivNormal; // dic-26: borde del mismo tono que el relleno (carreteras y caminos del MFE25, que son teselas estrechas)
	}
	else if (Datos.usos[config.wetlanduse].expuris.find(uuri => tesusos.includes(uuri))) // humedal-agua
		ind0 = config.colteshumind; // azul
	
	// devuelvo color
	return config.colores[ind0][ind1];
}
// dic-26: para agrupar los usos de la vista general (L3)
// uso forestal (monte arbolado o desarbolado, pastos incluidos)
function usoForestal(uuri) {
	return [config.forestuse, config.treelessuse].some(t => Datos.usos[t] && Datos.usos[t].expuris.includes(uuri));
}
// grupo de un uso: su antecesor del mismo esquema en el nivel config.nivelGrupoUsos[esquema] (1, la raíz del esquema, por omisión):
// Clas111 -> Clas11 «Monte arbolado» (MFE25), Use111 -> Use110 (MFE50), Use5111 -> Use5110 «Bosques de frondosas» (COS2018, nivel 3); el propio uso si
// no tiene antecesores en su esquema (MCA)
function grupoUso(uuri) {
	const esquema = Datos.usos[uuri].scheme;
	const cadena = [uuri];
	for (;;) {
		const u = Datos.usos[cadena[cadena.length - 1]];
		const p = u.superclasses.find(s => Datos.usos[s] && Datos.usos[s].scheme === esquema);
		if (p === undefined || cadena.includes(p))
			break;
		cadena.push(p);
	}
	const nivel = (config.nivelGrupoUsos && config.nivelGrupoUsos[esquema]) || 1;
	return cadena[Math.max(cadena.length - nivel, 0)];
}
// dic-26: taxones seleccionados que están en un uso del suelo (COS: «Bosques de Pinus pinea»...). Como para el color, se compara
// con la correspondencia de cada taxón en la taxonomía del mapa (el COS está anotado con la del IFN3); antes se miraban las expuris
// del taxón tal cual y un taxón del IFN4 no coincidía nunca
function taxonesDelUso(uso, mapa) {
	const u = Datos.usos[uso];
	if (!u || !u.species)
		return [];
	const spa = Array.isArray(u.species)? u.species : [u.species];
	const txm = taxaMapa(mapa);
	const incs = [];
	Sesion.taxones.forEach((tx, ind) => {
		const corr = Sesion.taxonesCorrExpuris[ind] || {};
		const expuris = corr[txm]? conjuntoExpuris(corr[txm]) : conjuntoExpuris(Datos.taxones[tx].expuris);
		if (spa.some(sp => expuris.has(sp)))
			incs.push(tx);
	});
	return incs;
}

function popupTesela(tesela) {
	// preparo plantilla para el mustache
	let patchtemp = {};
	patchtemp.iri = tesela.iri;

	// preparo texto del popup para todas las teselas
	const prtiri = applyPrefix(tesela.iri,  config.prefixes);
	// dic-26: sin el prefijo de la IRI («patch-», «original-», «cos2018-»): «Tesela L3-14-20003660»
	const prid = uriToLiteral(tesela.iri).replace(/^(patch|original|cos2018)-/, '');
	patchtemp.patch = getLiteral(dict.patch) + ' ' + prid;
	
	// fuente
	const mapa = tesela.mapa || (prtiri.startsWith("pcos")? config.mapaPortugal : "mfe50");
	patchtemp.source = mapa === config.mapaPortugal? getLiteral(dict.sourcecos2018)
		: getLiteral(dict["source" + mapa] || dict.sourcemfe50);
	// dic-26: fecha de la toma de datos del mapa: la de la provincia de la tesela (la del identificador: 31-1002, L3-08-…) o
	// de su comunidad si se conoce; si no, el periodo en que se hizo el mapa (data/fechasMapas.json)
	const fm = fechasMapas[mapa];
	if (fm) {
		const cod = (prid.match(/^(?:L[23]-)?(\d{1,2})-\d/) || [])[1];
		const fecha = (cod && fm.provincias && fm.provincias[cod.padStart(2, '0')]) || fm.todas;
		if (fecha)
			patchtemp.dataCapture = firstUppercase(getLiteral(fm.tipo === 'publicacion'? dict.publishedIn : dict.dataCapture)) + ' ' + fecha; // dic-26: todas las líneas de la cabecera del popup empiezan con mayúscula
	}
	
	// obtengo etiqueta provincia y fecha toma de datos
	if (tesela.province && Datos.provs[tesela.province]) {
		// etiqueta
		if (Datos.provs[tesela.province].label)
			patchtemp.prov = firstUppercase(getLiteral(dict.provinceof)) + ' ' + getLiteral(Datos.provs[tesela.province].label);
	}
	// área
	patchtemp.area = getLiteral(dict.area)+": "+Number((tesela.area/10000).toFixed(2)).toLocaleString(getPreferredLang())+" ha";
	
	// uso del suelo
	// 2021-07-19 reajuste uso del suelo
	if (tesela.infoSoil) {
		const infosoilar = Array.isArray(tesela.infoSoil)? tesela.infoSoil : [tesela.infoSoil];
		let filas = [];
		for (let isoil of infosoilar) {
			if (Datos.usos[isoil.soilUse]) {
				let etuso = getLiteral(Datos.usos[isoil.soilUse].label);
				let destacado = false; // uso con alguno de los taxones seleccionados (no se agrupa en la vista general)
								
				// si hay taxones seleccionados y coincide con el uso, reformateo etuso
				if (Sesion.taxones.length > 0) {
					const incs = taxonesDelUso(isoil.soilUse, tesela.mapa);
					// formateo las coincidencias en las listas expandidas de especies
					if (incs.length > 0) {
						destacado = true;
						etuso += ' ('
						for (let espuri2 of incs) {
							// incluyo nombre especie 2
							etuso += '<strong>' + getTaxonLabel(espuri2, Sesion.nomci, true) + '</strong>, ';
						}
						// reemplazo final...
						etuso += ')';						
						etuso = etuso.replace(", )", ")");
					}
				}
				
				const vinf = 10*Math.floor(isoil.percOccupation/10);
				const vsup = 10*Math.ceil(isoil.percOccupation/10);
				const vtexto = vinf == vsup? vsup + "%" : vinf + "-" + vsup + "%";
				let fila = {
					porc: isoil.percOccupation,
					texto: "<br> - " + etuso + ": " + vtexto,
					uso: isoil.soilUse,
					destacado: destacado,
				}
				// incluyo fila
				filas.push(fila);
			}			
		}
		if (filas.length > 0) {
			patchtemp.haySoilUses = true;
			patchtemp.soilUses = [];
			// ordeno filas por porcentaje
			filas = filas.sort((a, b) => b.porc - a.porc);
			// dic-26: en las teselas agregadas (L2 y L3) los usos de menos del 10% (salvo el principal y los de los taxones
			// seleccionados) van en dos filas como mucho: los de monte (arbolado y desarbolado) juntos, como «Monte» o, si son
			// todos del mismo uso de segundo nivel, con ese (Monte arbolado...); y los demás, con su uso de ILU de nivel superior
			// («Terreno agrícola», «Terreno agrícola y territorios artificiales») o, si son de más de dos, «Otros usos». Un solo
			// uso se queda como está
			if (/^L[23]-/.test(prid) && filas.length > 3) {
				const resto = filas.filter((f, i) => i > 0 && f.porc < 10 && !f.destacado);
				filas = filas.filter(f => !resto.includes(f));
				const rango = porc => {
					const vinf = 10*Math.floor(porc/10), vsup = 10*Math.ceil(porc/10);
					return vinf == vsup? vsup + "%" : vinf + "-" + vsup + "%";
				};
				const minus = t => t.charAt(0).toLowerCase() + t.slice(1);
				const fila = (texto, fs) => ({ porc: fs.reduce((acc, f) => acc + f.porc, 0),
					texto: "<br> - " + texto + ": " + rango(fs.reduce((acc, f) => acc + f.porc, 0)) });
				const nUsos = (fs, otros) => getLiteral(otros? dict.otherNUses : dict.nUses).replace('{n}', fs.length);
				const nuevas = [];
				// monte
				const monte = resto.filter(f => usoForestal(f.uso));
				if (monte.length == 1)
					nuevas.push(monte[0]);
				else if (monte.length > 1) {
					const grupos = new Set(monte.map(f => grupoUso(f.uso)));
					const g = grupos.size == 1? [...grupos][0] : null;
					// «otros n usos» si ya se lista aparte algún uso del mismo conjunto
					const yaHay = filas.some(f => f.uso && usoForestal(f.uso) && (g === null || grupoUso(f.uso) === g));
					const etiqueta = g !== null? getLiteral(Datos.usos[g].label) : firstUppercase(getLiteral(dict.forestLandMonte));
					nuevas.push(fila(etiqueta + " (" + nUsos(monte, yaHay) + ")", monte));
				}
				// el resto
				const otros = resto.filter(f => !usoForestal(f.uso));
				if (otros.length == 1)
					nuevas.push(otros[0]);
				else if (otros.length > 1) {
					const tops = [...new Set(otros.map(f => Datos.usos[f.uso].top).filter(t => t && Datos.usos[t]))];
					let etiqueta;
					if (tops.length == 1 || tops.length == 2)
						etiqueta = tops.map((t, k) => k == 0? getLiteral(Datos.usos[t].label) : minus(getLiteral(Datos.usos[t].label)))
							.join(' ' + getLiteral(dict.and) + ' ') + " (" + nUsos(otros, false) + ")";
					else
						etiqueta = firstUppercase(getLiteral(dict.otherUses)) + " (" + otros.length + ")";
					nuevas.push(fila(etiqueta, otros));
				}
				filas = filas.concat(nuevas.sort((a, b) => b.porc - a.porc)); // las agrupadas, detrás
			}
			for (let fila of filas)
				patchtemp.soilUses.push(fila.texto);
		}
	} else if (tesela.soilUse) { // caso por defecto
		// extraigo primer uso válido
		const uuri = Array.isArray(tesela.soilUse)? tesela.soilUse[0] : tesela.soilUse;
		if (uuri != null && Datos.usos[uuri] != undefined) {// si hay uri, muestro
			let etuso = getLiteral(Datos.usos[uuri].label); // etiqueta por defecto	
			// 2021-07-19 caso usos portugueses con especies
			if (Sesion.taxones.length > 0 && Datos.usos[uuri].species != undefined) {
				const incs = taxonesDelUso(uuri, tesela.mapa);
				// formateo las coincidencias en las listas expandidas de especies
				if (incs.length > 0) {
					etuso += ' ('
					for (let espuri2 of incs) {
						// incluyo nombre especie 2
						etuso += '<strong>' + getTaxonLabel(espuri2, Sesion.nomci, true) + '</strong>, ';
					}
					// reemplazo final...
					etuso += ')';						
					etuso = etuso.replace(", )", ")");
				}
			}			
			// incluyo etiqueta
			patchtemp.soilUse = getLiteral(dict.soiluse)+': ' + etuso;
		}
	}
	
	// cobertura arbórea (teselas de monte)
	if (tesela.canopyCoverTreesPercent)
		patchtemp.canopyCover = getLiteral(dict.canopycovertrees)+": "+Math.round(getLiteral(tesela.canopyCoverTreesPercent))+"%";

	// especies (teselas de monte)
	if (tesela.infoSpecies) {
		// incluyo infospecies en un array si hace falta para el análisis
		const infosar = Array.isArray(tesela.infoSpecies)? tesela.infoSpecies : [tesela.infoSpecies];	
		let filas = [];
		for (let i=0; i<infosar.length; i++) {
			// cojo elemento infoSpecies
			const is = infosar[i];			
			if (Datos.taxones[is.species]) {
				let nesp = getTaxonLabel(is.species, Sesion.nomci, true);
				// si hay taxones seleccionados, ajusto formateo si procede
				if (Sesion.taxones.length > 0) {
					let incs = [];
					for (let tx of Sesion.taxones) {
						// el mapa está anotado con los taxones de su inventario
						const txm = taxaMapa(tesela.mapa);
						if (is.species === correspondenciaTaxon(tx, txm)) // coincidencia!
							nesp = '<strong>' + nesp + '</strong>';
						else if (conjuntoCorrespondencia(tx, txm).has(is.species))
							incs.push(tx);			
					}
					// formateo las coincidencias en las listas expandidas de especies
					if (incs.length > 0) {
						nesp += ' (';
						for (let espuri2 of incs) {
							// incluyo nombre especie 2
							nesp += '<strong>' + getTaxonLabel(espuri2, Sesion.nomci, true) + '</strong>, ';							
						}
						// reemplazo final...
						nesp += ')';						
						nesp = nesp.replace(", )", ")");
					}
				}				
				// preparo fila				
				const vinf = 10*Math.floor(is.percOccupation/10);
				const vsup = 10*Math.ceil(is.percOccupation/10);
				let vtexto = is.sinPorcentaje? "" : (vinf == vsup? vsup + "%" : vinf + "-" + vsup + "%");
				// 2024-6 incluyo devStage
				if (is.devStage)
					vtexto += " (" + getLiteral(is.devStage).toLowerCase() + ")";
				let fila = {
					porc: is.percOccupation,
					texto: "<br> - " + nesp + (vtexto? ": " + vtexto : ""),
				}
				// incluyo fila
				filas.push(fila);
			}			
		}
		if (filas.length > 0) {
			patchtemp.hayInfoSpecies = true;
			patchtemp.infoSpecies = [];
			// ordeno filas por porcentaje
			filas = filas.sort((a, b) => b.porc - a.porc);
			for (let fila of filas)
				patchtemp.infoSpecies.push(fila.texto);
		}
	}
	// obtengo el popup y lo devuelvo
	return Mustache.render(patchPopupTemplate, patchtemp);
}


function pintarTeselas(turis) {
	// teselas a pintar en GeoJSON (cada tesela una sola vez: ni repetida en turis ni ya pintada)
	const teselas = [];
	const vistas = new Set();
	// teselas que se pintaron antes de tener sus datos (sin uso ni especies) y ya los tienen: toca actualizarlas
	const actualizar = [];
	for (const turi of turis) {
		if (vistas.has(turi))
			continue;
		vistas.add(turi);
		const otes = Datos.teselas[turi];
		if (!otes)
			continue;
		// ya pintada
		if (Sesion.tesPintadas[turi]) {
			if (otes.pintadaSinDatos && !otes.pending) {
				delete otes.pintadaSinDatos;
				actualizar.push(turi);
			}
			continue;
		}
		// geometría de la capa actual de su mapa (L0 y L1 comparten IRI, y también L2 y L3)
		let geometria = otes.geometry;
		if (otes.geometries) {
			const capa = Sesion.infoTeselas.capas? Sesion.infoTeselas.capas[otes.mapa] : Sesion.infoTeselas.capa;
			geometria = otes.geometries[capa] || Object.values(otes.geometries)[0];
		}
		// dic-26: con una capa con "clave" (pocos zooms), su versión simplificada, que se calcula una vez y se guarda
		const cfg = Sesion.infoTeselas.cfgCapas? Sesion.infoTeselas.cfgCapas[otes.mapa] : null;
		if (geometria && cfg && cfg.clave && cfg.simplificar) {
			otes.geomVista = otes.geomVista || {};
			if (!otes.geomVista[cfg.clave])
				otes.geomVista[cfg.clave] = simplificarGeoJSON(geometria, tolCapa(cfg, otes.north));
			geometria = otes.geomVista[cfg.clave];
		}
		// sin geometría no se pinta (se pintará cuando llegue)
		if (!geometria)
			continue;
		if (otes.pending)
			otes.pintadaSinDatos = true;
		teselas.push({
			"type": "Feature",
			"properties": { "iri": turi },
			"geometry": geometria
		});
	}
	
	// actualizo color y popup de las que ya tienen datos
	if (actualizar.length > 0) {
		ajustarColorTeselas(actualizar, true);
		ponerPopupsTeselas(actualizar, true);
	}
	
	if (teselas.length == 0)
		return 0;
	
	// dic-26: se añaden a Leaflet desde una cola, en trozos de TROZO_TESELAS por tarea, cediendo el control al navegador
	// entre uno y otro, para que los lotes no bloqueen el mapa varios cientos de milisegundos (muchos lotes llegan a la vez
	// de la caché y se juntarían en la misma tarea). Las que esperan quedan reservadas (un true en Sesion.tesPintadas): no
	// se piden ni se pintan dos veces, y si la vista cambia antes, la actualización siguiente quita la reserva y no se pintan
	for (const t of teselas) {
		Sesion.tesPintadas[t.properties.iri] = true;
		colaTeselas.push(t);
	}
	capaCola = Layers.tess;
	if (!colaProgramada) {
		colaProgramada = true;
		setTimeout(vaciarColaTeselas, 0);
	}
	
	// devuelvo las teselas pintadas (o a punto de pintarse)
	return teselas.length;
}
const TROZO_TESELAS = 200;
let colaTeselas = [];
let capaCola = null;
let colaProgramada = false;
function vaciarColaTeselas() {
	colaProgramada = false;
	// si se ha rehecho la capa (quitarTeselas), las que quedaban ya no se pintan
	if (Layers.tess !== capaCola) {
		colaTeselas = [];
		return;
	}
	const trozo = [];
	while (trozo.length < TROZO_TESELAS && colaTeselas.length > 0) {
		const t = colaTeselas.shift();
		// sólo las que siguen reservadas
		if (Sesion.tesPintadas[t.properties.iri] === true)
			trozo.push(t);
	}
	if (trozo.length > 0) {
		for (const t of trozo)
			delete Sesion.tesPintadas[t.properties.iri]; // quito la reserva: onEachFeature registra la capa
		// pinto las teselas (onEachFeature registra cada capa en Sesion.tesPintadas)
		capaCola.addData(trozo);
		const pturis = trozo.map(t => t.properties.iri);
		// pongo popups a pturis
		ponerPopupsTeselas(pturis, true);
		// mando al fondo las teselas nuevas, por debajo de parcelas y árboles (dic-26: sólo las nuevas; las ya pintadas
		// siguen al fondo, y llevar al fondo toda la capa en cada lote recorría todas las teselas pintadas)
		for (const turi of pturis)
			Sesion.tesPintadas[turi]?.bringToBack?.();
	}
	if (colaTeselas.length > 0) {
		colaProgramada = true;
		setTimeout(vaciarColaTeselas, 0);
	}
}

function ajustarColorTeselas(turis, todas) { // todas o sólo monte
	//console.log("#teselas ajustar color: " + turis.length);
	//console.time("ajustarColorTeselas");
	
	/* ahora lo calculo al incluir el taxón
	// HAY QUE TENER EN CUENTA QUE EL MFE Y EL COS ESTÁN ANOTADOS CON TX DEL IFN3
	// debido a esto tengo que convertir los taxones expuris de tx al ifn3
	// lo hago aquí para aprovecharlo para todo el lote de teselas (al ser común)
	const corrtxmulti = [];
	for (let tx of Sesion.taxones) 
		corrtxmulti.push( correspondenciaTaxonMulti(Datos.taxones[tx].expuris, "ifn3") );
	*/
	
	// ajusto color tesela a tesela
	for (let turi of turis) {
		// el DataManager precalcula si la tesela es forestal
		if (Sesion.tesPintadas[turi] && typeof Sesion.tesPintadas[turi] === 'object'  && Datos.teselas[turi]) {
			if (todas || Datos.teselas[turi].forestal) {
				// obtengo colores y ajusto estilo
				if (Sesion.estado.mapType === config.mapConfig.mapType[1]) // capa satélite (dic-26): estilo propio
					Sesion.tesPintadas[turi].setStyle(estiloTeselaSatelite(Datos.teselas[turi]));
				else
					Sesion.tesPintadas[turi].setStyle({ fillColor: colorTesela(Datos.teselas[turi], false),
						color: colorTesela(Datos.teselas[turi], true), opacity: opacidadBorde(Datos.teselas[turi]) });
			}		
		}
		/* TODO: previo
		if (Sesion.tesPintadas[turi] && typeof Sesion.tesPintadas[turi] === 'object' && Datos.teselas[turi].soilUse && Datos.usos[config.forestuse]) {
			const tesusos = Array.isArray(Datos.teselas[turi].soilUse)? Datos.teselas[turi].soilUse : [ Datos.teselas[turi].soilUse ];	
			if (todas || Datos.usos[config.forestuse].expuris.filter(uuri => tesusos.includes(uuri)).length > 0) {
				// obtengo colores y ajusto estilo
				const colint = colorTesela(Datos.teselas[turi], false);
				const colext = colorTesela(Datos.teselas[turi], true);
				Sesion.tesPintadas[turi].setStyle( {fillColor: colint, color: colext} );			
			}
		}*/
	}
	
	//console.timeEnd("ajustarColorTeselas");
}

// cambio de idioma, nombre científico o taxones: cierro el popup abierto y pongo los que falten
function ajustarPopupsTeselas(turis, todas) {
	cerrarPopupAbierto(Layers.tess);
	ponerPopupsTeselas(turis, todas);
}
function ponerPopupsTeselas(turis, todas) {
	// ajusto popup tesela a tesela (si son de monte, las del resto no cambian)
	for (let turi of turis) {
		// el DataManager precalcula si la tesela es forestal
		if (Sesion.tesPintadas[turi] && typeof Sesion.tesPintadas[turi] === 'object'  && Datos.teselas[turi]) {
			if (todas || Datos.teselas[turi].forestal) {
				// dic-26: el contenido del popup es una función, que Leaflet llama cada vez que se abre: así no se genera el
				// HTML de miles de popups al pintar (con un taxón seleccionado era lo más lento) y nunca queda desfasado (con
				// otro taxón, idioma o nombre científico), sin tener que regenerarlo
				if (!Sesion.tesPintadas[turi].getPopup()) {
					// pongo popup hago realce
					Sesion.tesPintadas[turi].bindPopup(() => Datos.teselas[turi]? popupTesela(Datos.teselas[turi]) : '')
						.on({
							popupopen: e => realceTesela(e.target, turi, true),
							popupclose: e => realceTesela(e.target, turi, false)
						});
				}
			}
		}
	}
}

function quitarTeselas() {
	traza("Borrando capa de teselas...");
	//console.time("Limpieza de teselas");
	// es algo más rápido eliminar la capa del mapa y cargar una nueva
	Layers.tess.remove(); 
	Layers.tess = inicializarTeselas();
	Layers.tess.bringToBack();
	// inicializo la lista de teselas pintadas
	Sesion.tesPintadas = {};
	// inicializo la lista de teselas con popups para regenerar
	Sesion.tesPopupsRegenerar = {};
	//console.timeEnd("Limpieza de teselas");
}

export { realceTesela, inicializarTeselas, pintarTeselas, ajustarColorTeselas, ajustarPopupsTeselas, popupTesela, quitarTeselas };