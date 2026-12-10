// glyphfix.js
// Conserta texto de PDFs cujas fontes vieram sem tabela de letras (ToUnicode).
//
// O caso comum: o Word salva Times New Roman/Arial como fonte "CID TrueType Identity-H" e, às vezes,
// não grava a tabela que diz qual letra cada símbolo representa. Aí qualquer leitor de PDF só vê o
// número interno do símbolo (glyph id). Nessas fontes os primeiros 258 símbolos seguem a ordem padrão
// do Mac (símbolo 3 = espaço, 36 = 'A', 68 = 'a'...), ou seja, o texto chega deslocado 29 posições:
// (a Times New Roman e a Arial do Windows só não têm o "espaço sem quebra" da lista do Mac, então
// do 172 em diante tudo anda uma casa; conferido com aspas, travessões, ü, ° e … de um artigo real)
// "3RZHU7UDQVIRUPHU" em vez de "Power Transformer", o espaço vira o caractere de controle \x03 e os
// dígitos viram \x13..\x1c.
//
// A decisão é por fonte (fontName do pdf.js, que já é único por documento) e fica guardada:
//   'fix'  -> traduz pela ordem do Mac
//   'ok'   -> texto normal, não mexe
//   'bad'  -> parece lixo e a tradução não resolve (texto ilegível)

// Os símbolos na ordem padrão do Mac (sem o espaço sem quebra), a partir do 3 (espaço), já como
// caracteres. Código fora da tabela = símbolo desconhecido, descartado.
const MAC_FROM_3 =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~' +
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄¤‹›' +
  '\ufb01\ufb02‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇŁłŠšŽž¦ÐðÝýÞþ−×¹²³½¼¾₣ĞğİŞşĆćČčđ';
const MAC = [null, null, null, ...MAC_FROM_3]; // índice = glyph id

// "Ligadura" fi/fl vira as duas letras (a voz lê melhor)
const EXPAND = { '\ufb01': 'fi', '\ufb02': 'fl', '\uf8ff': '' };

export function decodeMac(str) {
  let out = '';
  for (const ch of str) {
    const code = ch.codePointAt(0);
    // espaço de verdade (0x20) aqui é quase sempre um espaço que o pdf.js pôs entre palavras de texto
    // justificado, não o símbolo 32 ('='). Os símbolos 9-13 ('&', aspas simples, '(', ')', '*') o
    // pdf.js já transforma em espaço antes de chegarem aqui, então se perdem (para a voz, tanto faz).
    if (code === 0x20) { out += ' '; continue; }
    const c = code < MAC.length ? MAC[code] : null;
    if (c == null) continue; // controle (0-2) ou símbolo fora da tabela: não há como saber a letra
    out += c in EXPAND ? EXPAND[c] : c;
  }
  return out;
}

const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
const STOPWORDS = new Set(('the of and to in is for that with on as are by this be from an or it at we which ' +
  'de da do das dos e que em para com uma um os as no na por se ao não el la los las en y con del ' +
  'le les des et du est une pour dans der die und das ist mit').split(' '));

// Nota de 0 a 1: quanto o texto parece língua escrita (palavras comuns, vogais, espaços).
function looksLikeText(s) {
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (!letters) return 0;
  const vowels = (s.match(/[aeiouyáéíóúàâêôãõäëïöü]/giu) || []).length;
  const words = s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const stop = words.filter(w => STOPWORDS.has(w)).length;
  const vr = vowels / letters;
  const vowelOk = vr > 0.22 && vr < 0.62 ? 1 : 0;
  const spaces = (s.match(/ /g) || []).length;
  const avgWord = letters / Math.max(1, words.length);
  const wordOk = spaces > 0 && avgWord < 12 ? 1 : 0;
  const stopRate = words.length ? Math.min(1, (stop / words.length) * 4) : 0;
  return 0.35 * vowelOk + 0.25 * wordOk + 0.4 * stopRate;
}

const decisions = new Map(); // fontName -> { verdict, chars }

function decide(fontName, text) {
  const prev = decisions.get(fontName);
  // decisão firme com bastante texto já visto: mantém
  if (prev && prev.chars >= 200) return prev.verdict;

  const n = text.length;
  const ctrl = (text.match(CONTROL) || []).length;
  let verdict = 'ok';
  if (n >= 4) {
    const decoded = decodeMac(text);
    const before = looksLikeText(text.replace(CONTROL, ' '));
    const after = looksLikeText(decoded);
    if (ctrl / n > 0.04 || after - before > 0.3) {
      // tem cara de número de símbolo: a tradução precisa virar texto de verdade
      verdict = after >= 0.5 && after > before ? 'fix' : ctrl / n > 0.04 ? 'bad' : 'ok';
    }
  } else if (ctrl) {
    verdict = prev ? prev.verdict : 'fix';
  }
  const chars = (prev ? prev.chars : 0) + n;
  // com pouco texto, uma decisão anterior com mais texto vale mais
  if (prev && prev.chars > n && prev.verdict !== verdict) verdict = prev.verdict;
  decisions.set(fontName, { verdict, chars });
  return verdict;
}

// Recebe itens do getTextContent (com .str e .fontName) e corrige .str no lugar.
// Devolve { total, fixed, bad }: quantidade de caracteres em cada situação (para avisar a pessoa).
export function fixTextItems(items) {
  const byFont = new Map();
  for (const it of items) {
    if (!it || typeof it.str !== 'string' || !it.str || it.glyphFixed) continue;
    if (!byFont.has(it.fontName)) byFont.set(it.fontName, []);
    byFont.get(it.fontName).push(it);
  }
  const stats = { total: 0, fixed: 0, bad: 0 };
  for (const [font, list] of byFont) {
    const text = list.map(it => it.str).join(' ');
    const verdict = decide(font, text);
    const n = text.replace(/\s/g, '').length;
    stats.total += n;
    if (verdict === 'fix') {
      for (const it of list) { it.str = decodeMac(it.str); it.glyphFixed = true; }
      stats.fixed += n;
    } else if (verdict === 'bad') {
      for (const it of list) { it.str = it.str.replace(CONTROL, ' '); it.glyphFixed = true; }
      stats.bad += n;
    }
  }
  return stats;
}

// Texto ilegível na maior parte? (para o aviso na tela)
export function mostlyUnreadable(stats) {
  return stats.total >= 200 && stats.bad / stats.total > 0.3;
}
