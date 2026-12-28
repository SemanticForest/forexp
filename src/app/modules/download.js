import config from '../data/config.json';
import dict from '../data/dictionary.json';
import { downloadTemplateBody, downloadingTemplateBody, footerDescargaDatos,
	footerDescargando, footerDescargaDatosExito } from '../data/htmlTemplates.js';

import Mustache from 'mustache';
import bootstrap from "bootstrap/dist/js/bootstrap.bundle.min.js";
import { stringify } from 'wkt';
import { saveAs } from 'file-saver';
import { point, booleanPointInPolygon, booleanIntersects } from '@turf/turf';
const ExcelJS = require('exceljs');
const JSZip = require("jszip");

import { Sesion, Datos, Layers, Crafts } from '../main.js';
import { getMapaActivo, getCapaMapa, val } from './forestexp.js';
import { discoverPatchesInCell, processPatches, discoverPlotsInCell } from './dataManager.js';
import { parcelaVisible, inventariosSeguimiento } from './plots.js';
import { featprovs } from './provinces.js';
import { municipiosEnPoligono, existenciasTotalesMunis } from './municipalities.js';
import { getGrid } from './grid.js';
import { getLiteral, uriToLiteral, getDate, configurarModal } from './util.js';
import { initTimedEvent, setEventData, sendTimedEvent } from './events.js';
import { traza } from './log.js';


function prepararDescarga() {
	// inicializo objeto con los datos para la descarga
	let objdescarga = {};
	
	// obtengo zoom del mapa
	objdescarga.zoomCelda = Sesion.zoom > config.zMaxCelda? config.zMaxCelda : Sesion.zoom;
	
	// obtengo grid a partir del polígono
	if (Layers.editableLayer.getLayers().length == 0)
		return; // nada que hacer	
	const polygon = Layers.editableLayer.getLayers()[0]; // sólo debería haber un polígono
	objdescarga.grid = getGrid(polygon.getBounds(), objdescarga.zoomCelda);
	objdescarga.bounds = polygon.getBounds();
	
	// obtengo el GeoJSON del polígono (para el procesamiento con turf)
	objdescarga.geojsonpoly = polygon.toGeoJSON();
	
	// detecto regiones del polígono y si hay territorio de España
	objdescarga.regions = [];
	objdescarga.inSpain = false;
	for (let featprov of featprovs) {
		if (booleanIntersects(featprov.geometry, objdescarga.geojsonpoly)) {
			objdescarga.regions.push(featprov.properties.iri);
			if (!featprov.properties.isPortuguese)
				objdescarga.inSpain = true;
		}
	}
	
	// preparo objeto plantilla para el modal
	const tobjbody = {
		nodata: objdescarga.regions.length == 0,
		inSpain: objdescarga.inSpain,
		plotsAvailable: objdescarga.inSpain && objdescarga.zoomCelda >= config.zParcela,
		// dic-26: aviso de que se aplica el filtro de parcelas del mapa (seguimiento en IFNs y clase de parcela)
		plotsFiltered: objdescarga.inSpain && objdescarga.zoomCelda >= config.zParcela && filtroParcelasActivo()
	};
	const footer = tobjbody.nodata? footerDescargaDatosExito : footerDescargaDatos;
	
	// inicialización modal con petición de confirmación
	const htmlbody = Mustache.render(downloadTemplateBody, tobjbody);
	configurarModal( { static: true, vertcent: true}, 
		getLiteral(dict.downloadData), htmlbody, footer);		
	// muestro el modal
	const mimodal = new bootstrap.Modal(document.getElementById('mimodal'));
	mimodal.show();
	
	// listener al modal para que borre el polígono al cerrar
	document.getElementById('mimodal').addEventListener('hidden.bs.modal', event => {
 		Layers.editableLayer.clearLayers();
	});
	
	// pongo listener a los checks de IFN para mensajillo y para habilitar el botón de descarga
	document.querySelectorAll('.check-ifn').forEach(function(checkbox) {
		checkbox.addEventListener('change', function() {
			const algunifn = Array.from(document.querySelectorAll('.check-ifn'))
				.some((el) => el.checked);
			if (algunifn) {
				document.getElementById('downloadNoIFN').classList.add("d-none");
				const algunadescarga = Array.from(document.querySelectorAll('.check-download'))
					.some((el) => el.checked);
				const algunformato = Array.from(document.querySelectorAll('.radio-format'))
					.some((el) => el.checked);
				document.getElementById('downloadData').disabled = !(algunadescarga && algunformato);
			} 
			else {
				document.getElementById('downloadNoIFN').classList.remove("d-none");
				document.getElementById('downloadData').disabled = true;
			}
		});
	});
	
	// pongo listener a los checks de descarga para mensajillo y para habilitar el botón de descarga
	document.querySelectorAll('.check-download').forEach(function(checkbox) {
		checkbox.addEventListener('change', function() {
			const algunadescarga = Array.from(document.querySelectorAll('.check-download'))
				.some((el) => el.checked);
			if (algunadescarga) {
				document.getElementById('downloadNothing').classList.add("d-none");
				const algunifn = !tobjbody.inSpain || Array.from(document.querySelectorAll('.check-ifn'))
					.some((el) => el.checked);
				const algunformato = Array.from(document.querySelectorAll('.radio-format'))
					.some((el) => el.checked);
				document.getElementById('downloadData').disabled = !(algunifn && algunformato);
			} 
			else {
				document.getElementById('downloadNothing').classList.remove("d-none");
				document.getElementById('downloadData').disabled = true;
			}
		});
	});
	
	// pongo listener al radio para habilitar el botón de descarga	
	document.querySelectorAll('.radio-format').forEach(function(radio) {
		radio.addEventListener('change', function() {
			document.getElementById('downloadNoFormat').classList.add("d-none");
			const algunifn = !tobjbody.inSpain || Array.from(document.querySelectorAll('.check-ifn'))
				.some((el) => el.checked);
			const algunadescarga = Array.from(document.querySelectorAll('.check-download'))
				.some((el) => el.checked);
			document.getElementById('downloadData').disabled = !(algunifn && algunadescarga);
		});
	});
		
	// listener al botón de descarga
	document.getElementById('downloadData').addEventListener('click', function() {
		// extraigo ediciones ifn
		objdescarga.ifns = [];
		if (document.getElementById('checkIFN2') && document.getElementById('checkIFN2').checked)
			objdescarga.ifns.push("ifn2");
		if (document.getElementById('checkIFN3') && document.getElementById('checkIFN3').checked)
			objdescarga.ifns.push("ifn3");
		if (document.getElementById('checkIFN4') && document.getElementById('checkIFN4').checked)
			objdescarga.ifns.push("ifn4");
		// miro qué cosas quiere descargar
		objdescarga.descargar = {
			plots: document.getElementById('checkPlots')? document.getElementById('checkPlots').checked : false,
			trees: document.getElementById('checkTrees')? document.getElementById('checkTrees').checked : false,
			regions: document.getElementById('checkRegions')? document.getElementById('checkRegions').checked : false,
			munis: document.getElementById('checkMunis')? document.getElementById('checkMunis').checked : false,
			patches: document.getElementById('checkPatches')? document.getElementById('checkPatches').checked : false,
		};		
		// detecto el formato de descarga
		objdescarga.format = "GeoJSON"; // valor por defecto
		if (document.getElementById('CSV').checked)
			objdescarga.format = "CSV";
		else if (document.getElementById('XLSX').checked)
			objdescarga.format = "XLSX";
		// llamo a descargar los datos
		// dic-26: mientras se descarga no se sueltan teselas de la memoria (la descarga usa sus celdas)
		Sesion.descargando = (Sesion.descargando || 0) + 1;
		descargarDatos(objdescarga).finally(() => { Sesion.descargando--; });
	});
}


