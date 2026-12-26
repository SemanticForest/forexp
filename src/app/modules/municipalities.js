/*
   Forest Explorer: capa de municipios (dic-26, fase 6 de la v3)

   - Geometrías: municipalitiesInBox de forestexp (territorio) por celdas de una rejilla de grados propia de cada nivel
     de geometría (config.munisCellDeg), con el nivel según el zoom: L2 (simplificada a 1500 m) por debajo de
     config.zMunisL1, L1 (300 m) hasta config.zMunisL0 y L0 (la de semanticforest) desde ahí. Cada fila trae también el
     nombre y la provincia.
   - Existencias: stockPerMunicipality del inventario activo para toda España de una vez (unas 8000 filas), para todas
     las especies y para cada taxón seleccionado (los taxones los expande la API).
   - Color: el criterio de las provincias (pies, escala lineal relativa, cada taxón con su paleta y mezclados), pero en
     pies por hectárea forestal, para quitar el efecto del tamaño del municipio, y con el percentil 99 nacional de cada
     taxón (entre los municipios donde está) como tope, para que un municipio extremo no aclare los demás; borde con
     los colores de los taxones presentes, como las provincias.
   - Popup: como el de provincia (superficie forestal, pies, área basimétrica, volúmenes y crecimiento, con el
     porcentaje de cada taxón seleccionado).
   - Nombres para el popup de parcela: municipalities(province), cargados al pintar parcelas (asegurarNombresMunis).
*/
import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { provPopupTemplate } from '../data/htmlTemplates.js';

import Mustache from 'mustache';
import { GeoJSON } from 'leaflet';
import { booleanIntersects } from '@turf/turf';

import { Sesion, Datos, Layers, Crafts } from '../main.js';
import { Mimapa } from './map.js';
import { getTaxonLabel } from './taxons.js';
import { val, geomToGeoJSON } from './forestexp.js';
import { getLiteral, getColor, getColorMix, getPreferredLang, ESTILO_SATELITE, pesoMunisSatelite, veloSatelite } from './util.js';


import { logError } from './log.js';
// Datos.munis[iri] = { iri, name, province, bounds: [w, s, e, n], geoms: {nivel: GeoJSON} }
// Datos.munistock[clave de inventario y taxón] = { filas: {municipio: { forestAreaHa, numberTrees, … }}, p99: pies/ha }
const celdasMunis = {};		// promesas de las celdas cargadas, por nivel ("x_y")
const existenciasMunis = {};	// promesas de las existencias cargadas ("ifn|taxón")
const nombresMunis = {};	// promesas de los nombres cargados por provincia
let nivelPintado;		// nivel de geometría de los municipios pintados
let clavePintada;		// inventario y taxones con los que se pintaron
let municipiosPintados = {};	// capa de cada municipio pintado (la guarda enCadaMuni)
let visible = false;
let peticion = 0;		// para descartar cargas que se han quedado viejas


function inicializarMunis() {
	if (!Datos.munis)
		Datos.munis = {};
	if (!Datos.munistock)
		Datos.munistock = {};
	// capa GeoJSON de los municipios
	return new GeoJSON(null, {
		style: estiloMuni,
		onEachFeature: enCadaMuni
	}).addTo(Mimapa);
}

function ifnActivo() {
	return Sesion.estado.ifn? Sesion.estado.ifn : config.ifnVersions[config.ifnVersions.length -1];
}
function nivelMunis(zoom) {
	if (zoom < config.zMunisL1)
		return 2;
	else if (zoom < config.zMunisL0)
		return 1;
	return 0;
}
function claveDatos() {
	// dic-26: con satélite, el grosor del borde va con el zoom; si cambia, se reajusta el estilo
	const sat = Sesion.estado.mapType === config.mapConfig.mapType[1]? '|' + pesoMunisSatelite(Mimapa.getZoom()) : '';
	return ifnActivo() + '|' + Sesion.taxones.join(',') + sat;
}
function clavesTaxon() {
	return ['all', ...Sesion.taxones];
}


