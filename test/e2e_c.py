# test/e2e_c.py
# Teste da interface (frente C): barra enxuta, painel de configurações e layout no celular.
# Abre o painel, desliga um filtro, liga o modo depuração, confere que a leitura segue
# funcionando e que não há erro no console. Tira screenshots em desktop e celular,
# claro e escuro, com o painel aberto e fechado (pasta report/ui/).
#
# Uso: python3 test/e2e_c.py [fixtures/trace-paper.pdf]
import sys, os, json, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright
from browser import find_chrome  # test/browser.py (o Python põe a pasta do script no caminho)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pdf = sys.argv[1] if len(sys.argv) > 1 else 'fixtures/trace-paper.pdf'
OUT = os.path.join(ROOT, 'report', 'ui')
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

results = []   # (nome, ok, detalhe)


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))


def open_app(browser, width, height, scheme):
    # abre o app com voz falsa, PDF carregado e lista de erros do console
    pg = browser.new_page(viewport={'width': width, 'height': height}, color_scheme=scheme)
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append('console.' + m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)

    pg.add_init_script(FAKE_TTS)
    pg.goto(f'http://127.0.0.1:{port}/index.html')
    pg.evaluate('localStorage.clear()')
    pg.set_input_files('#file', os.path.join(ROOT, pdf))
    pg.wait_for_function("!document.querySelector('#play').disabled", timeout=60000)
    pg.wait_for_timeout(800)
    return pg, errors


