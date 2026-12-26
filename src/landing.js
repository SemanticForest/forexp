import config from './app/data/config.json';

import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.css';
import './app/css/tema.css';
import "./app/css/landforexp.css";

import bootstrap from "bootstrap/dist/js/bootstrap.bundle.min.js";
import { avisoConsentimiento } from './app/modules/consent.js';

// aviso de consentimiento de la analítica (dic-26) y enlace del pie para cambiar la decisión
avisoConsentimiento();
document.getElementById('cookies')?.addEventListener('click', (e) => {
	e.preventDefault();
	avisoConsentimiento(true);
});


// idioma
const path = window.location.pathname;
let lang = localStorage.getItem('lang');
if (!lang) {
	// elijo automáticamente a partir del lenguaje del navegador
	const preflangs = window.navigator.languages || [window.navigator.language || window.navigator.userLanguage];
	for (let ltag of preflangs) {
		const langev = ltag.substring(0, 2);
		if (config.langs.includes(langev)) {
			lang = langev;
			break;
		}
	}
	if (!lang)
		lang = config.langs[0]; // inglés
}
// la landing está en inglés, español y portugués (dic-26), en /, /es y /pt; un idioma sin landing va a la inglesa
const RUTAS = { en: '/', es: '/es', pt: '/pt' };
if (!RUTAS[lang])
	lang = 'en';
const enRuta = (l) => {
	const p = path.replace(/\/(index\.html)?$/, '') || '/';
	return p === RUTAS[l] || (p === '' && l === 'en');
};
// si el path está bien, pongo el listener
if (enRuta(lang)) {
	// handler del radio con el idioma
	document.querySelectorAll('input[type=radio][name=btnradio]').forEach(function(radio) {
		radio.addEventListener('change', function() {
			// recojo idioma, guardo y voy a su landing
			const nuevo = this.getAttribute('id');
			localStorage.setItem('lang', nuevo);
			if (RUTAS[nuevo] && !enRuta(nuevo))
				window.location.href = RUTAS[nuevo];
		});
	});
}
else // path incorrecto, lo reajusto
	window.location.href = RUTAS[lang];


// versión
let vers = { es: "Versión ", pt: "Versão " }[lang] || "Version ";
vers += config.version + " (" + config.versionCode + ")";
document.getElementById('version').innerHTML = vers;