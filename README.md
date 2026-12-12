# Narrador de PDF

Lê livros e artigos em PDF em voz alta, frase por frase, destacando o trecho e rolando a página
para você acompanhar fórmulas e figuras. O PDF nunca sai do aparelho.

App: https://victorragazzi.github.io/narrador-pdf/ · [Privacidade](https://victorragazzi.github.io/narrador-pdf/privacidade.html)
Protótipo antigo (artifact): https://claude.ai/artifact/CbGGmnWHGUComZxEjtawBZ
Requisitos v1: https://claude.ai/artifact/1QhdBnBHMjQM6U53cbUqqu

## Rodar localmente

Não tem build. É HTML + módulos ES servidos direto, e nada vem de fora: o pdf.js 3.11.174
(`vendor/pdfjs/`, licença Apache-2.0) e as fontes Inter e Literata (`vendor/fonts/`, licença OFL)
ficam no repositório. O app não faz nenhum pedido a outro domínio.

```
python3 -m http.server 8000
# abra http://localhost:8000
```

`npm install` só é preciso para rodar os testes (o `pdfjs-dist` do `node_modules` é usado pelo Node).
O service worker só liga em `https` ou `localhost`.

Se mudar qualquer arquivo do app (`index.html`, `privacidade.html`, `src/`, `vendor/`, `icons/`, manifest), rode
`npm run build-sw`: ele reescreve em `sw.js` a lista de arquivos do pré-cache e a versão (um hash do
conteúdo). `npm test` falha se `sw.js` estiver desatualizado, e o workflow de publicação também
roda o script antes de publicar.

## Idiomas da interface

Português, inglês, espanhol, italiano, francês, alemão e chinês simplificado (`src/ui/locales/`). O app
escolhe pelo idioma do navegador e a pessoa pode trocar em Configurações → Idioma do app; `?ui=it` força um
idioma para teste. Para acrescentar um, copie `locales/en.js` e registre em `UI_LANGS` (`src/ui/i18n.js`);
chave que faltar cai no inglês. A página do PDF e a linha "lendo agora" têm `translate="no"`, para a tradução
automática do navegador não mexer no texto narrado.

Dicas de primeira vez (`src/ui/hints.js`) aparecem uma vez na tela de leitura e no painel; `?hints=1` mostra de novo.

## Vozes

**Vozes do Narrador** (`src/tts/neural.js` + `neural-worker.js`): Piper, neural, geradas no aparelho em
WebAssembly (onnxruntime-web 1.18 + fonetizador espeak-ng em `vendor/onnxruntime/` e `vendor/piper/`,
montados por `python scripts/vendor-voice.py`). Os modelos (~63 MB cada) vêm de
`huggingface.co/rhasspy/piper-voices` (tag `v1.0.0`) quando a pessoa escolhe a voz e ficam no Cache
Storage (`narrador-vozes-v1`); o motor também fica nesse cache, fora do pré-cache do app. Só vozes de
licença livre: Faber e Cadu (pt-BR, CC0) e Linda/LJSpeech (en-US, domínio público). O áudio sai por um
`<audio>`, então o celular mostra controles de mídia e continua tocando com a tela apagada. A frase seguinte
é gerada enquanto a atual toca.

O fonetizador inclui o espeak-ng, GPL-3.0 (ver `vendor/piper/LICENSE.txt`).

**Vozes do aparelho:** vêm do navegador (Web Speech), não do app. O Microsoft Edge traz as vozes neurais
"Natural" da Microsoft (Aria, Guy, Jenny…), as mais agradáveis para ouvir um livro; o Chrome tem as
vozes do Google e as do sistema. Instaladas ou não, aparecem no painel de configurações.

## Instalar como app

- Chrome ou Edge (desktop) e Android: clique no botão "Instalar" da barra do app, no ícone de
  instalar da barra de endereços ou em menu → "Instalar app". No desktop, o app instalado também
  aparece em "Abrir com" para arquivos `.pdf`.
- iPhone/iPad: no Safari, Compartilhar → "Adicionar à Tela de Início".

Depois da primeira visita o app funciona sem internet (o PDF é sempre aberto do seu aparelho).
Quando sai versão nova, aparece "Nova versão disponível — Recarregar" na barra.

## Publicar (GitHub Pages)

Todas as URLs são relativas, então funciona em subcaminho (`/narrador-pdf/`).

1. Crie um repositório vazio no GitHub (ex.: `narrador-pdf`).
2. `git remote add origin https://github.com/<usuario>/narrador-pdf.git` e `git push -u origin main`.
3. No GitHub: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
4. O workflow `.github/workflows/pages.yml` roda a cada push na `main` (ou manualmente em
   Actions → "Publicar no GitHub Pages" → Run workflow) e publica só `index.html`, manifest,
   `privacidade.html`, `sw.js`, `src/`, `vendor/` e `icons/`.
5. Endereço: `https://<usuario>.github.io/narrador-pdf/`.

## App Android (Google Play)

O app da loja é uma Trusted Web Activity: abre este site em tela cheia, então atualizar o site já
atualiza o app.

