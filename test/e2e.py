# test/e2e.py
# Teste ponta a ponta no Chrome headless: abre o app, carrega um PDF, aperta Ouvir
# e registra o que seria falado (a voz é substituída por um "falso" que só anota o texto).
#
# Uso: python3 test/e2e.py "fixtures/trace-paper.pdf" [pagina_inicial] [segundos]
import sys, os, json, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright
from browser import find_chrome  # test/browser.py (o Python põe a pasta do script no caminho)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pdf = sys.argv[1] if len(sys.argv) > 1 else 'fixtures/trace-paper.pdf'
start_page = sys.argv[2] if len(sys.argv) > 2 else '1'
secs = float(sys.argv[3]) if len(sys.argv) > 3 else 4

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass  # sem log de cada requisição
handler = functools.partial(QuietHandler, directory=ROOT)
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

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

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1200, 'height': 900})
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append('console.' + m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    pg.add_init_script(FAKE_TTS)
    pg.goto(f'http://127.0.0.1:{port}/index.html')
    pg.set_input_files('#file', os.path.join(ROOT, pdf))
    pg.wait_for_function("!document.querySelector('#play').disabled", timeout=60000)
    if start_page != '1':
        pg.fill('#pg', start_page); pg.dispatch_event('#pg', 'change')
    pg.click('#play')
    pg.wait_for_timeout(int(secs * 1000))
    spoken = pg.evaluate('window.__spoken')
    now = pg.inner_text('#now')
    hl = pg.evaluate("document.querySelectorAll('.hls div').length")
    pg.screenshot(path=os.path.join(ROOT, 'report-e2e.png'))
    b.close()
srv.shutdown()
print(json.dumps({'spoken_count': len(spoken), 'first': spoken[:25], 'now': now[:200], 'highlight_boxes': hl, 'errors': errors[:10]}, ensure_ascii=False, indent=1))
