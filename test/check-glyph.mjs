// test/check-glyph.mjs
// Testes do glyphfix.js (PDFs com fontes sem tabela de letras). Não precisa de fixtures.
// Uso: node test/check-glyph.mjs
// Com fixtures/aizpurua2018.pdf presente, confere também o artigo real.

import fs from 'node:fs';
import { decodeMac, fixTextItems, mostlyUnreadable } from '../src/glyphfix.js';

let failures = 0;
let passes = 0;
function check(cond, msg, extra) {
  if (cond) { passes++; console.log('  ok   ' + msg); }
  else { failures++; console.log('  FALHOU ' + msg); if (extra) console.log('         ' + String(extra).slice(0, 300)); }
}
// texto "codificado" como chega de uma fonte sem ToUnicode (símbolo = letra - 29)
const enc = s => [...s].map(c => (c === ' ' ? '\x03' : String.fromCharCode(c.charCodeAt(0) - 29))).join('');

console.log('glyphfix');
check(decodeMac(enc('Power Transformer 2018')) === 'Power Transformer 2018', 'decodifica letras, espaço e dígitos');
check(decodeMac('\xb3x\xb4\xb6\xb1\xab\x81\x83') === '“ñ”’–…ü°', 'aspas, travessão, reticências, ü e ° (ordem da Times/Arial)', decodeMac('\xb3x\xb4\xb6\xb1\xab\x81\x83'));
check(decodeMac(enc('a') + ' ' + enc('b')) === 'a b', 'espaço do pdf.js (0x20) continua espaço');

const sentence = 'The effectiveness of the proposed framework is validated using the dataset and is shown to work.';
const items = [
  { str: enc(sentence), fontName: 't_f1' },
  { str: enc('and the results of this'), fontName: 't_f1' },
  { str: 'Manuscript received on 18 April 2017.', fontName: 't_f2' },
];
const st = fixTextItems(items);
check(items[0].str === sentence, 'fonte quebrada é traduzida', items[0].str);
check(items[2].str === 'Manuscript received on 18 April 2017.', 'fonte normal fica igual');
check(st.fixed > 0 && st.bad === 0 && !mostlyUnreadable(st), 'estatística: traduzido, nada ilegível', JSON.stringify(st));
const again = fixTextItems(items);
check(items[0].str === sentence && again.fixed === 0, 'não traduz duas vezes o mesmo item');

const normal = [
  { str: 'A análise de gases dissolvidos é uma técnica madura e padrão da indústria, com 88,9% de acurácia.', fontName: 't_f3' },
  { str: 'The quick brown fox jumps over the lazy dog (see [5]); x = y + 2.', fontName: 't_f4' },
];
const before = normal.map(i => i.str).join('|');
fixTextItems(normal);
check(normal.map(i => i.str).join('|') === before, 'texto normal (PT e EN) não muda');

// lixo que nenhuma tradução resolve: aviso
const junk = 'Xq\x01\x02Zk\x05\x06Rr\x07\x11\x12Wv\x14Qz\x15\x16'.repeat(20);
const bad = [{ str: junk, fontName: 't_f5' }];
const stBad = fixTextItems(bad);
check(stBad.bad > 0 && mostlyUnreadable(stBad), 'lixo irrecuperável vira aviso', JSON.stringify(stBad));
check(!/[\x00-\x08\x0e-\x1f]/.test(bad[0].str), 'caracteres de controle somem do texto ilegível');

const FIX = 'fixtures/aizpurua2018.pdf';
if (fs.existsSync(FIX)) {
  const { analyzeFile } = await import('./report.mjs');
  const res = await analyzeFile(FIX, '1-2');
  const read = res.pages.flatMap(p => p.sentences).filter(s => !s.skipped).map(s => s.text).join(' ');
  const titles = res.pages[0].sentences.filter(s => s.role === 'titulo').map(s => s.text).join(' ');
  check(titles.includes('Power Transformer Dissolved Gas Analysis through Bayesian Networks'), 'aizpurua: título legível', titles);
  check(read.includes('maximum diagnosis accuracy of 88.9%'), 'aizpurua: resumo com números', read.slice(0, 300));
  check(!/3RZHU|WKH |DQG /.test(read), 'aizpurua: sem texto embaralhado');
  check(res.pages[0].twoColumn, 'aizpurua: pág. 1 (resumo largo + duas colunas) lida em colunas');
  const a = read.indexOf('POWER transformers are vital'), b = read.indexOf('order to aid in the rapid');
  check(a >= 0 && b > a, 'aizpurua: introdução na ordem certa', read.slice(a - 50, a + 200));
} else {
  console.log('  (sem fixtures/aizpurua2018.pdf: pulando o PDF real)');
}

console.log(`\n${passes} ok, ${failures} falhas`);
if (failures) process.exit(1);
