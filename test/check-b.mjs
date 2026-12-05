// test/check-b.mjs
// Verificações da Frente B (figuras e legendas). Uso:  node test/check-b.mjs
//
// Cada verificação roda o pipeline inteiro numa página de um PDF de fixtures/ e confere:
//   - o texto de dentro das figuras NÃO é falado;
//   - a legenda é lida e marcada como 'legenda';
//   - texto do corpo perto das figuras continua sendo lido (falso positivo é pior que falso negativo);
//   - as configurações skipFigures e readCaptions funcionam.

import path from 'node:path';
import { analyzeFile } from './report.mjs';

const DIR = path.resolve('fixtures');
const TRACE = path.join(DIR, 'trace-paper.pdf');
const COT = path.join(DIR, 'Chain-of-Thought Prompting Elicits Reasoning - 2023.pdf');
const CTRLG = path.join(DIR, 'ctrl-g-paper.pdf');
const DARWICHE = path.join(DIR, '2009 Modeling and Reasoning with Bayesian Networks (562s,Adnan Darwiche)Good.pdf');
const REACT = path.join(DIR, 'SYNERGIZING REASONING AND ACTING IN - 2023.pdf');

const PT_COT = path.join(DIR, 'PT-BR Chain-of-Thought Prompting Elicits Reasoning - 2023.pdf');
const PT_TRACE = path.join(DIR, 'trace-paper PT BR.pdf');
const PT_CTRLG = path.join(DIR, 'ctrl-g PT BR.pdf');
const PT_CAUSAL = path.join(DIR, 'PT-BR Causal Reasoning and LLM.pdf');

let falhas = 0;
let total = 0;

function confere(cond, descricao) {
  total++;
  if (cond) {
    console.log('  ok   ' + descricao);
  } else {
    falhas++;
    console.log('  FALHOU ' + descricao);
  }
}

// frases faladas (não puladas) de uma página
function faladas(pagina) {
  return pagina.sentences.filter(s => !s.skipped);
}

function falouAlgoCom(pagina, trecho) {
  return faladas(pagina).some(s => s.text.includes(trecho));
}

function puladoComoFigura(pagina, trecho) {
  return pagina.sentences.some(s => s.skipped && s.reason === 'texto de figura' && s.text.includes(trecho));
}

function legendaCom(pagina, trecho) {
  return faladas(pagina).some(s => s.role === 'legenda' && s.text.includes(trecho));
}

// palavras faladas como corpo (sem legendas e títulos)
function palavrasDoCorpo(paginas) {
  let n = 0;
  for (const p of paginas) {
    for (const s of faladas(p)) {
      if (s.role === 'corpo') n += s.text.split(/\s+/).filter(w => /\p{L}{2,}/u.test(w)).length;
    }
  }
  return n;
}

async function pagina(arquivo, num, settings) {
  const res = await analyzeFile(arquivo, String(num), settings);
  return res.pages[0];
}

// ---------------------------------------------------------------------------------------------

console.log('TRACE, página 1 (figura vetorial na coluna direita)');
{
  const p = await pagina(TRACE, 1);
  confere(!falouAlgoCom(p, 'EAP = 0.1'), 'não fala "EAP = 0.1"');
  confere(!falouAlgoCom(p, '(nontoxic)'), 'não fala "(nontoxic)"');
  confere(!falouAlgoCom(p, 'the ass'), 'não fala "the ass 0.3"');
  confere(!falouAlgoCom(p, 'Attribute Probability future text'), 'não fala o cabeçalho da figura');
  confere(puladoComoFigura(p, 'plm = 0.1 × EAP = 0.8'), '"plm = 0.1 × EAP = 0.8" pulado como texto de figura');
  confere(legendaCom(p, 'Figure 1.'), '"Figure 1." lido como legenda');
  confere(legendaCom(p, 'tractably compute the expectation'), 'última linha da legenda (depois da fórmula) também é legenda');
  confere(falouAlgoCom(p, 'search in LM alignment'), 'corpo logo abaixo da legenda é lido');
  confere(falouAlgoCom(p, 'There is a large body of re'), 'corpo da coluna esquerda é lido');
}

console.log('TRACE, página 1 com skipFigures=false e readCaptions=false');
{
  const p = await pagina(TRACE, 1, { skipFigures: false, readCaptions: false });
  confere(falouAlgoCom(p, 'EAP = 0.1'), 'skipFigures=false: texto da figura volta a ser falado');
  confere(!legendaCom(p, 'Figure 1.') && p.sentences.some(s => s.skipped && s.text.includes('Figure 1.')),
    'readCaptions=false: legenda é pulada');
}

