#!/usr/bin/env python3
"""Genera los iconos de árbol de un color de taxón (src/app/images/<icono><índice>.png) recoloreando los verdes
(src/app/images/<icono>.png, paleta 0 de config.colores).

Cada píxel se lleva por su luminancia a la paleta de destino: los tonos 2, 4, 6, 8 y 10 del verde se corresponden con
los tonos 1, 3, 5, 7 y 9 de la paleta (un tono más claro, como los iconos que había), interpolando entre ellos; se
conserva el alfa. Las paletas se leen de src/app/data/config.example.json.

Uso (desde la raíz del repositorio): python3 scripts/recolorear-iconos.py 5 6 8
Necesita numpy y Pillow.
"""
import re, sys
from pathlib import Path
import numpy as np
from PIL import Image

RAIZ = Path(__file__).resolve().parent.parent
IMAGES = RAIZ / 'src' / 'app' / 'images'
CONFIG = RAIZ / 'src' / 'app' / 'data' / 'config.example.json'


def paletas():
	texto = CONFIG.read_text(encoding='utf-8')
	bloque = texto[texto.index('"colores"'):]
	bloque = bloque[:bloque.index('\n\t],')]
	return [re.findall(r"#[0-9A-Fa-f]{6}", fila) for fila in re.findall(r"\[('#[^\]]*)\]", bloque)]


def rgb(h):
	return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)


def lum(c):
	return 0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]


def recolorear(src, dst, verde, paleta, anclas=(1, 3, 5, 7, 9), desplaz=1):
	a = np.array(Image.open(src).convert('RGBA')).astype(float)
	L = lum(a[..., :3])
	lb = np.array([lum(rgb(verde[i])) for i in anclas])
	tc = np.array([rgb(paleta[i - desplaz]) for i in anclas])
	orden = np.argsort(lb)
	out = np.stack([np.interp(L, lb[orden], tc[orden][:, k]) for k in range(3)], -1)
	Image.fromarray(np.concatenate([out, a[..., 3:]], -1).clip(0, 255).astype(np.uint8), 'RGBA').save(dst)


def main():
	if len(sys.argv) < 2:
		sys.exit(__doc__)
	ps = paletas()
	# los iconos verdes son los que tienen variantes de color (<icono>9.png)
	bases = sorted(f.name[:-5] for f in IMAGES.glob('*9.png') if (IMAGES / (f.name[:-5] + '.png')).exists())
	for ind in map(int, sys.argv[1:]):
		for b in bases:
			recolorear(IMAGES / f'{b}.png', IMAGES / f'{b}{ind}.png', ps[0], ps[ind])
		print(f'color {ind}: {len(bases)} iconos')


if __name__ == '__main__':
	main()
