import config from '../data/config.json';
import dict from '../data/dictionary.json';
import clasesParcela from '../data/clasesParcela.json';
import { plotPopupTemplate } from '../data/htmlTemplates.js';

import Mustache from 'mustache';
import { Circle } from './leaflet.circle-sector.js';

import { Sesion, Datos, Layers, Crafts } from '../main.js';
import { Mimapa } from './map.js';
import { sumMeasureTaxon, sumPropInfoTaxon, getTaxonLabel } from './taxons.js';
import { asegurarNombresMunis, nombreMunicipio } from './municipalities.js';
import { getLiteral, getDate, uriToLiteral, firstUppercase, getColor, getColorMix, getPreferredLang, applyPrefix, ESTILO_SATELITE, cerrarPopupAbierto } from './util.js';
import { LatLng } from 'leaflet';
import { val } from './forestexp.js';

import { logError, traza } from './log.js';
// filtro del control de parcelas (dic-26, fase 5), que se guarda en la URL y se traslada al cambiar de inventario:
// - seguimiento (plotsIn): los inventarios en que tiene que estar medida la parcela, además del activo ("ifn2-ifn4"…)
// - clase (plotClass): un grupo de data/clasesParcela.json; si no tiene códigos en el inventario activo (el IFN2 no tiene
//   clases), no filtra
function inventariosSeguimiento() {
	const req = Sesion.estado.plotsIn;
	return (!req || req === 'all') ? [] : req.split('-').filter(ifnev => config.ifnVersions.includes(ifnev));
}
function grupoClaseActivo(ifn) {
	const clase = Sesion.estado.plotClass;
	if (!clase || clase === 'all')
		return null;
	const grupo = clasesParcela.grupos.find(g => g.id === clase);
	return (grupo && grupo.codes[ifn] && grupo.codes[ifn].length > 0) ? grupo : null;
}
function parcelaVisible(plot) {
	if (!plot)
		return false;
	const ifn = plot.ifn || Sesion.estado.ifn;
	for (const ifnev of inventariosSeguimiento()) {
		if (ifnev !== ifn && !plot['plot' + ifnev])
			return false;
	}
	const grupo = grupoClaseActivo(ifn);
	if (grupo && !grupo.codes[ifn].includes(plot.plotClass))
		return false;
	return true;
}

// colores parcelas
function pasaFiltroParcela(plot, tx) {
	if (!Sesion.taxonesFiltros[tx])
		return true;
	else {
		for (const par in Sesion.taxonesFiltros[tx]) {
			const val = sumMeasureTaxon(plot[par], tx);
			// compruebo si NO pasa el filtro
			if (val < Sesion.taxonesFiltros[tx][par].min || 
					(val > Sesion.taxonesFiltros[tx][par].max && config.maxValuesPlot[par] != Sesion.taxonesFiltros[tx][par].max))
				return false;
		}
		return true;
	}
}
function pasaFiltroPar(plot, par, tx) {
	if (!Sesion.taxonesFiltros[tx])
		return true;
	else {
		if (Sesion.taxonesFiltros[tx][par]) {
			const val = sumMeasureTaxon(plot[par], tx);
			// compruebo si NO pasa el filtro
			if (val < Sesion.taxonesFiltros[tx][par].min || 
					(val > Sesion.taxonesFiltros[tx][par].max && config.maxValuesPlot[par] != Sesion.taxonesFiltros[tx][par].max))
				return false;
		}
		return true;
	}
}

// rehago teniendo en cuenta los filtros de taxón: Sesion.taxonesFiltros
// ESCALA DE COLOR (dic-26): pies por hectárea de la parcela en escala de raíz cuadrada (la densidad de las parcelas está
// muy sesgada: en el IFN4, mediana 387 pies/ha y percentil 99 de 2444), con el percentil 99 nacional de cada taxón e
// inventario como tope (plotDensityPerTaxon; Plantae para todas las especies) y config.ntSatParcela mientras no llega
const topesParcelas = {};	// ifn -> { taxón: p99 }
const cargandoTopes = {};
function cargarTopesParcelas(ifn) {
	if (cargandoTopes[ifn])
		return;
	cargandoTopes[ifn] = Crafts.getData(config.craftsConfig.queryPlotDensity, { ifn: ifn })
		.then(datos => {
			const topes = {};
			for (const row of datos.results.bindings)
				topes[val(row, 'taxon')] = Number(val(row, 'p99NumberTreesPerHa'));
			topesParcelas[ifn] = topes;
			// recoloreo las parcelas ya pintadas de ese inventario
			const puris = Object.keys(Sesion.parPintadas).filter(puri => Datos.parcelas[puri] && Datos.parcelas[puri].ifn === ifn);
			if (puris.length > 0)
				ajustarColorParcelas(puris);
		})
		.catch(error => {
			delete cargandoTopes[ifn];
			logError('parcelas', error);
		});
}
function topeParcela(ifn, tx) {
	if (!topesParcelas[ifn]) {
		cargarTopesParcelas(ifn);
		return config.ntSatParcela;
	}
	const tope = topesParcelas[ifn][tx === config.treeUri? config.txPlantae : tx];
	return tope > 0? tope : config.ntSatParcela;
}
function colorDensidad(nt, ifn, tx, colores) {
	return getColor(Math.sqrt(Math.min(nt / topeParcela(ifn, tx), 1)), 1, colores);
}

