# test/e2e_layout.py
# Teste do layout com páginas de tamanhos diferentes (livro do Darwiche: capa 235x387 pt,
# demais páginas 446x713 pt). Confere a proporção do canvas e a posição do destaque.
#
# Uso: python test/e2e_layout.py [pasta_do_screenshot]
import sys, os, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright
from browser import find_chrome  # test/browser.py (o Python põe a pasta do script no caminho)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = os.path.join(ROOT, 'fixtures', '2009 Modeling and Reasoning with Bayesian Networks (562s,Adnan Darwiche)Good.pdf')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'report')
os.makedirs(OUT, exist_ok=True)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=ROOT))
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

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1200, 'height': 900})
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append('console.' + m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)

    pg.add_init_script(FAKE_TTS)
    pg.goto(f'http://127.0.0.1:{port}/index.html')
    pg.evaluate('localStorage.clear()')
    pg.set_input_files('#file', PDF)
    pg.wait_for_function("!document.querySelector('#play').disabled", timeout=60000)

    # vai para a página 3 (índice 2) e toca até a frase "This book provides"
    pg.fill('#pg', '3')
    pg.dispatch_event('#pg', 'change')
    pg.click('#play')
    pg.wait_for_function("document.querySelector('#now').textContent.includes('This book provides')", timeout=60000)
    pg.click('#play')  # pausa nessa frase
    pg.wait_for_function("document.querySelectorAll('.page')[2].querySelectorAll('.hls div').length > 0", timeout=60000)
    pg.wait_for_function("document.querySelectorAll('.page')[2].querySelector('canvas').width > 0", timeout=60000)
    pg.wait_for_timeout(1500)  # termina de renderizar e de rolar

    box = pg.evaluate("""() => {
      const pages = [...document.querySelectorAll('.page')];
      const r = el => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height, x: b.left, y: b.top }; };
      return {
        p1: r(pages[0]), p3: r(pages[2]), canvas3: r(pages[2].querySelector('canvas')),
        hls: [...pages[2].querySelectorAll('.hls div')].map(d => ({ l: parseFloat(d.style.left), w: parseFloat(d.style.width) })),
        text: document.querySelector('#now').textContent,
      };
    }""")

    ratio3 = box['canvas3']['w'] / box['canvas3']['h']
    check('pág. 3: proporção do canvas = 446/713', abs(ratio3 / (446 / 713) - 1) < 0.01, f'{ratio3:.4f}')
    ratio1 = box['p1']['w'] / box['p1']['h']
    check('pág. 1: proporção da capa = 235/387', abs(ratio1 / (235 / 387) - 1) < 0.01, f'{ratio1:.4f}')
    check('pág. 3: a frase em destaque é "This book provides"', 'This book provides' in box['text'], box['text'][:60])
    W = box['p3']['w']
    first = box['hls'][0] if box['hls'] else None
    # as caixas começam com margem de 2 px à esquerda; a margem esquerda do texto é ~38,1 pt
    check('destaque começa em ~38,1/446,4 da largura', first and abs((first['l'] + 2) / W - 38.1 / 446.4) < 0.01,
          first and f"{(first['l'] + 2) / W:.4f}")
    check('destaque termina dentro da página', box['hls'] and all(h['l'] + h['w'] <= W for h in box['hls']),
          box['hls'] and f"max {max(h['l'] + h['w'] for h in box['hls']):.1f} <= {W:.1f}")
    check('sem erros no console', not errors, '; '.join(errors[:3]))

    shot = os.path.join(OUT, 'layout-pag3.png')
    pg.screenshot(path=shot)

    # tradução (imagem de fundo com texto por cima): o texto da Figura 1 tem que ser pulado também
    # no navegador, não só no Node (o mapa de tinta depende dos pixels das imagens).
    pg.set_input_files('#file', os.path.join(ROOT, 'fixtures', 'PT-BR Chain-of-Thought Prompting Elicits Reasoning - 2023.pdf'))
    # #play já está habilitado pelo PDF anterior: espera o novo de verdade (o título da aba muda no fim da abertura)
    pg.wait_for_function("document.title.startsWith('PT-BR Chain-of-Thought')", timeout=60000)
    pg.evaluate('window.narrador.applyViewSettings({ showSkipped: true })')
    pg.evaluate("document.querySelectorAll('.page')[0].scrollIntoView()")
    try:
        pg.wait_for_function("[...document.querySelectorAll('.page')[0].querySelectorAll('.skipbox')]"
                             ".filter(d => d.title.includes('texto de figura')).length >= 10", timeout=30000)
        figs = 'ok'
    except Exception:
        figs = pg.evaluate("[...document.querySelectorAll('.page')[0].querySelectorAll('.skipbox')].map(d => d.title).join(', ')")
    check('tradução: texto da figura pulado no navegador (pág. 1)', figs == 'ok', figs[:120])
    b.close()
srv.shutdown()

for name, ok, detail in results:
    print(('OK   ' if ok else 'FALHA'), name, ('(' + detail + ')') if detail else '')
n = sum(1 for _, ok, _ in results if ok)
print(f'\n{n}/{len(results)} ok. Screenshot em {shot}')
sys.exit(0 if n == len(results) else 1)
