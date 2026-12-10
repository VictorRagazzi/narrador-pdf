// ui/i18n.js
// Tradução automática da interface: Português quando o aparelho/navegador está em pt*,
// Inglês para todos os demais idiomas. Aceita ?ui=en ou ?ui=pt para testes.

const param = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('ui') : null;
const raw = (param || (typeof navigator !== 'undefined' && (navigator.language || (navigator.languages && navigator.languages[0]))) || 'pt').toLowerCase();
export const uiLang = raw.startsWith('pt') ? 'pt' : 'en';

const EN = {
  appName: 'PDF Narrator',
  appShort: 'Narrator',
  install: 'Install',
  installTitle: 'Install the app on this device',
  openPdf: 'Open PDF',
  prev: 'Previous sentence',
  prevTitle: 'Previous sentence (←)',
  play: 'Listen',
  pause: 'Pause',
  spaceKey: 'space',
  next: 'Next sentence',
  nextTitle: 'Next sentence (→)',
  pageShort: 'Page',
  page: 'Page',
  settings: 'Settings',
  closeSettings: 'Close settings',
  closeTitle: 'Close (Esc)',
  updateAvailable: 'New version available',
  reload: 'Reload',
  voiceSection: 'Voice',
  speed: 'Speed',
  bookLang: 'Book language',
  langAuto: 'Auto',
  langEn: 'English',
  langPt: 'Portuguese',
  langEs: 'Spanish',
  langAll: 'All voices',
  voice: 'Voice',
  formulas: 'Formulas',
  mathAnnounce: 'Announce and pause',
  mathRead: 'Read symbols',
  mathSkip: 'Skip',
  moreOptions: 'More options',
  moreNote: 'The defaults already work well for most articles and books.',
  follow: 'Follow reading',
  followSub: 'Scrolls the page along with the voice.',
  skipSection: 'Skip',
  skipHeaders: 'Header, footer, and page numbers',
  skipFigures: 'Text inside figures',
  skipReferences: 'References section',
  stripCitations: 'In-text citations, like [12] and (Author, 2020)',
  readSection: 'Read',
  readCaptions: 'Figure captions',
  sectionTitles: 'Section titles',
  titlesPause: 'Read with pause',
  titlesRead: 'Read normally',
  titlesSkip: 'Skip',
  showSkipped: 'Show skipped text',
  showSkippedSub: 'Highlights in gray on the page what the voice skips.',
  aboutSection: 'About',
  aboutNoteHtml: 'Your PDF opens only on your device and is never uploaded. <a href="privacidade.html" target="_blank" rel="noopener">Privacy policy</a>',
  pwdTitle: 'Protected PDF',
  pwdAria: 'PDF password',
  open: 'Open',
  cancel: 'Cancel',
  dropTitle: 'Drop your PDF here',
  dropP1: 'It opens only on your device — nothing is ever uploaded.',
  dropP2: 'The voice reads sentence by sentence, highlights the passage, and scrolls the page so you can follow formulas and figures.',
  chooseFile: 'Choose file',
  tipTitle: 'No voice for the book\'s language?',
  tipP1: 'Voices come from your browser or device, not from this app. If none appear in the book\'s language, you can pick one of the built-in Narrator voices in Settings.',
  tipP2Html: '<b>Easiest on desktop:</b> open this page in <b>Microsoft Edge</b> or <b>Chrome</b> for natural online voices.',
  tipP3Html: '<b>Or install a system voice:</b> on Android, go to Settings → Accessibility → Text-to-speech output; on Windows or Mac, add a speech voice in system settings.',

  // Mensagens dinâmicas (app.js)
  pdfjsMissing: 'Could not load the PDF reader. Please reload the page.',
  narratorVoices: 'Narrator voices',
  deviceVoices: 'Device voices',
  downloadMb: mb => ` · download ${mb} MB`,
  noVoiceForLang: 'This browser has no voices for that language. See options at the bottom of the page.',
  downloadingVoice: (label, pct) => `Downloading voice ${label}… ${pct}%`,
  downloadVoiceErr: 'Could not download the voice. Check your connection and try again.',
  noTts: 'This browser does not support speech synthesis. Use Chrome or Edge.',
  opening: name => `Opening ${name}…`,
  openCancelledPwd: 'Opening cancelled: this PDF requires a password.',
  resuming: page => `Resuming where you left off (page ${page}). `,
  openedReady: (name, n) => `${name} · ${n} ${n === 1 ? 'page' : 'pages'}. Tap a passage or press Listen.`,
  errNotReadable: 'The system did not allow reading this file. Try choosing it again, or copy the PDF to Downloads.',
  errInvalidPdf: 'This file is not a valid PDF or is corrupted.',
  errMissingPdf: 'Could not find the file. Was it moved or deleted?',
  errPassword: 'This PDF requires a password.',
  errUnknownOpen: msg => `Could not open this file (${msg || 'unknown error'}).`,
  pwdWrong: 'Incorrect password. Please try again.',
  pwdPrompt: name => `"${name}" is password-protected.`,
  skippedTitle: reason => `Skipped: ${reason}`,
  tagTitle: ' · title',
  tagCaption: ' · caption',
  tagFormula: ' · formula',
  pagePrefix: (p, tag) => `Page ${p}${tag} · `,
  garbledText: 'Warning: the text in this PDF is damaged (its fonts do not say which letter is which), so the reading may come out as gibberish. Try downloading the PDF again from another source.',
  noMoreText: 'No more text found. If the PDF is scanned (images), it has no text to read.',
  endOfDoc: 'End of document.',
  errVoiceNotDownloaded: 'This Narrator voice has not been downloaded yet. Select it in Settings to download.',
  errVoiceNotAllowed: 'The browser blocked speech playback. Tap Listen again.',
  errVoiceNetwork: 'The selected voice requires an internet connection. Pick a local voice in Settings.',
  errVoiceUnavailable: 'This voice is unavailable. Choose another one in Settings.',
  errVoiceGeneric: code => `The voice stopped working (${code || 'error'}). Try another voice in Settings.`,
};