- Pacote `com.trigoxa.narrador`, minSdk 24 (Android 7.0+).
- Google Play: https://play.google.com/store/apps/details?id=com.trigoxa.narrador
- Teste fechado (opt-in web): https://play.google.com/apps/testing/com.trigoxa.narrador
- Grupo de testadores: https://groups.google.com/g/narrator-pdf (`narrator-pdf@googlegroups.com`)
- A verificação do domínio fica em `https://victorragazzi.github.io/.well-known/assetlinks.json`
  (repositório `VictorRagazzi.github.io`), com o SHA-256 da chave de upload e o da chave de assinatura
  do Google Play.
- AAB, APK, chave de assinatura, ficha da loja e prints ficam **fora** deste repositório (a chave nunca
  entra no git).

Os ícones (`icons/`) vêm de `icons/icon.svg` e `icons/icon-maskable.svg`; para regerar os PNG:
`python scripts/make-icons.py`.

## Estrutura

```
index.html              marcação e CSS
privacidade.html        política de privacidade (link no painel; exigida pela Play Store)
src/
  extract.js            PDF -> pedaços de texto com posição, fonte, negrito + lista de desenho (ops)
  layout.js             pedaços -> linhas (blocos) na ordem de leitura; detecta 2 colunas
  pipeline.js           liga tudo; CONTRATO DOS FILTROS no comentário do topo
  segment.js            blocos -> frases para falar (hífen, abreviações, títulos, legendas)
  settings.js           configurações padrão
  filters/
    figures.js          texto dentro de figuras (pula) e legendas (lê)
    headers.js          cabeçalho/rodapé repetido, número de página, notas de rodapé, metadados
    titles.js           títulos de seção (pausa, pula ou lê)
    references.js       pula a seção de referências até o apêndice
    citations.js        tira [12], (Autor, 2020), URLs, DOIs só da fala
  tts/webspeech.js      voz do navegador (interface: listVoices, speak, cancel)
  ui/app.js             interface: abrir, desenhar, tocar, destacar, rolar
  ui/settings-panel.js  painel de configurações
  ui/pwa.js             service worker, botão Instalar, aviso de atualização, abrir PDF pelo sistema
test/
  report.mjs            relatório por página: [LIDO] / [TITULO] / [PULADO: motivo]
  check-a.mjs           testes dos filtros de texto (headers, titles, references, citations)
  check-b.mjs           testes do filtro de figuras
  e2e.py                Chrome headless com voz falsa: abre, toca, registra o que seria falado
  e2e_c.py              testes do painel de configurações + screenshots desktop/celular
  e2e_layout.py         páginas de tamanhos diferentes e figuras de tradução, no navegador
  e2e_pwa.py            manifest, ícones, service worker, sem pedidos externos, uso offline
  check-sw.mjs          falha se a lista de pré-cache do sw.js estiver desatualizada
  e2e_neural.py         voz do Narrador: download, áudio real, silêncio entre frases, offline
  e2e_robust.py         PDF com senha, arquivo inválido, voz falhando, fala travada em 2º plano
                        (não precisa de fixtures; o PDF com senha vem de make_locked_pdf.py)
index.html / manifest.webmanifest / sw.js / icons/ / vendor/   PWA (pdf.js e fontes locais)
scripts/
  build-sw.mjs          reescreve lista e versão do pré-cache em sw.js
  make-icons.py         gera os PNG dos ícones a partir dos SVG
.github/workflows/pages.yml   publicação no GitHub Pages
```

Fluxo: `extract` → `layout` → filtros (`figures`, `headers`, `titles`, `references`) → `segment`
(com `citations.transformSpeech`) → interface. Filtros só marcam blocos (`role`, `skip`, `reason`,
pausas); nunca reordenam nem apagam.

## Testes

Os PDFs de teste NÃO estão no repositório (direitos autorais). Copie para `fixtures/`:

- o livro de Darwiche (*Modeling and Reasoning with Bayesian Networks*)
- os artigos, original e tradução PT-BR: TRACE, Ctrl-G, Chain-of-Thought, ReAct (SYNERGIZING...),
  Causal Reasoning and LLM; e Self-Consistency (só o original)

Os nomes de arquivo esperados estão em `test/check-a.mjs` e `test/check-b.mjs`.

```
npm test                                   # check-a + check-b + check-sw
node test/report.mjs trace                 # relatório em report/ (filtra por nome)
node test/report.mjs darwiche 28-35        # só algumas páginas
python3 test/e2e.py fixtures/trace-paper.pdf 1 4
python3 test/e2e_c.py
python3 test/e2e_pwa.py
python3 test/e2e_robust.py
```

Os testes ponta a ponta precisam de `pip install playwright` e de um Chrome ou Edge instalado
(`test/browser.py` acha sozinho; para outro caminho, use a variável `CHROME`).
`python test/e2e_layout.py` confere páginas de tamanhos diferentes (Darwiche) e figuras de uma
tradução no navegador. No Windows, use `python` no lugar de `python3`.

## Estado atual

