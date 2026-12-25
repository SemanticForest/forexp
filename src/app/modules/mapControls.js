import config from '../data/config.json';
import dict from '../data/dictionary.json';
import clasesParcela from '../data/clasesParcela.json';
import { cardTemplate, layerGroupTemplate, plotsControlTemplate, plotsOptionTemplate, plotsFollowTemplate } from '../data/htmlTemplates.js';

import Mustache from 'mustache';
import bootstrap from "bootstrap/dist/js/bootstrap.bundle.min.js";
import { Control, FeatureGroup, DomUtil, DomEvent } from 'leaflet';
import { LocateControl } from "leaflet.locatecontrol";
import "leaflet.locatecontrol/dist/L.Control.Locate.min.css";
import { PoligonoControl } from './poligono.js';


import { Sesion, Datos, Layers, obtenerURL, cargarURL } from '../main.js';
import { Mimapa, mapaMovido, actualizarMapaBase } from './map.js';
import { handlerFiltrarTaxon, handlerNombreCientifico, visualizarFiltrosTaxon, handlerAjustarFiltroTaxon,
	correspondenciaTaxon, correspondenciasExpuris } from './taxons.js';
import { renderEntradaLugares, obtenerSugerenciasLugares, renderSugerenciasLugares, ajustarLugarfocus } from './places.js';
import { ajustarPopupsProvincias, quitarProvincias } from './provinces.js';
import { quitarMunis } from './municipalities.js';
import { ajustarPopupsTeselas, quitarTeselas } from './patches.js';
import { ajustarPopupsParcelas, quitarParcelas, inventariosSeguimiento, grupoClaseActivo } from './plots.js';
import { ajustarPopupsArboles, quitarArboles } from './trees.js';
import { lanzarTour } from './shepherd.js';
import { prepararDescarga } from './download.js';
import { getLiteral } from './util.js';
import { sendEvent } from './events.js';

let drawControl;
let locateControl;

