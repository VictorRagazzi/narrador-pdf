// settings.js
// Configurações padrão. A interface salva as escolhas do usuário por cima destas.

export const DEFAULT_SETTINGS = {
  rate: 1.1,               // velocidade da voz
  lang: 'auto',            // 'auto' | 'en' | 'pt' | 'es' | 'all'
  voice: '',               // nome da voz escolhida
  math: 'announce',        // 'announce' (avisar e pausar) | 'read' | 'skip'
  follow: true,            // rolar a página junto com a leitura
  skipHeaders: true,       // pular cabeçalho/rodapé repetido e número de página
  skipAuthors: true,       // pular nomes de autores, afiliações e e-mails da 1ª página
  titles: 'pause',         // 'pause' (ler com pausa) | 'skip' | 'read'
  skipReferences: true,    // pular a seção de referências
  stripCitations: true,    // tirar [12], (Autor et al., 2020), URLs e DOIs da fala
  skipFigures: true,       // pular texto de dentro das figuras
  readCaptions: true,      // ler legendas "Figure 3: ..."
  showSkipped: false,      // modo depuração: pintar de cinza o que foi pulado
};
