import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { provPopupTemplate } from '../data/htmlTemplates.js';

import Mustache from 'mustache';

import { Sesion, Datos, Layers } from '../main.js';
import { Mimapa } from './map.js';
import { numArbsTaxon, sumPropInfoTaxon } from './taxons.js';
import { getLiteral, uriToLiteral, firstUppercase, getColor, getColorMix, getPreferredLang } from './util.js';
import { GeoJSON } from 'leaflet';


let featmunis; // aquí guardo las features de los municipios (ver cargarMunis)
let munispintados = false;

function inicializarMunis() {
	// devuelvo la capa GEOJSON para los municipios
	return new GeoJSON(null, {
		style: estiloMuni,
		onEachFeature: enCadaMuni
	}).addTo(Mimapa);
}

function cargarMunis(pintar) {
	if (!featmunis) {
		// preparo los datos en GeoJSON de los municipios
		featmunis = [];
		const muris = Object.keys(Datos.munis);
		for (let muri of muris) {
			let muni = Datos.munis[muri];
			let mdata = {
				"type": "Feature",
				"properties" : {}
			};
			// sólo incluyo el municipio si hay geometría
			if (muni.geometry) {
				mdata.geometry = muni.geometry;
				mdata.properties = muni;
				// borro redundancia geometrías en properties
				delete mdata.properties.geometry;				
				featmunis.push(mdata);				
			}		
		}
	}
	if (pintar && Layers.munis.getLayers().length == 0) {
		// cargo municipios en la capa
		Layers.munis.addData(featmunis);
		Layers.munis.bringToBack();
		// pongo flag a true
		munispintados = true;
	}
}

function ajustarColorMunis() {
	if (munispintados) {
		for (let fm of featmunis) {
			let layer = Object.values(Layers.munis._layers).find((layer) => layer.feature.properties.iri === fm.properties.iri);
			// reajusto colores
			const colint = (Sesion.estado.mapType === config.mapConfig.mapType[1])?
				config.colores[config.coltesimpind][6] : colorMuni(fm.properties, false);
			const colext = (Sesion.estado.mapType === config.mapConfig.mapType[1])?
				config.colores[config.coltesimpind][1] : colorMuni(fm.properties, true);
			layer.setStyle( {fillColor: colint, color: colext} );
		}
	}
}

function ajustarPopupsMunis() {
	if (munispintados) {
		for (let fm of featmunis) {
			const layer = Object.values(Layers.munis._layers).find((layer) => layer.feature.properties.iri === fm.properties.iri);
			// reajusto popup
			layer.bindPopup(popupMuni(fm), {maxWidth: 800});
		}
	}
}

