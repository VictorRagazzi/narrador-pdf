# test/e2e_robust.py
# Casos difíceis da interface, no Chrome headless com voz falsa:
#   (a) PDF com senha: pede a senha, avisa senha errada, abre com a certa e lê
#   (b) cancelar o pedido de senha
#   (c) arquivo que não é PDF: mensagem clara
#   (d) a voz falha sempre: para e avisa em vez de passar mudo por todas as frases
#   (e) a fala morre em segundo plano (celular): ao voltar, recomeça a frase atual
# Não precisa de fixtures: gera os PDFs numa pasta temporária.
#
# Uso: python test/e2e_robust.py
import os, sys, subprocess, tempfile, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright
from browser import find_chrome

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='narrador-e2e-')
LOCKED = os.path.join(TMP, 'protegido.pdf')
BROKEN = os.path.join(TMP, 'quebrado.pdf')
subprocess.run([sys.executable, os.path.join(ROOT, 'test', 'make_locked_pdf.py'), LOCKED, 'segredo'], check=True, stdout=subprocess.DEVNULL)
with open(BROKEN, 'wb') as f:
    f.write(b'isto nao e um pdf')


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    request_queue_size = 128


srv = Server(('127.0.0.1', 0), functools.partial(QuietHandler, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}/'

# Voz falsa com modos: 'ok' fala e termina; 'fail' dá erro; 'hang' some sem terminar (como no celular).
FAKE_TTS = """
window.__spoken = [];
window.__mode = 'ok';
class FakeUtt { constructor(t){ this.text=t; this.rate=1; } }
window.SpeechSynthesisUtterance = FakeUtt;
const voices = [{name:'Fake EN', lang:'en-US', localService:true},{name:'Fake PT', lang:'pt-BR', localService:true}];
const fake = {
  speaking:false, pending:false, paused:false, getVoices(){ return voices; }, addEventListener(){},
  speak(u){
    window.__spoken.push(u.text);
    if (window.__mode === 'fail') { setTimeout(()=>u.onerror && u.onerror({error:'synthesis-failed'}), 5); return; }
    if (window.__mode === 'hang') { this.speaking=false; return; }
    this.speaking=true; setTimeout(()=>{ this.speaking=false; u.onend && u.onend(); }, 20);
  },
  cancel(){ this.speaking=false; }, pause(){}, resume(){}
};
Object.defineProperty(window, 'speechSynthesis', { value: fake });
"""

results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('OK   ' if ok else 'FALHA ') + name + (' -- ' + str(detail) if detail and not ok else ''))


now = lambda pg: pg.inner_text('#now')


def pick(pg, path):
    # como a pessoa faz: toca em "Abrir PDF" e escolhe o arquivo no seletor do sistema
    with pg.expect_file_chooser() as fc:
        pg.click('label[for=file].btn')
    fc.value.set_files(path)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1200, 'height': 900}, service_workers='block')
    ctx.add_init_script(FAKE_TTS)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(BASE + 'index.html')

    # (a) senha
    pick(pg, LOCKED)
    pg.wait_for_selector('#pwd[open]', timeout=15000)
    check('PDF com senha abre o pedido de senha', True)
    check('pedido mostra o nome do arquivo', 'protegido.pdf' in pg.inner_text('#pwdMsg'), pg.inner_text('#pwdMsg'))
    pg.fill('#pwdInput', 'errada')
    pg.press('#pwdInput', 'Enter')  # Enter tem que acionar "Abrir", não "Cancelar"
    pg.wait_for_function("document.querySelector('#pwdMsg').textContent.includes('incorreta')", timeout=15000)
    check('senha errada pede de novo', pg.is_visible('#pwd'))
    pg.fill('#pwdInput', 'segredo')
    pg.click('#pwd button[value=ok]')
    pg.wait_for_function("!document.querySelector('#play').disabled", timeout=15000)
    check('senha certa abre o PDF', pg.inner_text('#total') == '1', pg.inner_text('#total'))
    pg.click('#play')
    pg.wait_for_function('window.__spoken.length >= 2', timeout=15000)
    spoken = ' '.join(pg.evaluate('window.__spoken'))
    check('lê o texto do PDF protegido', 'protected by a password' in spoken, spoken)
    pg.click('#play')  # pausa

    # (b) cancelar
    pick(pg, LOCKED)
    pg.wait_for_selector('#pwd[open]', timeout=15000)
    pg.click('#pwd button[value=cancel]')
    pg.wait_for_function("document.querySelector('#now').textContent.includes('cancelada')", timeout=15000)
    check('cancelar a senha avisa', 'senha' in now(pg), now(pg))

    # (c) arquivo inválido
    pick(pg, BROKEN)
    pg.wait_for_function("!document.querySelector('#now').textContent.startsWith('Abrindo')", timeout=15000)
    check('arquivo inválido tem mensagem clara', 'não é um PDF válido' in now(pg), now(pg))

    # (d) voz falhando sempre
    pick(pg, LOCKED)
    pg.wait_for_selector('#pwd[open]', timeout=15000)
    pg.fill('#pwdInput', 'segredo')
    pg.press('#pwdInput', 'Enter')
    pg.wait_for_function("!document.querySelector('#play').disabled", timeout=15000)
    pg.evaluate("window.__mode = 'fail'; window.__spoken = []")
    pg.click('#play')
    pg.wait_for_function("document.querySelector('#play').getAttribute('aria-label') === 'Ouvir'", timeout=15000)
    check('voz falhando: para de tocar', True)
    check('voz falhando: avisa e sugere outra voz', 'outra voz' in now(pg), now(pg))

    # (e) fala morta em segundo plano
    pg.evaluate("window.__mode = 'hang'; window.__spoken = []")
    pg.click('#play')
    pg.wait_for_function('window.__spoken.length === 1', timeout=15000)
    first = pg.evaluate('window.__spoken[0]')
    pg.evaluate("window.__mode = 'ok'; document.dispatchEvent(new Event('visibilitychange'))")
    pg.wait_for_function('window.__spoken.length >= 2', timeout=5000)
    check('ao voltar, recomeça a frase que travou', pg.evaluate('window.__spoken[1]') == first, pg.evaluate('window.__spoken'))
    pg.click('#play')

    check('sem erros de JavaScript', not errors, errors)
    b.close()

srv.shutdown()
print(f'\n{sum(results)}/{len(results)} ok')
sys.exit(0 if all(results) else 1)
