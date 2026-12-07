// test/check-a.mjs
// Testes automáticos da "Frente A" (limpeza do texto): cabeçalhos, títulos, referências e citações.
// Uso: node test/check-a.mjs
// Sai com código 1 se alguma asserção falhar.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openPdf, analyzeFile } from './report.mjs';
import { createContext, analyzePage } from '../src/pipeline.js';
import { stripCitations } from '../src/filters/citations.js';
import { segmentBlocks, LINE_PAUSE } from '../src/segment.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';

const require = createRequire(import.meta.url);
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');

const FIXTURES = path.resolve('fixtures');
let failures = 0;
let passes = 0;

function check(cond, msg, extra) {
  if (cond) {
    passes++;
    console.log('  ok   ' + msg);
  } else {
    failures++;
    console.log('  FALHOU ' + msg);
    if (extra) console.log('         ' + String(extra).slice(0, 300));
  }
}

function fixture(part) {
  // nome mais curto primeiro: 'trace' acha 'trace-paper.pdf', não 'trace-paper PT BR.pdf'
  const f = fs.readdirSync(FIXTURES)
    .filter(x => x.toLowerCase().includes(part.toLowerCase()) && x.endsWith('.pdf'))
    .sort((a, b) => a.length - b.length)[0];
  if (!f) throw new Error('fixture não encontrada: ' + part);
  return path.join(FIXTURES, f);
}

// frases faladas (não puladas) de uma lista de páginas analisadas
function spoken(pages) {
  const out = [];
  for (const p of pages) {
    for (const s of p.sentences) {
      if (!s.skipped) out.push({ page: p.index + 1, text: s.text, speech: s.speech, role: s.role, s: s });
    }
  }
  return out;
}

// analisa só algumas páginas, com um contexto novo (como quem abre o PDF e pula direto para lá)
async function analyzeOnly(file, pageNumbers, settings) {
  const doc = await openPdf(file);
  const ctx = createContext(pdfjs, doc, settings);
  const pages = [];
  for (const n of pageNumbers) pages.push(await analyzePage(ctx, n - 1));
  return pages;
}

// ---------------------------------------------------------------- citações (unitário)
console.log('\n# citations.js (stripCitations)');
const citationCases = [
  ['logical constraints [34]. One framework called GeLaTo [47] uses', 'logical constraints. One framework called GeLaTo uses'],
  ['as in [3, 7–9] and [1-3].', 'as in and.'],
  ['p ∈ [0, 1] and (x − 1)2 + y2', 'p ∈ [0, 1] and (x − 1)2 + y2'],
  ['Results (Smith et al., 2020) show it.', 'Results show it.'],
  ['as shown (Smith & Jones, 2020; Xu et al., 2021a).', 'as shown.'],
  ['as Smith et al. (2020) showed.', 'as Smith et al. showed.'],
  ['the ESBN [KF09]. A BN [Pea88] on U', 'the ESBN. A BN on U'],
  ['the polytree algorithm [Pearl, 1986b], first in Pearl [1982] with', 'the polytree algorithm, first in Pearl with'],
  ['Code available at https://github.com/joshuacnf/Ctrl-G.', 'Code available at.'],
  ['see doi:10.1145/12345.678 now.', 'see now.'],
  ['Controllable gEneration)1, a novel framework', 'Controllable gEneration), a novel framework'],
  ['human values (e.g., detoxification) or the (EAP) of an (HMM).', 'human values (e.g., detoxification) or the (EAP) of an (HMM).'],
  ['question answering (HotPotQA, Yang et al., 2018), fact verification', 'question answering (HotPotQA), fact verification'],
  ['models (e.g., MuCoLa (Kumar et al., 2022), COLD (Qin et al., 2022)). Both', 'models (e.g., MuCoLa, COLD). Both'],
  ['PaLM-540B (Chowdhery et al., 2022)1, is prompted', 'PaLM-540B, is prompted'],
  ['work by Van den Broeck (Van den Broeck et al., 2019) said.', 'work by Van den Broeck said.'],
  ['A.1 Example prompts for the benchmark', 'A.1 Example prompts for the benchmark'],
  ['we had 3.14 and Llama2 and Qwen2.5 models in 2020 (the year).', 'we had 3.14 and Llama2 and Qwen2.5 models in 2020 (the year).'],
  ['assumptions (Sharma et al.', 'assumptions'],
];
for (const [input, expected] of citationCases) {
  const got = stripCitations(input);
  check(got === expected, `"${input}"`, `esperado "${expected}", veio "${got}"`);
}

