import sys, os, textwrap
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, '.')
import arboles
d, out = sys.argv[1], sys.argv[2]
nombres = list(arboles.ICONOS)
cols, W = 7, 150
H = W + 34
fil = (len(nombres) + cols - 1) // cols
f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 11)
fb = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 12)
ft = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 16)
por = cols * W // 44
nf = (len(nombres) + por - 1) // por
hoja = Image.new('RGB', (cols * W, 40 + fil * H + 30 + 2 * (nf * 46 + 10)), (255, 255, 255))
dr = ImageDraw.Draw(hoja)
dr.text((8, 10), 'Forest Explorer · iconos de árboles (prueba en verde, dic-26)', fill=(0, 0, 0), font=ft)
for k, n in enumerate(nombres):
    x, y = (k % cols) * W, 40 + (k // cols) * H
    dr.rectangle([x + 4, y, x + W - 4, y + W - 30], fill=(241, 240, 233))
    im = Image.open(os.path.join(d, n + '.png')).convert('RGBA').resize((W - 38, W - 38), Image.LANCZOS)
    hoja.paste(im, (x + 19, y + 2), im)
    dr.text((x + 6, y + W - 26), n, fill=(0, 0, 0), font=fb)
    for i, linea in enumerate(textwrap.wrap(arboles.ICONOS[n][0], 24)[:3]):
        dr.text((x + 6, y + W - 11 + i * 13), linea, fill=(70, 70, 70), font=f)
y0 = 40 + fil * H + 4
dr.text((8, y0), 'A tamaño de mapa (40 px), sobre fondo claro y oscuro:', fill=(0, 0, 0), font=fb)
y0 += 22
for fila, fondo in enumerate([(236, 233, 224), (62, 74, 52)]):
    for k, n in enumerate(nombres):
        yy = y0 + fila * (nf * 46 + 8) + (k // por) * 46
        if k % por == 0:
            dr.rectangle([0, yy, cols * W, yy + 46], fill=fondo)
        im = Image.open(os.path.join(d, n + '.png')).convert('RGBA').resize((40, 40), Image.LANCZOS)
        hoja.paste(im, (6 + (k % por) * 44, yy + 3), im)
hoja.save(out)
print(hoja.size)