// PANEL DE CONTROL
function cargarPanel() {
	//  panel de control de info
	let panelInfo = new Control({'position':'topleft'});
	panelInfo.onAdd = function (map) {
		// creo div con clase "card" de bootstrap
		this._div = DomUtil.create('div', 'card ms-1 ms-sm-2 mt-1 mt-sm-2 panel-control');	// versión 5.3 bootstrap
		return this._div;
	};
	panelInfo.init = function () {
		// inicializo el panel con el nombre científico
		const obj = {
			nomci: Sesion.nomci,
			noplots: !Sesion.estado.plots,
			plantaeUnset: !Sesion.taxonesFiltros[config.treeUri]
		};
		const cardhtml = Mustache.render(cardTemplate, obj);
		document.querySelector(".panel-control").innerHTML = cardhtml;
		
		// handler del radio con la versión del ifn
		document.querySelectorAll('input[type=radio][name=ifnradio]').forEach(function(radio) {
			radio.addEventListener('change', function() {
    			// guardo el valor del ifn
				Sesion.estado.ifn = this.getAttribute('id');
				// borro contenido de "#taxones_block" ya que la taxonomía cambiará según la versión del IFN
				// (se regenerará el contenido al pulsar el botón de taxón)
				document.getElementById("taxones_block").innerHTML = "";
			 			
				// selección edición ifn
				sendEvent( 'select_content', { content_type: 'edition_' + Sesion.estado.ifn } );
			
			 	// la selección de taxones no cambia: recalculo con qué taxón se filtra cada uno en el nuevo inventario
			 	// (navegando la ontología: un grupo del IFN2 se filtra en el IFN3 con su género, y una especie del IFN3 en el IFN2 con su grupo)
			 	// (con las agrupaciones del IFN2 podría quedarme con menos filtros)
			 	const seleccion = Sesion.taxonesSel.length == Sesion.taxones.length? Sesion.taxonesSel : Sesion.taxones;
			 	const taxonesnew = [];
			 	const taxonesSelnew = [];
			 	const taxonesCorrExpurisnew = [];
			 	for (let ind = 0; ind < seleccion.length; ind++) {
			 		const txsel = seleccion[ind];
			 		const txant = Sesion.taxones[ind];
			 		const txmap = correspondenciaTaxon(txsel, Sesion.estado.ifn);
			 		// sólo lo incluyo si tiene correspondencia y no estaba
			 		if (txmap && !taxonesnew.includes(txmap)) {
				 		taxonesnew.push(txmap);
				 		taxonesSelnew.push(txsel);
				 		taxonesCorrExpurisnew.push( correspondenciasExpuris(Datos.taxones[txmap].expuris) );
			 		}
			 		// además, reemplazo lo que hubiera en el filtro de taxón de un ifn a otro
			 		if (txmap && Sesion.taxonesFiltros[txant] && txant !== txmap) {
			 			if (!Sesion.taxonesFiltros[txmap]) // no reescribo varias veces
				 			Sesion.taxonesFiltros[txmap] = Sesion.taxonesFiltros[txant];
			 			delete Sesion.taxonesFiltros[txant];
			 		}
			 	}
			 	Sesion.taxones = taxonesnew;
			 	Sesion.taxonesSel = taxonesSelnew;
			 	Sesion.taxonesCorrExpuris = taxonesCorrExpurisnew;
			 	
				// cierro los paneles de la derecha y rehago las opciones del control de parcelas y el nombre del mapa
				// forestal para el nuevo inventario (dic-26)
				cerrarPanelesDerecha();
				ajustarControlesInventario();

				 // reajusto URL
				history.replaceState(Sesion.estado, "", obtenerURL());
			 
				// actualizo filtros de taxón (para mapeos de taxones)
				visualizarFiltrosTaxon();
				// quito las provincias
				quitarProvincias();
				// quito las parcelas
				quitarParcelas();
				// llamo a actualizar el mapa
				mapaMovido();
			});
		});
		
		// handler del nombre científico
		document.querySelector('.nomci').addEventListener('change', handlerNombreCientifico);
		
		// handler de taxón
		document.getElementById('bot_taxones').addEventListener('click', handlerFiltrarTaxon);
		
		// handler ajustar_filtro plantae
		document.getElementById('filter-plantae').addEventListener('click', handlerAjustarFiltroTaxon);
		
		// handler del botón de buscar lugares
		document.getElementById('in_bot_lugares').addEventListener('change', function() {
			renderEntradaLugares(true);
		});
		
		// detecto cambios en la entrada de lugares
		// "search" es para detectar si el usuario hizo click en la X del formulario (clear button)
		document.getElementById("in_lugares").addEventListener("keyup", async function(e) {
			handleInputEvent(e);
		});
		document.getElementById("in_lugares").addEventListener("search", async function(e) {
			handleInputEvent(e);
		});
		let peticionLugares = 0;
		async function handleInputEvent(e) {
			// primero recupero la entrada
			const entrada = document.getElementById("in_lugares").value;
			// trato las teclas de arriba, abajo y enter			
			if (e.which === 13) { // ENTER key
					// sólo actúo si hay al menos una sugerencia (y habilitada)
				if (Array.from(document.getElementById("sugelugares").children).filter(child => !child.disabled).length > 0) {
					// si no había ninguna sugerencia seleccionada activo la primera
					if (Sesion.lugarfocus === -1) {
						Sesion.lugarfocus = 0;
						ajustarLugarfocus();
					}
						// y ahora vamos al lugar seleccionado
					Array.from(document.getElementById("sugelugares").children).filter(child => !child.disabled)[Sesion.lugarfocus].click();
				}
			} else if (e.which === 40) { // DOWN arrow key
				// incremento focus
				Sesion.lugarfocus++;
				ajustarLugarfocus();
			} else if (e.which === 38) { // UP arrow key
				// decremento focus
				Sesion.lugarfocus--;
				ajustarLugarfocus();
			} else if (e.which !== undefined) { // Normal case
				// si había marcador de municipio, lo quito
				if (Sesion.lugarmarker) {
					Sesion.lugarmarker.remove();
					Sesion.lugarmarker = null;
					Sesion.lugar = null;
				}
				// actúo según la entrada
				if (entrada.length === 0) { // No input
					document.getElementById("sugelugares").innerHTML = "";
					document.getElementById("sugelugares").classList.add("d-none");
				} else { // obtengo sugerencias y hago su render
					document.getElementById("sugelugares").classList.remove("d-none");
					// dic-26: sólo pinto las sugerencias de la última petición (las respuestas pueden llegar desordenadas)
					const npet = ++peticionLugares;
					const sugs = await obtenerSugerenciasLugares(entrada);
					if (npet === peticionLugares)
						renderSugerenciasLugares(sugs);
				}
			} else {
				// caso de la X del formulario... (quito las sugerencias y el marcador si lo hay)
				if (entrada.length === 0) { // No input
					document.getElementById("sugelugares").innerHTML = "";
					document.getElementById("sugelugares").classList.add("d-none");
					if (Sesion.lugarmarker !== null) {
						Sesion.lugarmarker.remove();
						Sesion.lugarmarker = null;
						Sesion.lugar = null;
					}
				}
			}
		}
		// Handle focusin event
		document.getElementById("in_lugares").addEventListener("focusin", function() {
			// vuelve el focus, muestro las sugerencias si hay algo
			const entrada = document.getElementById("in_lugares").value;
			if (entrada.length > 0) 
				document.getElementById("sugelugares").classList.remove("d-none");
		});
		// Handle focusout event
		document.getElementById("in_lugares").addEventListener("focusout", function() {
			// si pierde el focus escondemos las sugerencias tras un delay
			// el delay es importante para que se pueda clickar un botón antes de eliminar las sugerencias
			setTimeout(function() {
				if (!document.getElementById("in_lugares").matches(":focus")) // si vuelve el focus no escondo
					document.getElementById("sugelugares").classList.add("d-none");
			}, 300);
		});
	};
	
	// incluyo el panel en el mapa
	panelInfo.addTo(Mimapa);
		    
    // si es terminal táctil desactivo los eventos de dragging del mapa en el panel del formulario
    if (('ontouchstart' in window) || (navigator.MaxTouchPoints > 0) || (navigator.msMaxTouchPoints > 0)) {
    	panelInfo.getContainer().addEventListener('touchstart', function () {
    		Mimapa.dragging.disable();
    	}); 
    	panelInfo.getContainer().addEventListener('touchend', function () {
    		Mimapa.dragging.enable();
    	});
    } else { // para terminales no táctiles desactivo los listeners del mapa al entrar en el panel del formulario
    	// Disable dragging, scrollWheelZoom and doubleClickZoom when user's cursor enters the element
		panelInfo.getContainer().addEventListener('mouseover', function () {
			Mimapa.dragging.disable();
			Mimapa.scrollWheelZoom.disable();
			//Mimapa.doubleClickZoom.disable();
		});
		// Re-enable dragging, scrollWheelZoom and doubleClickZoom when user's cursor leaves the element
		panelInfo.getContainer().addEventListener('mouseout', function () {
			Mimapa.dragging.enable();
			Mimapa.scrollWheelZoom.enable();
			//Mimapa.doubleClickZoom.enable();
		});
    }
	
	// inicializo panel
	panelInfo.init();
}