// ---------------------------------------------------------------- livro de Darwiche
console.log('\n# Darwiche, páginas 28-35 (cabeçalho alternado par/ímpar, títulos, nota de rodapé)');
{
  const res = await analyzeFile(fixture('darwiche'), '28-35');
  const sp = spoken(res.pages);
  const bad = sp.filter(s => /PROPOSITIONAL LOGIC|SEMANTICS OF PROPOSITIONAL|LOGICAL FORMS|MULTIVALUED VARIABLES/.test(s.text));
  check(bad.length === 0, 'nenhuma frase falada vem do cabeçalho corrido', bad.map(s => `p${s.page}: ${s.text}`).join(' | '));

  const skippedHeaders = res.pages.filter(p => p.sentences.some(s => s.skipped && s.role === 'cabecalho'));
  check(skippedHeaders.length === res.pages.length, 'toda página 28-35 tem o cabeçalho pulado', `${skippedHeaders.length}/${res.pages.length}`);

  const title = sp.find(s => s.text === '2.3.2 Logical properties');
  check(title && title.role === 'titulo' && title.s.pauseBefore === 600, '"2.3.2 Logical properties" é título separado com pausa', title && JSON.stringify(title.text));

  const glued = sp.filter(s => /^\d+(\.\d+)+ [A-Z][a-z]+.*\. /.test(s.text) && s.role !== 'titulo');
  check(glued.length === 0, 'nenhum título numerado grudado na frase seguinte', glued.map(s => s.text).join(' | '));

  const p28 = res.pages.find(p => p.index === 27);
  const foot = p28.sentences.find(s => s.text.startsWith('1 We follow the standard convention'));
  check(foot && foot.skipped && foot.reason === 'nota de rodapé', 'nota de rodapé da p28 é pulada', foot && foot.reason);

  const body = sp.filter(s => /We are now ready to define the most central logical property/.test(s.text));
  check(body.length === 1, 'texto do corpo logo após o título continua sendo lido');
}

console.log('\n# Darwiche p116 (índices, reticências matemáticas e fórmula em display)');
{
  const res = await analyzeFile(fixture('darwiche'), '116');
  const sents = res.pages[0].sentences;
  const sp = spoken(res.pages);
  const achar = trecho => sp.find(s => s.text.includes(trecho));

  const frase = achar('To improve the reliability');
  check(frase && !frase.s.math, '"To improve the reliability..." é falada e não é fórmula', frase && `${frase.s.math} ${frase.text}`);
  check(frase && /X1, X2, and X3/.test(frase.speech) && /U1 and U3/.test(frase.speech), 'índices ficam colados: "X1, X2, and X3", "U1 and U3"', frase && frase.speech);
  const send = achar('We need to send four bits');
  check(send && /U1, U2, U3, and U4 from a source/.test(send.speech), '"U1, U2, U3, and U4" na fala, na linha certa (sem "noisy 1 2 3")', send && send.speech);

  const termo = achar('In channel coding terminology');
  check(termo && /the bits U1, …, U4 are known as information bits, X1, …, X3 are known as redundant bits/.test(termo.speech),
    'reticências ". . ." não terminam a frase: "the bits U1, …, U4 are known as information bits" é uma frase só', termo && termo.speech);
  check(termo && !/\. \./.test(termo.speech), 'fala sem ". . ." (vira "…")');
  check(!sp.some(s => /^[,.]/.test(s.text)), 'nenhuma frase falada começa com "," ou "." (resto de frase cortada)', sp.filter(s => /^[,.]/.test(s.text)).map(s => s.text).join(' | '));

  const prosa = sp.filter(s => s.role === 'corpo' && /^[A-Z]/.test(s.text) && s.text.length > 40 && !/R\(t\) = 1/.test(s.text));
  check(prosa.filter(s => s.s.math).length === 0, 'nenhuma frase de prosa da p116 vira fórmula', prosa.filter(s => s.s.math).map(s => s.text).join(' | '));

  // nada da prosa da seção é pulado (antes, os índices viravam "número solto")
  const puladosNumero = sents.filter(s => s.skipped && s.reason === 'número solto');
  check(puladosNumero.length === 0, 'nenhum índice pulado como "número solto"', puladosNumero.map(s => s.text).join(' '));
  const puladosProsa = sents.filter(s => s.skipped && !/figura|número de página|cabeçalho/.test(s.reason) && /\p{L}{4,}/u.test(s.text));
  check(puladosProsa.length === 0, 'só figura, número de página e cabeçalho são pulados na p116', puladosProsa.map(s => `${s.reason}: ${s.text}`).join(' | '));

  // fórmula em display: prosa falada normalmente, fórmula numa frase própria
  const antes = achar('This leads to the following reliability function');
  check(antes && !antes.s.math && !/R\(t\)/.test(antes.text), '"This leads to the following reliability function:" é prosa, sem a fórmula grudada', antes && antes.text);
  const formula = sp.find(s => /R\(t\) = 1 − λe/.test(s.text));
  check(formula && formula.s.math && !/This leads/.test(formula.text), 'a fórmula em display "R(t) = 1 − ... = e−λt." é uma frase própria, marcada como fórmula', formula && formula.text);
  const inline = achar('the PDF for the exponential distribution is f (t)');
  check(inline && !inline.s.math, 'fórmula inline curta dentro da prosa continua sendo lida como prosa', inline && inline.text);
}