// ESTILOS MUNICIPIOS
// preparo estilo polígonos
function estiloMuni(fm) {
	if (Sesion.estado.mapType === config.mapConfig.mapType[1]) // capa satélite
	    return {
			fillColor: config.colores[config.coltesimpind][6], // color de relleno  
			weight: 1.5,
			opacity: 1,
			color: config.colores[config.coltesimpind][1],
			dashArray: '1',
			fillOpacity: 0.1
		};
	else 
	    return {
			fillColor: colorMuni(fm.properties, false), // color de relleno  
			weight: 1,//2,
			opacity: 1,
			color: colorMuni(fm.properties, true),
			dashArray: '1',
			fillOpacity: 0.3 //0.4
		};
}
function realceMuni(e) {
	if (Sesion.zoom >= config.zMaxCelda) // TODO: comprobar si es mejor usar otro zoom alternativo
		return; // no hay realce cuando el zoom es muy grande
    const layer = e.target;
	if (Sesion.estado.mapType === config.mapConfig.mapType[1]) // capa satélite
		layer.setStyle({
			weight: 3,
			dashArray: '',
			fillOpacity: 0.2
		});	
	else
		layer.setStyle({
			weight: 2,
			dashArray: '',
			fillOpacity: 0.4
		});
}
function quitarRealceMuni(e) {
    let layer = e.target;
    if (e.type === "popupclose" || !(layer.getPopup() && layer.getPopup().isOpen()))
	    Layers.munis.resetStyle(layer);
}
function enCadaMuni(feature, layer) {
	// pongo popup
	layer.bindPopup(popupMuni(feature), {maxWidth: 800})
		.on({
			popupopen: realceMuni,
			popupclose: quitarRealceMuni
		});
	// eventos de realce y zoom
    layer.on({
        pointerover: realceMuni,
        pointerout: quitarRealceMuni
		//dblclick: zoomProvincia 
    });
}
function popupMuni(feature) {
	let prprops = feature.properties;
		
	// preparo plantilla para el mustache
	let prtemp = {};
	//prtemp.prov = feature.properties.province; // etiqueta con el nombre
	prtemp.prov = getLiteral(feature.properties.label); // etiqueta con el nombre
	
	// incluyo tipo
	prtemp.type = feature.properties.isPortuguese? getLiteral(dict.portugueseRegion) : getLiteral(dict.spanishProvince) ;
	
	// encabezado (especies)
	prtemp.head = [];
	prtemp.head.push('<th scope="col"></th>'); // primera celda del encabezado vacío
	// taxones seleccionados (si los hay)
	for (let tx of Sesion.taxones) {
		let nesp = firstUppercase(getLiteral(Datos.taxones[tx].vulgarName, uriToLiteral(tx)));
		// si hay nombre científico...
		if (Sesion.nomci) {
			nesp = firstUppercase(getLiteral(Datos.taxones[tx].scientificName,	nesp));
			// en cursiva
			nesp = '<i>' + nesp + '</i>';
		}
		prtemp.head.push( '<th scope="col" colspan="2">' + nesp + '</th>' );
	}
	// si no hay taxones seleccionados no pongo tabla
	if (Sesion.taxones.length == 0)
		prtemp.notabla = true;
	// todos los taxones
	prtemp.head.push( '<th scope="col">' + getLiteral(dict.all) + '</th>' );
	// datos
	prtemp.rows = [];	
	
	// datos de existencias
	if (prprops.infoSpecies) {	
		// convierto en array si hace falta para el análisis
		const infosar = Array.isArray(prprops.infoSpecies)? prprops.infoSpecies : [prprops.infoSpecies];	
		// preparo objetos para iterar
		let objs = [];
		objs.push( { "prop" : "numberTrees", "head" : getLiteral(dict.numbertrees) } );
		objs.push( { "prop" : "basalArea", "head" : getLiteral(dict.basalarea) } );
		objs.push( { "prop" : "volumeWithBark", "head" : getLiteral(dict.volumewithbark) } );
		// itero
		for (let obj of objs) {
			let row = {};
			row.head = obj.head;
			row.els = [];
			// suma total (con redondeo)
			let sumtotal = Math.round(sumPropInfoTaxon(infosar, obj.prop, config.treeUri));
			// taxones seleccionados (si los hay)
			for (let tx of Sesion.taxones) {
				// obtengo suma de la especies
				let sumesp = sumPropInfoTaxon(infosar, obj.prop, tx);
				if (sumesp != 0) {
					const val = Number(sumesp).toLocaleString(getPreferredLang());
					let valperc = '';
					// pongo porcentaje
					if (sumtotal > 0) {
						const perc = 100 * sumesp / sumtotal;
						valperc = ' (' + Number(perc.toFixed(1)).toLocaleString(getPreferredLang()) + '%)';				
					}
					row.els.push(val);
					row.els.push(valperc);
				}
				else {
					row.els.push( '' );
					row.els.push( '' );
				}
			}
			// todos los taxones
			row.els.push( Number(sumtotal.toFixed(1)).toLocaleString(getPreferredLang()) );
			// incluyo fila
			prtemp.rows.push(row);	
		}
	}	
	// datos árboles
	if (prprops.ntrees) {
		let row = {};
		row.head = getLiteral(dict.treesinv);
		row.els = [];
		// taxones seleccionados (si los hay)
		for (let tx of Sesion.taxones) {
			const narbs = numArbsTaxon(prprops.ntrees, tx);
			if (narbs > 0) { // si hay árboles...
				const val = Number(narbs).toLocaleString(getPreferredLang());
				let valperc = '';
				// pongo porcentaje de la especie si tengo el número de todos los árboles
				const narbstot = numArbsTaxon(prprops.ntrees, config.treeUri);
				if (narbstot > 0) {
					const perc = 100 * narbs / narbstot;
					valperc = '(' + Number(perc.toFixed(1)).toLocaleString(getPreferredLang()) + '%)';
				}
				row.els.push(val);
				row.els.push(valperc);
			}
			else {
				row.els.push( '' );
				row.els.push( '' );
			}
		}
		// todos los taxones
		row.els.push( numArbsTaxon(prprops.ntrees, config.treeUri).toLocaleString(getPreferredLang()) );
		// incluyo fila
		prtemp.rows.push(row);
	}
	// datos parcelas
	if (prprops.nallplots) {	
		let row = {};
		row.head = getLiteral(dict.plotsinv);
		row.els = [];
		// taxones seleccionados (si los hay)
		for (let tx of Sesion.taxones) {
			if (prprops.nplots && prprops.nplots[tx] && prprops.nplots[tx] > 0) { // si hay parcelas...
				const val = Number(prprops.nplots[tx]).toLocaleString(getPreferredLang());
				let valperc = '';
				// pongo porcentaje de parcelas de la especie
				if (prprops.nallplots > 0) {
					const perc = 100 * prprops.nplots[tx] / prprops.nallplots;
					valperc = '(' + Number(perc.toFixed(1)).toLocaleString(getPreferredLang()) + '%)';
				}
				row.els.push(val);
			}
			else
				row.els.push( '' );			
		}
		// todas las especies
		row.els.push( Number(prprops.nallplots).toLocaleString(getPreferredLang()) );
		// incluyo fila
		prtemp.rows.push(row);
	}
	
	// ¿no hay datos?
	if (prtemp.rows.length == 0)
		prtemp.norows = true;
	
	// obtengo el tooltip y lo devuelvo
	return Mustache.render(provPopupTemplate, prtemp);
}
function colorMuni(prprops, esBorde) {
	// 2021-05-24 cambio en la manera de obtener el color, ahora me baso en infospecies para incluir a Portugal
	let infosar = null;
	if (prprops.infoSpecies)
		infosar = Array.isArray(prprops.infoSpecies)? prprops.infoSpecies : [prprops.infoSpecies];
	if (esBorde) {
		let color = config.colores[config.colplotind][4]; // color por defecto
		// si hay taxones seleccionados el color puede cambiar
		if (Sesion.taxones.length > 0) {
			// preparo colores a mezclar
			let cols = [];
			for (let ind = 0; ind < Sesion.taxones.length; ind++) {
				if (infosar != null && sumPropInfoTaxon(infosar, "numberTrees", Sesion.taxones[ind]) > 0) {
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
		let color = config.colores[config.colplotind][0]; // color por defecto
		// si hay taxones seleccionados el color puede cambiar
		if (Sesion.taxones.length > 0) {
			// preparo colores a mezclar
			let cols = [];
			for (let ind = 0; ind < Sesion.taxones.length; ind++) {
				if (infosar && sumPropInfoTaxon(infosar, "numberTrees", Sesion.taxones[ind]) > 0) {
					// obtengo máximo de árboles de la especie en cuestión		
					const lntrees = _.map(featprovs, function(ft) {
						let num = 0;
						if (ft.properties.infoSpecies) {
							const isar = Array.isArray(ft.properties.infoSpecies)? ft.properties.infoSpecies : [ft.properties.infoSpecies];
							num = sumPropInfoTaxon(isar, "numberTrees", Sesion.taxones[ind]);
						}					
						return num; 
					});
					const ntreesmax = _.max(lntrees);
					// obtengo color y guardo
					const caux = getColor(sumPropInfoTaxon(infosar, "numberTrees", Sesion.taxones[ind]), ntreesmax, config.colores[Sesion.taxonesColores[ind]]);
					cols.push(caux);
				}
			}
			// si hay algún color...
			if (cols.length > 0)
				color = getColorMix(cols);		
		}
		else { // sin especie seleccionada
			if (infosar && sumPropInfoTaxon(infosar, "numberTrees", config.treeUri) > 0) {
				// obtengo máximo de árboles
				const lntrees = _.map(featprovs, function(ft) {
					let num = 0;
					if (ft.properties.infoSpecies) {
						const isar = Array.isArray(ft.properties.infoSpecies)? ft.properties.infoSpecies : [ft.properties.infoSpecies];
						num = sumPropInfoTaxon(isar, "numberTrees", config.treeUri);
					}					
					return num; 
				});
				const ntreesmax = _.max(lntrees);
				color = getColor(sumPropInfoTaxon(infosar, "numberTrees", config.treeUri), ntreesmax, config.colores[config.colplotind]);
			}
		}		
		return color;
	}
}

function quitarMunis() {
	// quito capa de provincias
	Layers.munis.clearLayers();
	Layers.munis.bringToBack();
	// pongo flag a falso
	Sesion.munisCargados = false;
}

export { featmunis, inicializarMunis, cargarMunis, ajustarColorMunis, ajustarPopupsMunis, quitarMunis };