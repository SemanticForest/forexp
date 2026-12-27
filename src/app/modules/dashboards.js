import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { spinnerTemplate, plotDashboardTemplate, treePopupTemplate, coloresIfnTemplate } from '../data/htmlTemplates.js';

import Mustache from 'mustache';
import bootstrap from "bootstrap/dist/js/bootstrap.bundle.min.js";
import { LatLngBounds, LatLng, LeafletMap, WMSTileLayer, TileLayer, ScaleControl, ZoomControl, Marker, Circle, DomUtil, Canvas, Control } from 'leaflet';
import Chart from 'chart.js/auto';

import { Sesion, Datos, Layers, obtenerURL, cargarURL } from '../main.js';
import { getPlotinfo } from './dataManager.js';
import { getIconoArbol } from './icons.js';
import { getMoreSpecificTaxon, mostrarInfoTaxon, handlerNombreCientifico, getTaxonLabel, correspondenciaTaxon, correspondenciaTaxonMulti, abrirInfoTaxon, botonInfoTaxon } from './taxons.js';
import { uriToLiteral, getLiteral, getDate, firstUppercase, configurarModal, numFijo } from './util.js';
import { initTimedEvent, setEventData, sendTimedEvent, sendEvent } from './events.js';


// dic-26: gráficas y minimapa del dashboard en curso, para destruirlos antes de volver a pintarlo (al cambiar un color,
// el idioma o la parcela se rehace el HTML; sin esto, las instancias anteriores de Chart.js y de Leaflet se quedaban vivas)
let graficasDash = [];
let minimapaDash = null;
// dic-26: especie común a los inventarios que se comparan, como en el informe de zona: el taxón del primero (las subespecies
// del IFN4 o las especies de un grupo del IFN2 se juntan en él), con la etiqueta de su equivalente en el más reciente si hay
// uno solo. Con un inventario, la especie tal cual
function especieComun(sp, ifns) {
	if (ifns.length < 2)
		return sp;
	const k = correspondenciaTaxon(sp, ifns[0]) || sp;
	const rec = ifns[ifns.length - 1];
	if (!k.startsWith(config.prefixes['tx' + rec])) {
		const eq = correspondenciaTaxonMulti([ k ], rec);
		if (eq.length === 1)
			return eq[0];
	}
	return k;
}
// dic-26: aspecto común de las gráficas del Dashboard: la letra de la página, rejilla suave, barras redondeadas y no más anchas
// de lo razonable (con una o dos especies ocupaban todo el ancho) y leyenda con cuadrados
function estiloGraficas(opciones) {
	const fuente = getComputedStyle(document.body).fontFamily;
	Chart.defaults.font.family = fuente;
	Chart.defaults.color = '#495057';
	// (en los valores por defecto de las barras, para que valgan también al cambiar de medida, que cambia los datasets)
	Object.assign(Chart.defaults.datasets.bar, { borderRadius: 3, maxBarThickness: 56 });
	opciones.options.plugins.legend = Object.assign({ labels: { usePointStyle: true, pointStyle: 'rectRounded', boxHeight: 8 } },
		opciones.options.plugins.legend || {});
	for (const [k, eje] of Object.entries(opciones.options.scales || {}))
		eje.grid = Object.assign(k === 'x'? { display: false } : { color: 'rgba(0, 0, 0, 0.06)' }, eje.grid || {});
	opciones.options.scales = Object.assign({ x: { grid: { display: false } } }, opciones.options.scales || {});
	return opciones;
}
function registrarGrafica(ctx, opciones) {
	const g = new Chart(ctx, estiloGraficas(opciones));
	graficasDash.push(g);
	return g;
}
function limpiarDashboard() {
	for (const g of graficasDash)
		g.destroy();
	graficasDash = [];
	if (minimapaDash) {
		minimapaDash.remove();
		minimapaDash = null;
	}
}

async function dashboardParcela() {
	// obtengo iri de la parcela
	const piri = Sesion.estado.etid;
	
	// pongo spinner con mensaje de cargando
	limpiarDashboard();
	document.getElementById("mipagina").innerHTML = spinnerTemplate; 
	window.scrollTo(0, 0);
	
	// inicializo el evento para enviar a GA
	initTimedEvent( { content_type: 'plot', content_id: piri } );
	const logUrls = { cache: 0, red: 0 };

	// pido datos a CRAFTS de la parcela y de sus parcelas en los otros inventarios
	const ifnpar = config.ifnVersions.find(ifnev => piri.startsWith(config.prefixes['p' + ifnev]));
	if (ifnpar) {
		await getPlotinfo(piri, ifnpar, logUrls);
		for (const ifnev of config.ifnVersions) {
			if (ifnev === ifnpar)
				continue;
			const opiris = Datos.parcinfos[piri]["plot" + ifnev];
			if (opiris) {
				for (const opiri of (Array.isArray(opiris)? opiris : [ opiris ]))
					await getPlotinfo(opiri, ifnev, logUrls);
			}
			else if (Sesion.estado.oifns[ifnev])
				delete Sesion.estado.oifns[ifnev];
		}
	}
	// no debería haber ningún otro caso...
	
	//console.log(Datos.parcinfos[piri]);
		
	// actualizo info urls para GA
	setEventData('urls_network', logUrls.red);
	setEventData('urls_cache', logUrls.cache);	
		
	// hago el render
	renderDashboard();
}

