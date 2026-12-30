/*
   Copyright 2024, Guillermo Vega-Gorgojo

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
*/

// Utilidades para trabajar con la API forestexp de CRAFTS 3 (Forest Explorer v3)

import config from '../data/config.json';

import { Datos } from '../main.js';

// convierte en array (los elementos de CRAFTS colapsan los arrays de un solo elemento)
function lista(x) {
	return x == null ? [] : Array.isArray(x) ? x : [x];
}

// valor de una variable de una fila de resultados
function val(row, k) {
	return row && row[k] ? row[k].value : undefined;
}

// número de inventario ("ifn3" -> "3") para los nombres de forestexp (plotIfn3, ProvinceIfn3...)
function numIfn(ifn) {
	return ifn.replace(/^ifn/, '');
}

// etiqueta de un código de forestexp (Datos.codigos, de la consulta codes)
function etiquetaCodigo(iri) {
	if (!iri)
		return undefined;
	return Datos.codigos && Datos.codigos[iri] ? Datos.codigos[iri].label : undefined;
}


////////////
// GEOMETRÍAS
// forestexp codifica las geometrías como polylines con precisión 1e-6 (lat/lng),
// con los anillos separados por "," y los polígonos por ";"
function decodePolyline(str, precision = 6) {
	const factor = Math.pow(10, precision);
	const coords = [];
	let index = 0, lat = 0, lng = 0;
	while (index < str.length) {
		let result = 0, shift = 0, b;
		do {
			b = str.charCodeAt(index++) - 63;
			result |= (b & 0x1f) << shift;
			shift += 5;
		} while (b >= 0x20);
		lat += (result & 1) ? ~(result >> 1) : (result >> 1);
		result = 0;
		shift = 0;
		do {
			b = str.charCodeAt(index++) - 63;
			result |= (b & 0x1f) << shift;
			shift += 5;
		} while (b >= 0x20);
		lng += (result & 1) ? ~(result >> 1) : (result >> 1);
		coords.push([lng / factor, lat / factor]); // GeoJSON: [lng, lat]
	}
	return coords;
}
// dic-26: simplificación (Douglas-Peucker) de un anillo [lng, lat] con tolerancia en grados de latitud (la longitud se escala
// por el coseno de la latitud); si el anillo se queda en menos de 4 puntos, se deja como estaba
function simplificarAnillo(anillo, tol) {
	const n = anillo.length;
	if (!(tol > 0) || n < 5)
		return anillo;
	const k = Math.cos(anillo[0][1] * Math.PI / 180), t2 = tol * tol;
	const guardar = new Uint8Array(n);
	guardar[0] = guardar[n - 1] = 1;
	const pila = [0, n - 1];
	while (pila.length) {
		const b = pila.pop(), a = pila.pop();
		const ax = anillo[a][0] * k, ay = anillo[a][1], dx = anillo[b][0] * k - ax, dy = anillo[b][1] - ay, L = dx * dx + dy * dy;
		let dmax = 0, imax = -1;
		for (let i = a + 1; i < b; i++) {
			const px = anillo[i][0] * k - ax, py = anillo[i][1] - ay;
			const t = L? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0;
			const ex = t * dx - px, ey = t * dy - py, d = ex * ex + ey * ey;
			if (d > dmax) { dmax = d; imax = i; }
		}
		if (dmax > t2 && imax > 0) {
			guardar[imax] = 1;
			pila.push(a, imax, imax, b);
		}
	}
	const res = anillo.filter((_, i) => guardar[i]);
	return res.length >= 4? res : anillo;
}
// tolerancia de simplificación (grados) de una capa: "simplificar" = píxeles en el zoom máximo de la capa
function tolCapa(capa, lat = 40) {
	if (!capa || !capa.simplificar)
		return 0;
	const mpx = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, capa.zmax); // metros por píxel
	return capa.simplificar * mpx / 111320;
}
// tolerancia con la que se guarda la geometría de una capa de un mapa (la de su entrada sin "clave"). dic-26: en la L3, los
// bordes traían mucho más detalle del que se ve hasta el zoom 9: con medio píxel quedan un 29 % de los vértices, y el pintado
// y el zoom de Leaflet van mucho más ligeros con las 30.000 teselas de toda España
function tolSimplificar(mapa, layer, lat = 40) {
	const capa = mapa && config.mapas[mapa]? config.mapas[mapa].layers.find(c => c.layer === layer && !c.clave) : null;
	return tolCapa(capa, lat);
}
// dic-26: versión simplificada de una geometría GeoJSON (las capas con "clave", para pocos zooms): cada anillo con la
// tolerancia, y fuera los huecos y las partes que no llegan a la tolerancia (no se verían)
function simplificarGeoJSON(geom, tol) {
	if (!geom || !(tol > 0))
		return geom;
	const grande = anillo => {
		let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
		for (const [x, y] of anillo) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
		return (n - s) > tol || (e - w) * Math.cos(s * Math.PI / 180) > tol;
	};
	const poligono = anillos => anillos.filter((a, i) => i === 0 || grande(a)).map(a => simplificarAnillo(a, tol));
	if (geom.type === 'Polygon')
		return { type: 'Polygon', coordinates: poligono(geom.coordinates) };
	if (geom.type === 'MultiPolygon') {
		const partes = geom.coordinates.filter(p => grande(p[0]));
		const ps = (partes.length? partes : [geom.coordinates[0]]).map(poligono);
		return ps.length === 1? { type: 'Polygon', coordinates: ps[0] } : { type: 'MultiPolygon', coordinates: ps };
	}
	return geom;
}
function geomToGeoJSON(geom, tol = 0) {
	if (!geom)
		return undefined;
	const polys = [];
	for (const p of geom.split(';')) {
		const anillos = [];
		for (const r of p.split(',')) {
			if (r.length == 0)
				continue;
			const anillo = simplificarAnillo(decodePolyline(r), tol);
			if (anillo.length < 3)
				continue;
			// cierro el anillo si hace falta
			const [x0, y0] = anillo[0];
			const [xn, yn] = anillo[anillo.length - 1];
			if (x0 !== xn || y0 !== yn)
				anillo.push([x0, y0]);
			anillos.push(anillo);
		}
		if (anillos.length > 0)
			polys.push(anillos);
	}
	if (polys.length == 0)
		return undefined;
	return polys.length == 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}