function colorParcela(plot) {
	if (Sesion.taxones.length == 0) {
		// miro si hay filtro de treeUri
		if (!pasaFiltroParcela(plot, config.treeUri))
			return { colext: config.coloutext, colint: config.coloutint }; // no pasa el filtro
		else 
			return { colext: config.colores[config.colplotind][8],
				colint: colorDensidad(sumMeasureTaxon(plot.nt, config.treeUri), plot.ifn, config.treeUri, config.colores[config.colplotind]) };	
				//colint: getColor(numArbsTaxon(plot.ntrees, config.treeUri), config.arbsSatParcela, config.colores[config.colplotind]) };	
	}
	else {
		// preinicializo
		let colext = [];
		let colint = [];
		let pesos = []; // dic-26: pies de cada taxón, para ponderar las mezclas
		// extraigo los colores
		for (let ind = 0; ind < Sesion.taxones.length; ind++) {			
			const tx = Sesion.taxones[ind];
			const nttx = sumMeasureTaxon(plot.nt, tx);
			if (nttx > 0 && pasaFiltroParcela(plot, tx)) {
				// incluyo colores
				colext.push( config.colores[Sesion.taxonesColores[ind]][8] );
				colint.push( colorDensidad(nttx, plot.ifn, tx, config.colores[Sesion.taxonesColores[ind]]) );
				pesos.push(nttx);
			}
		}
		// actúo según el resultado
		if (colext.length == 0) 
			return { colext: config.coloutext, colint: config.coloutint }; // no pasa el filtro
		else if (colext.length == 1)
			return { colext: colext[0], colint: colint[0] }; // devuelvo un único color (sin arrays)
		else
			return { colext: getColorMix(colext, pesos), // en el exterior devuelvo mezcla
				colint: colint, pesos: pesos };
	}
}


// refino para no usar secciones en zooms bajos por eficiencia
function ajustarColorParcelas(puris) {
	//console.log("#parcelas ajustar color: " + puris.length);
	//console.time("ajustarColorParcelas");
	// en modo mono no hay secciones, agrego colores
	const modomono = Sesion.zoom < config.zParcelaMulti;
	let repintar = []; // guardo parcelas a repintar (si cambió el número de segmentos)
	for (let puri of puris) {
		if (Sesion.parPintadas[puri]) {
			const plot = Datos.parcelas[puri];
			const { colext, colint, pesos } = colorParcela(plot);
			//const colint = colorParcela(plot, false);
			//const colext = colorParcela(plot, true);
			// ajusto multi
			if (Array.isArray(colint))		
				Sesion.parPintadasMulti[puri] = [colext, getColorMix(colint, pesos)];
			else
				delete Sesion.parPintadasMulti[puri];
			// número de colores
			const newnc = modomono? 1 : Array.isArray(colint)? colint.length : 1;
			const oldnc = Array.isArray(Sesion.parPintadas[puri])? Sesion.parPintadas[puri].length : 1;
			if (newnc != oldnc) { // toca repintar la parcela...
				// quito lo anterior
				if (oldnc == 1)
					Layers.parcs.removeLayer(Sesion.parPintadas[puri]);
				else {
					for (let ppint of Sesion.parPintadas[puri])
						Layers.parcs.removeLayer(ppint);
				}
				// borro y marco para repintar
				delete Sesion.parPintadas[puri];
				repintar.push(puri);
			}
			else { // sólo cambio el color
				if (newnc == 1) {
					const newcolint = Sesion.parPintadasMulti[puri]? Sesion.parPintadasMulti[puri][1] : colint;
					Sesion.parPintadas[puri].setStyle( {fillColor: newcolint, ...bordeParcela(colext, newcolint), fillOpacity: rellenoParcela(newcolint)} );
				}
				else {
					for (let ind=0; ind<Sesion.parPintadas[puri].length; ind++)
						Sesion.parPintadas[puri][ind].setStyle( {fillColor: colint[ind], ...bordeParcela(colext, colint[ind])} );
				}
			}	
		}
	}
	// llamo a repintar
	if (repintar.length > 0) 
		pintarParcelas(repintar);
	//console.timeEnd("ajustarColorParcelas");
}


