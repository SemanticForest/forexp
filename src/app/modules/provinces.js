import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { provPopupTemplate } from '../data/htmlTemplates.js';

import Mustache from 'mustache';

import { Sesion, Datos, Layers } from '../main.js';
import { Mimapa } from './map.js';
import { sumPropInfoTaxon, getTaxonLabel, correspondenciaTaxonMulti } from './taxons.js';
import { filasPopup } from './filasExistencias.js';
import { getLiteral, getDate, uriToLiteral, firstUppercase, getColor, getColorMix, getPreferredLang, ESTILO_SATELITE, veloSatelite } from './util.js';
import { GeoJSON, DomEvent } from 'leaflet';


let featprovs; // aquí guardo las features de las provincias (ver cargarProvincias)
let provspintadas = false;

function inicializarProvincias() {
	// devuelvo la capa GEOJSON para las provincias
	return new GeoJSON(null, {
		style: estiloProvincia,
		onEachFeature: enCadaProvincia
	}).addTo(Mimapa);
}

function cargarProvincias() {
	// preparo los datos en GeoJSON de las provincias
	featprovs = [];
	const pruris = Object.keys(Datos.provs);
	for (let pruri of pruris) {
		let prov = Datos.provs[pruri];
		let prdata = {
			"type": "Feature",
			"properties" : {}
		};
		// sólo incluyo la provincia si hay geometría
		if (prov.geometry) {
			prdata.geometry = prov.geometry;
			prdata.properties = prov;
			// borro redundancia geometrías en properties
			delete prdata.properties.geometry;				
			featprovs.push(prdata);				
		}		
	}
}

function pintarProvincias() {
	if (!provspintadas && featprovs) {
		// cargo provincias en la capa
		Layers.provs.addData(featprovs);
		Layers.provs.bringToBack();
		// pongo flag a true
		provspintadas = true;
	}
}

function ajustarColorProvincias() {
	if (provspintadas) {
		for (let prov of featprovs) {
			const layer = Object.values(Layers.provs._layers).find((layer) => layer.feature.properties.iri === prov.properties.iri);
			// reajusto estilo
			layer.setStyle( estiloProvincia(prov) );
		}
	}
}

function ajustarPopupsProvincias() {
	if (provspintadas) {
		for (let prov of featprovs) {
			const layer = Object.values(Layers.provs._layers).find((layer) => layer.feature.properties.iri === prov.properties.iri);
			// reajusto popup
			layer.bindPopup(popupProvincia(prov), {maxWidth: 800});
		}
	}
}

