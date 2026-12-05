// filters/headers.js
// Pula o que se repete nas bordas da página e não faz parte do texto:
//
//   1. Cabeçalho/rodapé corrido: linha no topo ou no fim da página cujo texto (sem números)
//      aparece também em pelo menos 2 páginas vizinhas (até 4 páginas para cada lado).
//      Ex.: "TRACE Back from the Future: ..." no topo de todo artigo, "16 PROPOSITIONAL LOGIC".
//      Livros alternam o cabeçalho entre páginas pares e ímpares, e o da página ímpar muda a cada
//      seção ("2.3 SEMANTICS OF PROPOSITIONAL SENTENCES 17"). Para esse caso há uma segunda regra:
//      linha no topo, com fonte menor que o corpo, com número de página no começo ou no fim,
//      e que nas páginas vizinhas tem uma "irmã" na mesma altura e com a mesma fonte.
//   2. Número de página solto ("12", "xiv") no topo ou no fim.
//   3. Notas de rodapé: linhas no fim da página com fonte menor que o corpo, começando com
//      número ou símbolo ("2 Again, we are...", "*Equal contribution", "1Our code is...").
//      As linhas seguintes da mesma nota (mesma fonte, logo abaixo) também são puladas.
//   4. Metadados de artigo: "Proceedings of the 42nd...", "Copyright 2025...", "Preprint. Under review.",
//      "Published as a conference paper at ICLR 2023", "36th Conference on Neural...".
//
//   5. Autores e afiliações (só na 1ª página): linhas entre o título do artigo e o "Abstract".
//      Para quem ouve, uma lista de nomes com "*", "†", números de afiliação, instituições e
//      e-mails não ajuda a entender o artigo e atrasa o começo; por isso o bloco inteiro é pulado
//      (settings.skipAuthors, padrão true). Só age se houver um "Abstract"/"Resumo" sozinho na
//      linha e um título em fonte bem maior acima dele; senão não mexe em nada.
//
// Respeita settings.skipHeaders (se false, não marca nada).

import { bodyFontSize, titleBodyFont, blockTop } from './titles.js';

// Faixa de cima/baixo considerada "borda" da página (fração da altura).
const TOP_BAND = 0.10;
const BOTTOM_BAND = 0.88;
// Quantas páginas vizinhas olhar para cada lado.
const NEIGHBORS = 4;

