import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { alertQuestionnaireTemplate } from '../data/htmlTemplates.js';

import { LeafletMap, WMSTileLayer, TileLayer, ScaleControl, ZoomControl, Rectangle, Canvas, ScrollWheelZoomHandler } from 'leaflet';
import bootstrap from "bootstrap/dist/js/bootstrap.bundle.min.js";

import { Sesion, Datos, Layers, obtenerURL } from '../main.js';
import { getLiteral} from './util.js';
import { getGrid, getGridBounds } from './grid.js';
import { discoverPatchesInCell, processPatches, discoverPlotsInCell, teselaVisibleEnZoom, podarTeselas } from './dataManager.js';
import { pintarProvincias, quitarProvincias } from './provinces.js';
import { cargarMunis, quitarMunis } from './municipalities.js';
import { pintarTeselas, quitarTeselas, popupTesela, realceTesela } from './patches.js';
import { pintarParcelas, quitarParcelas, popupParcela, ajustarColorParcelas, claveTrazoParcelas } from './plots.js';
import { pintarArboles, quitarArboles } from './trees.js';
import { getMapaActivo, getCapaMapa } from './forestexp.js';
import { logError, traza, trazaTiempo, trazaFinTiempo, trazaGrupo, trazaFinGrupo } from './log.js';
import { initMapEvent, sendTimedEvent, sendMapTimeoutEvent, setEventData } from './events.js';


// ZOOM CON EL RATÓN DE APPLE Y LOS TRACKPADS (dic-26)
// Leaflet sube o baja un nivel entero con cualquier desplazamiento de la rueda, por pequeño que sea (con zoomSnap 1 redondea
// hacia arriba), y la superficie táctil del Magic Mouse o de un trackpad da desplazamientos pequeños y continuos, con inercia: un
// roce sin querer cambiaba el zoom, y un gesto, varios niveles. Con estos dispositivos, cada gesto (eventos seguidos, sin pausas
// de más de PAUSA_GESTO_MS) cambia un nivel al desplazarse UMBRAL_GESTO_PX y otro más por cada PASO_GESTO_PX que siga (hasta
// MAX_NIVELES_GESTO, y nunca dos niveles con menos de ESPERA_NIVEL_MS, para que no se encadenen las animaciones): un roce no
// hace nada, un gesto corto da un nivel y uno largo, dos o tres. La rueda de un ratón de siempre (pasos de 120 en wheelDeltaY,
// o en líneas) sigue como en Leaflet. Vale para todos los mapas (el general, el de la zona y el del Dashboard de parcelas)
// (27-dic-26: con 40 px y un solo nivel por gesto se notaba demasiado duro)
const UMBRAL_GESTO_PX = 24, PASO_GESTO_PX = 110, MAX_NIVELES_GESTO = 3, PAUSA_GESTO_MS = 220, ESPERA_NIVEL_MS = 260;
// desplazamiento continuo (superficie táctil): en píxeles y, en Chrome y Safari, con wheelDeltaY = -3 * deltaY y no en pasos de 120
const esContinuo = (e) => e.deltaMode === 0 && Math.abs(e.deltaY) > 0
	&& (e.wheelDeltaY === undefined? Math.abs(e.deltaY) < 50 : (e.wheelDeltaY === -3 * e.deltaY || e.wheelDeltaY % 120 !== 0));
{
	const proto = ScrollWheelZoomHandler.prototype;
	const original = proto._onWheelScroll;
	proto._onWheelScroll = function (e) {
		if (!esContinuo(e))
			return original.call(this, e);
		// (la página no se desplaza con el gesto sobre el mapa)
		e.preventDefault();
		e.stopPropagation();
		const ahora = Date.now();
		// gesto nuevo tras una pausa, o si cambia de sentido
		const g0 = this._gesto;
		if (!g0 || ahora - g0.ultimo > PAUSA_GESTO_MS || (g0.acum && Math.sign(e.deltaY) !== Math.sign(g0.acum)))
			this._gesto = { acum: 0, niveles: 0, tNivel: 0 };
		const g = this._gesto;
		g.ultimo = ahora;
		if (g.niveles >= MAX_NIVELES_GESTO)
			return;
		g.acum += e.deltaY;
		if (Math.abs(g.acum) < UMBRAL_GESTO_PX + g.niveles * PASO_GESTO_PX || ahora - g.tNivel < ESPERA_NIVEL_MS)
			return;
		// un nivel, hacia donde va el gesto, con el evento que supera el umbral (Leaflet lo redondea a un nivel entero)
		g.niveles++;
		g.tNivel = ahora;
		this._delta = 0;
		original.call(this, e);
	};
}

// variables globales
const ZOOM_LENTO_MS = 800; // dic-26: zoom que se avisa en la consola
let Mimapa, Mitilelayer;
let tostadaIFN2pend = true;

