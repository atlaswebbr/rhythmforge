const FFT_SIZE = 1024;
const HOP_FAST = 256;
const HOP_SLOW = 512;
const LONG_TRACK_SECONDS = 600;
const MAX_NOTES = 5000;
const GUARD_START = 0.8;
const GUARD_END = 1.2;
const SILENCE_GATE = 0.05;

export const DIFFICULTIES = {
  EASY: {
    id: 'EASY', name: 'Fácil', phase: 1, locked: false,
    desc: '1 nota por beat, lanes em sequência',
    subdivision: 1, keep: 0.5, minSpacing: 0.3, jumps: 0, jacks: 0, streams: 0, laneMode: 'walk'
  },
  NORMAL: {
    id: 'NORMAL', name: 'Normal', phase: 1, locked: false,
    desc: '2 notas por beat + jumps ocasionais',
    subdivision: 2, keep: 0.8, minSpacing: 0.19, jumps: 0.1, jacks: 0, streams: 0.25, laneMode: 'mixed'
  },
  HARD: {
    id: 'HARD', name: 'Difícil', phase: 1, locked: false,
    desc: '4 notas por beat, streams e padrões',
    subdivision: 4, keep: 1, minSpacing: 0.115, jumps: 0.18, jacks: 0.06, streams: 0.5, laneMode: 'pattern'
  },
  ABOVE: {
    id: 'ABOVE', name: 'Acima do Normal', phase: 2, locked: true,
    desc: 'Streams + chords densos', subdivision: 5, keep: 1, minSpacing: 0.09,
    jumps: 0.26, jacks: 0.1, streams: 0.7, laneMode: 'pattern'
  },
  MASTER: {
    id: 'MASTER', name: 'Mestre do Piano', phase: 2, locked: true,
    desc: 'Jacks, trills, densidade extrema', subdivision: 8, keep: 1, minSpacing: 0.07,
    jumps: 0.3, jacks: 0.22, streams: 0.9, laneMode: 'pattern'
  },
  CHAOS: {
    id: 'CHAOS', name: 'Você é normal?', phase: 3, locked: true,
    desc: 'Modo caos: notas falsas, espelhamento', subdivision: 4, keep: 1, minSpacing: 0.08,
    jumps: 0.3, jacks: 0.2, streams: 0.8, laneMode: 'chaos'
  }
};

export const DIFFICULTY_ORDER = ['EASY', 'NORMAL', 'HARD', 'ABOVE', 'MASTER', 'CHAOS'];

