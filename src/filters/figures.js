// filters/figures.js
// Frente B: figuras.
//
// O que faz:
//   1. Procura as ÁREAS DE FIGURA da página só com os dados do PDF (sem IA):
//      - imagens (fotos, gráficos rasterizados);
//      - regiões com muitos desenhos vetoriais juntos (gráficos do matplotlib, diagramas TikZ, redes bayesianas).
//   2. Texto que está dentro de uma área de figura (rótulos de eixo, números, texto de diagrama)
//      vira role 'figura' e é pulado (skip=true).
//   3. Quando a área não é encontrada, usa pistas: várias linhas seguidas com fonte bem menor que a do corpo,
//      curtas / cheias de números / giradas.
//   4. LEGENDAS ("Figure 1.", "Fig. 3:", "Table 2:", "Figura 1 –", "Tabela 2") viram role 'legenda',
//      junto com as linhas seguintes do mesmo parágrafo. Legenda nunca é pulada (a não ser que readCaptions=false).
//   5. TABELAS desenhadas (região cuja legenda mais próxima é "Table/Tabela/Quadro", ou só de retângulos
//      e linhas retas sem legenda por perto) são lidas normalmente. Ver PULAR_TABELAS.
//
// Cuidados contra falso positivo (pular texto do corpo é pior que ler um rótulo de eixo):
//   - a área de recorte (clip) do PDF é respeitada: fundo de figura maior que a figura não conta;
//   - linha que mistura corpo e figura (figura ao lado do texto) não é pulada;
//   - região cheia de prosa do corpo é tratada como moldura de texto, não figura;
//   - índices de fórmula (fonte pequena colada numa linha do corpo) não contam como pista de figura;
//   - a fonte do corpo é medida no documento todo (amostra de páginas), não só na página.
//
// Coordenadas: as mesmas do extract.js (pontos, escala 1, origem no canto superior esquerdo).
// Uma caixa aqui é sempre { x0, y0, x1, y1 } (x0 < x1, y0 < y1).

// ---------------------------------------------------------------------------------------------
// Constantes de ajuste (todas em pontos do PDF, a não ser quando dito)
// ---------------------------------------------------------------------------------------------

const JUNTAR_DESENHOS = 6;        // dois desenhos a menos disso um do outro fazem parte da mesma região
const JUNTAR_REGIOES = 12;        // regiões tão próximas assim viram uma só
const MIN_DESENHOS_REGIAO = 6;    // região vetorial precisa de pelo menos tantos desenhos
const MIN_LADO_REGIAO = 30;       // e ter pelo menos este tamanho de largura e de altura
const MIN_LADO_IMAGEM = 25;       // imagens menores que isso são ícones/logos: ignoradas
const FRACAO_DENTRO = 0.6;        // linha é "de figura" se 60% dos seus caracteres estiverem dentro da região

// Tabelas desenhadas com texto (não imagem) são LIDAS por padrão: o texto delas é conteúdo do PDF.
// Trocar para true faz o texto das tabelas reconhecidas ser pulado também (motivo 'texto de tabela').
const PULAR_TABELAS = false;

// Começo de legenda: "Figure 1", "Fig. 3", "Table 2", "Figura 1", "Tabela 2", "Quadro 4", "Figure A.1", "Figure 3a"
const RE_LEGENDA = /^\s*(Figure|Fig\.|Figs\.|Table|Figura|Fig|Tabela|Quadro|Gráfico)\s*(S?[A-Z]?\d+(\.\d+)*[a-z]?)/i;

// ---------------------------------------------------------------------------------------------
// Pequenas funções de caixa
// ---------------------------------------------------------------------------------------------

function areaCaixa(c) {
  return Math.max(0, c.x1 - c.x0) * Math.max(0, c.y1 - c.y0);
}

function areaIntersecao(a, b) {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  return w * h;
}

// distância entre duas caixas (0 se encostam ou se cruzam)
function distanciaCaixas(a, b) {
  const dx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));
  const dy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
  return Math.max(dx, dy);
}

