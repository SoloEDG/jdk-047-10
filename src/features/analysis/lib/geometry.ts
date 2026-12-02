import type { Grid } from '../../../shared/types';

export interface Point { x: number; y: number }

export function alivePoints(grid: Grid, size: number): Point[] {
  const points: Point[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y * size + x] === 1) points.push({ x, y });
    }
  }
  return points;
}

function wrapDelta(from: number, to: number, size: number): number {
  return ((to - from) % size + size) % size;
}

// 线性时间的单锚形状指纹（粗筛，允许假阳性、不保证跨边界不变）：
// 以字典序最小存活点为锚，用环绕位移规范化。真正的平移等价最终由
// displacementBetween 与真实网格核对确认，因此这里不必是完备的环面规范形。
export function shapeFingerprint(points: Point[], size: number): string {
  if (points.length === 0) return 'empty:0';
  const anchor = [...points].sort((a, b) => a.y - b.y || a.x - b.x)[0];
  const normalized = points
    .map(p => `${wrapDelta(anchor.x, p.x, size)},${wrapDelta(anchor.y, p.y, size)}`)
    .sort()
    .join('|');
  return normalized;
}

// 由参考点集与候选点集（点数、形状指纹相同）求环绕平移向量。
export function displacementBetween(reference: Point[], candidate: Point[], size: number): { dx: number; dy: number } | null {
  if (reference.length === 0 || reference.length !== candidate.length) return null;
  const ref = reference[0];
  for (const target of candidate) {
    const dx = ((target.x - ref.x) % size + size) % size;
    const dy = ((target.y - ref.y) % size + size) % size;
    if (allPointsMatch(reference, candidate, dx, dy, size)) return { dx, dy };
  }
  return null;
}

function allPointsMatch(reference: Point[], candidate: Point[], dx: number, dy: number, size: number): boolean {
  const set = new Set(candidate.map(p => p.y * size + p.x));
  for (const p of reference) {
    const x = (p.x + dx) % size;
    const y = (p.y + dy) % size;
    if (!set.has(y * size + x)) return false;
  }
  return true;
}

// 图案的全部自同构平移（对称容许的平移群）。
// 以一个基准存活点为锚：任何自同构平移都必须把它送到某个存活点，
// 因此候选数 ≤ 存活点数，再整体验证；边长 ≤ 64 时成本完全可承受，
// 且不会像轴周期启发式那样在单行 / 单点情况下错误放宽对称。
export function stabilizerTranslations(points: Point[], size: number): { dx: number; dy: number }[] {
  if (points.length === 0) {
    const all: { dx: number; dy: number }[] = [];
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) all.push({ dx, dy });
    return all;
  }
  const set = new Set(points.map(p => p.y * size + p.x));
  const base = points[0];
  const result: { dx: number; dy: number }[] = [];
  for (const target of points) {
    const dx = ((target.x - base.x) % size + size) % size;
    const dy = ((target.y - base.y) % size + size) % size;
    let ok = true;
    for (const p of points) {
      if (!set.has(((p.y + dy) % size) * size + ((p.x + dx) % size))) { ok = false; break; }
    }
    if (ok) result.push({ dx, dy });
  }
  return result.sort((a, b) => a.dy - b.dy || a.dx - b.dx);
}
