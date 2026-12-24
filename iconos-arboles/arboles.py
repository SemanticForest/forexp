#!/usr/bin/env python3
"""
Iconos de árboles de Forest Explorer (dic-26): colección nueva, generada por código para que todos compartan estilo.

Estilo común (lienzo de 100 x 100, y hacia abajo):
  - Silueta de un solo color (relleno) con un contorno más oscuro del mismo tono, del mismo grosor en todos.
  - Suelo en y = 95 (la base del tronco), que es el punto de anclaje del marcador; altura útil de 5 a 95 y ancho de 6 a 94.
  - Bordes con tres tamaños de lóbulo (fino, medio, grande) y sin detalles interiores: lo que distingue a cada especie
    es la forma (porte, copa, tronco, ramas visibles), no el dibujo.
  - Cada icono es una geometría (unión de primitivas con shapely) que se cierra y suaviza igual para todos.

Uso: python3 arboles.py [salida]           (<nombre>.svg y <nombre>.png en verde, a 200 x 200; necesita shapely y rsvg-convert)
     python3 arboles.py --fe <carpeta>    (PNG de todas las variantes para src/app/images: normal, _des, _i y colores 5 a 9)
     python3 hoja_final.py [salida] muestra_iconos_arboles.png   (hoja de muestra; necesita Pillow)
"""
import math
import os
import random
import subprocess
import sys

from shapely import affinity
from shapely.geometry import Point, Polygon, MultiPolygon, box
from shapely.ops import unary_union

SUELO = 95
# tamaños de lóbulo
FINO, MEDIO, GRANDE = 3.2, 5.5, 8.0
# colores (verde de prueba): relleno y contorno
RELLENO, CONTORNO, OPACIDAD = '#388E3C', '#1B5E20', 0.92
GROSOR = 2.4


##############
# PRIMITIVAS
def elipse(cx, cy, rx, ry, rot=0):
	e = affinity.scale(Point(0, 0).buffer(1, quad_segs=48), rx, ry)
	if rot:
		e = affinity.rotate(e, rot, origin=(0, 0))
	return affinity.translate(e, cx, cy)


def circulo(cx, cy, r):
	return Point(cx, cy).buffer(r, quad_segs=32)


def _catmull(pts, n=12):
	"""curva suave que pasa por los puntos"""
	if len(pts) < 3:
		return [(pts[0][0] + (pts[-1][0] - pts[0][0]) * t / n, pts[0][1] + (pts[-1][1] - pts[0][1]) * t / n) for t in range(n + 1)]
	p = [pts[0]] + list(pts) + [pts[-1]]
	res = []
	for i in range(1, len(p) - 2):
		p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
		for k in range(n):
			t = k / n
			t2, t3 = t * t, t * t * t
			res.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2
				+ (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in (0, 1)))
	res.append(pts[-1])
	return res


def palo(pts, w0, w1, base_ancha=0):
	"""tronco o rama: línea suave por los puntos, con anchura de w0 (inicio) a w1 (final); base_ancha ensancha el pie"""
	c = _catmull(pts)
	# longitud acumulada
	L = [0]
	for a, b in zip(c, c[1:]):
		L.append(L[-1] + math.dist(a, b))
	izq, der = [], []
	for i, (x, y) in enumerate(c):
		a = c[max(0, i - 1)]
		b = c[min(len(c) - 1, i + 1)]
		dx, dy = b[0] - a[0], b[1] - a[1]
		n = math.hypot(dx, dy) or 1
		nx, ny = -dy / n, dx / n
		t = L[i] / L[-1]
		w = (w0 + (w1 - w0) * t) / 2
		if base_ancha:
			w += base_ancha * max(0, 1 - t * 6) ** 2 / 2
		izq.append((x + nx * w, y + ny * w))
		der.append((x - nx * w, y - ny * w))
	g = Polygon(izq + der[::-1]).buffer(0)
	# extremo redondeado arriba
	return unary_union([g, circulo(c[-1][0], c[-1][1], w1 / 2)])


def copa(cx, cy, rx, ry, lob=MEDIO, sem=1, irreg=0.12, rot=0, hueco=0.75):
	"""copa con el borde lobulado: núcleo elíptico y lóbulos circulares por el borde (de radio lob, con algo de azar)"""
	rnd = random.Random(sem)
	ax, ay = max(rx - lob, 0.5), max(ry - lob, 0.5)
	# reparto de lóbulos por longitud de arco
	m = 400
	pts = [(ax * math.cos(2 * math.pi * k / m), ay * math.sin(2 * math.pi * k / m)) for k in range(m)]
	per = sum(math.dist(pts[k], pts[(k + 1) % m]) for k in range(m))
	n = max(5, round(per / (lob * 1.45)))
	paso, acum, objetivo, k0 = per / n, 0, rnd.random() * per / n, 0
	partes = [elipse(0, 0, ax + lob * (1 - hueco), ay + lob * (1 - hueco))]
	for k in range(m):
		d = math.dist(pts[k], pts[(k + 1) % m])
		while acum + d >= objetivo and len(partes) <= n:
			x, y = pts[k]
			r = lob * (1 + irreg * (rnd.random() * 2 - 1))
			partes.append(circulo(x, y, r))
			objetivo += paso
		acum += d
	g = unary_union(partes)
	if rot:
		g = affinity.rotate(g, rot, origin=(0, 0))
	return affinity.translate(g, cx, cy)