def shot(pg, name):
    path = os.path.join(OUT, name + '.png')
    pg.screenshot(path=path)
    return path


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=find_chrome(), args=['--no-sandbox'])

    # ================= desktop, tema claro: teste funcional completo =================
    pg, errors = open_app(b, 1200, 900, 'light')
    check('barra sem controles de voz', pg.evaluate("!document.querySelector('.bar #rate, .bar #lang, .bar #voice, .bar #math, .bar #follow')"))
    shot(pg, 'desktop-claro-fechado')

    pg.click('#gear')
    pg.wait_for_timeout(300)
    check('painel abre na engrenagem', pg.evaluate("document.querySelector('#settings').open"))
    box = pg.locator('#settings').bounding_box()
    check('painel encostado à direita', box and abs(box['x'] + box['width'] - 1200) < 2, str(box))
    check('valores iniciais vêm das configurações',
          pg.evaluate("['skipHeaders','skipFigures','readCaptions','skipReferences','stripCitations'].every(k => document.querySelector('#opt-'+k).checked === !!window.narrador.settings[k]) && document.querySelector('#opt-titles').value === window.narrador.settings.titles"))
    check('"Mais opções" começa fechado', not pg.evaluate("document.querySelector('#more').open"))
    shot(pg, 'desktop-claro-aberto')
    pg.click('#more summary')
    check('"Mais opções" abre', pg.is_visible('#opt-skipHeaders'))

    # desliga um filtro (clicando no rótulo, como uma pessoa faria)
    pg.click('label:has(#opt-skipHeaders)')
    pg.wait_for_timeout(500)
    check('desligar filtro atualiza settings', pg.evaluate('window.narrador.settings.skipHeaders') is False)
    check('desligar filtro salva no navegador', json.loads(pg.evaluate("localStorage.getItem('narr_settings')") or '{}').get('skipHeaders') is False)
    pg.select_option('#opt-titles', 'skip')
    check('select de títulos', pg.evaluate('window.narrador.settings.titles') == 'skip')

    # modo depuração: pinta de cinza o que foi pulado
    pg.click('label:has(#opt-showSkipped)')
    try:
        pg.wait_for_function("document.querySelectorAll('.skipbox').length > 0", timeout=8000)
    except Exception:
        pass
    n_skip = pg.evaluate("document.querySelectorAll('.skipbox').length")
    check('mostrar pulados pinta caixas cinza', n_skip > 0, f'{n_skip} caixas')

    # velocidade no painel continua funcionando (lógica de app.js)
    pg.fill('#rate', '1.5')
    pg.dispatch_event('#rate', 'input')
    check('velocidade no painel', pg.evaluate('window.narrador.settings.rate') == 1.5 and '1.50' in pg.inner_text('#rateV'))

    # Esc fecha
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(200)
    check('Esc fecha o painel', not pg.evaluate("document.querySelector('#settings').open"))

    # clique fora fecha
    pg.click('#gear')
    pg.wait_for_timeout(300)
    pg.mouse.click(200, 450)
    pg.wait_for_timeout(200)
    check('clique fora fecha o painel', not pg.evaluate("document.querySelector('#settings').open"))

    # X fecha
    pg.click('#gear')
    pg.wait_for_timeout(300)
    pg.click('#settingsClose')
    pg.wait_for_timeout(200)
    check('X fecha o painel', not pg.evaluate("document.querySelector('#settings').open"))

    # leitura ainda funciona depois de mexer nos filtros
    pg.click('#play')
    pg.wait_for_timeout(2500)
    spoken = pg.evaluate('window.__spoken')
    check('lê depois de mudar filtros', len(spoken) > 0, f'{len(spoken)} frases')
    check('sem erros no console (desktop)', not errors, '; '.join(errors[:5]))
    shot(pg, 'desktop-claro-lendo-com-pulados')
    pg.close()

    # ================= mudanças valem durante a leitura, sem pausar =================
    pg, errors = open_app(b, 1200, 900, 'light')
    pg.evaluate("window.__slow = true")  # voz falsa lenta: a frase fica 'falando' até ser cancelada
    pg.evaluate("""speechSynthesis.speak = function(u){ window.__spoken.push(u.text); window.__rates = (window.__rates||[]).concat(u.rate); this.speaking = true; window.__u = u; };
                   speechSynthesis.cancel = function(){ this.speaking = false; const u = window.__u; window.__u = null; if (u && u.onerror) u.onerror({error:'canceled'}); };""")
    pg.click('#play')
    pg.wait_for_function('window.__spoken.length >= 1')
    first = pg.evaluate('window.__spoken[0]')
    pg.click('#gear')
    pg.fill('#rate', '1.8')
    pg.dispatch_event('#rate', 'input')
    pg.dispatch_event('#rate', 'change')
    pg.wait_for_function('window.__spoken.length >= 2', timeout=5000)
    check('velocidade vale na hora (repete a frase com a nova)', pg.evaluate('window.__spoken[1]') == first and pg.evaluate('window.__rates[1]') == 1.8,
          str(pg.evaluate('[window.__spoken.slice(0,2), window.__rates]')))
    pg.click('#more summary')
    n = pg.evaluate('window.__spoken.length')
    pg.click('label:has(#opt-stripCitations)')
    pg.wait_for_function(f'window.__spoken.length > {n}', timeout=8000)
    check('filtro vale na hora, sem voltar ao início da página', pg.evaluate('window.__spoken[window.__spoken.length-1]')[:20] == first[:20],
          pg.evaluate('window.__spoken[window.__spoken.length-1]')[:60] + ' / ' + first[:60])
    check('continua tocando', pg.evaluate("document.querySelector('#play').getAttribute('aria-label')") == 'Pausar')
    check('sem erros no console (ao vivo)', not errors, '; '.join(errors[:5]))
    pg.close()

    # ================= desktop, tema escuro: só visual =================
    pg, errors = open_app(b, 1200, 900, 'dark')
    shot(pg, 'desktop-escuro-fechado')
    pg.click('#gear')
    pg.wait_for_timeout(300)
    shot(pg, 'desktop-escuro-aberto')
    check('sem erros no console (escuro)', not errors, '; '.join(errors[:5]))
    pg.close()

    # ================= celular =================
    for scheme, nome in (('light', 'claro'), ('dark', 'escuro')):
        pg, errors = open_app(b, 390, 844, scheme)
        pg.click('#play')
        pg.wait_for_timeout(1200)
        pg.click('#play')  # pausa, para a foto ficar estável
        ctrl = pg.locator('.ctrl').bounding_box()
        check(f'celular {nome}: controles no pé da tela', ctrl and abs(ctrl['y'] + ctrl['height'] - 844) < 2, str(ctrl))
        small = pg.evaluate("[...document.querySelectorAll('.ctrl .btn, .ctrl .num')].filter(e => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map(e => e.id)")
        check(f'celular {nome}: botões >= 44px', not small, str(small))
        now = pg.locator('#now').bounding_box()
        check(f'celular {nome}: linha "lendo agora" visível', now and now['y'] >= 0 and now['y'] + now['height'] <= 844 and now['height'] > 10, str(now))
        overflow = pg.evaluate('document.documentElement.scrollWidth > innerWidth')
        check(f'celular {nome}: sem rolagem lateral', not overflow)
        shot(pg, f'celular-{nome}-fechado')
        pg.click('#gear')
        pg.wait_for_timeout(300)
        sheet = pg.locator('#settings').bounding_box()
        check(f'celular {nome}: painel como folha inferior', sheet and abs(sheet['y'] + sheet['height'] - 844) < 2 and sheet['width'] >= 389, str(sheet))
        shot(pg, f'celular-{nome}-aberto')
        pg.click('#more summary')
        pg.click('label:has(#opt-stripCitations)')
        pg.wait_for_timeout(400)
        check(f'celular {nome}: desligar filtro', pg.evaluate('window.narrador.settings.stripCitations') is False)
        check(f'celular {nome}: sem erros no console', not errors, '; '.join(errors[:5]))
        pg.close()

    b.close()
srv.shutdown()

falhas = [r for r in results if not r[1]]
for nome, ok, det in results:
    print(('OK   ' if ok else 'FALHA') + ' ' + nome + (' — ' + det if det and not ok else ''))
print(f'\n{len(results) - len(falhas)}/{len(results)} ok. Screenshots em {OUT}')
sys.exit(1 if falhas else 0)