async function descargarDatos(objd) {
	// actualizo modal
	configurarModal( { static: true, vertcent: true}, null, downloadingTemplateBody, footerDescargando);
		
	// inicializo datos para timed event
	const dte = { content_type: 'download', format: objd.format };	
	// inicializo TimedEvent GA
	initTimedEvent(dte);
	
	// inicializaciones salida	
	const CSV = objd.format === 'CSV';
	const outputs = []; 	// inicializo array de salidas
	const workbook = objd.format === 'XLSX'? new ExcelJS.Workbook() : null; // workbook para el Excel
	
	// inicializo piris (valdrá para parcelas y árboles)
	let piris = [];

	// dic-26: con filtro de parcelas en el mapa, el filtro elige las parcelas del inventario del mapa, y de los otros
	// inventarios se descargan las parcelas enlazadas con ellas; por eso se descubren también las del inventario del mapa
	// aunque no se pidan (y luego no se descargan)
	const ifnMapa = Sesion.estado.ifn;
	const conFiltro = filtroParcelasActivo();
	const ifnsDescubrir = conFiltro && !objd.ifns.includes(ifnMapa) ?
		config.ifnVersions.filter(ifnev => ifnev === ifnMapa || objd.ifns.includes(ifnev)) : objd.ifns;
	
	// inicializo sesión (ajustada a la descarga)
	const sesion = {
		idTimeoutActualizar: 0,
		zoomUsados: Sesion.zoomUsados,
		infoTeselas: {
			celdas: (1 + objd.grid.cellE - objd.grid.cellW) * (1 + objd.grid.cellN - objd.grid.cellS),
			celdasMediadas: [],
			teselasTotales: 1000, // para que no sea 0
			teselasCompletadas: 0,
			urlsRed: [],
			urlsCache: [],
			descargar: false, // para que inicialmente no cuente
			pintar: false
		},
		infoParcelas: {
			celdas: (1 + objd.grid.cellE - objd.grid.cellW) * (1 + objd.grid.cellN - objd.grid.cellS),
			celdasCompletadas: [],
			celdasArbolesCompletadas: [],
			parcelasCompletadas: [],
			parcelasArbolesCompletadas: [],
			urlsRed: [],
			urlsCache: [],
			iter: -1,  // nuevo, para que cuadre bien el progreso
			iters: ifnsDescubrir.length, // nuevo, para que cuadre bien el progreso
			// falta la versión de ifn... (en el bucle de la edición)
			modoArbol: objd.descargar.trees,
			descargar: objd.descargar.plots || objd.descargar.trees,
			pintar: false
		}
	};	
	sesion.progreso = pintarBarraProgresoDescarga;
	
	// pongo un handler al botón de cancelar
	document.getElementById('downloadCancel').addEventListener('click', function(event) {
		sesion.idTimeoutActualizar = null; // para que no siga descargando
	});		
		
	// descarga datos de parcelas y árboles (si hiciera falta)
	if (objd.descargar.plots || objd.descargar.trees) {
		if (objd.descargar.plots)
			document.getElementById('downloadingPlots').classList.remove("d-none");
		if (objd.descargar.trees)
			document.getElementById('downloadingTrees').classList.remove("d-none");
			
		// itero por cada edición de inventario (una o más)
		for (let ifn of ifnsDescubrir) {
			// actualizo info iteración
			sesion.infoParcelas.iter++;
			sesion.infoParcelas.celdasCompletadas = [];
			sesion.infoParcelas.celdasArbolesCompletadas = [];
			sesion.infoParcelas.parcelasCompletadas = [];
			sesion.infoParcelas.parcelasArbolesCompletadas = [];
			
			// incluyo ifn en la sesión
			sesion.infoParcelas.ifn = ifn;
					
			// inicializo array de promesas celdas
			const dpcpromises = [];
			//let objceldas = [];
			// trabajo celda a celda
			for (let x=objd.grid.cellW; x<=objd.grid.cellE; x++) {
				for (let y=objd.grid.cellS; y<=objd.grid.cellN; y++) {
					// preparo objeto de la celda
					const objcelda = {
						zoom: objd.zoomCelda,
						cellX: x,
						cellY: y,
						et: 'z' + objd.zoomCelda + '_x' + x + '_y' + y + '_' + sesion.infoParcelas.ifn,
						ifn: sesion.infoParcelas.ifn,
						modoArbol: sesion.infoParcelas.modoArbol,
						idtimeout:  0  // predefino el id de timeout
					};
					// guardo objcelda
					//objceldas.push(objcelda);
					// hago la petición para descubrir las parcelas de la celda
					dpcpromises.push( discoverPlotsInCell(objcelda, sesion) );
				}
			}
			// espero a que termine de extraer los datos de parcelas y árboles
			//await processPlots(0, objceldas, dpcpromises, sesion); // idtimeout: 0
			await Promise.all(dpcpromises);
			
			// si canceló, no hacemos más
			if (sesion.idTimeoutActualizar != 0)
				return;
		}
					
		// obtengo iris de parcelas
		for (let ifn of ifnsDescubrir) {
			for (let x=objd.grid.cellW; x<=objd.grid.cellE; x++) {
				for (let y=objd.grid.cellS; y<=objd.grid.cellN; y++) {
					const et = 'z' + objd.zoomCelda + '_x' + x + '_y' + y + '_' + ifn;
					piris = piris.concat(Datos.celdasParcelas[et]);
				}
			}
		}
		
		// uso turf para obtener las parcelas que están en el polígono
		//console.log("#parcelas inicio: " + piris.length);
		piris = piris.filter((piri) => {
			const turfpoint = point([Datos.parcelas[piri].lng, Datos.parcelas[piri].lat]);
			return booleanPointInPolygon(turfpoint, objd.geojsonpoly);		
		});
		// filtro de parcelas del mapa (dic-26): seguimiento en IFNs y clase de parcela sobre las parcelas del inventario del
		// mapa; de los otros inventarios, las enlazadas con las que pasan (en los dos sentidos)
		if (conFiltro) {
			const elegidas = new Set(piris.filter(piri => Datos.parcelas[piri].ifn === ifnMapa && parcelaVisible(Datos.parcelas[piri])));
			const enlazadas = new Set();
			for (const piri of elegidas) {
				for (const ifnev of config.ifnVersions) {
					const otras = Datos.parcelas[piri]['plot' + ifnev];
					for (const otra of (Array.isArray(otras) ? otras : (otras ? [otras] : [])))
						enlazadas.add(otra);
				}
			}
			piris = piris.filter(piri => {
				const parcela = Datos.parcelas[piri];
				if (parcela.ifn === ifnMapa)
					return elegidas.has(piri) && objd.ifns.includes(ifnMapa);
				const delMapa = parcela['plot' + ifnMapa];
				return enlazadas.has(piri) || (Array.isArray(delMapa) ? delMapa : [delMapa]).some(p => elegidas.has(p));
			});
		}
		traza("#parcelas fin: " + piris.length);		
		
		// ordeno
		//piris = piris.sort();
		piris = piris.sort((a, b) => {
			const ifna = a.match(/\/(ifn2|ifn3|ifn4)\//)[1];
			const pra = Number(a.split('/plot-')[1].split('-')[0]);
			const ida = Number(a.split('/plot-')[1].split('-')[1]);
			const ifnb = b.match(/\/(ifn2|ifn3|ifn4)\//)[1];
			const prb = Number(b.split('/plot-')[1].split('-')[0]);
			const idb = Number(b.split('/plot-')[1].split('-')[1]);
			if (ifna !== ifnb)
				return ifna.localeCompare(ifnb);
			else if (pra == prb)
				return ida - idb;
			else
				return pra - prb;
		});
	}
			
	// procesamiento parcelas
	if (objd.descargar.plots) {
		// preparación datos descarga
		// preparo las parcelas
		let parcelas = [];
		for (let piri of piris) {
			// rehago para controlar el orden de las claves del JSON
			let props = {};
			let parcela = {
				type: "Feature",
				properties: props,
				//properties: JSON.parse(JSON.stringify(Datos.parcelas[piri])), // deep copy
				geometry: {
					type: "Point",
					coordinates: [ Datos.parcelas[piri].lng, Datos.parcelas[piri].lat ]
				} 
			}
			// preparo propiedades
			props.plotId = uriToLiteral(piri, "plot-");
			props.plotIri = piri;
			props.ifn = Datos.parcelas[piri].ifn;
			// clase y subclase de la parcela (A1, A4C, NN…; no en el IFN2) (dic-26)
			if (Datos.parcelas[piri].plotClass)
				props.plotClass = Datos.parcelas[piri].plotClass;
			//delete parcela.properties.iri;
			if (Datos.parcelas[piri].prov && Datos.provs[Datos.parcelas[piri].prov])
				props.province = getLiteral(Datos.provs[Datos.parcelas[piri].prov].label);		
			// parcelas de los otros inventarios (dic-26: también del IFN4)
			for (const ifnev of config.ifnVersions) {
				const otra = Datos.parcelas[piri]['plot' + ifnev];
				if (otra) {
					const piriev = Array.isArray(otra)? otra[0] : otra;
					props['plot' + ifnev + 'Id'] = uriToLiteral(piriev, "plot-");
					props['plot' + ifnev + 'Iri'] = piriev;
				}
			}
			if (Datos.parcelas[piri].dataCapture)
				props.dataCapture = getDate(Datos.parcelas[piri].dataCapture);
			// infoSpecies
			if (Datos.parcelas[piri].nt) {
				props.infoSpecies = [];
				for (const sp in Datos.parcelas[piri].nt) {
					// preparo cada infospecies
					let is = {};
					props.infoSpecies.push(is);
					// especie
					is.speciesId = uriToLiteral(sp);
					is.speciesIri = sp;
					if (Datos.taxones[sp])
						is.scientificName = getLiteral(Datos.taxones[sp].scientificName);
					// inclusión numberTreesHa
					if (Datos.parcelas[piri].nt[sp])
						is.numberTreesHa = Datos.parcelas[piri].nt[sp];
					// inclusión basalAreaM2Ha
					if (Datos.parcelas[piri].ba[sp])
						is.basalAreaM2Ha = Datos.parcelas[piri].ba[sp];
					// inclusión volumeWithBarkM3Ha
					if (Datos.parcelas[piri].vwb[sp])
						is.volumeWithBarkM3Ha = Datos.parcelas[piri].vwb[sp];
					// inclusión volumeWithoutBarkM3Ha
					if (Datos.parcelas[piri].vwob[sp])
						is.volumeWithoutBarkM3Ha = Datos.parcelas[piri].vwob[sp];
				}
			}
			// árboles
			if (Datos.parcelas[piri].arbs)
				props.trees = JSON.parse(JSON.stringify(Datos.parcelas[piri].arbs)); // deep copy
			// guardo
			parcelas.push(parcela);
		}
		// generación datos descarga
		if (parcelas.length > 0)  {		
			let nfich = getLiteral(dict.plotsFile);
			if (objd.format === 'GeoJSON') { // GeoJSON
				const geoJSON = {
					type: 'FeatureCollection',
					features: parcelas
				};
				const output = {
					data: JSON.stringify(geoJSON, null, 2),
					nfich: nfich + ".json"
				};
				outputs.push(output);
			}
			else { // CSV o XLSX
				// fichero de parcelas
				// CSV header
				//let header = [ "iri", "ifn", "province", "latWGS84", "lngWGS84", "dataCapture", "plotifn2", "plotifn3"];
				let header = [ "plotId", "ifn", "plotClass", "province", "latWGS84", "lngWGS84", "dataCapture", 
					"plotifn2Id", "plotifn3Id", "plotifn4Id", "plotIri", "plotifn2Iri", "plotifn3Iri", "plotifn4Iri"];
				// Generate the CSV rows
				let rows = parcelas.map(feature => {
					return header.map(key => {
						let value = undefined;
						if (key === "latWGS84")
							value = feature.geometry.coordinates[1];
						else if (key === "lngWGS84")
							value = feature.geometry.coordinates[0];
						else
							value = feature.properties[key];
						// procesamiento cadenas para CSV
						if (CSV) {
							if (typeof value === 'string' || value instanceof String)
								value = '"' + value.replaceAll('"', '""') + '"';
						}
						// devuelvo
						return value;
					});
				});
				if (CSV) {
					// Combine the header and rows into a single CSV string
					const output = {
						data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
						nfich: nfich + ".csv"
					};
					outputs.push(output);
				}
				else { // XLSX
					// Create a new worksheet
					const worksheet = workbook.addWorksheet(nfich);
					// añado los datos
					worksheet.addRow(header);
					rows.forEach(row => {
						worksheet.addRow(row.map(valorCelda));
					});
				}				
				// fichero de infoSpecies
				// CSV header
				//header = [ "iri", "plot", "province", "basalAreaM2byHa", "numberTreesHa", "volumeWithBarkM3byHa", 
				//	"volumeWithoutBarkM3byHa", "sampledTrees", "species", "scientificName"];
				header = [ "ifn", "plotId", "province", "speciesId", "scientificName",				
					 "numberTreesHa", "basalAreaM2Ha", "volumeWithBarkM3Ha", "volumeWithoutBarkM3Ha", 
					 "plotIri",  "speciesIri" ];
				// Generate the CSV rows
				const filParcelas = parcelas.filter((par) => par.properties.infoSpecies);
				rows = filParcelas.flatMap(feature => {
					const infoSpecies = feature.properties.infoSpecies || [];
					return infoSpecies.map(is => {
						return header.map(key => {
							let value = undefined;
							if (key === "ifn")
								value = feature.properties.ifn;
							else if (key === "plotId")
								value = feature.properties.plotId;
							else if (key === "plotIri")
								value = feature.properties.plotIri;
							else if (key === "province")
								value = feature.properties.province;
							else
								value = is[key];
							// procesamiento cadenas para CSV
							if (CSV) {
								if (typeof value === 'string' || value instanceof String)
									value = '"' + value.replaceAll('"', '""') + '"';
							}
							// devuelvo
							return value;
						});
					});
				});
				if (rows.length > 0) {
					if (CSV) {
						// Combine the header and rows into a single CSV string
						const output = {
							data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
							nfich: getLiteral(dict.infoplotsFile) + ".csv"
						};
						outputs.push(output);
					}
					else { // XLSX
						// Create a new worksheet
						const worksheet = workbook.addWorksheet(getLiteral(dict.infoplotsFile));
						// añado los datos
						worksheet.addRow(header);
						rows.forEach(row => {
							worksheet.addRow(row.map(valorCelda));
						});
					}
				}
			}
			document.getElementById('plotsDownloaded').classList.remove("d-none");
		}
		else
			document.getElementById('noPlotsDownloaded').classList.remove("d-none");
		// actualizo mensajillos de info
		document.getElementById('downloadingPlots').classList.add("d-none");
	}
	
	// pies del IFN4 de los pies del IFN2 y el IFN3 (dic-26): treesInPlots del IFN2 y el IFN3 sale de semanticforest, que no
	// conoce el IFN4, así que se piden aparte (consulta treeLinksIfn4)
	if (objd.descargar.trees && config.ifnVersions.includes('ifn4'))
		await cargarPiesIfn4(piris);

	// procesamiento árboles
	if (objd.descargar.trees) {	
		// preparación datos descarga
		// preparo los árboles a partir de las parcelas
		let arboles = [];
		for (let piri of piris) {
			for (let airi of Datos.parcelas[piri].arbs) {				
				const tree = Datos.arboles[airi];
				let apr = {};
				let arbol = {
					type: "Feature",
					properties: apr,
					//properties: JSON.parse(JSON.stringify(Datos.arboles[airi])), // deep copy
					geometry: {
						type: "Point",
						coordinates: [ tree.lng, tree.lat ]
					} 
				}
				// guardo
				arboles.push(arbol);
				// preparo propiedades
				//apr.treeId = uriToLiteral(uriToLiteral(airi, "deadTree-"), "tree-");
				apr.treeId = uriToLiteral(airi, "tree-");
				apr.treeIri = airi;
				apr.ifn = Datos.parcelas[piri].ifn;
				apr.plotId = uriToLiteral(piri, "plot-");
				apr.plotIri = piri;
				if (Datos.parcelas[piri].prov && Datos.provs[Datos.parcelas[piri].prov])
					apr.province = getLiteral(Datos.provs[Datos.parcelas[piri].prov].label);	
				if (tree.species) {
					apr.speciesId = uriToLiteral(tree.species);
					apr.speciesIri = tree.species;						
					if (Datos.taxones[tree.species])
						apr.scientificName = getLiteral(Datos.taxones[tree.species].scientificName);
				}
				apr.dbh1mm = tree.dbh1mm;
				apr.dbh2mm = tree.dbh2mm;
				apr.heightM = tree.heightM;				
				if (Datos.parcelas[piri].dataCapture)
					apr.dataCapture = getDate(Datos.parcelas[piri].dataCapture);
				// pies de los otros inventarios (dic-26: también del IFN4)
				for (const ifnev of config.ifnVersions) {
					const otro = tree['tree' + ifnev];
					if (otro) {
						apr['tree' + ifnev + 'Id'] = Array.isArray(otro)? otro.map(tiri => uriToLiteral(tiri, "tree-"))
							: uriToLiteral(otro, "tree-");
						apr['tree' + ifnev + 'Iri'] = otro;
					}
				}
			}
		}		
		// generación datos descarga
		if (arboles.length > 0)  {		
			let nfich = getLiteral(dict.treesFile);
			if (objd.format === 'GeoJSON') { // GeoJSON
				const geoJSON = {
					type: 'FeatureCollection',
					features: arboles
				};
				const output = {
					data: JSON.stringify(geoJSON, null, 2),
					nfich: nfich + ".json"
				};
				outputs.push(output);
			}
			else { // CSV o XLSX
				// fichero de árboles
				// CSV header
				//let header = [ "iri", "ifn", "plot", "province", "latWGS84", "lngWGS84", "dbh1mm", "dbh2mm", 
				//	"heightM", "species", "scientificName", "dataCapture", "treeifn2", "treeifn3"];
				let header = [ "treeId", "ifn", "plotId", "province", "latWGS84", "lngWGS84", "dbh1mm", "dbh2mm", 
					"heightM", "speciesId", "scientificName", "dataCapture", "treeifn2Id", "treeifn3Id", "treeifn4Id",
					"treeIri", "plotIri", "speciesIri", "treeifn2Iri", "treeifn3Iri", "treeifn4Iri" ];
				// Generate the CSV rows
				let rows = Object.values(arboles).map(feature => {
					return header.map(key => {
						let value = undefined;
						if (key === "latWGS84")
							value = feature.geometry.coordinates[1];
						else if (key === "lngWGS84")
							value = feature.geometry.coordinates[0];
						else
							value = feature.properties[key];
						// procesamiento cadenas para CSV
						if (CSV) {
							if (typeof value === 'string' || value instanceof String)
								value = '"' + value.replaceAll('"', '""') + '"';
						}
						// devuelvo
						return value;
					});
				});
				if (rows.length > 0) {
					if (CSV) {
						// Combine the header and rows into a single CSV string
						const output = {
							data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
							nfich: nfich + ".csv"
						};
						outputs.push(output);
					}
					else { // XLSX
						// Create a new worksheet
						const worksheet = workbook.addWorksheet(nfich);
						// añado los datos
						worksheet.addRow(header);
						rows.forEach(row => {
							worksheet.addRow(row.map(valorCelda));
						});
					}
				}
			}
			document.getElementById('treesDownloaded').classList.remove("d-none");
		}
		else
			document.getElementById('noTreesDownloaded').classList.remove("d-none");
		// actualizo mensajillos de info
		document.getElementById('downloadingTrees').classList.add("d-none");
	}
	
	// procesamiento regiones
	if (objd.descargar.regions) {
		document.getElementById('downloadingRegions').classList.remove("d-none");
		// deep copy de las regiones
		let regiones = JSON.parse(JSON.stringify(featprovs));
		// extraigo sólo las regiones del polígono
		regiones = regiones.filter((reg) => objd.regions.includes(reg.properties.iri));
		
		// ordeno
		regiones.sort((a, b) => a.properties.iri.localeCompare(b.properties.iri));
		//regiones = _.sortBy(regiones, function(reg){ return reg.properties.iri; });
		
		// reajuste
		for (const reg of regiones) {
			reg.properties.regionId = uriToLiteral(reg.properties.iri);
			reg.properties.regionIri = reg.properties.iri;
			delete reg.properties.iri;
			reg.properties.regionLabel = getLiteral(reg.properties.label);
			reg.properties.country = reg.properties.isPortuguese? getLiteral(dict.portugal) : getLiteral(dict.spain);
			// apaño para Portugal
			if (reg.properties.isPortuguese && reg.properties.infoSpecies) {
				reg.properties.ifn6 = {};
				reg.properties.ifn6.infoSpecies = reg.properties.infoSpecies;
				delete reg.properties.infoSpecies;
			}
			delete reg.properties.isPortuguese;
			delete reg.properties.mfeSourceDate;
			for (const ifn of ["ifn6", ...config.ifnVersions]) { // incluyo ifn6 (para Portugal)
				if (ifn !== "ifn6" && !objd.ifns.includes(ifn))
					delete reg.properties[ifn];
				else if (reg.properties[ifn]) {
					delete reg.properties[ifn].iri;
					delete reg.properties[ifn].nplots;
					delete reg.properties[ifn].ntrees;		
					if (reg.properties[ifn].infoSpecies) {
						reg.properties[ifn].infoSpecies = Array.isArray(reg.properties[ifn].infoSpecies)?
							reg.properties[ifn].infoSpecies : [reg.properties[ifn].infoSpecies];
						for (const is of reg.properties[ifn].infoSpecies) {
							// las existencias por especie ya no tienen IRI propia en forestexp (se identifican por región, inventario y especie)
							delete is.iri;
							// incluyo ifn
							is.ifn = ifn;
							// TODO: cuidado, algunas provincias tienen info de especies que no existen => preguntar a JM
							if (Datos.taxones[is.species])
								is.scientificName = getLiteral(Datos.taxones[is.species].scientificName);
							if (is.species) {
								is.speciesId = uriToLiteral(is.species);
								is.speciesIri = is.species;
								delete is.species
							}
							// ajuste claves para incluir medidas
							if (is.basalArea) {
								is.basalAreaM2 = is.basalArea;
								delete is.basalArea;
							}
							if (is.volumeWithBark) {
								is.volumeWithBarkM3 = is.volumeWithBark;
								delete is.volumeWithBark;
							}
							if (is.volumeWithoutBark) {
								is.volumeWithoutBarkM3 = is.volumeWithoutBark;
								delete is.volumeWithoutBark;
							}
						}
					}
				}
			}
		}
		// generación datos descarga
		let nfich = getLiteral(dict.regionsFile);
		if (objd.format === 'GeoJSON') { // GeoJSON
			const geoJSON = {
				type: 'FeatureCollection',
				features: regiones
			};
			const output = {
				data: JSON.stringify(geoJSON, null, 2),
				nfich: nfich + ".json"
			};
			outputs.push(output);
		}
		else { // CSV o XLSX
			// fichero de regiones
			// CSV header
			let header = [ "regionId", "regionLabel", "country", "wkt", "regionIri"];
			// Generate the CSV rows
			let rows = regiones.map(feature => {
				return header.map(key => {
					let value = undefined;
					if (key === "wkt") {
						value = stringify(feature.geometry);
						if (!CSV && value.length > 32760)
							value = getLiteral(dict.wktTooLongForExcel);
					}
					else
						value =  feature.properties[key];
					// procesamiento cadenas para CSV
					if (CSV) {
						if (typeof value === 'string' || value instanceof String)
							value = '"' + value.replaceAll('"', '""') + '"';
					}
					// devuelvo
					return value;
				});
			});
			// Combine the header and rows into a single CSV string
			if (CSV) {
				const output = {
					data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
					nfich: nfich + ".csv"
				};
				outputs.push(output);
			}
			else { // XLSX
				// Create a new worksheet
				const worksheet = workbook.addWorksheet(nfich);
				// añado los datos
				worksheet.addRow(header);
				rows.forEach(row => {
					worksheet.addRow(row.map(valorCelda));
				});
			}			
			// fichero de infoSpecies
			nfich = getLiteral(dict.inforegionsFile);
			// CSV header
			header = [ "ifn", "regionId", "regionLabel", "basalAreaM2", "numberTrees",  
				"volumeWithBarkM3", "volumeWithoutBarkM3", "speciesId", "scientificName",
				"regionIri",  "speciesIri" ];
			// Generate the CSV rows
			rows = regiones.flatMap(feature => {
				let infoSpecies = [];
				for (const ifn of ["ifn6", ...objd.ifns]) {
					if (feature.properties[ifn] && feature.properties[ifn].infoSpecies) 
						infoSpecies = infoSpecies.concat(feature.properties[ifn].infoSpecies);		
				}
				return infoSpecies.map(is => {
					return header.map(key => {
						let value = undefined;
						if (key === "regionId")
							value = feature.properties.regionId;
						else if (key === "regionIri")
							value = feature.properties.regionIri;
						else if (key === "regionLabel")
							value = feature.properties.regionLabel;
						else
							value = is[key];
						// procesamiento cadenas para CSV
						if (CSV) {
							if (typeof value === 'string' || value instanceof String)
								value = '"' + value.replaceAll('"', '""') + '"';
						}
						// devuelvo
						return value;
					});
				});
			});		
			if (rows.length > 0) {
				if (CSV) { // Combine the header and rows into a single CSV string
					const output = {
						data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
						nfich: nfich + ".csv"
					};
					outputs.push(output);
				}
				else { // XLSX
					// Create a new worksheet
					const worksheet = workbook.addWorksheet(nfich);
					// añado los datos
					worksheet.addRow(header);
					rows.forEach(row => {
						worksheet.addRow(row.map(valorCelda));
					});
				}
			}
		}
		// actualizo mensajillos de info
		document.getElementById('downloadingRegions').classList.add("d-none");
		document.getElementById('regionsDownloaded').classList.remove("d-none");
	}

	// procesamiento municipios (dic-26): los que cortan el polígono, con la geometría del nivel del zoom, y sus existencias
	// (totales y por especie) en los inventarios elegidos
	if (objd.descargar.munis && objd.ifns.length > 0) {
		document.getElementById('downloadingMunis').classList.remove("d-none");
		const munis = await municipiosEnPoligono(objd.geojsonpoly, objd.bounds, objd.zoomCelda);
		if (sesion.idTimeoutActualizar != 0)
			return;
		const TODAS = 'https://datos.iepnb.es/kos/sector-publico/medio-ambiente/ifnTop/taxon/Plantae';
		const medidas = ['numberTrees', 'basalAreaM2', 'volumeWithBarkM3', 'volumeWithoutBarkM3', 'annualIncrementM3'];
		const features = munis.map(({ muni, geom }) => {
			const props = { municipalityId: uriToLiteral(muni.iri, 'municipality'), municipalityIri: muni.iri, name: muni.name };
			if (muni.province && Datos.provs[muni.province])
				props.province = getLiteral(Datos.provs[muni.province].label);
			return { type: 'Feature', properties: props, geometry: geom };
		});
		const porIri = Object.fromEntries(features.map(f => [f.properties.municipalityIri, f]));
		const iris = Object.keys(porIri);
		for (const ifn of objd.ifns) {
			// totales
			const totales = await existenciasTotalesMunis(ifn);
			for (const iri of iris) {
				const t = totales[iri];
				if (t && t.forestAreaHa > 0) {
					const ex = { forestAreaHa: t.forestAreaHa };
					for (const k of medidas)
						if (t[k] !== undefined && !(ifn === 'ifn2' && k === 'annualIncrementM3'))
							ex[k] = t[k];
					ex.infoSpecies = [];
					porIri[iri].properties[ifn] = ex;
				}
			}
			// por especie, en lotes de 50 municipios
			const conDatos = iris.filter(iri => porIri[iri].properties[ifn]);
			for (let i = 0; i < conDatos.length; i += 50) {
				if (sesion.idTimeoutActualizar != 0)
					return;
				try {
					const datos = await Crafts.getData(config.craftsConfig.queryStockMunisSpecies, { ifn: ifn, municipalities: conDatos.slice(i, i + 50) }, false);
					for (const row of datos.results.bindings) {
						const ex = porIri[val(row, 'municipality')]?.properties[ifn];
						const sp = val(row, 'species');
						if (!ex || !sp)
							continue;
						const is = { speciesId: uriToLiteral(sp), speciesIri: sp };
						if (Datos.taxones[sp])
							is.scientificName = getLiteral(Datos.taxones[sp].scientificName);
						for (const k of [...medidas, 'speciesAreaHa']) { // dic-26: superficie de ocupación estimada de la especie
							const v = val(row, k);
							if (v !== undefined && !(ifn === 'ifn2' && k === 'annualIncrementM3'))
								is[k] = Number(v);
						}
						ex.infoSpecies.push(is);
					}
				} catch(err) {
					console.warn('No se pudieron obtener las existencias por especie de los municipios: ' + (err.mens ?? err));
				}
			}
		}
		if (features.length > 0) {
			let nfich = getLiteral(dict.municipalitiesFile);
			if (objd.format === 'GeoJSON') {
				outputs.push({ data: JSON.stringify({ type: 'FeatureCollection', features: features }, null, 2), nfich: nfich + ".json" });
			}
			else { // CSV o XLSX: municipios con su geometría en WKT, y existencias por inventario y especie (Plantae, el total)
				const celda = (value) => CSV && (typeof value === 'string' || value instanceof String)? '"' + value.replaceAll('"', '""') + '"' : value;
				const escribir = (nombre, header, rows) => {
					if (CSV)
						outputs.push({ data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'), nfich: nombre + ".csv" });
					else {
						const worksheet = workbook.addWorksheet(nombre);
						worksheet.addRow(header);
						rows.forEach(row => worksheet.addRow(row.map(valorCelda)));
					}
				};
				let header = [ "municipalityId", "name", "province", "wkt", "municipalityIri" ];
				escribir(nfich, header, features.map(f => header.map(key => {
					if (key !== 'wkt')
						return celda(f.properties[key]);
					const wkt = stringify(f.geometry);
					return CSV? celda(wkt) : (wkt.length > 32760? getLiteral(dict.wktTooLongForExcel) : wkt);
				})));
				header = [ "ifn", "municipalityId", "name", "speciesId", "scientificName", "forestAreaHa", "speciesAreaHa", ...medidas, "municipalityIri", "speciesIri" ];
				const rows = [];
				for (const f of features)
					for (const ifn of objd.ifns) {
						const ex = f.properties[ifn];
						if (!ex)
							continue;
						const fila = (is, total) => header.map(key => {
							if (key === 'ifn') return celda(ifn);
							if (key === 'municipalityId' || key === 'name' || key === 'municipalityIri') return celda(f.properties[key]);
							if (key === 'speciesId') return celda(total? 'Plantae' : is.speciesId);
							if (key === 'speciesIri') return celda(total? TODAS : is.speciesIri);
							if (key === 'scientificName') return celda(total? 'Plantae' : is.scientificName);
							if (key === 'forestAreaHa') return total? ex.forestAreaHa : undefined;
							if (key === 'speciesAreaHa') return total? undefined : is.speciesAreaHa;
							return total? ex[key] : is[key];
						});
						rows.push(fila(null, true));
						for (const is of ex.infoSpecies)
							rows.push(fila(is, false));
					}
				if (rows.length > 0)
					escribir(getLiteral(dict.infomunicipalitiesFile), header, rows);
			}
			document.getElementById('munisDownloaded').classList.remove("d-none");
		}
		else
			document.getElementById('noMunisDownloaded').classList.remove("d-none");
		document.getElementById('downloadingMunis').classList.add("d-none");
	}
	
	// procesamiento teselas
	if (objd.descargar.patches) {
		document.getElementById('downloadingPatches').classList.remove("d-none");
				
		// actualizo booleanos progreso
		sesion.infoParcelas.descargar = false; // para que no cuente las parcelas
		sesion.infoTeselas.descargar = true; // para que trate las teselas
		
		// mapa ligado a la edición del inventario y su capa en este zoom
		const mapaDesc = getMapaActivo(Sesion.estado.ifn);
		const capaDesc = getCapaMapa(mapaDesc, objd.zoomCelda);
		sesion.infoTeselas.mapa = mapaDesc;
		sesion.infoTeselas.capa = capaDesc? capaDesc.layer : null;
		const capaPortugal = getCapaMapa(config.mapaPortugal, objd.zoomCelda);
		sesion.infoTeselas.capas = { [mapaDesc]: sesion.infoTeselas.capa, [config.mapaPortugal]: capaPortugal? capaPortugal.layer : null };
		// geometría de la tesela en la capa descargada de su mapa (L0 y L1 comparten IRI, y L2 y L3)
		const geometriaTesela = t => t.geometries? (t.geometries[sesion.infoTeselas.capas[t.mapa]] || Object.values(t.geometries)[0]) : t.geometry;
		
		// inicializo array de promesas celdas para luego coordinar
		let dpcpromises = [];
		let objceldas = [];
		// trabajo celda a celda
		for (let x=objd.grid.cellW; x<=objd.grid.cellE; x++) {
			for (let y=objd.grid.cellS; y<=objd.grid.cellN; y++) {
				// preparo objeto de la celda
				const objcelda = {
					zoom: objd.zoomCelda,
					cellX: x,
					cellY: y,
					et: 'z' + objd.zoomCelda + '_x' + x + '_y' + y + '_' + mapaDesc,
					mapa: mapaDesc,
					idtimeout: 0  // predefino el id de timeout
				};
				// guardo objcelda
				objceldas.push(objcelda);
				// hago la petición para descubrir las teselas de la celda
				dpcpromises.push( discoverPatchesInCell(objcelda, sesion) );
			}
		}	
		// espero a que termine de extraer los datos de teselas
		await processPatches(0, objceldas, dpcpromises, sesion); // idtimeout: 0
		// si canceló, no hacemos más
		if (sesion.idTimeoutActualizar != 0)
			return;
		
		// obtengo iris de las teselas
		let turis = [];
		for (let x=objd.grid.cellW; x<=objd.grid.cellE; x++) {
			for (let y=objd.grid.cellS; y<=objd.grid.cellN; y++) {
				const et = 'z' + objd.zoomCelda + '_x' + x + '_y' + y + '_' + mapaDesc;
				turis = turis.concat(Datos.celdasTeselas[et] || []);
			}
		}
		// sin repetidas: una tesela que cae en varias celdas aparece en todas ellas
		turis = [...new Set(turis)];
								
		// uso turf para obtener las teselas que intersecan con el polígono
		//console.log("#teselas inicio: " + turis.length);
		turis = turis.filter((turi) => geometriaTesela(Datos.teselas[turi]) && booleanIntersects(geometriaTesela(Datos.teselas[turi]), objd.geojsonpoly));
		//console.log("#teselas fin: " + turis.length);		
				
		// ordeno
		turis = turis.sort();
		
		// preparo las teselas
		let teselas = [];
		for (let turi of turis) {
			let tesela = {
				type: "Feature",
				properties: JSON.parse(JSON.stringify(Datos.teselas[turi])), // deep copy
				geometry: geometriaTesela(Datos.teselas[turi])
			}
			tesela.properties.patchId = uriToLiteral(tesela.properties.iri);
			tesela.properties.patchIri = tesela.properties.iri;
			delete tesela.properties.iri;
			// elimino el geometry repetido
			delete tesela.properties.geometry;
			delete tesela.properties.geometries;
			// incluyo versión del mapa
			const portugal = tesela.properties.mapa === config.mapaPortugal || turi.startsWith(config.prefixes.pcos);
			tesela.properties.map = portugal? 'COS2018' : (tesela.properties.mapa || 'mfe50').toUpperCase();
			delete tesela.properties.mapa;			
			// ajuste suelo
			if (tesela.properties.soilUse) {
				tesela.properties.soilUse = Array.isArray(tesela.properties.soilUse)? tesela.properties.soilUse[0] : tesela.properties.soilUse;
				if (Datos.usos[tesela.properties.soilUse]) {
					tesela.properties.soilUseId = uriToLiteral(tesela.properties.soilUse);
					tesela.properties.soilUseLabel = getLiteral(Datos.usos[tesela.properties.soilUse].label);
					tesela.properties.soilUseIri = tesela.properties.soilUse;
				}
				delete tesela.properties.soilUse;
			}
			delete tesela.properties.infoSoil; // quito desglose de info de usos de suelos portugueses
			if (tesela.properties.infoSpecies) {
				// convierto a array si hace falta
				tesela.properties.infoSpecies = Array.isArray(tesela.properties.infoSpecies)?
					tesela.properties.infoSpecies : [tesela.properties.infoSpecies];
				for (let is of tesela.properties.infoSpecies) {
					// las especies de una tesela no tienen IRI propia en forestexp (se identifican por tesela y especie)
					delete is.iri;
					// TODO: cuidado, algunas teselas tienen info de especies que no existen => preguntar a JM
					if (Datos.taxones[is.species])
						is.scientificName = getLiteral(Datos.taxones[is.species].scientificName);
					if (is.species) {
						is.speciesId = uriToLiteral(is.species);
						is.speciesIri = is.species;
						delete is.species
					}
				}
			}
			if (tesela.properties.province && Datos.provs[tesela.properties.province])
				tesela.properties.province = getLiteral(Datos.provs[tesela.properties.province].label);
			if (tesela.properties.area)
				tesela.properties.areaHa = Number((tesela.properties.area/10000).toFixed(2));
			delete tesela.properties.area;
			delete tesela.properties.poly;
			//tesela.properties.layerIri = objd.zoomCelda < config.zCambioCapaTeselas? config.lowresPatchLayer : config.simplifiedPatchLayer;
			// capa (L0-L3) del mapa de la tesela
			tesela.properties.layerId = 'L' + (portugal? sesion.infoTeselas.capas[config.mapaPortugal] : sesion.infoTeselas.capa);
			// guardo
			teselas.push(tesela);
		}
		// generación datos descarga
		if (teselas.length > 0)  {		
			let nfich = getLiteral(dict.patchesFile);
			if (objd.format === 'GeoJSON') { // GeoJSON
				const geoJSON = {
					type: 'FeatureCollection',
					features: teselas
				};
				const output = {
					data: JSON.stringify(geoJSON, null, 2),
					nfich: nfich + ".json"
				};
				outputs.push(output);
			}
			else { // CSV o XLSX
				// fichero de teselas
				// CSV header
				let header = [ "patchId", "map", "layerId", "province", "west", "east", "north", "south", "areaHa",
					"soilUseId", "soilUseLabel", "canopyCoverTreesPercent", "wkt", "patchIri", "soilUseIri"];
				// Generate the CSV rows
				let rows = teselas.map(feature => {
					return header.map(key => {
						let value = undefined;
						if (key === "wkt") {
							value = stringify(feature.geometry);
							if (!CSV && value.length > 32760)
								value = getLiteral(dict.wktTooLongForExcel);
						}
						else
							value = feature.properties[key];
						// procesamiento cadenas para CSV
						if (CSV) {
							if (typeof value === 'string' || value instanceof String)
								value = '"' + value.replaceAll('"', '""') + '"';
						}
						// devuelvo
						return value;
					});
				});
				if (rows.length > 0) {
					if (CSV) { // Combine the header and rows into a single CSV string
						const output = {
							data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
							nfich: nfich + ".csv"
						};
						outputs.push(output);
					}
					else { // XLSX
						// Create a new worksheet
						const worksheet = workbook.addWorksheet(nfich);
						// añado los datos
						worksheet.addRow(header);
						rows.forEach(row => {
							worksheet.addRow(row.map(valorCelda));
						});
					}
				}			
				// fichero de infoSpecies
				nfich = getLiteral(dict.infopatchesFile);
				// CSV header
				header = [ "patchId", "speciesId", "scientificName", "percOccupation", "patchIri", "speciesIri" ];
				// Generate the CSV rows
				const filTeselas = teselas.filter((tes) => tes.properties.infoSpecies);
				rows = filTeselas.flatMap(feature => {
					return feature.properties.infoSpecies.map(is => {
						return header.map(key => {
							let value = undefined;
							if (key === "patchId")
								value = feature.properties.patchId;
							else if (key === "patchIri")
								value = feature.properties.patchIri;
							else
								value = is[key];
							// procesamiento cadenas para CSV
							if (CSV) {
								if (typeof value === 'string' || value instanceof String)
									value = '"' + value.replaceAll('"', '""') + '"';
							}
							// devuelvo
							return value;
						});
					});
				});
				if (rows.length > 0) {
					if (CSV) { // Combine the header and rows into a single CSV string
						const output = {
							data: [header.join(',')].concat(rows.map(row => row.map(valorCelda).join(','))).join('\n'),
							nfich: nfich + ".csv"
						};
						outputs.push(output);
					}
					else { // XLSX
						// Create a new worksheet
						const worksheet = workbook.addWorksheet(nfich);
						// añado los datos
						worksheet.addRow(header);
						rows.forEach(row => {
							worksheet.addRow(row.map(valorCelda));
						});
					}
				}
			}
			document.getElementById('patchesDownloaded').classList.remove("d-none");
		}
		else
			document.getElementById('noPatchesDownloaded').classList.remove("d-none");
		// actualizo mensajillos de info
		document.getElementById('downloadingPatches').classList.add("d-none");
	}
	
	// si canceló, no hacemos más
	if (sesion.idTimeoutActualizar != 0)
		return;
	
	// preparo la salida para XLSX a partir del workbook
	if (objd.format === 'XLSX') {
		const buffer = await workbook.xlsx.writeBuffer();
		outputs.push({
			data: buffer,
			nfich: getLiteral(dict.downloadFile) + ".xlsx"
		});
	}
	
	// si sólo hay un fichero, sin zip
	if (outputs.length == 1) {
		const out = outputs[0];
		const blob = new Blob([out.data], {type: "text/plain;charset=utf-8"});
		saveAs(blob, out.nfich);
	}
	else { // si hay varios ficheros preparo un zip
		const zip = new JSZip();
		for (const out of outputs) {
			const blob = new Blob([out.data], {type: "text/plain;charset=utf-8"});
			zip.file(out.nfich, blob);
		}
		const datoszip = await zip.generateAsync({type : "uint8array"});
		const blob = new Blob([datoszip], {type: "text/plain;charset=utf-8"});
		saveAs(blob, getLiteral(dict.downloadFile) + ".zip");
	}

	/*
	// hago las descargas
	for (let out of outputs) {
		const blob = new Blob([out.data], {type: "text/plain;charset=utf-8"});
		saveAs(blob, out.nfich);
	}*/
	// actualizo mensajillo de info
	document.getElementById('downloadSuccess').classList.remove("d-none");
	
	// escondo barra de progreso
	pintarBarraProgresoDescarga(false);
		
	// actualizo modal
	configurarModal( { static: true, vertcent: true}, 
		getLiteral(dict.downloadSuccess), null, footerDescargaDatosExito);
		
	// incluyo info GA
	setEventData('num_cells', sesion.infoParcelas.celdas);
	let urlsRed = sesion.infoTeselas.urlsRed.reduce((memo, num) => memo + num, 0);
	urlsRed += sesion.infoParcelas.urlsRed.reduce((memo, num) => memo + num, 0);
	setEventData('urls_network', urlsRed);
	let urlsCache = sesion.infoTeselas.urlsCache.reduce((memo, num) => memo + num, 0);
	urlsCache += sesion.infoParcelas.urlsCache.reduce((memo, num) => memo + num, 0);	
	setEventData('urls_cache', urlsCache);	
	// qué se ha descargado, de qué inventarios y cuántas parcelas (dic-26)
	setEventData('content_id', Object.keys(objd.descargar).filter(k => objd.descargar[k]).join(','));
	setEventData('ifn', objd.ifns.join(','));
	setEventData('num_plots', piris.length);
	setEventData('plots_filter', filtroParcelasActivo());
	// mando evento temporizado
	sendTimedEvent();
}

function pintarBarraProgresoDescarga(mostrar, sesion) {
	// variante sin JQuery para que vaya más rápida la actualización de la barra
	const mibarradiv = document.getElementById('mibarradescarga_div');
	if (mostrar) {
		let total = 0;
		let comp = 0;
		
		// teselas
		if (sesion.infoTeselas.descargar) {
			total += 100;
			const celdasmed = sesion.infoTeselas.celdasMediadas.reduce((memo, num) => memo + num, 0);
			//console.log("teselas celdas: " + sesion.infoTeselas.celdas  + " - celdasmed: " + celdasmed);			
			if (sesion.infoTeselas.teselasTotales == 0)
				comp += 100*celdasmed/sesion.infoTeselas.celdas;
			else {
				comp += (35*celdasmed/sesion.infoTeselas.celdas 
					+ 65*sesion.infoTeselas.teselasCompletadas/sesion.infoTeselas.teselasTotales); // de 0 a 100				
				//console.log("teselas: " + sesion.infoTeselas.teselasTotales + " - comp: " + sesion.infoTeselas.teselasCompletadas);
			}
		}
		
		// parcelas
		if (sesion.infoParcelas.descargar) {
			total += sesion.infoParcelas.iters * 100; // iters...
			comp += sesion.infoParcelas.iter * 100; // iter
			const clistas = sesion.infoParcelas.celdasCompletadas.reduce((memo, num) => memo + num, 0);
			comp += 100*clistas/sesion.infoParcelas.celdas;
			//console.log("parcelas celdas: " + sesion.infoParcelas.celdas  + " - clistas: " + clistas);	
			if (sesion.infoParcelas.modoArbol) {
				total += sesion.infoParcelas.iters * 40; // iters...
				comp += sesion.infoParcelas.iter * 40; // iter
				const carblistas = sesion.infoParcelas.celdasArbolesCompletadas.reduce((memo, num) => memo + num, 0);
				comp += 40*carblistas/sesion.infoParcelas.celdas;
				//console.log("árboles celdas: " + sesion.infoParcelas.celdas  + " - carblistas: " + carblistas);	
			}
		}
		//console.log("fin total: " + total + " - comp: " + comp);
		// calculo porc (hasta 99)
		const porc = total == 0? 0 : Math.floor( 99 * comp / total );
		// ajusto barra
		let mibarra = document.getElementById('mibarradescarga');
		mibarradiv.setAttribute('aria-valuenow', porc);
		mibarra.style.width = porc + '%';
		mibarra.innerHTML = porc + '%';
		// muestro la barra de progreso
		mibarradiv.classList.remove('d-none');		
	} 
	else // escondo la barra
		mibarradiv.classList.add('d-none');
}


// pies del IFN4 (treeifn4) de los pies de las parcelas del IFN2 y el IFN3 que tienen parcela del IFN4 (dic-26); se piden en lotes
// de 60 parcelas, con 4 peticiones a la vez, y cada parcela una sola vez por sesión (piesIfn4). Si falla, la descarga sigue sin ellos
async function cargarPiesIfn4(piris) {
	const pend = piris.filter(piri => {
		const p = Datos.parcelas[piri];
		return p && p.ifn !== 'ifn4' && p.plotifn4 && !p.piesIfn4 && p.arbs && p.arbs.length > 0;
	});
	const lote = 60, hilos = 4;
	const lotes = [];
	for (let i = 0; i < pend.length; i += lote)
		lotes.push(pend.slice(i, i + lote));
	try {
		for (let i = 0; i < lotes.length; i += hilos) {
			await Promise.all(lotes.slice(i, i + hilos).map(async plots => {
				const datos = await Crafts.getData(config.craftsConfig.queryTreeLinks, { plots: plots }, false);
				for (const row of datos.results.bindings) {
					const arbol = Datos.arboles[val(row, 'tree')];
					const t4 = val(row, 'treeIfn4');
					if (arbol && t4) {
						// puede haber varios pies del IFN4 para un pie del IFN3 (p. ej. uno que se partió): los guardo todos
						const prev = arbol.treeifn4;
						arbol.treeifn4 = !prev || prev === t4 ? t4 : [...new Set([...(Array.isArray(prev) ? prev : [prev]), t4])];
					}
				}
				for (const piri of plots)
					Datos.parcelas[piri].piesIfn4 = true;
			}));
		}
	} catch(err) {
		console.warn('No se pudieron obtener los pies del IFN4 de los pies del IFN2 y el IFN3: ' + err);
	}
}


// hay filtro de parcelas (seguimiento en IFNs o clase de parcela) en el mapa
function filtroParcelasActivo() {
	return inventariosSeguimiento().length > 0 || (Sesion.estado.plotClass && Sesion.estado.plotClass !== 'all');
}


// valor de una celda de CSV o XLSX (dic-26): un número que no es finito (NaN, p. ej. un pie sin altura) queda vacío, porque
// Excel da el libro por dañado; una lista (p. ej. varios pies del IFN2 para uno del IFN3) se une con «;»
function valorCelda(valor) {
	if (typeof valor === 'number' && !Number.isFinite(valor))
		return null;
	if (Array.isArray(valor))
		return valor.join(';');
	return valor;
}

export { prepararDescarga };
