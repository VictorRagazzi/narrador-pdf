# test/e2e_pwa.py
# Teste do PWA: manifest, ícones, service worker, nenhum pedido a outro domínio e uso offline.
# Também confere (via Node) que a lista de pré-cache de sw.js bate com os arquivos.
#
# Uso: python3 test/e2e_pwa.py [fixtures/trace-paper.pdf]
import sys, os, json, subprocess, threading, http.server, socketserver, functools
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser import find_chrome  # test/browser.py (o Python põe a pasta do script no caminho)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pdf = sys.argv[1] if len(sys.argv) > 1 else 'fixtures/trace-paper.pdf'


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


# servidor com threads: o navegador pede dezenas de módulos ao mesmo tempo
class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    request_queue_size = 128


srv = Server(('127.0.0.1', 0), functools.partial(QuietHandler, directory=ROOT))
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{port}/'

FAKE_TTS = """
window.__spoken = [];
class FakeUtt { constructor(t){ this.text=t; this.rate=1; } }
window.SpeechSynthesisUtterance = FakeUtt;
const voices = [{name:'Fake EN', lang:'en-US', localService:true},{name:'Fake PT', lang:'pt-BR', localService:true}];
const fake = {
  speaking:false, getVoices(){ return voices; }, addEventListener(){},
  speak(u){ window.__spoken.push(u.text); this.speaking=true; setTimeout(()=>{ this.speaking=false; u.onend && u.onend(); }, 20); },
  cancel(){}, pause(){}, resume(){}
};
Object.defineProperty(window, 'speechSynthesis', { value: fake });
"""

results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('OK   ' if ok else 'FALHA ') + name + (' -- ' + str(detail) if detail and not ok else ''))


def open_and_play(pg):
    # abre o PDF de teste, aperta Ouvir e devolve o que foi "falado"
    pg.evaluate('window.__spoken = []')
    pg.set_input_files('#file', os.path.join(ROOT, pdf))
    pg.wait_for_function("!document.querySelector('#play').disabled", timeout=60000)
    pg.click('#play')
    pg.wait_for_function('window.__spoken.length > 0', timeout=30000)
    return pg.evaluate('window.__spoken')


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1200, 'height': 900}, service_workers='allow')
    ctx.add_init_script(FAKE_TTS)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append('console.' + m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    requests = []
    ctx.on('request', lambda r: requests.append(r.url))

    pg.goto(BASE + 'index.html')

    # (a) manifest e ícones
    href = pg.get_attribute('link[rel=manifest]', 'href')
    check('index.html aponta para o manifest (URL relativa)', href == 'manifest.webmanifest', href)
    mres = ctx.request.get(BASE + 'manifest.webmanifest')
    check('manifest carrega', mres.ok)
    m = mres.json()
    check('manifest: nome, idioma e modo', m.get('name') == 'Narrador de PDF' and m.get('lang') == 'pt-BR' and m.get('display') == 'standalone', m)
    check('manifest: start_url e scope relativos', m.get('start_url') == './' and m.get('scope') == './')
    check('manifest: cores', bool(m.get('theme_color')) and bool(m.get('background_color')))
    icons = m.get('icons', [])
    sizes = {(i.get('sizes'), i.get('purpose')) for i in icons}
    check('manifest: ícones 192, 512 e maskable 512',
          {('192x192', 'any'), ('512x512', 'any'), ('512x512', 'maskable')} <= sizes, sizes)
    check('manifest: ícones sem URL absoluta', all(not i['src'].startswith(('/', 'http')) for i in icons))
    bad = [i['src'] for i in icons if not ctx.request.get(BASE + i['src']).ok]
    check('manifest: todos os ícones existem', not bad, bad)
    fh = m.get('file_handlers', [])
    check('manifest: file_handlers para PDF', bool(fh) and '.pdf' in fh[0]['accept'].get('application/pdf', []), fh)
    for sel in ('link[rel=apple-touch-icon]', 'link[rel=icon]', 'meta[name=theme-color]'):
        check('index.html tem ' + sel, pg.query_selector(sel) is not None)

    # (b) service worker ativo
    state = None
    for _ in range(60):  # espera o service worker ativar (até 15 s)
        state = pg.evaluate("navigator.serviceWorker.getRegistration().then(r => r && r.active ? r.active.state : null)")
        if state == 'activated': break
        pg.wait_for_timeout(250)
    check('service worker registrado e ativo', state == 'activated', state)
    pg.reload()
    pg.wait_for_function('navigator.serviceWorker.controller !== null', timeout=10000)
    check('página controlada pelo service worker', True)
    check('aviso de atualização escondido na primeira visita', pg.evaluate("document.querySelector('#update').hidden"))
    check('botão Instalar escondido sem beforeinstallprompt', pg.evaluate("document.querySelector('#install').hidden"))

    # (c) nenhum pedido a outro domínio, nem ao abrir o PDF
    spoken = open_and_play(pg)
    check('abre o PDF e toca a primeira frase (online)', len(spoken) > 0)
    external = sorted({u for u in requests if urlparse(u).scheme in ('http', 'https') and urlparse(u).netloc != f'127.0.0.1:{port}'})
    check('nenhum pedido a outro domínio', not external, external)

    # (d) offline
    ctx.set_offline(True)
    pg.reload()
    pg.wait_for_selector('#drop', timeout=10000)
    check('offline: o app aparece depois de recarregar', pg.inner_text('.brand') == 'Narrador de PDF')
    fonts_ok = pg.evaluate("document.fonts.check('600 20px Literata') && document.fonts.check('16px Inter')")
    check('offline: fontes locais disponíveis', fonts_ok)
    spoken = open_and_play(pg)
    check('offline: abre fixtures/trace-paper.pdf e toca a primeira frase', len(spoken) > 0, spoken)
    ctx.set_offline(False)
    check('sem erros no console', not errors, errors[:5])
    b.close()
srv.shutdown()

# (e) lista do pré-cache em dia
r = subprocess.run(['node', os.path.join(ROOT, 'test', 'check-sw.mjs')], capture_output=True, text=True, cwd=ROOT)
check('lista de pré-cache do sw.js bate com os arquivos', r.returncode == 0, r.stdout + r.stderr)

print(f'\n{sum(results)}/{len(results)}')
sys.exit(0 if all(results) else 1)
