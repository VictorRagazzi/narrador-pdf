// filters/titles.js
// Marca os TÍTULOS DE SEÇÃO (role 'titulo').
//
// Um bloco (= uma linha) é título quando é curto e:
//   - a fonte é bem maior que a do corpo da página (>= 1.15x), ou
//   - está todo em negrito e sozinho na linha, ou
//   - começa com numeração de seção ("2.3.2 Logical properties", "1. Introduction", "A. Appendix")
//     e a fonte é um pouco maior que o corpo (>= 1.08x) ou está em negrito.
//
// Título que ocupa mais de uma linha (título do artigo, seção longa) é UM título só: a segunda
// linha ganha block.titleCont = true e o segment.js junta as linhas numa frase só, com uma pausa
// antes e outra depois (a do primeiro e a do último bloco).
//
// Como cada título é um bloco próprio, marcar role 'titulo' já faz o segment.js falar o título
// como uma frase separada (sem grudar "1." em uma frase e "Introduction" em outra, e sem grudar
// o título na primeira frase do parágrafo).
//
// settings.titles:
//   'pause' -> lê o título com pausa de 600 ms antes e depois
//   'skip'  -> não lê o título
//   'read'  -> só marca (lê normal, sem pausa extra)
//
// Este arquivo também exporta funções usadas por headers.js e references.js.

// Tamanho de fonte do CORPO da página: a fonte mais comum, contando caracteres.
// Só conta linhas de "prosa" (com pelo menos 25 letras), para que tabelas, fórmulas e números
// soltos não puxem a conta. Se a página não tem prosa, conta todas as linhas.
export function bodyFontSize(blocks) {
  let size = modeFontSize(blocks, 25);
  if (!size) size = modeFontSize(blocks, 1);
  return size || 10;
}

function modeFontSize(blocks, minLetters) {
  const count = new Map();
  for (const b of blocks) {
    const n = (b.text.match(/\p{L}/gu) || []).length;
    if (n < minLetters) continue;
    // arredonda para 0.5 pt para juntar tamanhos quase iguais
    const key = Math.round(b.fontSize * 2) / 2;
    count.set(key, (count.get(key) || 0) + n);
  }
  let best = 0;
  let bestCount = -1;
  for (const [size, n] of count) {
    if (n > bestCount) {
      bestCount = n;
      best = size;
    }
  }
  return best;
}

// Fonte do corpo do DOCUMENTO: mesma conta, juntando várias páginas (até 40, espalhadas).
// Guardada em ctx.state.docBodyFont. Serve para páginas "estranhas" (só exercícios em fonte
// pequena, tabelas) não fazerem o texto normal parecer título.
export async function documentBodyFont(ctx) {
  if (ctx.state.docBodyFont) return ctx.state.docBodyFont;
  const n = ctx.numPages;
  const step = Math.max(1, Math.floor(n / 40));
  const all = [];
  for (let i = 0; i < n; i += step) {
    const layout = await ctx.getLayout(i);
    if (layout) for (const b of layout.blocks) all.push(b);
  }
  ctx.state.docBodyFont = bodyFontSize(all);
  return ctx.state.docBodyFont;
}

// Fonte do corpo usada para decidir títulos: a maior entre a da página e a do documento.
export function titleBodyFont(blocks, ctx) {
  const page = bodyFontSize(blocks);
  const doc = ctx && ctx.state && ctx.state.docBodyFont ? ctx.state.docBodyFont : 0;
  return Math.max(page, doc);
}

// Posição vertical do topo do bloco (o menor y das caixas).
export function blockTop(block) {
  let y = Infinity;
  for (const b of block.boxes) if (b.y < y) y = b.y;
  return y === Infinity ? 0 : y;
}

