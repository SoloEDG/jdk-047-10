import type { BandDocument, LoopSpec, PeriodReport } from '../../../shared/types';
import { gridHash } from '../../../shared/grid';
import { evolve } from '../../grid/lib/evolve';
import { detectAffine, jumpAffine, pack, unpack } from './linear';
import { gatePeriod, lcm, mappingFingerprint } from './audible';

// 是否存在可录制循环：有从种子起闭合、且与门控协调后等于已确认可听周期的候选。
export function hasRecordableLoop(document: BandDocument, report: PeriodReport): boolean {
  return buildLoopSpec(document, report) !== null;
}

// 从已确认可听周期生成循环规格。入口代必须对应一个真实存在的图案相位：
// 种子回归（fromGeneration=0）入口为第 0 代；进入循环后才重复的，入口为支撑该可听周期候选的起始代。
export function buildLoopSpec(document: BandDocument, report: PeriodReport): LoopSpec | null {
  if (report.audiblePeriod === null) return null;
  const period = report.audiblePeriod;
  const gate = gatePeriod(document.voices, document.rhythm);
  // 可录制循环必须从种子（第 0 代）起就闭合，才能在录制中跨圈回到同一图案相位与节奏步；
  // 暂态之后才出现的循环仅作为周期依据展示，不用于循环录制。
  const supports = (c: PeriodReport['candidates'][number]) =>
    c.fromGeneration === 0 &&
    lcm(c.period, gate.period) === period &&
    (c.audible || c.translations.some(t => t.dx === 0 && t.dy === 0));
  const supporting = report.candidates.filter(supports).sort((a, b) => a.period - b.period)[0];
  if (!supporting) return null;
  const entryGeneration = 0;
  const entryGrid = gridAt(document, entryGeneration);
  return {
    entryGeneration,
    period,
    entryStep: 0,
    entryHash: gridHash(entryGrid),
    audible: true,
    mappingFingerprint: mappingFingerprint(document.voices, document.rhythm),
  };
}

// 取第 generation 代网格：仿射规则用快速跳转，其余逐代演化；都只从 seed 出发，不依赖历史网格。
export function gridAt(document: BandDocument, generation: number): number[] {
  const affine = document.rule.boundary === 'wrap' ? detectAffine(document.rule) : null;
  if (affine) {
    return unpack(jumpAffine(pack(document.seed, document.size), document.size, affine, generation), document.size);
  }
  let grid = [...document.seed];
  for (let i = 0; i < generation; i++) grid = evolve(grid, document.size, document.rule).grid;
  return grid;
}

// 循环重放时，把绝对代映射到循环内的相位代（入口对齐节奏步，跨圈不重加入口音）。
export function loopPhase(spec: LoopSpec, generation: number): number {
  const offset = generation - spec.entryGeneration;
  if (offset < 0) return generation;
  return spec.entryGeneration + (offset % spec.period);
}
