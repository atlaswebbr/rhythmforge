export const WINDOWS = { PERFECT: 0.030, GREAT: 0.060, GOOD: 0.100 };
export const POINTS = { PERFECT: 300, GREAT: 200, GOOD: 100, MISS: 0 };
export const ACC_WEIGHT = { PERFECT: 1.0, GREAT: 0.7, GOOD: 0.4, MISS: 0 };
export const GRADE_ORDER = ['PERFECT', 'GREAT', 'GOOD', 'MISS'];

export function judgeHit(noteTime, hitTime) {
  const offset = hitTime - noteTime;
  const abs = Math.abs(offset);
  let grade = 'MISS';
  if (abs <= WINDOWS.PERFECT) grade = 'PERFECT';
  else if (abs <= WINDOWS.GREAT) grade = 'GREAT';
  else if (abs <= WINDOWS.GOOD) grade = 'GOOD';
  return { grade, offset };
}

export function comboMultiplier(combo) {
  return 1 + Math.min(Math.max(combo, 0), 50) * 0.02;
}

export function gradeFromAccuracy(acc) {
  if (acc >= 0.95) return 'S';
  if (acc >= 0.88) return 'A';
  if (acc >= 0.78) return 'B';
  if (acc >= 0.65) return 'C';
  return 'D';
}

export class ScoreKeeper {
  constructor() { this.reset(); }

  reset() {
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.total = 0;
    this.ghosts = 0;
    this.counts = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
    this.offsetSum = 0;
    this.offsetCount = 0;
  }

  add(grade, offset = 0) {
    this.counts[grade] = (this.counts[grade] || 0) + 1;
    this.total++;
    if (grade === 'MISS') {
      this.combo = 0;
    } else {
      this.score += Math.round(POINTS[grade] * comboMultiplier(this.combo));
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.offsetSum += offset;
      this.offsetCount++;
    }
    return this;
  }

  get accuracy() {
    if (!this.total) return 0;
    const c = this.counts;
    return (c.PERFECT * ACC_WEIGHT.PERFECT + c.GREAT * ACC_WEIGHT.GREAT + c.GOOD * ACC_WEIGHT.GOOD) / this.total;
  }

  result(extra = {}) {
    const acc = this.accuracy;
    return Object.assign({
      score: this.score,
      accuracy: acc,
      maxCombo: this.maxCombo,
      total: this.total,
      counts: Object.assign({}, this.counts),
      ghosts: this.ghosts,
      grade: gradeFromAccuracy(acc),
      fullCombo: this.total > 0 && this.counts.MISS === 0,
      allPerfect: this.total > 0 && this.counts.PERFECT === this.total,
      meanOffset: this.offsetCount ? this.offsetSum / this.offsetCount : 0
    }, extra);
  }
}
