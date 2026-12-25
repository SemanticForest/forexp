/*
   Forest Explorer: aviso de consentimiento para la analítica (dic-26)

   - Google Analytics (gtag.js, en el <head> de las páginas) arranca en el modo de consentimiento con analytics_storage
     denegado salvo que el usuario ya lo hubiera aceptado: sin aceptar no se guardan cookies de analítica y Google solo
     recibe señales sin identificadores (modo avanzado del consentimiento).
   - La primera vez se muestra un aviso abajo con «Aceptar» y «Rechazar»; la decisión se guarda en el navegador
     (localStorage, analyticsConsent) y se puede cambiar después desde el menú («Cookies») o el pie de la landing.
   - Textos propios en inglés, español y portugués: lo usan la aplicación y la landing, que no comparten diccionario.
*/

const CLAVE = 'analyticsConsent';
const TEXTOS = {
	en: { texto: 'Forest Explorer uses Google Analytics cookies to learn how the application is used and improve it. They are only stored if you accept them.',
		aceptar: 'Accept', rechazar: 'Reject' },
	es: { texto: 'Forest Explorer usa cookies de Google Analytics para saber cómo se usa la aplicación y mejorarla. Solo se guardan si las aceptas.',
		aceptar: 'Aceptar', rechazar: 'Rechazar' },
	pt: { texto: 'O Forest Explorer usa cookies do Google Analytics para saber como a aplicação é usada e melhorá-la. Só são guardados se os aceitar.',
		aceptar: 'Aceitar', rechazar: 'Rejeitar' }
};

function leer() {
	try {
		return localStorage.getItem(CLAVE);
	} catch (e) {
		return null;
	}
}

function idioma() {
	let lang = null;
	try {
		lang = localStorage.getItem('lang');
	} catch (e) { /* sin almacenamiento */ }
	if (!lang)
		lang = (window.navigator.language || 'en').substring(0, 2);
	return TEXTOS[lang] ? lang : 'en';
}

function decidir(valor) {
	try {
		localStorage.setItem(CLAVE, valor);
	} catch (e) { /* sin almacenamiento: vale para esta visita */ }
	if (typeof window.gtag === 'function')
		window.gtag('consent', 'update', { analytics_storage: valor });
}

// muestra el aviso si no hay decisión guardada (o siempre, con forzar: desde el menú o el pie)
function avisoConsentimiento(forzar) {
	if (!forzar && leer())
		return;
	document.getElementById('aviso-consentimiento')?.remove();
	const t = TEXTOS[idioma()];
	const div = document.createElement('div');
	div.id = 'aviso-consentimiento';
	div.className = 'position-fixed bottom-0 start-0 end-0 p-2';
	div.style.zIndex = 2000;
	div.innerHTML = `<div class="card shadow-sm mx-auto" style="max-width: 640px">
		<div class="card-body p-2 d-flex flex-wrap align-items-center gap-2">
			<span class="small flex-grow-1" style="min-width: 240px">${t.texto}</span>
			<span class="d-flex gap-2 ms-auto">
				<button type="button" class="btn btn-sm btn-outline-secondary rechazar">${t.rechazar}</button>
				<button type="button" class="btn btn-sm btn-primary aceptar">${t.aceptar}</button>
			</span>
		</div></div>`;
	div.querySelector('.aceptar').addEventListener('click', () => { decidir('granted'); div.remove(); });
	div.querySelector('.rechazar').addEventListener('click', () => { decidir('denied'); div.remove(); });
	document.body.appendChild(div);
}

export { avisoConsentimiento };