// ESTILOS PROVINCIAS
// preparo estilo polígonos
function estiloProvincia(prov) {
	const sat = Sesion.estado.mapType === config.mapConfig.mapType[1]; // capa satélite
	return {
		// dic-26: con satélite (valores en ESTILO_SATELITE, util.js), el relleno del mapa normal como velo, sólo si hay algo que
		// mostrar, y el borde blanco, algo transparente
		fillColor: colorProvincia(prov.properties, false), // color de relleno  
		weight: sat? ESTILO_SATELITE.pesoProvincias : 1,
		opacity: sat? ESTILO_SATELITE.opacidadBorde : 1,
		color: sat? config.colores[config.coltesimpind][1] : colorProvincia(prov.properties, true),
		dashArray: '1',
		fillOpacity: sat? veloProvinciaSatelite(prov.properties) : 0.3
	};
}
function veloProvinciaSatelite(prprops) {
	const ifn = Sesion.estado.ifn? Sesion.estado.ifn : config.ifnVersions[config.ifnVersions.length -1];
	const conTaxones = Sesion.taxones.length > 0;
	// con taxones, sin velo si su presencia es testimonial (por debajo de umbralVelo del máximo de las provincias)
	const hay = conTaxones? Sesion.taxones.some(tx => {
			const d = densidadProvincia(prprops, tx, ifn);
			return d > 0 && d >= ESTILO_SATELITE.umbralVelo * Math.max(...featprovs.map(ft => densidadProvincia(ft.properties, tx, ifn)));
		})
		: densidadProvincia(prprops, config.treeUri, ifn) > 0;
	return veloSatelite(hay, conTaxones);
}
function realceProvincia(e) {
	if (Sesion.zoom >= config.zParcela)
		return; // no hay realce cuando el zoom es muy grande
    const layer = e.target;
	const sat = Sesion.estado.mapType === config.mapConfig.mapType[1]; // capa satélite
	layer.setStyle({
		weight: sat? 3 : 2,
		dashArray: '',
		opacity: 1,
		fillOpacity: sat? veloProvinciaSatelite(layer.feature.properties) + ESTILO_SATELITE.veloRealce : 0.4
	});
}
function quitarRealceProvincia(e) {
    let layer = e.target;
    if (e.type === "popupclose" || !(layer.getPopup() && layer.getPopup().isOpen()))
	    Layers.provs.resetStyle(layer);
}/*
function zoomProvincia(e) {
	Map.fitBounds(e.target.getBounds());
	DomEvent.stopPropagation(e); // para que el mapa no haga doubleClickZoom 
}*/
function enCadaProvincia(feature, layer) {
	// pongo popup
	layer.bindPopup(popupProvincia(feature), {maxWidth: 800})
		// eventos de realce
		.on({
			popupopen: realceProvincia,
			popupclose: quitarRealceProvincia,
    	    pointerover: realceProvincia,
	        pointerout: quitarRealceProvincia
		});
}
function popupProvincia(feature) {
	let prprops = feature.properties;
	const ifn = Sesion.estado.ifn? Sesion.estado.ifn : config.ifnVersions[config.ifnVersions.length -1];
		
	// preparo plantilla para el mustache
	let prtemp = {};
	//prtemp.prov = feature.properties.province; // etiqueta con el nombre
	prtemp.prov = getLiteral(feature.properties.label); // etiqueta con el nombre
	// fuente
	prtemp.source = feature.properties.isPortuguese? getLiteral(dict.sourceifnPT) 
		: getLiteral(dict["source"+ifn]);
	// incluyo tipo
	// dic-26: todas las líneas de la cabecera del popup empiezan con mayúscula
	prtemp.type = firstUppercase(feature.properties.isPortuguese? getLiteral(dict.portugueseRegion) : getLiteral(dict.spanishProvince));
	// dataCapture
	if (prprops[ifn] && prprops[ifn].begins && prprops[ifn].ends) {
		prtemp.dataCapture = firstUppercase(getLiteral(dict.dataCapturefrom)) + getDate(prprops[ifn].begins)
				+ getLiteral(dict.dataCaptureto) + getDate(prprops[ifn].ends);
	}
	// encabezado (especies)
	prtemp.head = [];
	prtemp.head.push('<th scope="col"></th>'); // primera celda del encabezado vacío
	// taxones seleccionados (si los hay)
	for (let tx of Sesion.taxones)
		prtemp.head.push( '<th scope="col" colspan="2" class="text-end">' + getTaxonLabel(tx, Sesion.nomci, true) + '</th>' );
	// si no hay taxones seleccionados no pongo tabla
	if (Sesion.taxones.length == 0)
		prtemp.notabla = true;
	// todos los taxones
	prtemp.head.push( '<th scope="col" class="text-end">' + getLiteral(dict.all) + '</th>' );
	// datos
	prtemp.rows = [];	
	
	// datos de existencias y parcelas (dic-26): las mismas filas, en el mismo orden y con los mismos términos que en los municipios
	// y las zonas (filasExistencias.js)
	const infoSpecies = prprops[ifn]? prprops[ifn].infoSpecies : prprops.infoSpecies;
	const infosar = infoSpecies? (Array.isArray(infoSpecies)? infoSpecies : [infoSpecies]) : [];
	const portugues = feature.properties.isPortuguese;
	const PROPS = { pies: 'numberTrees', ab: 'basalArea', vcc: 'volumeWithBark', vsc: 'volumeWithoutBark', lenas: 'volumeFirewood',
		crecimiento: 'annualIncrement', superficie: 'forestSurface' };
	const suma = (prop, tx) => {
		if (tx === null)
			return sumPropInfoTaxon(infosar, prop, config.treeUri);
		// CASO PORTUGUÉS: mapeo del IFN3 a otros inventarios
		if (portugues && ifn !== "ifn3")
			return correspondenciaTaxonMulti([tx], "ifn3").reduce((s, txpt) => s + sumPropInfoTaxon(infosar, prop, txpt), 0);
		return sumPropInfoTaxon(infosar, prop, tx);
	};
	const valor = (id, tx) => {
		if (id === 'parcelas') {
			const p = prprops[ifn];
			if (!p || !p.nallplots)
				return undefined;
			return tx === null? p.nallplots : (p.nplots && p.nplots[tx]) || 0;
		}
		if (!PROPS[id] || infosar.length == 0)
			return undefined;
		// regiones de Portugal: sólo pies, área basimétrica y volumen con corteza
		if (portugues && !['pies', 'ab', 'vcc'].includes(id))
			return undefined;
		// superficie forestal oficial de la provincia (forestSurfaceHa de ProvinceIfn2/3/4): es el total (en el IFN4, la suma
		// de las especies, estimadas, queda algo por debajo; ver IFN4/INCIDENCIAS.md, secciones 9 y 14)
		if (id === 'superficie' && tx === null && prprops[ifn] && prprops[ifn].forestSurfaceTotal)
			return prprops[ifn].forestSurfaceTotal;
		const v = suma(PROPS[id], tx);
		// sin ningún valor en la provincia no hay dato (p. ej. la superficie del IFN2 de las provincias sin total en la tabla 901)
		if (tx === null && v == 0 && ['superficie', 'lenas', 'crecimiento'].includes(id))
			return undefined;
		return v;
	};
	// en el IFN3 y el IFN4 la superficie por especie es una estimación (dic-26): lo indico con un asterisco y su explicación
	const cabeceras = {};
	if ((ifn === "ifn3" || ifn === "ifn4") && Sesion.taxones.length > 0)
		cabeceras.superficie = getLiteral(dict.forestSurfaceHa) + ' <span class="text-decoration-underline" style="cursor: help;" title="'
			+ getLiteral(dict.forestSurfaceEstimate) + '">*</span>';
	prtemp.rows = filasPopup(valor, Sesion.taxones, { cabeceras });
	
	// ¿no hay datos?
	if (prtemp.rows.length == 0)
		prtemp.norows = true;
	
	// obtengo el popup y lo devuelvo
	return Mustache.render(provPopupTemplate, prtemp);
}
function colorProvincia(prprops, esBorde) {
	// 2021-05-24 cambio en la manera de obtener el color, ahora me baso en infospecies para incluir a Portugal
	const ifn = Sesion.estado.ifn? Sesion.estado.ifn : config.ifnVersions[config.ifnVersions.length -1];
	let infosar = null;
	const infoSpecies = prprops[ifn]? prprops[ifn].infoSpecies : prprops.infoSpecies;
	if (infoSpecies)
		infosar = Array.isArray(infoSpecies)? infoSpecies : [infoSpecies];
	if (esBorde) {
		let color = config.colores[config.colplotind][4]; // color por defecto
		// si hay taxones seleccionados el color puede cambiar
		if (infosar && Sesion.taxones.length > 0) {
			// preparo colores a mezclar
			let cols = [];
			for (let ind = 0; ind < Sesion.taxones.length; ind++) {
				let coincidencia = false;				
				// CASO PORTUGUÉS: mapeo del IFN3 a otros inventarios
				if (!prprops[ifn] && ifn !== "ifn3") {
					// obtengo array con los mapeos
					const txpt = correspondenciaTaxonMulti( [Sesion.taxones[ind]], "ifn3");
					// miro suma si la suma es >0 para coincidencia
					for (const txptel of txpt) {
						if (sumPropInfoTaxon(infosar, "numberTrees", txptel) > 0)
							coincidencia = true;
					}
				}
				else {
					if (sumPropInfoTaxon(infosar, "numberTrees", Sesion.taxones[ind]) > 0) {
						const caux = config.colores[Sesion.taxonesColores[ind]][4];
						cols.push(caux);
					}
				}
				// incluyo color si hay coincidencia
				if (coincidencia) {
					const caux = config.colores[Sesion.taxonesColores[ind]][4];
					cols.push(caux);
				}
			}
			// si hay algún color...
			if (cols.length > 0)
				color = getColorMix(cols);
		}
		return color;
	}
	else { // interior
		// dic-26: pies por hectárea forestal (la superficie forestal oficial de la provincia o, en Portugal, la de las teselas
		// de la clase 5 del COS2018), para quitar el efecto del tamaño, cada taxón contra el máximo de las provincias en
		// escala lineal y con su paleta, mezclados; sin taxones, todas las especies con la paleta por defecto
		let color = config.colores[config.colplotind][0]; // color por defecto
		const taxones = Sesion.taxones.length > 0? Sesion.taxones : [config.treeUri];
		const cols = [];
		const pesos = []; // dic-26: mezcla ponderada por la densidad de cada taxón
		for (let ind = 0; ind < taxones.length; ind++) {
			const dens = densidadProvincia(prprops, taxones[ind], ifn);
			if (dens > 0) {
				const max = Math.max(...featprovs.map(ft => densidadProvincia(ft.properties, taxones[ind], ifn)));
				const paleta = Sesion.taxones.length > 0? config.colores[Sesion.taxonesColores[ind]] : config.colores[config.colplotind];
				cols.push(getColor(dens, max, paleta));
				pesos.push(dens);
			}
		}
		if (cols.length > 0)
			color = getColorMix(cols, pesos);
		return color;
	}
}
// pies por hectárea forestal de un taxón en una provincia o región portuguesa (dic-26)
function densidadProvincia(prprops, tx, ifn) {
	const infoSpecies = prprops[ifn]? prprops[ifn].infoSpecies : prprops.infoSpecies;
	if (!infoSpecies)
		return 0;
	const infosar = Array.isArray(infoSpecies)? infoSpecies : [infoSpecies];
	const sup = prprops[ifn]? prprops[ifn].forestSurfaceTotal : prprops.forestSurfaceTotal;
	if (!(sup > 0))
		return 0;
	let pies = 0;
	// CASO PORTUGUÉS: mapeo del IFN3 a otros inventarios
	if (!prprops[ifn] && ifn !== "ifn3" && tx !== config.treeUri) {
		for (const txpt of correspondenciaTaxonMulti([tx], "ifn3"))
			pies += sumPropInfoTaxon(infosar, "numberTrees", txpt);
	}
	else
		pies = sumPropInfoTaxon(infosar, "numberTrees", tx);
	return pies / sup;
}

function quitarProvincias() {
	// quito capa de provincias
	Layers.provs.clearLayers();
	Layers.provs.bringToBack();
	// pongo flag a falso
	provspintadas = false;
}

export { featprovs, inicializarProvincias, cargarProvincias, pintarProvincias, ajustarColorProvincias, ajustarPopupsProvincias, quitarProvincias };