function unirCaixas(a, b) {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

function aumentarCaixa(c, m) {
  return { x0: c.x0 - m, y0: c.y0 - m, x1: c.x1 + m, y1: c.y1 + m };
}

// fração dos caracteres da linha cujos pedaços estão (pelo menos metade) dentro da caixa
function fracaoDentro(bl, caixa) {
  let total = 0;
  let dentro = 0;
  for (const it of bl.items || []) {
    const n = it.str.trim().length;
    if (!n) continue;
    total += n;
    const ci = { x0: it.x, y0: it.y, x1: it.x + it.w, y1: it.y + it.h };
    const a = areaCaixa(ci);
    if (a > 0 && areaIntersecao(ci, caixa) / a >= 0.5) dentro += n;
  }
  return total ? dentro / total : 0;
}

// a maior parte dos caracteres da linha está girada (rótulo de eixo vertical)
function maioriaGirada(bl) {
  let total = 0;
  let girados = 0;
  for (const it of bl.items || []) {
    const n = it.str.trim().length;
    total += n;
    if (it.rotated) girados += n;
  }
  return total > 0 && girados / total > 0.5;
}

// caixa de uma linha (bloco) de texto
function caixaDoBloco(bl) {
  let c = null;
  for (const b of bl.boxes) {
    const cb = { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
    c = c ? unirCaixas(c, cb) : cb;
  }
  return c;
}

// ---------------------------------------------------------------------------------------------
// 1. Lê a lista de operações do PDF e devolve todos os desenhos (caminhos e imagens) com sua caixa.
// ---------------------------------------------------------------------------------------------
//
// Cada desenho: { x0, y0, x1, y1, tipo: 'imagem' | 'caminho', fino: bool }
//   fino = linha reta horizontal ou vertical (régua de tabela, sublinhado, borda de caixa).

export function coletarDesenhos(raw, pdfjs) {
  const desenhos = [];
  if (!raw.ops || !raw.ops.fnArray) return desenhos;

  const OPS = pdfjs.OPS;
  const Util = pdfjs.Util;
  const fnArray = raw.ops.fnArray;
  const argsArray = raw.ops.argsArray;
  const viewportT = raw.viewport.transform;

  let ctm = [1, 0, 0, 1, 0, 0];   // matriz atual (espaço do usuário do PDF)
  let recorte = null;              // área de recorte (clip) atual, já na página; null = sem recorte
  const pilha = [];                // pilha de { ctm, recorte } para save/restore
  let caminhoPendente = [];        // subcaminhos construídos e ainda não pintados
  let recortePendente = false;     // houve "clip": o próximo caminho pintado/terminado vira recorte

  // converte um ponto do espaço atual para coordenadas da página (origem no topo)
  // (a matriz final é guardada em mPagina e só recalculada quando ctm muda)
  let mPagina = null;
  let ctmDeMPagina = null;
  const paraPagina = (x, y) => {
    if (ctmDeMPagina !== ctm) {
      mPagina = Util.transform(viewportT, ctm);
      ctmDeMPagina = ctm;
    }
    return Util.applyTransform([x, y], mPagina);
  };

  // caixa (na página) do quadrado unitário transformado pela matriz atual: é onde a imagem fica
  const caixaDaImagem = () => {
    const pts = [paraPagina(0, 0), paraPagina(1, 0), paraPagina(0, 1), paraPagina(1, 1)];
    return caixaDePontos(pts);
  };

  // corta a caixa do desenho pela área de recorte (o que fica fora não aparece na página)
  const guardar = (c) => {
    if (recorte) {
      c.x0 = Math.max(c.x0, recorte.x0);
      c.y0 = Math.max(c.y0, recorte.y0);
      c.x1 = Math.min(c.x1, recorte.x1);
      c.y1 = Math.min(c.y1, recorte.y1);
      if (c.x1 < c.x0 || c.y1 < c.y0) return; // totalmente escondido
    }
    desenhos.push(c);
  };

  // o caminho pendente vira (ou estreita) a área de recorte
  const aplicarRecorte = () => {
    if (!recortePendente) return;
    recortePendente = false;
    let caixa = null;
    for (const s of caminhoPendente) caixa = caixa ? unirCaixas(caixa, s) : { x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1 };
    if (!caixa) return;
    if (recorte) {
      caixa = {
        x0: Math.max(caixa.x0, recorte.x0), y0: Math.max(caixa.y0, recorte.y0),
        x1: Math.min(caixa.x1, recorte.x1), y1: Math.min(caixa.y1, recorte.y1),
      };
    }
    recorte = caixa;
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];

    if (fn === OPS.save) {
      pilha.push({ ctm: ctm.slice(), recorte: recorte });
    } else if (fn === OPS.restore) {
      if (pilha.length) {
        const st = pilha.pop();
        ctm = st.ctm;
        recorte = st.recorte;
      }
    } else if (fn === OPS.transform) {
      ctm = Util.transform(ctm, args);
    } else if (fn === OPS.paintFormXObjectBegin) {
      // formulário (XObject): funciona como save + transform(matriz) + recorte na sua caixa (bbox)
      pilha.push({ ctm: ctm.slice(), recorte: recorte });
      const matriz = args && args[0];
      if (matriz && matriz.length === 6) ctm = Util.transform(ctm, matriz);
      const bbox = args && args[1];
      if (bbox && bbox.length === 4) {
        let c = caixaDePontos([paraPagina(bbox[0], bbox[1]), paraPagina(bbox[2], bbox[1]), paraPagina(bbox[0], bbox[3]), paraPagina(bbox[2], bbox[3])]);
        if (recorte) {
          c = { x0: Math.max(c.x0, recorte.x0), y0: Math.max(c.y0, recorte.y0), x1: Math.min(c.x1, recorte.x1), y1: Math.min(c.y1, recorte.y1) };
        }
        recorte = c;
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      if (pilha.length) {
        const st = pilha.pop();
        ctm = st.ctm;
        recorte = st.recorte;
      }
    } else if (fn === OPS.constructPath) {
      // args = [ops, coords, minMax] (pdf.js 3.11). Calcula a caixa de cada subcaminho.
      const sub = subcaminhos(args[0], args[1], OPS, paraPagina);
      for (const s of sub) caminhoPendente.push(s);
    } else if (fn === OPS.shadingFill) {
      // degradê: pinta a área de recorte inteira (ex.: barra de cores de um gráfico)
      if (recorte) {
        desenhos.push({ x0: recorte.x0, y0: recorte.y0, x1: recorte.x1, y1: recorte.y1, tipo: 'caminho', fino: false, reto: true });
      }
    } else if (fn === OPS.clip || fn === OPS.eoClip) {
      recortePendente = true;
    } else if (
      fn === OPS.stroke || fn === OPS.closeStroke || fn === OPS.fill || fn === OPS.eoFill ||
      fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke
    ) {
      // no PDF o recorte vale a partir do desenho seguinte; o próprio caminho é pintado sem ele
      const eraRecorte = recortePendente;
      for (const s of caminhoPendente) guardar(s);
      if (eraRecorte) aplicarRecorte();
      caminhoPendente = [];
    } else if (fn === OPS.endPath) {
      // caminho que só serviu de recorte (clip): não é desenho
      aplicarRecorte();
      caminhoPendente = [];
    } else if (
      fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject ||
      fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat ||
      fn === OPS.paintInlineImageXObjectGroup || fn === OPS.paintImageMaskXObjectGroup ||
      fn === OPS.paintSolidColorImageMask
    ) {
      const c = caixaDaImagem();
      c.tipo = 'imagem';
      c.fino = false;
      c.reto = false;
      // mapa de tinta da imagem (só existe para imagens grandes; ver extract.js) com a caixa inteira dela
      if (fn === OPS.paintImageXObject && raw.imageInk && raw.imageInk.has(args[0])) {
        c.tinta = raw.imageInk.get(args[0]);
        c.caixaTinta = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
      }
      guardar(c);
    }
  }
  return desenhos;
}

function caixaDePontos(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1 };
}

// Quebra um constructPath em subcaminhos (cada moveTo ou rectangle começa um novo)
// e devolve a caixa de cada um, já em coordenadas da página.
function subcaminhos(pathOps, coords, OPS, paraPagina) {
  const out = [];
  let pts = [];
  let temCurva = false;
  let temDiagonal = false;
  let j = 0;

  const fechar = () => {
    if (pts.length >= 2) {
      const c = caixaDePontos(pts);
      const w = c.x1 - c.x0;
      const h = c.y1 - c.y0;
      c.tipo = 'caminho';
      // linha reta horizontal/vertical (ou retângulo achatado): régua de tabela, sublinhado
      c.fino = !temCurva && (w < 2 || h < 2);
      // reto = só segmentos horizontais/verticais (retângulos, réguas): cara de tabela ou gráfico de barras
      c.reto = !temCurva && !temDiagonal;
      out.push(c);
    }
    pts = [];
    temCurva = false;
    temDiagonal = false;
  };

  for (let k = 0; k < pathOps.length; k++) {
    const op = pathOps[k] | 0;
    if (op === OPS.rectangle) {
      fechar();
      const x = coords[j++], y = coords[j++], w = coords[j++], h = coords[j++];
      pts = [paraPagina(x, y), paraPagina(x + w, y), paraPagina(x, y + h), paraPagina(x + w, y + h)];
      fechar();
    } else if (op === OPS.moveTo) {
      fechar();
      pts.push(paraPagina(coords[j++], coords[j++]));
    } else if (op === OPS.lineTo) {
      const p = paraPagina(coords[j++], coords[j++]);
      const q = pts[pts.length - 1];
      if (q && Math.abs(p[0] - q[0]) > 0.5 && Math.abs(p[1] - q[1]) > 0.5) temDiagonal = true;
      pts.push(p);
    } else if (op === OPS.curveTo) {
      // usa os pontos de controle: a caixa fica um pouco maior que a curva, tudo bem
      pts.push(paraPagina(coords[j], coords[j + 1]));
      pts.push(paraPagina(coords[j + 2], coords[j + 3]));
      pts.push(paraPagina(coords[j + 4], coords[j + 5]));
      j += 6;
      temCurva = true;
    } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
      pts.push(paraPagina(coords[j], coords[j + 1]));
      pts.push(paraPagina(coords[j + 2], coords[j + 3]));
      j += 4;
      temCurva = true;
    } else if (op === OPS.closePath) {
      // nada: o caminho volta para o começo, que já está nos pontos
    }
  }
  fechar();
  return out;
}

