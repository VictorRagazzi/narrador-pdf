// extract.js
// Lê UMA página do PDF e devolve os pedaços de texto com posição, tamanho de fonte e nome da fonte.
// Também devolve a lista de operações de desenho (para a detecção de figuras).
//
// Coordenadas: tudo em "pontos" do PDF com escala 1, origem no canto SUPERIOR esquerdo.
// A interface multiplica pela escala da tela na hora de desenhar o destaque.

import { fixTextItems } from './glyphfix.js';

export async function extractPage(pdfjs, page) {
  const viewport = page.getViewport({ scale: 1 });

  // A lista de operações carrega as fontes em page.commonObjs; por isso vem antes do texto.
  let ops = null;
  try {
    ops = await page.getOperatorList();
  } catch (e) {
    ops = null;
  }

  const imageInk = ops ? imageInkMaps(page, ops, pdfjs) : null;
  const textContent = await page.getTextContent();
  // fontes sem tabela de letras ("3RZHU" em vez de "Power"): traduz antes de tudo
  const glyphStats = fixTextItems(textContent.items);
  const items = [];

  for (const it of textContent.items) {
    if (!('str' in it)) continue; // marcadores de conteúdo, sem texto

    const t = pdfjs.Util.transform(viewport.transform, it.transform);
    const fontSize = Math.hypot(t[2], t[3]);
    const angle = Math.atan2(t[1], t[0]);

    let realFontName = '';
    try {
      if (page.commonObjs.has(it.fontName)) {
        const font = page.commonObjs.get(it.fontName);
        realFontName = (font && font.name) || '';
      }
    } catch (e) {
      realFontName = '';
    }

    const rotated = Math.abs(angle) > 0.1;
    const box = rotated ? rotatedBox(t, it.width) : { x: t[4], y: t[5] - fontSize, w: it.width, h: fontSize * 1.2 };

    items.push({
      str: it.str,
      eol: !!it.hasEOL,
      x: box.x,
      y: box.y, // topo da linha (de texto girado: topo da caixa que o envolve)
      w: box.w,
      h: box.h,
      fontSize: fontSize,
      fontName: it.fontName,
      realFontName: realFontName,
      bold: /bold|black|heavy|semibold|medi|demi|\.B$|-B$|CMBX/i.test(realFontName),
      rotated: rotated,
      angle: angle, // radianos, na página (origem no topo): -90° = texto que sobe, +90° = texto que desce
    });
  }

  return {
    width: viewport.width,
    height: viewport.height,
    viewport: viewport,
    items: items,
    ops: ops, // {fnArray, argsArray} ou null
    imageInk: imageInk, // Map(idDaImagem -> {cols, rows, cells}) das imagens grandes, ou null
    glyphStats: glyphStats, // {total, fixed, bad}: caracteres traduzidos / ainda ilegíveis (glyphfix.js)
  };
}

// Caixa alinhada aos eixos de um texto girado (ex.: carimbo do arXiv na margem, rótulo de eixo).
// t = matriz do texto na página: (t0,t1) é a direção do texto (comprimento = escala horizontal) e
// (t2,t3) é a direção "para cima" do texto, com comprimento fontSize. Percorre o texto de 0 a width
// ao longo da direção e de -0,2 a 1 fontSize na perpendicular (a mesma proporção da caixa horizontal).
function rotatedBox(t, width) {
  const k = Math.hypot(t[0], t[1]) || 1;
  const dx = (t[0] / k) * width;
  const dy = (t[1] / k) * width;
  const xs = [];
  const ys = [];
  for (const along of [0, 1]) {
    for (const up of [-0.2, 1]) {
      xs.push(t[4] + dx * along + t[2] * up);
      ys.push(t[5] + dy * along + t[3] * up);
    }
  }
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

// Mapa de "tinta" das imagens grandes da página (800 px ou mais nos dois lados).
//
// Serve para PDFs traduzidos: o tradutor apaga o texto original da imagem de fundo da página
// e escreve o texto traduzido por cima. Sobra na imagem só o que não é texto (figuras, caixas,
// gráficos), então onde há tinta no fundo é figura, mesmo sem nenhum desenho vetorial.
// Em vez de guardar os pixels (12 MB por página), guarda uma grade de ~200 colunas com 1 = há tinta
// (pixel que difere do branco). Se a imagem não vier em RGB(A) (ou vier como bitmap), ignora.
const INK_GRID_COLS = 200;
const INK_MIN_PIXELS = 0.03; // fração mínima de pixels com tinta para a célula valer

function imageInkMaps(page, ops, pdfjs) {
  const OPS = pdfjs.OPS;
  const maps = new Map();
  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
    const id = ops.argsArray[i][0];
    if (maps.has(id)) continue;
    try {
      if (!page.objs.has(id)) continue;
      const img = page.objs.get(id);
      if (!img || !img.data || img.width < 800 || img.height < 800) continue;
      const ch = img.kind === 2 ? 3 : img.kind === 3 ? 4 : 0; // RGB_24BPP / RGBA_32BPP
      if (!ch) continue;
      const W = img.width;
      const H = img.height;
      const cell = W / INK_GRID_COLS;
      const cols = INK_GRID_COLS;
      const rows = Math.ceil(H / cell);
      const count = new Float32Array(cols * rows);
      const d = img.data;
      for (let y = 0; y < H; y++) {
        const rowBase = Math.floor(y / cell) * cols;
        for (let x = 0; x < W; x++) {
          const k = (y * W + x) * ch;
          if (d[k] < 200 || d[k + 1] < 200 || d[k + 2] < 200) count[rowBase + Math.floor(x / cell)]++;
        }
      }
      const cells = new Uint8Array(cols * rows);
      for (let k = 0; k < cells.length; k++) if (count[k] >= cell * cell * INK_MIN_PIXELS) cells[k] = 1;
      maps.set(id, { cols: cols, rows: rows, cells: cells });
    } catch (e) {
      // imagem que não decodifica: sem mapa
    }
  }
  return maps.size ? maps : null;
}