def piso(cx, ytop, ybot, w, caida=2.0, dientes=FINO, sem=1, punta=0.0):
	"""piso de conífera: triángulo con la base dentada (dientes de tamaño fijo) y las puntas algo caídas"""
	rnd = random.Random(sem)
	n = max(2, round(2 * w / (dientes * 1.6)))
	base = []
	for k in range(n + 1):
		t = k / n
		x = cx - w + 2 * w * t
		# borde inferior: ligera curva (caída hacia las puntas) y dientes
		y = ybot + caida * (abs(2 * t - 1) ** 2)
		base.append((x, y))
	p = [(cx - punta, ytop)] + [(cx + punta, ytop)] if punta else [(cx, ytop)]
	pol = Polygon(p + base[::-1])
	dientes_g = [circulo(x, y - dientes * 0.35, dientes * (0.55 + 0.1 * rnd.random())) for (x, y) in base[1:-1]]
	return unary_union([pol] + dientes_g).buffer(0)


def triangulo(cx, ytop, ybot, w):
	return Polygon([(cx, ytop), (cx + w, ybot), (cx - w, ybot)])


def acabar(g, suavizado=0.9):
	"""cierre y suavizado comunes: redondea uniones y quita astillas"""
	g = g.buffer(suavizado, quad_segs=16).buffer(-suavizado, quad_segs=16)
	g = g.buffer(-0.4, quad_segs=16).buffer(0.4, quad_segs=16)
	# todo por encima del suelo
	g = g.intersection(box(0, 0, 100, SUELO))
	# sin huecos pequeños (sólo quedan los que dibujan algo: entre ramas y copa)
	def limpiar(p):
		return Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area >= 30])
	if isinstance(g, MultiPolygon):
		g = MultiPolygon([limpiar(p) for p in g.geoms if p.area > 4])
	else:
		g = limpiar(g)
	return g


#############
# ESPECIES
ICONOS = {}


def icono(nombre, etiqueta):
	def deco(f):
		ICONOS[nombre] = (etiqueta, f)
		return f
	return deco


# ---------- CONÍFERAS
@icono('conifera', 'Conífera (genérico)')
def _():
	pisos = [piso(50, 8, 36, 17, sem=1), piso(50, 22, 56, 25, sem=2), piso(50, 38, 78, 33, sem=3)]
	return unary_union(pisos + [palo([(50, SUELO), (50, 74)], 8, 7, base_ancha=4)])


@icono('abeto', 'Abies (abeto)')
def _():
	# cónico, pisos horizontales regulares, puntas rectas
	ps = []
	for i, (yt, yb, w) in enumerate([(5, 20, 8), (12, 31, 13), (21, 43, 18), (31, 56, 23), (42, 69, 28), (54, 81, 33)]):
		ps.append(piso(50, yt, yb, w, caida=-3, sem=10 + i))
	return unary_union(ps + [palo([(50, SUELO), (50, 74)], 7, 6, base_ancha=4)])


@icono('pinsapo', 'Abies pinsapo (pinsapo)')
def _():
	# cónico denso de punta roma, ramas rígidas: silueta continua de borde fino
	capas = [copa(50, y, rx, ry, FINO, sem=21 + i, irreg=0.2) for i, (y, rx, ry) in enumerate([(12, 8, 8), (24, 13, 9), (37, 18, 10), (51, 22, 11), (66, 26, 11)])]
	return unary_union(capas + [palo([(50, SUELO), (50, 74)], 8, 7, base_ancha=4)])


@icono('picea', 'Picea (pícea)')
def _():
	# aguja estrecha y alta, pisos caídos
	ps = []
	for i, (yt, yb, w) in enumerate([(3, 20, 6), (10, 32, 10), (20, 45, 14), (31, 58, 18), (43, 72, 22), (56, 84, 26)]):
		ps.append(piso(50, yt, yb, w, caida=4, sem=30 + i))
	return unary_union(ps + [palo([(50, SUELO), (50, 80)], 6, 5, base_ancha=4)])


@icono('douglas', 'Pseudotsuga (douglas)')
def _():
	# cónico algo irregular y abierto, punta redondeada
	ps = []
	# pisos anchos y caídos, de borde más blando
	for i, (yt, yb, w, dx) in enumerate([(5, 21, 8, 0), (15, 35, 14, 0), (27, 50, 21, 0), (40, 65, 27, 0), (54, 80, 33, 0)]):
		ps.append(piso(50 + dx, yt, yb, w, caida=7, dientes=MEDIO * 0.9, sem=40 + i))
	return unary_union(ps + [palo([(50, SUELO), (50, 76)], 7, 6, base_ancha=4)])


@icono('alerce', 'Larix (alerce)')
def _():
	# cónico abierto: pisos separados con el tronco visible entre ellos
	ps = []
	for i, (yt, yb, w) in enumerate([(5, 19, 7), (18, 32, 13), (32, 47, 20), (47, 62, 26), (62, 78, 32)]):
		ps.append(piso(50, yt, yb, w, caida=-2.5, sem=50 + i))
	return unary_union(ps + [palo([(50, SUELO), (50, 8)], 7, 2, base_ancha=4)])