// ---------------------------------------------------------------------------------------------
// 2. Agrupa os desenhos em REGIÕES DE FIGURA.
// ---------------------------------------------------------------------------------------------
//
// Regras:
//   - descarta desenhos que cobrem quase a página toda (fundo) ou que estão fora da página;
//   - imagem com tamanho razoável já é uma região (a não ser que cubra a página quase toda:
//     PDF escaneado com texto por cima não é figura);
//   - caminhos próximos são juntados; um grupo vira região se tiver muitos desenhos e
//     não for só linhas retas (grupo só de linhas retas = grade de tabela, que deve ser lida).

export function encontrarRegioes(raw, pdfjs) {
  const W = raw.width;
  const H = raw.height;
  const areaPagina = W * H;
  const todos = coletarDesenhos(raw, pdfjs);

  const imagens = [];
  const caminhos = [];
  const regioesDeFundo = [];
  for (const d of todos) {
    // recorta na página
    const c = { x0: Math.max(0, d.x0), y0: Math.max(0, d.y0), x1: Math.min(W, d.x1), y1: Math.min(H, d.y1), tipo: d.tipo, fino: d.fino, reto: d.reto };
    if (c.x1 <= c.x0 && c.y1 <= c.y0) continue; // fora da página
    if (c.x1 < c.x0 || c.y1 < c.y0) continue;
    const a = areaCaixa(c);
    if (a > areaPagina * 0.5) {
      // fundo da página, moldura da página, página escaneada. Se o fundo tem mapa de tinta (PDF
      // traduzido: texto apagado da imagem), o que sobrou nele são as figuras.
      if (d.tinta) for (const r of regioesDeTinta(d.tinta, d.caixaTinta, W, H)) regioesDeFundo.push(r);
      continue;
    }
    if (d.tipo === 'imagem') {
      if (c.x1 - c.x0 >= MIN_LADO_IMAGEM && c.y1 - c.y0 >= MIN_LADO_IMAGEM) imagens.push(c);
    } else {
      caminhos.push(c);
    }
  }

  // junta caminhos próximos (união simples, O(n²) — páginas têm no máximo alguns milhares de caminhos)
  const grupos = juntarProximos(caminhos, JUNTAR_DESENHOS);

  const regioes = [];
  for (const img of imagens) {
    regioes.push({ x0: img.x0, y0: img.y0, x1: img.x1, y1: img.y1, n: 1, imagem: true, soReto: false });
  }
  for (const r of regioesDeFundo) regioes.push(r);
  const sobras = []; // grupos pequenos demais para serem região sozinhos (setas, caixinhas soltas)
  for (const g of grupos) {
    const w = g.caixa.x1 - g.caixa.x0;
    const h = g.caixa.y1 - g.caixa.y0;
    const naoFinos = g.itens.filter(d => !d.fino).length;
    // pequeno demais, poucos desenhos, ou só linhas retas horizontais/verticais (grade de tabela, moldura)
    if (w < MIN_LADO_REGIAO || h < MIN_LADO_REGIAO || g.itens.length < MIN_DESENHOS_REGIAO || naoFinos < 2) {
      sobras.push(g);
      continue;
    }
    // soReto = só retângulos e linhas retas: pode ser tabela (com faixas coloridas) ou gráfico de barras
    const soReto = g.itens.every(d => d.reto);
    regioes.push({ x0: g.caixa.x0, y0: g.caixa.y0, x1: g.caixa.x1, y1: g.caixa.y1, n: g.itens.length, imagem: false, naoFinos: naoFinos, soReto: soReto });
  }

  // regiões muito próximas (partes da mesma figura) viram uma só
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (let i = 0; i < regioes.length && !mudou; i++) {
      for (let j = i + 1; j < regioes.length && !mudou; j++) {
        if (distanciaCaixas(regioes[i], regioes[j]) <= JUNTAR_REGIOES) {
          const u = unirCaixas(regioes[i], regioes[j]);
          u.n = regioes[i].n + regioes[j].n;
          u.imagem = regioes[i].imagem || regioes[j].imagem;
          u.fundo = !!(regioes[i].fundo && regioes[j].fundo);
          u.soReto = regioes[i].soReto && regioes[j].soReto;
          regioes[i] = u;
          regioes.splice(j, 1);
          mudou = true;
        }
      }
    }
  }

  // sobras coladas numa região (setas, caixinhas, a barra de cores de uma legenda interna)
  // fazem parte da mesma figura. Só entram sobras PEQUENAS perto da região (no máximo metade do
  // tamanho dela): uma régua de página inteira ou o fio do cabeçalho não pode esticar a figura.
  mudou = true;
  while (mudou) {
    mudou = false;
    for (let k = 0; k < sobras.length; k++) {
      const g = sobras[k];
      for (const r of regioes) {
        const gw = g.caixa.x1 - g.caixa.x0;
        const gh = g.caixa.y1 - g.caixa.y0;
        if (gw > (r.x1 - r.x0) * 0.5 || gh > (r.y1 - r.y0) * 0.5) continue;
        if (distanciaCaixas(g.caixa, r) <= JUNTAR_REGIOES) {
          Object.assign(r, unirCaixas(r, g.caixa));
          r.n += g.itens.length;
          if (!g.itens.every(d => d.reto)) r.soReto = false;
          sobras.splice(k, 1);
          k--;
          mudou = true;
          break;
        }
      }
    }
  }
  return regioes;
}

