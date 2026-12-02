import type { Grid, Note, PeriodCandidate, PeriodReport, Rule, Voice, Rhythm, TranslationEvidence } from '../../../shared/types';
import { evolve } from '../../grid/lib/evolve';
import { gridHash } from '../../../shared/grid';
import { mapEvents } from '../../mapping/lib/mapEvents';
import { gateNotes } from '../../rhythm/lib/clock';
import { periodFromMinimalPolynomial } from './algebra';
import {
  AffineDesc,
  PackedGrid,
  detectAffine,
  jumpAffine,
  krylovMinimalPolynomial,
  pack,
  unpack,
} from './linear';
import {
  Point,
  alivePoints,
  displacementBetween,
  shapeFingerprint,
  stabilizerTranslations,
} from './geometry';
import { gatePeriod, lcm, mappingFingerprint, translationIsAudiblyInvariant } from './audible';

export const DEFAULT_BOUND = 2000;
// 每个形状桶保留的条目上限：保证有界内存。始终保留第 0 代，使「回到种子」的回归不会被丢弃。
const MAX_ENTRIES_PER_SHAPE = 24;

export interface AnalyzeOptions {
  bound?: number;
  onProgress?: (done: number, total: number) => void;
}

interface FingerprintEntry {
  generation: number;
  fingerprint: string;
  points: Point[];
  hash: string;
}

// 分析入口：对 seed（第 0 代）在给定规则、映射下求图形移动周期与真实可听周期。
export function analyzePeriods(
  seed: Grid,
  size: number,
  rule: Rule,
  voices: Voice[],
  rhythm: Rhythm,
  options: AnalyzeOptions = {},
): PeriodReport {
  const bound = options.bound ?? DEFAULT_BOUND;
  const affine = rule.boundary === 'wrap' ? detectAffine(rule) : null;
  const fingerprint = mappingFingerprint(voices, rhythm);
  const gate = gatePeriod(voices, rhythm);

  if (affine) {
    return analyzeAffine(seed, size, rule, voices, rhythm, affine, bound, fingerprint, gate, options);
  }
  return analyzeBounded(seed, size, rule, voices, rhythm, bound, fingerprint, gate, options);
}

// ---------- GF(2) 仿射线性规则：代数最小多项式 + Frobenius 远期核对 ----------
function analyzeAffine(
  seed: Grid,
  size: number,
  rule: Rule,
  voices: Voice[],
  rhythm: Rhythm,
  desc: AffineDesc,
  bound: number,
  fingerprint: string,
  gate: { period: number; allSilent: boolean },
  options: AnalyzeOptions,
): PeriodReport {
  const packed0 = pack(seed, size);
  // 增广 Krylov 消元求完整最小多项式（含暂态因子 x^a 与循环因子），无需保存逐代网格。
  const minimal = krylovMinimalPolynomial(packed0, size, desc);
  const algebra = periodFromMinimalPolynomial(minimal);

  // 无暂态且循环周期可由跳转核对回到起点时，才是真正的图形恒等回归周期。
  let identityPeriod: number | null = null;
  if (algebra.transient === 0 && algebra.period !== null && algebra.factorComplete) {
    if (verifyIdentityByJump(packed0, size, desc, algebra.period)) identityPeriod = algebra.period;
  }

  // 有界窗口内的平移 / 恒等回归候选（形状指纹 + 远期跳转核对真实网格）。
  const bounded = collectTranslationCandidates(seed, size, rule, voices, bound, options);
  const candidates = bounded.candidates;

  // 代数给出的循环周期即使含暂态，也作为「进入循环后」的可核验依据补入，并用跳转核对真实网格。
  if (algebra.period !== null && algebra.factorComplete) {
    const exists = candidates.some(c => c.period === algebra.period);
    if (!exists) {
      candidates.push(algebraicCycleCandidate(seed, size, desc, algebra.period, algebra.transient, algebra.detail));
    }
  }
  if (identityPeriod !== null && !candidates.some(c => c.period === identityPeriod && c.translations.some(t => t.dx === 0 && t.dy === 0))) {
    candidates.push(identityCandidate(identityPeriod, seed, algebra.detail));
  }
  candidates.sort((a, b) => a.period - b.period);

  const audible = resolveAudible(identityPeriod, candidates, gate, voices, rhythm, seed, size, rule, desc);

  const exact = algebra.factorComplete && (identityPeriod !== null || algebra.period !== null);
  return {
    kind: exact ? 'exact-algebraic' : 'bounded-undetermined',
    affineLinear: true,
    identityPeriod,
    candidates,
    audiblePeriod: audible.period,
    audibleReason: audible.reason,
    bound,
    analyzedAt: new Date().toISOString(),
    mappingFingerprint: fingerprint,
  };
}