// dic-26: trazo de las parcelas según el zoom. Con zoom bajo el círculo (350 m de radio) mide unos pocos píxeles y el
// borde de 2 px, oscuro y opaco, era casi todo lo que se veía: borde más fino y algo transparente, para que el mapa de
// debajo pese igual. Se pueden ajustar con config.estiloParcelas ({ zFino, zMedio, pesoFino, pesoMedio, peso, opacidadFino, opacidad })
const ESTILO_PARCELAS = Object.assign({ zFino: 9, zMedio: 10, pesoFino: 1, pesoMedio: 1.5, peso: 2, opacidadFino: 0.7, opacidad: 1 },
	config.estiloParcelas || {});
// dic-26: relleno de las parcelas; las que no pasan el filtro (gris azulado), más tenues, para que destaquen las del taxón
function rellenoParcela(colint) {
	if (colint === config.coloutint) { // fuera del filtro (con satélite, en gris claro, ver bordeParcela, y más tenues con zoom bajo)
		if (satelite())
			return Sesion.zoom <= ESTILO_PARCELAS.zMedio? ESTILO_SATELITE.parcelas.rellenoFueraBajo : ESTILO_SATELITE.parcelas.rellenoFuera;
		return ESTILO_PARCELAS.rellenoFuera ?? 0.5;
	}
	return ESTILO_PARCELAS.relleno ?? 0.75;
}
// dic-26: con la imagen de satélite el borde oscuro de las parcelas no se veía sobre el monte: borde blanco fino y algo transparente
// (más fino con zoom bajo) y, en las que no pasan el filtro, relleno gris claro (el gris azulado no se veía) y sin borde
function satelite() {
	return Sesion.estado.mapType === config.mapConfig.mapType[1];
}
function bordeParcela(colext, colint) {
	if (!satelite())
		return { color: colext };
	if (colint === config.coloutint)
		return { color: '#CFD8DC', opacity: 0, fillColor: '#CFD8DC' };
	const z = Sesion.zoom;
	return { color: '#FFFFFF', opacity: 0.55, weight: z <= ESTILO_PARCELAS.zMedio? 0.6 : (z <= 12? 0.8 : 1.2) };
}
// clave del trazo de las parcelas: si cambia (zoom o mapa base), map.js las repinta (dic-26)
function claveTrazoParcelas(zoom) {
	const sat = satelite();
	return JSON.stringify([estiloParcelas(zoom), sat, sat? (zoom <= ESTILO_PARCELAS.zMedio? 0 : (zoom <= 12? 1 : 2)) : 0]);
}
function estiloParcelas(zoom) {
	const e = ESTILO_PARCELAS;
	if (zoom <= e.zFino)
		return { weight: e.pesoFino, opacity: e.opacidadFino };
	if (zoom <= e.zMedio)
		return { weight: e.pesoMedio, opacity: e.opacidadFino };
	return { weight: e.peso, opacity: e.opacidad };
}