@icono('cedro', 'Cedrus (cedro)')
def _():
	# pisos planos y anchos (mesetas) sobre un tronco recto
	ps = [
		copa(53, 13, 12, 7, FINO, sem=61, irreg=0.25),
		copa(43, 31, 27, 8, FINO, sem=62, irreg=0.25),
		copa(57, 49, 35, 9, FINO, sem=63, irreg=0.25),
		copa(47, 67, 40, 9, FINO, sem=64, irreg=0.25),
	]
	return unary_union(ps + [palo([(50, SUELO), (50, 14)], 9, 3, base_ancha=4)])


@icono('cipres', 'Cupressus (ciprés)')
def _():
	# columna estrecha en llama
	g = Polygon(_catmull([(50, 3), (55, 14), (60, 36), (61, 58), (58, 78), (50, 84), (42, 78), (39, 58), (40, 36), (45, 14), (50, 3)], 10))
	g = unary_union([g] + [copa(50, y, 10 - abs(y - 50) * 0.12, 6, FINO, sem=70 + i) for i, y in enumerate(range(14, 80, 10))])
	g = g.intersection(Polygon(_catmull([(50, 2), (57, 14), (63, 38), (64, 60), (60, 80), (50, 87), (40, 80), (36, 60), (37, 38), (43, 14), (50, 2)], 10)))
	return unary_union([g, palo([(50, SUELO), (50, 82)], 6, 5, base_ancha=3)])


@icono('sabina', 'Juniperus thurifera (sabina albar)')
def _():
	# copa densa ovoide-piramidal, irregular, tronco corto y grueso
	g = unary_union([
		copa(48, 54, 28, 22, FINO, sem=81, irreg=0.35),
		copa(53, 34, 19, 17, FINO, sem=82, irreg=0.35),
		copa(46, 18, 11, 12, FINO, sem=83, irreg=0.35),
		copa(68, 60, 10, 10, FINO, sem=84, irreg=0.35),
		copa(28, 64, 9, 9, FINO, sem=85, irreg=0.35),
	])
	return unary_union([g, palo([(50, SUELO), (49, 80), (52, 70)], 12, 9, base_ancha=6)])


@icono('enebro', 'Juniperus (enebro)')
def _():
	# arbolillo cónico y apelotonado, más bajo; tronco corto
	g = unary_union([
		copa(50, 52, 20, 30, FINO, sem=91, irreg=0.3),
		copa(50, 30, 10, 14, FINO, sem=92, irreg=0.3),
		copa(38, 66, 12, 14, FINO, sem=93, irreg=0.3),
		copa(62, 66, 12, 14, FINO, sem=94, irreg=0.3),
	])
	return unary_union([g, palo([(50, SUELO), (50, 78)], 8, 6, base_ancha=4)])


# pinos: copa en matas (lóbulo fino) sobre tronco largo
@icono('pino', 'Pinus (pino, genérico)')
def _():
	matas = [copa(50, 22, 22, 15, FINO, sem=101), copa(36, 40, 15, 10, FINO, sem=102), copa(64, 38, 16, 10, FINO, sem=103), copa(50, 10, 10, 7, FINO, sem=104)]
	ramas = [palo([(50, 56), (38, 42)], 4, 2), palo([(50, 52), (63, 40)], 4, 2)]
	return unary_union(matas + ramas + [palo([(50, SUELO), (50, 24)], 8, 4, base_ancha=4)])


@icono('psilv', 'Pinus sylvestris (pino silvestre)')
def _():
	# fuste largo y recto, copa alta, irregular y aplanada
	matas = [copa(48, 20, 25, 12, FINO, sem=111), copa(28, 31, 14, 8, FINO, sem=112), copa(70, 30, 14, 8, FINO, sem=113),
		copa(56, 11, 13, 7, FINO, sem=114)]
	ramas = [palo([(50, 44), (30, 31)], 4, 2), palo([(50, 40), (68, 30)], 4, 2)]
	return unary_union(matas + ramas + [palo([(51, SUELO), (50, 60), (49, 18)], 7, 4, base_ancha=4)])


@icono('pinaster', 'Pinus pinaster (pino pináster)')
def _():
	# copa ovoide de matas sueltas, alta, con ramas a la vista
	matas = [copa(50, 13, 14, 9, FINO, sem=121), copa(36, 29, 14, 9, FINO, sem=122), copa(63, 28, 15, 9, FINO, sem=123),
		copa(42, 45, 13, 8, FINO, sem=124), copa(62, 47, 12, 7, FINO, sem=125)]
	ramas = [palo([(50, 52), (36, 30)], 4, 2), palo([(50, 46), (63, 29)], 4, 2), palo([(50, 58), (43, 46)], 3, 2), palo([(50, 60), (62, 48)], 3, 2)]
	return unary_union(matas + ramas + [palo([(50, SUELO), (51, 62), (50, 14)], 8, 3, base_ancha=4)])


