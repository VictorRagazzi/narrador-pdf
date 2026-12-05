# test/e2e_neural.py
# Voz do Narrador (Piper) no Chrome de verdade, com áudio real:
#   download pelo painel, com progresso só ali -> lê com o <audio> -> silêncio curto entre frases
#   -> mudar a velocidade durante a leitura -> funciona offline (motor e modelo no cache)
# O modelo pt_BR-faber-medium (63 MB) é baixado uma vez para fixtures/vozes/ e servido no lugar do
# Hugging Face (rápido e sem depender da rede nas próximas vezes).
#
# Uso: python test/e2e_neural.py
import os, sys, json, time, urllib.request, threading, http.server, socketserver, functools, tempfile
from playwright.sync_api import sync_playwright
from browser import find_chrome

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/'
MODEL = 'pt/pt_BR/faber/medium/pt_BR-faber-medium'
LOCAL = os.path.join(ROOT, 'fixtures', 'vozes')
os.makedirs(LOCAL, exist_ok=True)
for ext in ('.onnx.json', '.onnx'):
    dst = os.path.join(LOCAL, os.path.basename(MODEL) + ext)
    if not os.path.exists(dst):
        print('baixando', os.path.basename(dst), '(uma vez só)…')
        urllib.request.urlretrieve(HF + MODEL + ext, dst + '.part')
        os.replace(dst + '.part', dst)

# PDF curto em português, gerado pelo próprio Chrome
DEMO_HTML = """<html lang=pt-BR><body style="font:12pt Georgia;margin:40px">
<h2>1. Introdução</h2>
<p>Quem estuda costuma alternar entre ler com atenção e reler trechos difíceis. A leitura em voz alta muda esse ritmo.
A voz segue em frente, frase por frase. O destaque mostra onde estamos. Isto é só um teste.</p>
<p>Por fim, a privacidade importa. O arquivo fica no aparelho de quem lê.</p></body></html>"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=ROOT))
srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}/'

# voz do sistema falsa (não deve ser usada depois de escolher a voz do Narrador) + registro do <audio>
INIT = """
window.__spoken = [];
class FakeUtt { constructor(t){ this.text=t; } }
window.SpeechSynthesisUtterance = FakeUtt;
const voices = [{name:'Fake PT', lang:'pt-BR', localService:true}];
Object.defineProperty(window, 'speechSynthesis', { value: { speaking:false, pending:false, paused:false, getVoices(){ return voices; }, addEventListener(){},
  speak(u){ window.__spoken.push(u.text); setTimeout(()=>u.onend&&u.onend(), 20); }, cancel(){}, pause(){}, resume(){} } });