//////////////////////
// INICIALIZACIÓN MAPA
function inicializarMapa() {
	// CARGO MAPA CON LA LOCALIZACIÓN DE LA CONFIGURACIÓN

	// alternativas de mapas
	// https://leaflet-extras.github.io/leaflet-providers/preview/

	// meto tapHold: false, que parece es una fuente de problemas
	// nov-23: pongo renderer: new Canvas() que mejora mucho el borrado (y el resto parece que sigue bien), también pongo doubleClickZoom: false
	// dec-23: incluyo scrollWheelZoom: 'center' para reducir saltos raros con el zoom en el ratón de Apple
	// feb-25: desactivo lo del scrollWheelZoom, parece que no tiene demasiado impacto con el ratón de Apple como creía
	Mimapa = new LeafletMap('mimapa', {maxBounds: config.geoMaxBounds, maxBoundsViscosity: config.geoMaxBoundsViscosity, zoomControl: false, tapHold: false, 
		doubleClickZoom: false, //scrollWheelZoom: 'center', 
		wheelDebounceTime: 100, renderer: new Canvas()} )
		.setView([Sesion.estado.loc.lat, Sesion.estado.loc.lng], Sesion.estado.loc.z);
	// dic-26: medida del redibujado de Leaflet en cada zoom (reproyección y pintado del canvas), que no entra en «Actualización»
	let t0Zoom = null;
	Mimapa.on('zoomstart', () => { t0Zoom = performance.now(); });
	Mimapa.on('zoomend', () => {
		if (t0Zoom == null) return;
		const t0 = t0Zoom; t0Zoom = null;
		requestAnimationFrame(() => requestAnimationFrame(() => {
			const ms = Math.round(performance.now() - t0);
			const texto = `Zoom Leaflet (z${Mimapa.getZoom()}, ${Object.keys(Sesion.tesPintadas).length} teselas pintadas): ${ms} ms`;
			// (dic-26: en la consola sólo los lentos; todos con las trazas de diagnóstico)
			if (ms > ZOOM_LENTO_MS) console.info(texto + ' (lento)'); else traza(texto);
			// (también como marcador UserTiming, para verlo en Firefox Profiler y en el panel Performance de Chrome)
			try { performance.measure(`Zoom Leaflet z${Mimapa.getZoom()}`, { start: t0 }); } catch (err) {}
		}));
	});
	// cargo el tile layer que corresponda tras cargar la URL
	const gc = obtenerConfigMapaBase();
	Mitilelayer = gc.wms? new WMSTileLayer(gc.url, gc.options).addTo(Mimapa) : new TileLayer(gc.url, gc.options).addTo(Mimapa);
	
	// REPOSICIONO CONTROLES DE ZOOM Y MUESTRO ESCALA DEL MAPA
	new ScaleControl( {imperial: false, position: 'bottomright'} ).addTo(Mimapa); // sin la escala imperial
	if (!matchMedia('(pointer: coarse)').matches) { // sólo botones de zoom para dispositivos no móviles
		new ZoomControl( { position: 'bottomright',
			zoomInTitle: getLiteral(dict.zoomin),
			zoomOutTitle: getLiteral(dict.zoomout),
		} ).addTo(Mimapa);
	}
	
	// dic-26: ya no se regeneran popups al abrirlos: los de teselas, parcelas, árboles y municipios son funciones que
	// generan su contenido cada vez que se abren
}


////////////
// MAPA BASE
function obtenerConfigMapaBase() {
	if (Sesion.estado.mapType === config.mapConfig.mapType[1]) // "satellite"
		return config.geoConfigs.esri;
	else	// "default"
		return config.geoConfigs.voyager;
}

function actualizarMapaBase() {
	const gcnew = obtenerConfigMapaBase();
	// borro atribuciones del mapa
	for (let clave of Object.keys(Mimapa.attributionControl._attributions))
		Mimapa.attributionControl.removeAttribution(clave);
	// elimino tileLayer anterior
	Mimapa.removeLayer(Mitilelayer);
	// pongo tileLayer nuevo
	Mitilelayer = gcnew.wms? new WMSTileLayer(gcnew.url, gcnew.options).addTo(Mimapa) 
		: new TileLayer(gcnew.url, gcnew.options).addTo(Mimapa);
	// el cambio de URL no sirve para reajustar el maxNativeZoom, así que simplemente pongo un tileLayer nuevo
	/*
	// borro atribuciones del mapa
	for (let clave of Object.keys(Mimapa.attributionControl._attributions))
		Mimapa.attributionControl.removeAttribution(clave);
	// compruebo si hay que cambiar sólo la URL o si hay que regenerar Mitilelayer
	const gcnew = obtenerConfigMapaBase();
	if (!gcold || gcold.wms == gcnew.wms) {
		// cambio la URL
		Mitilelayer.setUrl(gcnew.url);
		// pongo la nueva atribución
		Mimapa.attributionControl.addAttribution(gcnew.options.attribution);
	}
	else {
		// elimino tileLayer anterior
		Mimapa.removeLayer(Mitilelayer);
		// pongo tileLayer nueva
		Mitilelayer = gcnew.wms? new WMSTileLayer(gcnew.url, gcnew.options).addTo(Mimapa) 
			: new TileLayer(gcnew.url, gcnew.options).addTo(Mimapa);
	}*/
}


////////////////////////////
// CAPA DEL MAPA LIGADO A LA EDICIÓN DEL INVENTARIO
function getMapLayer(zoom) {
	return getCapaMapa(getMapaActivo(Sesion.estado.ifn), zoom);
}