// CARGA DE GEOMETRÍAS
function cargarCeldaMunis(nivel, x, y) {
	if (!celdasMunis[nivel])
		celdasMunis[nivel] = {};
	const id = x + '_' + y;
	if (!celdasMunis[nivel][id]) {
		const lado = config.munisCellDeg[nivel];
		const objpars = { level: nivel, lngWest: x * lado, lngEast: (x + 1) * lado, latSouth: y * lado, latNorth: (y + 1) * lado,
			limit: 10000, offset: 0 };
		celdasMunis[nivel][id] = Crafts.getData(config.craftsConfig.queryMunicipalitiesInBox, objpars)
			.then(datos => {
				for (const row of datos.results.bindings) {
					const iri = val(row, 'municipality');
					let muni = Datos.munis[iri];
					if (!muni)
						muni = Datos.munis[iri] = { iri: iri, geoms: {} };
					muni.name = val(row, 'name');
					muni.province = val(row, 'province');
					muni.bounds = ['west', 'south', 'east', 'north'].map(k => Number(val(row, k)));
					if (!muni.geoms[nivel])
						muni.geoms[nivel] = geomToGeoJSON(val(row, 'geom'));
				}
			})
			.catch(error => {
				// sin la celda: la vuelvo a pedir la próxima vez
				delete celdasMunis[nivel][id];
				logError('municipios', error);
			});
	}
	return celdasMunis[nivel][id];
}


// CARGA DE EXISTENCIAS
function cargarExistenciasMunis(ifn, taxon) {
	const id = ifn + '|' + taxon;
	if (!existenciasMunis[id]) {
		const objpars = { ifn: ifn };
		if (taxon !== 'all')
			objpars.taxon = taxon;
		existenciasMunis[id] = Crafts.getData(config.craftsConfig.queryStockMunis, objpars)
			.then(datos => {
				const filas = {};
				for (const row of datos.results.bindings) {
					const fila = {};
					for (const k of ['forestAreaHa', 'numberTrees', 'basalAreaM2', 'volumeWithBarkM3', 'volumeWithoutBarkM3', 'annualIncrementM3',
							'speciesAreaHa']) {
						const v = val(row, k);
						if (v !== undefined)
							fila[k] = Number(v);
					}
					filas[val(row, 'municipality')] = fila;
				}
				// tope de la escala: percentil 99 de los pies por hectárea forestal entre los municipios donde está el taxón
				// (forestAreaHa es la superficie forestal de todo el municipio, también con taxón)
				const dens = [];
				for (const fila of Object.values(filas))
					if (fila.forestAreaHa > 0 && fila.numberTrees > 0)
						dens.push(fila.numberTrees / fila.forestAreaHa);
				dens.sort((a, b) => a - b);
				const p99 = dens.length > 0? dens[Math.floor(0.99 * (dens.length - 1))] : 0;
				Datos.munistock[id] = { filas: filas, p99: p99 };
			})
			.catch(error => {
				delete existenciasMunis[id];
				logError('municipios', error);
			});
	}
	return existenciasMunis[id];
}
function existencias(muni, taxon) {
	const ex = Datos.munistock[ifnActivo() + '|' + taxon];
	return ex? ex.filas[muni.iri] : undefined;
}


// NOMBRES (popup de parcela)
function asegurarNombresMunis(provs) {
	const promesas = [];
	for (const prov of provs) {
		if (!prov || nombresMunis[prov])
			continue;
		nombresMunis[prov] = Crafts.getData(config.craftsConfig.queryMunicipalities, { province: prov })
			.then(datos => {
				for (const row of datos.results.bindings) {
					const iri = val(row, 'municipality');
					if (!Datos.munis[iri])
						Datos.munis[iri] = { iri: iri, geoms: {} };
					Datos.munis[iri].name = val(row, 'name');
					Datos.munis[iri].province = val(row, 'province');
				}
			})
			.catch(error => {
				delete nombresMunis[prov];
				logError('municipios', error);
			});
		promesas.push(nombresMunis[prov]);
	}
	return Promise.all(promesas);
}
function nombreMunicipio(iri) {
	return Datos.munis && Datos.munis[iri]? Datos.munis[iri].name : undefined;
}


