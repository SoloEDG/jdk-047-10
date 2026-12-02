import { useEffect, useMemo, useRef, useState } from 'react';
import type { Performance, Grid, BandDocument, LoopSpec } from '../shared/types';
import { frameDocument } from '../shared/copy';
import { gridHash } from '../shared/grid';
import { RulesPanel } from '../features/rules';
import { GridPanel, evolve, makePattern, paintLine } from '../features/grid';
import type { PatternName } from '../features/grid';
import { MappingPanel, createAudioEngine, mapEvents } from '../features/mapping';
import { RhythmPanel, gateNotes, stepDuration } from '../features/rhythm';
import { RecordingPanel, appendFrame, createTake, exportPerformance, MAX_FRAMES } from '../features/recording';
import { PeriodPanel, mappingFingerprint, DEFAULT_BOUND } from '../features/analysis';
import { usePeriodAnalysis } from '../features/analysis/ui/usePeriodAnalysis';
import { buildLoopSpec, gridAt, hasRecordableLoop } from '../features/analysis/lib/loop';
import { useBand } from './useBand';
import { useArchive } from './useArchive';
import { useTransport } from './useTransport';
import { TransportBar } from './TransportBar';
export function App() {
  const band = useBand();
  const archive = useArchive();
  const analysis = usePeriodAnalysis();
  const engine = useRef<ReturnType<typeof createAudioEngine> | null>(null);
  engine.current ??= createAudioEngine();
  const [sound, setSound] = useState(false);
  const audible = useRef(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const [recording, setRecording] = useState(false);
  const take = useRef<Performance | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const replay = useRef<{ take: Performance; index: number; saved: { document: BandDocument; grid: Grid; generation: number } } | null>(null);
  const [activeLoop, setActiveLoop] = useState<LoopSpec | null>(null);
  const randomSeed = useRef(47);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  // 当前映射指纹；与分析报告中的指纹比对，决定声音周期依据是否过期。
  const currentFingerprint = useMemo(
    () => mappingFingerprint(band.document.voices, band.document.rhythm),
    [band.document.voices, band.document.rhythm],
  );
  const stale = analysis.report !== null && analysis.fingerprint !== currentFingerprint;

  function runAnalysis() {
    analysis.run(band.current.current.document, DEFAULT_BOUND);
  }

  function adoptLoop() {
    const document = band.current.current.document;
    const spec = buildLoopSpec(document, analysis.report!);
    if (!spec) { archive.setStatus('当前依据没有已确认的可听周期，无法录制循环。'); return; }
    // 任意入口都要对应图案相位与节奏步：把工作区跳到入口代的真实网格，从该相位开始录制。
    const entry = gridAt(document, spec.entryGeneration);
    if (gridHash(entry) !== spec.entryHash) { archive.setStatus('循环入口图案哈希不符，未启用循环。'); return; }
    transport.stop();
    setActiveLoop(spec);
    band.updateGrid(entry, spec.entryGeneration);
    band.setEvents([]);
    band.setNotes([]);
    archive.setStatus(`已选定循环：从种子（第 0 代、节奏步 0）起，每 ${spec.period} 代回到同一图案相位。`);
  }

  // 取循环入口网格并校验哈希，确保入口对应被分析的图案相位。
  function loopEntryGrid(document: BandDocument, spec: LoopSpec): Grid {
    const grid = gridAt(document, spec.entryGeneration);
    if (gridHash(grid) !== spec.entryHash) {
      archive.setStatus('循环入口图案哈希不符，已停止循环以避免错误重放。');
      setActiveLoop(null);
    }
    return grid;
  }
  useEffect(() => () => { engine.current?.dispose(); }, []);
  function finishRecording() {
    if (take.current?.frames.length) archive.store(take.current);
    else archive.setStatus('录制尚未包含演化，可单步或开始演奏。');
    take.current = null;
    setRecording(false);
  }
  function endReplay() {
    const active = replay.current;
    if (active) band.restore(active.saved);
    replay.current = null;
    setReplaying(false);
    archive.setStatus('重放结束，已回到演出前的工作区。');
  }
  function publish(document: BandDocument, input: Grid, generation: number) {
    const output = evolve(input, document.size, document.rule);
    const notes = gateNotes(mapEvents(output.events, document.voices, document.size), document.rhythm, generation);
    band.updateGrid(output.grid, generation + 1);
    band.setEvents(output.events);
    band.setNotes(notes);
    if (audible.current) engine.current?.play(notes);
    return output;
  }
  function tick(): number | null {
    const active = replay.current;
    if (active) {
      const frame = active.take.frames[active.index];
      if (!frame) { endReplay(); return null; }
      const document = frameDocument(frame, active.take.size);
      const verified = evolve(frame.input, document.size, document.rule);
      if (gridHash(verified.grid) !== frame.outputHash) {
        endReplay(); archive.setStatus('录制校验失败，已恢复工作区。'); return null;
      }
      band.updateDocument(document);
      publish(document, frame.input, frame.generation);
      active.index++;
      setReplayIndex(active.index);
      return stepDuration(frame.rhythm);
    }
    const { document, grid, generation } = band.current.current;
    const output = publish(document, grid, generation);
    if (take.current) {
      take.current = appendFrame(take.current, document, grid, generation, output.grid);
      setFrameCount(take.current.frames.length);
      if (take.current.frames.length === MAX_FRAMES) finishRecording();
    }
    // 已选定循环：从种子出发走满一个周期后回到入口（第 0 代），图案相位与节奏步同时复位，跨圈不重加入口音。
    if (activeLoop && take.current && generation + 1 === activeLoop.period) {
      const entryGrid = loopEntryGrid(document, activeLoop);
      band.updateGrid(entryGrid, activeLoop.entryGeneration);
      band.setEvents([]);
      band.setNotes([]);
    }
    return stepDuration(document.rhythm);
  }
  const transport = useTransport(tick, () => engine.current?.stop());
  async function enableSound(): Promise<boolean> {
    try { await engine.current?.unlock(); return true; }
    catch { archive.setStatus('浏览器未能启动声音，可继续无声演化。'); return false; }
  }
  async function play() {
    if (transport.running) { transport.stop(); return; }
    const token = ++operation.current;
    setBusy(true);
    if (soundRef.current) audible.current = await enableSound();
    if (token === operation.current) transport.start();
    setBusy(false);
  }
  function reset() {
    operation.current++;
    transport.stop();
    if (replay.current) endReplay();
    else { band.updateGrid([...band.current.current.document.seed], 0); band.setEvents([]); band.setNotes([]); }
    setActiveLoop(null);
  }
  function pattern(name: PatternName) {
    transport.stop();
    const document = band.current.current.document;
    const grid = makePattern(name, document.size, randomSeed.current++);
    band.updateDocument({ ...document, seed: [...grid] });
    band.updateGrid(grid, 0); band.setEvents([]); band.setNotes([]);
    analysis.invalidate(); setActiveLoop(null);
  }
  function resize(size: number) {
    if (size === band.current.current.document.size) return;
    transport.stop();
    const previous = band.current.current.document;
    const grid = makePattern('garden', size, randomSeed.current++);
    band.updateDocument({ ...previous, size, seed: [...grid] });
    band.updateGrid(grid, 0); band.setEvents([]); band.setNotes([]);
    analysis.invalidate(); setActiveLoop(null);
  }
  function paint(from: number, to: number, value: number) {
    const document = band.current.current.document;
    const grid = paintLine(band.current.current.grid, document.size, from, to, value);
    band.updateGrid(grid);
    if (band.current.current.generation === 0) {
      band.updateDocument({ ...document, seed: [...grid] });
      analysis.invalidate(); setActiveLoop(null);
    }
  }
  function beginReplay(selected: Performance) {
    transport.stop();
    replay.current = { take: selected, index: 0, saved: structuredClone(band.current.current) };
    setReplaying(true); setReplayIndex(0); transport.start();
  }
  return <main>
    <header className="page-header"><div className="brand-mark" aria-hidden="true"><span/><span/><span/><span/></div><div className="brand"><span className="eyebrow">CELLULAR BAND</span><h1>细胞自动机乐队</h1></div><p>让规则生长，让变化发声。</p><span className="studio-label">演奏工作台</span></header>
    <TransportBar running={transport.running} replaying={replaying} generation={band.generation} sound={sound} busy={busy} onPlay={() => { void play(); }} onStep={() => { tick(); }} onReset={reset} onSound={() => {
      const next = !sound;
      soundRef.current = next;
      setSound(next);
      if (!next) { audible.current = false; engine.current?.stop(); }
      else { void enableSound().then(ok => { if (soundRef.current) audible.current = ok; }); }
    }}/>
    <div className="workspace"><GridPanel grid={band.grid} size={band.document.size} generation={band.generation} events={band.events} disabled={replaying} onPaint={paint} onPattern={pattern} onResize={resize}/><aside><RulesPanel rule={band.document.rule} disabled={replaying} onChange={rule => { band.updateDocument({ ...band.current.current.document, rule }); analysis.invalidate(); setActiveLoop(null); }}/><MappingPanel voices={band.document.voices} notes={band.notes} disabled={replaying} onChange={voices => band.updateDocument({ ...band.current.current.document, voices })}/></aside></div>
    <RhythmPanel rhythm={band.document.rhythm} voices={band.document.voices} generation={band.generation} disabled={replaying} onChange={rhythm => band.updateDocument({ ...band.current.current.document, rhythm })}/>
    <PeriodPanel report={analysis.report} busy={analysis.busy} progress={analysis.progress} error={analysis.error} stale={stale} disabled={replaying} loopReady={!stale && analysis.report !== null && hasRecordableLoop(band.current.current.document, analysis.report)} onAnalyze={runAnalysis} onUseLoop={adoptLoop}/>
    <RecordingPanel takes={archive.takes} recording={recording} frameCount={frameCount} replaying={replaying} replayIndex={replayIndex} status={archive.status} onRecord={() => {
      if (take.current) finishRecording();
      else {
        take.current = createTake(band.document.size);
        if (analysis.report && !stale) take.current.periodReport = structuredClone(analysis.report);
        if (activeLoop) take.current.loop = structuredClone(activeLoop);
        setRecording(true); setFrameCount(0);
        archive.setStatus(activeLoop ? `循环录制中：入口第 ${activeLoop.entryGeneration} 代，每 ${activeLoop.period} 代回到同一图案相位。` : '录制中，演奏或单步以写入每一代。');
      }
    }} onReplay={beginReplay} onExport={exportPerformance} onDelete={archive.remove} onImport={archive.importTake}/>
    <footer className="page-footer"><span>出生与消亡，都是一次演奏。</span><span className="mono">BAND / JDK–047</span></footer>
  </main>;
}