// BOTONES LATERALES MAPA
function cargarBotonesMapa() {	
	// BOTÓN DE MI LOCALIZACIÓN CON Leaflet.Locate (ver https://github.com/domoritz/leaflet-locatecontrol)
	//L.control.locate({
	locateControl = new LocateControl({
	    position: 'bottomright',
	    icon: 'bi bi-geo-fill',
		locateOptions: { animate: true, duration: 1 },
		initialZoomLevel: config.zCambioRadio,
	    flyTo: true,
	    showPopup: false,
	    drawCircle: false,
	    showCompass: true,
    	strings: {
        	title: getLiteral(dict.mylocation)
	    }
	}).addTo(Mimapa);
	// cambio estilo del control de mi posición y mando evento de activate_my_location o deactivate_my_location a GA
	Mimapa.on("locateactivate", function(e) {
		// sólo un botón activo en la botonera de la derecha (dic-26)
		cerrarControlesDerecha('locate');
		// estilo botón en modo edición
		document.querySelector(".leaflet-control-locate a").style.backgroundColor = "#6c757d";
		document.querySelector(".leaflet-control-locate a span").style.color = "white";
		sendEvent( 'select_content', { content_type: 'activate_my_location' } );
	});	
	Mimapa.on("locatedeactivate", function(e) {
		// estilo botón normal
		document.querySelector(".leaflet-control-locate a").style.backgroundColor = "";
		document.querySelector(".leaflet-control-locate a span").style.color = "";
		sendEvent( 'select_content', { content_type: 'deactivate_my_location' } );
	});
	
	
	// BOTÓN TOUR
	class controlTour extends Control {
		static defaultOptions = { position: 'bottomright' };
		onAdd(map) {
			// preparo contenedor para el control del tour
			const container = DomUtil.create('div', "leaflet-bar leaflet-control div-tour");
			
			// link tour
			const lt = DomUtil.create("a", "leaflet-bar-part leaflet-bar-part-single tour", container);
			lt.title = getLiteral(dict.tour);
			lt.href = "#";
			lt.setAttribute("role", "button");
			DomUtil.create('span', 'bi bi-question-lg', lt);
			
			// listener tour
			lt.addEventListener('click', function(e) {
				e.preventDefault(); // Prevent the default behavior of the hyperlink
				lanzarTour();		
			});
			
			return container;
		}
	}		
	// instancio el control
	const cbt = new controlTour();
	// incluyo el control en el mapa
	Mimapa.addControl(cbt);

	// BOTÓN DESCARGA: dibujo del polígono (dic-26: control propio, poligono.js, en lugar de Leaflet.Draw)
	Layers.editableLayer = new FeatureGroup();
	Mimapa.addLayer(Layers.editableLayer);
	const botonNormal = () => {
		document.querySelector(".download").removeAttribute("style");
		document.querySelector(".download span").removeAttribute("style");
	};
	drawControl = new PoligonoControl({
		position: 'bottomright',
		textos: textosPoligono,
		alEmpezar: function () {
			cerrarControlesDerecha('poligono');
			Sesion.poligonero = true;
			// muestro tostada
			document.getElementById('mitostadaBody').innerHTML = getLiteral(dict.downloadPolygonToast);
			const tostada = bootstrap.Toast.getOrCreateInstance(document.getElementById('mitostada'));
			tostada.show();
			// actualizo aspecto botón (pulsado)
			document.querySelector(".download").setAttribute("style", "background-color: #6c757d;");
			document.querySelector(".download span").setAttribute("style", "color: white;");
		},
		alTerminar: function (poligono) {
			Sesion.poligonero = false;
			botonNormal();
			// añado el polígono a la capa editable y desde aquí llamo a la descarga de datos
			Layers.editableLayer.addLayer(poligono);
			prepararDescarga();
		},
		alCancelar: function () {
			Sesion.poligonero = false;
			botonNormal();
		}
	});
	Mimapa.addControl(drawControl);


	// BOTÓN CAPAS DEL MAPA
	class controlBotonLayers extends Control {
		static defaultOptions = { position: 'bottomright' };
		onAdd(map) {
			// preparo contenedor para el control de las capas
			const container = DomUtil.create('div', "leaflet-bar leaflet-control btn-toolbar div-layers");
			container.setAttribute("role", "toolbar");
			return container;
		}
	}
	// instancio el control
	const cbl = new controlBotonLayers();
	// incluyo el control en el mapa
	Mimapa.addControl(cbl);
    // si es terminal táctil desactivo los eventos de dragging del mapa en el panel del formulario
    if (('ontouchstart' in window) || (navigator.MaxTouchPoints > 0) || (navigator.msMaxTouchPoints > 0)) {
    	document.querySelector('.div-layers').addEventListener('touchstart', function () {
    		Mimapa.dragging.disable();
    	}); 
    	document.querySelector('.div-layers').addEventListener('touchend', function () {
    		Mimapa.dragging.enable();
    	});
    } else { // para terminales no táctiles desactivo los listeners del mapa al entrar en el panel del formulario
    	// Disable dragging, scrollWheelZoom and doubleClickZoom when user's cursor enters the element
    	document.querySelector('.div-layers').addEventListener('mouseover', function () {
			Mimapa.dragging.disable();
			Mimapa.scrollWheelZoom.disable();
			//Mimapa.doubleClickZoom.disable();
		});
		// Re-enable dragging, scrollWheelZoom and doubleClickZoom when user's cursor leaves the element
		document.querySelector('.div-layers').addEventListener('mouseout', function () {
			Mimapa.dragging.enable();
			Mimapa.scrollWheelZoom.enable();
			//Mimapa.doubleClickZoom.enable();
		});
    }	
	// incluyo el contenido boton layers
	incluirContenidoBotonLayers();

	// BOTÓN PARCELAS (dic-26, fase 5): mostrarlas, seguimiento y clase de parcela
	class controlBotonParcelas extends Control {
		static defaultOptions = { position: 'bottomright' };
		onAdd(map) {
			const container = DomUtil.create('div', "leaflet-bar leaflet-control btn-toolbar div-plots");
			container.setAttribute("role", "toolbar");
			// que la rueda no haga zoom en el mapa (los clics no se cortan: el colapsable de Bootstrap los necesita)
			DomEvent.disableScrollPropagation(container);
			return container;
		}
	}
	Mimapa.addControl(new controlBotonParcelas());
	// como en el de capas: sin arrastrar el mapa mientras se usa el control
	const divPlots = document.querySelector('.div-plots');
	if (('ontouchstart' in window) || (navigator.maxTouchPoints > 0)) {
		divPlots.addEventListener('touchstart', () => Mimapa.dragging.disable());
		divPlots.addEventListener('touchend', () => Mimapa.dragging.enable());
	}
	else {
		divPlots.addEventListener('mouseover', () => Mimapa.dragging.disable());
		divPlots.addEventListener('mouseout', () => Mimapa.dragging.enable());
	}
	incluirContenidoBotonParcelas();
}