// PINTADO
async function cargarMunis() {
	visible = true;
	const mipeticion = ++peticion;
	const nivel = nivelMunis(Sesion.zoom);
	// con otro nivel de geometría, vuelvo a pintar desde cero
	if (nivel !== nivelPintado) {
		Layers.munis.clearLayers();
		municipiosPintados = {};
		nivelPintado = nivel;
	}
	// celdas de la vista
	const lado = config.munisCellDeg[nivel];
	const b = Mimapa.getBounds();
	const promesas = [];
	for (let x = Math.floor(b.getWest() / lado); x <= Math.floor(b.getEast() / lado); x++)
		for (let y = Math.floor(b.getSouth() / lado); y <= Math.floor(b.getNorth() / lado); y++)
			promesas.push(cargarCeldaMunis(nivel, x, y));
	await Promise.all(promesas);
	if (mipeticion !== peticion || !visible)
		return;
	// municipios a la vista con geometría de este nivel
	const vista = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
	const munis = Object.values(Datos.munis).filter(m => m.geoms[nivel] && m.bounds
		&& m.bounds[0] <= vista[2] && m.bounds[2] >= vista[0] && m.bounds[1] <= vista[3] && m.bounds[3] >= vista[1]);
	// existencias de toda España (inventario activo, todas las especies y cada taxón)
	const ifn = ifnActivo();
	await Promise.all(clavesTaxon().map(taxon => cargarExistenciasMunis(ifn, taxon)));
	if (mipeticion !== peticion || !visible || nivel !== nivelPintado)
		return;
	// si han cambiado el inventario o los taxones, reajusto los ya pintados
	const clave = claveDatos();
	if (clave !== clavePintada) {
		clavePintada = clave;
		Layers.munis.eachLayer(layer => layer.setStyle(estiloMuni(layer.feature)));
	}
	// pinto los que faltan
	// los municipios van debajo de parcelas y árboles (comparten el renderer de canvas del mapa, que pinta y atiende
	// los clics en el orden en que se añadieron las capas), como las provincias y las teselas; dic-26: sólo se llevan al
	// fondo los nuevos (los ya pintados siguen allí)
	for (const muni of munis) {
		if (!municipiosPintados[muni.iri]) {
			Layers.munis.addData({ type: 'Feature', geometry: muni.geoms[nivel], properties: { iri: muni.iri } });
			municipiosPintados[muni.iri]?.bringToBack?.();
		}
	}
	// limpieza: quito de la capa los que han quedado lejos (a más de una vista de distancia), porque al cambiar de zoom
	// Leaflet vuelve a proyectar todos los de la capa; siguen en Datos.munis y en la caché para cuando se vuelva
	limpiarMunis(b.pad(1));
}
function limpiarMunis(lejos) {
	const [w, s, e, n] = [lejos.getWest(), lejos.getSouth(), lejos.getEast(), lejos.getNorth()];
	for (const [iri, layer] of Object.entries(municipiosPintados)) {
		const m = Datos.munis[iri];
		if (!m || !m.bounds || m.bounds[0] > e || m.bounds[2] < w || m.bounds[1] > n || m.bounds[3] < s) {
			// si tiene el popup abierto, lo dejo
			if (layer.getPopup() && layer.getPopup().isOpen())
				continue;
			Layers.munis.removeLayer(layer);
			delete municipiosPintados[iri];
		}
	}
}

// cambio de taxones o de estilo: recargo y repinto si la capa está a la vista
function ajustarMunis(restilar) {
	if (!visible)
		return;
	if (restilar)
		clavePintada = undefined;
	cargarMunis();
}

function quitarMunis() {
	visible = false;
	peticion++;
	if (Layers.munis)
		Layers.munis.clearLayers();
	municipiosPintados = {};
	nivelPintado = undefined;
	clavePintada = undefined;
}


