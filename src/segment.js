// segment.js
// Transforma os blocos (linhas) de uma página em FRASES para falar.
//
// - Blocos com skip=true não entram na fala; viram entradas {skipped:true} (no fim da lista) para o modo de depuração.
// - Títulos viram uma frase só, com pausa antes e depois. Título de várias linhas (bloco com
//   titleCont, marcado por titles.js) é emendado na mesma frase: uma pausa só.
// - Linhas de corpo são emendadas; hífen no fim da linha junta a palavra ("exam-" + "ple" = "example").
// - Estrutura que vira pausa (frase nova + LINE_PAUSE ms depois):
//     · item de lista (•, 1., (a), – ...): cada item é uma frase; o marcador "•" não é falado,
//       número e letra são ("1, ...");
//     · quebra de linha intencional: a linha acaba antes da margem com espaço para a 1ª palavra da
//       linha seguinte (lista sem marcador, fim de parágrafo sem ponto, linhas soltas);
//     · linha de tabela/sumário (pedaços separados por vão grande): cada linha é uma frase, e entre
//       as células a voz faz a pausa de uma vírgula.
// - Cada frase guarda as caixas dos pedaços do PDF que ela cobre (para destacar na tela).
// - speechTransforms: funções (texto, settings) => texto aplicadas só no que vai para a voz
//   (ex.: remover citações [12]). O texto mostrado na tela continua o original.

// Palavras curtas de verdade (en/pt/es): não contam como "pedaço de símbolo" em isMath.
// Sem isso, prosa com muitas variáveis ("X1 is the XOR of U1 and U3") parecia fórmula.
const SHORT_WORDS = new Set(('a i an as at be by do go if in is it no of on or so to up we he me my us am ' +
  'e o os um de da do em na no se é ou ao já eu tu te el la un en y al lo su').split(' '));

const MATH_SIGNS = /[=<>+−×÷±∑∏∫∂∇∈∉≤≥≈≠≡∝∧∨¬→←↔⇒⇔∀∃⊂⊆⊃∪∩^|√∞′ÿ\p{Script=Greek}]/u; // ÿ: símbolo quebrado em PDF traduzido

export function isMath(t) {
  const ns = t.replace(/\s/g, '');
  if (ns.length < 4) return false;
  // quantidade com unidade ("200 g", "1/2 xíc.", "30 min"): não é fórmula
  if (/^\s*[\d.,/½¼¾⅓⅔]+\s*\p{L}{1,5}\.?\s*$/u.test(t)) return false;
  const letters = (ns.match(/\p{L}/gu) || []).length;
  // sem nenhum operador nem letra grega, algarismos e pontuação não fazem uma fórmula
  // ("Answer: 1916 (Label: 1909)", "Toxicidade 0,386 0,007"): a proporção de letras é medida sem eles
  const plain = !MATH_SIGNS.test(t);
  const base = plain ? ns.replace(/[\d.,:;()%$/'"’”-]/g, '').length : ns.length;
  const toks = t.trim().split(/\s+/);
  const tiny = toks.filter(w => w.length <= 2 && !SHORT_WORDS.has(w.toLowerCase())).length;
  const pua = (t.match(/[-]/g) || []).length;
  return (base > 0 && letters / base < 0.6) || (toks.length >= 4 && tiny / toks.length > 0.55) || pua > 2;
}

// Reticências matemáticas: ". . ." (com espaços), "..." e "…"
const ELLIPSIS = /(?:\.\s?){2,}\.|\.{3}|…/g;

// Reticências no meio de uma lista ou de uma frase não terminam a frase: "the bits U1, . . . , U4 are ..."
// (vêm antes de vírgula, ponto e vírgula, fecha-parêntese, operador ou palavra em minúscula).
// Devolve o texto com esses pontos trocados por "·" (mesmo tamanho), só para achar o fim das frases.
function maskEllipses(text) {
  return text.replace(ELLIPSIS, (m, off) => {
    const rest = text.slice(off + m.length);
    // fileira longa de pontos (sumário) não é reticências
    const dots = m.replace(/[^.…]/g, '').length;
    return dots <= 4 && /^\s*(?:[,;)\]∧∨∪∩+\-−×=<>]|\p{Ll})/u.test(rest) ? m.replace(/[.…]/g, '·') : m;
  });
}