function renderDashboard(noTimedEvent) {
	// obtengo iri de la parcela
	const piri = Sesion.estado.etid;
		
	// obtengo edición del ifn
	let ifn = null; // preinicializo
	for (const evifn of config.ifnVersions) {
		if (piri.startsWith(config.prefixes['p'+evifn])) {
			ifn = evifn;
			break;
		}
	}
	
	// objeto datos parcelas
	const ifnobjs = {};

	// si no hay un ifn válido o no hay posición asumo que la parcela no existe...	
	if (!ifn || !Datos.parcinfos[piri].lat) {		
		// lo muestro pasado un segundo (porque puede haber un modal anterior que se esté mostrando)
		setTimeout(function(){	
			// pongo página en blanco
			document.getElementById("mipagina").innerHTML = "";
			// pongo un modal para avisar de que no hay parcela
			const body = getLiteral(dict.errorPlotText) + ' "' + Sesion.estado.etid + '".';
			configurarModal( { vertcent: true, nofooter: true},
				getLiteral(dict.errorPlotTitle), body, null);
			const mimodal = new bootstrap.Modal(document.getElementById('mimodal'));
			mimodal.show();
			// handler para volver una vez que se cierra el modal
			document.getElementById('mimodal').addEventListener('hidden.bs.modal', event => {
				// voy para atrás
				goBack();
			}, { once: true })
		}, 1000);
		return;
	}
	
	// cambio la posición de la sesión a la de la parcela si la de sesión coincide con la posición inicial
	if (!Sesion.estado.loc || (Sesion.estado.loc.lat === config.geolocstart[0] 
			&& Sesion.estado.loc.lng === config.geolocstart[1] && Sesion.estado.loc.z === config.zStart) ) {
		Sesion.estado.loc.lat = Datos.parcinfos[piri].lat;
		Sesion.estado.loc.lng = Datos.parcinfos[piri].lng;
		Sesion.estado.loc.z = config.zMaxCelda;
	}
	
	
	// tengo ifn, lo elimino de Sesion.estado.oifns (si estuviera por error)
	delete Sesion.estado.oifns[ifn];
	
	// actualizo url si hace falta
	if (window.location.href !== obtenerURL())
		history.replaceState(Sesion.estado, "", obtenerURL());	
	
	// aquí guardo los ifns a presentar en el dashboard
	const ifns = [];
	
	// aquí preparo el super-objeto con todos los datos de las parcelas asociadas
	const ifnsobj = {}
	let hayMapa = false; // lo habrá si hay algún árbol que pintar
	for (const ifnev of config.ifnVersions) {
		// NUEVO: sólo incluyo una versión extra si existe y es posible la comparación		
		// dic-26: comparable por pares de inventarios consecutivos (ver comparables, abajo)
		if (ifn === ifnev || (Datos.parcinfos[piri]["plot"+ifnev] && comparables(ifnev, ifn, piri))) {
			const piriev = ifn === ifnev? piri : Datos.parcinfos[piri]["plot"+ifnev];
			// dic-26: sin ficha cargada no la incluyo (no debería pasar: al cambiar de parcela se cargan sus enlazadas)
			if (!Datos.parcinfos[piriev])
				continue;
			ifnsobj[ifnev] = {
				ifn: ifnev,
				ifnlab: getLiteral(dict[ifnev.toUpperCase()]),
				piri: piriev,				
				pinfo: Datos.parcinfos[piriev],
				checked: ifn === ifnev? true : (Sesion.estado.oifns[ifnev] == true)			
			};
			// si se va a presentar...
			if (ifnsobj[ifnev].checked) {
				// incluyo entre los inventarios a comparar
				ifns.push(ifnev);
				// detecto si tiene árboles
				if (ifnsobj[ifnev].pinfo.trees)
					hayMapa = true;
			}
		}
	}
	// dic-26: el popup del mapa pide la comparación con todos los inventarios enlazados; los que no son comparables se ven
	// con su botón y salen de la URL
	if (Object.keys(Sesion.estado.oifns).some(ev => !ifnsobj[ev])) {
		for (const ev of Object.keys(Sesion.estado.oifns))
			if (!ifnsobj[ev])
				delete Sesion.estado.oifns[ev];
		history.replaceState(Sesion.estado, "", obtenerURL());
	}

	// preparo objeto para el render
	const opl = {
		//title: getLiteral(dict.plot) + " " + uriToLiteral(piri, "plot-"),
		nomci: Sesion.nomci,
		hayMapa: hayMapa
	};
	// título de la página (dic-26, como en el informe de zona): la parcela, su municipio y provincia, y su inventario
	{
		const pi = Datos.parcinfos[piri];
		const muni = pi.municipality? getLiteral(pi.municipality) : null, prov = pi.province? getLiteral(pi.province) : null;
		opl.titulo = getLiteral(dict.plot) + ' ' + uriToLiteral(piri, 'plot-');
		opl.subtitulo = [ muni && prov && muni !== prov? muni + ' (' + prov + ')' : (muni || prov), getLiteral(dict[ifn.toUpperCase()]) ]
			.filter(x => x).join(' · ');
	}
	
	// CHECKBOX CON LAS EDICIONES
	if (Object.keys(ifnsobj).length > 1)
		opl.ifnchecks = Object.values(ifnsobj);
	
	// TABLA INICIAL (hacer mejor y para cada inventario a comparar)
	opl.ifnheads = [];
	for (const ifnev of ifns) {
		const ifnhead = {};
		opl.ifnheads.push(ifnhead); // guardo ya
		
		// preparo título y filas
		ifnhead.title = getLiteral(dict.plot) + " " + uriToLiteral(ifnsobj[ifnev].piri, "plot-");
		ifnhead.rows = [];
	
		// preparo cada fila
		// source + color
		let row = {};
		row.head = getLiteral(dict.source);
		// preparo dropdown de colores para cambiar
		const colifnobj = {
			ifn: ifnev,
			color: config.colores[Sesion.colifnind[ifnev]][1],
			colores: []
		}
		const colsno = Object.values(Sesion.colifnind).filter(c => c != Sesion.colifnind[ifnev]);
		const cols = config.coltxinds.filter(c => !colsno.includes(c));
		for (let cind of cols)
			colifnobj.colores.push( {"cind": cind, "label": getLiteral(dict["color"+cind])} );
		const htmlsourcecolor = getLiteral(dict["url"+ifnev]) + Mustache.render(coloresIfnTemplate, colifnobj);
		row.value = htmlsourcecolor;
		ifnhead.rows.push(row);
		ifnhead.titlecolor = colifnobj.color; // guardo también el color del encabezado de la tabla
	
		// dataCapture
		const pinfodc = getDate(ifnsobj[ifnev].pinfo.dataCapture);
		if (pinfodc) {
			row = {};
			row.head = getLiteral(dict.plotDate);
			row.value = pinfodc;
			ifnhead.rows.push(row);
		}
	
		// plotType (IFN3)
		if (ifnsobj[ifnev].pinfo.plotType) {
			row = {};
			row.head = getLiteral(dict.plotType);
			let chunks = ifnsobj[ifnev].pinfo.plotType.split('-');
			let cad = chunks[chunks.length - 1]; // me quedo con el código final
			if (ifnsobj[ifnev].pinfo.plotTypeLabel && getLiteral(ifnsobj[ifnev].pinfo.plotTypeLabel))
				cad += ' - ' + getLiteral(ifnsobj[ifnev].pinfo.plotTypeLabel); // incluyo etiqueta
			row.value = cad;
			ifnhead.rows.push(row);
		}
	
		// soilUse (IFN3)
		if (ifnsobj[ifnev].pinfo.soilUse) {
			row = {};
			row.head = getLiteral(dict.soilUse);
			row.value = getLiteral(ifnsobj[ifnev].pinfo.soilUse);
			ifnhead.rows.push(row);
		}
		
		// canopyCoverPerc (IFN2)
		if (ifnsobj[ifnev].pinfo.canopyCoverPerc) {
			row = {};
			row.head = getLiteral(dict.canopyCover);
			row.value = ifnsobj[ifnev].pinfo.canopyCoverPerc + "%";
			ifnhead.rows.push(row);
		}
	
		// plantCoverPerc (IFN2)
		/*if (ifnsobj[ifnev].pinfo.plantCoverPerc) {
			row = {};
			row.head = getLiteral(dict.plantCover);
			row.value = ifnsobj[ifnev].pinfo.plantCoverPerc + "%";
			ifnhead.rows.push(row);
		}*/
	
		// altitude
		if (ifnsobj[ifnev].pinfo.altitudeM) {
			row = {};
			row.head = getLiteral(dict.altitude);
			row.value = ifnsobj[ifnev].pinfo.altitudeM  + 'm';
			ifnhead.rows.push(row);
		}
	
		// province
		if (ifnsobj[ifnev].pinfo.province) {
			row = {};
			row.head = getLiteral(dict.province);
			row.value = getLiteral(ifnsobj[ifnev].pinfo.province);
			ifnhead.rows.push(row);
		}
		
		// municipality	
		if (ifnsobj[ifnev].pinfo.municipality) {
			row = {};
			row.head = getLiteral(dict.municipality);
			row.value = getLiteral(ifnsobj[ifnev].pinfo.municipality);
			ifnhead.rows.push(row);
		}
		
		// parcela existencias
		if (ifnsobj[ifnev].pinfo.plotexs) {
			row = {};
			row.head = getLiteral(dict.plotexs);
			row.value = '<button iri="' + ifnsobj[ifnev].pinfo.plotexs + '" class="plot btn btn-sm btn-outline-success" type="button"><span class="bi bi-clipboard-data me-1" style="pointer-events: none;"></span>'
				+ getLiteral(dict.viewstockplot) + '</button>';
			ifnhead.rows.push(row);
		}
		
		// parcela comparación
		if (ifnsobj[ifnev].pinfo.plotcomp) {
			row = {};
			row.head = getLiteral(dict.plotcomp);
			row.value = '<button iri="' + ifnsobj[ifnev].pinfo.plotcomp + '" class="plot btn btn-sm btn-outline-success" type="button"><span class="bi bi-clipboard-data me-1" style="pointer-events: none;"></span>'
				+ getLiteral(dict.viewcompplot) + '</button>';
			ifnhead.rows.push(row);
		}	
		
		// parcelas de los otros inventarios que no son comparables con la del foco (dic-26: para los tres inventarios): un
		// botón para verlas en su propio dashboard
		for (const otro of config.ifnVersions) {
			const oiri = ifnsobj[ifnev].pinfo["plot" + otro];
			if (otro === ifnev || ifnsobj[otro] || !oiri)
				continue;
			for (const o of (Array.isArray(oiri)? oiri : [oiri])) {
				row = {};
				row.head = getLiteral(dict["plot" + otro]);
				row.value = '<button iri="' + o + '" class="plot btn btn-sm btn-outline-success" type="button"><span class="bi bi-clipboard-data me-1" style="pointer-events: none;"></span>'
					+ getLiteral(dict["viewplot" + otro]) + '</button>';
				ifnhead.rows.push(row);
			}
		}
	}
	
	// preparo colspanifn, común a todas las tablas
	const colspanifn = ifns.length == 0? '': ' colspan="'+ifns.length+'"';
	
	// extraigo datos del infoSpeciesStock
	const species = [];
	const iriEspecie = {};	// dic-26: etiqueta -> taxón (el de la especie común)
	const measures = [	
		{ 
			id: "numberTreesHa",
			label: getLiteral(dict.numbertreesHA),
			unit: getLiteral(dict.treesHA),
			ndecs: 2
		},
		{ 
			id: "basalAreaM2byHa",
			label: getLiteral(dict.basalareaM2HA),
			unit: "m²/ha",
			ndecs: 2
		},
		{ 
			id: "volumeWithBarkM3byHa",
			label: getLiteral(dict.volumewithbarkM3HA),
			unit: "m³/ha",
			ndecs: 2
		},
		{ 
			id: "volumeWithoutBarkM3byHa",
			label: getLiteral(dict.volumewithoutbarkM3HA),
			unit: "m³/ha",
			ndecs: 2
		}
	];
	const datasets = {}; // uno por cada tipo de medida
	for (const measure of measures) {
		datasets[measure.id] = [];
		for (const evifn of ifns) {
			if (ifnsobj[evifn].pinfo.infoSpeciesStock) {
				// preparo dataset de evifn
				const ds = {
					label: ifnsobj[evifn].ifnlab,
					unit: measure.unit,
					data: [],
					backgroundColor: [],
					//backgroundColor: colsifn[evifn],
					hoverOffset: 4,
					ifn: evifn
				};
				//convierto en array el infoSpeciesStock (si existe)			
				const iss = Array.isArray(ifnsobj[evifn].pinfo.infoSpeciesStock)? 
					ifnsobj[evifn].pinfo.infoSpeciesStock : [ ifnsobj[evifn].pinfo.infoSpeciesStock ];
				for (const issel of iss) {
					// etiqueta de especie
					const spc = especieComun(issel.species, ifns);
					const splab = getTaxonLabel(spc, Sesion.nomci);
					iriEspecie[splab] = spc;
					// si no está en el array, lo incluyo
					if (!species.includes(splab))
						species.push(splab);
					// si existe el valor, lo guardo
					if (issel[measure.id]) {						
						// recupero el índice de la especie
						const ind = species.indexOf(splab);
						if (ds.data[ind]) // para el caso raro en que hay que sumar stock, e.g.: pifn3:40-716-A-3E
							ds.data[ind] += issel[measure.id];
						else				
							ds.data[ind] = issel[measure.id];
					}
				}
				datasets[measure.id].push(ds);
				opl.hayISS = true; // para que lo renderice
			}
		}
	}
	// reajuste colores de cada dataset (indcols lo uso también en las clases diamétricas)
	const indcols = config.indcols[species.length - 1]; // extraigo el array con los índices según el número de especies
	if (opl.hayISS) {
		for (const measure of measures) {
			for (const ds of datasets[measure.id]) {
				//const irowc = indcolifns[ds.label];
				const irowc = Sesion.colifnind[ds.ifn];
				for (const icolc of indcols)
					ds.backgroundColor.push(config.colores[irowc][icolc]);
			}
		}
		// preparo tablaISS
		opl.tisshead = [];
		opl.tissrows = [];
		// cabecera
		//opl.tisshead.push('<th scope="col">' + getLiteral(dict.measure) + '</th>' );
		opl.tisshead.push('<th scope="col"></th>' );
		for (const sp of species) {
			const splab = Sesion.nomci? '<i>' + sp + '</i>' : sp;
			opl.tisshead.push('<th scope="col"' + colspanifn + ' class="text-center">' + splab + botonInfoTaxon(iriEspecie[sp]) + '</th>' );
		}
		if (ifns.length > 1) {
			opl.haytisshead2 = true;
			opl.tisshead2 = [];
			opl.tisshead2.push('<th scope="col"></th>' );
			for (const sp of species) {
				for (const ifnev of ifns)
					opl.tisshead2.push('<th scope="col" class="text-center">' + ifnsobj[ifnev].ifnlab + '</th>' );
			}
		}
		// filas
		for (const measure of measures) {
			const row = {};
			row.head = measure.label;
			row.els = [];
			for (const sp of species) {
				const ind = species.indexOf(sp);
				for (const ifnev of ifns) {
					const ds = datasets[measure.id].find((el) => el.ifn === ifnev);
					if (ds && ds.data[ind])
						row.els.push(numFijo(ds.data[ind], measure.ndecs));
					else
						row.els.push('');
				}
			}
			// incluyo fila medida
			opl.tissrows.push(row);
		}
	}
		
	// extraigo datos de las especies por clase diamétrica
	// reutilizo species, measures, cols y colsifn (REHACER COLORES)
	let valoresDC = []; // valores de clase diamétrica
	const medidasDC = {}; // medidas por especie, ifn y DC
	for (const evifn of ifns) {
		//convierto en array el infoSpeciesByDiameterClass (si existe)
		if (ifnsobj[evifn].pinfo.infoSpeciesByDiameterClass) {
			const isdc = Array.isArray(ifnsobj[evifn].pinfo.infoSpeciesByDiameterClass)? 
				ifnsobj[evifn].pinfo.infoSpeciesByDiameterClass : [ ifnsobj[evifn].pinfo.infoSpeciesByDiameterClass ];
			for (const isdcel of isdc) {
				// sólo tiene sentido si hay especie y clase diamétrica
				if (isdcel.species && isdcel.diameterClass) {			
					// etiqueta de especie
					const splab = getTaxonLabel(especieComun(isdcel.species, ifns), Sesion.nomci);
					// creo objeto de medidasDC de la especie si hace falta
					if (!medidasDC[splab])
						medidasDC[splab] = {};
					// extraigo valor de clase diamétrica
					// número final de la clase (DC5, DC10... también en las IRIs de forestexp)
					const vdc = Number((isdcel.diameterClass.match(/(\d+)$/) || [])[1]);
					// incluyo valor de DC si no estaba
					if (!valoresDC.includes(vdc))
						valoresDC.push(vdc);
					//console.log(evifn +" - " + splab + " - " + vdc);
					// guardo medidas
					for (const measure of measures) {
						const mid = measure.id;
						if (!medidasDC[splab][mid])
							medidasDC[splab][mid] = {};
						if (!medidasDC[splab][mid][evifn])
							medidasDC[splab][mid][evifn] = {};
						if (isdcel[mid]) {
							medidasDC[splab][mid][evifn][vdc] = isdcel[mid];
							opl.hayDC = true; // para que lo renderice
						}
					}
				}
			}
		}
	}
	
	// preparo los datasets de clases diamétricas
	// ordeno valoresDC
	valoresDC = valoresDC.sort((a, b) => a-b);
	const datasetsDC = {}; // uno por tipo de medida
	if (opl.hayDC) {
		for (const measure of measures) {
			datasetsDC[measure.id] = []; // inicializo
			for (const evifn of ifns) {  // TODO: cuidado con esto => HACER STACKING SI HAY VARIOS
				const evifnlab = getLiteral(dict[evifn.toUpperCase()]);
				const irowc = Sesion.colifnind[evifn];
				for (const splab of species) {
					// obtengo índice de la especie para el color
					const icolc = indcols[species.indexOf(splab)];
					// preparo dataset por especie
					const ds = {
						label: splab + ' (' + evifnlab + ')',	// dic-26: «Pinus pinea (IFN2)»
						ifnlab: evifnlab,
						splab: splab,
						unit: measure.unit,
						data: [],
						backgroundColor: config.colores[irowc][icolc],
						stack: evifn, // hago stacking for IFN
						hoverOffset: 4,
						ifn: evifn
					};				
					// guardo valores
					let algoEnDataset = false;
					for (const vdc of valoresDC) {
						// si existe el valor, lo guardo
						// una especie puede no tener clases diamétricas en algún inventario (p. ej. en el IFN2 las existencias van por
						// especie real y las clases diamétricas siguen agrupadas por especie de cálculo)
						if (medidasDC[splab] && medidasDC[splab][measure.id] && medidasDC[splab][measure.id][evifn]
								&& medidasDC[splab][measure.id][evifn][vdc]) {					
							// recupero el índice de la clase diamétrica
							const ind = valoresDC.indexOf(vdc);
							if (ds.data[ind]) // para el caso raro en que hay que sumar stock, e.g.: pifn3:40-716-A-3E
								ds.data[ind] += medidasDC[splab][measure.id][evifn][vdc];
							else			
								ds.data[ind] = medidasDC[splab][measure.id][evifn][vdc];
							algoEnDataset = true;
						}
					}
					// guardo dataset
					if (algoEnDataset)
						datasetsDC[measure.id].push(ds);
				}
			}
		}		
		// preparo tablaDC
		opl.tdchead = [];
		opl.tdcrows = [];
		// cabecera
		opl.tdchead.push('<th scope="col"></th>' );
		for (const vdc of valoresDC)
			opl.tdchead.push('<th scope="col"' + colspanifn + ' class="text-center">' + vdc + ' cm</th>' );
		if (ifns.length > 1) {
			opl.haytdchead2 = true;
			opl.tdchead2 = [];
			opl.tdchead2.push('<th scope="col"></th>' );
			for (const vdc of valoresDC) {
				for (const ifnev of ifns)
					opl.tdchead2.push('<th scope="col" class="text-center">' + ifnsobj[ifnev].ifnlab + '</th>' );
			}
		}
		const ncols = 1 + valoresDC.length*ifns.length;
		for (const measure of measures) {
			// cabecera		
			opl.tdcrows.push('<tr class="table-secondary text-center"><th scope="row" colspan="'+ncols+'">' + measure.label + '</th></tr>');
			for (const sp of species) {
				const ind = species.indexOf(sp);
				const splab = Sesion.nomci? '<i>' + sp + '</i>' : sp;
				let row = '<tr><th scope="col">' + splab + botonInfoTaxon(iriEspecie[sp]) + '</th>';
				const med = (medidasDC[sp] && medidasDC[sp][measure.id]) || {}; // ref
				for (const vdc of valoresDC) {
					for (const ifnev of ifns) {
						row += '<td class="text-center">';
						if (med[ifnev] && med[ifnev][vdc])
							row += numFijo(med[ifnev][vdc], measure.ndecs);
						row += '</td>';
					}
				}
				row += '</tr>';
				// incluyo fila medida
				opl.tdcrows.push(row);
			}
		}
	}
	
	// tabla árboles
	if (opl.hayMapa) {	
		// inicializo tabla árboles
		opl.thead = [];
		opl.trows = [];
		// cabecera
		//opl.thead.push('<th scope="col">' + getLiteral(dict.tree) + '</th>' );
		opl.thead.push('<th scope="col"' + colspanifn + ' class="text-center">' + getLiteral(dict.order) + '</th>' );
		opl.thead.push('<th scope="col" class="text-center">' + getLiteral(dict.speciesmin) + '</th>' );
		// (dic-26: cada medida, un grupo de columnas separado de los demás por una línea)
		for (const k of [ 'heightm', 'diametermm', 'basalareaTree', 'volumewithbarkTree', 'volumewithoutbarkTree', 'volumefirewoodTree' ])
			opl.thead.push('<th scope="col"' + colspanifn + ' class="text-center dash-grupo">' + getLiteral(dict[k]) + '</th>' );
		if (ifns.length > 1) {
			opl.haythead2 = true;
			opl.thead2 = [];
			//opl.thead2.push('<th scope="col"></th>');			
			for (const ifnev of ifns)
				opl.thead2.push('<th scope="col" class="text-center">' + ifnsobj[ifnev].ifnlab + '</th>' );
			opl.thead2.push('<th scope="col"></th>');
			for (let i=0; i<opl.thead.length - 2; i++) {
				ifns.forEach((ifnev, j) =>
					opl.thead2.push('<th scope="col" class="text-end' + (j == 0? ' dash-grupo' : '') + '">' + ifnsobj[ifnev].ifnlab + '</th>' ));
			}
		}
		// preparo datos de árboles en una primera pasada (se utilizarán también en el mapa para los marcadores)
		// los pies del mismo árbol en varios inventarios se integran en uno, siguiendo los enlaces entre pies en cualquier
		// dirección y de forma transitiva (el IFN2 y el IFN3 se enlazan entre sí y el IFN4 sólo con el IFN3, así que un pie
		// del IFN4 llega al del IFN2 a través del IFN3); un enlace sólo cuenta si es único (string)
		opl.trees = [];
		const piesInv = {}; // iri -> { ifn, arb }
		for (const evifn of ifns) {
			const arboles = !ifnsobj[evifn].pinfo.trees? [] : Array.isArray(ifnsobj[evifn].pinfo.trees)? 
				ifnsobj[evifn].pinfo.trees : [ ifnsobj[evifn].pinfo.trees ];
			for (const arb of arboles) {
				// sólo lo considero si tiene altura mayor que 0 
				if (arb.heightM > 0)
					piesInv[arb.iri] = { ifn: evifn, arb: arb };
			}
		}
		// uniones (union-find) por los enlaces entre pies que estén en el dashboard
		const raiz = {};
		const buscar = (x) => { while (raiz[x] !== x) { raiz[x] = raiz[raiz[x]]; x = raiz[x]; } return x; };
		for (const iri in piesInv)
			raiz[iri] = iri;
		for (const iri in piesInv) {
			const { ifn, arb } = piesInv[iri];
			for (const intifn of ifns) {
				const otro = arb["tree"+intifn];
				if (intifn !== ifn && typeof otro === "string" && piesInv[otro] && piesInv[otro].ifn === intifn) {
					const a = buscar(iri), b = buscar(otro);
					if (a !== b)
						raiz[b] = a;
				}
			}
		}
		// grupos, conservando el orden de inventarios y de pies; un grupo con dos pies del mismo inventario no se integra
		const grupos = {};
		for (const iri in piesInv)
			(grupos[buscar(iri)] ??= []).push(iri);
		for (const iris of Object.values(grupos)) {
			const porIfn = {};
			for (const iri of iris)
				(porIfn[piesInv[iri].ifn] ??= []).push(iri);
			const integrable = Object.values(porIfn).every(l => l.length == 1);
			const conjuntos = integrable? [iris] : iris.map(i => [i]);
			for (const conj of conjuntos) {
				// el pie principal es el del primer inventario (ifns va en orden)
				conj.sort((a, b) => ifns.indexOf(piesInv[a].ifn) - ifns.indexOf(piesInv[b].ifn));
				const principal = piesInv[conj[0]];
				const tree = {
					iri: conj[0],
					ifn: principal.ifn,
					pintable: false,
					lat: undefined,
					lng: undefined,
					integra: conj.slice(1),
					popup: {}
				};
				for (const iri of conj) {
					const { ifn, arb } = piesInv[iri];
					tree.popup[ifn] = arb;
					tree.popup[ifn].dataCapture = ifnsobj[ifn].pinfo.dataCapture; // de la parcela
				}
				opl.trees.push(tree);
			}
		}
		// posición de los pies: la referencia es el centro de la parcela del último inventario; los pies de los inventarios
		// anteriores en la misma posición (A1) se trasladan con el desplazamiento entre centros (así un pie medido en los
		// tres inventarios queda en un sitio); en el resto de casos cada pie queda donde lo sitúa su inventario
		opl.ifnRef = parcelaReferencia(ifns, ifnsobj) || ifn;
		const desplaz = {};
		for (const ev of ifns) {
			const pa = ifnsobj[ev].pinfo, pr = ifnsobj[opl.ifnRef].pinfo;
			desplaz[ev] = (ev !== opl.ifnRef && pa && pa.lat && pa.lng && mismaPosicion(ev, opl.ifnRef, ifns, ifnsobj))?
				[pr.lat - pa.lat, pr.lng - pa.lng] : [0, 0];
		}
		for (const tree of opl.trees) {
			// coordenadas del pie del inventario más reciente que las tenga
			const ev = [...ifns].reverse().find(e => tree.popup[e] && tree.popup[e].lat && tree.popup[e].lng);
			if (ev) {
				tree.lat = Number(tree.popup[ev].lat) + desplaz[ev][0];
				tree.lng = Number(tree.popup[ev].lng) + desplaz[ev][1];
			}
			tree.pintable = !!(tree.lat && tree.lng);
		}
		// en esta segunda pasada preparo los iconos
		for (const tree of opl.trees) {
			// si integra varios árboles, pongo -1 para recuperar el icono normal (verde)
			const icol = tree.integra.length > 0? -1 : Sesion.colifnind[tree.ifn];
			tree.icon = getIconoArbol(tree.popup[tree.ifn], icol);			
			// reajusto id
			//if (Array.isArray(tree.id))
			//	tree.id = tree.id.join(" ");
		}
		// ordeno por ifn y luego por order
		opl.trees.sort((a, b) => {
			if (a.ifn === b.ifn)
				return a.popup[a.ifn].order - b.popup[b.ifn].order; // ahora ordeno por orden
			else
				return a.ifn.localeCompare(b.ifn);
		});
		// filas árboles
		//for (const tree of opl.trees) {
		for (let ind = 0; ind < opl.trees.length; ind++) {
			const tree = opl.trees[ind];
			const row = { ind: ind }; // incluyo el índice
			//row.head = tree.id;
			row.els = [];
			// orden
			for (const ifnev of ifns) {
				if (tree.popup[ifnev] && tree.popup[ifnev].order)
					row.els.push(tree.popup[ifnev].order);
				else
					row.els.push('');
			}	
			// especie 
			// (dic-26: la especie común a los inventarios, como en las tablas de especies; si de verdad cambia entre inventarios
			// (de Pinus sylvestris a Pinus pinaster, no de Quercus ilex a su subespecie), cada etiqueta con sus inventarios:
			// «Pinus sylvestris (IFN2, IFN3)<br>Pinus pinaster (IFN4)»; los inventarios con la misma especie van juntos)
			const txlabs = []; // [{lab, ifnlabs}] en el orden de los inventarios
			for (const ifnev of ifns) {
				if (tree.popup[ifnev]) {
					const txuri = especieComun(getMoreSpecificTaxon(tree.popup[ifnev].species), ifns);
					const txlab = getTaxonLabel(txuri, Sesion.nomci, true);
					const previa = txlabs.find(t => t.lab === txlab);
					if (previa)
						previa.ifnlabs.push(ifnsobj[ifnev].ifnlab);
					else
						txlabs.push({ lab: txlab, ifnlabs: [ ifnsobj[ifnev].ifnlab ] });
				}
			}
			if (txlabs.length > 1)
				row.els.push(txlabs.map(t => t.lab + " (" + t.ifnlabs.join(", ") + ")").join("<br>"));
			else
				row.els.push(txlabs.length? txlabs[0].lab : null);
			// altura
			for (const ifnev of ifns) {
				if (tree.popup[ifnev] && tree.popup[ifnev].heightM && tree.popup[ifnev].heightM > 0)
					row.els.push(numFijo(getLiteral(tree.popup[ifnev].heightM), 1));
				else
					row.els.push('');
			}
			// diámetro
			for (const ifnev of ifns) {
				let algo = false;
				if (tree.popup[ifnev] && tree.popup[ifnev].dbh1mm && tree.popup[ifnev].dbh2mm) {
					const dbh1 = getLiteral(tree.popup[ifnev].dbh1mm);
					const dbh2 = getLiteral(tree.popup[ifnev].dbh2mm);
					if (dbh1 && dbh2) { // media aritmética
						row.els.push(numFijo((dbh1 + dbh2)/2, 1));
						algo = true;
					}
				}
				if (!algo)
					row.els.push('');
			}			
			// área basimétrica
			for (const ifnev of ifns) {
				if (tree.popup[ifnev] && tree.popup[ifnev].basalAreaM2)
					row.els.push(numFijo(getLiteral(tree.popup[ifnev].basalAreaM2), 4));
				else
					row.els.push('');
			}	
			// volumen con corteza
			for (const ifnev of ifns) {
				if (tree.popup[ifnev] && tree.popup[ifnev].volumeWithBarkdm3)
					row.els.push(numFijo(getLiteral(tree.popup[ifnev].volumeWithBarkdm3), 1));
				else
					row.els.push('');
			}			
			// volumen sin corteza
			for (const ifnev of ifns) {
				if (tree.popup[ifnev] && tree.popup[ifnev].volumeWithoutBarkdm3)
					row.els.push(numFijo(getLiteral(tree.popup[ifnev].volumeWithoutBarkdm3), 1));
				else
					row.els.push('');
			}
			// volumen leña
			for (const ifnev of ifns) {
				if (tree.popup[ifnev] && tree.popup[ifnev].volumeFirewooddm3)
					row.els.push(numFijo(getLiteral(tree.popup[ifnev].volumeFirewooddm3), 1));
				else
					row.els.push('');
			}
			// (dic-26) cada celda con su alineación: el orden centrado, la especie a la izquierda y las medidas a la derecha, con
			// la primera columna de cada medida separada de la anterior
			const nifns = ifns.length;
			row.els = row.els.map((v, i) => ({ v: v ?? '',
				c: i < nifns? 'text-center' : i === nifns? 'text-start dash-especie' : 'text-end' + ((i - nifns - 1) % nifns === 0? ' dash-grupo' : '') }));
			// incluyo fila árbol
			opl.trows.push(row);
		}
	}
	
	// hago el rendering
	const htmlcontent = Mustache.render(plotDashboardTemplate, opl);
	limpiarDashboard();
	document.getElementById("mipagina").innerHTML = htmlcontent;
	
	// preparo array de marcadores de árboles para la tabla
	const treemarkers = [];

	// envío GA evento ver página parcela
	if (!noTimedEvent)
		sendTimedEvent();

	// handler nombre científico
	document.getElementById("plotchecknomci").addEventListener('change', handlerNombreCientifico);
	
	// handler botón volver
	document.querySelector('.goBack').addEventListener('click', goBack);
	// información de una especie (dic-26)
	document.getElementById('mipagina').querySelectorAll('.boton-info-taxon').forEach(b => b.addEventListener('click', e => {
		e.stopPropagation();
		abrirInfoTaxon(b.getAttribute('turi'));
	}));

	// handler de la versión del ifn de la parcela	
	document.querySelectorAll('.check-ifn-dash').forEach(function(radio) {
		radio.addEventListener('change', function() {
			// compruebo si no hay nada seleccionado			
			const algunifn = Array.from(document.querySelectorAll('.check-ifn-dash'))
				.some((el) => el.checked);
			if (!algunifn) // no dejo no seleccionar nada
				this.checked = true;
			else {
				// extraigo ifn del elemento que cambió
				const elifn = this.getAttribute('ifn');				
				if (this.checked) 
					Sesion.estado.oifns[elifn] = true; // activo para comparación
				else {
					delete Sesion.estado.oifns[elifn];
					if (ifn === elifn) {
						// cambio el foco a la parcela del inventario más reciente de los que quedan seleccionados, y los
						// demás siguen seleccionados (IFN4 con IFN2 e IFN3, quito el IFN4: IFN3 con IFN2)
						const quedan = config.ifnVersions.filter(ev => Sesion.estado.oifns[ev] && ifnsobj[ev] && ifnsobj[ev].piri);
						if (quedan.length > 0) {
							const nuevo = quedan[quedan.length - 1];
							Sesion.estado.etid = ifnsobj[nuevo].piri;
							Sesion.estado.oifns = {};
							for (const ev of quedan.slice(0, -1))
								Sesion.estado.oifns[ev] = true;
						}
					}
				}			 			
				// evento con selección edición ifn
				const ifnChecks = document.querySelectorAll('.check-ifn-dash:checked');
				const ifnValues = Array.from(ifnChecks).map(checkbox => checkbox.getAttribute('ifn'));
				const cadifns = 'plot_'+ifnValues.join('_');
				sendEvent( 'select_content', { content_type: cadifns, content_id: Sesion.estado.etid } );				
				
				// reajusto url y actualizo página en la historia
				history.replaceState(Sesion.estado, "", obtenerURL());
				// actualizo el dashboard; si ha cambiado la parcela del foco, cargo antes sus parcelas enlazadas, que pueden
				// no ser las de la anterior (dic-26: p. ej. la parcela 28-534 del IFN2 enlaza con la A-3C del IFN3, y la
				// 28-0534 del IFN4 con la A-3E)
				if (Sesion.estado.etid !== piri)
					dashboardParcela();
				else
					renderDashboard(true);
			}
		});
	});
	
	// handler del color del ifn
	document.querySelectorAll('.color_ifn').forEach(el => {
		el.addEventListener('click', function (ev) {
			// si no pongo esto irá a cargarURL (!)
			ev.preventDefault();			
			// cojo la versión del ifn
			const mifn = this.getAttribute('ifn');
			// cojo el índice del color
			const cind = Number(this.getAttribute('cind'));
			// cambio color
			if (Sesion.colifnind[mifn] != cind) {
				Sesion.colifnind[mifn] = cind;
				// dic-26: lo guardo en la sesión del navegador
				try {
					sessionStorage.setItem('coloresIfn', JSON.stringify(Sesion.colifnind));
				} catch (e) { /* sin almacenamiento */ }
				// render de nuevo
				renderDashboard(true);			
			}			
		});
	});				
		
	// handlers para el cambio de etiqueta mostrar/esconder y para navegar al árbol que se clicka
	if (opl.hayMapa) {
		// mostrar/esconder
		seccionPlegable("botonTablaArboles", "tablaArboles", 'arbolesOculto');
		// mostrar marcador del árbol al clickar y scroll		
		document.querySelectorAll("#tablaArboles tbody tr").forEach(function(row) {
			row.addEventListener('click', function() {
    			// recupero el índice
    			const ind = this.getAttribute('ind');
    			// scroll al mapa (dic-26: entero a la vista, y luego el popup, que Leaflet sitúa dentro del mapa)
    			document.getElementById('mapaparcela').scrollIntoView({ behavior: 'smooth', block: 'center' });
    			treemarkers[ind].openPopup();
    		});
		});		
	}
	if (opl.hayISS) {
		seccionPlegable("botonISS", "divISS", 'issOculto');		
		// handler gráfica / tabla
		document.querySelectorAll('input[type=radio][name=radioISS]').forEach(function(radio) {
			radio.addEventListener('change', function() {
				// escondo o muestro según el valor
				guardarVistaDash({ issVista: document.getElementById("radioISS-chart").checked? 'chart' : 'table' });
				if (document.getElementById("radioISS-chart").checked) {
					document.getElementById("speciesStockChart").classList.remove('d-none');
					document.getElementById("botonInfoSpeciesStock").classList.remove('d-none');
					document.getElementById("tablaISS").classList.add('d-none');		
				}
				else {
					document.getElementById("speciesStockChart").classList.add('d-none');
					document.getElementById("botonInfoSpeciesStock").classList.add('d-none');
					document.getElementById("tablaISS").classList.remove('d-none');	
				}
			});
		});		
	}
	if (opl.hayDC) {
		seccionPlegable("botonDC", "divDC", 'dcOculto');		
		// handler gráfica / tabla
		document.querySelectorAll('input[type=radio][name=radioDC]').forEach(function(radio) {
			radio.addEventListener('change', function() {
				// escondo o muestro según el valor
				guardarVistaDash({ dcVista: document.getElementById("radioDC-chart").checked? 'chart' : 'table' });
				if (document.getElementById("radioDC-chart").checked) {
					document.getElementById("speciesDCChart").classList.remove('d-none');
					document.getElementById("botonMedidaDC").classList.remove('d-none');
					document.getElementById("tablaDC").classList.add('d-none');		
				}
				else {
					document.getElementById("speciesDCChart").classList.add('d-none');
					document.getElementById("botonMedidaDC").classList.add('d-none');
					document.getElementById("tablaDC").classList.remove('d-none');	
				}
			});
		});		
	}
	
	// pongo el barchart de ISS si hay algo
	if (opl.hayISS) {
		// recupero el canvas
		const ctx = document.getElementById('speciesStockChart');
		// pinto la densidad de árboles
		const barChart = registrarGrafica(ctx, {
			type: 'bar',
			data: {
				labels: species,
				datasets: datasets.numberTreesHa
			},
			options: {
				animation: false,
				plugins: {
					tooltip: {
						callbacks: {
							label: function(tooltipItem) {
								return tooltipItem.dataset.label + ': ' + tooltipItem.formattedValue + ' ' + tooltipItem.dataset.unit; //+ ' m3/ha';
							}
						}
					}
				},
				scales: {
					y: {
						beginAtZero: true,
						title: {
							display: true,
							text: measures[0].label
						}
					}
				}
			}
		});
		// pongo listener al dropdown
		document.querySelectorAll('.isstock').forEach(el => {
			el.addEventListener('click', function (ev) {
				ev.preventDefault();
				// cojo el índice
				const ind = Number(this.getAttribute('ind'));
				// actualizo la base de datos con la medida elegida
				barChart.data.datasets = datasets[measures[ind].id];
				// actualizo escala y
				barChart.options.scales.y.title.text = measures[ind].label.replace("<sup>", "").replace("</sup>", "");
				guardarVistaDash({ issMedida: ind });
				// cambio etiqueta del botón
				document.getElementById('botonInfoSpeciesStock').innerHTML = ev.target.innerHTML;
				// Refresh the chart
				barChart.update();
			});
		});
	}
	
	// pongo el barchart DC si hay algo
	if (opl.hayDC) {	
		// recupero el canvas
		const ctx = document.getElementById('speciesDCChart');		
		// pinto la densidad de árboles
		const barChart = registrarGrafica(ctx, {
			type: 'bar',
			data: {
				labels: valoresDC.map(str => str + " cm"),
				datasets: datasetsDC.numberTreesHa
			},
			options: {
				animation: false,
				plugins: {
					tooltip: {
						callbacks: {
							title: function(tooltipItems) { 
								return tooltipItems[0].label + ' · ' + tooltipItems[0].dataset.splab; 
							},
							label: function(tooltipItem) {
								return tooltipItem.dataset.ifnlab + ': ' + tooltipItem.formattedValue + ' ' + tooltipItem.dataset.unit;
							}
						}
					}
				},
				scales: {
					x: {
						stacked: true,
					},
					y: {
						beginAtZero: true,
						stacked: true,
						title: {
							display: true,
							text: measures[0].label
						}
					}
				}
			}
		});
		// listener al dropdown de medida
		document.querySelectorAll('.idcmed').forEach(el => {
			el.addEventListener('click', function (ev) {
				ev.preventDefault();
				// cojo el índice
				const ind = Number(this.getAttribute('ind'));				
				// actualizo la base de datos con la medida elegida
				barChart.data.datasets = datasetsDC[measures[ind].id];
				// actualizo escala y
				barChart.options.scales.y.title.text = measures[ind].label.replace("<sup>", "").replace("</sup>", "");
				guardarVistaDash({ dcMedida: ind });
				// cambio etiqueta del botón y ajusto índice
				document.getElementById('botonMedidaDC').innerHTML = ev.target.innerHTML;
				document.getElementById('botonMedidaDC').setAttribute("ind", ind);
				// Refresh the chart
				barChart.update();
			});
		});
	}
	
	// recupero la vista guardada en la sesión (dic-26): medida, gráfica o tabla y secciones escondidas
	restaurarVistaDash(opl);

	// preparo el mapa si hay árboles que pintar
	if (opl.hayMapa) {
		// preparo primero los bounds para que no se vaya a Cuenca
		const offset = 0.0006; // 1km es aproximadamente 0,008 grados en WGS84
		// centro: el de la parcela de referencia (la del último inventario)
		const pref = ifnsobj[opl.ifnRef || ifn].pinfo;
		const bounds = new LatLngBounds(
			new LatLng(pref.lat - offset, pref.lng - offset), //southWest
			new LatLng(pref.lat + offset, pref.lng + offset)); //northEast			
		const Minimapa = minimapaDash = new LeafletMap('mapaparcela', {maxBounds: bounds, maxBoundsViscosity: config.geoMaxBoundsViscosity,
				zoomControl: false, tapHold: false, doubleClickZoom: false, //scrollWheelZoom: 'center', 
				wheelDebounceTime: 100, renderer: new Canvas()} )
			.setView([pref.lat, pref.lng], config.zMiniMapa);
		// cargo el tile layer que corresponda
		// dic-26: el mapa base del minimapa parte del del mapa, pero cambiarlo aquí no afecta al mapa (Sesion.estado.mapType)
		let tipoMini = Sesion.estado.mapType;
		const gc = obtenerConfigMapaBaseMini(tipoMini);
		let Mitilelayer = gc.wms? new WMSTileLayer(gc.url, gc.options).addTo(Minimapa) : new TileLayer(gc.url, gc.options).addTo(Minimapa);
		
		// REPOSICIONO CONTROLES DE ZOOM Y MUESTRO ESCALA DEL MAPA
		new ScaleControl( {imperial: false, position: 'bottomright'} ).addTo(Minimapa); // sin la escala imperial
		if (!matchMedia('(pointer: coarse)').matches) { // sólo botones de zoom para dispositivos no móviles
			new ZoomControl( { position: 'bottomright',
				zoomInTitle: getLiteral(dict.zoomin),
				zoomOutTitle: getLiteral(dict.zoomout),
			} ).addTo(Minimapa);
		}
	
		// pinto los 4 círculos de las parcelas: 5, 10, 15, 25m
		let circulos = pintarCirculos(Minimapa, pref.lat, pref.lng, tipoMini);
		
		// pinto los árboles de la parcela
		for (const arb of opl.trees) {
			// sólo los pintables
			if (arb.pintable) {
				// pinto marcador y popup (y lo guardo en treemarkers para usarlo en la tabla)
				treemarkers.push(new Marker([arb.lat, arb.lng], {icon: arb.icon})
					.bindPopup(popupArbolExt(arb.popup, arb.ifn), {maxWidth: 800})
					.addTo(Minimapa));
			}
		}
	
		// botón capa satélite
		class controlBotones extends Control {
			static defaultOptions = { position: 'bottomright' };
			onAdd(map) {
				// preparo botonera vertical
				const container = DomUtil.create('div', "leaflet-bar leaflet-control btn-group-vertical");
				container.setAttribute("role", "group");
						
				// link esri
				const le = DomUtil.create("a", "leaflet-bar-part leaflet-bar-part-single esri", container);
				le.title = getLiteral(dict.satellite);
				le.href = "#";
				le.setAttribute("role", "button");
				const les = DomUtil.create('span', 'bi bi-layers-fill', le);
				if (tipoMini === config.mapConfig.mapType[1]) { // satélite
					le.setAttribute("style", "background-color: var(--fx-activo);");
					les.setAttribute("style", "color: white;");
				}
			
				// listener esri
				le.addEventListener('click', function(e) {				
					e.preventDefault(); // Prevent the default behavior of the hyperlink
					// cambio sólo el mapa base del minimapa (dic-26: no toco Sesion.estado.mapType)
					tipoMini = tipoMini === config.mapConfig.mapType[0]?
						config.mapConfig.mapType[1] : config.mapConfig.mapType[0];
					// actualizo minimapa (quito la capa anterior)
					Minimapa.removeLayer(Mitilelayer);
					const newgc = obtenerConfigMapaBaseMini(tipoMini);
					for (let clave of Object.keys(Minimapa.attributionControl._attributions))
						Minimapa.attributionControl.removeAttribution(clave);
					Mitilelayer = newgc.wms? new WMSTileLayer(newgc.url, newgc.options).addTo(Minimapa) :
						 new TileLayer(newgc.url, newgc.options).addTo(Minimapa);
					// actualizo aspecto botón
					if (tipoMini === config.mapConfig.mapType[1]) {
						document.querySelector(".esri").style.backgroundColor = "var(--fx-activo)";
						document.querySelector(".esri span").style.color = "white";
					}
					else {					
						document.querySelector('.esri').style.backgroundColor = "";
				        document.querySelector('.esri span').style.color = "";
					}
					// actualizo círculos
					for (const circ of circulos)
						Minimapa.removeLayer(circ);
					circulos = pintarCirculos(Minimapa, pref.lat, pref.lng, tipoMini);
				});
				return container;
			}
		}
		Minimapa.addControl(new controlBotones());
	}
}

