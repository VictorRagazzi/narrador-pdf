# Próximos passos

Estado em 04/12/2026: primeira versão publicada (PWA offline, GitHub Pages). Testes: check-a 135,
check-b 56/56, check-sw ok, e2e_c 29/29, e2e_layout 7/7, e2e_pwa 23/23.

Uma auditoria visual (print da página com o modo depuração × o que o app fala) achou os problemas
abaixo, em ordem de prioridade.

## 1. Tabelas, pseudocódigo, índice remissivo e sumário (em andamento)
- Corpo de tabela é lido como prosa/FÓRMULA (quase todos os artigos; Tabelas 2.1 e 3.1 e CPTs do
  livro). Desejado: ler a legenda, pular o corpo (reason 'tabela'), sem engolir a prosa vizinha.
- Pseudocódigo ("Algorithm 1 … 1: Y←X − Z 2: …") lido como uma frase só (31 págs. do livro).
- Listagens de código com número de linha (Causal p52, ReAct p22).
- Índice remissivo do livro (págs. 555-562) lido inteiro, colunas intercaladas.
- Sumário / lista de figuras: entradas com número de página viram TITULO ou LIDO.
- Trabalho parcial de um agente (não revisado, interrompido): `../narrador-pdf-wip/`
  (`tabelas-wip.patch`, `tables.js`, `toc.js`). Revisar antes de aproveitar.

## 2. Fluxo das frases
- Frase cortada na virada de página (309 de 543 págs. do livro terminam sem ponto). Juntar o fim de
  uma página com o começo da próxima (pipeline/segment + speakLoop em `ui/app.js`), hífen incluso.
- Legenda de figura de outra coluna lida no meio de frase/palavra ("symbol map-" [legenda] "ping
  error", CoT p5; Fig. 1 do ConCoRD).
- Marca de nota de rodapé grudada ("February 20224", "Ctrl-G2"); notas com URL lidas.
- Número de exercício ("2.1.") vira FÓRMULA própria (57 págs. do livro); "1."/"2." de lista colam na
  frase anterior; bullet "" no começo de frase.
- Sobras de fórmula em display (limites de ∑/∫, numeradores) coladas na prosa; fórmula depois de
  prosa sem ":" continua grudada.

## 3. Outros
- Símbolos do TeX perdidos/trocados (Δ some, Γ vira "Ŵ", barra de complemento some) — `extract.js`.
- Traduções do Google: títulos falsos no meio de frase, colunas misturadas, "ÿ" no lugar de ∗ → ↓.
- Opção `skipAuthors` sem controle no painel de configurações.
- Rolagem dá um pequeno salto em páginas de tamanho diferente da estimativa.

## 4. Lojas
- Google Play (`com.trigoxa.narrador`): conta ativa no Play Console, AAB enviado, política de
  privacidade, ficha, prints e imagem de destaque prontos, teste fechado configurado (grupo
  `https://groups.google.com/g/narrator-pdf`, opt-in
  `https://play.google.com/apps/testing/com.trigoxa.narrador`, loja
  `https://play.google.com/store/apps/details?id=com.trigoxa.narrador`). Falta: concluir os 14 dias
  de teste fechado (12 testadores), confirmar `assetlinks.json` com SHA-256 do Google em
  `VictorRagazzi.github.io` e promover para produção.
- App Store: US$ 99/ano, precisa de Mac; Apple costuma recusar app que é só um site.
- Voz: o app usa as vozes do navegador (Edge tem as "Natural" da Microsoft). Voz neural própria
  (Kokoro/Piper, `src/tts/neural.js`) fica como extra.

Lembrete: mudou algo em `src/`, `vendor/`, `icons/`, `index.html` ou no manifest → `npm run build-sw`.