/////////
// MAPAS
// mapa activo según la edición del inventario (cartografía ligada al inventario)
function getMapaActivo(ifn) {
	return config.ifnMaps[ifn];
}
// capa de un mapa para un nivel de zoom
function getCapaMapa(mapa, zoom) {
	if (!mapa || !config.mapas[mapa])
		return null;
	for (const capa of config.mapas[mapa].layers) {
		if (capa.zmin <= zoom && capa.zmax >= zoom)
			return capa;
	}
	return null;
}
// mapa al que pertenece una tesela (por el prefijo de su IRI)
function getMapaTesela(turi) {
	for (const mapa in config.mapas) {
		if (turi.startsWith(config.mapas[mapa].prefix))
			return mapa;
	}
	return null;
}

// datos de una tesela a partir de la respuesta del elemento PatchInfo de su mapa (o PatchPortugal)
// el modelo interno es el de las versiones anteriores de Forest Explorer:
// infoSpecies [{species, percOccupation, devStage}], infoSoil [{soilUse, percOccupation}], soilUse, canopyCoverTreesPercent, province
function normalizarTesela(tesela, dato) {
	if (dato.province)
		tesela.province = dato.province;
	// teselas del COS2018: su NUTS3 hace de provincia en el popup
	if (dato.nuts3)
		tesela.province = dato.nuts3;
	// uso (use en el MFE25, el MFE50 y el MCA; soilUse en Portugal)
	const uso = dato.use || dato.soilUse;
	if (uso)
		tesela.soilUse = uso;
	// teselas agregadas (L2 y L3): reparto de usos
	if (dato.uses)
		tesela.infoSoil = lista(dato.uses).map(u => ({ soilUse: u.use, percOccupation: u.percentage }));
	// cobertura arbórea
	if (dato.canopyCoverTrees != null)
		tesela.canopyCoverTreesPercent = dato.canopyCoverTrees;
	// especies
	let infos = [];
	if (dato.speciesInfo) // MFE50: ocupación en décimas
		infos = lista(dato.speciesInfo).map(s => ({ species: s.species, percOccupation: 10 * (s.occupancyTenths || 0),
			devStage: etiquetaCodigo(s.developmentStage) }));
	else if (dato.species) {
		const sps = lista(dato.species).filter(s => s != null);
		// MCA (L0 y L1): especies del estrato, sin ocupación. Desde dic-26 llegan como filas {species, order}, con su orden
		// en ESPE (antes, IRIs sueltas): se reparten por igual, como antes, y en ese orden
		const sinOcupacion = s => typeof s === 'string' || (typeof s === 'object' && s.order != null && s.percentage == null && s.occupancy == null);
		if (sps.length > 0 && sps.every(sinOcupacion))
			infos = sps.map(s => typeof s === 'string' ? { species: s, order: 0 } : s)
				.sort((a, b) => (a.order || 0) - (b.order || 0))
				.map(s => ({ species: s.species, percOccupation: 100 / sps.length, sinPorcentaje: true }));
		else // MFE25 (occupancy, %) y teselas agregadas (percentage)
			infos = sps.filter(s => s && typeof s === 'object').map(s => ({ species: s.species,
				percOccupation: s.percentage != null ? s.percentage : (s.occupancy || 0), devStage: etiquetaCodigo(s.standDevelopment) }));
	}
	// (dic-26) sólo los taxones que existen: el MFE50 pone en SP1-SP3 también los componentes no arbolados de los mosaicos (1500
	// cultivo, 3400 prado, 3500 pastizal-matorral, 8000 matorral y 9000 herbazal en mosaico: «SP ARBOREAS» del diccionario de
	// datos), que no son especies
	if (Datos.taxones && Object.keys(Datos.taxones).length)
		infos = infos.filter(is => is.species && Datos.taxones[is.species]);
	if (infos.length > 0)
		tesela.infoSpecies = infos;
	// estrato del MCA
	if (dato.stratum)
		tesela.stratum = dato.stratum;
	return tesela;
}