// Pausa depois de um item de lista, de uma linha de tabela ou de uma quebra de linha intencional (ms).
export const LINE_PAUSE = 250;

// Marcadores gráficos de lista (inclui os da fonte Symbol/Wingdings, que vêm na área de uso privado).
const BULLETS = '•●◦▪▫▸►‣○■□➢➤✓✔❖\uF0B7\uF0A7\uF0D8\uF0FC\uF076\uF0A8';
const BULLET_START = new RegExp('^\s*[' + BULLETS + ']\s*', 'u');
const BULLET_ANY = new RegExp('\s*[' + BULLETS + ']+\s*', 'gu');
// Marcadores que também aparecem no meio de uma frase quebrada ("and then\n(2) computes"):
// só valem como item com confirmação (ver segmentBlocks).
//   1. 1) (1)   a) (a)   (ii) ii)   – — - * ·
const WEAK_MARKER = /^\s*(?:(\d{1,2})[.)]|\((\d{1,2})\)|\(?([a-z])\)|\(?([ivx]{1,5})\)|([-–—*·]))\s+/u;

function romanToInt(r) {
  const v = { i: 1, v: 5, x: 10 };
  let n = 0;
  for (let k = 0; k < r.length; k++) {
    const a = v[r[k]];
    const b = v[r[k + 1]] || 0;
    n += a < b ? -a : a;
  }
  return n;
}