function pintarParcelas(puris) {
	// trazo de las parcelas para el zoom actual (dic-26)
	const trazo = estiloParcelas(Sesion.zoom);
	// cuento num de parcelas pintadas
	let numparcelas = 0;
	// en modo mono no hay secciones, agrego colores
	const modomono = Sesion.zoom < config.zParcelaMulti;
	// pinto las parcelas pendientes
	for (let puri of puris) {
		// sólo pintamos si no estaba la parcela en la capa
		if (!Sesion.parPintadas[puri]) {
			const plot = Datos.parcelas[puri];
			// filtro del control de parcelas
			if (!parcelaVisible(plot))
				continue;
			const pcentro = new LatLng(plot.lat, plot.lng);
			const { colext, colint, pesos } = colorParcela(plot);
			//const colint = colorParcela(plot, false);
			//const colext = colorParcela(plot, true);
			// si hay varios colores...
			if (Array.isArray(colint)) {
				// es multi, guardo colores agregados
				Sesion.parPintadasMulti[plot.iri] = [colext, getColorMix(colint, pesos)];
				if (modomono) { // en modo mono...
					// creo círculo y lo guardo, lo añado al layer group y pongo popup
					Sesion.parPintadas[plot.iri] = new Circle(pcentro, {...trazo, fillColor: Sesion.parPintadasMulti[plot.iri][1],
							...bordeParcela(Sesion.parPintadasMulti[plot.iri][0], Sesion.parPintadasMulti[plot.iri][1]),
							fillOpacity: 0.75, radius: Sesion.radioParPintadas})
						.bindPopup(contenidoPopupParcela(plot.iri), {maxWidth: 800})
						//.on('dblclick ', function(e) { Mimapa.setView([plot.lat, plot.lng], config.zArbol + 2); }) // añado aquí también handler de dblclick 	
						.addTo(Layers.parcs);				
				}
				else { // modo multi			
					// creo un sector circular por color
					const grados = 360/colint.length;
					Sesion.parPintadas[plot.iri] = [];
					for (let ind=0; ind<colint.length; ind++) {
						Sesion.parPintadas[plot.iri].push(
							new Circle(pcentro, {...trazo, fillColor: colint[ind], ...bordeParcela(colext, colint[ind]),
									fillOpacity: 0.75, radius: Sesion.radioParPintadas, startAngle: grados*ind, endAngle: grados*(ind+1)})
								.bindPopup(contenidoPopupParcela(plot.iri), {maxWidth: 800})
								//.on('dblclick ', function(e) { Mimapa.setView([plot.lat, plot.lng], config.zArbol + 2); }) // añado aquí también handler de dblclick 	
								.addTo(Layers.parcs)
						);
					}
				}
			}
			else { // sólo un color
				// creo círculo y lo guardo, lo añado al layer group y pongo popup
				Sesion.parPintadas[plot.iri] = new Circle(pcentro, {...trazo, fillColor: colint, ...bordeParcela(colext, colint),
						fillOpacity: rellenoParcela(colint), radius: Sesion.radioParPintadas})
					.bindPopup(contenidoPopupParcela(plot.iri), {maxWidth: 800})
					//.on('dblclick ', function(e) { Mimapa.setView([plot.lat, plot.lng], config.zArbol + 2); }) // añado aquí también handler de dblclick 	
					.addTo(Layers.parcs);
				// no es multi
				delete Sesion.parPintadasMulti[plot.iri];
			}
			// desmarco regenerar popup
			delete Sesion.parPopupsRegenerar[plot.iri];
			// contabilizo
			numparcelas++;
		}
	}
	// nombres de los municipios de las parcelas para sus popups (dic-26): los pido ya, y el popup los toma al abrirse
	const sinNombre = puris.filter(puri => Datos.parcelas[puri] && Datos.parcelas[puri].muni && !nombreMunicipio(Datos.parcelas[puri].muni));
	if (sinNombre.length > 0)
		asegurarNombresMunis([...new Set(sinNombre.map(puri => Datos.parcelas[puri].prov))]);
	return numparcelas;
}


// dic-26: el contenido del popup de una parcela es una función, que Leaflet llama cada vez que se abre (como en las
// teselas y los municipios): no se genera el HTML de cada parcela (y de cada sector) al pintarla, y nunca queda desfasado
// (otro taxón, idioma, nombre científico o el nombre del municipio, que llega después), sin tener que regenerarlo
function contenidoPopupParcela(puri) {
	return () => Datos.parcelas[puri]? popupParcela(Datos.parcelas[puri]) : '';
}
// ya no hace falta regenerar nada; sólo cierro el popup abierto, que quedaría desfasado (cambio de idioma, nombre científico,
// taxones o filtros)
function ajustarPopupsParcelas(puris) {
	cerrarPopupAbierto(Layers.parcs);
}