function pintarCirculos(mm, lat, lng, tipo) {
	const imax = config.colores[config.colcircplotind].length - 1;
	// creo los 4 círculos
	const opacint = tipo === config.mapConfig.mapType[0]? 0.5 : 0.2;
	const opacext = tipo === config.mapConfig.mapType[0]? 0.3 : 0.1;
	const circulos = [];
	circulos.push(new Circle([lat, lng],
		{color: config.colores[config.colcircplotind][imax-6], weight: 1, radius: config.radioParcelaN3, fillOpacity: opacint})
		.addTo(mm));
	circulos.push(new Circle([lat, lng],
		{color: config.colores[config.colcircplotind][imax-4], weight: 1, radius: config.radioParcelaN2, fillOpacity: opacext})
		.addTo(mm));
	circulos.push(new Circle([lat, lng],
		{color: config.colores[config.colcircplotind][imax-2], weight: 1, radius: config.radioParcelaN1, fillOpacity: opacext})
		.addTo(mm));
	circulos.push(new Circle([lat, lng],
		{color: config.colores[config.colcircplotind][imax], weight: 1, radius: config.radioParcelaN0, fillOpacity: opacext})
		.addTo(mm));
	return circulos;
}

function obtenerConfigMapaBaseMini(tipo) {
	if (tipo === config.mapConfig.mapType[1]) // "satellite"
		return config.geoConfigs.esriMini;
	else	// "default"
		return config.geoConfigs.voyagerMini;
}