@icono('pcarrasco', 'Pinus halepensis (pino carrasco)')
def _():
	# tronco inclinado y algo tortuoso, copa abierta e irregular de matas separadas
	matas = [copa(58, 16, 17, 9, FINO, sem=131), copa(33, 30, 14, 8, FINO, sem=132), copa(72, 36, 13, 8, FINO, sem=133),
		copa(44, 46, 11, 7, FINO, sem=134)]
	ramas = [palo([(52, 60), (40, 44), (33, 31)], 4, 2), palo([(55, 48), (68, 37)], 3, 2), palo([(52, 60), (46, 47)], 3, 2)]
	return unary_union(matas + ramas + [palo([(47, SUELO), (50, 74), (54, 50), (57, 18)], 8, 3, base_ancha=4)])


@icono('plaricio', 'Pinus nigra (pino laricio)')
def _():
	# copa densa, ovoide-cónica, de borde fino
	matas = [copa(50, 10, 9, 7, FINO, sem=141), copa(43, 22, 13, 8, FINO, sem=142), copa(58, 27, 14, 8, FINO, sem=143),
		copa(40, 38, 15, 9, FINO, sem=144), copa(61, 44, 15, 9, FINO, sem=145), copa(45, 54, 17, 8, FINO, sem=146)]
	return unary_union(matas + [palo([(50, SUELO), (50, 14)], 8, 4, base_ancha=4)])


@icono('pinonero', 'Pinus pinea (pino piñonero)')
def _():
	# copa en parasol ancha y plana; tronco que se abre en ramas
	g = unary_union([copa(50, 26, 40, 14, FINO, sem=151, irreg=0.15), copa(50, 18, 28, 10, FINO, sem=152)])
	g = g.intersection(box(0, 0, 100, 37)).union(copa(50, 33, 38, 5, FINO, sem=153))
	ramas = [palo([(50, 62), (40, 48), (28, 34)], 6, 3), palo([(50, 62), (58, 48), (70, 34)], 6, 3), palo([(50, 56), (50, 34)], 4, 3)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (51, 70), (50, 60)], 9, 8, base_ancha=4)])


@icono('pradiata', 'Pinus radiata (pino insigne)')
def _():
	# fuste alto que se abre en dos guías inclinadas; copa densa en grandes masas arriba, irregular y de cima redondeada;
	# alguna rama baja larga y horizontal
	masas = [copa(40, 17, 20, 12, FINO, sem=161, irreg=0.3), copa(64, 22, 18, 12, FINO, sem=162, irreg=0.3),
		copa(26, 34, 15, 9, FINO, sem=163, irreg=0.3), copa(52, 34, 15, 9, FINO, sem=164, irreg=0.3), copa(80, 40, 11, 8, FINO, sem=165, irreg=0.3),
		copa(22, 54, 12, 7, FINO, sem=166, irreg=0.3)]
	ramas = [palo([(48, 66), (42, 44), (38, 20)], 7, 4), palo([(48, 66), (58, 44), (64, 24)], 6, 4), palo([(60, 46), (80, 40)], 4, 2),
		palo([(47, 70), (34, 60), (22, 54)], 4, 2)]
	return unary_union(masas + ramas + [palo([(50, SUELO), (49, 78), (48, 64)], 10, 8, base_ancha=6)])


@icono('pcanario', 'Pinus canariensis (pino canario)')
def _():
	# alto y estrecho, con matas escalonadas a lo largo del tronco
	matas = [copa(50, 12, 10, 8, FINO, sem=171, irreg=0.3), copa(41, 26, 12, 8, FINO, sem=172, irreg=0.3), copa(60, 37, 13, 8, FINO, sem=173, irreg=0.3),
		copa(40, 50, 14, 8, FINO, sem=174, irreg=0.3), copa(61, 61, 14, 8, FINO, sem=175, irreg=0.3), copa(42, 72, 12, 7, FINO, sem=176, irreg=0.3)]
	return unary_union(matas + [palo([(50, SUELO), (50, 12)], 7, 3, base_ancha=4)])


@icono('pnegro', 'Pinus uncinata (pino negro)')
def _():
	# porte de ejemplar viejo: tronco grueso, algo curvado; ramas largas y abiertas con matas densas;
	# copa irregular y ancha, de cima redondeada (no columnar)
	matas = [copa(50, 13, 16, 9, FINO, sem=181, irreg=0.3), copa(28, 28, 15, 8, FINO, sem=182, irreg=0.3), copa(70, 26, 16, 9, FINO, sem=183, irreg=0.3),
		copa(50, 30, 12, 8, FINO, sem=188, irreg=0.3), copa(80, 46, 10, 7, FINO, sem=184, irreg=0.3), copa(26, 48, 13, 8, FINO, sem=185, irreg=0.3),
		copa(60, 48, 12, 7, FINO, sem=186, irreg=0.3), copa(40, 62, 11, 6, FINO, sem=187, irreg=0.3)]
	ramas = [palo([(52, 64), (40, 46), (28, 30)], 5, 2), palo([(53, 58), (66, 42), (80, 46)], 5, 2), palo([(52, 50), (68, 28)], 5, 2),
		palo([(52, 70), (38, 56), (26, 48)], 4, 2), palo([(51, 72), (42, 62)], 4, 2)]
	return unary_union(matas + ramas + [palo([(53, SUELO), (54, 86), (55, 76), (53, 60), (51, 16)], 12, 4, base_ancha=7)])