// popups parcelas
function popupParcela(plot) {
	// preparo plantilla para el mustache
	let parctemp = {};
	parctemp.piri = plot.iri;
	// nombre parcela
	//parctemp.plot = getLiteral(dict.plot) + " " + applyPrefix(plot.iri, config.prefixes);	
	parctemp.plot = getLiteral(dict.plot) + " " + uriToLiteral(plot.iri, "plot-");
	// fuente
	parctemp.source = getLiteral(dict["source"+plot.ifn]);
	// dataCapture
	if (plot.dataCapture) {
		const dclab = getDate(plot.dataCapture);
		if (dclab)	
			parctemp.dataCapture = firstUppercase(getLiteral(dict.dataCapture)) + " " + dclab; // dic-26: todas las líneas de la cabecera del popup empiezan con mayúscula
	}
	// otherInvs: inventarios con parcela enlazada; dic-26: el botón del dashboard abre la comparación con todos ellos
	const otros = config.ifnVersions.filter(ifnev => ifnev !== plot.ifn && plot["plot" + ifnev]);
	for (const o of otros)
		parctemp[o] = true;
	if (otros.length > 0)
		parctemp.otherInvs = getLiteral(dict.otherinvs) + ": " + otros.map(o => getLiteral(dict[o.toUpperCase()])).join(", ");
	// municipio (su nombre se carga al pintar las parcelas; dic-26)
	if (plot.muni && nombreMunicipio(plot.muni))
		parctemp.muni = firstUppercase(getLiteral(dict.municipalityof)) + ' ' + nombreMunicipio(plot.muni);
	// provincia
	if (plot.prov && Datos.provs[plot.prov]) {
		if (Datos.provs[plot.prov].label)
			parctemp.prov = firstUppercase(getLiteral(dict.provinceof)) + ' ' + getLiteral(Datos.provs[plot.prov].label);
	}
	// encabezado (especies)
	parctemp.head = [];
	parctemp.head.push('<th scope="col"></th>'); // primera celda del encabezado vacío
	// taxones seleccionados (si los hay)
	for (let tx of Sesion.taxones)
		parctemp.head.push( '<th scope="col" colspan="2" class="text-end">' + getTaxonLabel(tx, Sesion.nomci, true) + '</th>' );
	// si no hay taxones seleccionados no pongo tabla
	if (Sesion.taxones.length == 0)
		parctemp.notabla = true;
	// todos los taxones
	parctemp.head.push( '<th scope="col" class="text-end">' + getLiteral(dict.all) + '</th>' );
	// datos
	parctemp.rows = [];	

	// datos de existencias
	// me baso en los árboles/Ha para ver si hay datos de árboles
	const nt = sumMeasureTaxon(plot.nt, config.treeUri);
	if (nt == 0) 
		parctemp.notreedata = true;
	else {
		// preparo objetos para iterar
		const objs = [];
		objs.push( { prop : "nt", head : getLiteral(dict.numbertreesHA) } );
		objs.push( { prop : "ba", head : getLiteral(dict.basalareaM2HA) } );
		objs.push( { prop : "vwb", head : getLiteral(dict.volumewithbarkM3HA) } );
		objs.push( { prop : "vwob", head : getLiteral(dict.volumewithoutbarkM3HA) } );
		// itero
		for (let obj of objs) {
			let row = {};
			row.head = obj.head;
			row.els = [];
			// suma total
			let sumtotal = Number(sumMeasureTaxon(plot[obj.prop], config.treeUri).toFixed(1));
			// taxones seleccionados (si los hay)
			for (let tx of Sesion.taxones) {
				// obtengo suma de la especies
				let sumesp = Number(sumMeasureTaxon(plot[obj.prop], tx).toFixed(1));
				if (sumesp != 0) {
					let val = sumesp.toLocaleString(getPreferredLang());
					let valperc = '';
					// pongo porcentaje
					if (sumtotal > 0) {
						const perc = 100 * sumesp / sumtotal;
						valperc = ' (' + Number(perc.toFixed(1)).toLocaleString(getPreferredLang()) + '%)';				
					}
					// color rojo...
					if (!pasaFiltroPar(plot, obj.prop, tx))
						val = '<span class="text-danger fw-medium">' + val + '</span>';
					row.els.push(val);
					row.els.push(valperc);
				}
				else {
					row.els.push( '' );
					row.els.push( '' );
				}
			}
			// todos los taxones
			const nored = Sesion.taxones.length > 0 || pasaFiltroPar(plot, obj.prop, config.treeUri);
			const cad = nored? sumtotal.toLocaleString(getPreferredLang()) : 
				'<span class="text-danger fw-medium">' + sumtotal.toLocaleString(getPreferredLang()) + '</span>';			
			row.els.push( cad );
			// incluyo fila
			parctemp.rows.push(row);
		}
	}
	
	// obtengo el popup y lo devuelvo
	return Mustache.render(plotPopupTemplate, parctemp);
}


function quitarParcelas() {
	traza("Borrando capa de parcelas...");
	// borro la capa de parcelas
	Layers.parcs.clearLayers();
	// inicializo la lista de parcelas pintadas
	Sesion.parPintadas = {};
	// inicializo la lista de parcelas pintadas con múltiples secciones
	Sesion.parPintadasMulti = {};
	// inicializo la lista de parcelas con popups para regenerar
	Sesion.parPopupsRegenerar = {};
}

export { contenidoPopupParcela, claveTrazoParcelas, estiloParcelas, pintarParcelas, ajustarColorParcelas, ajustarPopupsParcelas, popupParcela, quitarParcelas, parcelaVisible, inventariosSeguimiento, grupoClaseActivo };