// Regiões de figura dentro de uma imagem de fundo, a partir do mapa de tinta (ver extract.js).
// Junta células com tinta separadas por até 2 células (~6 pt), pega as componentes conexas e
// descarta as pequenas/finas (fio do cabeçalho, régua, equação solta) e as que ocupam quase a página.
// Devolve regiões { x0,y0,x1,y1, n, imagem: true, fundo: true } em coordenadas da página.
function regioesDeTinta(tinta, caixa, W, H) {
  const { cols, rows, cells } = tinta;
  const cw = (caixa.x1 - caixa.x0) / cols;
  const ch = (caixa.y1 - caixa.y0) / rows;
  const JUNTA = 2;
  // dilata (só para juntar) e rotula as componentes
  const visto = new Uint8Array(cols * rows);
  const regioes = [];
  for (let r0 = 0; r0 < rows; r0++) {
    for (let c0 = 0; c0 < cols; c0++) {
      const k0 = r0 * cols + c0;
      if (visto[k0] || !cells[k0]) continue;
      // busca em largura entre células com tinta ligadas por vizinhança dilatada
      let c1 = c0, c2 = c0, r1 = r0, r2 = r0, n = 0;
      const fila = [[c0, r0]];
      visto[k0] = 1;
      while (fila.length) {
        const [c, r] = fila.pop();
        n++;
        if (c < c1) c1 = c;
        if (c > c2) c2 = c;
        if (r < r1) r1 = r;
        if (r > r2) r2 = r;
        for (let dr = -JUNTA; dr <= JUNTA; dr++) {
          for (let dc = -JUNTA; dc <= JUNTA; dc++) {
            const rr = r + dr;
            const cc = c + dc;
            if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
            const k = rr * cols + cc;
            if (visto[k] || !cells[k]) continue;
            visto[k] = 1;
            fila.push([cc, rr]);
          }
        }
      }
      const reg = {
        x0: caixa.x0 + c1 * cw, y0: caixa.y0 + r1 * ch,
        x1: caixa.x0 + (c2 + 1) * cw, y1: caixa.y0 + (r2 + 1) * ch,
        n: n, imagem: true, fundo: true, soReto: false,
      };
      const w = reg.x1 - reg.x0;
      const h = reg.y1 - reg.y0;
      if (w < MIN_LADO_REGIAO || h < MIN_LADO_REGIAO || n < 12) continue;
      if (w * h > W * H * 0.6) continue;
      regioes.push(reg);
    }
  }
  return regioes;
}

// Agrupa caixas que estão a no máximo `dist` umas das outras.
// Devolve [{ caixa, itens }]
function juntarProximos(caixas, dist) {
  // ordena por y para cortar comparações: só compara com quem está perto na vertical
  const ordem = caixas.map((c, i) => i).sort((a, b) => caixas[a].y0 - caixas[b].y0);
  const pai = caixas.map((c, i) => i);
  const raiz = (i) => {
    while (pai[i] !== i) {
      pai[i] = pai[pai[i]];
      i = pai[i];
    }
    return i;
  };

  for (let a = 0; a < ordem.length; a++) {
    const ca = caixas[ordem[a]];
    for (let b = a + 1; b < ordem.length; b++) {
      const cb = caixas[ordem[b]];
      if (cb.y0 > ca.y1 + dist) break; // os próximos estão mais para baixo ainda
      if (distanciaCaixas(ca, cb) <= dist) {
        const ra = raiz(ordem[a]);
        const rb = raiz(ordem[b]);
        if (ra !== rb) pai[ra] = rb;
      }
    }
  }

  const mapa = new Map();
  for (let i = 0; i < caixas.length; i++) {
    const r = raiz(i);
    if (!mapa.has(r)) mapa.set(r, { caixa: { x0: caixas[i].x0, y0: caixas[i].y0, x1: caixas[i].x1, y1: caixas[i].y1 }, itens: [] });
    const g = mapa.get(r);
    g.caixa = unirCaixas(g.caixa, caixas[i]);
    g.itens.push(caixas[i]);
  }
  return [...mapa.values()];
}