const PT = {
  appName: 'Narrador de PDF',
  appShort: 'Narrador',
  play: 'Ouvir',
  pause: 'Pausar',
  spaceKey: 'espaço',

  pdfjsMissing: 'Não consegui carregar o leitor de PDF. Recarregue a página.',
  narratorVoices: 'Vozes do Narrador',
  deviceVoices: 'Vozes do aparelho',
  downloadMb: mb => ` · baixar ${mb} MB`,
  noVoiceForLang: 'Este navegador não tem nenhuma voz nesse idioma. Veja as opções no fim da página.',
  downloadingVoice: (label, pct) => `Baixando a voz ${label}… ${pct}%`,
  downloadVoiceErr: 'Não consegui baixar a voz. Confira a internet e tente de novo.',
  noTts: 'Este navegador não tem síntese de voz. Use Chrome ou Edge.',
  opening: name => `Abrindo ${name}…`,
  openCancelledPwd: 'Abertura cancelada: o PDF pede senha.',
  resuming: page => `Continuando de onde você parou (pág. ${page}). `,
  openedReady: (name, n) => `${name} · ${n} ${n === 1 ? 'página' : 'páginas'}. Clique num trecho ou aperte Ouvir.`,
  errNotReadable: 'O sistema não deixou ler esse arquivo. Tente escolher de novo, ou copie o PDF para Downloads.',
  errInvalidPdf: 'Esse arquivo não é um PDF válido ou está corrompido.',
  errMissingPdf: 'Não achei o arquivo. Ele foi movido ou apagado?',
  errPassword: 'Esse PDF pede senha.',
  errUnknownOpen: msg => `Não consegui abrir esse arquivo (${msg || 'erro desconhecido'}).`,
  pwdWrong: 'Senha incorreta. Tente de novo.',
  pwdPrompt: name => `"${name}" é protegido por senha.`,
  skippedTitle: reason => `Pulado: ${reason}`,
  tagTitle: ' · título',
  tagCaption: ' · legenda',
  tagFormula: ' · fórmula',
  pagePrefix: (p, tag) => `Pág. ${p}${tag} · `,
  garbledText: 'Atenção: o texto deste PDF está danificado (as fontes não dizem qual letra é qual), então a leitura pode sair embaralhada. Tente baixar o PDF de outra fonte.',
  noMoreText: 'Não achei mais texto. Se o PDF for escaneado (imagem), ele não tem texto para ler.',
  endOfDoc: 'Fim do documento.',
  errVoiceNotDownloaded: 'Essa voz do Narrador ainda não foi baixada. Escolha-a nas configurações para baixar.',
  errVoiceNotAllowed: 'O navegador bloqueou a voz. Toque em Ouvir de novo.',
  errVoiceNetwork: 'A voz escolhida precisa de internet. Escolha uma voz local nas configurações.',
  errVoiceUnavailable: 'Essa voz não está disponível. Escolha outra nas configurações.',
  errVoiceGeneric: code => `A voz parou de funcionar (${code || 'erro'}). Tente outra voz nas configurações.`,
};

const DICT = uiLang === 'en' ? EN : PT;

export function t(key, ...args) {
  const val = DICT[key] ?? PT[key] ?? EN[key] ?? key;
  return typeof val === 'function' ? val(...args) : val;
}

export function applyI18n() {
  if (typeof document === 'undefined' || uiLang === 'pt') return;
  document.documentElement.lang = 'en';
  document.title = t('appName');
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of document.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  }
}
