# test/browser.py
# Acha o Chrome/Edge do sistema para os testes e2e (variável CHROME ou caminhos conhecidos).
import os

CANDIDATES = [
    '/usr/bin/google-chrome',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
]


def find_chrome():
    env = os.environ.get('CHROME')
    if env:
        return env
    for path in CANDIDATES:
        if os.path.exists(path):
            return path
    raise SystemExit('Nenhum Chrome/Edge encontrado. Defina a variável CHROME com o caminho do executável.')