// ---------------------------------------------------------------------------------------------
// Medidas do texto da página
// ---------------------------------------------------------------------------------------------

// Tamanho de fonte do corpo = o tamanho com mais caracteres na página.
function fonteDoCorpo(blocks) {
  const contagem = new Map();
  for (const bl of blocks) {
    for (const it of bl.items || []) {
      const t = Math.round(it.fontSize * 2) / 2; // arredonda em meio ponto
      contagem.set(t, (contagem.get(t) || 0) + it.str.trim().length);
    }
  }
  let melhor = 0;
  let melhorN = -1;
  for (const [t, n] of contagem) {
    if (n > melhorN) { melhorN = n; melhor = t; }
  }
  return melhor || 10;
}

function contarPalavras(t) {
  const p = t.trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));
  return p.length;
}

// fração de caracteres que são dígitos (ou símbolos numéricos) entre os não-espaços
function fracaoNumeros(t) {
  const ns = t.replace(/\s/g, '');
  if (!ns.length) return 0;
  const d = (ns.match(/[\d.,%±+\-−]/g) || []).length;
  return d / ns.length;
}

// linha parece texto corrido (prosa): várias palavras de letras, comprimento razoável
function pareceProsa(bl, larguraTipica, corpo) {
  const caixa = caixaDoBloco(bl);
  const largura = caixa ? caixa.x1 - caixa.x0 : 0;
  const palavras = contarPalavras(bl.text);
  const letras = (bl.text.match(/\p{L}/gu) || []).length;
  const ns = bl.text.replace(/\s/g, '').length || 1;
  // fonte muito menor que a do corpo nunca é prosa do corpo (pode ser texto de figura)
  if (corpo && bl.fontSize < corpo * 0.8) return false;
  return palavras >= 6 && letras / ns > 0.7 && largura >= larguraTipica * 0.6;
}