// Linha numerada como seção: "1 Introduction", "1. Introduction", "2.3.2 Logical properties",
// "A. Factorizability", "A Frequently Asked Questions", "B.1 Details".
export function hasSectionNumber(text) {
  const t = text.trim();
  // número seguido de aspas/parênteses: 'C.3 “Lab-vignettes”: A novel ...'
  if (/^([A-H]|\d{1,2})(\.\d{1,2}){1,3}\.?\s+[“"(]?\p{Lu}/u.test(t)) return true;
  if (/^\d{1,2}(\.\d{1,2}){0,3}\.?\s+\p{Lu}/u.test(t)) return true;
  if (/^[A-H](\.\d{1,2}){0,3}\.?\s+\p{Lu}(\p{Ll}|\p{Lu}{2})/u.test(t)) return true;
  return false;
}

// Negrito: o layout já marca block.bold, mas algumas fontes de negrito têm nomes que ele não
// reconhece (ex.: "NimbusRomNo9L-Medi" dos artigos NeurIPS). Aqui conto os caracteres de
// pedaços com nome de fonte de negrito/medium.
export function isBold(block) {
  if (block.bold) return true;
  if (!block.items || block.items.length === 0) return false;
  let boldChars = 0;
  let allChars = 0;
  for (const it of block.items) {
    const n = it.str.trim().length;
    allChars += n;
    if (/bold|black|heavy|semibold|demi|medi|CMBX|\.B$|-B$/i.test(it.realFontName || '')) boldChars += n;
  }
  return allChars > 0 && boldChars / allChars > 0.6;
}

// Palavras que no fim da linha indicam que a frase continua (não é título).
// (sem /i: "Appendix A" termina com "A" maiúsculo e é título)
const CONTINUATION_WORDS = /\s(the|of|and|to|in|for|with|a|an|on|by|from|is|are|o|os|as|de|da|do|das|dos|e|em|no|na|com|para|por|que|um|uma)$/;

// Seções conhecidas que alguns modelos escrevem em CAIXA ALTA com a fonte do corpo.
const KNOWN_SECTIONS = /^(abstract|resumo|introduction|introdução|references|bibliography|referências|acknowledge?ments?|agradecimentos|conclusions?|conclusão|appendix|apêndice|related work|discussion|discussão|limitations|ethics statement|reproducibility statement)$/i;

// Decide se um bloco parece título de seção. bodyFont = fonte do corpo da página.
export function looksLikeTitle(block, bodyFont, pageIndex) {
  const text = block.text.trim();
  if (text.length < 2 || text.length > 100) return false;

  // precisa ter letras (um número solto não é título)
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (letters < 3) return false;
  if (letters / text.replace(/\s/g, '').length < 0.5) return false;
  // precisa ter pelo menos uma palavra de verdade (3+ letras seguidas)
  if (!/\p{L}{3,}/u.test(text)) return false;
  // numeral romano sozinho ("iii", "xii") é número de página
  if (/^[ivxlcdm]+$/i.test(text)) return false;

  // linha numerada de algoritmo ("3: else", "13: end for")
  if (/^\d{1,3}:/.test(text)) return false;

  // título não tem muitas palavras
  const words = text.split(/\s+/).length;
  if (words > 14) return false;

  // título não termina com vírgula, ponto e vírgula ou hífen de quebra (é continuação de frase)
  if (/[,;-]$/.test(text)) return false;

  // muito símbolo de matemática -> é fórmula, não título
  const symbols = (text.match(/[=<>+∑∏∫≤≥⇒→∧∨¬|{}()^_]/g) || []).length;
  if (symbols >= 3) return false;

  // legenda de figura/tabela não é título
  if (/^(figure|fig\.|table|tabela|figura|algorithm|algoritmo)\s*[\dA-Z]/i.test(text)) return false;

  const numbered = hasSectionNumber(text);

  // "Pensamento 1:", "Pesquisar[Planícies]": rótulo de exemplo/trajetória (termina em dois-pontos
  // ou tem colchetes), não título. Acontece em apêndices de prompts e nas traduções, que mudam a
  // fonte de cada trecho. Título numerado e título do artigo (1ª página) ficam de fora da regra.
  if (!numbered && pageIndex !== 0 && (/:$/.test(text) || /\[.*\]/.test(text))) return false;

  // linha de sumário: "4 Marginal Tree Inference 16", "REFERENCES 44"
  if (/\s\d{1,4}$/.test(text) && (numbered || /^\p{Lu}/u.test(text))) {
    if (!/^(chapter|cap[ií]tulo|appendix|ap[eê]ndice|part|parte)\s+\d+$/i.test(text)) return false;
  }

  const ratio = block.fontSize / bodyFont;
  const bold = isBold(block);

  // "Appendix A", "Chapter 3", "Apêndice B": título com fonte do corpo ou maior
  if (/^(appendix|ap[eê]ndice|chapter|cap[ií]tulo|part|parte)\s+[A-Z0-9]{1,3}$/i.test(text) && (ratio >= 1.0 || bold)) return true;
  const upper = letters >= 4 && text === text.toUpperCase();

  // 1a) fonte MUITO maior que o corpo (títulos de capítulo, título do artigo).
  //     Na primeira página (título do artigo, que pode ter várias linhas) aceita qualquer linha.
  //     Nas outras, a linha não pode parecer frase ou entrada de bibliografia.
  if (ratio >= 1.3) {
    if (pageIndex === 0 || numbered) return true;
    const commas = (text.match(/,/g) || []).length;
    if (words <= 10 && commas < 2 && !/[.,]$/.test(text) && !CONTINUATION_WORDS.test(text)) return true;
    return false;
  }

  // 1b) fonte bem maior que o corpo, linha curta, não parece meio de frase
  if (ratio >= 1.15) {
    if (numbered) return true;
    if (words <= 8 && /^[\p{Lu}\d]/u.test(text) && !/\.$/.test(text) && !CONTINUATION_WORDS.test(text)) return true;
    return false;
  }

  // 2) numeração de seção em CAIXA ALTA (modelo ICLR usa versalete com fonte do corpo ou menor)
  if (numbered && upper && ratio >= 0.75) return true;

  // seção conhecida em CAIXA ALTA ("ABSTRACT", "REFERENCES")
  if (upper && KNOWN_SECTIONS.test(text) && ratio >= 0.75) return true;

  // numeração de seção + negrito com fonte um pouco menor que o corpo: é título. Acontece em PDFs
  // traduzidos, onde a tradução encolhe a fonte de cada trecho para caber ("5.2 Resultados" em 6.5 pt
  // com corpo em 6.9 pt) e o negrito é o único sinal que sobra. (Cabeçalho corrido numerado em
  // negrito já foi pulado pelo headers.js antes.)
  if (numbered && bold && ratio >= 0.8) return true;

  // fonte menor que o corpo: não é título (ex.: cabeçalho corrido em negrito)
  if (ratio < 0.95) return false;

  // 3) numeração de seção + fonte um pouco maior ou negrito
  if (numbered && (ratio >= 1.08 || bold)) return true;

  // 4) negrito, curto, sem ponto final de frase
  if (bold && words <= 10 && /^[\p{Lu}\d]/u.test(text) && !/[.:]$/.test(text) && !CONTINUATION_WORDS.test(text)) return true;

  return false;
}

// Posição horizontal da esquerda do bloco.
function blockLeft(block) {
  let x = Infinity;
  for (const b of block.boxes) if (b.x < x) x = b.x;
  return x === Infinity ? 0 : x;
}

// A linha b continua o título que começou na linha a? (as duas já marcadas como título)
// Vale: mesma coluna, fonte parecida, b logo abaixo de a (espaçamento de linha normal) e a não
// termina uma frase. Também junta o número da seção com o texto na mesma linha ("2" ... "Background").
// Não junta quando b começa outra seção ("2.1 Method") ou é uma seção conhecida ("Abstract").
export function continuesTitle(a, b) {
  if (a.skip || b.skip || a.role !== 'titulo' || b.role !== 'titulo') return false;
  if (a.column !== b.column) return false;
  if (Math.abs(a.fontSize - b.fontSize) > a.fontSize * 0.12) return false;
  const ta = a.text.trim();
  const tb = b.text.trim();
  if (hasSectionNumber(tb) || KNOWN_SECTIONS.test(tb) || /^[\d.]+$/.test(tb)) return false;
  if (ta.split(/\s+/).length + tb.split(/\s+/).length > 30) return false;

  const dy = blockTop(b) - blockTop(a);
  const numberOnly = /^(\d{1,2}(\.\d{1,2}){0,3}\.?|[A-H]\.?|chapter\s+\d+|cap[ií]tulo\s+\d+)$/i.test(ta);
  if (numberOnly) return dy > -a.fontSize * 0.4 && dy < a.fontSize * 2;
  if (/[.!?:;]$/.test(ta)) return false;
  return dy > a.fontSize * 0.8 && dy < a.fontSize * 2.0;
}

// O bloco está colado numa região de figura (até 6 pt de distância) e alinhado com ela na horizontal?
// Rótulo de caixa de figura ("Prompt padrão", "Método") em negrito não é título de seção.
// regions = [{x0,y0,x1,y1}] guardadas por figures.js em page.figureRegions.
function nearFigure(block, regions) {
  if (!regions || !regions.length || !block.boxes.length) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of block.boxes) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  const M = 6;
  for (const r of regions) {
    const overX = Math.min(x1, r.x1) - Math.max(x0, r.x0);
    const overY = Math.min(y1, r.y1 + M) - Math.max(y0, r.y0 - M);
    if (overX >= (x1 - x0) * 0.5 && overY > 0) return true;
  }
  return false;
}

export default {
  name: 'titles',

  async prepare(ctx) {
    await documentBodyFont(ctx);
  },

  async apply(page, ctx) {
    const mode = ctx.settings.titles || 'pause';
    const body = titleBodyFont(page.blocks, ctx);

    for (const b of page.blocks) {
      // só blocos de corpo que ainda não foram pulados (figuras, cabeçalhos etc. já foram tratados)
      if (b.skip || b.role !== 'corpo') continue;
      if (!looksLikeTitle(b, body, page.index)) continue;
      if (!hasSectionNumber(b.text) && nearFigure(b, page.figureRegions)) continue;

      b.role = 'titulo';
      if (mode === 'skip') {
        b.skip = true;
        b.reason = 'título';
      } else if (mode === 'pause') {
        b.pauseBefore = 600;
        b.pauseAfter = 600;
      }
    }

    // Título quebrado: número da seção numa linha ("2") e o texto na seguinte ("Background"),
    // ou título longo em duas linhas. Se um bloco curto só com número vem logo antes de um título,
    // marca o número como título também (a fala fica "2" ... "Background", sem grudar no corpo).
    for (let i = 0; i + 1 < page.blocks.length; i++) {
      const a = page.blocks[i];
      const next = page.blocks[i + 1];
      if (a.skip || a.role !== 'corpo') continue;
      if (next.role !== 'titulo') continue;
      if (!/^\s*(\d{1,2}(\.\d{1,2}){0,3}\.?|[A-H]\.?|chapter\s+\d+|cap[ií]tulo\s+\d+)\s*$/i.test(a.text)) continue;
      if (a.fontSize < body * 1.05 && !isBold(a)) continue;
      a.role = 'titulo';
      if (mode === 'skip') {
        a.skip = true;
        a.reason = 'título';
      } else if (mode === 'pause') {
        a.pauseBefore = 600;
        a.pauseAfter = 600;
      }
    }

    // Título em várias linhas: linhas de título seguidas, com a mesma fonte e coladas na vertical,
    // formam um título só (titleCont na linha de continuação; o segment.js faz a emenda).
    for (let i = 0; i + 1 < page.blocks.length; i++) {
      if (continuesTitle(page.blocks[i], page.blocks[i + 1])) page.blocks[i + 1].titleCont = true;
    }
  },

  transformSpeech(text, settings) { return text; },
};