/////////////
// PROVINCIAS
// los datos de los inventarios de las provincias usan en Forest Explorer los nombres de forexpNG (como Portugal)
const NOMBRES_INFO_PROVINCIA = {
	numberTrees: 'numberTrees',
	basalAreaM2: 'basalArea',
	volumeWithBarkM3: 'volumeWithBark',
	volumeWithoutBarkM3: 'volumeWithoutBark',
	volumeFirewoodM3: 'volumeFirewood',
	annualIncrementM3: 'annualIncrement',	// dic-26
	forestSurfaceHa: 'forestSurface'
};
function normalizarInfoSpeciesProvincia(infoSpecies) {
	return lista(infoSpecies).map(is => {
		const n = { species: is.species };
		for (const [k, v] of Object.entries(NOMBRES_INFO_PROVINCIA)) {
			if (is[k] != null)
				n[v] = is[k];
		}
		return n;
	});
}


//////////////////////
// FICHAS DE PARCELA
// la ficha de forestexp (PlotInfoIfn2, PlotInfoIfn3, PlotInfoIfn4) con los nombres que usa el dashboard
const NOMBRES_EXISTENCIAS = {
	numberTreesPerHa: 'numberTreesHa',
	basalAreaM2PerHa: 'basalAreaM2byHa',
	volumeWithBarkM3PerHa: 'volumeWithBarkM3byHa',
	volumeWithoutBarkM3PerHa: 'volumeWithoutBarkM3byHa'
};
const NOMBRES_PIE = {
	dbh1Mm: 'dbh1mm',
	dbh2Mm: 'dbh2mm',
	volumeWithBarkDm3: 'volumeWithBarkdm3',
	volumeWithoutBarkDm3: 'volumeWithoutBarkdm3',
	volumeFirewoodDm3: 'volumeFirewooddm3'
};
function normalizarFichaParcela(pinfo) {
	// parcelas de los otros inventarios (plotifn2, plotifn3, plotifn4), de comparación y de existencias
	for (const ifnev of config.ifnVersions) {
		if (pinfo['plotIfn' + numIfn(ifnev)])
			pinfo['plot' + ifnev] = pinfo['plotIfn' + numIfn(ifnev)];
	}
	if (pinfo.plotComp)
		pinfo.plotcomp = pinfo.plotComp;
	if (pinfo.plotExs)
		pinfo.plotexs = pinfo.plotExs;
	// existencias por especie y por clase diamétrica
	for (const prop of ['infoSpeciesStock', 'infoSpeciesByDiameterClass']) {
		for (const is of lista(pinfo[prop])) {
			for (const [k, v] of Object.entries(NOMBRES_EXISTENCIAS)) {
				if (is[k] != null)
					is[v] = is[k];
			}
			// IFN4: clase diamétrica en cm
			if (is.diameterClass == null && is.diameterClassCm != null)
				is.diameterClass = 'DC' + is.diameterClassCm;
		}
	}
	// pies
	for (const arb of lista(pinfo.trees)) {
		if (typeof arb !== 'object')
			continue;
		for (const [k, v] of Object.entries(NOMBRES_PIE)) {
			if (arb[k] != null)
				arb[v] = arb[k];
		}
		for (const ifnev of config.ifnVersions) {
			if (arb['treeIfn' + numIfn(ifnev)])
				arb['tree' + ifnev] = arb['treeIfn' + numIfn(ifnev)];
		}
	}
	// fecha (el IFN2 sólo da el año)
	if (pinfo.dataCapture != null)
		pinfo.dataCapture = String(pinfo.dataCapture);
	// IFN2: fracción de cabida cubierta
	if (pinfo.canopyCover != null && pinfo.canopyCoverPerc == null)
		pinfo.canopyCoverPerc = pinfo.canopyCover;
	// IFN4: clase y subclase de parcela (A1, A4C, NN…) como tipo de parcela, con la etiqueta de la clasificación
	// plotClassSubclass de los códigos del IFN4 (las de la clase y la subclase si no está)
	if (pinfo.plotClass && !pinfo.plotType) {
		const cod = iri => iri? String(iri).split('-').pop() : '';
		const codigo = cod(pinfo.plotClass) + cod(pinfo.plotSubclass);
		pinfo.plotType = String(pinfo.plotClass).replace(/plotClass-[^/]*$/, 'plotClassSubclass-' + codigo);
		const etiquetas = etiquetaCodigo(pinfo.plotType)? [etiquetaCodigo(pinfo.plotType)]
			: [etiquetaCodigo(pinfo.plotClass), etiquetaCodigo(pinfo.plotSubclass)].filter(e => e);
		if (etiquetas.length > 0) {
			pinfo.plotTypeLabel = {};
			for (const l of new Set(etiquetas.flatMap(e => Object.keys(e))))
				pinfo.plotTypeLabel[l] = etiquetas.map(e => e[l] || Object.values(e)[0]).join('; ');
		}
	}
	// IFN4: uso del suelo de la parcela, de sus tres niveles (CLAIFN, como los usos del IFN4/MFE25): la clase más específica
	// que exista (Clas111, si no Clas11, si no Clas1)
	if (pinfo.landUseLevel1 != null && !pinfo.landUse) {
		const niveles = [pinfo.landUseLevel1, pinfo.landUseLevel2, pinfo.landUseLevel3].map(n => n == null? '' : String(n));
		for (let k = 3; k >= 1 && !pinfo.landUse; k--) {
			if (niveles.slice(0, k).some(n => n === ''))
				continue;
			const iri = config.prefixes.usoifn4 + 'Clas' + niveles.slice(0, k).join('');
			if (Datos.usos[iri])
				pinfo.landUse = iri;
		}
	}
	// IFN3: tipo de parcela y uso, con sus etiquetas (el IFN4 no tiene uso: se toma el de su tesela del MFE25)
	if (pinfo.plotType && !pinfo.plotTypeLabel)
		pinfo.plotTypeLabel = etiquetaCodigo(pinfo.plotType);
	if (pinfo.landUse && !pinfo.soilUse) {
		const uso = Datos.usos[pinfo.landUse];
		pinfo.soilUse = uso && uso.label? uso.label : etiquetaCodigo(pinfo.landUse);
		// con su código delante (111 - Monte arbolado…), como el tipo de parcela, en los dos inventarios; el IFN3 y el IFN4 usan
		// los mismos códigos (CLAIFN), así que si el código existe en la clasificación del IFN4/MFE25 se toma su etiqueta, para
		// que el mismo uso se lea igual en los dos
		const cod = String(pinfo.landUse).match(/(?:Use|Clas)([^/]+)$/);
		const usoComun = cod? Datos.usos[config.prefixes.usoifn4 + 'Clas' + cod[1]] : null;
		if (usoComun && usoComun.label)
			pinfo.soilUse = usoComun.label;
		if (pinfo.soilUse && cod) {
			const s = {};
			for (const [l, v] of Object.entries(pinfo.soilUse))
				s[l] = cod[1] + ' - ' + v;
			pinfo.soilUse = s;
		}
		// uso de la tesela del mapa (IFN4): lo indico
		if (pinfo.soilUse && pinfo.landUseSource) {
			const s = {};
			for (const [l, v] of Object.entries(pinfo.soilUse))
				s[l] = v + ' (' + pinfo.landUseSource + ')';
			pinfo.soilUse = s;
		}
	}
	// provincia y municipio: etiquetas en vez de IRIs (el municipio, de municipalityName o de Municipality)
	if (pinfo.province && Datos.provs[pinfo.province] && Datos.provs[pinfo.province].label) {
		pinfo.provinceIri = pinfo.province;
		pinfo.province = Datos.provs[pinfo.province].label;
	}
	if (pinfo.municipality) {
		// sin nombre no muestro la IRI: queda sólo en municipalityIri
		pinfo.municipalityIri = pinfo.municipality;
		if (pinfo.municipalityName)
			pinfo.municipality = pinfo.municipalityName;
		else
			delete pinfo.municipality;
	}
	return pinfo;
}


export { lista, val, numIfn, etiquetaCodigo, decodePolyline, geomToGeoJSON, tolSimplificar, tolCapa, simplificarGeoJSON, getMapaActivo, getCapaMapa, getMapaTesela,
	normalizarTesela, normalizarInfoSpeciesProvincia, normalizarFichaParcela };
