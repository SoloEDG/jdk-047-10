export type Grid = number[];
export type Boundary = 'wrap' | 'wall';
export interface Rule { birth: number[]; survive: number[]; boundary: Boundary }
export type Instrument = 'bell' | 'pluck' | 'bass' | 'drum';
export type EventKind = 'birth' | 'death';
export interface CellEvent { index: number; x: number; y: number; kind: EventKind }
export interface Voice {
  name: string;
  birth: Instrument;
  death: Instrument;
  root: number;
  gain: number;
  muted: boolean;
}
export interface Rhythm { bpm: number; gates: boolean[][] }
export interface BandDocument {
  size: number;
  seed: Grid;
  rule: Rule;
  voices: Voice[];
  rhythm: Rhythm;
}
export type AnalysisKind = 'exact-algebraic' | 'exact-bounded' | 'bounded-undetermined';
export interface TranslationEvidence {
  /** 平移向量，沿 x / y 的环绕格数。 */
  dx: number;
  dy: number;
  /** 该平移首次成立的代数。 */
  at: number;
  /** 同一图案因对称而容许的全部等价平移数量。 */
  equivalentCount: number;
  /** 证明方式：exact 为远期重算核对，bounded 为窗口内核对。 */
  proven: boolean;
  /** 核对所用的网格哈希（起点与平移后比对）。 */
  hash: string;
}
export interface PeriodCandidate {
  /** 候选图形周期（代）。 */
  period: number;
  /** 周期关系成立的起始代；为 0 表示从种子即回归，否则是进入循环后的回归。 */
  fromGeneration: number;
  /** 周期成立的平移族（保留对称容许的多种平移，而非只留一个代表）。 */
  translations: TranslationEvidence[];
  /** 该周期下声音（经静音 / 截顶 / 门控后的真实音符序列）是否逐代重复。 */
  audible: boolean;
  evidence: string;
}
export interface PeriodReport {
  kind: AnalysisKind;
  /** 规则是否属于 GF(2) 仿射线性（邻格奇偶组合）规则。 */
  affineLinear: boolean;
  /** 图形恒等回归（平移为 0）最短周期；未判定为 null。 */
  identityPeriod: number | null;
  /** 全部候选移动周期乐句，按周期升序，含多种平移依据。 */
  candidates: PeriodCandidate[];
  /** 当前声部、节奏下真正重复的最短可听周期；全静音时为 1。 */
  audiblePeriod: number | null;
  audibleReason: string;
  /** 有界搜索的代数上限。 */
  bound: number;
  analyzedAt: string;
  /** 分析时映射指纹；换映射后据此判定可听周期失效并重新判断。 */
  mappingFingerprint: string;
}
export interface LoopSpec {
  entryGeneration: number;
  period: number;
  /** 入口处的节奏步（generation % 16），跨圈不重加入口音。 */
  entryStep: number;
  /** 入口网格哈希，重放 / 录制入口对应图案相位。 */
  entryHash: string;
  audible: boolean;
  mappingFingerprint: string;
}
export interface Note {
  index: number;
  region: number;
  kind: EventKind;
  instrument: Instrument;
  midi: number;
  pan: number;
  gain: number;
  duration: number;
}
export interface PerformanceFrame {
  generation: number;
  input: Grid;
  rule: Rule;
  voices: Voice[];
  rhythm: Rhythm;
  outputHash: string;
}
export interface Performance {
  version: 1;
  id: string;
  name: string;
  created: string;
  size: number;
  frames: PerformanceFrame[];
  /** 规则、映射与周期依据随演出保存。 */
  periodReport?: PeriodReport;
  /** 已确认可听周期的循环录制信息。 */
  loop?: LoopSpec;
}
export interface Evolution {
  grid: Grid;
  events: CellEvent[];
}