# ---------- FRONDOSAS
@icono('frondosa', 'Frondosa (genérico; también el árbol sin especie)')
def _():
	return unary_union([copa(50, 38, 30, 30, MEDIO, sem=201), palo([(50, SUELO), (50, 60)], 9, 7, base_ancha=5)])


@icono('encina', 'Quercus ilex (encina)')
def _():
	# copa redondeada, ancha y densa, de lóbulo fino; tronco corto que se abre
	g = unary_union([copa(50, 42, 40, 24, FINO, sem=211, irreg=0.2), copa(38, 30, 20, 16, FINO, sem=212), copa(62, 30, 20, 16, FINO, sem=213)])
	ramas = [palo([(50, 80), (40, 62)], 7, 5), palo([(50, 80), (61, 62)], 7, 5)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 78)], 11, 9, base_ancha=6)])


@icono('alcornoque', 'Quercus suber (alcornoque)')
def _():
	# copa abierta y ancha en varias masas; tronco grueso que se abre bajo en dos brazos
	g = unary_union([copa(32, 36, 24, 18, FINO, sem=221, irreg=0.2), copa(68, 32, 24, 18, FINO, sem=222, irreg=0.2), copa(50, 24, 18, 14, FINO, sem=223)])
	ramas = [palo([(49, 76), (38, 58), (30, 46)], 10, 6), palo([(51, 76), (62, 58), (70, 44)], 10, 6)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 74)], 15, 12, base_ancha=6)])


@icono('rebollo', 'Quercus pyrenaica (rebollo)')
def _():
	# copa oval irregular, más alta que ancha, de lóbulo medio; tronco esbelto
	g = unary_union([copa(46, 22, 18, 16, MEDIO, sem=231, irreg=0.25), copa(36, 46, 16, 16, MEDIO, sem=232, irreg=0.25),
		copa(62, 38, 17, 19, MEDIO, sem=233, irreg=0.25), copa(54, 58, 12, 8, MEDIO, sem=234)])
	ramas = [palo([(50, 70), (40, 48)], 5, 3), palo([(50, 66), (60, 42)], 5, 3)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 66)], 8, 6, base_ancha=5)])


@icono('roble', 'Quercus (roble)')
def _():
	# roble clásico: copa ancha en grandes masas, tronco robusto con ramas abiertas
	g = unary_union([copa(28, 40, 20, 16, MEDIO, sem=241), copa(72, 38, 20, 17, MEDIO, sem=242), copa(50, 22, 24, 17, MEDIO, sem=243),
		copa(50, 44, 20, 14, MEDIO, sem=244)])
	ramas = [palo([(50, 74), (38, 58), (28, 46)], 8, 4), palo([(50, 72), (63, 56), (72, 44)], 8, 4), palo([(50, 70), (50, 40)], 7, 4)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 70)], 13, 10, base_ancha=6)])


@icono('quejigo', 'Quercus faginea (quejigo)')
def _():
	# copa redondeada media, algo irregular
	g = unary_union([copa(50, 38, 32, 24, MEDIO, sem=251, irreg=0.2), copa(40, 22, 16, 12, MEDIO, sem=252), copa(62, 26, 14, 12, MEDIO, sem=253)])
	ramas = [palo([(50, 72), (42, 56)], 6, 4), palo([(50, 70), (59, 54)], 6, 4)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 68)], 10, 8, base_ancha=5)])


@icono('haya', 'Fagus (haya)')
def _():
	# copa amplia, muy densa y de contorno suave, en capas horizontales anchas (las ramas del haya se extienden
	# en pisos) que bajan casi hasta el suelo; tronco corto, liso y ancho en la base
	g = unary_union([copa(50, 22, 24, 16, GRANDE, sem=261, irreg=0.1, hueco=0.85),
		copa(50, 42, 38, 15, GRANDE, sem=262, irreg=0.1, hueco=0.85),
		copa(50, 62, 41, 11, GRANDE, sem=263, irreg=0.1, hueco=0.85)])
	return unary_union([g, palo([(50, SUELO), (50, 70)], 12, 10, base_ancha=8)])


@icono('castano', 'Castanea (castaño)')
def _():
	# copa ancha y redondeada de lóbulo grande; tronco muy grueso y corto
	g = unary_union([copa(50, 38, 42, 28, GRANDE, sem=271, irreg=0.15)])
	ramas = [palo([(50, 78), (36, 60)], 10, 6), palo([(50, 78), (64, 60)], 10, 6)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 74)], 17, 14, base_ancha=6)])


@icono('eucalipto', 'Eucalyptus (eucalipto)')
def _():
	# fuste alto y fino, copa rala de masas alargadas colgantes
	matas = [copa(52, 12, 11, 9, MEDIO, sem=281), copa(36, 26, 9, 11, MEDIO, sem=282), copa(66, 30, 10, 12, MEDIO, sem=283),
		copa(42, 44, 8, 10, MEDIO, sem=284)]
	ramas = [palo([(50, 50), (37, 28)], 4, 2), palo([(51, 44), (65, 31)], 4, 2), palo([(50, 58), (43, 45)], 3, 2)]
	return unary_union(matas + ramas + [palo([(50, SUELO), (51, 50), (52, 12)], 7, 3, base_ancha=4)])