// CAPAS DEL MAPA
function incluirContenidoBotonLayers() {	
	// añado el contenido al control
	document.querySelector(".div-layers").innerHTML = layerGroupTemplate;
	// quito borde
	document.querySelector(".div-layers").style.border = "none";
	// pongo los checks
	document.getElementById('map-type-' + Sesion.estado.mapType).checked = true;
	if (document.getElementById('map-details-' + Sesion.estado.mapDetails))
		document.getElementById('map-details-' + Sesion.estado.mapDetails).checked = true;
	else // valor desconocido: automática
		document.getElementById('map-details-auto').checked = true;
	// nombre del mapa forestal del inventario activo
	document.getElementById('label-forest-map').textContent = nombreMapaForestal();
	
	// panel flotante: se cierra al pulsar en el mapa y sólo puede haber un botón activo a la derecha (dic-26)
	prepararColapsable('sel-layers', '.layer', 'layers');
	
	// pongo listener a los cambios en la capa
	document.querySelectorAll('input[name="mapType"]').forEach(input => {
		input.addEventListener('change', handleLayerChange);
	});
	document.querySelectorAll('input[name="mapDetails"]').forEach(input => {
		input.addEventListener('change', handleLayerChange);
	});
}

// PANELES DE LA DERECHA (dic-26, fase 5): capas y parcelas flotan a la izquierda de su botón (forexp.css), con la altura
// justa para no quedar debajo del panel de arriba, se cierran al pulsar en el mapa, y sólo hay un botón activo a la vez
// (capas, parcelas, descarga o mi localización)
function prepararColapsable(idPanel, selBoton, nombre) {
	const panel = document.getElementById(idPanel);
	const cerrarAlPulsarMapa = event => {
		// el botón ya cierra el panel por sí mismo
		if (!event.target.closest('#' + idPanel) && !event.target.closest(selBoton))
			bootstrap.Collapse.getOrCreateInstance(panel).hide();
	};
	panel.addEventListener('show.bs.collapse', () => {
		cerrarControlesDerecha(nombre);
		ajustarAlturaPanel(panel, document.querySelector(selBoton));
	});
	panel.addEventListener('shown.bs.collapse', () => {
		document.getElementById('mimapa').addEventListener('click', cerrarAlPulsarMapa);
		document.querySelector(selBoton).style.backgroundColor = "#6c757d";
		document.querySelector(selBoton + " span").style.color = "white";
	});
	panel.addEventListener('hidden.bs.collapse', () => {
		document.getElementById('mimapa').removeEventListener('click', cerrarAlPulsarMapa);
		document.querySelector(selBoton).style.backgroundColor = "";
		document.querySelector(selBoton + " span").style.color = "";
	});
}
// altura máxima del panel: desde la base de su botón hasta el borde de arriba del mapa o, si el panel de arriba a la
// izquierda le queda encima (pantallas estrechas), hasta la base de ese panel
function ajustarAlturaPanel(panel, boton) {
	const rb = boton.getBoundingClientRect();
	let tope = document.getElementById('mimapa').getBoundingClientRect().top;
	const pc = document.querySelector('.panel-control');
	if (pc) {
		const rp = pc.getBoundingClientRect();
		// ancho que puede ocupar el panel: lo que haya a la izquierda del botón
		if (rp.right > rb.left - Math.min(panel.scrollWidth || 320, window.innerWidth - 80) - 6)
			tope = Math.max(tope, rp.bottom);
	}
	panel.style.maxHeight = Math.max(120, rb.bottom - tope - 8) + 'px';
}
// cierra los paneles de capas y de parcelas (sin tocar el polígono ni la localización)
function cerrarPanelesDerecha() {
	for (const id of ['sel-layers', 'sel-plots']) {
		const panel = document.getElementById(id);
		if (panel && panel.classList.contains('show'))
			bootstrap.Collapse.getOrCreateInstance(panel, { toggle: false }).hide();
	}
}
// cierra los paneles y desactiva los botones de la derecha salvo el indicado
function cerrarControlesDerecha(excepto) {
	if (excepto !== 'layers' && document.getElementById('sel-layers'))
		bootstrap.Collapse.getOrCreateInstance(document.getElementById('sel-layers'), { toggle: false }).hide();
	if (excepto !== 'plots' && document.getElementById('sel-plots'))
		bootstrap.Collapse.getOrCreateInstance(document.getElementById('sel-plots'), { toggle: false }).hide();
	if (excepto !== 'poligono' && drawControl && drawControl.dibujando)
		drawControl.cancelar();
	if (excepto !== 'locate' && locateControl && locateControl._active)
		locateControl.stop();
}
function handleLayerChange() {	
	// recupero valores
	const newMapDetails = document.querySelector('input[name="mapDetails"]:checked').value;
	const newMapType = document.querySelector('input[name="mapType"]:checked').value;
	
	// detecto cambios y actúo
	if (newMapDetails !== Sesion.estado.mapDetails) {
		Sesion.estado.mapDetails = newMapDetails;
		sendEvent( 'select_content', { content_type: 'map_details_' + Sesion.estado.mapDetails } );		
	}	
	if (newMapType !== Sesion.estado.mapType) {
		Sesion.estado.mapType = newMapType;
		sendEvent( 'select_content', { content_type: 'map_type_' + Sesion.estado.mapType } );	
		// llamo a actualizar el mapa base
		actualizarMapaBase();
		// quito las provincias y los municipios para que los repinte con el nuevo estilo
		quitarProvincias();
		quitarMunis();
		// quito las teselas para que las repinte con el nuevo estilo
		quitarTeselas();
		// quito los árboles para que repinte sus parcelas con el nuevo estilo
		quitarArboles();	
	}
    
	// actualizo URL
	history.replaceState(Sesion.estado, "", obtenerURL());	
	// y llamo a mapaMovido para que actualice el mapa
	mapaMovido();
}