function popupArbolExt(arbpopup, ifn) {	
	// preparo plantilla para el mustache
	let arbtemp = {};
	// nombre árbol
	arbtemp.tree = getLiteral(dict.tree) + " " + uriToLiteral(arbpopup[ifn].iri, "tree-");
	// fuente
	arbtemp.source = getLiteral(dict["source"+ifn]);
	
	// encabezado (versiones IFN)
	arbtemp.head = [];
	arbtemp.head.push('<th scope="col"></th>');

	// datos de la tabla
	arbtemp.rows = [];
	
	// incluyo fila fuente (encabezado)
	for (let ifnev in arbpopup)
		arbtemp.head.push( '<th scope="col" class="text-end text-nowrap"><span class="d-inline-block rounded-1 me-1 align-baseline" style="width: 0.7em; height: 0.7em; background: '
			+ config.colores[Sesion.colifnind[ifnev]][6] + ';"></span>' + getLiteral(dict["url"+ifnev]) + '</th>' );
	// si sólo hay datos de una versión no pongo tabla
	if (Object.keys(arbpopup).length == 1)
		arbtemp.notabla = true;
	
	// id del árbol
	let row = {};
	if (Object.keys(arbpopup).length > 1) {
		row.head = getLiteral(dict.treemin);
		row.els = [];
		for (let ifnev in arbpopup)
			row.els.push(uriToLiteral(arbpopup[ifnev].iri, "tree-"));
		arbtemp.rows.push(row);
	}
	
	// #orden del árbol
	row = {};
	row.head = getLiteral(dict.order);
	row.els = [];
	for (let ifnev in arbpopup)
		row.els.push(arbpopup[ifnev].order);
	arbtemp.rows.push(row);
	
	// dataCapture
	row = {};
	row.head = getLiteral(dict.plotDate);
	row.els = [];
	let hayalgo = false;
	for (let ifnev in arbpopup) {
		let dclab = getDate(arbpopup[ifnev].dataCapture);
		if (dclab)
			hayalgo = true;
		else
			dclab = '';
		row.els.push(dclab);
	}
	if (hayalgo) {
		if (Object.keys(arbpopup).length > 1)
			arbtemp.rows.push(row);
		else
			arbtemp.dataCapture = firstUppercase(getLiteral(dict.dataCapture)) + " " + row.els[0];
	}
	
	// especie
	row = {};
	row.head = getLiteral(dict.speciesmin);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let nesp = '';
		const txuri = getMoreSpecificTaxon(arbpopup[ifnev].species);
		if (txuri && Datos.taxones[txuri].vulgarName)
			nesp = getTaxonLabel(txuri, Sesion.nomci, true);
		if (nesp !== '')
			hayalgo = true;
		row.els.push(nesp);
	}
	if (hayalgo)
		arbtemp.rows.push(row);	
		
	// altura
	row = {};
	row.head = getLiteral(dict.heightm);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let alt = '';
		if (arbpopup[ifnev].heightM && arbpopup[ifnev].heightM > 0) {
			alt = numFijo(getLiteral(arbpopup[ifnev].heightM), 1);
			hayalgo = true;
		}
		row.els.push(alt);
	}
	if (hayalgo)
		arbtemp.rows.push(row);
	
	// diámetro
	row = {};
	row.head = getLiteral(dict.diametermm);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let dbh = '';
		if (arbpopup[ifnev].dbh1mm && arbpopup[ifnev].dbh2mm) {
			const dbh1 = getLiteral(arbpopup[ifnev].dbh1mm);
			const dbh2 = getLiteral(arbpopup[ifnev].dbh2mm);
			if (dbh1 && dbh2) { // media aritmética
				dbh = numFijo((dbh1 + dbh2)/2, 1);
				hayalgo = true;
			}		
		}
		row.els.push(dbh);
	}
	if (hayalgo)
		arbtemp.rows.push(row);
	
	/*
	// factor expansión
	row = {};
	row.head = getLiteral(dict.expanTree);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let expan = '';
		if (arbpopup[ifnev].expan) {
			expan = numFijo(getLiteral(arbpopup[ifnev].expan), 4);
			hayalgo = true;
		}
		row.els.push(expan);
	}
	if (hayalgo)
		arbtemp.rows.push(row);*/
	
	// área basimétrica
	row = {};
	row.head = getLiteral(dict.basalareaTree);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let ba = '';
		if (arbpopup[ifnev].basalAreaM2) {
			ba = numFijo(getLiteral(arbpopup[ifnev].basalAreaM2), 4);
			hayalgo = true;
		}
		row.els.push(ba);
	}
	if (hayalgo)
		arbtemp.rows.push(row);
	
	// volumen con corteza
	row = {};
	row.head = getLiteral(dict.volumewithbarkTree);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let vol = '';
		if (arbpopup[ifnev].volumeWithBarkdm3) {
			vol = numFijo(getLiteral(arbpopup[ifnev].volumeWithBarkdm3), 1);
			hayalgo = true;
		}
		row.els.push(vol);
	}
	if (hayalgo)
		arbtemp.rows.push(row);
	
	// volumen sin corteza
	row = {};
	row.head = getLiteral(dict.volumewithoutbarkTree);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let vol = '';
		if (arbpopup[ifnev].volumeWithoutBarkdm3) {
			vol = numFijo(getLiteral(arbpopup[ifnev].volumeWithoutBarkdm3), 1);
			hayalgo = true;
		}
		row.els.push(vol);
	}
	if (hayalgo)
		arbtemp.rows.push(row);
	
	// volumen de leña
	row = {};
	row.head = getLiteral(dict.volumefirewoodTree);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let vol = '';
		if (arbpopup[ifnev].volumeFirewooddm3) {
			vol = numFijo(getLiteral(arbpopup[ifnev].volumeFirewooddm3), 1);
			hayalgo = true;
		}
		row.els.push(vol);
	}
	if (hayalgo)
		arbtemp.rows.push(row);
	
	// incremento de volumen
	row = {};
	row.head = getLiteral(dict.volumeincreaseTree);
	row.els = [];
	hayalgo = false;
	for (let ifnev in arbpopup) {
		let vol = '';
		if (arbpopup[ifnev].volumeIncreasedm3) {
			vol = numFijo(getLiteral(arbpopup[ifnev].volumeIncreasedm3), 1);
			hayalgo = true;
		}
		row.els.push(vol);
	}
	if (hayalgo)
		arbtemp.rows.push(row);			
	
			
	// obtengo el popup y lo devuelvo
	return Mustache.render(treePopupTemplate, arbtemp);
}


