// test/check-sw.mjs
// Falha se a lista de pré-cache / versão em sw.js não bater com os arquivos reais do app.
import { swIsCurrent, computeBuild } from '../scripts/build-sw.mjs';

const { version, urls } = computeBuild();
if (swIsCurrent()) {
  console.log(`check-sw: ok (versão ${version}, ${urls.length} arquivos)`);
} else {
  console.error('check-sw: FALHOU: sw.js está desatualizado. Rode "npm run build-sw".');
  process.exit(1);
}
