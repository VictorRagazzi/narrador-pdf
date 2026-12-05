// filters/citations.js
// Tira da FALA (o texto na tela não muda) o que atrapalha ouvir:
//   - citações numéricas: [12], [3, 7–9], [1-3]
//   - citações autor-ano entre parênteses: (Smith et al., 2020), (Smith & Jones, 2020; Xu et al., 2021a)
//     Se dentro do parêntese tiver outra coisa além da citação, só a citação sai:
//     "(HotPotQA, Yang et al., 2018)" -> "(HotPotQA)"
//   - ano solto depois do nome: "Smith et al. (2020)" -> "Smith et al."
//   - citações entre colchetes de livros: [Pearl, 1988], [KF09], Pearl [1988] -> "Pearl"
//   - URLs e DOIs
//   - marcas de nota de rodapé grudadas: "gEneration)1," -> "gEneration),"
// Texto normal entre parênteses fica: "(e.g., detoxification)", "(EAP)", "(HMM)".
// Depois limpa espaços e pontuação que sobraram (" ,", ",,", "( )").
//
// Só age se settings.stripCitations.

// Um ano de citação: 2020, 2021a, 1986b
const YEAR = '(?:19|20)\\d{2}[a-z]?';
// Um sobrenome: "Smith", "O’Neil", "Yidou-Weng", "Van den Broeck", "den Broeck", "Kıcıman"
// (os acentos às vezes vêm soltos do PDF: "Tomi´c", "Pi˛ekos", "Poganˇci´c")
const NAME = "(?:(?:[Vv]an|[Vv]on|[Dd]e|[Dd]en|[Dd]er|[Dd]a|[Dd]u|[Ll]e|[Dd]i)\\s+)*\\p{Lu}[\\p{L}\\p{M}'’\\-´˛ˇ¨˜˚`]+";
// Autores de uma citação: "Smith", "Smith et al.", "Smith & Jones", "Smith and Jones"
const AUTHORS = `${NAME}(?:\\s+(?:&|and|e)\\s+${NAME})?(?:\\s+et\\s+al\\.?)?`;
// Uma citação completa dentro de parênteses: "e.g., Smith et al., 2020, 2021b"
const CITATION = `(?<!\\p{L})(?:(?:e\\.g\\.|see|cf\\.|i\\.e\\.|veja|ver),?\\s+)?${AUTHORS},?\\s+${YEAR}(?:\\s*,\\s*${YEAR})*`;

const citationRe = new RegExp(CITATION, 'gu');

// Remove as citações autor-ano de dentro do conteúdo de um parêntese/colchete.
// Devolve o que sobrou (já limpo) ou '' se não sobrou nada útil.
function stripInside(content) {
  let rest = content.replace(citationRe, '');
  // tira separadores que ficaram sobrando
  rest = rest.replace(/\s*[;,]\s*([;,]\s*)+/g, ', ');
  rest = rest.replace(/^[\s;,]+|[\s;,]+$/g, '');
  rest = rest.replace(/\s+/g, ' ');
  // sobrou só "e.g." ou "see" etc.: não vale a pena falar
  if (/^(e\.g\.|see|cf\.|i\.e\.|veja|ver|and|e)?$/i.test(rest)) return '';
  return rest;
}

// O trecho é só uma lista de citações (talvez cortada no começo ou no fim)?
// Ex.: "Chen et al., 2021; Bubeck et al., 2023; Katz"  /  "Klein, 2021; Tu et al., 2024"  /  "2021"
function isCitationList(content) {
  if (!new RegExp(YEAR).test(content) && !/et\s+al\.?$/.test(content.trim())) return false;
  let rest = content.replace(citationRe, ' ');
  // começo cortado: "et al., 2023;" ou ", 2021;" ou "Klein, 2021" (o nome já saiu acima)
  rest = rest.replace(new RegExp(`^\\s*(?:et\\s+al\\.?)?,?\\s*${YEAR}`, 'u'), ' ');
  // fim cortado: "; Katz" ou "; Katz et al." ou "; Smith &"
  rest = rest.replace(new RegExp(`(?:^|[;,])\\s*${NAME}(?:\\s+et\\s+al\\.?|\\s+(?:&|and))?\\s*$`, 'u'), ' ');
  return /^[\s;,.]*$/.test(rest);
}

// Troca um parêntese ou colchete com citação pelo que sobra dele.
function replaceGroups(text, open, close) {
  const o = open === '(' ? '\\(' : '\\[';
  const c = close === ')' ? '\\)' : '\\]';
  // só grupos sem parênteses/colchetes dentro (os de dentro são tratados primeiro)
  const re = new RegExp(`${o}([^()\\[\\]]*)${c}`, 'gu');
  return text.replace(re, (whole, content) => {
    // precisa ter cara de citação: pelo menos um ano
    if (!new RegExp(YEAR).test(content)) return whole;
    const rest = stripInside(content);
    if (rest === content.trim()) return whole; // nada foi tirado: não era citação
    return rest ? `${open}${rest}${close}` : '';
  });
}