// 用 Frobenius 跳转核对 T^period(seed)=seed，并约去素因子确认最短。
function verifyIdentityByJump(initial: PackedGrid, size: number, desc: AffineDesc, period: number): boolean {
  const origin = unpack(initial, size);
  const at = unpack(jumpAffine(initial, size, desc, period), size);
  if (at.some((v, i) => v !== origin[i])) return false;
  let rest = period;
  for (const q of primeDivisors(period)) {
    while (rest % q === 0) {
      const trial = rest / q;
      const check = unpack(jumpAffine(initial, size, desc, trial), size);
      if (check.every((v, i) => v === origin[i])) rest = trial;
      else break;
    }
  }
  return rest === period;
}

// 代数循环候选：在暂态结束点之后周期成立；用跳转核对 T^(a+p)(seed)=T^a(seed)。
function algebraicCycleCandidate(
  seed: Grid,
  size: number,
  desc: AffineDesc,
  period: number,
  transient: number,
  detail: string,
): PeriodCandidate {
  const packed = pack(seed, size);
  const atCycle = unpack(jumpAffine(packed, size, desc, transient), size);
  const afterPeriod = unpack(jumpAffine(packed, size, desc, transient + period), size);
  const closes = afterPeriod.every((v, i) => v === atCycle[i]);
  const points = alivePoints(atCycle, size);
  const stabilizer = stabilizerTranslations(points, size);
  const translations: TranslationEvidence[] = stabilizer.map(shift => ({
    dx: shift.dx,
    dy: shift.dy,
    at: transient + period,
    equivalentCount: stabilizer.length,
    proven: closes,
    hash: gridHash(atCycle),
  }));
  return {
    period,
    fromGeneration: transient,
    translations,
    audible: false,
    evidence: `Krylov 最小多项式${transient > 0 ? `（暂态 ${transient} 代后）` : ''}给出循环周期 ${period}：${detail}；Frobenius 跳转核对 T^${transient + period}(seed)=T^${transient}(seed)${closes ? ' 成立' : ' 失败'}`,
  };
}

function primeDivisors(value: number): number[] {
  const result: number[] = [];
  let rest = value;
  for (let q = 2; q * q <= rest; q++) {
    if (rest % q === 0) {
      result.push(q);
      while (rest % q === 0) rest /= q;
    }
  }
  if (rest > 1) result.push(rest);
  return result;
}

// ---------- 非线性规则：有界搜索，明确未判定 ----------
function analyzeBounded(
  seed: Grid,
  size: number,
  rule: Rule,
  voices: Voice[],
  rhythm: Rhythm,
  bound: number,
  fingerprint: string,
  gate: { period: number; allSilent: boolean },
  options: AnalyzeOptions,
): PeriodReport {
  const collected = collectTranslationCandidates(seed, size, rule, voices, bound, options);
  // 图形恒等回归周期必须从种子（第 0 代）起就成立；循环内才出现的静止 / 周期不算种子回归。
  const identity = collected.candidates.find(
    c => c.fromGeneration === 0 && c.translations.some(t => t.dx === 0 && t.dy === 0),
  );
  const identityPeriod = identity ? identity.period : null;
  const kind = identityPeriod !== null ? 'exact-bounded' : 'bounded-undetermined';
  const audible = resolveAudible(identityPeriod, collected.candidates, gate, voices, rhythm, seed, size, rule, null);

  return {
    kind,
    affineLinear: false,
    identityPeriod,
    candidates: collected.candidates,
    audiblePeriod: audible.period,
    audibleReason: audible.reason,
    bound,
    analyzedAt: new Date().toISOString(),
    mappingFingerprint: fingerprint,
  };
}