// largura típica de uma linha do corpo em cada coluna (mediana das linhas com a fonte do corpo)
function largurasTipicas(blocks, corpo) {
  const porColuna = {};
  for (const bl of blocks) {
    if (Math.abs(bl.fontSize - corpo) > 0.6) continue;
    const c = caixaDoBloco(bl);
    if (!c) continue;
    (porColuna[bl.column] = porColuna[bl.column] || []).push(c.x1 - c.x0);
  }
  const out = {};
  for (const col in porColuna) {
    const v = porColuna[col].sort((a, b) => a - b);
    // percentil 75: a maioria das linhas cheias tem essa largura
    out[col] = v[Math.floor(v.length * 0.75)];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// 3. Legendas
// ---------------------------------------------------------------------------------------------

// Diz se o bloco i COMEÇA uma legenda.
function comecaLegenda(blocks, i, regioes) {
  const bl = blocks[i];
  const m = bl.text.match(RE_LEGENDA);
  if (!m) return false;
  const resto = bl.text.slice(m[0].length);

  // linha anterior da mesma coluna, logo acima: se a frase dela não terminou,
  // então "Figure 3. ..." é continuação do corpo ("... as shown in / Figure 3. The ...")
  const ant = linhaAnteriorProxima(blocks, i);
  if (ant && !/[.:!?)]\s*$/.test(ant.text) && Math.abs(ant.fontSize - bl.fontSize) < 0.3) return false;

  // "Figure 1." "Figure 1:" "Figura 1 –" "Table 2 |" — tem pontuação logo depois do número
  if (/^\s*[.:–—|-]/.test(resto)) return true;
  // linha que é só "Table 2" / "Tabela 2" (título da tabela vem na linha de baixo)
  if (resto.trim() === '') return true;

  // "Figure 6 shows ...", "Tabela 2 mostra ...": palavra minúscula depois do número = frase do corpo
  if (/^\s+\p{Ll}/u.test(resto)) return false;

  // sem pontuação ("Table 2 Results of...", estilo Springer): só aceita se a linha tiver
  // fonte diferente do resto da linha (rótulo em negrito) ou estiver encostada numa figura
  const it0 = bl.items && bl.items[0];
  if (it0 && it0.bold && !bl.bold) return true;
  const c = caixaDoBloco(bl);
  for (const r of regioes) {
    if (c && distanciaCaixas(c, r) < bl.fontSize * 2) return true;
  }
  return false;
}

// bloco da mesma coluna imediatamente acima (até 1,6 linha de distância), ou null
function linhaAnteriorProxima(blocks, i) {
  const bl = blocks[i];
  const c = caixaDoBloco(bl);
  for (let k = i - 1; k >= 0; k--) {
    const o = blocks[k];
    if (o.column !== bl.column && o.column !== 'single' && bl.column !== 'single') continue;
    const co = caixaDoBloco(o);
    if (!co || !c) return null;
    const dy = c.y0 - co.y0;
    if (dy <= 0) continue;
    if (dy > bl.fontSize * 1.6) return null;
    return o;
  }
  return null;
}

// Marca as legendas e as linhas seguintes do mesmo parágrafo.
// Devolve { legenda: Set de índices, paragrafos: [{ tabela: bool, caixa }] }.
function marcarLegendas(blocks, regioes) {
  const legenda = new Set();
  const paragrafos = [];
  for (let i = 0; i < blocks.length; i++) {
    if (legenda.has(i)) continue;
    if (!comecaLegenda(blocks, i, regioes)) continue;
    legenda.add(i);
    const par = {
      tabela: /^\s*(Table|Tabela|Quadro)/i.test(blocks[i].text),
      caixa: caixaDoBloco(blocks[i]),
    };
    paragrafos.push(par);
    // segue o parágrafo: mesma coluna, mesma fonte, logo abaixo
    let ultimo = blocks[i];
    let cu = caixaDoBloco(ultimo);
    for (let k = i + 1; k < blocks.length; k++) {
      const o = blocks[k];
      const co = caixaDoBloco(o);
      if (!co || !cu) break;
      if (o.column !== ultimo.column) {
        // o layout às vezes põe a última linha curta de uma legenda de largura total numa coluna;
        // aceita se ela começa embaixo da linha anterior. Senão (coluna direita depois da esquerda), acabou.
        if (co.x0 < cu.x0 - 2 || co.x0 > cu.x1) break;
      }
      const dy = co.y0 - cu.y0;
      if (dy <= 0 || dy > ultimo.fontSize * 1.35) break;
      // índices/subscritos de uma fórmula dentro da legenda: fonte bem menor, colados na linha de cima
      if (o.fontSize < ultimo.fontSize * 0.8 && dy <= ultimo.fontSize) {
        legenda.add(k);
        continue;
      }
      if (Math.abs(o.fontSize - ultimo.fontSize) > 0.4) break;
      if (RE_LEGENDA.test(o.text) && comecaLegenda(blocks, k, regioes)) break; // outra legenda
      legenda.add(k);
      par.caixa = unirCaixas(par.caixa, co);
      ultimo = o;
      cu = co;
    }
  }
  return { legenda: legenda, paragrafos: paragrafos };
}

// Legenda mais próxima de uma caixa: parágrafo de legenda que cruza a caixa na horizontal
// e está a no máximo DIST_LEGENDA na vertical. Devolve o parágrafo ou null.
const DIST_LEGENDA = 150;
function legendaMaisProxima(caixa, paragrafos) {
  let melhor = null;
  let melhorDist = Infinity;
  for (const p of paragrafos) {
    const sobrepoeX = Math.min(p.caixa.x1, caixa.x1) - Math.max(p.caixa.x0, caixa.x0) > 0;
    if (!sobrepoeX) continue;
    const d = distanciaCaixas(p.caixa, caixa);
    if (d < melhorDist) { melhorDist = d; melhor = p; }
  }
  if (melhor && melhorDist <= DIST_LEGENDA) return melhor;
  return null;
}

// Uma região desenhada é TABELA quando a legenda mais próxima dela diz "Table/Tabela/Quadro",
// ou, sem legenda por perto, quando ela é feita só de retângulos e linhas retas (faixas de tabela).
// Imagem nunca é tabela aqui: tabela em imagem não tem texto para ler mesmo.
function ehTabela(regiao, paragrafos) {
  // (fundo de PDF traduzido: o texto está por cima da imagem, então tabela com legenda "Tabela" é lida)
  if (regiao.imagem && !regiao.fundo) return false;
  if (regiao.fundo) {
    const p = legendaMaisProxima(regiao, paragrafos);
    return !!(p && p.tabela);
  }
  const p = legendaMaisProxima(regiao, paragrafos);
  if (p) return p.tabela;
  return regiao.soReto;
}

// ---------------------------------------------------------------------------------------------
// 4. Decide quais linhas são texto de figura
// ---------------------------------------------------------------------------------------------

// Linha "com cara de figura" (usada só para linhas COLADAS numa região já encontrada):
// girada, ou fonte menor, ou cheia de números, ou bem curta sem jeito de fim de parágrafo.
function caraDeFigura(bl, corpo, larguraTipica) {
  if (maioriaGirada(bl)) return true;
  // fonte maior que a do corpo: título de seção, não figura
  if (bl.fontSize > corpo * 1.1) return false;
  if (pareceProsa(bl, larguraTipica, corpo)) return false;
  if (bl.fontSize < corpo * 0.9) return true;
  if (fracaoNumeros(bl.text) > 0.4) return true;
  // linha do tamanho do corpo: só conta se for bem curta, sem negrito (título de seção)
  // e sem terminar em ponto (última linha de um parágrafo, "... (Liu et al., 2022).")
  const palavras = contarPalavras(bl.text);
  if (palavras <= 4 && !bl.bold && !/[.:;!?]\s*$/.test(bl.text)) return true;
  return false;
}

// corpoDoDocumento: tamanho de fonte do corpo medido em várias páginas (ver prepare). Se não vier,
// usa o da própria página (ruim em página com figura grande cheia de texto pequeno).
export function marcarFiguras(page, pdfjs, settings, corpoDoDocumento) {
  const blocks = page.blocks;
  if (!blocks.length) return { regioes: [], tabelas: [], legendas: new Set(), figura: new Set(), tabela: new Set() };

  const todasRegioes = encontrarRegioes(page.raw, pdfjs);
  const corpo = corpoDoDocumento || fonteDoCorpo(blocks);
  const larguras = largurasTipicas(blocks, corpo);
  const caixas = blocks.map(caixaDoBloco);
  const leg = marcarLegendas(blocks, todasRegioes);
  const legendas = leg.legenda;

  // separa figuras de tabelas (tabela desenhada é lida, a não ser que PULAR_TABELAS)
  const regioes = [];
  const tabelas = [];
  for (const r of todasRegioes) {
    // segurança: região cheia de linhas de prosa do corpo é moldura/fundo de texto, não figura
    if (muitaProsaDentro(r, blocks, corpo, larguras)) continue;
    if (ehTabela(r, leg.paragrafos)) tabelas.push(r);
    else regioes.push(r);
  }

  const figura = new Set();
  const tabela = new Set();

  // (a) linha majoritariamente DENTRO de uma região
  for (let i = 0; i < blocks.length; i++) {
    if (legendas.has(i) || !caixas[i]) continue;
    const a = areaCaixa(caixas[i]);
    if (a <= 0) continue;
    for (const r of regioes) {
      if (fracaoDentro(blocks[i], aumentarCaixa(r, 1.5)) >= FRACAO_DENTRO) {
        figura.add(i);
        break;
      }
    }
    if (figura.has(i)) continue;
    for (const r of tabelas) {
      if (fracaoDentro(blocks[i], aumentarCaixa(r, 1.5)) >= FRACAO_DENTRO) {
        tabela.add(i);
        break;
      }
    }
  }

  // (b) linhas COLADAS numa região (rótulos de eixo, marcações fora da moldura do gráfico):
  //     perto da região, com cara de figura, e não prosa. Repete enquanto a região cresce.
  const regioesCrescidas = regioes.map(r => ({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }));
  for (const i of figura) {
    for (const r of regioesCrescidas) {
      if (areaIntersecao(caixas[i], r) > 0) Object.assign(r, unirCaixas(r, caixas[i]));
    }
  }
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (let i = 0; i < blocks.length; i++) {
      if (figura.has(i) || tabela.has(i) || legendas.has(i) || !caixas[i]) continue;
      const bl = blocks[i];
      const largura = larguras[bl.column] || 200;
      if (!caraDeFigura(bl, corpo, largura)) continue;
      // TODOS os pedaços da linha precisam estar perto de alguma região (uma linha pode misturar
      // corpo e figura quando a figura fica ao lado do texto; aí não dá para pular a linha inteira).
      // Pedaços diferentes podem estar perto de regiões diferentes (gráficos lado a lado).
      const dist = Math.max(bl.fontSize * 1.2, 6);
      const regiaoDoPedaco = [];
      let todos = true;
      for (const it of bl.items || []) {
        if (!it.str.trim()) continue;
        const ci = { x0: it.x, y0: it.y, x1: it.x + it.w, y1: it.y + it.h };
        let achou = null;
        for (const r of regioesCrescidas) {
          if (distanciaCaixas(ci, r) > dist) continue;
          // precisa estar alinhado com a região (por cima, por baixo ou dos lados dela)
          const sobrepoeX = Math.min(ci.x1, r.x1) - Math.max(ci.x0, r.x0) > 0;
          const sobrepoeY = Math.min(ci.y1, r.y1) - Math.max(ci.y0, r.y0) > 0;
          if (sobrepoeX || sobrepoeY) { achou = r; break; }
        }
        if (!achou) { todos = false; break; }
        regiaoDoPedaco.push([achou, ci]);
      }
      if (todos && regiaoDoPedaco.length) {
        figura.add(i);
        for (const [r, ci] of regiaoDoPedaco) Object.assign(r, unirCaixas(r, ci));
        mudou = true;
      }
    }
  }

  // (c) pistas sem região: grupo de 3+ linhas vizinhas com fonte bem menor que o corpo
  //     e curtas / numéricas / giradas, no meio da área do corpo (não no rodapé nem no cabeçalho).
  marcarPorPistas(blocks, caixas, corpo, larguras, legendas, figura, tabela, leg.paragrafos);

  return { regioes: regioesCrescidas, tabelas, legendas, figura, tabela };
}