////////////////////////////
// BUCLE DE CONTROL DEL MAPA
function mapaMovido() {
	if (!Sesion.errordataprov) {
		// dic-26: si hay una actualización en curso, la cancelo y empiezo ya la de la vista nueva (antes se esperaba a que
		// terminase la de una vista que ya no se veía); las peticiones que la nueva siga necesitando no se cancelan, sino
		// que las comparte (queryInterface.js)
		if (Sesion.actualizandoMapa)
			cancelarActualizacion();
		actualizarMapa();
	}
}
// cancelo la actualización en curso (sin el evento de fin a GA, que no terminó)
function cancelarActualizacion() {
	if (Sesion.controlActualizar)
		Sesion.controlActualizar.abort();
	if (Sesion.idTimeoutActualizar != null) {
		clearTimeout(Sesion.idTimeoutActualizar);
		trazaFinTiempo("Actualización I" + Sesion.idTimeoutActualizar);
		traza("I" + Sesion.idTimeoutActualizar + " - Actualización cancelada: el mapa se movió");
		trazaFinGrupo();
		Sesion.idTimeoutActualizar = null;
	}
	Sesion.actualizandoMapa = false;
}
async function actualizarMapa() {
	// si no estoy en modo mapa no continúo con la actualización
	if (Sesion.estado.path !== "map")
		return;
	
	// actualizo zoom
	const zoomPrevio = Sesion.zoom;
	Sesion.zoom = Mimapa.getZoom();
	
	// detecto si hay que revisar las parcelas con múltiples secciones por cambio de zoom
	const revisarParcelasMulti = (zoomPrevio >= config.zParcelaMulti && Sesion.zoom < config.zParcelaMulti) ||
		(zoomPrevio < config.zParcelaMulti && Sesion.zoom >= config.zParcelaMulti);
		
	// obtengo grid de celdas para el mapa
	// limito el zoom en las celdas para evitar explosión en zooms muy altos que no aportan nada
	const zoomCelda = Sesion.zoom > config.zMaxCelda? config.zMaxCelda : Sesion.zoom;
	Sesion.zoomUsados[zoomCelda] = true; // para el cacheo
	const grid = getGrid(Mimapa.getBounds(), zoomCelda);

	// mapa ligado a la edición del inventario y su capa
	const mapaActivo = getMapaActivo(Sesion.estado.ifn);
	const capaActiva = getCapaMapa(mapaActivo, zoomCelda);
	const capaPortugal = getCapaMapa(config.mapaPortugal, zoomCelda);
	// hay cambio de capa si cambia el mapa o la capa del mapa o la del COS2018
	// dic-26: capa de cada mapa; al cambiar, sólo se quitan las teselas de los mapas cuya capa cambia (así las del COS2018
	// se quedan al cambiar de inventario)
	// (dic-26: una capa con "clave" es una versión simplificada de la geometría de su capa para pocos zooms; cambiar a ella o
	// desde ella es un cambio de capa, para repintar las teselas con su geometría)
	const idCapa = c => c? c.layer + (c.clave? ':' + c.clave : '') : null;
	const capasMapas = { [mapaActivo]: idCapa(capaActiva) };
	if (config.mapaPortugal)
		capasMapas[config.mapaPortugal] = idCapa(capaPortugal);
	const capasPrevias = Sesion.capasMapas || {};
	const mapasCambiados = new Set(Object.keys({ ...capasPrevias, ...capasMapas }).filter(m => capasPrevias[m] !== capasMapas[m]));
	Sesion.capasMapas = capasMapas;
	
	// inicializaciones progreso y estadísticos
	Sesion.infoTeselas = {
		celdas: (1 + grid.cellE - grid.cellW) * (1 + grid.cellN - grid.cellS),
		mapa: mapaActivo,
		capa: capaActiva? capaActiva.layer : null,
		// capa de cada mapa (para elegir la geometría de cada tesela)
		capas: { [mapaActivo]: capaActiva? capaActiva.layer : null, [config.mapaPortugal]: capaPortugal? capaPortugal.layer : null },
		// configuración de la capa de cada mapa (dic-26: para la geometría simplificada de las capas con "clave")
		cfgCapas: { [mapaActivo]: capaActiva, [config.mapaPortugal]: capaPortugal },
		mapasCambiados: mapasCambiados,
		celdasMediadas: [],
		teselasTotales: 1000, // para que no sea 0
		teselasCompletadas: 0,
		teselasPintadas: 0,
		urlsRed: [],
		urlsCache: [],
		pintar: false // preinicializo
	};
	Sesion.infoParcelas = {
		celdas: (1 + grid.cellE - grid.cellW) * (1 + grid.cellN - grid.cellS),
		celdasCompletadas: [],
		celdasArbolesCompletadas: [],
		parcelasCompletadas: [],
		parcelasArbolesCompletadas: [],
		urlsRed: [],
		urlsCache: [],
		ifn: Sesion.estado.ifn, // versión del ifn
		modoArbol: Sesion.zoom >= config.zArbol,
		pintar: Sesion.estado.plots && Sesion.zoom >= config.zParcela
	};
	Sesion.progreso = pintarBarraProgreso;

	
	// inicialización primordial
	inicioActualizarMapa();
	const idtimeout = Sesion.idTimeoutActualizar;
	const signal = Sesion.controlActualizar.signal; // dic-26: para cancelar sus peticiones si queda obsoleta
	
	// actualizo info celdas para GA
	setEventData('num_cells', Sesion.infoParcelas.celdas);
	
	// array de promesas global
	let promesas = [];
	// celdas de teselas de la vista (dic-26: no se sueltan de la memoria)
	const celdasVista = new Set();
		
	/* TODO: pinto
	for (let x=grid.cellW; x<=grid.cellE; x++) {
		for (let y=grid.cellS; y<=grid.cellN; y++) {
			const cb = getCeldaBounds(x, y, Sesion.zoom);
			new Rectangle(cb, {color: "#ff7800", weight: 1}).addTo(Mimapa);
		}
	}*/	
	
	
	//
	// PROVINCIAS
	//
	// detecto si hay que mostrar las provincias o no
	if (Sesion.estado.mapDetails === "regions" || (Sesion.estado.mapDetails === "auto" && Sesion.zoom < config.zParcela))
		pintarProvincias();
	else
		quitarProvincias();
	
	//
	// MUNICIPIOS (dic-26, fase 6): sólo con la capa «Municipios», en cualquier zoom (el nivel de geometría va con el zoom)
	//
	if (Sesion.estado.mapDetails === "munis")
		cargarMunis(); // asíncrona: no espero
	else
		quitarMunis();
		
	//
	// TESELAS
	//
	// detecto si hay que mostrar las teselas
	//if (Sesion.estado.layer === "landcover")
	if (capaActiva && (Sesion.estado.mapDetails === "patches" ||
			(Sesion.estado.mapDetails === "auto" && Sesion.zoom >= config.zParcela))) { // dic-26: también con satélite (estilo propio)
		Sesion.infoTeselas.pintar = true;		
	}
	// procesamiento teselas	
	if (!Sesion.infoTeselas.pintar)
		quitarTeselas(); // fuera teselas del mapa
	else {
		// inicializo array de promesas celdas para luego coordinar
		let dpcpromises = [];
		let objceldas = [];
		// trabajo celda a celda
		for (let x=grid.cellW; x<=grid.cellE; x++) {
			for (let y=grid.cellS; y<=grid.cellN; y++) {
				// preparo objeto de la celda
				const objcelda = {
					zoom: zoomCelda,
					cellX: x,
					cellY: y,
					et: 'z' + zoomCelda + '_x' + x + '_y' + y + '_' + mapaActivo,
					mapa: mapaActivo,
					idtimeout: idtimeout, // para actualizar Sesion.infoTeselas sólo si toca
					signal: signal
				};
				// guardo objcelda
				objceldas.push(objcelda);
				celdasVista.add(objcelda.et);
				// hago la petición para descubrir las teselas de la celda
				dpcpromises.push( discoverPatchesInCell(objcelda, Sesion) );
			}
		}
		
		// limpieza de teselas si hay cambio de capa y si no borro las teselas no visibles
		const cambiados = Sesion.infoTeselas.mapasCambiados;
		delete Sesion.infoTeselas.mapasCambiados; // no hace falta repetir
		const mapasPintados = new Set();
		for (const turi in Sesion.tesPintadas) {
			const otes = Datos.teselas[turi];
			if (otes) mapasPintados.add(otes.mapa);
		}
		if (cambiados && cambiados.size && [...mapasPintados].every(m => cambiados.has(m))) {
			// cambian las capas de todos los mapas pintados: más rápido quitar la capa entera
			quitarTeselas();
		}
		else {
			if (cambiados && cambiados.size) {
				// quito sólo las teselas de los mapas cuya capa cambia
				for (const turi of Object.keys(Sesion.tesPintadas)) {
					const otes = Datos.teselas[turi];
					if (otes && cambiados.has(otes.mapa) && typeof Sesion.tesPintadas[turi] === 'object') {
						Layers.tess.removeLayer(Sesion.tesPintadas[turi]);
						delete Sesion.tesPintadas[turi];
						delete Sesion.tesPopupsRegenerar[turi];
					}
				}
			}
			trazaTiempo("Borrado de teselas");		
			const gridBounds = getGridBounds(grid, zoomCelda);
			let turisBorrar = [];
			// dic-26: la caja de cada tesela ya viene en sus datos (más rápido que getBounds de su capa de Leaflet)
			const gW = gridBounds.getWest(), gE = gridBounds.getEast(), gS = gridBounds.getSouth(), gN = gridBounds.getNorth();
			for (let turi in Sesion.tesPintadas) {
				// caso raro: hueco de tesela reservado, pero no pintado (tendrá un true), simplemente borro el hueco
				if (Sesion.tesPintadas[turi] && typeof Sesion.tesPintadas[turi] !== 'object')
					delete Sesion.tesPintadas[turi];
				else {
					const ot = Datos.teselas[turi];
					const fuera = ot && ot.west != null && !isNaN(ot.west)?
						(ot.east < gW || ot.west > gE || ot.north < gS || ot.south > gN) :
						!gridBounds.intersects(Sesion.tesPintadas[turi].getBounds());
					if (fuera)
						turisBorrar.push(turi);
					else {
						// dic-26: al alejarse en una capa con área mínima, fuera las teselas que ya no llegan a ese mínimo
						// (antes se quedaban pintadas y se reproyectaban en cada zoom sin hacer falta)
						if (!teselaVisibleEnZoom(Datos.teselas[turi], zoomCelda))
							turisBorrar.push(turi);
					}
				}
			}
			traza("#teselas pintadas: " + Object.keys(Sesion.tesPintadas).length + " - #teselas a borrar: " + turisBorrar.length);
			for (let turib of turisBorrar) {
				Layers.tess.removeLayer(Sesion.tesPintadas[turib]);
				delete Sesion.tesPintadas[turib];
				delete Sesion.tesPopupsRegenerar[turib];
			}
			trazaFinTiempo("Borrado de teselas");
		}
		
		// llamo al procesador de teselas (que actuará una vez que recupere todas las teselas de las celdas)
		promesas.push( processPatches(idtimeout, objceldas, dpcpromises, Sesion) );
	}
		
	
	//
	// PARCELAS Y ÁRBOLES
	//	
	// procesamiento parcelas y árboles
	if (!Sesion.infoParcelas.pintar) {
		// fuera parcelas y árboles del mapa
		quitarParcelas();
		quitarArboles();
	}
	else {
		// ajuste radio parcela en modo no árbol
		if (!Sesion.infoParcelas.modoArbol) {		
			// calculo radio para pintar según el zoom
			const radio = Sesion.zoom > config.zCambioRadio? config.radioParcela - (config.radioParcela - config.radioParcelaN3)*(Sesion.zoom - config.zCambioRadio)/(config.zArbol - config.zCambioRadio)
				 : config.radioParcela;
			// si no coincide el radio o el trazo (dic-26: cambia con el zoom) con el de la sesión, me cargo la capa
			const trazo = claveTrazoParcelas(Sesion.zoom); // dic-26: cambia con el zoom y con el mapa base
			if (radio != Sesion.radioParPintadas || trazo !== Sesion.trazoParPintadas)
				quitarParcelas();
			// guardo radio y trazo de la sesión
			Sesion.radioParPintadas = radio;
			Sesion.trazoParPintadas = trazo;
		}		
		
		// limpieza de árboles y parcelas según el modo
		const gridBounds = getGridBounds(grid, zoomCelda);
		let purisBorrar = [];
		if (Sesion.infoParcelas.modoArbol) {
			quitarParcelas(); // quita las parcelas del modo parcela			
			trazaTiempo("Borrado de parcelas árboles");		
			// detección de parcelas a borrar
			for (let puri in Sesion.parcarbPintadas) {
				if (Datos.parcelas[puri].ifn !== Sesion.infoParcelas.ifn) // fuera si distinta versión
					purisBorrar.push(puri);
				else {	// extraigo coordenadas del círculo exterior para detectar si se muestra o no
					const cbounds = Sesion.parcarbPintadas[puri][0].getBounds();
					if (!gridBounds.intersects(cbounds) && !gridBounds.contains(cbounds) )
						purisBorrar.push(puri);
				}
			}
			traza("#parcelas pintadas: " + Object.keys(Sesion.parcarbPintadas).length + " - #parcelas a borrar: " + purisBorrar.length);
			// vamos con el borrado	parcela a parcela	
			for (let purib of purisBorrar) {
				// borrado círculos
				for (let pc of Sesion.parcarbPintadas[purib])
					Layers.arbs.removeLayer(pc);
				// borrado árboles
				for (let arburi of Datos.parcelas[purib].arbs) {
					if (Sesion.arbPintados[arburi]) {
						Layers.arbs.removeLayer(Sesion.arbPintados[arburi]);
						delete Sesion.arbPintados[arburi];
					}
				}
				delete Sesion.parcarbPintadas[purib];
			}
			trazaFinTiempo("Borrado de parcelas árboles");
		}
		else  {
			quitarArboles(); // quita los círculos y los árboles del modo árbol			
			trazaTiempo("Borrado de parcelas");		
			// detección de parcelas a borrar
			for (let puri in Sesion.parPintadas) {
				if (Datos.parcelas[puri].ifn !== Sesion.infoParcelas.ifn) // fuera si distinta versión
					purisBorrar.push(puri);
				else {	// miro coordenadas
					const pbounds = Array.isArray(Sesion.parPintadas[puri])? Sesion.parPintadas[puri][0].getBounds() : Sesion.parPintadas[puri].getBounds();
					if (!gridBounds.intersects(pbounds) && !gridBounds.contains(pbounds) )
						purisBorrar.push(puri);
				}
			}
			traza("#parcelas pintadas: " + Object.keys(Sesion.parPintadas).length + " - #parcelas a borrar: " + purisBorrar.length);
			// vamos con el borrado	parcela a parcela	
			for (let purib of purisBorrar) {
				if (Array.isArray(Sesion.parPintadas[purib])) {
					for (let parelb of Sesion.parPintadas[purib])
						Layers.parcs.removeLayer(parelb);
				}
				else			
					Layers.parcs.removeLayer(Sesion.parPintadas[purib]);
				delete Sesion.parPintadas[purib];
				delete Sesion.parPintadasMulti[purib];
				delete Sesion.parPopupsRegenerar[purib];
			}
			trazaFinTiempo("Borrado de parcelas");
			
			if (revisarParcelasMulti) {
				traza("#parcelas multi revisar: " + Object.keys(Sesion.parPintadasMulti).length);
				ajustarColorParcelas(Object.keys(Sesion.parPintadasMulti));			
			}
		}
		
		// ahora utilizo el array de promesas global
		// inicializo array de promesas celdas para luego coordinar
		//let dpcpromises = [];
		//let objceldas = []; // => ya no hace falta
		// trabajo celda a celda
		for (let x=grid.cellW; x<=grid.cellE; x++) {
			for (let y=grid.cellS; y<=grid.cellN; y++) {
				// preparo objeto de la celda
				const objcelda = {
					zoom: zoomCelda,
					cellX: x,
					cellY: y,
					et: 'z' + zoomCelda + '_x' + x + '_y' + y + '_' + Sesion.infoParcelas.ifn,
					ifn: Sesion.infoParcelas.ifn,
					modoArbol: Sesion.infoParcelas.modoArbol,
					idtimeout: idtimeout, // para actualizar Sesion.infoTeselas sólo si toca
					signal: signal
				};
				// guardo objcelda => ya no hace falta
				//objceldas.push(objcelda);
				// hago la petición para descubrir las parcelas de la celda (previo)
				//dpcpromises.push( discoverPlotsInCell(objcelda, Sesion) );
				// ahora utilizo el array de promesas global
				promesas.push( discoverPlotsInCell(objcelda, Sesion) );
			}
		}
		
		// esto ya no hace falta al hacerlo todo de un paso en discoverPlotsInCell
		// llamo al procesador de parcelas (que actuará una vez que recupere todas las parcelas de las celdas)
		//promesas.push( processPlots(idtimeout, objceldas, dpcpromises, Sesion) ); 
	}	
	
	// espero a que terminen todas las promesas de las celdas para hacer logging
	// dic-26: allSettled, para que un fallo en una celda (p. ej. un 5xx de CRAFTS) no deje el mapa bloqueado hasta que
	// venza el temporizador (la celda sigue pendiente y se vuelve a pedir en la siguiente actualización)
	const resultados = await Promise.allSettled(promesas);
	for (const r of resultados)
		if (r.status === 'rejected')
			logError('actualización del mapa', r.reason);
	
	// logging si no ha vencido el temporizador de actualización...
	if (idtimeout == Sesion.idTimeoutActualizar) {
		let ured = 0;
		let ucache = 0;
		// logging teselas
		if (Sesion.infoTeselas.pintar) {
			const urlsRed = Sesion.infoTeselas.urlsRed.reduce((memo, num) => memo + num, 0);
			const urlsCache = Sesion.infoTeselas.urlsCache.reduce((memo, num) => memo + num, 0);
			ured += urlsRed;
			ucache += urlsCache;
			traza("teselas I" + Sesion.idTimeoutActualizar  + " #celdas: " + Sesion.infoTeselas.celdas + 
				" #teselas: " + Sesion.infoTeselas.teselasTotales + " #teselas cargadas: " + Sesion.infoTeselas.teselasCompletadas +
				" #teselas pintadas: " + Sesion.infoTeselas.teselasPintadas + 
				" #urlsRed: " + urlsRed + " #urlsCache: " + urlsCache);
		}
		// logging celdas parcelas
		if (Sesion.infoParcelas.pintar) {
			const urlsRed = Sesion.infoParcelas.urlsRed.reduce((memo, num) => memo + num, 0);
			const urlsCache = Sesion.infoParcelas.urlsCache.reduce((memo, num) => memo + num, 0);
			ured += urlsRed;
			ucache += urlsCache;
			const plistas = Sesion.infoParcelas.modoArbol? Sesion.infoParcelas.parcelasArbolesCompletadas : Sesion.infoParcelas.parcelasCompletadas;
			const npl = plistas.reduce((memo, num) => memo + num, 0);
			const ppintadas = Sesion.infoParcelas.modoArbol? Sesion.parcarbPintadas : Sesion.parPintadas;
			const npp = Object.keys(ppintadas).length;
			traza("parcelas I" + Sesion.idTimeoutActualizar  + " #celdas: " + Sesion.infoParcelas.celdas + 
				" #parcelas: " + npl + " #parcelas pintadas: " + npp + 
				" #urlsRed: " + urlsRed + " #urlsCache: " + urlsCache);
		}	
		// resumen de la actualización para la consola (dic-26)
		Sesion.resumenAct = { red: ured, cache: ucache,
			tes: Sesion.infoTeselas.pintar? Sesion.infoTeselas.teselasPintadas : null,
			par: Sesion.infoParcelas.pintar? Object.keys(Sesion.infoParcelas.modoArbol? Sesion.parcarbPintadas : Sesion.parPintadas).length : null };
		// actualizo info urls para GA
		setEventData('urls_network', ured);
		setEventData('urls_cache', ucache);			
	}
		
	// rutina fin actualización del mapa si no ha vencido el temporizador de actualización
	if (idtimeout == Sesion.idTimeoutActualizar) {
		finActualizarMapa();
		// dic-26: si hay demasiadas teselas en memoria, suelto las de las celdas menos usadas
		podarTeselas(celdasVista);
		
		// muestro tostada IFN2 (primera vez en la sesión)
		if (tostadaIFN2pend && Sesion.estado.ifn === "ifn2") {		
			// aviso con una tostada de agujeros en el IFN2
			document.getElementById("mitostadaStrong").innerHTML = getLiteral(dict.title);
			document.getElementById("mitostadaBody").innerHTML = getLiteral(dict.toastIFN2);
			const tostada = bootstrap.Toast.getOrCreateInstance(document.getElementById('mitostada'));
			tostada.show();
			// ya no muestro más		
			tostadaIFN2pend = false;
		}	
	}
}
function inicioActualizarMapa() {
	// mapa actual
	Sesion.mapaMovido = false;
	// quito timeout anterior (importante llamar tras Sesion.mapaMovido = false)
	finActualizarMapa();
	// pongo bloqueo a actualizaciones
	Sesion.actualizandoMapa = true;
	// dic-26: control para cancelar las peticiones de esta actualización si queda obsoleta
	Sesion.controlActualizar = new AbortController();
	
	// pinto la barra de progreso
	pintarBarraProgreso(true, Sesion);
	
	// actualizo la localización del estado de la sesión
	Sesion.estado.loc.lat = Mimapa.getCenter().lat;
	Sesion.estado.loc.lng = Mimapa.getCenter().lng;
	Sesion.estado.loc.z = Mimapa.getZoom();
		
	// reajusto url y actualizo página en la historia si hay cambio en URL
	if (window.location.href !== obtenerURL())
		history.replaceState(Sesion.estado, "", obtenerURL());
	
	// ajuste propiedad meta de la url
	document.querySelector("meta[property='og:url']").setAttribute('content', window.location.href);	
	
	// pongo timeout para que quite el bloqueo tras 10 segundos (por si acaso se bloquea indefinidamente)
	Sesion.idTimeoutActualizar = setTimeout(function(){	
		// mando evento de timeout a GA	
		sendMapTimeoutEvent();
		
		console.warn("Venció el temporizador de " +  Math.round(Sesion.timeout/1000) + " segundos antes de terminar de actualizar el mapa");
		// logging teselas
		if (Sesion.infoTeselas.pintar) {
			const urlsRed = Sesion.infoTeselas.urlsRed.reduce((memo, num) => memo + num, 0);
			const urlsCache = Sesion.infoTeselas.urlsCache.reduce((memo, num) => memo + num, 0);
			traza("teselas I" + Sesion.idTimeoutActualizar  + " #celdas: " + Sesion.infoTeselas.celdas + 
				" #teselas: " + Sesion.infoTeselas.teselasTotales + " #teselas cargadas: " + Sesion.infoTeselas.teselasCompletadas +
				" #teselas pintadas: " + Sesion.infoTeselas.teselasPintadas + 
				" #urlsRed: " + urlsRed + " #urlsCache: " + urlsCache);
		}
		// logging celdas parcelas
		if (Sesion.infoParcelas.pintar) {
			const urlsRed = Sesion.infoParcelas.urlsRed.reduce((memo, num) => memo + num, 0);
			const urlsCache = Sesion.infoParcelas.urlsCache.reduce((memo, num) => memo + num, 0);
			const plistas = Sesion.infoParcelas.modoArbol? Sesion.infoParcelas.parcelasArbolesCompletadas : Sesion.infoParcelas.parcelasCompletadas;
			const npl = plistas.reduce((memo, num) => memo + num, 0);
			const ppintadas = Sesion.infoParcelas.modoArbol? Sesion.parcarbPintadas : Sesion.parPintadas;
			const npp = Object.keys(ppintadas).length;
			traza("parcelas I" + Sesion.idTimeoutActualizar  + " #celdas: " + Sesion.infoParcelas.celdas + 
				" #parcelas: " + npl + " #parcelas pintadas: " + npp + 
				" #urlsRed: " + urlsRed + " #urlsCache: " + urlsCache);
		}			
		trazaFinGrupo();
		
		// dic-26: dejo de esperar sus peticiones (la actualización siguiente se suma a las que siga necesitando)
		Sesion.controlActualizar.abort();
		Sesion.actualizandoMapa = false;
		Sesion.idTimeoutActualizar = null;
		// actualizo timeout
		Sesion.timeout += config.timeoutStep;
		Sesion.huboTimeout = true;		
		// y llamo a mapaMovido
		mapaMovido();
	}, Sesion.timeout);
	// logging
	trazaGrupo("I" + Sesion.idTimeoutActualizar + " - Actualizando mapa");
	trazaTiempo("Actualización I" + Sesion.idTimeoutActualizar);
	Sesion.resumenAct = null;
	Sesion.t0Actualizar = performance.now(); // (dic-26: marcador UserTiming para los perfiles)
	traza("URL: " + window.location);
	traza("Temporizador actualización: " +  Math.round(Sesion.timeout/1000) + " segundos");
	//console.log(" -> bloqueando actualizaciones y poniendo temporizador antibloqueo: " + Sesion.idTimeoutActualizar);
		
	// inicializo el evento para enviar a Google Analytics
	initMapEvent();
}
function finActualizarMapa() {
	//console.log(" -> fin de actualización del mapa, quito temporizador antibloqueo");
	Sesion.actualizandoMapa = false; // quito bloqueo
	// cancelo timeout anterior (si existiera)
	if (Sesion.idTimeoutActualizar != null) {
		clearTimeout(Sesion.idTimeoutActualizar);
		trazaFinTiempo("Actualización I" + Sesion.idTimeoutActualizar);
		try { performance.measure("Actualización I" + Sesion.idTimeoutActualizar, { start: Sesion.t0Actualizar }); } catch (err) {}
		trazaFinGrupo();
		// dic-26: una línea por actualización: zoom, lo pintado, peticiones y tiempo
		const r = Sesion.resumenAct;
		const partes = [ 'z' + Sesion.zoom ];
		if (r && r.tes != null) partes.push(r.tes + ' teselas');
		if (r && r.par != null) partes.push(r.par + (Sesion.infoParcelas.modoArbol? ' parcelas con árboles' : ' parcelas'));
		if (r && (r.red || r.cache)) partes.push('peticiones: ' + r.red + ' a CRAFTS y ' + r.cache + ' de la caché');
		console.info("Mapa actualizado en " + Math.round(performance.now() - Sesion.t0Actualizar) + " ms (" + partes.join(', ') + ")");
		Sesion.idTimeoutActualizar = null;
		// escondo la barra de progreso
		pintarBarraProgreso(false, Sesion);
		// actualización timeout
		if (!Sesion.huboTimeout && Sesion.timeout > config.timeout) // si no hubo timeout resto config.timeoutStep (sin superar el valor inicial)
			Sesion.timeout -= config.timeoutStep;
		Sesion.huboTimeout = false; // inicializo para la siguiente
		// mando evento de fin de actualización del mapa
		sendTimedEvent();		
	}
			
	// llamo a actualizar el mapa si es necesario
	if (Sesion.mapaMovido) {
		traza("El mapa se había movido, vuelvo a actualizar");
		mapaMovido();
	}
	else if (Sesion.ponerAlertaCuestionario) {
		// miro si pongo el cuestionario
		const ahora = Date.now();
		if (ahora - Sesion.inicioSesion > config.intraSessionQGap) {
			// pongo el cuestionario
			document.getElementById("mimapa").insertAdjacentHTML("beforeend", alertQuestionnaireTemplate);
			// ya no lo vuelvo a poner en la sesión
			Sesion.ponerAlertaCuestionario = false;
			// y pongo los handlers de los botones
			document.getElementById("questbotyes").addEventListener("click", function() {
				// vamos al questionario (nueva pestaña)
				const questurl = this.getAttribute("questurl");
				const win = window.open(questurl, '_blank', 'noopener');
				if (win) win.focus(); // dic-26: null si el navegador bloquea la ventana
				// no más cuestionarios
				localStorage.setItem('cuestionarioNo', true);
				// quito la alerta
				document.getElementById("questalert").remove();
			});
			document.getElementById("questbotno").addEventListener("click", function() {
				// reajusto a ahora más 3 semanas
				const nuevo = ahora + 21*24*3600*1000;
				localStorage.setItem('timestampPrimeraSesion', nuevo);
				// quito la alerta
				document.getElementById("questalert").remove();
			});
			document.getElementById("questbotlater").addEventListener("click", function() {
				// reajusto a ahora 
				localStorage.setItem('timestampPrimeraSesion', ahora);
				// quito la alerta
				document.getElementById("questalert").remove();
			});
		}
	}
}

