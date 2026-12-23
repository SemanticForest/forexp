// dic-26: control para dibujar el polígono de la descarga de datos, en lugar de Leaflet.Draw (que no funciona con Leaflet 2).
// Mismo comportamiento: un botón que empieza o cancela el dibujo; cada clic añade un vértice; el polígono se cierra con un
// clic en el primer vértice (o en el último) o con «Terminar»; «Borrar último punto» deshace y «Cancelar» lo abandona; no
// se permiten polígonos que se corten a sí mismos. Al cerrarlo se llama a alTerminar con el polígono (un Polygon de Leaflet).
// Mientras se dibuja, una capa transparente por encima de las teselas recoge los clics, para que no abran sus popups.

import { Control, DomUtil, DomEvent, LayerGroup, Polygon, Polyline, CircleMarker, Rectangle, Tooltip, SVG } from 'leaflet';

const PX_CIERRE = 10; // un clic a menos de estos píxeles del primer (o del último) vértice cierra el polígono

// ¿se cortan los segmentos p1-p2 y p3-p4? (puntos en píxeles)
function cortan(p1, p2, p3, p4) {
	const d = (a, b, c) => (c.x - a.x) * (b.y - a.y) - (b.x - a.x) * (c.y - a.y);
	const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

class PoligonoControl extends Control {
	static defaultOptions = {
		position: 'bottomright',
		textos: () => ({}), // función que devuelve los textos en el idioma actual
		alEmpezar: null, // al pulsar el botón para empezar a dibujar
		alTerminar: null, // con el polígono terminado
		alCancelar: null
	};

	onAdd(map) {
		// como Leaflet.Draw: el botón en su barra y las acciones al lado, fuera de ella (dentro de .leaflet-bar, los enlaces
		// toman el estilo de botón cuadrado de Leaflet)
		const container = DomUtil.create('div', 'leaflet-control div-poligono');
		const barra = DomUtil.create('div', 'leaflet-bar', container);
		this._boton = DomUtil.create('a', 'leaflet-bar-part leaflet-bar-part-single download', barra);
		this._boton.href = '#';
		this._boton.setAttribute('role', 'button');
		DomUtil.create('span', 'bi bi-cloud-download-fill', this._boton);
		// acciones mientras se dibuja (a la izquierda del botón)
		this._acciones = DomUtil.create('ul', 'poligono-acciones d-none', container);
		this._terminar = this._accion('terminar', () => this.terminar());
		this._deshacer = this._accion('deshacer', () => this.deshacer());
		this._cancelar = this._accion('cancelar', () => this.cancelar());
		DomEvent.disableClickPropagation(container);
		DomEvent.on(this._boton, 'click', (e) => {
			DomEvent.preventDefault(e);
			if (this._dibujando)
				this.cancelar();
			else
				this.empezar();
		});
		this.actualizarTextos();
		return container;
	}

	onRemove() {
		this._limpiar();
	}

	_accion(clase, fn) {
		const li = DomUtil.create('li', '', this._acciones);
		const a = DomUtil.create('a', clase, li);
		a.href = '#';
		a.setAttribute('role', 'button');
		DomEvent.on(a, 'click', (e) => {
			DomEvent.preventDefault(e);
			fn();
		});
		return a;
	}

	actualizarTextos() {
		const t = this.options.textos();
		this._boton.title = t.boton ?? '';
		for (const [a, texto, titulo] of [[this._terminar, t.terminar, t.terminarTitulo], [this._deshacer, t.deshacer, t.deshacerTitulo],
			[this._cancelar, t.cancelar, t.cancelarTitulo]]) {
			a.textContent = texto ?? '';
			a.title = titulo ?? '';
		}
		if (this._dibujando)
			this._ponerAyuda();
	}

	empezar() {
		if (this._dibujando)
			return;
		const map = this._map;
		this._dibujando = true;
		this._vertices = [];
		this._error = false;
		// panel propio por encima de las teselas, con un renderizador SVG: recoge los clics y pinta el dibujo
		if (!map.getPane('poligonoPane')) {
			map.createPane('poligonoPane');
			map.getPane('poligonoPane').style.zIndex = 650;
		}
		this._renderer = new SVG({pane: 'poligonoPane', padding: 0.5});
		this._capa = new LayerGroup().addTo(map);
		this._captura = new Rectangle([[-90, -360], [90, 360]], {renderer: this._renderer, pane: 'poligonoPane', stroke: false,
			fill: true, fillOpacity: 0, className: 'poligono-captura', bubblingPointerEvents: false}).addTo(this._capa);
		this._linea = new Polyline([], {renderer: this._renderer, pane: 'poligonoPane', interactive: false, color: '#3388ff',
			weight: 3}).addTo(this._capa);
		this._guia = new Polyline([], {renderer: this._renderer, pane: 'poligonoPane', interactive: false, color: '#3388ff',
			weight: 2, dashArray: '5 5', opacity: 0.8}).addTo(this._capa);
		this._ayuda = new Tooltip({permanent: true, direction: 'right', offset: [12, 0], className: 'poligono-ayuda'});
		// la capa no deja pasar los eventos al mapa (ni a las teselas): el movimiento se escucha en ella
		this._captura.on('click', this._clic, this);
		this._captura.on('pointermove', this._mover, this);
		this._acciones.classList.remove('d-none');
		this._ponerAyuda();
		this.options.alEmpezar?.();
	}

	_ponerAyuda(latlng) {
		const t = this.options.textos();
		let texto;
		if (this._error)
			texto = t.error;
		else if (this._vertices.length === 0)
			texto = t.ayudaEmpezar;
		else if (this._vertices.length < 3)
			texto = t.ayudaSeguir;
		else
			texto = t.ayudaTerminar;
		this._ayuda.setContent(texto ?? '');
		this._ayuda.getElement()?.classList.toggle('poligono-error', this._error);
		if (latlng) {
			this._ayuda.setLatLng(latlng);
			if (!this._ayuda.isOpen())
				this._ayuda.openOn(this._map);
		}
	}

	_mover(e) {
		if (!this._dibujando)
			return;
		const n = this._vertices.length;
		this._guia.setLatLngs(n ? [this._vertices[n - 1], e.latlng] : []);
		this._ponerAyuda(e.latlng);
	}

	_cerca(latlng, ll) {
		const map = this._map;
		return map.latLngToContainerPoint(latlng).distanceTo(map.latLngToContainerPoint(ll)) < PX_CIERRE;
	}

	// ¿el segmento de a a b corta alguno de los ya dibujados (menos los contiguos)?
	_corta(a, b, cierre) {
		const map = this._map, v = this._vertices.map(ll => map.latLngToContainerPoint(ll));
		const pa = map.latLngToContainerPoint(a), pb = map.latLngToContainerPoint(b);
		// el nuevo segmento sale del último vértice: no se comprueba con el segmento que acaba en él; el de cierre llega
		// además al primero, así que tampoco con el que empieza en él
		for (let i = cierre? 1 : 0; i < v.length - 2; i++) {
			if (cortan(pa, pb, v[i], v[i + 1]))
				return true;
		}
		return false;
	}

	_clic(e) {
		const ll = e.latlng, n = this._vertices.length;
		if (n >= 3 && (this._cerca(ll, this._vertices[0]) || this._cerca(ll, this._vertices[n - 1]))) {
			this.terminar();
			return;
		}
		if (n >= 2 && this._corta(this._vertices[n - 1], ll, false)) {
			this._mostrarError(ll);
			return;
		}
		this._vertices.push(ll);
		new CircleMarker(ll, {renderer: this._renderer, pane: 'poligonoPane', interactive: false, radius: 5, color: '#3388ff',
			weight: 2, fillColor: '#ffffff', fillOpacity: 1}).addTo(this._capa);
		this._linea.setLatLngs(this._vertices);
		this._ponerAyuda(ll);
	}

	_mostrarError(ll) {
		this._error = true;
		this._ponerAyuda(ll);
		clearTimeout(this._tError);
		this._tError = setTimeout(() => {
			this._error = false;
			if (this._dibujando)
				this._ponerAyuda();
		}, 2500);
	}

	deshacer() {
		if (!this._dibujando || this._vertices.length === 0)
			return;
		this._vertices.pop();
		// quito el último marcador de vértice (la última capa añadida al grupo)
		const capas = this._capa.getLayers().filter(l => l instanceof CircleMarker);
		this._capa.removeLayer(capas[capas.length - 1]);
		this._linea.setLatLngs(this._vertices);
		this._guia.setLatLngs([]);
		this._ponerAyuda();
	}

	terminar() {
		if (!this._dibujando || this._vertices.length < 3)
			return;
		const n = this._vertices.length;
		if (this._corta(this._vertices[n - 1], this._vertices[0], true)) {
			this._mostrarError(this._vertices[n - 1]);
			return;
		}
		const poligono = new Polygon(this._vertices.slice());
		this._limpiar();
		this.options.alTerminar?.(poligono);
	}

	cancelar() {
		if (!this._dibujando)
			return;
		this._limpiar();
		this.options.alCancelar?.();
	}

	_limpiar() {
		if (!this._dibujando)
			return;
		this._dibujando = false;
		clearTimeout(this._tError);
		if (this._ayuda.isOpen())
			this._ayuda.close();
		this._capa.remove();
		this._renderer.remove();
		this._vertices = [];
		this._acciones.classList.add('d-none');
	}

	get dibujando() {
		return !!this._dibujando;
	}
}

export { PoligonoControl };
