/*
   Forest Explorer: tour de la aplicación (Shepherd). dic-26: rehecho para la v3, con el selector de inventario y su
   cartografía, el panel de capas, el control de parcelas, los popups y el dashboard; textos en inglés, español y
   portugués (claves tour* de dictionary.json).

   Cada paso se ata a un elemento de la interfaz si existe (si no, sale centrado o se salta, según el paso); los pasos de
   zoom no salen en pantallas táctiles, y los de los filtros de taxón, sólo si hay taxones o parcelas en el mapa.
*/
import dict from '../data/dictionary.json';

import Shepherd from 'shepherd.js';
import { offset } from '@floating-ui/dom';

import { Sesion } from '../main.js';
import { getLiteral } from './util.js';
import { sendEvent } from './events.js';

function lanzarTour() {
	// marco como completado el tour para que no se lance solo otra vez (setItem sólo guarda cadenas)
	localStorage.setItem('tourCompletado', true);
	sendEvent('tutorial_begin');

	const tour = new Shepherd.Tour({
		useModalOverlay: true,
		defaultStepOptions: {
			cancelIcon: { enabled: true },
			scrollTo: { behavior: 'smooth', block: 'center' }
		}
	});
	const atras = { text: getLiteral(dict.tourBack), classes: 'shepherd-button-secondary', action() { return this.back(); } };
	const salir = { text: getLiteral(dict.tourExit), classes: 'shepherd-button-secondary', action() { return this.complete(); } };
	const siguiente = { text: getLiteral(dict.tourNext), action() { return this.next(); } };
	const hecho = { text: getLiteral(dict.tourDone), action() { sendEvent('tutorial_complete'); return this.complete(); } };

	// añade un paso: clave del diccionario (tour<clave>Title y tour<clave>Text), elemento (selector o nodo; sin él, centrado)
	// y lado; con obligatorio = false, el paso se salta si el elemento no está en la página
	let primero = true;
	function paso(clave, elemento, lado, obligatorio = true) {
		const el = typeof elemento === 'string' ? document.querySelector(elemento) : elemento;
		if (elemento && !el && !obligatorio)
			return;
		const opciones = {
			title: getLiteral(dict['tour' + clave + 'Title']),
			text: getLiteral(dict['tour' + clave + 'Text']),
			buttons: [primero ? salir : atras, siguiente]
		};
		if (el) {
			opciones.attachTo = { element: el, on: lado };
			opciones.classes = lado === 'top' ? 'mb-3' : lado === 'bottom' ? 'mt-3' : '';
			opciones.floatingUIOptions = { middleware: [offset({ mainAxis: 15, crossAxis: 0 })] };
		}
		tour.addStep(opciones);
		primero = false;
	}
	const tactil = matchMedia('(pointer: coarse)').matches;

	// bienvenida y mapa
	paso('Welcome');
	paso('Map');
	// botonera de la derecha, de abajo arriba
	if (!tactil)
		paso('Zoom', '.leaflet-control-zoom', 'top', false);
	paso('Locate', '.leaflet-control-locate', 'top', false);
	paso('Tour', '.tour', 'top', false);
	paso('Download', '.download', 'top', false);
	paso('Layers', '.div-layers', 'top', false);
	paso('Plots', '.div-plots', 'top', false);
	// panel de la izquierda
	paso('Menu', '#bot_inicio', 'bottom', false);
	paso('Taxon', '#bot_taxones', 'bottom', false);
	paso('Names', '#bot_mapnomci', 'bottom', false);
	paso('Inventory', '.ifnradio', 'bottom', false);
	paso('Place', '#toggle_lugares', 'bottom', false);
	// filtros de taxón (sólo lo que esté a la vista)
	const infos = document.querySelectorAll('.info_taxon');
	paso('TaxonInfo', Sesion.taxones.length == 0 ? infos[0] : infos[1], 'bottom', false);
	if (Sesion.estado.plots)
		paso('PlotFilter', Sesion.taxones.length == 0 ? '#filter-plantae' : '.tune_filter_taxon', 'bottom', false);
	paso('Color', '.color_filtro', 'bottom', false);
	paso('Remove', '.quitar_taxon', 'top', false);
	// popups y dashboard, y fin
	paso('Dashboard');
	tour.addStep({
		title: getLiteral(dict.tourEndTitle),
		text: getLiteral(dict.tourEndText),
		buttons: [atras, hecho]
	});

	tour.start();
}

export { lanzarTour };