function hashSeed(a, b) {
  let h = 2166136261 >>> 0;
  const s = `${a}|${b}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => clamp(v, 0, 1);
const yieldToUI = () => new Promise((r) => setTimeout(r, 0));

function createFFT(size) {
  const levels = Math.round(Math.log2(size));
  const half = size >> 1;
  const cosT = new Float32Array(half);
  const sinT = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    cosT[i] = Math.cos((2 * Math.PI * i) / size);
    sinT[i] = Math.sin((2 * Math.PI * i) / size);
  }
  const rev = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let j = 0; j < levels; j++) if (i & (1 << j)) r |= 1 << (levels - 1 - j);
    rev[i] = r;
  }
  return function transform(re, im) {
    for (let i = 0; i < size; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= size; len <<= 1) {
      const h = len >> 1;
      const step = size / len;
      for (let i = 0; i < size; i += len) {
        for (let j = 0, k = 0; j < h; j++, k += step) {
          const c = cosT[k], s = sinT[k];
          const ar = re[i + j], ai = im[i + j];
          const br = re[i + j + h], bi = im[i + j + h];
          re[i + j] = ar + br * c + bi * s;
          im[i + j] = ai + bi * c - br * s;
          re[i + j + h] = ar - br * c - bi * s;
          im[i + j + h] = ai - bi * c + br * s;
        }
      }
    }
  };
}

function prepareMono(audioBuffer) {
  const chCount = audioBuffer.numberOfChannels;
  const srcRate = audioBuffer.sampleRate;
  const factor = srcRate > 30000 ? 2 : 1;
  const rate = srcRate / factor;
  const len = Math.floor(audioBuffer.length / factor);
  const out = new Float32Array(len);
  const chans = [];
  for (let c = 0; c < chCount; c++) chans.push(audioBuffer.getChannelData(c));

  if (factor === 2) {
    for (let i = 0; i < len; i++) {
      let s = 0;
      const j = i * 2;
      for (let c = 0; c < chCount; c++) s += (chans[c][j] + chans[c][j + 1]) * 0.5;
      out[i] = s / chCount;
    }
  } else {
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < chCount; c++) s += chans[c][i];
      out[i] = s / chCount;
    }
  }
  return { data: out, rate };
}

export async function analyzeAudio(audioBuffer, onProgress = () => {}) {
  const duration = audioBuffer.duration;
  const { data: mono, rate } = prepareMono(audioBuffer);

  const hop = duration > LONG_TRACK_SECONDS ? HOP_SLOW : HOP_FAST;
  const frames = mono.length > FFT_SIZE ? Math.floor((mono.length - FFT_SIZE) / hop) + 1 : 0;

  if (frames < 32) {
    return {
      duration, sampleRate: audioBuffer.sampleRate, bpm: 120, offset: 0, confidence: 0,
      frameRate: 1, env: new Float32Array(1), low: new Float32Array(1),
      mid: new Float32Array(1), high: new Float32Array(1)
    };
  }

  const env = new Float32Array(frames);
  const low = new Float32Array(frames);
  const mid = new Float32Array(frames);
  const high = new Float32Array(frames);

  const fft = createFFT(FFT_SIZE);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const mag = new Float32Array(FFT_SIZE / 2);
  const prev = new Float32Array(FFT_SIZE / 2);
  const win = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));

  const binHz = rate / FFT_SIZE;
  const bLow0 = Math.max(1, Math.round(30 / binHz)), bLow1 = Math.round(180 / binHz);
  const bMid0 = bLow1, bMid1 = Math.round(2000 / binHz);
  const bHi0 = bMid1, bHi1 = Math.min(mag.length - 1, Math.round(9000 / binHz));

  onProgress(0, 'Analisando espectro…');
  await yieldToUI();

  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    for (let i = 0; i < FFT_SIZE; i++) { re[i] = mono[start + i] * win[i]; im[i] = 0; }
    fft(re, im);

    let flux = 0, eLow = 0, eMid = 0, eHi = 0;
    for (let b = 1; b < mag.length; b++) {
      const r = re[b], m2 = im[b];
      const m = Math.sqrt(r * r + m2 * m2);
      mag[b] = m;
      const d = m - prev[b];
      if (d > 0) flux += d;
      prev[b] = m;
      if (b >= bLow0 && b < bLow1) eLow += m;
      else if (b >= bMid0 && b < bMid1) eMid += m;
      else if (b >= bHi0 && b <= bHi1) eHi += m;
    }
    env[f] = Math.log1p(flux * 6);
    low[f] = eLow; mid[f] = eMid; high[f] = eHi;

    if ((f & 511) === 0) {
      onProgress(f / frames, 'Analisando espectro…');
      await yieldToUI();
    }
  }

  onProgress(0.82, 'Normalizando envelope…');
  await yieldToUI();
  normalize01(env); normalize01(low); normalize01(mid); normalize01(high);

  onProgress(0.88, 'Detectando BPM…');
  await yieldToUI();
  const frameRate = rate / hop;
  const tempo = detectTempo(env, frameRate);

  onProgress(0.95, 'Alinhando grade de beat…');
  await yieldToUI();
  const offset = detectPhase(env, frameRate, tempo.bpm);
  onProgress(1, 'Análise concluída.');

  return {
    duration,
    sampleRate: audioBuffer.sampleRate,
    bpm: tempo.bpm,
    offset,
    confidence: tempo.confidence,
    frameRate,
    env, low, mid, high
  };
}

function normalize01(arr) {
  const n = arr.length;
  if (!n) return;
  const sorted = Float32Array.from(arr).sort();
  const lo = sorted[Math.floor(n * 0.1)] || 0;
  const hi = sorted[Math.floor(n * 0.97)] || 1;
  const span = hi - lo || 1;
  for (let i = 0; i < n; i++) arr[i] = clamp01((arr[i] - lo) / span);
}

function detectTempo(env, frameRate) {
  const n = env.length;
  const minLag = Math.max(2, Math.floor((frameRate * 60) / 200));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil((frameRate * 60) / 55));
  if (maxLag <= minLag + 2) return { bpm: 120, confidence: 0 };

  const ac = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    const lim = n - lag;
    for (let i = 0; i < lim; i++) s += env[i] * env[i + lag];
    ac[lag] = s / lim;
  }

  let bestLag = minLag, bestVal = -Infinity, sum = 0, count = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (frameRate * 60) / lag;
    sum += ac[lag]; count++;
    const prior = Math.exp(-0.5 * Math.pow(Math.log(bpm / 120) / 0.55, 2));
    const v = ac[lag] * (0.55 + 0.45 * prior);
    if (v > bestVal) { bestVal = v; bestLag = lag; }
  }

  let lagF = bestLag;
  const a = ac[bestLag - 1] ?? ac[bestLag];
  const b = ac[bestLag];
  const c = ac[bestLag + 1] ?? ac[bestLag];
  const den = a - 2 * b + c;
  if (den !== 0) lagF = bestLag + (0.5 * (a - c)) / den;

  let bpm = (frameRate * 60) / lagF;
  while (bpm < 85) bpm *= 2;
  while (bpm > 180) bpm /= 2;

  const mean = sum / Math.max(1, count);
  const confidence = clamp01(((b - mean) / (mean + 1e-9)) * 1.1);
  return { bpm: Math.round(bpm * 10) / 10, confidence };
}

function detectPhase(env, frameRate, bpm) {
  const period = (frameRate * 60) / bpm;
  const P = Math.max(2, Math.round(period));
  let bestPhase = 0, bestScore = -Infinity;
  for (let p = 0; p < P; p++) {
    let s = 0, c = 0;
    for (let i = p; i < env.length; i += P) { s += env[i]; c++; }
    const v = s / Math.max(1, c);
    if (v > bestScore) { bestScore = v; bestPhase = p; }
  }
  return bestPhase / frameRate;
}

function sampleAt(arr, frameRate, time) {
  const f = Math.round(time * frameRate);
  if (f < 0) return arr[0] || 0;
  if (f >= arr.length) return arr[arr.length - 1] || 0;
  const a = arr[Math.max(0, f - 1)];
  const b = arr[f];
  const c = arr[Math.min(arr.length - 1, f + 1)];
  return Math.max(a, b, c);
}

export function buildBeatmap(analysis, difficultyId, opts = {}) {
  const diff = DIFFICULTIES[difficultyId] || DIFFICULTIES.NORMAL;
  const bpm = clamp(opts.bpm ?? analysis.bpm, 30, 300);
  const beatDur = 60 / bpm;

  let subdivision = diff.subdivision;
  while (subdivision > 1 && beatDur / subdivision < diff.minSpacing) subdivision /= 2;
  const step = beatDur / subdivision;

  const rawOffset = opts.offset ?? analysis.offset ?? 0;
  const offset = ((rawOffset % beatDur) + beatDur) % beatDur;

  const seed = hashSeed(Math.round(analysis.duration * 1000), diff.id + '|' + bpm.toFixed(2));
  const rng = mulberry32(seed);

  const notes = [];
  const endAt = Math.max(GUARD_START, analysis.duration - GUARD_END);
  const firstT = offset + Math.ceil((GUARD_START - offset) / step) * step;

  let prevLane = -1;
  let walkDir = rng() < 0.5 ? 1 : -1;
  let streamLeft = 0;
  let streamDir = 1;

  const laneFromBands = (t) => {
    const l = sampleAt(analysis.low, analysis.frameRate, t);
    const m = sampleAt(analysis.mid, analysis.frameRate, t);
    const h = sampleAt(analysis.high, analysis.frameRate, t);
    const total = l + m + h + 1e-6;
    const centroid = (0.5 * l + 1.5 * m + 2.5 * h) / total;
    return clamp(Math.round((centroid - 0.5) * 1.5), 0, 3);
  };

  const pickLane = (t, isDownbeat) => {
    let lane;
    if (diff.laneMode === 'walk') {
      if (prevLane < 0) lane = Math.floor(rng() * 4);
      else {
        lane = prevLane + walkDir;
        if (lane < 0 || lane > 3) { walkDir *= -1; lane = prevLane + walkDir; }
        if (rng() < 0.14) walkDir *= -1;
      }
    } else if (diff.laneMode === 'mixed') {
      if (prevLane < 0) lane = Math.floor(rng() * 4);
      else if (rng() < 0.45) lane = laneFromBands(t);
      else {
        lane = prevLane + walkDir;
        if (lane < 0 || lane > 3) { walkDir *= -1; lane = prevLane + walkDir; }
        if (rng() < 0.2) walkDir *= -1;
      }
    } else {
      if (streamLeft > 0) {
        streamLeft--;
        lane = prevLane + streamDir;
        if (lane < 0 || lane > 3) { streamDir *= -1; lane = clamp(prevLane + streamDir, 0, 3); }
      } else if (rng() < diff.streams && !isDownbeat) {
        streamLeft = 2 + Math.floor(rng() * 4);
        streamDir = rng() < 0.5 ? 1 : -1;
        lane = laneFromBands(t);
      } else if (rng() < diff.jacks && prevLane >= 0) {
        lane = prevLane;
      } else {
        lane = rng() < 0.6 ? laneFromBands(t) : Math.floor(rng() * 4);
      }
    }
    lane = clamp(lane, 0, 3);
    if (lane === prevLane && diff.jacks === 0) lane = (lane + 1 + Math.floor(rng() * 3)) % 4;
    return lane;
  };

  for (let t = firstT; t <= endAt && notes.length < MAX_NOTES; t += step) {
    const strength = sampleAt(analysis.env, analysis.frameRate, t);
    const posInBeat = ((t - offset) / beatDur) % 1;
    const isDownbeat = Math.min(posInBeat, 1 - posInBeat) < 0.07;

    if (strength < SILENCE_GATE && !isDownbeat) continue;

    let keepProb = diff.keep * (0.35 + 1.25 * strength);
    if (isDownbeat) keepProb += 0.25;
    if (keepProb < 1 && rng() > clamp01(keepProb)) continue;

    const time = Math.round(t * 1000) / 1000;
    const lane = pickLane(time, isDownbeat);
    notes.push({ time, lane, type: 'tap' });
    prevLane = lane;

    if (diff.jumps > 0 && rng() < diff.jumps * (isDownbeat ? 1.6 : 1)) {
      let second = (lane + 1 + Math.floor(rng() * 3)) % 4;
      if (second === lane) second = (lane + 2) % 4;
      notes.push({ time, lane: second, type: 'tap' });
    }
  }

  notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

  return {
    bpm,
    offset,
    duration: analysis.duration,
    difficulty: diff.id,
    difficultyName: diff.name,
    subdivision,
    seed,
    confidence: analysis.confidence,
    notes
  };
}

export async function generateBeatmap(audioBuffer, difficulty, onProgress) {
  const analysis = await analyzeAudio(audioBuffer, onProgress);
  return buildBeatmap(analysis, difficulty);
}