// ESTILOS
function piesHa(muni, taxon) {
	const total = existencias(muni, 'all');
	const ex = existencias(muni, taxon);
	if (!total || !ex || !(total.forestAreaHa > 0))
		return 0;
	return ex.numberTrees / total.forestAreaHa;
}
function topeEscala(taxon) {
	const ex = Datos.munistock[ifnActivo() + '|' + taxon];
	return ex && ex.p99 > 0? ex.p99 : 1;
}
function estiloMuni(feature) {
	const sat = Sesion.estado.mapType === config.mapConfig.mapType[1]; // capa satélite
	if (sat)
		return estiloMuniSatelite(Datos.munis[feature.properties.iri]);
	const muni = Datos.munis[feature.properties.iri];
	return {
		fillColor: colorMuni(muni, false),
		weight: 0.6,
		opacity: 1,
		color: colorMuni(muni, true),
		fillOpacity: 0.5
	};
}
// dic-26: con satélite (valores en ESTILO_SATELITE, util.js): velo del color del mapa normal sólo si hay algo (con taxones, si
// tiene alguno) y borde blanco, más fino con zoom bajo
function estiloMuniSatelite(muni) {
	const conTaxones = Sesion.taxones.length > 0;
	// con taxones, sin velo si su presencia es testimonial (por debajo de umbralVelo del tope de su escala)
	const hay = muni && (conTaxones? Sesion.taxones.some(tx => piesHa(muni, tx) >= ESTILO_SATELITE.umbralVelo * topeEscala(tx) && piesHa(muni, tx) > 0)
		: piesHa(muni, 'all') > 0);
	return { fillColor: colorMuni(muni, false), fillOpacity: veloSatelite(hay, conTaxones),
		color: config.colores[config.coltesimpind][1], opacity: ESTILO_SATELITE.opacidadBorde, weight: pesoMunisSatelite(Mimapa.getZoom()) };
}
function colorMuni(muni, esBorde) {
	if (Sesion.taxones.length == 0)
		return esBorde? config.colores[config.colplotind][5] : getColor(piesHa(muni, 'all'), topeEscala('all'), config.colores[config.colplotind]);
	const cols = [];
	const pesos = []; // dic-26: mezcla ponderada por los pies/ha de cada taxón
	for (let ind = 0; ind < Sesion.taxones.length; ind++) {
		const tx = Sesion.taxones[ind];
		const v = piesHa(muni, tx);
		if (v > 0) {
			cols.push(esBorde? config.colores[Sesion.taxonesColores[ind]][5] : getColor(v, topeEscala(tx), config.colores[Sesion.taxonesColores[ind]]));
			pesos.push(v);
		}
	}
	if (cols.length == 0) // sin ninguno de los taxones
		return esBorde? config.colores[config.colplotind][3] : config.colores[config.colplotind][0];
	return getColorMix(cols, pesos);
}
function realceMuni(e) {
	// dic-26: sin realce con zoom alto (desde config.zSinRealceMunis): el municipio ocupa toda la pantalla y lo que se mira son
	// las parcelas y los árboles
	if (Sesion.zoom >= (config.zSinRealceMunis ?? 13))
		return;
	const sat = Sesion.estado.mapType === config.mapConfig.mapType[1];
	// sin bringToFront: subiría el municipio por encima de las parcelas y dejaría de poder pulsarlas
	if (sat) {
		const base = estiloMuniSatelite(Datos.munis[e.target.feature.properties.iri]);
		e.target.setStyle({ weight: base.weight + 1.5, opacity: 1, fillOpacity: base.fillOpacity + ESTILO_SATELITE.veloRealce });
	}
	else
		e.target.setStyle({ weight: 2, fillOpacity: 0.65 });
}
function quitarRealceMuni(e) {
	const layer = e.target;
	if (e.type === "popupclose" || !(layer.getPopup() && layer.getPopup().isOpen()))
		Layers.munis.resetStyle(layer);
}
function enCadaMuni(feature, layer) {
	municipiosPintados[feature.properties.iri] = layer;
	// el popup se genera al abrirlo, con los datos de ese momento
	layer.bindPopup(l => popupMuni(Datos.munis[l.feature.properties.iri]), {maxWidth: 800})
		.on({
			popupopen: realceMuni,
			popupclose: quitarRealceMuni,
			pointerover: realceMuni,
			pointerout: quitarRealceMuni
		});
}