Pronto: Fase 0 (módulos + testes), frentes A (limpeza do texto), B (figuras) e C (configurações), PWA da frente D (offline, instalável, GitHub Pages),
mais as correções de 04/12/2026. Testes: check-a 137/137, check-b 56/56, e2e_c 29/29,
e2e_layout 7/7.

Corrigido em 04/12/2026:
- Destaque deslocado e página espremida em PDFs com páginas de tamanhos diferentes (livro do
  Darwiche: capa 235×387 pt, resto 446×713 pt). Agora cada página tem escala própria (`ui/app.js`).
- Título em duas linhas vira um título só, com uma pausa (`titles.js` marca `titleCont`,
  `segment.js` emenda).
- Bloco de autores da pág. 1 (nomes, afiliações, e-mails) é pulado com motivo "autores".
  Opção `skipAuthors` em `settings.js` (ainda sem controle no painel).
- PDFs traduzidos (página inteira como imagem de fundo, texto traduzido por cima): `extract.js`
  faz um mapa de onde há tinta na imagem e `figures.js` pula o texto que cai em cima dela; títulos
  de seção numerados em fonte menor voltam a ser detectados. O PDF é aberto com
  `isOffscreenCanvasSupported: false` para o navegador entregar os pixels da imagem (sem isso o
  mapa de tinta só funcionava no Node).
- Ordem de leitura errada em artigos com o carimbo vertical do arXiv na margem (ex.: Self-Consistency
  pág. 1 lia o topo da coluna direita no meio do resumo). Texto girado tinha a caixa medida como se
  fosse horizontal e "atravessava" o corredor entre colunas. Agora `extract.js` mede a caixa girada
  de verdade, `layout.js` tira os itens girados das linhas e da detecção de colunas (vão para o fim
  da página) e `headers.js` pula o carimbo ("carimbo do arXiv (margem)").
- Índices e expoentes (U₁, X₃, e^(−λt)) viravam linha própria ou grudavam na linha de baixo,
  e a prosa com variáveis era marcada como FÓRMULA e pulada (Darwiche pág. 116). Agora
  `layout.js` agrupa linhas pela baseline e prende sub/sobrescritos à linha deles; `segment.js` não
  conta palavras curtas (is, of, de…) como símbolo, não corta frase em reticências matemáticas
  ("U1, . . . , U4", falado "U1, …, U4") e separa fórmula em display (linha recuada com =, ∫, ∑…,
  depois de prosa terminada em "." ou ":") como frase própria de FÓRMULA.

Problemas conhecidos:
- Fórmula em display depois de prosa sem ":" ("That is, we now have" + fórmula) continua grudada
  na prosa e a frase toda vira FÓRMULA. O "∫" de operador grande fica antes do resto no texto.
- Limites de ∑ abaixo da linha às vezes grudam na prosa vizinha.
- Rótulo girado solto fora de uma figura detectada (ex.: "Solve rate (%)" no Chain-of-Thought) é
  lido no fim da página.
- Legenda de figura no topo da coluna é lida no meio da frase que vem da coluna anterior.
- Traduções: figura cujo texto também é imagem não tem o que pular; sobram falsos títulos em
  tabelas ("Método") e nas referências; a nota "Correspondência para: …" do TRACE traduzido é lida.
- Ao rolar por páginas de tamanho diferente da estimativa, a rolagem dá um pequeno salto quando
  a página é desenhada e ganha a altura real.

## Próximo: Frente D (voz neural)

O PWA está pronto (manifest, service worker, offline, instalável, publicação no GitHub Pages).
Falta a voz neural, que também não roda dentro do artifact do Claude (o download do modelo é
bloqueado) e usa a hospedagem própria:

1. `src/tts/neural.js` com a mesma interface de `tts/webspeech.js`: Kokoro (inglês, kokoro-js) e
   Piper (pt-BR), via WebAssembly ou WebGPU quando houver.
2. O modelo é baixado uma vez, com barra de progresso, e fica em cache (o service worker de hoje só
   guarda o app; o modelo teria cache próprio). A voz do sistema continua como alternativa.
3. Gerar o áudio da próxima frase enquanto a atual toca (alvo: no máximo 300 ms de silêncio entre
   frases numa GPU de 6 GB).

## Licença

Copyright (C) 2026 Victor Ragazzi

Este programa é software livre: você pode redistribuí-lo e/ou modificá-lo sob os termos da
GNU General Public License, publicada pela Free Software Foundation, na versão 3 da licença ou
(a seu critério) qualquer versão posterior. Ele é distribuído na esperança de ser útil, mas SEM
NENHUMA GARANTIA. Veja o arquivo [LICENSE](LICENSE).

Componentes de terceiros mantêm as próprias licenças: pdf.js (Apache-2.0, `vendor/pdfjs/LICENSE`),
fontes Inter e Literata (OFL, `vendor/fonts/`), onnxruntime-web (MIT, `vendor/onnxruntime/LICENSE.txt`),
piper-phonemize (MIT) e espeak-ng (GPL-3.0, `vendor/piper/LICENSE.txt`). Vozes: Faber e Cadu (CC0),
LJSpeech (domínio público).