@icono('abedul', 'Betula (abedul)')
def _():
	# copa estrecha y oval, ligera; tronco esbelto
	g = unary_union([copa(50, 36, 21, 31, MEDIO, sem=291, irreg=0.2)])
	return unary_union([g, palo([(50, SUELO), (50, 50)], 6, 4, base_ancha=4)])


@icono('aliso', 'Alnus (aliso)')
def _():
	# copa cónico-oval (piramidal)
	g = unary_union([copa(50, 46, 26, 24, MEDIO, sem=301), copa(50, 24, 17, 16, MEDIO, sem=302), copa(50, 9, 8, 6, MEDIO, sem=303)])
	return unary_union([g, palo([(50, SUELO), (50, 62)], 8, 6, base_ancha=5)])


@icono('chopo', 'Populus (chopo)')
def _():
	# columnar, alto y estrecho
	g = unary_union([copa(50, 42, 17, 38, MEDIO, sem=311, irreg=0.2)])
	return unary_union([g, palo([(50, SUELO), (50, 70)], 8, 6, base_ancha=5)])


@icono('sauce', 'Salix (sauce)')
def _():
	# copa redondeada con el borde inferior colgante; varios pies
	rnd = random.Random(323)
	flecos = [elipse(x, 46 - abs(x - 50) * 0.1 + rnd.uniform(-2, 2), 4.0, 16 - abs(x - 50) * 0.12) for x in range(18, 84, 6) if abs(x - 50) > 6]
	g = unary_union([copa(50, 30, 34, 22, MEDIO, sem=321, irreg=0.2)] + flecos)
	pies = [palo([(50, SUELO), (50, 50)], 10, 8, base_ancha=5)]
	return unary_union([g] + pies)


@icono('fresno', 'Fraxinus (fresno)')
def _():
	# copa abierta en varias masas separadas, ramas visibles
	g = [copa(50, 18, 18, 13, MEDIO, sem=331), copa(28, 34, 15, 12, MEDIO, sem=332), copa(72, 34, 15, 12, MEDIO, sem=333),
		copa(50, 42, 14, 10, MEDIO, sem=334)]
	ramas = [palo([(50, 66), (30, 36)], 6, 3), palo([(50, 64), (70, 36)], 6, 3), palo([(50, 66), (50, 20)], 6, 3)]
	return unary_union(g + ramas + [palo([(50, SUELO), (50, 64)], 9, 7, base_ancha=5)])


@icono('olivo', 'Olea (olivo, acebuche)')
def _():
	# un solo tronco grueso, corto y retorcido que se abre en brazos; copa baja, ancha e irregular en masas
	g = [copa(30, 32, 22, 14, MEDIO, sem=341, irreg=0.25), copa(68, 28, 24, 15, MEDIO, sem=342, irreg=0.25), copa(48, 18, 16, 11, MEDIO, sem=343)]
	brazos = [palo([(48, 74), (40, 60), (30, 42)], 9, 5), palo([(51, 72), (60, 58), (66, 40)], 9, 5), palo([(50, 70), (49, 26)], 6, 4)]
	return unary_union(g + brazos + [palo([(50, SUELO), (50, 89), (48, 83), (52, 76), (50, 70)], 16, 12, base_ancha=6)])


@icono('madrono', 'Arbutus (madroño)')
def _():
	# arbolillo de copa redondeada; tronco corto que se abre pronto en ramas
	g = unary_union([copa(50, 44, 32, 24, MEDIO, sem=351, irreg=0.2)])
	ramas = [palo([(50, 80), (40, 62)], 5, 3), palo([(50, 80), (60, 62)], 5, 3)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 78)], 8, 6, base_ancha=5)])


@icono('brezo', 'Erica (brezo arbóreo)')
def _():
	# arbolillo de penachos hacia arriba; tronco corto que se ramifica en abanico
	pen = [copa(34, 40, 11, 20, FINO, sem=361, rot=-12), copa(50, 30, 12, 24, FINO, sem=362), copa(66, 40, 11, 20, FINO, sem=363, rot=12),
		copa(50, 56, 22, 14, FINO, sem=364)]
	ramas = [palo([(50, 80), (38, 60)], 5, 3), palo([(50, 80), (50, 58)], 5, 3), palo([(50, 80), (62, 60)], 5, 3)]
	return unary_union(pen + ramas + [palo([(50, SUELO), (50, 78)], 7, 6, base_ancha=4)])


@icono('laurel', 'Lauráceas y laurisilva (laurel, viñátigo, faya)')
def _():
	# copa densa, oval y erguida; tronco corto
	g = unary_union([copa(50, 38, 27, 32, MEDIO, sem=371, irreg=0.15)])
	return unary_union([g, palo([(50, SUELO), (50, 68)], 9, 7, base_ancha=5)])