// Texto normalizado para comparar páginas: minúsculo, só letras, espaços simples.
// Tira também numeral romano solto no começo/fim ("vi CONTENTS" -> "contents").
function normalize(text) {
  let t = text.toLowerCase();
  t = t.replace(/[^\p{L}\s]/gu, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  t = t.replace(/^[ivxlc]+ /, '').replace(/ [ivxlc]+$/, '');
  return t;
}

function isPageNumber(text) {
  return /^\s*(\d{1,4}|[ivxlcdm]{1,7}|page \d{1,4}|página \d{1,4}|\d{1,4}\s*(of|de|\/)\s*\d{1,4})\s*$/i.test(text);
}

// Tem número de página grudado no começo ou no fim? ("16 PROPOSITIONAL LOGIC", "... SENTENCES 17")
function hasPageNumberAtEdge(text) {
  return /^\s*\d{1,4}\s+\S/.test(text) || /\S\s+\d{1,4}\s*$/.test(text);
}

// Linha toda em CAIXA ALTA (com pelo menos 4 letras): "6.10 BUCKET ELIMINATION"
function isUpperLine(text) {
  const letters = (text.match(/\p{L}/gu) || []).length;
  return letters >= 4 && text === text.toUpperCase();
}

// Linha de metadados de artigo (fica no rodapé/cabeçalho da primeira página, normalmente).
function isMetadataLine(text) {
  const t = text.trim();
  return /^(proceedings of|in proceedings of|copyright|©|\(c\) ?\d{4}|preprint|under review|published as a conference paper|accepted (at|to|for)|workshop on|arxiv:\s*\d|\d{1,2}(st|nd|rd|th|ª|º)\s+(international\s+)?conference|\d{1,2}(st|nd|rd|th|ª|º)\s+confer[eê]ncia|machine translated by google|code is available|licensed under|permission to make digital)/i.test(t);
}

// Linhas da página com a posição vertical, ordenadas de cima para baixo.
function linesByY(layout) {
  const out = [];
  for (let i = 0; i < layout.blocks.length; i++) {
    const b = layout.blocks[i];
    out.push({ index: i, block: b, y: blockTop(b), text: b.text.trim() });
  }
  out.sort((a, b) => a.y - b.y);
  return out;
}

// Linhas candidatas a cabeçalho/rodapé: dentro da faixa de borda E entre as 2 primeiras/últimas.
function edgeLines(layout) {
  const H = layout.raw.height;
  const lines = linesByY(layout);
  const top = [];
  const bottom = [];
  for (let k = 0; k < lines.length && k < 2; k++) {
    if (lines[k].y <= H * TOP_BAND) top.push(lines[k]);
  }
  for (let k = lines.length - 1; k >= 0 && k >= lines.length - 2; k--) {
    if (lines[k].y >= H * BOTTOM_BAND) bottom.push(lines[k]);
  }
  return { top, bottom };
}

// Carrega as bordas das páginas vizinhas (guardadas em ctx.state para não recalcular).
async function neighborEdges(ctx, i) {
  if (!ctx.state.headerEdges) ctx.state.headerEdges = new Map();
  const result = [];
  for (let j = i - NEIGHBORS; j <= i + NEIGHBORS; j++) {
    if (j === i || j < 0 || j >= ctx.numPages) continue;
    if (!ctx.state.headerEdges.has(j)) {
      const layout = await ctx.getLayout(j);
      if (!layout) continue;
      const e = edgeLines(layout);
      const H = layout.raw.height;
      const simplify = l => ({
        norm: normalize(l.text),
        y: l.y / H,
        fontSize: l.block.fontSize,
        numbered: hasPageNumberAtEdge(l.text),
        upper: isUpperLine(l.text),
      });
      ctx.state.headerEdges.set(j, { top: e.top.map(simplify), bottom: e.bottom.map(simplify) });
    }
    result.push(ctx.state.headerEdges.get(j));
  }
  return result;
}

// Título do artigo e "Abstract" na 1ª página: devolve os blocos entre o fim do título (linhas em
// fonte bem maior) e a linha "Abstract", que são o bloco de autores/afiliações. Lista vazia se
// a página não tem essa estrutura. Nas traduções o título nem sempre é maior; sem título
// distinto, devolve vazio (melhor ler os autores do que pular texto por engano).
export function authorBlocks(blocks, body) {
  const abs = blocks.findIndex(b => !b.skip && /^\s*(abstract|resumo|abstrato)\s*[.:—-]?\s*$/i.test(b.text));
  if (abs <= 0) return [];
  let max = 0;
  for (let i = 0; i < abs; i++) if (blocks[i].fontSize > max) max = blocks[i].fontSize;
  if (max < body * 1.25) return [];
  let last = -1;
  for (let i = 0; i < abs; i++) if (blocks[i].fontSize >= max * 0.9) last = i;
  const out = blocks.slice(last + 1, abs).filter(b => !b.skip);
  // muito texto entre o título e o Abstract: não é só lista de autores
  if (out.length === 0 || out.length > 15) return [];
  return out;
}

// Marca um bloco como pulado (se ainda não estiver).
function mark(block, role, reason) {
  if (block.skip) return;
  block.role = role;
  block.skip = true;
  block.reason = reason;
}

export default {
  name: 'headers',

  async prepare(ctx) {},

  async apply(page, ctx) {
    if (ctx.settings.skipHeaders === false) return;

    // carimbo lateral do arXiv ("arXiv:2211.11875v1 [cs.CL] 21 Nov 2022"): texto girado na margem
    for (const b of page.blocks) {
      if (!b.skip && b.items && b.items.length && b.items.every(it => it.rotated) && /^\s*arxiv:\s*\d/i.test(b.text)) {
        mark(b, 'cabecalho', 'carimbo do arXiv (margem)');
      }
    }

    const H = page.raw.height;
    // fonte do corpo: a maior entre a da página e a do documento (página só de exercícios em
    // fonte pequena não pode fazer o cabeçalho parecer "maior que o corpo")
    const body = titleBodyFont(page.blocks, ctx);
    // para as notas de rodapé vale a fonte do corpo DESTA página (comparação com as linhas vizinhas)
    const pageBody = bodyFontSize(page.blocks);
    const layoutLike = { blocks: page.blocks, raw: page.raw };
    const edges = edgeLines(layoutLike);
    const neighbors = await neighborEdges(ctx, page.index);

    // ---------- 1 e 2: cabeçalho/rodapé corrido e número de página ----------
    const sides = [
      { lines: edges.top, key: 'top', role: 'cabecalho', name: 'cabeçalho' },
      { lines: edges.bottom, key: 'bottom', role: 'rodape', name: 'rodapé' },
    ];
    for (const side of sides) {
      for (const l of side.lines) {
        const b = l.block;
        if (b.skip) continue;

        // número de página solto (fonte parecida com a do corpo; número de capítulo gigante não)
        if (isPageNumber(l.text) && b.fontSize >= body * 0.75 && b.fontSize <= body * 1.2) {
          mark(b, side.role, 'número de página');
          continue;
        }

        const norm = normalize(l.text);
        const yRel = l.y / H;

        // regra A: mesmo texto (sem números) na mesma borda de pelo menos 2 páginas vizinhas
        if (norm.length >= 3) {
          let same = 0;
          for (const nb of neighbors) {
            if (nb[side.key].some(o => o.norm === norm && Math.abs(o.y - yRel) < 0.03)) same++;
          }
          if (same >= 2) {
            mark(b, side.role, side.name + ' repetido');
            continue;
          }
        }

        // regra B (livros): linha com número de página na ponta OU toda em CAIXA ALTA, fonte menor
        // que o corpo, e com "irmãs" (também numeradas ou em caixa alta) na mesma altura e com a
        // mesma fonte em pelo menos 2 páginas vizinhas. Pega o cabeçalho de página ímpar que muda
        // a cada seção ("2.3 SEMANTICS OF PROPOSITIONAL SENTENCES 17", "6.10 BUCKET ELIMINATION").
        // (só bem colada na borda: 6% de cima ou de baixo; índice remissivo tem linhas terminando em número)
        const nearEdge = yRel < 0.06 || yRel > 0.94;
        if (nearEdge && (hasPageNumberAtEdge(l.text) || isUpperLine(l.text)) && b.fontSize <= body * 0.95 && l.text.length <= 90) {
          let similar = 0;
          for (const nb of neighbors) {
            if (nb[side.key].some(o => (o.numbered || o.upper) && Math.abs(o.y - yRel) < 0.01 && Math.abs(o.fontSize - b.fontSize) < 0.3)) {
              similar++;
            }
          }
          if (similar >= 2) {
            mark(b, side.role, side.name + ' repetido');
            continue;
          }
        }

        // metadados no topo ("Published as a conference paper at ICLR 2023"), só nas 2 primeiras páginas
        // (nas outras, se repetir, a regra A já pega)
        if (page.index <= 1 && isMetadataLine(l.text) && b.fontSize <= body * 1.05) {
          mark(b, side.role, 'metadados do artigo');
        }
      }
    }

    // ---------- 5: autores e afiliações (1ª página) ----------
    if (page.index === 0 && ctx.settings.skipAuthors !== false) {
      for (const b of authorBlocks(page.blocks, body)) mark(b, 'cabecalho', 'autores');
    }

    // ---------- 3 e 4: notas de rodapé e metadados no pé da página ----------
    const lines = linesByY(page);

    // tamanho do corpo "de verdade": linhas com fonte do corpo e bastante texto
    const isBodyLine = l => Math.abs(l.block.fontSize - pageBody) < 0.4 && (l.text.match(/\p{L}/gu) || []).length >= 10;

    // as notas ficam na coluna delas: só comparo com linhas da mesma coluna (ou de largura total)
    const sameColumn = (a, c) => {
      const ca = a.block.column;
      const cc = c.block.column;
      if (ca === 'left' || ca === 'right') return cc === ca || cc === 'full';
      return true;
    };

    for (let k = 0; k < lines.length; k++) {
      const l = lines[k];
      const b = l.block;
      if (b.skip || b.role !== 'corpo') continue;
      if (l.y < H * 0.5) continue; // nota de rodapé fica na metade de baixo

      const small = b.fontSize <= pageBody * 0.93 && b.fontSize >= pageBody * 0.45;
      const letters = (l.text.match(/\p{L}/gu) || []).length;
      // metadados ("Proceedings of...", "Copyright...") só nas 2 primeiras páginas: no resto do
      // documento uma linha assim é entrada de bibliografia
      const meta = page.index <= 1 && isMetadataLine(l.text) && b.fontSize <= pageBody * 1.0;

      // começo de nota: número/símbolo no início (o número às vezes é um pedaço sobrescrito menor)
      const firstItem = b.items && b.items.length ? b.items[0] : null;
      const startsWithMark = /^\s*(\d{1,2}|[*∗†‡§¶ÿ])/.test(l.text);
      const supMark = firstItem && /^\s*\d{1,2}\s*$/.test(firstItem.str) && firstItem.fontSize < b.fontSize * 0.9;
      // "3.14. Suppose..." é exercício numerado (livro), não nota de rodapé
      const exerciseNumber = /^\s*\d{1,2}\.\d{1,2}\.?\s/.test(l.text);
      let footStart = small && letters >= 8 && (startsWithMark || supMark) && !exerciseNumber;

      // a nota começa logo depois do corpo: se a linha de cima (mesma coluna, bem perto) já tem
      // a mesma fonte pequena, isto é continuação de outra coisa (exercício, tabela, legenda)
      if (footStart) {
        for (let m = k - 1; m >= 0; m--) {
          const up = lines[m];
          if (!sameColumn(l, up)) continue;
          if (l.y - up.y > b.fontSize * 2.2) break;
          const upLetters = (up.text.match(/\p{L}/gu) || []).length;
          if (upLetters >= 8 && Math.abs(up.block.fontSize - b.fontSize) < 0.3 && up.block.role === 'corpo' && !up.block.skip) {
            footStart = false;
          }
          break;
        }
      }

      if (!meta && !footStart) continue;

      // abaixo dela, na mesma coluna, não pode ter linha de corpo (senão é texto normal)
      let bodyBelow = false;
      for (let m = k + 1; m < lines.length; m++) {
        if (sameColumn(l, lines[m]) && isBodyLine(lines[m]) && lines[m].y > l.y + 1) {
          bodyBelow = true;
          break;
        }
      }
      if (bodyBelow) continue;

      const reason = meta ? 'metadados do artigo' : 'nota de rodapé';
      mark(b, 'rodape', reason);

      // continuação: linhas seguintes da mesma coluna com fonte parecida (ou subscritos minúsculos)
      let lastY = l.y;
      for (let m = k + 1; m < lines.length; m++) {
        const o = lines[m];
        if (!sameColumn(l, o)) continue;
        if (o.block.skip) continue;
        const gap = o.y - lastY;
        if (gap > b.fontSize * 3) break;
        const similarFont = Math.abs(o.block.fontSize - b.fontSize) < 0.6 || o.block.fontSize < b.fontSize;
        if (!similarFont) break;
        // outra nota começando: ela será tratada na volta do laço (com o motivo certo)
        const oStarts = /^\s*(\d{1,2}|[*∗†‡§¶ÿ])\s*\p{L}/u.test(o.text) && (o.text.match(/\p{L}/gu) || []).length >= 8;
        if (oStarts) break;
        // metadados logo depois de uma nota: começa outro trecho, com o motivo certo
        if (!meta && isMetadataLine(o.text)) break;
        if (o.block.role !== 'corpo') continue;
        mark(o.block, 'rodape', reason);
        lastY = o.y;
      }
    }
  },

  transformSpeech(text, settings) { return text; },
};