console.log('\n# Darwiche, outras páginas com fórmula em display e índices (p23, p60, p92, p105, p134)');
{
  const sp60 = spoken((await analyzeFile(fixture('darwiche'), '60')).pages);
  const antes = sp60.find(s => s.text.includes('can be induced from probability density functions'));
  const f = sp60.find(s => /^∫ y F \(y\) = f \(t\)dt/.test(s.text));
  check(antes && !antes.s.math && f && f.s.math, 'p60: "... as follows:" é prosa e a integral da CDF é fórmula em display', f && f.text);

  const p105 = spoken((await analyzeFile(fixture('darwiche'), '105')).pages);
  const f105 = p105.find(s => /θy′ ?\|uv = θy\|xvθx\|u/.test(s.text));
  const a105 = p105.find(s => s.text.includes('the CPT for variable Y must be updated as follows'));
  check(f105 && f105.s.math && a105 && !a105.s.math, 'p105: "must be updated as follows:" é prosa e a equação de θ é fórmula', f105 && f105.text);

  const p134 = spoken((await analyzeFile(fixture('darwiche'), '134')).pages);
  const a134 = p134.find(s => s.text.includes('denote the odds of variables Y given evidence E'));
  check(a134 && !a134.s.math && p134.some(s => s.s.math && /^O\(y\|e\) = Pr\(y\|e\)\/\(1 − Pr\(y\|e\)\)\.$/.test(s.text)),
    'p134: prosa com odds inline continua prosa e "O(y|e) = ..." em display é fórmula', a134 && a134.text);

  const p92 = spoken((await analyzeFile(fixture('darwiche'), '92')).pages);
  const m92 = p92.find(s => s.text.includes('the marginal distribution Pr(x1, . . . , xm), m ≤ n, is defined as follows'));
  check(m92 && !m92.s.math && /Pr\(x1, …, xm\), m ≤ n, is defined/.test(m92.speech), 'p92: "Pr(x1, . . . , xm), m ≤ n, is defined as follows:" é uma frase só e não é fórmula', m92 && m92.speech);

  const p9 = spoken((await analyzeFile(fixture('darwiche'), '23')).pages);
  const q = p9.find(s => /Q3 and Q4/.test(s.text));
  check(q && !q.s.math, 'p23: "Note that variables Q3 and Q4 ..." (índices) é prosa, e Q3, Q4 ficam colados', q && q.speech);
}

console.log('\n# Darwiche, abrir direto no meio da bibliografia (livro grande, busca para trás)');
{
  const pages = await analyzeOnly(fixture('darwiche'), [546]);
  const sp = spoken(pages).filter(s => s.role === 'corpo');
  check(sp.length === 0, 'p546 (bibliografia) não fala nada', sp.slice(0, 3).map(s => s.text).join(' | '));
  const pages2 = await analyzeOnly(fixture('darwiche'), [539]);
  const sp2 = spoken(pages2).filter(s => s.role === 'corpo');
  check(sp2.length >= 2, 'p539 (apêndice D, antes da bibliografia) é lida', sp2.length);
}

