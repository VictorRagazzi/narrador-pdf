// pipeline.js
// Liga tudo: PDF -> extração -> layout (linhas/colunas) -> filtros -> frases.
//
// CONTRATO DE UM FILTRO (cada arquivo em src/filters/ exporta um objeto assim):
//   name: string
//   prepare(ctx)        opcional, async. Roda uma vez quando o documento abre.
//   apply(page, ctx)    opcional, async. Marca blocos da página: role, skip, reason, pauseBefore/After.
//                       page = { index, raw, blocks, twoColumn }. NUNCA reordena nem apaga blocos.
//   transformSpeech(text, settings)  opcional. Altera só o texto falado de cada frase.
//
// ctx = { pdfjs, doc, numPages, settings, state, getLayout(i) }
//   getLayout(i): layout ORIGINAL (sem filtros) da página i, com cache. Serve para comparar páginas
//                 (ex.: cabeçalho repetido). Devolve { index, raw, blocks, twoColumn }.
//   state: objeto livre para os filtros guardarem dados do documento (ex.: onde começam as referências).

import { extractPage } from './extract.js';
import { buildBlocks } from './layout.js';
import { segmentBlocks } from './segment.js';
import { DEFAULT_SETTINGS } from './settings.js';
import figures from './filters/figures.js';
import headers from './filters/headers.js';
import titles from './filters/titles.js';
import references from './filters/references.js';
import citations from './filters/citations.js';

// ordem importa: figuras primeiro (texto de figura não deve virar título nem cabeçalho)
export const FILTERS = [figures, headers, titles, references, citations];

export function createContext(pdfjs, doc, settings) {
  const layoutCache = new Map();
  const ctx = {
    pdfjs: pdfjs,
    doc: doc,
    numPages: doc.numPages,
    settings: Object.assign({}, DEFAULT_SETTINGS, settings || {}),
    state: {},
    pageCache: new Map(),
    async getLayout(i) {
      if (i < 0 || i >= doc.numPages) return null;
      if (layoutCache.has(i)) return layoutCache.get(i);
      const promise = (async () => {
        const page = await doc.getPage(i + 1);
        const raw = await extractPage(pdfjs, page);
        const { blocks, twoColumn } = buildBlocks(raw);
        return { index: i, raw: raw, blocks: blocks, twoColumn: twoColumn };
      })();
      layoutCache.set(i, promise);
      // cache limitado para livros grandes
      if (layoutCache.size > 40) {
        const first = layoutCache.keys().next().value;
        layoutCache.delete(first);
      }
      return promise;
    },
    prepared: null,
  };
  return ctx;
}

async function prepareAll(ctx) {
  if (!ctx.prepared) {
    ctx.prepared = (async () => {
      for (const f of FILTERS) {
        if (f.prepare) {
          try { await f.prepare(ctx); } catch (e) { console.warn('prepare falhou em', f.name, e); }
        }
      }
    })();
  }
  return ctx.prepared;
}

// Analisa a página i e devolve { index, width, height, twoColumn, blocks, sentences }.
// sentences inclui as entradas puladas ({skipped:true, reason}) para o modo de depuração.
export async function analyzePage(ctx, i) {
  if (ctx.pageCache.has(i)) return ctx.pageCache.get(i);
  const promise = (async () => {
    await prepareAll(ctx);
    const base = await ctx.getLayout(i);
    // cópia rasa dos blocos: filtros mexem só nos campos de cima
    const page = {
      index: i,
      raw: base.raw,
      twoColumn: base.twoColumn,
      blocks: base.blocks.map(b => Object.assign({}, b)),
    };
    for (const f of FILTERS) {
      if (f.apply) {
        try { await f.apply(page, ctx); } catch (e) { console.warn('filtro falhou', f.name, e); }
      }
    }
    const transforms = FILTERS.filter(f => f.transformSpeech).map(f => (t, s) => f.transformSpeech(t, s));
    const sentences = segmentBlocks(page.blocks, ctx.settings, transforms);
    return {
      index: i,
      width: base.raw.width,
      height: base.raw.height,
      twoColumn: base.twoColumn,
      blocks: page.blocks,
      sentences: sentences,
    };
  })();
  ctx.pageCache.set(i, promise);
  return promise;
}

// Ao mudar uma configuração de filtro: limpa o cache de páginas analisadas (o layout continua).
export function resetAnalysis(ctx, newSettings) {
  Object.assign(ctx.settings, newSettings || {});
  ctx.pageCache.clear();
}