// Marcador de item no começo da linha: { len, label, weak } ou null.
// len = caracteres do marcador (com espaços); label = o que a voz fala no lugar dele.
export function listMarker(line) {
  const s = BULLET_START.exec(line);
  if (s) return /[\p{L}\p{N}]/u.test(line.slice(s[0].length)) ? { len: s[0].length, label: '', weak: false } : null;
  const m = WEAK_MARKER.exec(line);
  if (!m) return null;
  const rest = line.slice(m[0].length);
  if (m[5]) {
    // traço, asterisco e ponto do meio: só se vier texto (não "· p(x) · w(x)" nem "- 1")
    if (!/^["“'‘(]?\p{L}/u.test(rest) || isMath(rest)) return null;
    return { len: m[0].length, label: '', weak: true };
  }
  if (!/[\p{L}\p{N}]/u.test(rest)) return null;
  const label = m[1] || m[2] || m[3] || String(romanToInt(m[4]));
  return { len: m[0].length, label: label + ', ', weak: true };
}

// Na fala, reticências viram "…" (a voz não faz pausa de fim de frase): "U1, …, U4".
// Marcador de lista no meio do texto ("A • B • C") vira vírgula; no começo ou no fim, some.
function cleanSpeech(t) {
  return t.replace(BULLET_ANY, ', ')
    .replace(/[\uE000-\uF8FF]/g, ' ').replace(ELLIPSIS, '…').replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',').replace(/([,;:.!?])(?:\s*,)+/g, '$1')
    .replace(/^[\s,]+|[\s,]+$/g, '').trim();
}

// Divide [a,b) em frases. Ponto final só conta se vier seguido de espaço (evita "3.14").
// protect: os primeiros caracteres (marcador de item "1.") nunca terminam frase.
function sentenceRanges(text, protect) {
  const out = [];
  const re = /[\s\S]+?(?:[.!?…]+["'”’)\]]*(?=\s|$)|$)/g;
  let masked = maskEllipses(text);
  if (protect) masked = masked.slice(0, protect).replace(/[.!?]/g, '·') + masked.slice(protect);
  let m;
  while ((m = re.exec(masked)) !== null) {
    if (!m[0]) {
      re.lastIndex++;
      if (re.lastIndex > text.length) break;
      continue;
    }
    let a = m.index;
    const b = a + m[0].length;
    // frases enormes: quebra em vírgula/ponto e vírgula/espaço
    while (b - a > 280) {
      const seg = text.slice(a, a + 260);
      let cut = Math.max(seg.lastIndexOf(', '), seg.lastIndexOf('; '));
      if (cut < 80) cut = seg.lastIndexOf(' ');
      if (cut < 40) cut = 260;
      out.push([a, a + cut + 1]);
      a = a + cut + 1;
    }
    out.push([a, b]);
  }
  return mergeAbbreviations(text, out);
}

// Não termina frase depois de abreviações comuns ("et al.", "e.g.", "Fig.", "Eq." ...).
const ABREVIACOES = /(?:\bet al|\be\.g|\bi\.e|\bFigs?|\bEqs?|\bvs|\bcf|\bSec|\bNo|\bDr|\bProf|\bSr|\bSra|\bp|\bpp|\bvol|\bapprox|\bresp)\.\s*$/i;
function mergeAbbreviations(text, ranges) {
  const out = [];
  for (const r of ranges) {
    const prev = out[out.length - 1];
    if (prev && ABREVIACOES.test(text.slice(prev[0], prev[1])) && r[1] - prev[0] < 400) {
      prev[1] = r[1];
    } else {
      out.push([r[0], r[1]]);
    }
  }
  return out;
}

// Fórmula em display: linha própria, afastada das duas margens do texto da coluna, com operador
// matemático e quase sem palavras. Prosa com variáveis (U1, X3) e fórmula inline (dentro de uma
// linha de texto, sem recuo) não entram aqui.
const MATH_OPERATORS = /[=∫∑∏≤≥≈≠∈∂±∞→⇒⇔∧∨¬∀∃⊂⊆∪∩]/u;
const lineLeft = bl => Math.min(...bl.ranges.map(r => r.box.x));
const lineRight = bl => Math.max(...bl.ranges.map(r => r.box.x + r.box.w));

// Margens de cada coluna, medidas nas linhas de corpo:
//   left  = mediana das esquerdas das linhas longas; right = a direita mais distante delas;
//   lineEnd = onde uma linha cheia termina (percentil 80 das linhas longas, para uma URL que
//             sai da margem não puxar a conta; numa página só de linhas curtas, a mais comprida).
function columnMargins(blocks) {
  const byCol = new Map();
  for (const bl of blocks) {
    if (bl.skip || bl.role !== 'corpo' || !bl.ranges.length) continue;
    const m = byCol.get(bl.column) || { lefts: [], rights: [], right: -Infinity, anyRight: -Infinity, anyLeft: Infinity };
    byCol.set(bl.column, m);
    m.anyRight = Math.max(m.anyRight, lineRight(bl));
    m.anyLeft = Math.min(m.anyLeft, lineLeft(bl));
    if (bl.text.trim().length < 45) continue;
    m.lefts.push(lineLeft(bl));
    m.rights.push(lineRight(bl));
    m.right = Math.max(m.right, lineRight(bl));
  }
  for (const m of byCol.values()) {
    m.lefts.sort((a, b) => a - b);
    m.rights.sort((a, b) => a - b);
    m.left = m.lefts.length ? m.lefts[Math.floor(m.lefts.length / 2)] : m.anyLeft;
    m.lineEnd = m.rights.length >= 3 ? m.rights[Math.floor(m.rights.length * 0.8)] : m.anyRight;
  }
  return byCol;
}

// A linha `prev` foi quebrada de propósito antes de `bl`? (fim de parágrafo, item de lista sem
// marcador, linha solta). Primeiro: sobra, depois dela, espaço para a 1ª palavra de `bl` (o texto
// corrido só quebra quando a próxima palavra não cabe). Isso sozinho não basta: o resumo e as caixas
// são mais estreitos que a coluna, e PDF traduzido por máquina deixa linhas curtas no meio da frase.
// Por isso, se a linha não termina em pontuação (closed=false), ela ainda precisa ser curta (menos
// de 40% da coluna e até 5 palavras) e a seguinte também ser curta ou não começar com minúscula
// ("ovo / leite / carne"). Linha que termina em pontuação seguida de uma linha curta é sempre quebra.
// Não conta: palavra hifenizada, troca de coluna, e texto contornando uma figura (linha longa
// terminando no mesmo x que a de baixo).
function isLineBreak(prev, bl, margins, closed) {
  if (!prev || !prev.ranges.length || !bl.ranges.length || prev.column !== bl.column) return false;
  if (/\p{L}-$/u.test(prev.text.trimEnd())) return false;
  const m = margins.get(prev.column);
  if (!m || !isFinite(m.lineEnd)) return false;
  const fs = prev.fontSize || 10;
  const colW = m.lineEnd - m.left;
  // linha de item (curta em largura e em palavras); texto estreito ao lado de uma figura tem
  // linhas curtas em largura, mas com muitas palavras
  const item = b => lineRight(b) - lineLeft(b) < 0.4 * colW && b.text.trim().split(/\s+/).length <= 5;
  // linha que fecha com pontuação ("...os ingredientes:") seguida de uma linha de item: quebra,
  // mesmo que a de cima ocupe a largura toda
  if (closed && item(bl)) return true;
  const word = bl.text.trimStart().split(/\s+/)[0] || '';
  const r0 = bl.ranges[0];
  const charW = Math.min(0.8 * fs, Math.max(0.3 * fs, r0.box.w / Math.max(1, r0.b - r0.a)));
  const room = m.lineEnd - lineRight(prev);
  if (room <= (word.length + 1) * charW + 0.5 * fs) return false;
  const prevW = lineRight(prev) - lineLeft(prev);
  if (prevW > 0.6 * colW && Math.abs(lineRight(bl) - lineRight(prev)) < fs) return false;
  if (closed) return true;
  return item(prev) && (item(bl) || !/^\p{Ll}/u.test(bl.text.trimStart()));
}

function isDisplayFormula(bl, margins) {
  if (bl.skip || bl.role !== 'corpo' || bl.gapPart || !bl.ranges.length) return false;
  const m = margins.get(bl.column);
  if (!m || m.lefts.length < 3) return false;
  const text = bl.text;
  if (!MATH_OPERATORS.test(text)) return false;
  const x0 = Math.min(...bl.ranges.map(r => r.box.x));
  const x1 = Math.max(...bl.ranges.map(r => r.box.x + r.box.w));
  const fs = bl.fontSize || 10;
  if (x0 - m.left < 2.5 * fs || m.right - x1 < 2.5 * fs) return false;
  // quase sem palavras: letras de palavras latinas com 4+ letras são minoria
  const letters = (text.match(/\p{L}/gu) || []).length;
  const wordLetters = (text.match(/[A-Za-z]{4,}/g) || []).join('').length;
  return letters === 0 || wordLetters / letters < 0.5;
}

// opts (opcional), para trechos de corpo:
//   marker = { len, label }: o texto começa com um marcador de item; a voz fala label no lugar dele.
//   cells  = posições (em text) onde começa uma célula de tabela: a voz faz pausa de vírgula ali.
function makeSentence(text, mapped, a, b, role, settings, speechTransforms, opts) {
  const raw = text.slice(a, b);
  if (!/[\p{L}\p{N}]/u.test(raw)) return null;
  if (/^\s*\d{1,4}\s*$/.test(raw)) return null; // número solto

  // texto para a voz: sem o marcador e com vírgula entre células
  let head = '';
  let from = a;
  const marker = opts && opts.marker;
  if (marker && a < marker.len) {
    head = marker.label;
    from = marker.len;
  }
  let body = '';
  let pos = from;
  for (const c of (opts && opts.cells) || []) {
    if (c <= from || c >= b) continue;
    body += text.slice(pos, c);
    if (!/[,;:.!?]\s*$/.test(body)) body = body.trimEnd() + ', ';
    pos = c;
  }
  body += text.slice(pos, b);
  if (!/[\p{L}\p{N}]/u.test(body)) return null; // só o marcador

  let speech = cleanSpeech(body);
  for (const fn of speechTransforms) speech = fn(speech, settings);
  speech = cleanSpeech(head + speech);

  const boxes = mapped.filter(r => r.b > a && r.a < b).map(r => r.box);
  return {
    text: raw.trim(),
    speech: speech,
    boxes: boxes,
    math: role === 'corpo' && isMath(text.slice(from, b)),
    role: role,
    pauseBefore: 0,
    pauseAfter: 0,
    skipped: false,
  };
}

export function segmentBlocks(blocks, settings, speechTransforms) {
  speechTransforms = speechTransforms || [];
  const out = [];

  // junta uma sequência de blocos de corpo/legenda num texto só e divide em frases
  let text = '';
  let mapped = [];
  let runRole = 'corpo';
  const skippedOut = [];

  // título em andamento (pode ganhar mais linhas): { text, ranges, pauseBefore, pauseAfter }
  let title = null;
  const flushTitle = () => {
    if (!title) return;
    const s = makeSentence(title.text, title.ranges, 0, title.text.length, 'titulo', settings, speechTransforms);
    if (s) {
      s.pauseBefore = title.pauseBefore;
      s.pauseAfter = title.pauseAfter;
      out.push(s);
    }
    title = null;
  };

  // fórmula em display em andamento (linhas seguidas viram uma frase só): { text, ranges }
  let display = null;
  const flushDisplay = () => {
    if (!display) return;
    const s = makeSentence(display.text, display.ranges, 0, display.text.length, 'corpo', settings, speechTransforms);
    if (s) {
      s.math = true;
      out.push(s);
    }
    display = null;
  };

  // estrutura do trecho em andamento:
  //   runItem = marcador do item de lista que abre o trecho ({ len, label, weak, x }) ou null
  //   cells   = onde começa cada célula de tabela (pausa de vírgula na fala)
  //   prevBl  = última linha emendada (para ver se a quebra de linha foi de propósito)
  let runItem = null;
  let cells = [];
  let prevBl = null;
  // pause: ms depois da última frase (quebra de estrutura: item, linha de tabela, parágrafo)
  const flushRun = (pause) => {
    if (!text) return;
    const opts = { marker: runItem, cells: cells };
    let last = null;
    for (const [a, b] of sentenceRanges(text, runItem ? runItem.len : 0)) {
      const s = makeSentence(text, mapped, a, b, runRole, settings, speechTransforms, opts);
      if (s) out.push(last = s);
    }
    if (last && pause) last.pauseAfter = Math.max(last.pauseAfter, pause);
    text = '';
    mapped = [];
    cells = [];
    runItem = null;
  };

  const margins = columnMargins(blocks);
  // número sozinho depois de um vão na linha (página no sumário, número de equação): não fala
  const loneNumber = bl => bl.gapPart && /^\s*\(?([ivxlcdm]+|\d{1,4}(\.\d+)*)\)?\s*$/i.test(bl.text);
  // pedaço depois de um vão que vai ser falado: célula de tabela
  const isCell = bl => !!bl && bl.gapPart && !bl.skip && !loneNumber(bl) && bl.role === 'corpo';
  // linhas visuais: índice do 1º pedaço de cada linha, e se a linha tem células faladas
  const starts = [];
  const startOf = new Map(); // bloco -> índice do 1º pedaço da linha dele
  for (let k = 0; k < blocks.length; k++) {
    if (!blocks[k].gapPart || !starts.length) starts.push(k);
    startOf.set(blocks[k], starts[starts.length - 1]);
  }
  // (célula = pedaço curto, até 6 palavras: duas caixas de texto lado a lado também têm um vão no
  // meio da linha, mas são prosa e não tabela)
  const words = bl => bl.text.trim().split(/\s+/).length;
  const hasCells = new Map();
  for (const k of starts) {
    let c = false;
    let shortParts = words(blocks[k]) <= 6;
    for (let j = k + 1; j < blocks.length && blocks[j].gapPart; j++) {
      if (isCell(blocks[j])) c = true;
      if (words(blocks[j]) > 6) shortParts = false;
    }
    hasCells.set(k, c && shortParts);
  }
  const lineStart = bl => startOf.get(bl);
  // tabela = pelo menos duas linhas seguidas com células (uma linha só com um pedaço solto à
  // direita é rótulo de figura ou nota, não tabela)
  const inTable = k => {
    if (!hasCells.get(k)) return false;
    const n = starts.indexOf(k);
    return (n > 0 && hasCells.get(starts[n - 1])) || (n + 1 < starts.length && hasCells.get(starts[n + 1]));
  };
  for (let i = 0; i < blocks.length; i++) {
    const bl = blocks[i];
    if (!bl.skip && loneNumber(bl)) {
      bl.skip = true;
      bl.reason = 'número solto';
    }
    if (bl.skip) {
      // Não interrompe a frase: um rótulo de figura ou um cabeçalho no meio de um
      // parágrafo não deve partir a frase em duas. O trecho pulado vai para a lista de depuração.
      skippedOut.push({
        text: bl.text.trim(), speech: '', boxes: bl.ranges.map(r => r.box),
        math: false, role: bl.role, skipped: true, reason: bl.reason,
        pauseBefore: 0, pauseAfter: 0,
      });
      continue;
    }

    if (bl.role === 'titulo') {
      if (bl.titleCont && title) {
        // continuação do título: emenda (hífen de quebra junta a palavra)
        if (/\p{L}-$/u.test(title.text) && /^\p{Ll}/u.test(bl.text.trimStart())) title.text = title.text.slice(0, -1);
        else if (!/\s$/.test(title.text)) title.text += ' ';
        const offset = title.text.length;
        title.text += bl.text;
        for (const r of bl.ranges) title.ranges.push({ a: r.a + offset, b: r.b + offset, box: r.box });
        title.pauseAfter = bl.pauseAfter;
        continue;
      }
      flushDisplay();
      flushRun();
      flushTitle();
      title = {
        text: bl.text, ranges: bl.ranges.slice(),
        pauseBefore: bl.pauseBefore, pauseAfter: bl.pauseAfter,
      };
      continue;
    }
    flushTitle();

    // fórmula em display: frase própria (a prosa antes e depois não se junta a ela)
    // (só se a prosa de antes terminou a frase ou anunciou a fórmula com ":"; senão são limites
    // de somatório/integral no meio de um parágrafo, e a frase não pode ser cortada)
    if (isDisplayFormula(bl, margins) && (display || !text || /[.:;!?]["'”’)\]]*\s*$/.test(text))) {
      flushRun();
      if (display) {
        display.text += ' ';
        const offset = display.text.length;
        display.text += bl.text;
        for (const r of bl.ranges) display.ranges.push({ a: r.a + offset, b: r.b + offset, box: r.box });
      } else {
        display = { text: bl.text, ranges: bl.ranges.slice() };
      }
      continue;
    }
    // um número solto (limite de integral, expoente em linha própria) não interrompe a fórmula
    if (display && /^\s*\d{1,3}\s*$/.test(bl.text)) continue;
    flushDisplay();

    // legenda começa um trecho novo (não emenda com o corpo de cima)
    const role = bl.role === 'legenda' ? 'legenda' : 'corpo';
    if (role !== runRole) {
      flushRun();
      runRole = role;
    }

    // quebras de estrutura: item de lista, linha de tabela/sumário, quebra de linha intencional
    if (!bl.gapPart) {
      const fs = bl.fontSize || 10;
      const x = bl.ranges.length ? lineLeft(bl) : 0;
      const closed = /[.:;!?]["'”’)\]]*\s*$/.test(text);
      const lineBreak = !!text && isLineBreak(prevBl, bl, margins, closed);
      let marker = listMarker(bl.text);
      // marcador fraco ("1.", "(a)", "–") no começo da linha também aparece no meio de uma frase
      // quebrada: só vale se a frase de antes acabou, se a linha de antes foi quebrada de propósito,
      // ou se está alinhado com o item anterior da mesma lista
      if (marker && marker.weak && text && !closed && !lineBreak && !(runItem && x <= runItem.x + 0.5 * fs)) marker = null;
      // linha de tabela: começa uma frase nova se ela ou a linha de cima fazem parte de uma tabela
      const row = !!text && prevBl && (inTable(i) || inTable(lineStart(prevBl)));
      // fim do item: linha de volta à margem do marcador. Se o item usa recuo pendente (as linhas
      // de continuação ficam mais à direita que o marcador), isso basta; senão, só depois de uma
      // frase terminada (a continuação também começa na margem do marcador)
      const back = !!text && runItem && x <= runItem.x + 0.3 * fs;
      const itemEnd = back && (runItem.hanging || /[.!?]["'”’)\]]*\s*$/.test(text));
      if (runItem && !back && !marker && x > runItem.x + 0.5 * fs) runItem.hanging = true;
      if (marker || row || lineBreak || itemEnd) flushRun(LINE_PAUSE);
      if (marker) runItem = Object.assign({ x: x }, marker);
    }

    // emenda com a linha anterior
    if (text) {
      if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(bl.text.trimStart())) {
        text = text.slice(0, -1); // remove o hífen de quebra de linha
      } else if (!/\s$/.test(text)) {
        text += ' ';
      }
    }
    const offset = text.length;
    if (bl.gapPart && offset && inTable(lineStart(bl))) cells.push(offset);
    text += bl.text;
    for (const r of bl.ranges) mapped.push({ a: r.a + offset, b: r.b + offset, box: r.box });
    prevBl = bl;
  }
  flushDisplay();
  flushRun();
  flushTitle();
  return out.concat(skippedOut);
}
