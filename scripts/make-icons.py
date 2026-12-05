# scripts/make-icons.py
# Gera os PNG dos ícones (192, 512, maskable 512, apple-touch 180) a partir dos SVG em icons/.
# Uso: python scripts/make-icons.py   (precisa de playwright e de um Chrome/Edge; ver test/browser.py)
import os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from browser import find_chrome

JOBS = [('icon.svg', 'icon-192.png', 192), ('icon.svg', 'icon-512.png', 512),
        ('icon-maskable.svg', 'icon-maskable-512.png', 512), ('icon-maskable.svg', 'apple-touch-icon.png', 180)]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--no-sandbox'])
    for src, out, size in JOBS:
        svg = open(os.path.join(ROOT, 'icons', src), encoding='utf-8').read()
        pg = b.new_page(viewport={'width': size, 'height': size})
        pg.set_content(f'<body style="margin:0;background:transparent">'
                       f'<div style="width:{size}px;height:{size}px">{svg.replace("<svg ", "<svg width=%d height=%d " % (size, size), 1)}</div></body>')
        pg.screenshot(path=os.path.join(ROOT, 'icons', out), omit_background=True)
        pg.close()
    b.close()
print('ok')
