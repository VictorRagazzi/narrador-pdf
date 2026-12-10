// layout.js
// Junta os pedaços de texto em LINHAS e coloca as linhas na ordem de leitura.
// Detecta páginas de duas colunas: lê largura total, depois coluna esquerda, depois direita.
//
// Saída: lista de blocos (um por linha), no formato do contrato:
// {
//   text,          // texto da linha como aparece no PDF
//   ranges,        // [{a,b,box}] onde cada pedaço do PDF está dentro de text
//   boxes,         // [{x,y,w,h}] em pontos, escala 1
//   fontSize,      // tamanho de fonte dominante da linha
//   bold,          // true se a maior parte da linha é negrito
//   column,        // 'single' | 'full' | 'left' | 'right'
//   role,          // 'corpo' no início; filtros trocam para titulo, legenda, cabecalho, rodape, figura, referencia, formula
//   skip,          // true = não falar
//   reason,        // motivo do skip, em português, para o modo de depuração
//   pauseBefore, pauseAfter // ms de pausa (usado por títulos)
// }

// Agrupa os pedaços em linhas pela BASELINE (y + fontSize), não pelo topo: índice (subscrito) e
// expoente (sobrescrito) têm fonte menor e baseline deslocada, e pelo topo caíam em outra linha.
// Passo 1: pedaços com a mesma baseline formam uma linha.
// Passo 2: pedaço de fonte bem menor que a de uma linha vizinha (<= 85%), com a baseline a no
//   máximo meio corpo dela e colado nela na horizontal, é índice/expoente e passa para essa linha.
//   Linhas de verdade ficam a >= ~1,1 corpo uma da outra e nunca entram nesse limite.
const ACCENT = /^[ˆˇ˘˙¨´`˜¯˚˛^~]$/;
function groupIntoLines(items) {
  const base = r => r.y + r.fontSize;
  const sorted = items
    .filter(r => r.str.trim() !== '' && r.w > 0)
    .sort((a, b) => base(a) - base(b) || a.x - b.x);

  const lines = [];
  for (const r of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(base(r) - last.base) < Math.min(r.fontSize, last.items[0].fontSize) * 0.5) {
      last.items.push(r);
    } else {
      lines.push({ base: base(r), items: [r] });
    }
  }

  // fonte dominante de cada linha (a do pedaço com mais caracteres)
  for (const l of lines) {
    let best = -1;
    for (const r of l.items) {
      const n = r.str.trim().length;
      if (n > best) { best = n; l.fontSize = r.fontSize; }
    }
  }

  // índices e expoentes: da esquerda para a direita, para que um índice de dois pedaços ("1" "2") grude
  const candidates = [];
  for (const l of lines) for (const r of l.items) candidates.push({ r, from: l });
  candidates.sort((a, b) => a.r.x - b.r.x);
  for (const { r, from } of candidates) {
    let target = null;
    let bestDy = Infinity;
    // acento solto (Â, ā): mesma fonte do texto, mas fica mais alto que um expoente
    const accent = ACCENT.test(r.str.trim());
    for (const m of lines) {
      if (m === from || (!accent && r.fontSize > m.fontSize * 0.85)) continue;
      const dy = Math.abs(base(r) - m.base);
      if (dy > m.fontSize * (accent ? 0.9 : 0.5) || dy >= bestDy) continue;
      const near = m.items.some(o => o.fontSize >= r.fontSize && r.x <= o.x + o.w + m.fontSize * 0.6 && r.x + r.w >= o.x - m.fontSize * 0.6);
      if (near) { target = m; bestDy = dy; }
    }
    if (target && from.items.length) {
      // só move se a linha de origem for uma linha de pedaços pequenos (fonte dominante menor que a do destino)
      if (!accent && from.fontSize > target.fontSize * 0.85) continue;
      from.items.splice(from.items.indexOf(r), 1);
      target.items.push(r);
    }
  }
  return lines.filter(l => l.items.length).sort((a, b) => a.base - b.base);
}

// Procura o "corredor" entre as colunas: a posição x (entre 35% e 65% da largura)
// que é atravessada por menos linhas. Nem sempre fica no meio exato da página.
function findGutter(lines, pageWidth) {
  let bestX = pageWidth / 2;
  let bestCount = Infinity;
  for (let x = pageWidth * 0.35; x <= pageWidth * 0.65; x += 1) {
    let count = 0;
    for (const l of lines) {
      if (l.items.some(r => r.x < x + 1 && r.x + r.w > x - 1)) count++;
    }
    // em empate, prefere o mais perto do meio
    if (count < bestCount || (count === bestCount && Math.abs(x - pageWidth / 2) < Math.abs(bestX - pageWidth / 2))) {
      bestCount = count;
      bestX = x;
    }
  }
  return { x: bestX, crossing: bestCount };
}

// Página de duas colunas = a maioria das linhas não atravessa o corredor e há texto dos dois lados.
function detectColumns(lines, pageWidth) {
  if (lines.length < 10) return null;
  const g = findGutter(lines, pageWidth);
  let both = 0;
  for (const l of lines) {
    const crosses = l.items.some(r => r.x < g.x + 1 && r.x + r.w > g.x - 1);
    // conta só linhas com TEXTO CORRIDO dos dois lados (largura >= 28% da página).
    // Tabelas têm células curtas e não devem virar "duas colunas".
    const leftItems = l.items.filter(r => r.x + r.w <= g.x);
    const rightItems = l.items.filter(r => r.x >= g.x);
    const extent = its => its.length ? Math.max(...its.map(r => r.x + r.w)) - Math.min(...its.map(r => r.x)) : 0;
    if (!crosses && extent(leftItems) >= pageWidth * 0.28 && extent(rightItems) >= pageWidth * 0.28) both++;
  }
  if (both >= 5 && g.crossing / lines.length < 0.35) return g.x;
  // primeira página de artigo: título, autores e resumo de largura total ocupam quase metade das
  // linhas, mas embaixo há bastante texto corrido em duas colunas. Coluna única nunca chega perto
  // de 10 linhas com texto corrido dos dois lados sem nada atravessando o corredor.
  if (both >= 10 && g.crossing / lines.length < 0.6) return g.x;
  return null;
}

// Quebra uma linha visual em pedaços separados por um espaço horizontal grande.
function splitByGap(items) {
  const parts = [];
  let cur = [];
  let lastEnd = null;
  for (const r of items) {
    if (lastEnd !== null && r.x - lastEnd > r.fontSize * 2.5) {
      parts.push(cur);
      cur = [];
    }
    cur.push(r);
    lastEnd = Math.max(lastEnd === null ? -Infinity : lastEnd, r.x + r.w);
  }
  if (cur.length) parts.push(cur);
  return parts;
}

// vertical = texto girado em 90°: os pedaços já vêm na ordem de leitura (não ordena por x) e
// são separados por espaço.
function makeBlock(items, column, vertical) {
  if (!vertical) items.sort((a, b) => a.x - b.x);
  // monta o texto da linha e guarda onde cada pedaço começa/termina (para o destaque)
  let text = '';
  let lastEnd = null;
  const ranges = [];
  for (const r of items) {
    const piece = r.str.replace(/\s+/g, ' ');
    const gapped = vertical || (lastEnd !== null && r.x - lastEnd > r.fontSize * 0.12);
    if (lastEnd !== null && gapped && !/\s$/.test(text) && !/^\s/.test(piece)) {
      text += ' ';
    }
    const a = text.length;
    text += piece;
    ranges.push({ a: a, b: text.length, box: { x: r.x, y: r.y, w: r.w, h: r.h } });
    lastEnd = r.x + r.w;
  }

  // fonte dominante = a do pedaço com mais caracteres
  let fontSize = 0;
  let best = -1;
  let boldChars = 0;
  let allChars = 0;
  for (const r of items) {
    const n = r.str.trim().length;
    if (n > best) { best = n; fontSize = r.fontSize; }
    allChars += n;
    if (r.bold) boldChars += n;
  }

  return {
    text: text,
    ranges: ranges, // [{a,b,box}] posição de cada pedaço dentro de text
    boxes: items.map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h })),
    items: items, // pedaços originais (filtros podem usar fontName, rotated etc.)
    fontSize: fontSize,
    bold: allChars > 0 && boldChars / allChars > 0.6,
    column: column,
    role: 'corpo',
    skip: false,
    reason: '',
    pauseBefore: 0,
    pauseAfter: 0,
  };
}

// Texto girado (carimbo do arXiv, rótulo de eixo, página em paisagem) não é uma linha horizontal:
// fica fora do agrupamento em linhas e da detecção de colunas. Vai no FIM da página, com a coluna
// em que o centro cai. Texto vertical (90°) com o mesmo eixo vira UMA linha (o carimbo do arXiv vem
// em vários pedaços: "arXiv:...", "[cs.CL]", "21 Nov 2022"), lida na direção do texto; as linhas
// seguem a ordem de leitura de uma página girada (texto que sobe: da esquerda para a direita;
// texto que desce: da direita para a esquerda). Texto girado de outro jeito: um bloco por pedaço.
function rotatedBlocks(items, gutter) {
  const valid = items.filter(r => r.str.trim() !== '' && r.w > 0 && r.h > 0);
  const colOf = cx => (gutter === null ? 'single' : cx < gutter ? 'left' : 'right');
  const cxOf = r => r.x + r.w / 2;
  const groups = [];
  const others = [];
  for (const r of valid) {
    if (Math.abs(Math.sin(r.angle)) <= 0.9) {
      others.push(r);
      continue;
    }
    const up = Math.sin(r.angle) < 0;
    const g = groups.find(o => o.up === up && Math.abs(o.cx - cxOf(r)) < r.fontSize * 0.6);
    if (g) g.items.push(r);
    else groups.push({ up: up, cx: cxOf(r), items: [r] });
  }
  const out = [];
  groups.sort((a, b) => (a.up === b.up ? (a.up ? a.cx - b.cx : b.cx - a.cx) : a.up ? -1 : 1));
  for (const g of groups) {
    // ordem de leitura ao longo do eixo vertical
    g.items.sort((a, b) => (g.up ? b.y + b.h - (a.y + a.h) : a.y - b.y));
    out.push(makeBlock(g.items, colOf(g.cx), true));
  }
  others.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const r of others) out.push(makeBlock([r], colOf(cxOf(r))));
  return out;
}

export function buildBlocks(raw) {
  const lines = groupIntoLines(raw.items.filter(r => !r.rotated));
  const gutter = detectColumns(lines, raw.width);
  const blocks = [];

  if (gutter === null) {
    for (const l of lines) {
      l.items.sort((a, b) => a.x - b.x);
      // página de coluna única: um vão grande na linha separa texto de uma figura ao lado
      const parts = splitByGap(l.items);
      parts.forEach((part, k) => {
        const b = makeBlock(part, 'single');
        b.gapPart = k > 0; // pedaço depois de um vão (ex.: rótulo de figura ou número no sumário)
        blocks.push(b);
      });
    }
    for (const b of rotatedBlocks(raw.items.filter(r => r.rotated), null)) blocks.push(b);
    return { blocks, twoColumn: false };
  }

  const mid = gutter;
  const gap = 1;
  let left = [];
  let right = [];
  const flush = () => {
    for (const b of left) blocks.push(b);
    for (const b of right) blocks.push(b);
    left = [];
    right = [];
  };

  for (const l of lines) {
    const crosses = l.items.some(r => r.x < mid + gap && r.x + r.w > mid - gap);
    if (crosses) {
      // título, autores, figura ou tabela de largura total: fecha as colunas de cima
      flush();
      blocks.push(makeBlock(l.items, 'full'));
      continue;
    }
    const lp = l.items.filter(r => r.x + r.w / 2 < mid);
    const rp = l.items.filter(r => r.x + r.w / 2 >= mid);
    lp.sort((a, b) => a.x - b.x);
    rp.sort((a, b) => a.x - b.x);
    if (lp.length) left.push(makeBlock(lp, 'left'));
    if (rp.length) right.push(makeBlock(rp, 'right'));
  }
  flush();
  for (const b of rotatedBlocks(raw.items.filter(r => r.rotated), mid)) blocks.push(b);
  return { blocks, twoColumn: true };
}

export { splitByGap };