// nombre del mapa forestal del inventario activo (MFE25, MFE50, MCA)
function nombreMapaForestal() {
	const mapa = config.ifnMaps && config.ifnMaps[Sesion.estado.ifn];
	return mapa ? mapa.toUpperCase() : '';
}

// CONTROL DE PARCELAS (dic-26, fase 5)
function incluirContenidoBotonParcelas() {
	const div = document.querySelector(".div-plots");
	if (!div)
		return;
	div.innerHTML = plotsControlTemplate;
	div.style.border = "none";
	document.getElementById('check-plots').checked = Sesion.estado.plots;
	actualizarOpcionesParcelas();
	document.getElementById('check-plots').addEventListener('change', handlePlotsChange);
	prepararColapsable('sel-plots', '.plotsbutton', 'plots');
	marcarBotonParcelas();
}
// etiqueta de varios inventarios: «IFN2+3» (el prefijo, una vez)
function etiquetaInventarios(ifns) {
	const etqs = ifns.map(ifnev => getLiteral(dict[ifnev.toUpperCase()]));
	return etqs[0] + etqs.slice(1).map(e => '+' + e.replace(/^\D+/, '')).join('');
}
// subconjuntos no vacíos de los otros inventarios, en el orden de config.ifnVersions
function subconjuntos(ifns) {
	const res = [];
	for (let m = 1; m < (1 << ifns.length); m++)
		res.push(ifns.filter((_, i) => m & (1 << i)));
	return res.sort((a, b) => a.length - b.length);
}
// opciones de seguimiento y de clase del inventario activo; el filtro guardado se traduce al inventario activo
function actualizarOpcionesParcelas() {
	const ifn = Sesion.estado.ifn;
	const otros = config.ifnVersions.filter(ifnev => ifnev !== ifn);
	// seguimiento: «Todas» y cada combinación de los otros inventarios (IFN2, IFN3, IFN2+3 desde el IFN4)
	const req = inventariosSeguimiento().filter(ifnev => ifnev !== ifn);
	const seg = [ { value: 'all', label: getLiteral(dict.followAll), title: getLiteral(dict.followAllTitle), checked: req.length == 0 } ]
		.concat(subconjuntos(otros).map(sub => ({ value: sub.join('-'), label: etiquetaInventarios(sub),
			title: getLiteral(dict.followAlsoIn) + sub.map(ifnev => getLiteral(dict[ifnev.toUpperCase()])).join(getLiteral(dict.followAnd)),
			checked: sub.length == req.length && sub.every(ifnev => req.includes(ifnev)) })));
	document.getElementById('plots-follow-options').innerHTML = Mustache.render(plotsFollowTemplate,
		seg.map(o => ({ ...o, id: 'plots-follow-' + o.value })));
	// clase: los grupos con códigos en el inventario activo (el IFN2 no tiene clases); un grupo guardado que aquí no
	// existe no filtra, así que se ve marcada «Todas» (y el grupo se recupera al volver a un inventario que lo tenga)
	const grupos = clasesParcela.grupos.filter(g => g.codes[ifn] && g.codes[ifn].length > 0);
	const activo = grupoClaseActivo(ifn);
	document.getElementById('plots-class-block').classList.toggle('d-none', grupos.length == 0);
	const cls = [ { value: 'all', label: getLiteral(dict.classAll), checked: !activo } ].concat(grupos.map(g => ({ value: g.id,
		label: getLiteral(g.label) + ' (' + g.codesLabel + ')', title: getLiteral(g.description) + ': ' + g.codes[ifn].join(', '),
		checked: activo && activo.id === g.id })));
	document.getElementById('plots-class-options').innerHTML = Mustache.render(plotsOptionTemplate,
		cls.map(o => ({ ...o, name: 'plotClass', id: 'plots-class-' + o.value })));
	// listeners y estado (sin parcelas no se filtran)
	document.querySelectorAll('#plots-options input').forEach(input => {
		input.addEventListener('change', handlePlotsChange);
		input.disabled = !Sesion.estado.plots;
	});
}
// al cambiar de inventario: el filtro se mantiene (en la URL) y las opciones y el mapa forestal se rehacen
function ajustarControlesInventario() {
	if (document.getElementById('plots-follow-options'))
		actualizarOpcionesParcelas();
	if (document.getElementById('label-forest-map'))
		document.getElementById('label-forest-map').textContent = nombreMapaForestal();
	marcarBotonParcelas();
}
// el icono del botón cambia si hay algún filtro de parcelas que se aplique en el inventario activo
function marcarBotonParcelas() {
	const boton = document.querySelector(".plotsbutton span");
	if (!boton)
		return;
	const filtro = inventariosSeguimiento().some(ifnev => ifnev !== Sesion.estado.ifn) || grupoClaseActivo(Sesion.estado.ifn);
	boton.className = 'bi ' + (!Sesion.estado.plots ? 'bi-circle' : filtro ? 'bi-funnel-fill' : 'bi-record-circle');
}
function handlePlotsChange(event) {
	const plots = document.getElementById('check-plots').checked;
	let plotsIn = Sesion.estado.plotsIn;
	let plotClass = Sesion.estado.plotClass;
	if (event && event.target.name === 'plotsFollow') {
		// se guardan los inventarios elegidos con el activo («ifn2-ifn4» desde el IFN4 con «IFN2»), para trasladarlo
		const sub = event.target.value === 'all' ? [] : event.target.value.split('-');
		plotsIn = sub.length == 0 ? 'all' : config.ifnVersions.filter(ifnev => ifnev === Sesion.estado.ifn || sub.includes(ifnev)).join('-');
	}
	if (event && event.target.name === 'plotClass')
		plotClass = event.target.value;
	if (plots !== Sesion.estado.plots) {
		Sesion.estado.plots = plots;
		sendEvent( 'select_content', { content_type: 'check_plots_' + Sesion.estado.plots } );
		// muestro/escondo botones de filtrar taxón por parcela
		document.querySelectorAll('#filter-plantae, .tune_filter_taxon').forEach(el => el.classList.toggle('d-none', !Sesion.estado.plots));
		document.querySelectorAll('#plots-options input').forEach(input => { input.disabled = !Sesion.estado.plots; });
	}
	if (plotsIn !== Sesion.estado.plotsIn || plotClass !== Sesion.estado.plotClass) {
		Sesion.estado.plotsIn = plotsIn;
		Sesion.estado.plotClass = plotClass;
		sendEvent( 'select_content', { content_type: 'plots_filter_' + plotsIn + '_' + plotClass } );
		// repinto parcelas y árboles con el filtro nuevo
		quitarParcelas();
		quitarArboles();
	}
	marcarBotonParcelas();
	history.replaceState(Sesion.estado, "", obtenerURL());
	mapaMovido();
}

