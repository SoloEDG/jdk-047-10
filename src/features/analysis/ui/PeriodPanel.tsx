import type { PeriodReport } from '../../../shared/types';
import { DEFAULT_BOUND } from '../lib/analyzer';

interface Props {
  report: PeriodReport | null;
  busy: boolean;
  progress: { done: number; total: number } | null;
  error: string;
  stale: boolean;
  onAnalyze: () => void;
  onUseLoop: () => void;
  loopReady: boolean;
  disabled: boolean;
}

const KIND_LABEL: Record<PeriodReport['kind'], string> = {
  'exact-algebraic': '代数精确（GF(2) 奇偶规则）',
  'exact-bounded': '有界窗口内已确认',
  'bounded-undetermined': '有界搜索 · 未判定',
};

export function PeriodPanel(props: Props) {
  const { report } = props;
  return <section className="panel period-panel" aria-label="周期乐句分析">
    <div className="section-heading">
      <div><h2>移动周期乐句</h2><p className="hint">识别若干代后图案平移回归，并区分图形周期与真实可听周期</p></div>
      <button className="analyze-button" disabled={props.disabled || props.busy} onClick={props.onAnalyze}>
        {props.busy ? '分析中…' : '分析周期'}
      </button>
    </div>

    {props.busy && props.progress && (
      <div className="period-progress" role="status">
        <span>已扫描 {props.progress.done} / {props.progress.total} 代</span>
        <div className="progress-track"><div className="progress-fill" style={{ width: `${(props.progress.done / Math.max(1, props.progress.total)) * 100}%` }} /></div>
      </div>
    )}
    {props.error && <p className="period-error" role="alert">{props.error}</p>}
    {props.stale && !props.busy && <p className="period-stale">映射已变更，声音周期依据过期，请重新分析。</p>}

    {!report && !props.busy && <p className="empty-periods">从当前种子出发，可在不保存全部网格的前提下核对远期回归。</p>}

    {report && <div className="period-summary">
      <div className="period-kind"><span className="small-label">判定方式</span><strong>{KIND_LABEL[report.kind]}</strong></div>
      <div className="period-figures">
        <figure>
          <figcaption>图形恒等周期</figcaption>
          <strong className="mono">{report.identityPeriod ?? '未判定'}</strong>
        </figure>
        <figure>
          <figcaption>最短可听周期</figcaption>
          <strong className="mono audible">{report.audiblePeriod ?? '未判定'}</strong>
        </figure>
        <figure>
          <figcaption>搜索上限</figcaption>
          <strong className="mono">{report.bound ?? DEFAULT_BOUND}</strong>
        </figure>
      </div>
      <p className="hint audible-reason">{report.audibleReason}</p>
      <button className="loop-button" disabled={!props.loopReady || props.disabled} onClick={props.onUseLoop}>
        以此可听周期录制循环
      </button>
      <p className="hint loop-hint">仅当可听周期从种子（第 0 代）起闭合时可录制；进入循环后才重复的周期只展示依据。入口对齐图案相位与节奏步，跨圈不重加入口音。</p>
    </div>}

    {report && report.candidates.length > 0 && <div className="candidate-list">
      <h3>候选依据（保留对称容许的全部平移）</h3>
      {report.candidates.slice(0, 12).map((candidate, index) => (
        <article className="candidate-row" key={`${candidate.period}-${index}`}>
          <header>
            <strong className="mono">周期 {candidate.period}</strong>
            <span className="candidate-meta">
              起始代 {candidate.fromGeneration} · {candidate.translations.length} 种平移
              {candidate.audible && <em className="audible-tag">可听</em>}
            </span>
          </header>
          <div className="translation-chips">
            {candidate.translations.slice(0, 10).map((t, i) => (
              <span className={`translation-chip ${t.proven ? 'proven' : 'unproven'}`} key={i} title={`第 ${t.at} 代核对 · 哈希 ${t.hash}`}>
                Δx {t.dx} · Δy {t.dy}
              </span>
            ))}
            {candidate.translations.length > 10 && <span className="translation-chip more">+{candidate.translations.length - 10}</span>}
          </div>
          <p className="hint candidate-evidence">{candidate.evidence}</p>
        </article>
      ))}
      {report.candidates.length > 12 && <p className="hint">另有 {report.candidates.length - 12} 个更长的候选周期。</p>}
    </div>}
  </section>;
}