function goBack() {
	// si hay más páginas en la historia simplemente voy para atrás
	if (Sesion.npags > 0) {
		Sesion.npags--;
		history.back();
	}
	else {	// en otro caso, pongo una página más y voy al mapa
		// actualizo path y URL
		Sesion.estado.path = "map";
		Sesion.npags++;
		history.pushState(Sesion.estado, "", obtenerURL());		
		// y cargo la URL para que me lleve al mapa completo
		cargarURL();
	}
}
	
// VISTA DEL DASHBOARD EN LA SESIÓN DEL NAVEGADOR (dic-26): secciones escondidas, gráfica o tabla y medida de las gráficas;
// se mantiene al pasar de una parcela a otra y al volver del mapa, hasta cerrar la pestaña
const CLAVE_DASH = 'dashboardVista';
function leerVistaDash() {
	try {
		return JSON.parse(sessionStorage.getItem(CLAVE_DASH)) || {};
	} catch (e) {
		return {};
	}
}
function guardarVistaDash(cambio) {
	try {
		sessionStorage.setItem(CLAVE_DASH, JSON.stringify(Object.assign(leerVistaDash(), cambio)));
	} catch (e) { /* sin almacenamiento: no se guarda */ }
}
// sección que se esconde o despliega: etiqueta del botón y estado guardado según lo que haga bootstrap
// (los eventos llegan cuando ya ha cambiado; antes se miraba la clase del botón al pulsar, que aún no había cambiado)
function seccionPlegable(boton, destino, clave) {
	const d = document.getElementById(destino);
	if (!d)
		return;
	const actualizar = (ev) => {
		if (ev.target !== d)
			return;
		const oculto = !d.classList.contains('show');
		document.getElementById(boton).innerHTML = oculto? getLiteral(dict.show) : getLiteral(dict.hide);
		guardarVistaDash({ [clave]: oculto });
	};
	d.addEventListener('shown.bs.collapse', actualizar);
	d.addEventListener('hidden.bs.collapse', actualizar);
}
// pongo una sección escondida o desplegada sin animación
function fijarSeccion(boton, destino, oculto) {
	const b = document.getElementById(boton);
	const d = document.getElementById(destino);
	if (!b || !d || oculto === undefined || d.classList.contains('show') === !oculto)
		return;
	d.classList.toggle('show', !oculto);
	b.classList.toggle('collapsed', oculto);
	b.setAttribute('aria-expanded', String(!oculto));
	b.innerHTML = oculto? getLiteral(dict.show) : getLiteral(dict.hide);
}
function restaurarVistaDash(opl) {
	const vista = leerVistaDash();
	const pulsar = (sel) => document.querySelector(sel)?.click();
	const seccion = (boton, oculto) => fijarSeccion(boton, { botonTablaArboles: 'tablaArboles', botonISS: 'divISS', botonDC: 'divDC' }[boton], oculto);
	if (opl.hayISS) {
		if (vista.issMedida)
			pulsar(`.isstock[ind="${vista.issMedida}"]`);
		if (vista.issVista === 'table')
			pulsar('#radioISS-table');
		seccion('botonISS', vista.issOculto);
	}
	if (opl.hayDC) {
		if (vista.dcMedida)
			pulsar(`.idcmed[ind="${vista.dcMedida}"]`);
		if (vista.dcVista === 'table')
			pulsar('#radioDC-table');
		seccion('botonDC', vista.dcOculto);
	}
	if (opl.hayMapa)
		seccion('botonTablaArboles', vista.arbolesOculto);
}