// IDIOMA
function actualizarIdiomaPanel() {
	// actualizo título de la página si hace falta
	if (Sesion.estado.path === "map")
		document.title = getLiteral(dict.map) + ' - ' + getLiteral(dict.title);
	// actualizo etiquetas panel mapa
	document.getElementById('bot_inicio').setAttribute("title", getLiteral(dict.menu));
	document.getElementById('tarjeta-home').innerHTML = getLiteral(dict.ttHome);
	document.getElementById('bot_taxones').innerHTML = getLiteral(dict.taxonfilter);
	document.getElementById('lab_bot_lugares').setAttribute("title", getLiteral(dict.searchplace));
	document.getElementById('bot_mapnomci').setAttribute("title", getLiteral(dict.nomci));
	document.getElementById('in_lugares').setAttribute("placeholder", getLiteral(dict.searchplace));
	document.getElementById('in_lugares').setAttribute("aria-label", getLiteral(dict.searchplace));
	document.getElementById('mibarra_loading').innerHTML = getLiteral(dict.loadingdata);
	document.querySelector('.ifnradio').setAttribute("title", getLiteral(dict.ifnversion));
	document.querySelector('.ifnradio').setAttribute("aria-label", getLiteral(dict.ifnversion));
	document.getElementById('label-ifn2').innerHTML = getLiteral(dict.IFN2);
	document.getElementById('label-ifn3').innerHTML = getLiteral(dict.IFN3);
	document.getElementById('label-ifn4').innerHTML = getLiteral(dict.IFN4);
	document.querySelector('.leaflet-control-locate a').setAttribute("title", getLiteral(dict.mylocation));
	if (document.querySelector('.leaflet-control-zoom-in'))
		document.querySelector('.leaflet-control-zoom-in').setAttribute("title", getLiteral(dict.zoomin));
	if (document.querySelector('.leaflet-control-zoom-out'))
		document.querySelector('.leaflet-control-zoom-out').setAttribute("title", getLiteral(dict.zoomout));
	
	// cierro bot_taxones e inicializo a "" el navegador de taxones
	if (document.getElementById('bot_taxones').classList.contains('active')) 
		document.getElementById('bot_taxones').click();
	document.getElementById('taxones_block').innerHTML = "";
	document.getElementById('taxones_block').classList.add('d-none');	

	// regenero nombres filtros de taxón	
	visualizarFiltrosTaxon();
	
	// regenero contenidos botón layers y del control de parcelas
	incluirContenidoBotonLayers();
	incluirContenidoBotonParcelas();
	
	// actualizamos etiquetas Leaflet Draw
	actualizarEtiquetasLDraw();
	
	// regeneramos los popups de las provincias
	ajustarPopupsProvincias();
	
	// regeneramos los popups de las teselas
	ajustarPopupsTeselas(Object.keys(Sesion.tesPintadas), true);
	
	// regeneramos los popups de las parcelas
	ajustarPopupsParcelas(Object.keys(Sesion.parPintadas));
	
	// regeneramos los popups de los árboles
	ajustarPopupsArboles(Object.keys(Sesion.parcarbPintadas));
}

// textos del control de dibujo del polígono, en el idioma actual
function textosPoligono() {
	return {
		boton: getLiteral(dict.downloadData),
		terminar: getLiteral(dict.finish), terminarTitulo: getLiteral(dict.finishPolygon),
		deshacer: getLiteral(dict.deleteLastPoint), deshacerTitulo: getLiteral(dict.deleteLastPointDrawn),
		cancelar: getLiteral(dict.cancel), cancelarTitulo: getLiteral(dict.cancelPolygon),
		ayudaEmpezar: getLiteral(dict.startPolygon), ayudaSeguir: getLiteral(dict.contPolygon),
		ayudaTerminar: getLiteral(dict.endPolygon), error: getLiteral(dict.errorPolygon)
	};
}
function actualizarEtiquetasLDraw() {
	drawControl.actualizarTextos();
}

export { cargarPanel, cargarBotonesMapa, actualizarIdiomaPanel, ajustarControlesInventario };