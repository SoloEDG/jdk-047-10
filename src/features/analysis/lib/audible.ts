import type { Grid, Rhythm, Rule, Voice } from '../../../shared/types';
import { regionAt } from '../../../shared/grid';

const SCALE = [0, 2, 4, 7, 9];

// 映射指纹：任何影响音符生成的声部 / 节奏参数变化都会改变指纹，触发可听周期重新判断。
export function mappingFingerprint(voices: Voice[], rhythm: Rhythm): string {
  const voicePart = voices.map(v => [v.name, v.birth, v.death, v.root, v.gain, v.muted].join(':')).join('|');
  const gatePart = rhythm.gates.map(row => row.map(on => (on ? '1' : '0')).join('')).join('|');
  return `${voicePart}#${rhythm.bpm}#${gatePart}`;
}

// 每个区域门控序列自身的最短重复步长（1..16）。
function rowPeriod(row: boolean[]): number {
  for (let p = 1; p <= row.length; p++) {
    if (row.every((on, i) => on === row[i % p])) return p;
  }
  return row.length;
}

// 节奏门控整体相位周期：未静音区域行周期的 LCM；全部门恒关 / 全静音时为 1。
export function gatePeriod(voices: Voice[], rhythm: Rhythm): { period: number; allSilent: boolean } {
  let lcm = 1;
  let anyOpen = false;
  voices.forEach((voice, region) => {
    if (voice.muted) return;
    const p = rowPeriod(rhythm.gates[region]);
    if (rhythm.gates[region].some(on => on)) {
      anyOpen = true;
      lcm = lcm / gcd(lcm, p) * p;
    }
  });
  if (!anyOpen) return { period: 1, allSilent: true };
  return { period: lcm, allSilent: false };
}

function gcd(a: number, b: number): number {
  let m = a;
  let n = b;
  while (n !== 0) { [m, n] = [n, m % n]; }
  return m;
}

export function lcm(a: number, b: number): number {
  return a / gcd(a, b) * b;
}

// 与 mapEvents 完全一致的音符签名（去掉事件索引，保留一切可听属性）。
export interface SoundSignature {
  region: number;
  kind: 'birth' | 'death';
  instrument: string;
  midi: number;
  pan: number;
  gain: number;
  duration: number;
}

export function signatureAt(x: number, y: number, kind: 'birth' | 'death', voices: Voice[], size: number): SoundSignature | null {
  const region = regionAt(x, y, size);
  const voice = voices[region];
  if (voice.muted) return null;
  const rank = size - 1 - y;
  const midi = Math.min(108, voice.root + Math.floor(rank / SCALE.length) * 12 + SCALE[rank % SCALE.length]);
  return {
    region,
    kind,
    instrument: voice[kind],
    midi,
    pan: x / (size - 1) * 2 - 1,
    gain: voice.gain * (kind === 'death' ? 0.55 : 1),
    duration: kind === 'birth' ? 0.24 : 0.12,
  };
}

// 检验平移 (dx, dy) 是否掩盖所有可听位置差别：平移后每个存活相关格的声音签名必须保持不变。
// 静音、音高截顶、门控造成的差别在此被显式纳入：签名为 null（静音）的位置自动兼容。
export function translationIsAudiblyInvariant(
  grid: Grid,
  events: { x: number; y: number; kind: 'birth' | 'death' }[],
  dx: number,
  dy: number,
  size: number,
  voices: Voice[],
): boolean {
  if (dx === 0 && dy === 0) return true;
  for (const event of events) {
    const a = signatureAt(event.x, event.y, event.kind, voices, size);
    const tx = (event.x + dx) % size;
    const ty = (event.y + dy) % size;
    const b = signatureAt(tx, ty, event.kind, voices, size);
    if (signatureKey(a) !== signatureKey(b)) return false;
  }
  void grid;
  return true;
}

function signatureKey(s: SoundSignature | null): string {
  return s === null ? 'muted' : `${s.region}|${s.kind}|${s.instrument}|${s.midi}|${s.pan.toFixed(4)}|${s.gain.toFixed(4)}|${s.duration}`;
}

// 规则指纹（用于周期依据随演出保存后的比对）。
export function ruleFingerprint(rule: Rule): string {
  return `B${rule.birth.join('')}/S${rule.survive.join('')}/${rule.boundary}`;
}