export { dashboardParcela };


// COMPARABILIDAD ENTRE INVENTARIOS (dic-26)
// La parcela de un inventario se compara con la del anterior según su clase (config.plotsNotComparable: en el IFN3, A4, A3E
// y A2E, como semanticforest; en el IFN4, A4, pendiente de revisar con los forestales), y dos inventarios no consecutivos
// sólo si lo son todos los pasos intermedios. piri es la parcela del foco, que enlaza con las de los demás inventarios
function comparables(ev, foco, piri) {
	const vs = config.ifnVersions;
	const [i0, i1] = [vs.indexOf(ev), vs.indexOf(foco)].sort((a, b) => a - b);
	if (i0 < 0)
		return false;
	for (let k = i0 + 1; k <= i1; k++) {
		const v = vs[k];
		let viri = v === foco? piri : Datos.parcinfos[piri]["plot" + v];
		if (Array.isArray(viri))
			viri = viri[0];
		const pinfo = viri? Datos.parcinfos[viri] : null;
		// sin la parcela intermedia, la cadena se rompe
		if (!pinfo)
			return false;
		const nocomp = (config.plotsNotComparable || {})[v] || [];
		if (nocomp.includes(codigoClaseParcela(pinfo)))
			return false;
		// la marca de semanticforest (IFN3 de clase A4, A3E o A2E) también vale
		if (v === 'ifn3' && pinfo.notComparable)
			return false;
	}
	return true;
}