export function stripCitations(text) {
  let t = text;

  // 1) marcas de nota de rodapé grudadas (antes de mexer nos parênteses)
  //    ")1,"  "]2."  "word.2 Next"
  //    (não mexo em "palavra1," sem parêntese: pode ser nome como "statement1")
  //    só quando depois vem pontuação, uma palavra ou o fim ("(x − 1)2 + y" é fórmula, fica)
  t = t.replace(/([)\]])\d{1,2}(?=[,.;:](?:\s|$)|\s+\p{L}{2}|$)/gu, '$1');
  t = t.replace(/(\p{Ll}{2}[.,;])\d{1,2}(?=\s+\p{Lu})/gu, '$1');

  // 2) URLs e DOIs (a pontuação final fica)
  // a URL não engole o ")" ou "]" de fechamento: "(https://x.com/)." -> "()." -> limpo no passo 8
  t = t.replace(/\b(?:https?:\/\/\s?|www\.)[^\s)\]]+/gi, m => {
    const tail = m.match(/[.,;:]+$/);
    return tail ? tail[0] : '';
  });
  t = t.replace(/\bdoi:\s*\S+/gi, '');
  t = t.replace(/\b10\.\d{4,9}\/\S+/g, m => {
    const tail = m.match(/[.,;:]+$/);
    return tail ? tail[0] : '';
  });

  // carimbo lateral do arXiv que às vezes gruda no texto: "arXiv:2305.00050v3 [cs.AI] 20 Aug 2024"
  t = t.replace(/arXiv:\d{4}\.\d{4,5}(v\d+)?\s*\[[\w.-]+\]\s*\d{1,2}\s+\p{L}{3,9}\s+\d{4}/gu, ' ');

  // 3) citações numéricas: [12], [3, 7–9], [1-3], [12; 14]  (intervalo "[0, 1]" fica)
  t = t.replace(/\s*\[\s*(?!0\b)\d{1,3}(?:\s*[-–—,;]\s*\d{1,3})*\s*\]/g, '');

  // 4) citações alfabéticas de livros/teses: [KF09], [Pea88], [WBW00, Coz00]
  t = t.replace(/\s*\[\s*[A-Z][A-Za-z+]{0,5}\d{2}[a-z]?(?:\s*[,;]\s*[A-Z][A-Za-z+]{0,5}\d{2}[a-z]?)*\s*\]/g, '');

  // 5) só o ano entre parênteses/colchetes depois do nome: "Smith et al. (2020)", "Pearl [1988]"
  t = t.replace(new RegExp(`\\s*[(\\[]\\s*${YEAR}(?:\\s*[,;]\\s*${YEAR})*\\s*[)\\]]`, 'gu'), '');

  // 6) citações autor-ano dentro de parênteses e colchetes (duas voltas: parênteses aninhados)
  for (let k = 0; k < 2; k++) {
    t = replaceGroups(t, '(', ')');
    t = replaceGroups(t, '[', ']');
  }

  // 7) parênteses de citação quebrados: o pedaço de texto termina antes do ")" (fim de página,
  //    troca de coluna, frase cortada pelo segment.js em "et al. ") ou começa depois do "(".
  //    fim: "... strong performance (Chen et al., 2021; Bubeck et al., 2023; Katz"
  //    começo: "Klein, 2021; Tu et al., 2024), but this ..."  /  "2021) and identifying ..."
  const open = t.lastIndexOf('(');
  if (open >= 0 && t.indexOf(')', open) < 0 && isCitationList(t.slice(open + 1))) {
    t = t.slice(0, open);
  }
  const close = t.indexOf(')');
  if (close >= 0 && t.lastIndexOf('(', close) < 0 && isCitationList(t.slice(0, close))) {
    t = t.slice(close + 1);
  }

  // 7b) itens de citação soltos fora de parênteses (o layout às vezes mistura texto de figura no
  //     meio da lista): "Amini et al., 2019;" e "Roy and Roth, 2015;". "et al., 2019" e o ";" no fim
  //     só aparecem em citação.
  t = t.replace(new RegExp(`(?<!\\p{L})${NAME}(?:\\s+(?:&|and)\\s+${NAME})?\\s+et\\s+al\\.?,?\\s+${YEAR}(?:\\s*,\\s*${YEAR})*\\s*;?`, 'gu'), '');
  t = t.replace(new RegExp(`(?<!\\p{L})${AUTHORS},\\s+${YEAR}(?:\\s*,\\s*${YEAR})*\\s*;`, 'gu'), '');
  // "et al., 2021)" que sobrou sem o nome (o nome ficou em outro pedaço do texto)
  t = t.replace(new RegExp(`\\s*\\bet\\s+al\\.?,?\\s+${YEAR}(?:\\s*,\\s*${YEAR})*\\s*[;)]?`, 'gu'), '');

  // 8) limpeza
  // parêntese que ficou vazio depois de tirar citação/URL (mas não "f()" de código)
  t = t.replace(/(^|\s)(\(\s*[,;]?\s*\)|\[\s*[,;]?\s*\])/g, '$1');
  t = t.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  t = t.replace(/\s+([,.;:!?])/g, '$1');
  t = t.replace(/([,;])\s*(?=[,.;])/g, '');
  t = t.replace(/([^.])\.\.(?!\.)/g, '$1.');
  t = t.replace(/\s{2,}/g, ' ');
  t = t.replace(/^[\s,;:]+/, ''); // sobrou pontuação no começo (", but this...")
  return t.trim();
}

export default {
  name: 'citations',
  async prepare(ctx) {},
  async apply(page, ctx) {},
  transformSpeech(text, settings) {
    if (!settings || !settings.stripCitations) return text;
    return stripCitations(text);
  },
};