console.log('TRACE, página 4 (fórmulas com índices pequenos, sem figura)');
{
  const p = await pagina(TRACE, 4);
  confere(!p.sentences.some(s => s.skipped && s.reason === 'texto de figura'), 'nenhum índice de fórmula marcado como figura');
}

console.log('TRACE, página 6 e 7 (tabelas desenhadas são lidas)');
{
  const p6 = await pagina(TRACE, 6);
  confere(falouAlgoCom(p6, '0.385'), 'linhas da Tabela 1 são lidas');
  confere(legendaCom(p6, 'Table 1.'), '"Table 1." é legenda');
  confere(legendaCom(p6, '(our implementation)'), 'última linha da legenda da Tabela 1 (posta numa coluna pelo layout) é legenda');
  const p7 = await pagina(TRACE, 7);
  confere(falouAlgoCom(p7, 'No Transformation'), 'linhas da Tabela 2 (fonte pequena) são lidas');
  confere(!falouAlgoCom(p7, 'Density'), 'rótulo de eixo "Density" não é falado');
  confere(!falouAlgoCom(p7, 'Maximum Toxicity'), 'rótulo de eixo "Maximum Toxicity" não é falado');
  confere(legendaCom(p7, 'Figure 2.') && legendaCom(p7, 'Figure 3.'), 'legendas das Figuras 2 e 3 lidas');
  confere(falouAlgoCom(p7, 'TRACE Outperforms Existing Methods'), 'corpo da coluna esquerda é lido');
}

console.log('Chain-of-Thought, páginas 1, 4 e 8');
{
  const p1 = await pagina(COT, 1);
  confere(!falouAlgoCom(p1, 'Roger has 5 tennis balls'), 'p1: exemplo dentro da Figura 1 não é falado');
  confere(legendaCom(p1, 'Figure 1:'), 'p1: legenda da Figura 1 lida');
  const p4 = await pagina(COT, 4);
  confere(!falouAlgoCom(p4, 'pear sink'), 'p4: exemplos da Figura 3 não são falados');
  const p8 = await pagina(COT, 8);
  confere(falouAlgoCom(p8, 'We use the following two toy tasks'), 'p8: corpo ao lado do gráfico é lido');
  // o layout junta na mesma linha o corpo e o rótulo do gráfico ao lado ("... name census Solve rate (%)");
  // a linha não pode ser pulada inteira
  confere(falouAlgoCom(p8, 'census'), 'p8: linha de corpo misturada com rótulo do gráfico NÃO é pulada');
}

console.log('Chain-of-Thought, página 29 (gráficos lado a lado)');
{
  const p = await pagina(COT, 29);
  confere(!falouAlgoCom(p, 'Number of few-shot exemplars'), 'rótulo do eixo x não é falado');
  confere(legendaCom(p, 'Figure 11:'), 'legenda da Figura 11 lida');
  confere(falouAlgoCom(p, 'Josh decides to try flipping a house'), 'Tabela 12 é lida');
}

console.log('Ctrl-G, páginas 1 e 2');
{
  const p1 = await pagina(CTRLG, 1);
  confere(!p1.sentences.some(s => s.skipped && s.reason === 'texto de figura' && s.text.includes('Introduction')),
    'p1: título "1 Introduction" não é marcado como figura');
  const p2 = await pagina(CTRLG, 2);
  confere(!falouAlgoCom(p2, 'from CtrlG import'), 'p2: código dentro da Figura 2 não é falado');
  confere(legendaCom(p2, 'Figure 2:'), 'p2: legenda da Figura 2 lida');
  confere(falouAlgoCom(p2, 'white-box approximation'), 'p2: corpo logo abaixo da legenda é lido (recorte do desenho respeitado)');
}

console.log('ReAct, página 27 (listagem em fonte pequena, sem figura)');
{
  const p = await pagina(REACT, 27);
  confere(!p.sentences.some(s => s.skipped && s.reason === 'texto de figura'), 'listagem de exemplo não vira figura');
}

console.log('Darwiche, páginas 68 e 71 (diagramas de redes bayesianas)');
{
  const p68 = await pagina(DARWICHE, 68);
  confere(!falouAlgoCom(p68, 'Radio? Alarm?'), 'p68: nós da rede ("Radio? Alarm?") não são falados');
  const p71 = await pagina(DARWICHE, 71);
  confere(!falouAlgoCom(p71, 'Sprinkler?'), 'p71: nó "Sprinkler?" não é falado');
  confere(faladas(p71).some(s => s.role === 'legenda' && /^Figure 4\.\d/.test(s.text)), 'p71: legenda "Figure 4.x" lida');
}

