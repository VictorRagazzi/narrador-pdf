// scripts/build-sw.mjs
// Reescreve a lista de pré-cache e a versão em sw.js a partir dos arquivos reais do app.
// A versão é um hash do conteúdo: qualquer mudança em qualquer arquivo gera um cache novo.
//
// Uso: node scripts/build-sw.mjs           (reescreve sw.js)
//      node scripts/build-sw.mjs --check   (só confere; sai com erro se sw.js estiver desatualizado)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TEXT = /\.(html|js|json|webmanifest|svg|txt|css)$/;

// Arquivos publicados (os mesmos de .github/workflows/pages.yml), menos o próprio sw.js.
const ROOT_FILES = ['index.html', 'manifest.webmanifest', 'privacidade.html'];
const DIRS = ['src', 'vendor', 'icons'];
// Motor da voz do Narrador (~11 MB): fora do pré-cache, para ninguém baixar sem usar. O sw.js guarda
// esses arquivos num cache próprio ('narrador-vozes-v1') na primeira vez que a voz é usada.
const ON_DEMAND = ['vendor/onnxruntime/', 'vendor/piper/'];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

export function listFiles() {
  const files = [...ROOT_FILES];
  for (const d of DIRS) files.push(...walk(join(ROOT, d)).map(p => relative(ROOT, p).split(sep).join('/')));
  return files.filter(f => !ON_DEMAND.some(d => f.startsWith(d))).sort();
}

export function computeBuild() {
  const files = listFiles();
  const hash = createHash('sha256');
  for (const f of files) {
    let data = readFileSync(join(ROOT, f));
    // fim de linha do Windows (CRLF) não pode mudar o hash
    if (TEXT.test(f)) data = Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'));
    hash.update(f + '\0').update(data).update('\0');
  }
  const version = hash.digest('hex').slice(0, 10);
  const urls = ['./', ...files];
  const block = `// @build-begin\nconst VERSION = '${version}';\nconst PRECACHE = [\n${urls.map(u => `  '${u}',`).join('\n')}\n];\n// @build-end`;
  return { version, urls, block };
}

const BLOCK_RE = /\/\/ @build-begin[\s\S]*?\/\/ @build-end/;

export function swIsCurrent() {
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8').replace(/\r\n/g, '\n');
  const m = sw.match(BLOCK_RE);
  return !!m && m[0] === computeBuild().block;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version, urls, block } = computeBuild();
  if (process.argv.includes('--check')) {
    if (!swIsCurrent()) { console.error('sw.js desatualizado: rode "npm run build-sw".'); process.exit(1); }
    console.log('sw.js em dia (versão ' + version + ', ' + urls.length + ' arquivos)');
  } else {
    const path = join(ROOT, 'sw.js');
    const sw = readFileSync(path, 'utf8');
    writeFileSync(path, sw.replace(BLOCK_RE, () => block));
    console.log('sw.js atualizado: versão ' + version + ', ' + urls.length + ' arquivos');
  }
}
