import { useCallback, useRef, useState } from 'react';
import type { BandDocument, PeriodReport } from '../../../shared/types';
import { analyzePeriods, DEFAULT_BOUND } from '../lib/analyzer';
import { mappingFingerprint } from '../lib/audible';

export interface PeriodAnalysisState {
  report: PeriodReport | null;
  busy: boolean;
  progress: { done: number; total: number } | null;
  error: string;
  /** 报告所依据的映射指纹；与当前映射不一致时视为过期，换映射需重新判断声音周期。 */
  fingerprint: string;
}

// 周期分析 hook：把同步的代数 / 有界分析放到宏任务里分块让出主线程，避免长扫描卡死界面。
export function usePeriodAnalysis() {
  const [state, setState] = useState<PeriodAnalysisState>({
    report: null,
    busy: false,
    progress: null,
    error: '',
    fingerprint: '',
  });
  const token = useRef(0);

  const run = useCallback((document: BandDocument, bound: number = DEFAULT_BOUND) => {
    const myToken = ++token.current;
    setState(previous => ({ ...previous, busy: true, progress: { done: 0, total: bound }, error: '' }));
    // 用 setTimeout 让首帧先渲染忙碌态，再执行 CPU 密集分析。
    setTimeout(() => {
      try {
        const report = analyzePeriods(
          [...document.seed],
          document.size,
          structuredClone(document.rule),
          structuredClone(document.voices),
          structuredClone(document.rhythm),
          {
            bound,
            onProgress: (done, total) => {
              if (myToken !== token.current) return;
              if (done % 64 === 0 || done === total) setState(previous => ({ ...previous, progress: { done, total } }));
            },
          },
        );
        if (myToken !== token.current) return;
        setState({
          report,
          busy: false,
          progress: null,
          error: '',
          fingerprint: mappingFingerprint(document.voices, document.rhythm),
        });
      } catch (error) {
        if (myToken !== token.current) return;
        setState(previous => ({
          ...previous,
          busy: false,
          progress: null,
          error: error instanceof Error ? error.message : '周期分析失败',
        }));
      }
    }, 0);
  }, []);

  const invalidate = useCallback(() => {
    token.current += 1;
    setState(previous => ({ ...previous, busy: false, progress: null }));
  }, []);

  return { ...state, run, invalidate };
}