// ---------------------------------------------------------------- TRACE
console.log('\n# TRACE (ICML 2025)');
{
  const res = await analyzeFile(fixture('trace'));
  const sp = spoken(res.pages);
  const header = sp.filter(s => s.page > 1 && /Back from the Future/.test(s.text));
  check(header.length === 0, 'nenhuma frase com "Back from the Future" depois da página 1', header.map(s => `p${s.page}`).join(','));

  const intro = sp.find(s => s.page === 1 && /^1\. Introduction$/.test(s.text));
  check(intro && intro.role === 'titulo', '"1. Introduction" é um título inteiro (não "1." + "Introduction")');

  const meta = sp.filter(s => /Proceedings of the 42|Copyright 2025|Equal contribution/.test(s.text));
  check(meta.length === 0, 'metadados/nota da primeira página não são lidos', meta.map(s => s.text).join(' | '));

  const pnum = sp.filter(s => /^\d{1,2}$/.test(s.text));
  check(pnum.length === 0, 'nenhum número de página falado');

  const gen = sp.find(s => /Controllable gEneration\)/.test(s.text));
  check(gen && /gEneration\),/.test(gen.speech), 'marca de nota "gEneration)1," some da fala', gen && gen.speech.slice(0, 120));

  // referências: entre o título "References" e o apêndice "A. Factorizability" nada é lido
  let inRefs = false;
  const refSpoken = [];
  for (const s of sp) {
    if (s.role === 'titulo' && /^References$/.test(s.text)) { inRefs = true; continue; }
    if (s.role === 'titulo' && /^A\. /.test(s.text)) { inRefs = false; continue; }
    if (inRefs) refSpoken.push(s);
  }
  check(refSpoken.length === 0, 'nenhuma entrada da bibliografia é falada', refSpoken.slice(0, 3).map(s => s.text).join(' | '));
  const appendix = sp.filter(s => s.page === 13 && s.role === 'corpo');
  check(appendix.length > 5, 'apêndice (p13) volta a ser lido', appendix.length);
}

console.log('\n# TRACE, abrir direto na p11 (meio das referências)');
{
  const pages = await analyzeOnly(fixture('trace'), [11]);
  const sp = spoken(pages).filter(s => s.role === 'corpo');
  check(sp.length === 0, 'p11 não fala nada', sp.slice(0, 3).map(s => s.text).join(' | '));
}

