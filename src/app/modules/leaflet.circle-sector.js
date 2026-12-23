/*
 * leaflet.circle-sector.js
 *
 * Sectores de círculo (las parcelas con sus subparcelas), basado en https://github.com/jieter/Leaflet-semicircle.
 * dic-26: adaptado a Leaflet 2 (clases ES y módulo sin L global). Leaflet 2 ya proyecta el círculo (Circle#_project, con
 * _pxRadius y _pxRadiusY en píxeles); aquí sólo se añaden las opciones startAngle y endAngle y el dibujo del sector en los
 * dos renderizadores (Canvas y SVG). Se usa con new Circle(latlng, {radius, startAngle, endAngle, ...}).
 */

import { Circle, Canvas, SVG, EarthCRS, LatLng, LatLngBounds, Point } from 'leaflet';

const DEG_TO_RAD = Math.PI / 180;

function rendererAngle(angle) {
	return (angle - 90) * DEG_TO_RAD;
}

function rotate(p, angle, r) {
	return p.add(new Point(Math.cos(angle), Math.sin(angle)).multiplyBy(r));
}

// rumbo (grados) de latLng1 a latLng2
function bearing(latLng1, latLng2) {
	const lat1 = latLng1.lat * DEG_TO_RAD,
		lng1 = latLng1.lng * DEG_TO_RAD,
		lat2 = latLng2.lat * DEG_TO_RAD,
		lng2 = latLng2.lng * DEG_TO_RAD,
		x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lng2 - lng1),
		y = Math.sin(lng2 - lng1) * Math.cos(lat2);
	return ((Math.atan2(y, x) / DEG_TO_RAD) + 360) % 360;
}

// punto a una distancia (m) y con un rumbo (grados) de latLng
function destination(latLng, rumbo, distance) {
	rumbo = rumbo * DEG_TO_RAD;
	const lat1 = latLng.lat * DEG_TO_RAD,
		lng1 = latLng.lng * DEG_TO_RAD,
		sin_lat1 = Math.sin(lat1),
		cos_lat1 = Math.cos(lat1),
		dR = distance / EarthCRS.R,
		sin_dR = Math.sin(dR),
		cos_dR = Math.cos(dR),
		lat2 = Math.asin(sin_lat1 * cos_dR + cos_lat1 * sin_dR * Math.cos(rumbo)),
		lng2 = lng1 + Math.atan2(Math.sin(rumbo) * sin_dR * cos_lat1, cos_dR - sin_lat1 * Math.sin(lat2));
	return new LatLng(lat2 / DEG_TO_RAD, ((lng2 / DEG_TO_RAD) + 540) % 360 - 180);
}

const getBoundsCirculo = Circle.prototype.getBounds;

Circle.mergeOptions({
	startAngle: 0,
	endAngle: 360
});

Circle.addInitHook(function () {
	this._startAngle = rendererAngle(this.options.startAngle);
	this._endAngle = rendererAngle(this.options.endAngle);
});

Circle.include({
	_esSector() {
		return this.options.endAngle - this.options.startAngle < 360;
	},

	getBounds() {
		if (!this._esSector())
			return getBoundsCirculo.call(this);
		const c = this._latlng,
			s = this.options.startAngle,
			e = this.options.endAngle,
			r = this.options.radius,
			bounds = new LatLngBounds([c]);
		[s, -270, -180, -90, 0, 90, 180, 270, e].forEach(function (b) {
			if (s <= b && b <= e)
				bounds.extend(destination(c, b, r));
		});
		return bounds;
	},

	contains(latLng) {
		if (!(latLng instanceof LatLng))
			latLng = Array.isArray(latLng)? new LatLng(latLng[0], latLng[1]) : new LatLng(latLng.lat, latLng.lng);
		const b = bearing(this._latlng, latLng);
		return this.options.startAngle <= b && b <= this.options.endAngle &&
			EarthCRS.distance(this._latlng, latLng) <= this.options.radius;
	},

	setAngles(start, end) {
		if (typeof start === 'number') {
			this.options.startAngle = start;
			this._startAngle = rendererAngle(start);
		}
		if (typeof end === 'number') {
			this.options.endAngle = end;
			this._endAngle = rendererAngle(end);
		}
		return this.redraw();
	},

	setSector(direction, centralAngle) {
		centralAngle = centralAngle === undefined ? this.options.endAngle - this.options.startAngle : centralAngle;
		centralAngle /= 2;
		return this.setAngles(direction - centralAngle, direction + centralAngle);
	},

	_updatePath() {
		if (this._esSector())
			this._renderer._updateCircleSector(this);
		else
			this._renderer._updateCircle(this);
	}
});

Canvas.include({
	_updateCircleSector(layer) {
		if (!this._drawing || layer._empty())
			return;
		const p = layer._point,
			ctx = this._ctx,
			r = Math.max(Math.round(layer._pxRadius), 1),
			s = Math.max(Math.round(layer._pxRadiusY ?? r), 1) / r,
			start = rotate(p, layer._startAngle, r);

		if (s !== 1) {
			ctx.save();
			ctx.scale(1, s);
		}
		ctx.beginPath();
		ctx.moveTo(p.x, p.y);
		ctx.lineTo(start.x, start.y);
		ctx.arc(p.x, p.y, r, layer._startAngle, layer._endAngle);
		ctx.lineTo(p.x, p.y);
		if (s !== 1)
			ctx.restore();

		this._fillStroke(ctx, layer);
	}
});

SVG.include({
	_updateCircleSector(layer) {
		const c = layer._point,
			r = Math.max(Math.round(layer._pxRadius), 1),
			r2 = Math.max(Math.round(layer._pxRadiusY ?? r), 1),
			s = rotate(c, layer._startAngle, r),
			e = rotate(c, layer._endAngle, r);
		const d = layer._empty() ? 'M0 0' : ['M', c.x, c.y, 'L', s.x, s.y, 'A', r, r2, '0',
			layer.options.endAngle - layer.options.startAngle >= 180 ? '1' : '0', '1', e.x, e.y, 'z'].join(' ');
		this._setPath(layer, d);
	}
});

export { Circle };