// 有界扫描：只保存形状指纹与点集（不保存逐代完整网格），按存活点数分桶发现平移回归，
// 再以点集逐格位移核对确认；桶条目数有上限，保证长扫描下的有界内存。
function collectTranslationCandidates(
  seed: Grid,
  size: number,
  rule: Rule,
  voices: Voice[],
  bound: number,
  options: AnalyzeOptions,
): { candidates: PeriodCandidate[] } {
  // 主桶键是存活点数：环绕平移严格保持点数，因此恒等 / 平移回归一定落在同一桶，杜绝假阴性。
  const byPopulation = new Map<number, FingerprintEntry[]>();
  const candidates: PeriodCandidate[] = [];
  const seenPeriods = new Set<number>();

  let grid = [...seed];
  const initialPoints = alivePoints(seed, size);
  const initialFp = shapeFingerprint(initialPoints, size);
  byPopulation.set(initialPoints.length, [{ generation: 0, fingerprint: initialFp, points: initialPoints, hash: gridHash(seed) }]);

  for (let generation = 1; generation <= bound; generation++) {
    const output = evolve(grid, size, rule);
    grid = output.grid;
    const points = alivePoints(grid, size);
    const fp = shapeFingerprint(points, size);
    const currentHash = gridHash(grid);
    const earlier = byPopulation.get(points.length);
    if (earlier) {
      for (const ref of earlier) {
        // 线性时间的单锚指纹先做快速拒绝：指纹不同的同点数网格绝大多数不同形，直接跳过昂贵的 O(n²) 位移核对。
        // 极少数跨边界导致锚不一致的情形可能漏报；仿射规则另有精确代数路径兜底，非线性本就是有界搜索。
        if (ref.fingerprint !== fp) continue;
        // 点数相等且全部参考点平移后都落入当前点集：因点数相同，这等价于两张网格严格平移相等，
        // 无需重算或保存任何历史网格即可确认平移回归。
        const displacement = displacementBetween(ref.points, points, size);
        if (!displacement) continue;
        const period = generation - ref.generation;
        if (seenPeriods.has(period)) continue;
        seenPeriods.add(period);
        const stabilizer = stabilizerTranslations(points, size);
        const translations: TranslationEvidence[] = stabilizer.map(shift => ({
          dx: (shift.dx + displacement.dx) % size,
          dy: (shift.dy + displacement.dy) % size,
          at: generation,
          equivalentCount: stabilizer.length,
          proven: true,
          hash: currentHash,
        }));
        const audibleNow = translations.some(t => translationIsAudiblyInvariant(grid, output.events, t.dx, t.dy, size, voices));
        candidates.push({
          period,
          fromGeneration: ref.generation,
          translations,
          audible: audibleNow,
          evidence: `第 ${ref.generation} 代与第 ${generation} 代存活点数相同，点集平移逐格核对成立（未保存历史网格）；对称容许 ${stabilizer.length} 种平移`,
        });
      }
    }
    const entry: FingerprintEntry = { generation, fingerprint: fp, points, hash: currentHash };
    if (earlier) {
      earlier.push(entry);
      // 有界内存：超出上限时丢弃中间条目，但始终保留第 0 代（种子）以检测回到起点的回归。
      if (earlier.length > MAX_ENTRIES_PER_SHAPE) {
        const kept = earlier.filter(item => item.generation === 0);
        const tail = earlier.slice(-(MAX_ENTRIES_PER_SHAPE - kept.length));
        byPopulation.set(points.length, [...kept, ...tail]);
      }
    } else {
      byPopulation.set(points.length, [entry]);
    }
    options.onProgress?.(generation, bound);
  }
  return { candidates };
}

function identityCandidate(period: number, seed: Grid, detail: string): PeriodCandidate {
  return {
    period,
    fromGeneration: 0,
    translations: [{ dx: 0, dy: 0, at: period, equivalentCount: 1, proven: true, hash: gridHash(seed) }],
    audible: false,
    evidence: `Krylov 最小多项式给出恒等回归周期 ${period}：${detail}；Frobenius 跳转核对 T^${period}(seed)=seed`,
  };
}