// Conta as linhas de prosa (fonte do corpo, largura de linha cheia) dentro da região.
// Se forem 8 ou mais e pelo menos 30% das linhas de dentro, a região é uma caixa de texto (moldura,
// fundo colorido de um parágrafo), e o texto dela deve ser lido.
function muitaProsaDentro(regiao, blocks, corpo, larguras) {
  let dentro = 0;
  let prosa = 0;
  for (const bl of blocks) {
    if (fracaoDentro(bl, regiao) < FRACAO_DENTRO) continue;
    dentro++;
    // em fundo de PDF traduzido a fonte muda a cada trecho (a tradução encolhe para caber): tolerância maior
    const tolerancia = regiao.fundo ? corpo * 0.3 : 0.6;
    if (Math.abs(bl.fontSize - corpo) <= tolerancia && pareceProsa(bl, larguras[bl.column] || 200, corpo)) prosa++;
  }
  // (fundo traduzido: linhas mais curtas e fonte irregular, então pede menos linhas mas uma fração maior)
  if (regiao.fundo) return prosa >= 5 && prosa >= dentro * 0.4;
  return prosa >= 8 && prosa >= dentro * 0.3;
}

// Linha pequena grudada numa linha do corpo (menos de meia linha de distância, mesma faixa horizontal):
// é índice/expoente de fórmula ("t+1", "i=1"), não figura.
function coladaNoCorpo(blocks, caixas, i, corpo) {
  const c = caixas[i];
  for (let k = 0; k < blocks.length; k++) {
    if (k === i || !caixas[k]) continue;
    if (blocks[k].fontSize < corpo * 0.9) continue;
    const o = caixas[k];
    const sobrepoeX = Math.min(c.x1, o.x1) - Math.max(c.x0, o.x0) > 0;
    if (!sobrepoeX) continue;
    const dy = Math.max(0, Math.max(c.y0, o.y0) - Math.min(c.y1, o.y1));
    if (dy <= corpo * 0.5) return true;
  }
  return false;
}

