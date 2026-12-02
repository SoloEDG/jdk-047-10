import type { Performance } from '../../../shared/types';
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const integer = (value: unknown, low: number, high: number) => typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high;
const finite = (value: unknown, low: number, high: number) => typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
function counts(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 9 && value.every(n => integer(n, 0, 8)) && new Set(value).size === value.length;
}
function validatePeriodReport(value: unknown): boolean {
  if (value === undefined) return true;
  if (!object(value)) return false;
  if (!['exact-algebraic', 'exact-bounded', 'bounded-undetermined'].includes(String(value.kind))) return false;
  if (typeof value.affineLinear !== 'boolean') return false;
  if (value.identityPeriod !== null && !integer(value.identityPeriod, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (value.audiblePeriod !== null && !integer(value.audiblePeriod, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (!integer(value.bound, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (typeof value.mappingFingerprint !== 'string' || value.mappingFingerprint.length > 2000) return false;
  if (!Array.isArray(value.candidates)) return false;
  if (value.candidates.length > 4096) return false;
  for (const candidate of value.candidates) {
    if (!object(candidate) || !integer(candidate.period, 1, Number.MAX_SAFE_INTEGER) || !integer(candidate.fromGeneration, 0, Number.MAX_SAFE_INTEGER) || typeof candidate.audible !== 'boolean') return false;
    if (!Array.isArray(candidate.translations) || candidate.translations.length > 4096) return false;
    for (const shift of candidate.translations) {
      if (!object(shift) || !integer(shift.dx, 0, 64) || !integer(shift.dy, 0, 64) || typeof shift.proven !== 'boolean') return false;
    }
  }
  return true;
}
function validateLoop(value: unknown): boolean {
  if (value === undefined) return true;
  if (!object(value)) return false;
  return integer(value.entryGeneration, 0, Number.MAX_SAFE_INTEGER) &&
    integer(value.period, 1, Number.MAX_SAFE_INTEGER) &&
    integer(value.entryStep, 0, 15) &&
    typeof value.entryHash === 'string' && /^[a-f0-9]{8}$/.test(value.entryHash) &&
    typeof value.audible === 'boolean' &&
    typeof value.mappingFingerprint === 'string' && value.mappingFingerprint.length <= 2000;
}
export function validatePerformance(value: unknown): asserts value is Performance {
  if (!object(value) || value.version !== 1 || !integer(value.size, 4, 64) || typeof value.id !== 'string' || value.id.length > 100 || !value.id || typeof value.name !== 'string' || value.name.length > 100 || typeof value.created !== 'string' || !Number.isFinite(Date.parse(value.created)) || !Array.isArray(value.frames) || value.frames.length < 1 || value.frames.length > 512) throw new Error('演出文件的版本、尺寸或帧数不受支持');
  const cellCount = (value.size as number) ** 2;
  if (!validatePeriodReport(value.periodReport) || !validateLoop(value.loop)) throw new Error('演出包含无法识别的周期依据或循环规格');
  for (const frame of value.frames) {
    if (!object(frame) || !integer(frame.generation, 0, Number.MAX_SAFE_INTEGER) || !Array.isArray(frame.input) || frame.input.length !== cellCount || !frame.input.every(n => n === 0 || n === 1) || typeof frame.outputHash !== 'string' || !/^[a-f0-9]{8}$/.test(frame.outputHash)) throw new Error('演出包含损坏的网格或校验值');
    const rule = frame.rule;
    if (!object(rule) || !counts(rule.birth) || !counts(rule.survive) || !['wrap', 'wall'].includes(String(rule.boundary))) throw new Error('演出包含非法演化规则');
    if (!Array.isArray(frame.voices) || frame.voices.length !== 4) throw new Error('演出必须包含四个声部');
    for (const voice of frame.voices) {
      if (!object(voice) || typeof voice.name !== 'string' || voice.name.length > 20 || !['bell', 'pluck', 'bass', 'drum'].includes(String(voice.birth)) || !['bell', 'pluck', 'bass', 'drum'].includes(String(voice.death)) || !integer(voice.root, 24, 84) || !finite(voice.gain, 0, 1) || typeof voice.muted !== 'boolean') throw new Error('演出包含非法声部');
    }
    const rhythm = frame.rhythm;
    if (!object(rhythm) || !finite(rhythm.bpm, 40, 200) || !Array.isArray(rhythm.gates) || rhythm.gates.length !== 4 || !rhythm.gates.every(row => Array.isArray(row) && row.length === 16 && row.every(n => typeof n === 'boolean'))) throw new Error('演出包含非法节奏');
  }
}