// ---------- 可听周期 ----------
function resolveAudible(
  identityPeriod: number | null,
  candidates: PeriodCandidate[],
  gate: { period: number; allSilent: boolean },
  voices: Voice[],
  rhythm: Rhythm,
  seed: Grid,
  size: number,
  rule: Rule,
  desc: AffineDesc | null,
): { period: number | null; reason: string } {
  if (gate.allSilent) {
    return { period: 1, reason: '所有未静音声部的门控全部关闭（实际静音），任何代都没有音符，最短可听周期为 1' };
  }
  if (identityPeriod !== null) {
    // 图形恒等回归 + 门控相位回归：p 必须同时是图形周期倍数且被门控周期整除。
    const period = firstMultipleDivisibleBy(identityPeriod, gate.period);
    return {
      period,
      reason: `图形恒等周期 ${identityPeriod} 与门控相位周期 ${gate.period} 的最小公倍协调：首个既是 ${identityPeriod} 倍数又被 ${gate.period} 整除的长度 = ${period}`,
    };
  }
  // 无恒等回归时，逐个候选平移检验声音不变性，取声音真正重复的最短周期。
  const audibleCandidates = candidates.filter(c => c.audible).sort((a, b) => a.period - b.period);
  for (const candidate of audibleCandidates) {
    const period = firstMultipleDivisibleBy(candidate.period, gate.period);
    // 在候选真正成立的两代（from 与 from+period）上核对完整音符序列，而非默认从种子算起。
    const verified = verifyAudibleByJump(seed, size, rule, desc, voices, rhythm, candidate.fromGeneration, period);
    if (verified) {
      return {
        period,
        reason: `平移回归周期 ${candidate.period}（起始代 ${candidate.fromGeneration}）在当前声部 / 截顶 / 门控下声音签名不变，配合门控周期 ${gate.period} 得到可听周期 ${period}`,
      };
    }
  }
  return { period: null, reason: `有界窗口内未确认声音重复；门控相位周期为 ${gate.period}，但图形既未恒等回归也无声音不变的平移回归` };
}

function firstMultipleDivisibleBy(base: number, divisor: number): number {
  if (divisor <= 1) return base;
  return lcm(base, divisor);
}

// 序列化某一代真正发声的音符（完整经过 mapEvents 与门控），用于跨代声音逐音核对。
function notesAt(grid: Grid, size: number, rule: Rule, voices: Voice[], rhythm: Rhythm, generation: number): string {
  const output = evolve(grid, size, rule);
  const notes = gateNotes(mapEvents(output.events, voices, size), rhythm, generation);
  return notes.map(noteKey).sort().join('||');
}

function noteKey(note: Note): string {
  return `${note.region}|${note.kind}|${note.instrument}|${note.midi}|${note.pan.toFixed(4)}|${note.gain.toFixed(4)}|${note.duration}`;
}

// 跳到远期核对真实音符：从 seed 计算第 from 代与第 from+period 代，比较两代的完整音符序列；
// period 被门控周期整除，故节奏步相位自动一致，无需保存中间各代。
function verifyAudibleByJump(
  seed: Grid,
  size: number,
  rule: Rule,
  desc: AffineDesc | null,
  voices: Voice[],
  rhythm: Rhythm,
  fromGeneration: number,
  period: number,
): boolean {
  const gridFrom = desc
    ? unpack(jumpAffine(pack(seed, size), size, desc, fromGeneration), size)
    : evolveRepeated(seed, size, rule, fromGeneration);
  const gridTo = desc
    ? unpack(jumpAffine(pack(seed, size), size, desc, fromGeneration + period), size)
    : evolveRepeated(seed, size, rule, fromGeneration + period);
  const before = notesAt(gridFrom, size, rule, voices, rhythm, fromGeneration);
  const after = notesAt(gridTo, size, rule, voices, rhythm, (fromGeneration + period) % 16);
  return before === after;
}

function evolveRepeated(seed: Grid, size: number, rule: Rule, generations: number): Grid {
  let grid = [...seed];
  for (let i = 0; i < generations; i++) grid = evolve(grid, size, rule).grid;
  return grid;
}
