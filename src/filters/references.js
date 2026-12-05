// filters/references.js
// Pula a seção de REFERÊNCIAS (bibliografia).
//
// Começo: um bloco curto que é só "References", "Bibliography", "Referências",
//         "Referências Bibliográficas" etc. (com ou sem número na frente: "7 References").
//         O título em si continua sendo lido (o ouvinte sabe que a seção foi pulada).
// Fim:    o próximo título de seção (apêndice "A. ...", "Appendix", "Apêndice", "Supplementary",
//         "Index", um novo capítulo...) ou o fim do documento.
//
// Para funcionar mesmo quando o usuário pula direto para uma página no meio das referências,
// o filtro precisa saber se a página COMEÇA dentro das referências. Para isso cada página vira uma
// lista curta de "eventos" em ordem de leitura:
//     { type: 'inicio', block: i }  -> título de referências no bloco i
//     { type: 'fim',    block: i }  -> outro título de seção no bloco i
// A página começa dentro das referências se o último evento das páginas anteriores for 'inicio'.
//
//   - Documentos de até 150 páginas: prepare() calcula os eventos de todas as páginas uma vez.
//   - Livros maiores: os eventos são calculados sob demanda, olhando para TRÁS a partir da página
//     atual até achar a primeira página com algum evento (no máximo 60 páginas). Como todo capítulo
//     começa com um título, essa busca para logo. Os eventos ficam guardados em ctx.state.
//
// Respeita settings.skipReferences.

import { bodyFontSize, titleBodyFont, looksLikeTitle, blockTop } from './titles.js';

const FULL_SCAN_LIMIT = 150;
const BACK_SCAN_LIMIT = 60;

// "References", "7 References", "REFERENCES", "Referências Bibliográficas", "Bibliografia"...
function isReferencesHeading(text) {
  const t = text.trim().replace(/[:.]$/, '');
  return /^((\d{1,2}|[A-Z]|[IVX]{1,4})\.?\s+)?(references|bibliography|referências( bibliográficas)?|referencias( bibliográficas)?|bibliografia|literature cited|works cited|cited works)$/i.test(t);
}

// Calcula os eventos de uma página a partir do layout original (sem filtros).
function eventsOfLayout(layout, ctx) {
  const numPages = ctx.numPages;
  const events = [];
  const body = bodyFontSize(layout.blocks);
  const titleBody = titleBodyFont(layout.blocks, ctx);
  const H = layout.raw.height;

  for (let i = 0; i < layout.blocks.length; i++) {
    const b = layout.blocks[i];
    const y = blockTop(b) / H;
    // ignora o que está na faixa do cabeçalho/rodapé corrido (ex.: "BIBLIOGRAPHY 529")
    if (y < 0.06 || y > 0.94) continue;

    if (isReferencesHeading(b.text) && b.fontSize >= body * 0.9) {
      // sumário no começo de um livro também tem "Bibliography": ignora os primeiros 15% do documento
      // (só em documentos longos; artigos curtos têm as referências cedo)
      if (numPages > 30 && layout.index < numPages * 0.15) continue;
      events.push({ type: 'inicio', block: i });
      continue;
    }

    if (looksLikeTitle(b, titleBody, layout.index)) {
      events.push({ type: 'fim', block: i });
    }
  }
  return events;
}

async function pageEvents(ctx, i) {
  if (!ctx.state.refEvents) ctx.state.refEvents = new Map();
  if (ctx.state.refEvents.has(i)) return ctx.state.refEvents.get(i);
  const layout = await ctx.getLayout(i);
  const events = layout ? eventsOfLayout(layout, ctx) : [];
  ctx.state.refEvents.set(i, events);
  return events;
}

// A página i começa dentro das referências?
async function startsInsideReferences(ctx, i) {
  const limit = ctx.numPages <= FULL_SCAN_LIMIT ? i : BACK_SCAN_LIMIT;
  for (let j = i - 1; j >= 0 && j >= i - limit; j--) {
    const ev = await pageEvents(ctx, j);
    if (ev.length > 0) return ev[ev.length - 1].type === 'inicio';
  }
  return false;
}

export default {
  name: 'references',

  async prepare(ctx) {
    if (ctx.settings.skipReferences === false) return;
    if (ctx.numPages > FULL_SCAN_LIMIT) return; // livros: busca sob demanda em apply()
    for (let i = 0; i < ctx.numPages; i++) {
      await pageEvents(ctx, i);
    }
  },

  async apply(page, ctx) {
    if (ctx.settings.skipReferences === false) return;

    let inside = await startsInsideReferences(ctx, page.index);
    const events = await pageEvents(ctx, page.index);

    // eventos desta página, por índice de bloco (os blocos da página estão na mesma ordem do layout)
    const eventAt = new Map();
    for (const e of events) eventAt.set(e.block, e.type);

    for (let i = 0; i < page.blocks.length; i++) {
      const type = eventAt.get(i);
      if (type === 'inicio') {
        inside = true;
        continue; // o título "References" é lido
      }
      if (type === 'fim') {
        inside = false;
        continue;
      }
      if (!inside) continue;
      const b = page.blocks[i];
      if (b.skip) continue; // já pulado por outro filtro (cabeçalho, figura...)
      b.role = 'referencia';
      b.skip = true;
      b.reason = 'referências';
    }
  },

  transformSpeech(text, settings) { return text; },
};