function pintarBarraProgreso(mostrar, sesion) {
	const mibarradiv = document.getElementById('mibarradiv');
	if (mostrar) {
		let mibarra = document.getElementById('mibarra');
		let total = 0;
		let comp = 0;
		// teselas
		if (sesion.infoTeselas.pintar) {			
			total += 100;
			const celdasmed = sesion.infoTeselas.celdasMediadas.reduce((memo, num) => memo + num, 0);
			if (sesion.infoTeselas.teselasTotales == 0)
				comp += 100*celdasmed/sesion.infoTeselas.celdas;
			else {
				comp += (30*celdasmed/sesion.infoTeselas.celdas 
					+ 40*sesion.infoTeselas.teselasCompletadas/sesion.infoTeselas.teselasTotales
					+ 30*sesion.infoTeselas.teselasPintadas/sesion.infoTeselas.teselasTotales); // de 0 a 100
			}
		}
		// parcelas
		if (sesion.infoParcelas.pintar) {
			total += 100;
			const clistas = sesion.infoParcelas.celdasCompletadas.reduce((memo, num) => memo + num, 0);
			comp += 100*clistas/sesion.infoParcelas.celdas;
			if (sesion.infoParcelas.modoArbol) {
				total += 40;
				const carblistas = sesion.infoParcelas.celdasArbolesCompletadas.reduce((memo, num) => memo + num, 0);
				comp += 40*carblistas/sesion.infoParcelas.celdas;
			}
		}
		// calculo porc (hasta 99)
		const porc = total == 0? 0 : Math.floor( 99 * comp / total );
		//console.log("Progreso: " + porc + " - total: " + total + " - comp: " + comp);
		// ajusto barra
		mibarradiv.setAttribute('aria-valuenow', porc);
		mibarra.style.width = porc + '%';
		mibarra.innerHTML = porc + '%';
		// mensajillo de cargando
		let mibarraLoading = document.getElementById('mibarra_loading');
		const porcLoading = 100 - porc;
		if (porcLoading > 30) {
			mibarraLoading.classList.remove('d-none');
			mibarraLoading.style.width = porcLoading + '%';
		}
		else
			mibarraLoading.classList.add('d-none');
		// muestro la barra de progreso
		mibarradiv.classList.remove('d-none');
	} 
	else  // escondo la barra
		mibarradiv.classList.add('d-none');	
}

export { Mimapa, inicializarMapa, getMapLayer, mapaMovido, finActualizarMapa, actualizarMapaBase };