function marcarPorPistas(blocks, caixas, corpo, larguras, legendas, figura, tabela, paragrafos) {
  // limites da área do corpo em cada coluna: da primeira à última linha com a fonte do corpo
  const limites = {};
  for (let i = 0; i < blocks.length; i++) {
    const bl = blocks[i];
    if (!caixas[i] || Math.abs(bl.fontSize - corpo) > 0.6 || contarPalavras(bl.text) < 4) continue;
    const L = limites[bl.column] || { y0: Infinity, y1: -Infinity };
    L.y0 = Math.min(L.y0, caixas[i].y0);
    L.y1 = Math.max(L.y1, caixas[i].y1);
    limites[bl.column] = L;
  }
  // uma linha de largura total ('full') conta como dentro dos limites de qualquer coluna
  const limiteDe = (col) => {
    if (limites[col]) return limites[col];
    let L = null;
    for (const c in limites) {
      L = L ? { y0: Math.min(L.y0, limites[c].y0), y1: Math.max(L.y1, limites[c].y1) } : limites[c];
    }
    return L;
  };

  const candidata = blocks.map((bl, i) => {
    if (legendas.has(i) || figura.has(i) || tabela.has(i) || !caixas[i]) return false;
    if (bl.fontSize >= corpo * 0.78) return false;
    // perto de uma legenda "Table N": é linha de tabela, que é lida
    const p = legendaMaisProxima(caixas[i], paragrafos);
    if (p && p.tabela) return false;
    // índice/expoente de fórmula: colado (na vertical) numa linha com a fonte do corpo
    if (coladaNoCorpo(blocks, caixas, i, corpo)) return false;
    const L = limiteDe(bl.column);
    if (!L) return false;
    // fora da área do corpo: rodapé, nota de rodapé, cabeçalho — é da Frente A
    if (caixas[i].y0 < L.y0 || caixas[i].y1 > L.y1) return false;
    if (maioriaGirada(bl)) return true;
    if (pareceProsa(bl, larguras[bl.column] || 200, corpo)) return false;
    return contarPalavras(bl.text) <= 4 || fracaoNumeros(bl.text) > 0.4;
  });

  // agrupa candidatas vizinhas (na ordem dos blocos e perto na vertical)
  let grupo = [];
  const fecharGrupo = () => {
    if (grupo.length >= 3 && !temFrasesPequenasPerto(blocks, caixas, grupo, corpo)) {
      for (const k of grupo) figura.add(k);
    }
    grupo = [];
  };
  for (let i = 0; i < blocks.length; i++) {
    if (!candidata[i]) {
      // linha de figura já marcada não quebra o grupo; o resto quebra
      if (!figura.has(i)) fecharGrupo();
      continue;
    }
    if (grupo.length) {
      const ult = caixas[grupo[grupo.length - 1]];
      if (Math.abs(caixas[i].y0 - ult.y0) > blocks[i].fontSize * 3) fecharGrupo();
    }
    grupo.push(i);
  }
  fecharGrupo();
}

// O grupo está no meio de um bloco de texto miúdo com frases (listagem, exemplo de prompt, nota)?
// Olha as linhas de fonte pequena logo acima, logo abaixo e entre as do grupo: se alguma tiver
// 6+ palavras de texto corrido, o grupo é só o pedaço curto de um texto, não uma figura.
function temFrasesPequenasPerto(blocks, caixas, grupo, corpo) {
  const primeiro = grupo[0];
  const ultimo = grupo[grupo.length - 1];
  const y0 = caixas[primeiro].y0 - corpo * 2;
  const y1 = caixas[ultimo].y1 + corpo * 2;
  for (let k = 0; k < blocks.length; k++) {
    if (!caixas[k] || grupo.includes(k)) continue;
    const bl = blocks[k];
    if (bl.fontSize >= corpo * 0.78) continue;
    if (caixas[k].y1 < y0 || caixas[k].y0 > y1) continue;
    if (bl.column !== blocks[primeiro].column) continue;
    const letras = (bl.text.match(/\p{L}/gu) || []).length;
    const ns = bl.text.replace(/\s/g, '').length || 1;
    if (contarPalavras(bl.text) >= 6 && letras / ns > 0.6) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Filtro
// ---------------------------------------------------------------------------------------------

export default {
  name: 'figures',

  // Mede o tamanho de fonte do corpo do DOCUMENTO numa amostra de até 8 páginas espalhadas.
  // Numa página com uma figura grande cheia de texto miúdo, a fonte mais comum da página
  // seria a da figura; a do documento não engana.
  async prepare(ctx) {
    const n = ctx.numPages;
    const amostra = new Set();
    const quantas = Math.min(8, n);
    for (let k = 0; k < quantas; k++) amostra.add(Math.floor((k + 0.5) * n / quantas));
    const todosBlocos = [];
    for (const i of amostra) {
      try {
        const lay = await ctx.getLayout(i);
        if (lay) for (const b of lay.blocks) todosBlocos.push(b);
      } catch (e) {
        // página com problema: ignora
      }
    }
    ctx.state.figuras = { corpo: todosBlocos.length ? fonteDoCorpo(todosBlocos) : 0 };
  },

  async apply(page, ctx) {
    const settings = ctx.settings;
    // mesmo com skipFigures=false as legendas são marcadas (o segment separa legenda do corpo)
    const corpoDoc = ctx.state.figuras ? ctx.state.figuras.corpo : 0;
    const r = marcarFiguras(page, ctx.pdfjs, settings, corpoDoc);
    page.figureRegions = r.regioes; // titles.js usa para não tomar rótulo de figura por título

    for (const i of r.legendas) {
      const bl = page.blocks[i];
      bl.role = 'legenda';
      if (!settings.readCaptions) {
        bl.skip = true;
        bl.reason = 'legenda';
      }
    }
    if (settings.skipFigures) {
      for (const i of r.figura) {
        const bl = page.blocks[i];
        bl.role = 'figura';
        bl.skip = true;
        bl.reason = 'texto de figura';
      }
      if (PULAR_TABELAS) {
        for (const i of r.tabela) {
          const bl = page.blocks[i];
          bl.role = 'figura';
          bl.skip = true;
          bl.reason = 'texto de tabela';
        }
      }
    }
  },

  transformSpeech(text, settings) { return text; },
};
