/*
   Eventos de Google Analytics (GA4). dic-26: se mandan con gtag.js (cargado en el <head> de la página, con el modo de
   consentimiento) y no con Firebase Analytics, que usaba el mismo ID de medición y duplicaba las páginas vistas.
*/
import { Sesion } from '../main.js';
import { loc2string } from './util.js';

let eventData = undefined;

function initMapEvent() {
	eventData = {};
	// inicializo content_type, content_id, ifn, map_type, num_cells, urls_network y urls_cache
	eventData.content_type = 'map';
	eventData.content_id = loc2string(Sesion.estado.loc);
	eventData.ifn = Sesion.estado.ifn;
	eventData.map_type = Sesion.estado.mapType;
	eventData.map_details = Sesion.estado.mapDetails;
	// capas ráster (dic-26): variable, periodo y mes en uso
	const raster = Sesion.estado.mapDetails === 'climate' ? { raster_variable: Sesion.estado.climaVar, raster_period: Sesion.estado.climaPeriodo,
		raster_month: Sesion.estado.climaMes } : Sesion.estado.mapDetails === 'dasolidar' ? { raster_variable: Sesion.estado.dasoVar } : {};
	for (const k in raster)
		if (raster[k])
			eventData[k] = raster[k];
	eventData.num_cells = 0;
	eventData.urls_network = 0;
	eventData.urls_cache = 0;
	// timestamp in milliseconds
	eventData.init = Date.now();
}

function initTimedEvent(initData) {
	eventData = {};
	// inicializo lo que me pase
	for (const key in initData)
		eventData[key] = initData[key];
	// timestamp in milliseconds
	eventData.init = Date.now();
}

// común a cualquier evento para incluir lo que haga falta
function setEventData(key, value) {
	if (eventData != undefined) 
		eventData[key] = value;
}

// común a eventos select_content de mapa y de contenidos medibles
function sendTimedEvent(eventName) {
	if (eventData != undefined) {
		// timestamp de fin en milisegundos
		eventData.end = Date.now(); // timestamp in milliseconds 		
		// calculo latencia y elimino init y end
		eventData.latency_ms = eventData.end - eventData.init;
		delete eventData.end;
		delete eventData.init;
		// envío el evento (por defecto evento 'select_content')
		const en = eventName? eventName : 'select_content';
		sendEvent(en, eventData);	
	}
}

// caso especial para timeout del mapa
function sendMapTimeoutEvent() {
	if (eventData != undefined) {
		// cambio el content_type
		eventData.content_type = 'map_timeout';	
		// pongo por latencia el timeout y elimino init y end
		eventData.latency_ms = Sesion.timeout;
		delete eventData.end;
		delete eventData.init;
		// envío el evento
		sendEvent('select_content', eventData);
	}
}

// mando evento (si gtag.js no está, p. ej. por un bloqueador, no se manda nada)
function sendEvent(eventName, edata) {
	//console.debug('GA', eventName, edata);
	if (typeof window.gtag === 'function')
		window.gtag('event', eventName, edata ?? {});
}

export { initMapEvent, initTimedEvent, setEventData, sendTimedEvent, sendMapTimeoutEvent, sendEvent };