// PARCELAS EN LA MISMA POSICIÓN ENTRE INVENTARIOS
// parcela de referencia del dashboard: la del inventario más reciente con coordenadas
function parcelaReferencia(ifns, ifnsobj) {
	return [...ifns].reverse().find(e => ifnsobj[e].pinfo && ifnsobj[e].pinfo.lat && ifnsobj[e].pinfo.lng);
}
// código de la clase de parcela (A1, A4C, NN…): en el IFN3, del tipo de parcela (…/Plot-A1); en el IFN4, de la clase y subclase
function codigoClaseParcela(pinfo) {
	if (!pinfo || !pinfo.plotType)
		return null;
	const iri = Array.isArray(pinfo.plotType)? pinfo.plotType[0] : pinfo.plotType;
	return String(iri).split('/').pop().replace(/^Plot-/, '').replace(/^ifn4-/, '').replace(/^plotClassSubclass-/, '');
}
// ¿la parcela de un inventario está en la misma posición que la del anterior? IFN3: tipo A1 (la del IFN2); IFN4: subclase 1
// de una parcela A o de una que viene de una de refuerzo del IFN3 (1-4)
function mismaPosicionQueAnterior(ev, pinfo) {
	const cod = codigoClaseParcela(pinfo);
	if (!cod)
		return false;
	if (ev === 'ifn3')
		return cod === 'A1';
	if (ev === 'ifn4')
		return ['A1', '11', '21', '31', '41'].includes(cod);
	return false;
}
// ¿la parcela de ev está en la misma posición que la de ref (más reciente)? lo tiene que estar en cada paso intermedio, y hacen
// falta las fichas de los inventarios intermedios
function mismaPosicion(ev, ref, ifns, ifnsobj) {
	const vs = config.ifnVersions;
	const i0 = vs.indexOf(ev), i1 = vs.indexOf(ref);
	if (i0 < 0 || i1 <= i0)
		return false;
	for (let k = i0 + 1; k <= i1; k++) {
		const v = vs[k];
		if (!ifns.includes(v) || !mismaPosicionQueAnterior(v, ifnsobj[v].pinfo))
			return false;
	}
	return true;
}