window.__plays = [];
const play0 = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function(){
  if (this.src.startsWith('blob:')) {
    const rec = { t: performance.now(), rate: window.narrador && window.narrador.settings.rate };
    window.__plays.push(rec);
    this.addEventListener('ended', () => { rec.end = performance.now(); rec.dur = this.duration; }, { once: true });
  }
  return play0.call(this);
};
"""

results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('OK   ' if ok else 'FALHA ') + name + (' -- ' + str(detail) if detail and not ok else ''))


def serve_hf(route):
    name = route.request.url.split('/')[-1]
    path = os.path.join(LOCAL, name)
    if not os.path.exists(path):
        return route.fulfill(status=404, body='')
    body = open(path, 'rb').read()
    route.fulfill(status=200, body=body, headers={'Content-Type': 'application/octet-stream', 'Content-Length': str(len(body)), 'Access-Control-Allow-Origin': '*'})


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 1200, 'height': 900}, service_workers='allow')
    ctx.add_init_script(INIT)
    ctx.route('https://huggingface.co/**', serve_hf)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(BASE + 'index.html')
    pg.wait_for_function('navigator.serviceWorker.controller !== null || true')

    tmp = tempfile.mkdtemp(prefix='narrador-neural-')
    demo = os.path.join(tmp, 'demo-pt.pdf')
    gen = b.new_page()
    gen.set_content(DEMO_HTML)
    gen.pdf(path=demo)
    gen.close()

    def pick(path):
        with pg.expect_file_chooser() as fc:
            pg.click('label[for=file].btn')
        fc.value.set_files(path)
        pg.wait_for_function("!document.querySelector('#play').disabled && document.title.startsWith('demo-pt')", timeout=30000)

    pick(demo)
    check('nenhuma oferta de voz fora do painel', pg.query_selector('#offer') is None)

    # download pelo painel (único lugar onde a voz aparece)
    pg.click('#gear')
    label = pg.evaluate("document.querySelector('#voice option[value=\"narrador:faber\"]').textContent")
    check('voz não baixada mostra o tamanho na lista', '63 MB' in label, label)
    pg.select_option('#voice', 'narrador:faber')
    pg.wait_for_function("document.querySelector('#voiceNote').textContent.includes('Baixando')", timeout=10000)
    check('progresso aparece só no painel', 'Baixando' not in pg.inner_text('#now'), pg.inner_text('#now'))
    pg.wait_for_function("window.narrador.settings.voice === 'narrador:faber'", timeout=120000)
    check('depois do download, a voz escolhida é a do Narrador', pg.evaluate("document.querySelector('#voice').value") == 'narrador:faber')
    check('nota some depois do download', pg.inner_text('#voiceNote').strip() == '', pg.inner_text('#voiceNote'))
    pg.keyboard.press('Escape')
    opts = pg.evaluate("[...document.querySelectorAll('#voice optgroup')].map(g => g.label + ': ' + [...g.children].map(o => o.textContent).join(' | '))")
    check('lista separa vozes do Narrador e do aparelho', len(opts) == 2 and 'Narrador' in opts[0], opts)

    # leitura com áudio de verdade
    pg.click('#play')
    pg.wait_for_function('window.__plays.filter(r => r.end).length >= 3', timeout=90000)
    plays = pg.evaluate('window.__plays')
    check('toca áudio gerado (WAV)', all(r.get('dur', 0) > 0.3 for r in plays if 'end' in r), plays[:3])
    check('não usou a voz do sistema', pg.evaluate('window.__spoken.length') == 0, pg.evaluate('window.__spoken'))
    gaps = [plays[i + 1]['t'] - plays[i]['end'] for i in range(len(plays) - 1) if 'end' in plays[i]]
    # pausa do app entre frases ~60 ms; com a próxima frase gerada antes, o silêncio fica curto
    check('silêncio curto entre frases (frase seguinte já gerada)', gaps and max(gaps[1:] or gaps) < 400, [round(g) for g in gaps])

    # velocidade durante a leitura
    n = len(plays)
    pg.click('#gear')
    pg.fill('#rate', '1.6')
    pg.dispatch_event('#rate', 'input')
    pg.dispatch_event('#rate', 'change')
    pg.wait_for_function(f'window.__plays.length > {n}', timeout=30000)
    check('velocidade nova vale na hora', pg.evaluate('window.__plays[window.__plays.length-1].rate') == 1.6)
    pg.keyboard.press('Escape')
    pg.click('#play')  # pausa
    check('sem erros de JavaScript', not errors, errors)

    # offline: recarrega sem rede e lê com a voz do Narrador
    ctx.set_offline(True)
    pg.reload()
    pg.wait_for_function("document.querySelector('#voice option[value=\"narrador:faber\"]')", timeout=15000)
    pick(demo)
    pg.evaluate('window.__plays = []')
    pg.click('#play')
    try:
        pg.wait_for_function('window.__plays.filter(r => r.end).length >= 1', timeout=60000)
        ok = True
    except Exception:
        ok = False
    check('funciona offline (motor e modelo no cache)', ok, pg.inner_text('#now'))
    b.close()

srv.shutdown()
print(f'\n{sum(results)}/{len(results)} ok')
sys.exit(0 if all(results) else 1)
