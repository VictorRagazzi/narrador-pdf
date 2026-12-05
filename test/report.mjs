// test/report.mjs
// Roda o pipeline sobre os PDFs de fixtures/ e escreve report/<arquivo>.txt
// mostrando, página por página, o que seria LIDO e o que seria PULADO (com o motivo).
//
// Uso:  node test/report.mjs                 (todos os PDFs)
//       node test/report.mjs ctrl-g          (só os que contêm "ctrl-g" no nome)
//       node test/report.mjs darwiche 30-45  (só as páginas 30 a 45)

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createContext, analyzePage } from '../src/pipeline.js';

const require = createRequire(import.meta.url);
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');

export async function openPdf(file) {
  const data = new Uint8Array(fs.readFileSync(file));
  return pdfjs.getDocument({ data, disableFontFace: true, verbosity: 0 }).promise;
}

export function pagesToCheck(numPages, range) {
  if (range) {
    const [a, b] = range.split('-').map(Number);
    const out = [];
    for (let i = a; i <= (b || a); i++) if (i >= 1 && i <= numPages) out.push(i - 1);
    return out;
  }
  if (numPages <= 60) return [...Array(numPages).keys()];
  // livro grande: primeiras 40 páginas + uma a cada 20
  const set = new Set();
  for (let i = 0; i < 40; i++) set.add(i);
  for (let i = 40; i < numPages; i += 20) set.add(i);
  return [...set].sort((a, b) => a - b);
}

export async function analyzeFile(file, range, settings) {
  const doc = await openPdf(file);
  const ctx = createContext(pdfjs, doc, settings);
  const pages = [];
  for (const i of pagesToCheck(doc.numPages, range)) {
    pages.push(await analyzePage(ctx, i));
  }
  return { file, numPages: doc.numPages, pages };
}

function formatReport(res) {
  const lines = [];
  const counts = {};
  lines.push(`# ${path.basename(res.file)} — ${res.numPages} páginas`);
  for (const p of res.pages) {
    lines.push('');
    lines.push(`=== Página ${p.index + 1}${p.twoColumn ? ' (2 colunas)' : ''} ===`);
    for (const s of p.sentences) {
      if (s.skipped) {
        counts[s.reason || s.role] = (counts[s.reason || s.role] || 0) + 1;
        lines.push(`  [PULADO: ${s.reason || s.role}] ${s.text.slice(0, 140)}`);
      } else {
        const tag = s.role !== 'corpo' ? s.role.toUpperCase() : s.math ? 'FÓRMULA' : 'LIDO';
        const extra = s.speech !== s.text.replace(/\s+/g, ' ') ? `   >> fala: ${s.speech.slice(0, 140)}` : '';
        lines.push(`  [${tag}] ${s.text.slice(0, 200)}${extra}`);
      }
    }
  }
  lines.splice(1, 0, `Pulados por motivo: ${JSON.stringify(counts)}`);
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) { // vale também no Windows (file:///C:/...)
  const filter = (process.argv[2] || '').toLowerCase();
  const range = process.argv[3];
  const dir = path.resolve('fixtures');
  const reportDir = process.env.REPORT_DIR || 'report';
  fs.mkdirSync(reportDir, { recursive: true });
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.pdf') && f.toLowerCase().includes(filter));
  for (const f of files) {
    const t0 = Date.now();
    const res = await analyzeFile(path.join(dir, f), range);
    const out = path.join(reportDir, f.replace(/\.pdf$/i, '.txt'));
    fs.writeFileSync(out, formatReport(res));
    console.log(`${f}: ${res.pages.length} páginas analisadas em ${Date.now() - t0} ms -> ${out}`);
  }
}
