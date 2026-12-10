// js/storage.js
// Persistência local: histórico de partidas + configurações. Sem backend, só localStorage.

const HISTORY_KEY = 'rhythmforge:history';
const CONFIG_KEY = 'rhythmforge:config';
const MAX_ENTRIES = 50;

const DEFAULT_CONFIG = {
  difficulty: 'NORMAL',
  speed: 1.0,          // multiplicador de queda (0.5–2.5)
  musicVolume: 0.9,    // 0–1
  sfxVolume: 0.45
};

function safeParse(raw, fallback) {
  try {
    const v = JSON.parse(raw);
    return v == null ? fallback : v;
  } catch (_) {
    return fallback;
  }
}

// localStorage pode lançar (modo privado Safari, quota cheia): nunca deixar a UI quebrar.
function readItem(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : safeParse(raw, fallback);
  } catch (_) {
    return fallback;
  }
}

function writeItem(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (_) {
    return false;
  }
}

export function getConfig() {
  const stored = readItem(CONFIG_KEY, {});
  const cfg = Object.assign({}, DEFAULT_CONFIG, stored && typeof stored === 'object' ? stored : {});
  cfg.speed = clamp(Number(cfg.speed) || DEFAULT_CONFIG.speed, 0.5, 2.5);
  cfg.musicVolume = clamp(Number(cfg.musicVolume ?? 0.9), 0, 1);
  cfg.sfxVolume = clamp(Number(cfg.sfxVolume ?? 0.45), 0, 1);
  return cfg;
}

export function saveConfig(patch = {}) {
  const next = Object.assign(getConfig(), patch);
  return writeItem(CONFIG_KEY, next);
}

export function getHistory() {
  const list = readItem(HISTORY_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function saveScore(songName, difficulty, score, accuracy, extra = {}) {
  const entry = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    song: String(songName || 'Música').slice(0, 120),
    difficulty: String(difficulty || '').toUpperCase(),
    difficultyName: extra.difficultyName || String(difficulty || ''),
    score: Math.max(0, Math.round(Number(score) || 0)),
    accuracy: clamp(Number(accuracy) || 0, 0, 1),
    maxCombo: Math.max(0, Math.round(Number(extra.maxCombo) || 0)),
    grade: extra.grade || '',
    bpm: Number(extra.bpm) || 0,
    date: new Date().toISOString()
  };

  const history = getHistory();
  history.unshift(entry);
  if (history.length > MAX_ENTRIES) history.length = MAX_ENTRIES;
  writeItem(HISTORY_KEY, history);
  return entry;
}

export function clearHistory() {
  try { localStorage.removeItem(HISTORY_KEY); } catch (_) {}
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
