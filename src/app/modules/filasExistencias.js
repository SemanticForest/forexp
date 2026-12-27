/*
   Filas de las tablas de existencias (dic-26): popups de provincia y de municipio e informe de zona, con el mismo orden,
   los mismos términos y el mismo cálculo por hectárea forestal. Cada tabla da sus valores con una función
   valor(id, taxon) (taxon null para el total, la columna «todos»); las filas sin dato no se ponen.
*/
import dict from '../data/dictionary.json';
import { getLiteral, getPreferredLang } from './util.js';

// id, clave del diccionario, decimales y, en las filas por hectárea forestal, la fila de la que salen (de)
const FILAS_EXISTENCIAS = [
	{ id: 'superficie', clave: 'forestSurfaceHa', dec: 0 },
	{ id: 'porcentaje', clave: 'zoneForestShare', dec: 1 },	// sólo en la zona: parte forestal de su superficie
	{ id: 'parcelas', clave: 'plotsinv', dec: 0 },
	{ id: 'pies', clave: 'numbertrees', dec: 0 },
	{ id: 'ab', clave: 'basalareaM2', dec: 0 },
	{ id: 'vcc', clave: 'volumewithbarkM3', dec: 0 },
	{ id: 'vsc', clave: 'volumewithoutbarkM3', dec: 0 },
	{ id: 'lenas', clave: 'volumefirewoodM3', dec: 0 },	// sólo en las provincias
	{ id: 'crecimiento', clave: 'annualIncrementM3', dec: 0 },	// el IFN2 no lo da por municipio
	{ id: 'piesHa', clave: 'numberTreesPerForestHa', dec: 1, de: 'pies' },
	{ id: 'abHa', clave: 'basalAreaPerForestHa', dec: 1, de: 'ab' },
	{ id: 'vccHa', clave: 'volumeWithBarkPerForestHa', dec: 1, de: 'vcc' },
	{ id: 'vscHa', clave: 'volumeWithoutBarkPerForestHa', dec: 1, de: 'vsc' }
];

const numero = (v) => v !== undefined && v !== null && !isNaN(v);
function formatear(v, dec) {
	const r = dec? Math.round(v * 10 ** dec) / 10 ** dec : Math.round(v);
	return Number(r).toLocaleString(getPreferredLang());
}

// valor de una fila: las de por hectárea forestal dividen su fila de origen por la superficie forestal total (también en las
// columnas de los taxones: lo que aporta el taxón por hectárea forestal de toda la unidad)
function valorFila(fila, valor, taxon) {
	if (!fila.de)
		return valor(fila.id, taxon);
	const sup = valor('superficie', null);
	const v = valor(fila.de, taxon);
	return numero(v) && sup > 0? v / sup : undefined;
}

/* filas para la plantilla de los popups de provincia y municipio (provPopupTemplate): { head, els }, con dos celdas por taxón
   seleccionado (valor y porcentaje del total) y una con el total.
   opciones.cabeceras: { id: html } para cambiar la cabecera de una fila; opciones.sinFilas: ids que no se ponen */
function filasPopup(valor, taxones, opciones = {}) {
	const filas = [];
	for (const fila of FILAS_EXISTENCIAS) {
		if (fila.id === 'porcentaje' || (opciones.sinFilas && opciones.sinFilas.includes(fila.id)))
			continue;
		const total = valorFila(fila, valor, null);
		// sin dato, o sin superficie forestal: no pongo la fila
		if (!numero(total) || ((fila.id === 'superficie' || fila.id === 'parcelas') && total <= 0))
			continue;
		const row = { head: (opciones.cabeceras && opciones.cabeceras[fila.id]) || getLiteral(dict[fila.clave]), els: [] };
		for (const tx of taxones) {
			const v = valorFila(fila, valor, tx);
			if (numero(v) && v != 0) {
				row.els.push(formatear(v, fila.dec));
				row.els.push(total > 0? ' (' + formatear(100 * v / total, 1) + '%)' : '');
			}
			else {
				row.els.push('');
				row.els.push('');
			}
		}
		row.els.push(formatear(total, fila.dec));
		filas.push(row);
	}
	return filas;
}

export { FILAS_EXISTENCIAS, filasPopup, valorFila };
