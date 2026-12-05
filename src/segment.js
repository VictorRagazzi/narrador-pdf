// segment.js
// Transforma os blocos (linhas) de uma página em FRASES para falar.
//
// - Blocos com skip=true não entram na fala; viram entradas {skipped:true} (no fim da lista) para o modo de depuração.
// - Títulos viram uma frase só, com pausa antes e depois. Título de várias linhas (bloco com
//   titleCont, marcado por titles.js) é emendado na mesma frase: uma pausa só.
// - Linhas de corpo são emendadas; hífen no fim da linha junta a palavra ("exam-" + "ple" = "example").
// - Cada frase guarda as caixas dos pedaços do PDF que ela cobre (para destacar na tela).
// - speechTransforms: funções (texto, settings) => texto aplicadas só no que vai para a voz
//   (ex.: remover citações [12]). O texto mostrado na tela continua o original.

// Palavras curtas de verdade (en/pt/es): não contam como "pedaço de símbolo" em isMath.
// Sem isso, prosa com muitas variáveis ("X1 is the XOR of U1 and U3") parecia fórmula.
const SHORT_WORDS = new Set(('a i an as at be by do if in is it no of on or so to up we he me my us am ' +
  'e o os um de da do em na no se é ou ao já eu tu te el la un en y al lo su').split(' '));

export function isMath(t) {
  const ns = t.replace(/\s/g, '');
  if (ns.length < 4) return false;
  const letters = (ns.match(/\p{L}/gu) || []).length;
  const toks = t.trim().split(/\s+/);
  const tiny = toks.filter(w => w.length <= 2 && !SHORT_WORDS.has(w.toLowerCase())).length;
  const pua = (t.match(/[-]/g) || []).length;
  return letters / ns.length < 0.6 || (toks.length >= 4 && tiny / toks.length > 0.55) || pua > 2;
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

// Na fala, reticências viram "…" (a voz não faz pausa de fim de frase): "U1, …, U4"
function cleanSpeech(t) {
  return t.replace(/[-]/g, ' ').replace(ELLIPSIS, '…').replace(/\s+/g, ' ').trim();
}

// Divide [a,b) em frases. Ponto final só conta se vier seguido de espaço (evita "3.14").
function sentenceRanges(text) {
  const out = [];
  const re = /[\s\S]+?(?:[.!?…]+["'”’)\]]*(?=\s|$)|$)/g;
  const masked = maskEllipses(text);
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
function columnMargins(blocks) {
  const byCol = new Map();
  for (const bl of blocks) {
    if (bl.skip || bl.role !== 'corpo' || bl.text.trim().length < 45 || !bl.ranges.length) continue;
    const m = byCol.get(bl.column) || { lefts: [], right: -Infinity };
    m.lefts.push(Math.min(...bl.ranges.map(r => r.box.x)));
    m.right = Math.max(m.right, ...bl.ranges.map(r => r.box.x + r.box.w));
    byCol.set(bl.column, m);
  }
  for (const m of byCol.values()) {
    m.lefts.sort((a, b) => a - b);
    m.left = m.lefts[Math.floor(m.lefts.length / 2)];
  }
  return byCol;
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

function makeSentence(text, mapped, a, b, role, settings, speechTransforms) {
  const raw = text.slice(a, b);
  if (!/[\p{L}\p{N}]/u.test(raw)) return null;
  if (/^\s*\d{1,4}\s*$/.test(raw)) return null; // número solto

  let speech = cleanSpeech(raw);
  for (const fn of speechTransforms) speech = fn(speech, settings);
  speech = cleanSpeech(speech);

  const boxes = mapped.filter(r => r.b > a && r.a < b).map(r => r.box);
  return {
    text: raw.trim(),
    speech: speech,
    boxes: boxes,
    math: role === 'corpo' && isMath(raw),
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

  const flushRun = () => {
    if (!text) return;
    for (const [a, b] of sentenceRanges(text)) {
      const s = makeSentence(text, mapped, a, b, runRole, settings, speechTransforms);
      if (s) out.push(s);
    }
    text = '';
    mapped = [];
  };

  const margins = columnMargins(blocks);
  for (const bl of blocks) {
    // número sozinho depois de um vão na linha (página no sumário, número de equação): não fala
    if (!bl.skip && bl.gapPart && /^\s*\(?([ivxlcdm]+|\d{1,4}(\.\d+)*)\)?\s*$/i.test(bl.text)) {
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

    // emenda com a linha anterior
    if (text) {
      if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(bl.text.trimStart())) {
        text = text.slice(0, -1); // remove o hífen de quebra de linha
      } else if (!/\s$/.test(text)) {
        text += ' ';
      }
    }
    const offset = text.length;
    text += bl.text;
    for (const r of bl.ranges) mapped.push({ a: r.a + offset, b: r.b + offset, box: r.box });
  }
  flushDisplay();
  flushRun();
  flushTitle();
  return out.concat(skippedOut);
}
