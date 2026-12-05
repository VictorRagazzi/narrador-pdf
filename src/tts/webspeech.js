// tts/webspeech.js
// Voz do navegador/sistema (Web Speech API).
// Interface que qualquer motor de voz deve seguir:
//   listVoices()                  -> [{name, lang, local}]
//   speak(text, {voice, rate, lang}) -> Promise que resolve quando termina de falar
//   cancel()                      -> para imediatamente (a Promise pendente resolve com 'cancelado')
//   onVoicesChanged(fn)
//   busy()                        -> true se há fala em andamento (opcional)
//   wake()                        -> retoma a fala pausada pelo sistema (opcional)

export function createWebSpeech() {
  const synth = window.speechSynthesis;
  let keepAlive = null;
  let current = null; // {resolve}

  function listVoices() {
    if (!synth) return [];
    return synth.getVoices().map(v => ({ name: v.name, lang: v.lang, local: v.localService }));
  }

  function findVoice(name) {
    if (!synth) return null;
    return synth.getVoices().find(v => v.name === name) || null;
  }

  function speak(text, opts) {
    return new Promise((resolve, reject) => {
      if (!synth) { reject(new Error('Sem síntese de voz neste navegador')); return; }
      const u = new SpeechSynthesisUtterance(text);
      const v = findVoice(opts.voice);
      if (v) { u.voice = v; u.lang = v.lang; } else if (opts.lang) u.lang = opts.lang;
      u.rate = opts.rate || 1;
      current = { resolve };
      u.onend = () => { current = null; resolve('fim'); };
      u.onerror = e => {
        current = null;
        if (e.error === 'interrupted' || e.error === 'canceled') resolve('cancelado');
        else reject(new Error(e.error));
      };
      synth.speak(u);

      // O Chrome corta vozes online depois de ~15 s; pause/resume mantém a fala viva.
      clearInterval(keepAlive);
      keepAlive = setInterval(() => {
        if (synth.speaking && v && !v.localService) { synth.pause(); synth.resume(); }
      }, 10000);
    });
  }

  function cancel() {
    clearInterval(keepAlive);
    if (synth) synth.cancel();
    if (current) { current.resolve('cancelado'); current = null; }
  }

  function onVoicesChanged(fn) {
    if (synth) synth.addEventListener('voiceschanged', fn);
  }

  // Há uma frase em andamento de verdade (falando, na fila ou pausada pelo sistema)?
  function busy() {
    return !!synth && (synth.speaking || synth.pending);
  }

  // iOS/Safari pausa a fala quando o app vai para segundo plano; ao voltar, despausa.
  function wake() {
    if (synth && synth.paused) synth.resume();
  }

  return { available: !!synth, listVoices, speak, cancel, onVoicesChanged, busy, wake };
}