// POPUP
function formatear(v) {
	return Number(v).toLocaleString(getPreferredLang());
}
function popupMuni(muni) {
	const ifn = ifnActivo();
	const temp = {};
	temp.prov = muni.name? muni.name : getLiteral(dict.municipalityType); // los condominios no tienen nombre
	temp.source = getLiteral(dict["source" + ifn]);
	temp.type = getLiteral(dict.municipalityType);
	if (muni.province && Datos.provs[muni.province] && Datos.provs[muni.province].label)
		temp.type += ', ' + getLiteral(dict.provinceof) + ' ' + getLiteral(Datos.provs[muni.province].label);
	// encabezado
	temp.head = ['<th scope="col"></th>'];
	for (const tx of Sesion.taxones)
		temp.head.push('<th scope="col" colspan="2" class="text-end">' + getTaxonLabel(tx, Sesion.nomci, true) + '</th>');
	if (Sesion.taxones.length == 0)
		temp.notabla = true;
	temp.head.push('<th scope="col" class="text-end">' + getLiteral(dict.all) + '</th>');
	temp.rows = [];
	const total = existencias(muni, 'all');
	if (total && total.forestAreaHa > 0) {
		const filas = [
			// con taxón, la superficie de ocupación estimada de sus especies (dic-26: speciesAreaHa, existencias_municipios.py)
			{ prop: 'forestAreaHa', propTaxon: 'speciesAreaHa', head: getLiteral(dict.forestSurfaceHa) },
			{ prop: 'numberTrees', head: getLiteral(dict.numbertrees) },
			{ prop: 'piesHa', head: getLiteral(dict.numberTreesPerForestHa), decimales: 1 },
			{ prop: 'basalAreaM2', head: getLiteral(dict.basalareaM2) },
			{ prop: 'volumeWithBarkM3', head: getLiteral(dict.volumewithbarkM3) },
			{ prop: 'volumeWithoutBarkM3', head: getLiteral(dict.volumewithoutbarkM3) },
			{ prop: 'annualIncrementM3', head: getLiteral(dict.annualIncrementM3) },
			{ prop: 'vccHa', head: getLiteral(dict.volumeWithBarkPerForestHa), decimales: 1 }
		];
		for (const f of filas) {
			const valor = (ex) => f.prop === 'vccHa'? ex.volumeWithBarkM3 / total.forestAreaHa
				: f.prop === 'piesHa'? ex.numberTrees / total.forestAreaHa : ex[f.prop];
			const vtotal = valor(total);
			if (vtotal === undefined || isNaN(vtotal)) // p. ej. el crecimiento en el IFN2
				continue;
			const redondeo = (v) => f.decimales? Math.round(v * 10) / 10 : Math.round(v);
			const row = { head: f.head, els: [] };
			for (const tx of Sesion.taxones) {
				const ex = existencias(muni, tx);
				const v = ex? (f.propTaxon? ex[f.propTaxon] : valor(ex)) : undefined;
				if (v) {
					row.els.push(formatear(redondeo(v)));
					row.els.push(vtotal > 0? ' (' + formatear(Number((100 * v / vtotal).toFixed(1))) + '%)' : '');
				}
				else {
					row.els.push('');
					row.els.push('');
				}
			}
			row.els.push(formatear(redondeo(vtotal)));
			temp.rows.push(row);
		}
	}
	else
		temp.notabla = true;
	// sin superficie forestal en el inventario (o sin datos todavía)
	if (temp.rows.length == 0)
		temp.dataCapture = getLiteral(dict.noForestStock);
	return Mustache.render(provPopupTemplate, temp);
}


// DESCARGA (dic-26)
// municipios que cortan un polígono (GeoJSON), con la geometría del nivel que corresponde al zoom, ordenados por IRI
async function municipiosEnPoligono(poly, bounds, zoom) {
	if (!Datos.munis)
		Datos.munis = {};
	const nivel = nivelMunis(zoom);
	const lado = config.munisCellDeg[nivel];
	const proms = [];
	for (let x = Math.floor(bounds.getWest() / lado); x <= Math.floor(bounds.getEast() / lado); x++)
		for (let y = Math.floor(bounds.getSouth() / lado); y <= Math.floor(bounds.getNorth() / lado); y++)
			proms.push(cargarCeldaMunis(nivel, x, y));
	await Promise.all(proms);
	const res = [];
	for (const muni of Object.values(Datos.munis)) {
		const geom = muni.geoms[nivel];
		if (!geom || !muni.bounds)
			continue;
		const [w, s, e, n] = muni.bounds;
		if (e < bounds.getWest() || w > bounds.getEast() || n < bounds.getSouth() || s > bounds.getNorth())
			continue;
		if (booleanIntersects(geom, poly))
			res.push({ muni: muni, geom: geom });
	}
	return res.sort((a, b) => a.muni.iri.localeCompare(b.muni.iri));
}
// existencias totales (todas las especies) de los municipios de un inventario: { municipio: { forestAreaHa, … } }
async function existenciasTotalesMunis(ifn) {
	if (!Datos.munistock)
		Datos.munistock = {};
	await cargarExistenciasMunis(ifn, 'all');
	return Datos.munistock[ifn + '|all']? Datos.munistock[ifn + '|all'].filas : {};
}


export { inicializarMunis, cargarMunis, ajustarMunis, quitarMunis, asegurarNombresMunis, nombreMunicipio,
	municipiosEnPoligono, existenciasTotalesMunis };