@icono('avellano', 'Corylus (avellano)')
def _():
	# mata en cúpula: tronco muy corto que se abre enseguida en varias varas
	g = unary_union([copa(50, 40, 34, 26, MEDIO, sem=381, irreg=0.2)])
	varas = [palo([(50, 84), (32, 56)], 4, 3), palo([(50, 84), (44, 56)], 4, 3), palo([(50, 84), (56, 56)], 4, 3), palo([(50, 84), (68, 56)], 4, 3)]
	return unary_union([g] + varas + [palo([(50, SUELO), (50, 82)], 9, 8, base_ancha=5)])


@icono('acebo', 'Ilex (acebo)')
def _():
	# cónico-oval denso, apuntado, de borde fino
	g = unary_union([copa(50, 52, 26, 26, FINO, sem=391), copa(50, 30, 18, 18, FINO, sem=392), copa(50, 13, 9, 9, FINO, sem=393)])
	return unary_union([g, palo([(50, SUELO), (50, 74)], 8, 6, base_ancha=5)])


@icono('arce', 'Acer (arce)')
def _():
	# copa redonda y simétrica, ancha
	g = unary_union([copa(50, 38, 36, 30, MEDIO, sem=401, irreg=0.1)])
	return unary_union([g, palo([(50, SUELO), (50, 64)], 9, 7, base_ancha=5)])


@icono('olmo', 'Ulmus (olmo)')
def _():
	# porte en jarrón: ramas en V que se abren a una copa ancha arriba
	g = unary_union([copa(30, 26, 20, 16, MEDIO, sem=411), copa(70, 26, 20, 16, MEDIO, sem=412), copa(50, 16, 20, 12, MEDIO, sem=413)])
	ramas = [palo([(50, 66), (40, 46), (30, 30)], 7, 4), palo([(50, 66), (60, 46), (70, 30)], 7, 4), palo([(50, 64), (50, 24)], 6, 4)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 64)], 10, 8, base_ancha=5)])


@icono('platano', 'Platanus (plátano)')
def _():
	# copa grande y ancha de masas redondas (lóbulo grande), fuste alto
	g = unary_union([copa(34, 32, 24, 20, GRANDE, sem=421), copa(66, 30, 24, 20, GRANDE, sem=422), copa(50, 20, 22, 16, GRANDE, sem=423)])
	return unary_union([g, palo([(50, SUELO), (50, 50)], 10, 8, base_ancha=5)])


@icono('tilo', 'Tilia (tilo)')
def _():
	# copa ovoide alta, ancha en la base y redondeada arriba (acorazonada)
	g = unary_union([copa(50, 44, 32, 24, MEDIO, sem=431), copa(50, 24, 24, 20, MEDIO, sem=432)])
	return unary_union([g, palo([(50, SUELO), (50, 66)], 9, 7, base_ancha=5)])


@icono('acacia', 'Leguminosas (acacia, robinia)')
def _():
	# copa irregular y abierta de masas pequeñas, ramas a la vista
	g = [copa(50, 16, 16, 9, FINO, sem=441), copa(28, 30, 15, 9, FINO, sem=442), copa(72, 28, 15, 9, FINO, sem=443),
		copa(40, 44, 12, 8, FINO, sem=444), copa(64, 44, 12, 7, FINO, sem=445)]
	ramas = [palo([(50, 64), (30, 32)], 5, 2), palo([(50, 62), (70, 30)], 5, 2), palo([(50, 64), (50, 18)], 5, 2)]
	return unary_union(g + ramas + [palo([(50, SUELO), (50, 62)], 8, 6, base_ancha=5)])


@icono('algarrobo', 'Ceratonia (algarrobo)')
def _():
	# cúpula ancha, baja y densa; tronco corto y grueso
	g = unary_union([copa(50, 46, 42, 24, MEDIO, sem=451, irreg=0.15)])
	g = g.intersection(box(0, 0, 100, 66)).union(copa(50, 62, 38, 6, MEDIO, sem=452))
	return unary_union([g, palo([(50, SUELO), (50, 66)], 14, 11, base_ancha=6)])


@icono('nogal', 'Juglans (nogal)')
def _():
	# copa muy ancha y redondeada, abierta, sobre tronco corto
	g = unary_union([copa(50, 34, 42, 22, MEDIO, sem=461), copa(50, 20, 26, 14, MEDIO, sem=462)])
	ramas = [palo([(50, 70), (34, 48)], 7, 4), palo([(50, 70), (66, 48)], 7, 4)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 66)], 12, 10, base_ancha=6)])


@icono('manzano', 'Rosáceas (cerezo, serbal, espino, manzano)')
def _():
	# arbolillo de copa redondeada y algo ancha, tronco corto
	g = unary_union([copa(50, 46, 34, 24, MEDIO, sem=471, irreg=0.2)])
	ramas = [palo([(50, 76), (40, 62)], 6, 4), palo([(50, 76), (60, 62)], 6, 4)]
	return unary_union([g] + ramas + [palo([(50, SUELO), (50, 74)], 9, 7, base_ancha=5)])


@icono('taraje', 'Tamarix (taraje)')
def _():
	# arbolillo de penachos plumosos; tronco corto que se ramifica
	pen = [copa(32, 42, 15, 18, FINO, sem=481, irreg=0.3), copa(50, 30, 16, 22, FINO, sem=482, irreg=0.3), copa(68, 40, 15, 18, FINO, sem=483, irreg=0.3)]
	ramas = [palo([(50, 78), (34, 54)], 5, 3), palo([(50, 78), (50, 48)], 5, 3), palo([(50, 78), (66, 54)], 5, 3)]
	return unary_union(pen + ramas + [palo([(50, SUELO), (50, 76)], 8, 6, base_ancha=4)])


