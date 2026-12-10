const AC = window.AudioContext || window.webkitAudioContext;

let sharedCtx = null;

export const MAX_DURATION = 15 * 60;
export const DECODE_TIMEOUT = 30000;

const EXT_OK = ['mp3','ogg','oga','opus','wav','wave','flac','m4a','mp4','aac','weba','webm'];

export function getAudioContext() {
  if (!sharedCtx) {
    if (!AC) throw new Error('Web Audio não suportada neste navegador.');
    sharedCtx = new AC();
  }
  return sharedCtx;
}

export async function resumeAudioContext() {
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') {
    try { await ctx.resume(); } catch (_) { }
  }
  return ctx;
}

function extOf(name = '') {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function validate(file) {
  if (!file) throw new Error('Nenhum arquivo recebido.');
  const ext = extOf(file.name);
  const mimeOk = typeof file.type === 'string' && file.type.startsWith('audio');
  if (!mimeOk && !EXT_OK.includes(ext)) {
    throw new Error(`Formato não suportado (.${ext || '?'}). Use MP3, OGG, WAV, FLAC ou M4A.`);
  }
  if (file.size > 220 * 1024 * 1024) {
    throw new Error('Arquivo grande demais (máx. ~220 MB).');
  }
}

function readBytes(file, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total, 'Lendo arquivo…');
    };
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo no disco.'));
    reader.onabort = () => reject(new Error('Leitura cancelada.'));
    reader.onload = () => resolve(reader.result);
    reader.readAsArrayBuffer(file);
  });
}

function decode(ctx, bytes) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => { if (!settled) { settled = true; fn(val); } };
    try {
      const p = ctx.decodeAudioData(
        bytes,
        (buf) => done(resolve, buf),
        () => done(reject, new Error('Não foi possível decodificar este áudio (codec não suportado ou arquivo corrompido).'))
      );
      if (p && typeof p.then === 'function') {
        p.then((buf) => done(resolve, buf)).catch(() => done(reject,
          new Error('Não foi possível decodificar este áudio (codec não suportado ou arquivo corrompido).')));
      }
    } catch (err) {
      done(reject, new Error('decodeAudioData falhou: ' + (err && err.message ? err.message : err)));
    }
  });
}

export async function loadAudioFile(file, opts = {}) {
  const { onProgress = () => {}, timeout = DECODE_TIMEOUT } = opts;
  validate(file);

  const ctx = getAudioContext();
  if (onProgress) onProgress(0.02, 'Lendo arquivo…');
  const bytes = await readBytes(file, onProgress);

  if (onProgress) onProgress(0.12, 'Decodificando áudio…');

  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Decodificação excedeu 30 s. Tente um arquivo menor ou outro formato.')), timeout);
  });

  let buffer;
  try {
    buffer = await Promise.race([decode(ctx, bytes), guard]);
  } finally {
    clearTimeout(timer);
  }

  if (!buffer || !buffer.duration || !isFinite(buffer.duration)) {
    throw new Error('Áudio decodificado sem duração válida.');
  }
  if (buffer.duration > MAX_DURATION) {
    throw new Error(`Áudio com ${Math.round(buffer.duration / 60)} min. O limite é ${MAX_DURATION / 60} min (uso de memória).`);
  }
  if (buffer.duration < 4) {
    throw new Error('Áudio curto demais (mínimo 4 segundos).');
  }

  if (onProgress) onProgress(0.3, 'Áudio pronto.');
  return buffer;
}