// ---------------------------------------------------------------- citações nos artigos
console.log('\n# citações na fala dos artigos');
for (const name of ['trace', 'ctrl-g-paper', 'Chain-of-Thought Prompting Elicits Reasoning - 2023', 'Causal Reasoning', 'Self_Consistency', 'SYNERGIZING']) {
  const res = await analyzeFile(fixture(name));
  const sp = spoken(res.pages);
  const numeric = sp.filter(s => /\[(?!0\b)\d{1,3}(?:\s*[,–-]\s*\d+)*\]/.test(s.speech));
  check(numeric.length === 0, `${name}: nenhum "[12]" na fala`, numeric.slice(0, 3).map(s => s.speech).join(' | '));
  const authorYear = sp.filter(s => /et al\.,? (19|20)\d\d/.test(s.speech));
  check(authorYear.length === 0, `${name}: nenhum "et al., 20xx" na fala`, authorYear.slice(0, 3).map(s => s.speech).join(' | '));
  const urls = sp.filter(s => /https?:\/\//.test(s.speech));
  check(urls.length === 0, `${name}: nenhuma URL na fala`, urls.slice(0, 3).map(s => s.speech).join(' | '));
  const bib = sp.filter(s => s.role === 'corpo' && (/arXiv preprint|^\[\d+\] [A-Z]|^[A-Z][a-z]+, [A-Z]\., (and )?[A-Z][a-z]+, [A-Z]\./.test(s.text)));
  check(bib.length === 0, `${name}: nenhuma entrada de bibliografia falada`, bib.slice(0, 3).map(s => `p${s.page}: ${s.text}`).join(' | '));
}

// ---------------------------------------------------------------- título em duas linhas
console.log('\n# título em várias linhas vira um título só (uma frase, uma pausa)');
{
  // frase falada que contém o trecho, só entre os títulos
  const titulo = (sp, trecho) => sp.filter(s => s.role === 'titulo' && s.text.includes(trecho));
  const umSo = (sp, texto, msg) => {
    const t = titulo(sp, texto.slice(0, 20));
    check(t.length === 1 && t[0].text === texto && t[0].s.pauseBefore === 600 && t[0].s.pauseAfter === 600,
      msg, t.map(s => s.text).join(' | '));
  };
  const trace = spoken((await analyzeFile(fixture('trace'), '1')).pages);
  umSo(trace, 'TRACE Back from the Future: A Probabilistic Reasoning Approach to Controllable Language Generation',
    'TRACE p1: título do artigo (2 linhas) é uma frase só, com pausa antes e depois');
  check(!trace.some(s => s.text === 'Controllable Language Generation'), 'TRACE p1: a 2ª linha do título não é frase separada');

  const cot = spoken((await analyzeFile(fixture('Chain-of-Thought Prompting Elicits Reasoning - 2023'), '1')).pages);
  umSo(cot, 'Chain-of-Thought Prompting Elicits Reasoning in Large Language Models', 'Chain-of-Thought p1: título em 2 linhas é um só');

  const self = spoken((await analyzeFile(fixture('Self_Consistency'), '1-8')).pages);
  umSo(self, 'Enhancing Self-Consistency and Performance of Pre-Trained Language Models through Natural Language Inference',
    'Self-Consistency p1: título do artigo em 2 linhas é um só');
  umSo(self, '3 Consistency Correction through Relation Detection', 'Self-Consistency: seção longa "3 Consistency ..." em 2 linhas é um título só');
  umSo(self, '4.1 Internal Consistency in Closed-Book Question-Answering', 'Self-Consistency: seção "4.1 ..." em 2 linhas é um título só');

  const dar = spoken((await analyzeFile(fixture('darwiche'), '27')).pages);
  umSo(dar, '2 Propositional Logic', 'Darwiche p27: número do capítulo "2" e "Propositional Logic" viram um título só');

  // títulos seguidos mas diferentes NÃO são emendados
  const ctrl = spoken((await analyzeFile(fixture('ctrl-g-paper'), '1-5')).pages);
  const t3 = titulo(ctrl, 'Tractable probabilistic reasoning');
  const t31 = titulo(ctrl, 'Logical constraints as DFAs');
  check(t3.length === 1 && t31.length === 1 && t3[0].text !== t31[0].text && !/3\.1/.test(t3[0].text),
    'ctrl-g: "3 ..." e "3.1 ..." seguidos continuam dois títulos', t3.concat(t31).map(s => s.text).join(' | '));
  const abs = titulo(ctrl, 'Abstract');
  check(abs.length === 1 && abs[0].text === 'Abstract', 'ctrl-g p1: "Abstract" continua título separado do título do artigo');
}

// ---------------------------------------------------------------- autores
console.log('\n# linha de autores da 1ª página não é lida');
{
  // (arquivo, trechos que só aparecem no bloco de autores/afiliações)
  const casos = [
    ['trace', ['Gwen', 'Benjie Wang', 'Guy Van den Broeck']],
    ['ctrl-g-paper', ['Honghua Zhang', 'Po-Nien Kung', 'Nanyun Peng']],
    ['Chain-of-Thought Prompting Elicits Reasoning - 2023', ['Jason Wei', 'jasonwei', 'Google Research']],
    ['Self_Consistency', ['Eric Mitchell', 'Stanford University', 'Chelsea Finn']],
    ['Causal Reasoning', ['Emre', '@microsoft.com', 'Amit Sharma']],
    ['SYNERGIZING', ['Shunyu Yao', 'Princeton']],
  ];
  for (const [nome, nomes] of casos) {
    const res = await analyzeFile(fixture(nome), '1');
    const sp = spoken(res.pages);
    const lidos = sp.filter(s => nomes.some(n => s.text.includes(n)));
    check(lidos.length === 0, `${nome.slice(0, 24)} p1: autores/afiliações não são falados`, lidos.map(s => s.text).join(' | '));
    const marcas = sp.filter(s => /[∗*†‡]/.test(s.text) || /@/.test(s.text));
    check(marcas.length === 0, `${nome.slice(0, 24)} p1: nenhuma frase falada com "*", "†" ou e-mail`, marcas.map(s => s.text).join(' | '));
    check(res.pages[0].sentences.some(s => s.skipped && s.reason === 'autores'), `${nome.slice(0, 24)} p1: autores aparecem como pulados (motivo "autores")`);
    check(sp.some(s => /^abstract$/i.test(s.text)) && sp.some(s => s.role === 'corpo'), `${nome.slice(0, 24)} p1: Abstract e o resumo continuam sendo lidos`);
  }
  const tr = spoken((await analyzeFile(fixture('trace-paper PT'), '1')).pages);
  check(!tr.some(s => /Yidou|Benjie/.test(s.text)), 'trace PT p1: autores da tradução não são falados');

  // livro (sem "Abstract") não é afetado
  const livro = await analyzeFile(fixture('darwiche'), '1-3');
  check(!livro.pages.some(p => p.sentences.some(s => s.reason === 'autores')), 'livro: nada é marcado como autores');

  // opção desligada: volta a ler os nomes
  const lido = spoken(await analyzeOnly(fixture('Chain-of-Thought Prompting Elicits Reasoning - 2023'), [1], { skipAuthors: false }));
  check(lido.some(s => /Jason Wei/.test(s.text)), 'skipAuthors=false: autores são lidos');
}

// ---------------------------------------------------------------- carimbo lateral do arXiv (texto girado)
console.log('\n# carimbo lateral do arXiv: texto girado não bagunça a ordem nem é falado');
{
  const res = await analyzeFile(fixture('Self_Consistency'), '1');
  const sp = spoken(res.pages);
  const textos = sp.map(s => s.text);
  const iSite = textos.findIndex(t => /website1? for code and data/.test(t));
  const iIntro = sp.findIndex(s => s.role === 'titulo' && /^1 Introduction$/.test(s.text));
  check(iSite >= 0 && iIntro > iSite, 'Self-Consistency p1: "for code and data" vem antes de "1 Introduction"', textos.slice(0, 8).join(' | '));
  const iBird = textos.findIndex(t => /Does a bird have$/.test(t));
  check(iBird >= 0 && iIntro >= 0 && iBird > iIntro, 'Self-Consistency p1: "Does a bird have" vem depois de "1 Introduction"');
  const resto = textos.slice(iBird + 1, iBird + 3).join(' ');
  check(/^feet\?/.test(textos[iBird + 1] || '') || textos.slice(iBird + 1, iBird + 3).some(t => /^feet\?/.test(t)), 'Self-Consistency p1: depois de "Does a bird have" vem "feet?"', resto);
  check(sp.some(s => /validating its behavior/.test(s.speech)), 'Self-Consistency p1: "validat-" + "ing its behavior" vira "validating its behavior"');
  check(!sp.some(s => /arXiv:2211/.test(s.text + ' ' + s.speech)), 'Self-Consistency p1: o carimbo "arXiv:2211..." não é falado');
  const carimbo = res.pages[0].sentences.find(s => s.skipped && /arXiv:2211\.11875/.test(s.text));
  check(carimbo && /arXiv/.test(carimbo.reason), 'Self-Consistency p1: carimbo aparece como pulado (motivo com "arXiv")', carimbo && carimbo.reason);

  // a caixa do texto girado é a real (alta e estreita, na margem esquerda), não a de um texto horizontal
  const blocoCarimbo = res.pages[0].blocks.find(b => /arXiv:2211/.test(b.text));
  const box = blocoCarimbo && blocoCarimbo.boxes[0];
  check(box && box.h > box.w * 3 && box.x < 60, 'Self-Consistency p1: caixa do carimbo é vertical, na margem esquerda', JSON.stringify(box));

  // outros artigos com carimbo (inclusive nas traduções, onde o carimbo vem em vários pedaços)
  const casos = [
    ['Chain-of-Thought Prompting Elicits Reasoning - 2023', /arXiv:2201\.11903/],
    ['PT-BR Chain-of-Thought', /arXiv:2201\.11903|\[cs\.CL\]/],
    ['SYNERGIZING REASONING AND ACTING IN - 2023', /arXiv:2210\.03629/],
    ['Causal Reasoning and LLM', /arXiv:2305\.00050/],
    ['ctrl-g-paper', /arXiv:2406\.13892/],
    ['ctrl-g PT', /arXiv:2406\.13892|\[cs\.CL\]/],
  ];
  for (const [nome, re] of casos) {
    const r = await analyzeFile(fixture(nome), '1');
    const lidos = spoken(r.pages).filter(s => re.test(s.text) || re.test(s.speech));
    check(lidos.length === 0, `${nome.slice(0, 24)} p1: carimbo do arXiv não é falado`, lidos.map(s => s.text).join(' | '));
    check(r.pages[0].sentences.some(s => s.skipped && /arXiv/.test(s.reason)), `${nome.slice(0, 24)} p1: carimbo aparece como pulado`);
  }
}

// ---------------------------------------------------------------- configurações desligadas
console.log('\n# configurações desligadas');
{
  const pages = await analyzeOnly(fixture('trace'), [2], { skipHeaders: false });
  const sp = spoken(pages);
  check(sp.some(s => /Back from the Future/.test(s.text)), 'skipHeaders=false: cabeçalho é lido');

  const pages2 = await analyzeOnly(fixture('trace'), [11], { skipReferences: false });
  check(spoken(pages2).filter(s => s.role === 'corpo').length > 5, 'skipReferences=false: referências são lidas');

  const pages3 = await analyzeOnly(fixture('ctrl-g-paper'), [1], { stripCitations: false });
  check(spoken(pages3).some(s => /\[34\]/.test(s.speech)), 'stripCitations=false: "[34]" fica na fala');

  const pages4 = await analyzeOnly(fixture('trace'), [2], { titles: 'skip' });
  const t = pages4[0].sentences.find(s => /^2\. Related Work$/.test(s.text));
  check(t && t.skipped && t.reason === 'título', "titles='skip': título é pulado");
}

// ---------------------------------------------------------------- listas, linhas e tabelas (unitário)
console.log('\n# segment.js: listas, quebras de linha e tabelas');
{
  // monta linhas como o layout.js: lines = [texto] ou [[texto, x], [célula, x], ...] (linha recuada ou
  // com células depois de um vão); x em pontos, 5 pt por letra
  const blocos = (lines, x0 = 72) => {
    const out = [];
    lines.forEach((ln, k) => {
      const parts = Array.isArray(ln) ? ln : [[ln, x0]];
      parts.forEach(([t, x], j) => out.push({
        text: t, ranges: [{ a: 0, b: t.length, box: { x: x, y: 100 + 12 * k, w: 5 * t.length, h: 10 } }],
        fontSize: 10, column: 'single', role: 'corpo', skip: false, reason: '', pauseBefore: 0, pauseAfter: 0,
        gapPart: j > 0,
      }));
    });
    return out;
  };
  const prosa = [
    'Esta receita rende quatro porções e leva cerca de quarenta minutos no forno quente,',
    'mas pode ser preparada na véspera e guardada na geladeira até a hora de servir.',
    'Separe todos os ingredientes antes de começar, para não esquecer nenhum deles e',
    'para que o preparo seja rápido e tranquilo. Os ingredientes estão logo abaixo:',
  ];
  const fala = ss => ss.filter(s => !s.skipped).map(s => s.speech);

  // lista sem marcador e sem pontuação: cada linha é um item com pausa
  let ss = segmentBlocks(blocos([...prosa, 'ovo', 'leite', 'carne moída', 'Modo de preparo: bata tudo.']), DEFAULT_SETTINGS);
  let f = fala(ss);
  check(f.includes('ovo') && f.includes('leite') && f.includes('carne moída'),
    'lista sem marcador: "ovo", "leite", "carne moída" são frases separadas', JSON.stringify(f));
  check(ss.find(s => s.speech === 'ovo').pauseAfter === LINE_PAUSE, 'lista sem marcador: pausa depois de cada item');
  check(f.some(s => /abaixo:$/.test(s)), 'a frase que anuncia a lista ("...abaixo:") termina antes do 1º item', JSON.stringify(f));

  // lista com marcadores: "•" não é falado; número é
  ss = segmentBlocks(blocos([...prosa, '• 2 ovos', '• 1 xícara de leite', '• 200 g de carne']), DEFAULT_SETTINGS);
  f = fala(ss);
  check(f.includes('2 ovos') && f.includes('1 xícara de leite') && f.includes('200 g de carne'),
    'lista com "•": cada item é uma frase, sem o marcador', JSON.stringify(f));
  check(!ss.some(s => s.math), 'quantidades ("200 g de carne", "2 ovos") não viram fórmula');
  ss = segmentBlocks(blocos([...prosa, '1. Bata os ovos', '2. Junte o leite', '3. Leve ao forno']), DEFAULT_SETTINGS);
  f = fala(ss);
  check(f.includes('1, Bata os ovos') && f.includes('3, Leve ao forno'), 'lista numerada: número falado, um item por frase', JSON.stringify(f));
  ss = segmentBlocks(blocos(['(a) Resposta correta', '(b) Resposta incorreta', '(ii) outra']), DEFAULT_SETTINGS);
  check(JSON.stringify(fala(ss)) === JSON.stringify(['a, Resposta correta', 'b, Resposta incorreta', '2, outra']),
    'marcadores (a) (b) (ii)', JSON.stringify(fala(ss)));

  // item com várias linhas (recuo pendente) continua um item só
  ss = segmentBlocks(blocos([...prosa,
    '• Keyphrase: suggestions should include one to three given keyphrases and should be',
    [['short enough to fit in the margin of the document being written.', 82]],
    '• Word Length: suggestions should contain a to b words.']), DEFAULT_SETTINGS);
  f = fala(ss);
  check(f.some(s => /^Keyphrase: .* written\.$/.test(s)) && f.some(s => /^Word Length/.test(s)),
    'item de duas linhas fica numa frase só', JSON.stringify(f));

  // item com recuo pendente e sem ponto: a linha que volta à margem do marcador já é outro parágrafo
  ss = segmentBlocks(blocos([...prosa,
    '• A directed graph of gold-standard constraints whose edges represent first',
    [['order logical formulae over the predicates', 82]],
    'From these, we construct simple yes/no questions using natural language templates.']), DEFAULT_SETTINGS);
  f = fala(ss);
  check(f.some(s => /^A directed .* predicates$/.test(s)) && f.some(s => /^From these/.test(s)),
    'recuo pendente: item sem ponto termina quando a linha volta à margem', JSON.stringify(f));

  // marcador fraco no meio de uma frase quebrada NÃO é item
  ss = segmentBlocks(blocos([
    'GeLaTo first (1) distills an HMM to approximate the joint distribution and then',
    '(2) computes the marginal probability as an approximation for the language model.',
    'The second step is the one that we improve in this work, as shown in the paper.',
  ]), DEFAULT_SETTINGS);
  check(fala(ss)[0].includes('and then (2) computes'), '"and then\\n(2) computes": não corta a frase', JSON.stringify(fala(ss)));

  // prosa justificada com linhas cheias: nenhuma pausa extra
  ss = segmentBlocks(blocos(prosa.slice(0, 3)), DEFAULT_SETTINGS);
  check(ss.length === 2 && ss.every(s => !s.pauseAfter), 'prosa normal: frases cortadas só no ponto, sem pausa extra', JSON.stringify(fala(ss)));

  // marcador no meio do texto vira vírgula
  ss = segmentBlocks(blocos(['Início • Receitas • Sobremesas']), DEFAULT_SETTINGS);
  check(fala(ss)[0] === 'Início, Receitas, Sobremesas', '"A • B • C" é falado com vírgulas', JSON.stringify(fala(ss)));

  // tabela: cada linha é uma frase, células com vírgula
  ss = segmentBlocks(blocos([...prosa, [['Farinha', 72], ['200 g', 300]], [['Açúcar', 72], ['100 g', 300]]]), DEFAULT_SETTINGS);
  f = fala(ss);
  check(f.includes('Farinha, 200 g') && f.includes('Açúcar, 100 g'), 'tabela: uma frase por linha, vírgula entre células', JSON.stringify(f));

  // caixas de texto lado a lado (prosa dos dois lados do vão) não são tabela
  ss = segmentBlocks(blocos([
    [['Question: which magazine was started first, the one', 72], ['Thought: I need to search both magazines and', 330]],
    [['about women or the one about the arts?', 72], ['find which one was started first by year.', 330]],
  ]), DEFAULT_SETTINGS);
  check(ss.every(s => !s.pauseAfter) && !fala(ss).some(s => /one, Thought/.test(s)),
    'duas caixas de prosa lado a lado não viram linhas de tabela', JSON.stringify(fala(ss)));
}

console.log('\n# listas em PDFs reais');
{
  const sp = spoken(await analyzeOnly(fixture('Self_Consistency'), [5]));
  const itens = ['A set of entities', 'A set of unary predicates', 'A collection of', 'A directed graph of'];
  check(itens.every(t => sp.some(s => s.speech.startsWith(t) && s.s.pauseAfter === LINE_PAUSE)),
    'Self_Consistency p5: os 4 itens da lista "•" são frases separadas, com pausa', sp.filter(s => /A set of/.test(s.speech)).map(s => s.speech).join(' | '));
  check(!sp.some(s => s.speech.includes('•')), 'Self_Consistency p5: "•" não vai para a fala');

  const cot = spoken(await analyzeOnly(fixture('Chain-of-Thought Prompting'), [3]));
  check(['1, First', '2, Second', '3, Third', '4, Finally'].every(t => cot.some(s => s.speech.startsWith(t))),
    'CoT p3: lista numerada fala o número de cada item', cot.filter(s => /First|Second/.test(s.speech)).map(s => s.speech.slice(0, 30)).join(' | '));

  const ctrlg = spoken(await analyzeOnly(fixture('ctrl-g-paper'), [3]));
  check(ctrlg.some(s => /and then \(2\) computes/.test(s.speech)), 'ctrl-g p3: "(1) ... and then (2) computes" no meio da frase continua junto');
}

console.log(`\n${passes} ok, ${failures} falharam`);
process.exit(failures ? 1 : 0);
