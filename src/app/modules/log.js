/*
   Forest Explorer: registro de errores (dic-26)

   - logError(contexto, error): lo escribe en la consola y lo manda a Google Analytics como evento «exception» (parámetros
     description, con el contexto y el mensaje, y fatal), así se ve en GA qué falla y dónde (CRAFTS caído, teselas
     que no llegan, errores de JavaScript).
   - instalarRegistro(): además, los errores de JavaScript sin capturar y las promesas rechazadas sin catch.
   - Para no inundar GA: cada mensaje se manda una sola vez por sesión, y como mucho 20 en total.
*/
import config from '../data/config.json';

const MAX = 20;
const enviados = new Set();

function mensaje(error) {
	if (!error)
		return 'desconocido';
	if (typeof error === 'string')
		return error;
	// errores de CRAFTS de queryInterface.js ({ status, url, mens }) y errores normales
	if (error.mens)
		return error.mens;
	if (error.status)
		return 'HTTP ' + error.status + (error.url ? ' ' + error.url : '');
	return error.message || String(error);
}

function logError(contexto, error, fatal = false) {
	// dic-26: una petición cancelada (actualización del mapa obsoleta) no es un error
	if (error && error.name === 'AbortError')
		return;
	const desc = (contexto + ': ' + mensaje(error)).replace(/\s+/g, ' ').slice(0, 150);
	console.error(desc, error);
	if (enviados.has(desc) || enviados.size >= MAX)
		return;
	enviados.add(desc);
	if (typeof window.gtag === 'function')
		window.gtag('event', 'exception', { description: desc, fatal: fatal });
}

function instalarRegistro() {
	window.addEventListener('error', (e) => logError('js', e.error || e.message, true));
	window.addEventListener('unhandledrejection', (e) => logError('promesa', e.reason));
}

// TRAZAS DE DIAGNÓSTICO (dic-26): la consola sólo muestra por defecto lo importante (un resumen por actualización del mapa,
// el arranque, los zooms lentos, avisos y errores); el detalle de cada paso y de cada petición (teselas, parcelas, borrados,
// caché, red...) sale con localStorage.feDepurar = '1' o con "depurar": true en config.json
const DEPURAR = (() => { try { return config.depurar === true || localStorage.getItem('feDepurar') === '1'; } catch (e) { return false; } })();
const nada = () => {};
const traza = DEPURAR? console.info.bind(console) : nada;
const trazaTiempo = DEPURAR? console.time.bind(console) : nada;
const trazaFinTiempo = DEPURAR? console.timeEnd.bind(console) : nada;
const trazaGrupo = DEPURAR? console.group.bind(console) : nada;
const trazaFinGrupo = DEPURAR? console.groupEnd.bind(console) : nada;

export { logError, instalarRegistro, DEPURAR, traza, trazaTiempo, trazaFinTiempo, trazaGrupo, trazaFinGrupo };