@icono('palmera', 'Palmeras (Phoenix)')
def _():
	# estípite alto; corona de hojas arqueadas
	hojas = []
	cx, cy = 50, 26
	for ang, lon, caida in [(-95, 20, 2), (-60, 28, 8), (-120, 28, 8), (-30, 34, 16), (-150, 34, 16), (-5, 34, 26), (-175, 34, 26), (-75, 24, 4), (-105, 24, 4)]:
		a = math.radians(ang)
		pts = []
		for k in range(6):
			t = k / 5
			pts.append((cx + lon * t * math.cos(a), cy + lon * t * math.sin(a) + caida * t * t))
		hojas.append(palo(pts, 8, 1.2))
	return unary_union(hojas + [circulo(cx, cy, 5.5), palo([(52, SUELO), (50, 60), (50, 28)], 8, 7, base_ancha=3)])


#################
# SALIDA
def a_svg(g, relleno=RELLENO, contorno=CONTORNO, grosor=GROSOR, opacidad=OPACIDAD):
	polys = list(g.geoms) if isinstance(g, MultiPolygon) else [g]
	d = []
	for p in polys:
		for anillo in [p.exterior] + list(p.interiors):
			cs = list(anillo.coords)
			d.append('M' + ' L'.join(f'{x:.2f},{y:.2f}' for x, y in cs[:-1]) + ' Z')
	return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">'
		f'<path d="{" ".join(d)}" fill="{relleno}" fill-opacity="{opacidad}" fill-rule="evenodd" stroke="{contorno}" '
		f'stroke-width="{grosor}" stroke-linejoin="round"/></svg>\n')


# variantes para Forest Explorer (mismos colores que la colección anterior, de config.colores):
#   ''      normal: relleno colores[0][7] y contorno colores[0][9] (verde)
#   '_des'  deshabilitado (árbol fuera del filtro de taxón): relleno casi blanco y contorno verde
#   '_i'    blanco (sin uso ahora en icons.js; se mantiene por compatibilidad)
#   5 a 9   colores de los taxones filtrados (config.coltxinds): relleno colores[i][6] y contorno colores[i][8]
VARIANTES = {
	'': ('#388E3C', '#1B5E20', 0.92, 1),
	'_des': ('#E8F5E9', '#1B5E20', 0.6, 0.9),
	'_i': ('#E8F6EA', '#1B5E20', 0.55, 0.9),
	'5': ('#B73E64', '#752C41', 0.92, 1),	# frambuesa
	'6': ('#924EAE', '#5E356F', 0.92, 1),	# violeta
	'7': ('#4B69C6', '#32457E', 0.92, 1),	# añil
	'8': ('#108177', '#18544D', 0.92, 1),	# verde azulado
	'9': ('#8A6851', '#594436', 0.92, 1),	# marrón
}


def a_svg_variante(g, var):
	relleno, contorno, op, opc = VARIANTES[var]
	return a_svg(g, relleno, contorno, GROSOR, op).replace('stroke-linejoin', f'stroke-opacity="{opc}" stroke-linejoin')


def main():
	if len(sys.argv) > 1 and sys.argv[1] == '--fe':
		# PNG de todas las variantes para src/app/images de Forest Explorer (200 x 200; el mapa los muestra a 80 px)
		salida = sys.argv[2]
		os.makedirs(salida, exist_ok=True)
		tmp = os.path.join(salida, '_tmp.svg')
		for nombre, (_, f) in ICONOS.items():
			g = acabar(f())
			for var in VARIANTES:
				with open(tmp, 'w') as fh:
					fh.write(a_svg_variante(g, var))
				subprocess.run(['rsvg-convert', '-w', '200', '-h', '200', tmp, '-o', os.path.join(salida, f'{nombre}{var}.png')], check=True)
		os.remove(tmp)
		print(f'{len(ICONOS)} iconos x {len(VARIANTES)} variantes en {salida}')
		return
	salida = sys.argv[1] if len(sys.argv) > 1 else 'salida'
	os.makedirs(salida, exist_ok=True)
	for nombre, (etiqueta, f) in ICONOS.items():
		g = acabar(f())
		minx, miny, maxx, maxy = g.bounds
		aviso = '' if (minx >= 3 and maxx <= 97 and miny >= 2) else '  ¡FUERA DE MÁRGENES!'
		print(f'{nombre:11} {etiqueta:48} x {minx:5.1f}-{maxx:5.1f}  y {miny:5.1f}-{maxy:5.1f}  partes {len(g.geoms) if isinstance(g, MultiPolygon) else 1}{aviso}')
		svg = os.path.join(salida, nombre + '.svg')
		with open(svg, 'w') as fh:
			fh.write(a_svg(g))
		subprocess.run(['rsvg-convert', '-w', '200', '-h', '200', svg, '-o', os.path.join(salida, nombre + '.png')], check=True)


if __name__ == '__main__':
	main()