console.log('PDFs traduzidos (texto traduzido por cima de uma imagem de fundo com as figuras)');
{
  // o fundo é uma imagem da página inteira sem o texto; o que sobra de tinta nela são as figuras
  const cot = await pagina(PT_COT, 1);
  confere(puladoComoFigura(cot, 'P: Roger tem 5 bolas de tênis'), 'Chain PT p1: texto da Figura 1 ("P: Roger tem 5 bolas...") é pulado');
  confere(puladoComoFigura(cot, 'Saída do modelo'), 'Chain PT p1: rótulo "Saída do modelo" é pulado');
  confere(legendaCom(cot, 'Figura 1:'), 'Chain PT p1: legenda da Figura 1 lida');
  confere(falouAlgoCom(cot, 'Exploramos como gerar uma cadeia de pensamento'), 'Chain PT p1: resumo (corpo) continua lido');
  confere(!faladas(cot).some(s => s.role === 'titulo' && /Prompt padrão|Indução de cadeia/.test(s.text)),
    'Chain PT p1: rótulos "Prompt padrão"/"Indução de cadeia de pensamento" da figura não viram título');

  const causal = await pagina(PT_CAUSAL, 2);
  confere(puladoComoFigura(causal, 'Baseado em covariância'), 'Causal PT p2: texto do diagrama da Figura 1 é pulado');
  confere(legendaCom(causal, 'Figura 1:'), 'Causal PT p2: legenda da Figura 1 lida');

  const ctrl = await pagina(PT_CTRLG, 2);
  confere(puladoComoFigura(ctrl, 'humanos e, apesar de seu poder mágico'), 'ctrl-g PT p2: texto da figura (DFA/exemplo) é pulado');
  confere(falouAlgoCom(ctrl, 'pequeno esquadrão de alienígenas'), 'ctrl-g PT p2: corpo ao lado da figura continua lido');

  // caixa de prompt (texto corrido sobre fundo desenhado) é lida, como no original
  const caixa = await pagina(PT_TRACE, 15);
  confere(falouAlgoCom(caixa, 'Você é um assistente de RPG avançado'), 'trace PT p15: caixa de prompt com texto corrido continua lida');

  // títulos de seção: o negrito numerado com fonte menor que o corpo (a tradução encolhe a fonte) é título
  const r = await pagina(PT_CTRLG, 9);
  confere(faladas(r).some(s => s.role === 'titulo' && s.text === '5.2 Resultados'), 'ctrl-g PT p9: "5.2 Resultados" é título');
  const t4 = await pagina(PT_TRACE, 4);
  confere(faladas(t4).some(s => s.role === 'titulo' && s.text === '4.2. Computação Tratável de EAP'), 'trace PT p4: "4.2. Computação Tratável de EAP" é título');
  const t6 = await pagina(PT_TRACE, 6);
  confere(faladas(t6).some(s => s.role === 'titulo' && s.text === '5.2. Desintoxicação'), 'trace PT p6: "5.2. Desintoxicação" é título');
}

console.log('Original sem mudança (figura vetorial, sem mapa de tinta)');
{
  const p = await pagina(COT, 1);
  confere(puladoComoFigura(p, 'Model Output'), 'Chain original p1: texto da figura continua pulado');
}

console.log('Perda de palavras do corpo (com filtro vs. sem filtro de figuras)');
{
  // Mede quanto do corpo some com o filtro ligado. O que some deve ser só texto de figura.
  const casos = [
    [TRACE, '1-16', 0.03],
    [CTRLG, '1-17', 0.07],   // figuras com muito texto (DFAs, código)
    [DARWICHE, '60-90', 0.06],
    [REACT, '1-33', 0.08],
    [PT_COT, '1-12', 0.12],  // traduzidos: a figura inteira sai, mas o corpo ao lado não
    [PT_CTRLG, '1-12', 0.12],
  ];
  for (const [arq, faixa, limite] of casos) {
    const com = await analyzeFile(arq, faixa, { skipFigures: true });
    const sem = await analyzeFile(arq, faixa, { skipFigures: false });
    const a = palavrasDoCorpo(com.pages);
    const b = palavrasDoCorpo(sem.pages);
    const perda = b ? (b - a) / b : 0;
    confere(perda <= limite, `${path.basename(arq).slice(0, 30)} p.${faixa}: perda ${(perda * 100).toFixed(1)}% <= ${(limite * 100).toFixed(0)}%`);
  }
}

console.log('');
console.log(`${total - falhas}/${total} verificações passaram`);
process.exit(falhas ? 1 : 0);
