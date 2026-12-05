# scripts/vendor-voice.py
# Monta vendor/piper/ e vendor/onnxruntime/ para a voz neural (Piper), a partir dos pacotes do npm.
#   - piper-wasm (@diffusionstudio/piper-wasm 1.0.0, MIT): fonetizador piper-phonemize + espeak-ng (GPL-3.0)
#     compilados para WebAssembly. Os dados do espeak-ng vêm com ~100 idiomas (18 MB); aqui ficam só
#     os dicionários de português, inglês e espanhol (~1 MB).
#   - onnxruntime-web 1.18.0 (MIT): só o build WebAssembly (sem WebGPU) e o .wasm com SIMD.
# Os modelos de voz NÃO ficam aqui: são baixados do Hugging Face quando a pessoa escolhe a voz.
#
# Uso: python scripts/vendor-voice.py
import io, json, os, re, tarfile, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEEP_DICTS = ('pt', 'en', 'es')


def npm_tarball(name, version):
    meta = json.load(urllib.request.urlopen(f'https://registry.npmjs.org/{name}/{version}'))
    data = urllib.request.urlopen(meta['dist']['tarball']).read()
    return tarfile.open(fileobj=io.BytesIO(data), mode='r:gz')


def member(tar, path):
    return tar.extractfile('package/' + path).read()


def write(rel, data):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    print(f'{len(data) / 1e6:7.2f} MB  {rel}')


# ---------- piper-phonemize + espeak-ng ----------
pw = npm_tarball('@diffusionstudio/piper-wasm', '1.0.0')
js = member(pw, 'build/piper_phonemize.js').decode('utf-8')
data = member(pw, 'build/piper_phonemize.data')
wasm = member(pw, 'build/piper_phonemize.wasm')

m = re.search(r'loadPackage\((\{"files":.*?\})\)', js)
meta = json.loads(m.group(1))
out = bytearray()
files = []
for f in meta['files']:
    name = f['filename']
    d = re.match(r'/espeak-ng-data/([a-z_]+)_dict$', name)
    if d and d.group(1) not in KEEP_DICTS:
        continue  # dicionário de outro idioma
    chunk = data[f['start']:f['end']]
    files.append(dict(f, start=len(out), end=len(out) + len(chunk)))
    out += chunk
new_meta = dict(meta, files=files, remote_package_size=len(out))
js = js[:m.start(1)] + json.dumps(new_meta, separators=(',', ':')) + js[m.end(1):]
js = js.replace(str(len(data)), str(len(out)))  # tamanho do pacote usado na barra de progresso interna
js = '// Gerado por scripts/vendor-voice.py a partir de @diffusionstudio/piper-wasm 1.0.0 (dados do espeak-ng reduzidos a pt/en/es).\n' + js
write('vendor/piper/piper_phonemize.js', js.encode('utf-8'))
write('vendor/piper/piper_phonemize.data', bytes(out))
write('vendor/piper/piper_phonemize.wasm', wasm)
write('vendor/piper/LICENSE.txt', b'''piper_phonemize.js / .wasm / .data

Compilados por @diffusionstudio/piper-wasm 1.0.0 (MIT), seguindo wide-video/piper-wasm.
Contem:
  - piper-phonemize (MIT) - https://github.com/rhasspy/piper-phonemize
  - espeak-ng (GNU General Public License v3.0 ou posterior) - https://github.com/rhasspy/espeak-ng
    Codigo-fonte: https://github.com/rhasspy/espeak-ng e https://github.com/wide-video/piper-wasm
    Texto da licenca: https://www.gnu.org/licenses/gpl-3.0.txt
Os dados do espeak-ng foram reduzidos aos dicionarios de portugues, ingles e espanhol
(scripts/vendor-voice.py no repositorio do Narrador de PDF).
''')

# ---------- onnxruntime-web ----------
ort = npm_tarball('onnxruntime-web', '1.18.0')
write('vendor/onnxruntime/ort.wasm.min.js', member(ort, 'dist/ort.wasm.min.js'))
write('vendor/onnxruntime/ort-wasm-simd.wasm', member(ort, 'dist/ort-wasm-simd.wasm'))
write('vendor/onnxruntime/LICENSE.txt', b'''onnxruntime-web 1.18.0 (ort.wasm.min.js, ort-wasm-simd.wasm)
https://github.com/microsoft/onnxruntime

MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
''')
