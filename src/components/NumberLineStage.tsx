import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Pause,
  Play,
  ZoomIn,
} from 'lucide-react';
import { type CSSProperties, memo, useEffect, useState } from 'react';
import { bigIntRatioToNumber, formatIntervalBounds } from '../core/arithmetic';
import type { StepRecord, VisualSegment } from '../models/types';

export type StageViewMode = 'funnel' | 'truescale';

interface NumberLineStageProps {
  steps: StepRecord[];
  finalDecimalLabel: string;
  finalPointerPos: number;
  activeStepIndex: number;
  onSelectStep: (index: number) => void;
  isStreaming?: boolean;
  emptyLabel?: string;
}

const AXIS_TICKS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];

export const NumberLineStage = memo(function NumberLineStage({
  steps,
  finalDecimalLabel,
  finalPointerPos,
  activeStepIndex,
  onSelectStep,
  isStreaming = false,
  emptyLabel,
}: NumberLineStageProps) {
  const [viewMode, setViewMode] = useState<StageViewMode>('funnel');
  const [isPlaying, setIsPlaying] = useState(false);
  const [revealedCount, setRevealedCount] = useState<number>(steps.length);
  const [showAllRows, setShowAllRows] = useState(false);
  const [hoveredSegment, setHoveredSegment] = useState<{
    stepIndex: number;
    seg: VisualSegment;
  } | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setRevealedCount(steps.length);
  }, [steps]);

  useEffect(() => {
    if (!isPlaying || steps.length === 0) return;
    const timer = window.setInterval(() => {
      setRevealedCount((prev) => {
        const next = prev + 1;
        if (next >= steps.length) {
          setIsPlaying(false);
          onSelectStep(steps.length - 1);
          return steps.length;
        }
        onSelectStep(next - 1);
        return next;
      });
    }, 520);
    return () => window.clearInterval(timer);
  }, [isPlaying, steps.length, onSelectStep]);

  const handleTogglePlay = () => {
    if (steps.length === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (revealedCount >= steps.length) {
      setRevealedCount(1);
      onSelectStep(0);
    }
    setIsPlaying(true);
  };

  const visibleSteps = steps.slice(0, Math.max(1, revealedCount));
  const safeActiveIdx = Math.min(activeStepIndex, Math.max(0, visibleSteps.length - 1));
  const activeStep = visibleSteps[safeActiveIdx];

  const clampedPointer = Math.min(1, Math.max(0, finalPointerPos));
  const pointerEdge =
    clampedPointer < 0.08 ? 'start' : clampedPointer > 0.92 ? 'end' : 'center';

  const displayPointerText =
    finalDecimalLabel.length > 18
      ? `${finalDecimalLabel.slice(0, 18)}…`
      : finalDecimalLabel;

  const FOCUSED_WINDOW_SIZE = 4;
  let displayRows: StepRecord[] = visibleSteps;
  let hiddenBeforeWindow = 0;
  let hiddenAfterWindow = 0;

  if (!showAllRows && visibleSteps.length > FOCUSED_WINDOW_SIZE + 1) {
    if (safeActiveIdx <= FOCUSED_WINDOW_SIZE) {
      displayRows = visibleSteps.slice(0, FOCUSED_WINDOW_SIZE + 1);
      hiddenAfterWindow = visibleSteps.length - displayRows.length;
    } else {
      let winStart = Math.max(1, safeActiveIdx - 2);
      const winEnd = Math.min(visibleSteps.length, winStart + FOCUSED_WINDOW_SIZE);
      winStart = Math.max(1, winEnd - FOCUSED_WINDOW_SIZE);
      hiddenBeforeWindow = winStart - 1;
      hiddenAfterWindow = visibleSteps.length - winEnd;
      displayRows = [visibleSteps[0], ...visibleSteps.slice(winStart, winEnd)];
    }
  }

  return (
    <section className="cinema-stage panel-enter" aria-label="[0, 1) 数轴缩放舞台">
      {steps.length > 0 && (
        <div className="typeset-stream" role="group" aria-label="逐词元步序">
          {steps.map((step, idx) => {
            const isActive = idx === safeActiveIdx;
            return (
              <button
                key={`${step.index}-${step.symbolId}`}
                type="button"
                className={`typeset-token${isActive ? ' active' : ''}${step.isEof ? ' eof' : ''}`}
                title={`#${idx + 1} ${step.symbolDisplayName} · ${(step.prob * 100).toFixed(1)}%`}
                onClick={() => {
                  setIsPlaying(false);
                  setRevealedCount((prev) => Math.max(prev, idx + 1));
                  onSelectStep(idx);
                }}
              >
                {step.symbolLabel}
              </button>
            );
          })}
        </div>
      )}

      <div className="ruler-wrap">
        <div className="pointer-rail">
          <div
            className="pointer-mover"
            style={{ '--pointer-pct': `${clampedPointer * 100}%` } as CSSProperties}
          >
            <div className="pointer-pin" data-edge={pointerEdge}>
              <span className="pointer-label">{displayPointerText || '0.5'}</span>
              <span className="pointer-stem" />
              <span className="pointer-head" />
            </div>
          </div>
        </div>

        <div className="ruler-axis" aria-hidden="true">
          {AXIS_TICKS.map((tick) => (
            <div key={tick} className="ruler-tick" style={{ left: `${tick * 100}%` }}>
              <span className="ruler-tick-label">{tick.toFixed(1)}</span>
              <span className="ruler-tick-mark" />
            </div>
          ))}
        </div>
      </div>

      {steps.length === 0 ? (
        <div
          style={{
            padding: '24px 12px',
            textAlign: 'center',
            color: 'var(--sage)',
            fontSize: '13px',
          }}
        >
          {emptyLabel ?? '无编码步骤'}
        </div>
      ) : viewMode === 'funnel' ? (
        <div className="funnel-stack">
          {displayRows.map((step, i) => {
            const isSelectedRow = step.index === safeActiveIdx;
            const nextStep = i < displayRows.length - 1 ? displayRows[i + 1] : null;
            const isContiguousNext = Boolean(nextStep && nextStep.index === step.index + 1);
            const hasGapAfterRow0 = Boolean(
              i === 0 && nextStep && nextStep.index > step.index + 1,
            );

            const bounds = formatIntervalBounds(
              step.intervalBefore.L,
              step.intervalBefore.H,
              step.intervalBefore.D,
              3,
              24,
            );
            const leftPct = Math.max(0, Math.min(100, step.subLowFrac * 100));
            const rightPct = Math.max(leftPct + 0.15, Math.min(100, step.subHighFrac * 100));

            return (
              <div
                key={step.index}
                className={`funnel-row-item${showAllRows && i >= 5 ? ' is-deferred' : ''}`}
              >
                <button
                  type="button"
                  className={`funnel-row-btn${isSelectedRow ? ' active' : ''}`}
                  onClick={() => onSelectStep(step.index)}
                >
                  <div className="funnel-meta">
                    <span className="funnel-bound">[{bounds.low}</span>
                    <span className="funnel-step-summary tabular-nums">
                      #{step.index + 1} ·{' '}
                      <strong style={{ color: 'var(--gold-on-forest)' }}>{step.symbolLabel}</strong>{' '}
                      · {(step.prob * 100).toFixed(1)}%
                    </span>
                    <span className="funnel-bound">{bounds.high})</span>
                  </div>

                  <div className="segment-bar">
                    {step.visualSegments.map((seg) => {
                      const widthPct = Math.max(0, (seg.endFrac - seg.startFrac) * 100);
                      const segLeftPct = seg.startFrac * 100;
                      const showText = seg.label !== '' && (widthPct >= 2.2 || seg.isSelected);
                      return (
                        <div
                          key={seg.id}
                          className={`segment-cell${seg.isSelected ? ' selected' : ''}${
                            seg.isEof ? ' eof' : ''
                          }${seg.isEscape ? ' escape' : ''}`}
                          style={{
                            left: `${segLeftPct}%`,
                            width: `${Math.max(widthPct, 0.15)}%`,
                          }}
                          onMouseEnter={() => setHoveredSegment({ stepIndex: step.index, seg })}
                          onMouseLeave={() => setHoveredSegment(null)}
                        >
                          {showText && <span>{seg.label}</span>}
                        </div>
                      );
                    })}
                  </div>
                </button>

                {isContiguousNext && (
                  <svg
                    className="funnel-connector"
                    viewBox="0 0 1000 20"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <polygon
                      points={`${leftPct * 10},0 ${rightPct * 10},0 1000,20 0,20`}
                      fill="rgba(248, 241, 225, 0.1)"
                    />
                    <line
                      x1={leftPct * 10}
                      y1={0}
                      x2={0}
                      y2={20}
                      stroke="rgba(226, 201, 141, 0.55)"
                      strokeWidth="1.2"
                    />
                    <line
                      x1={rightPct * 10}
                      y1={0}
                      x2={1000}
                      y2={20}
                      stroke="rgba(226, 201, 141, 0.55)"
                      strokeWidth="1.2"
                    />
                  </svg>
                )}

                {hasGapAfterRow0 && (
                  <div className="funnel-ellipsis">
                    <span>⋮ 省略 {hiddenBeforeWindow} 步</span>
                    <button
                      type="button"
                      className="stage-link-btn"
                      onClick={() => setShowAllRows(true)}
                    >
                      展开全部 {visibleSteps.length} 步
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {!showAllRows && hiddenAfterWindow > 0 && (
            <div className="funnel-ellipsis">
              <span>其余 {hiddenAfterWindow} 步</span>
              <button
                type="button"
                className="stage-link-btn"
                onClick={() => setShowAllRows(true)}
              >
                展开全部 {visibleSteps.length} 步
              </button>
            </div>
          )}

          {showAllRows && visibleSteps.length > FOCUSED_WINDOW_SIZE + 1 && (
            <div className="funnel-ellipsis">
              <button
                type="button"
                className="stage-link-btn"
                onClick={() => setShowAllRows(false)}
              >
                收起
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="truescale-stack">
          {visibleSteps.slice(0, 16).map((step) => {
            const winLeft = bigIntRatioToNumber(step.intervalBefore.L, step.intervalBefore.D) * 100;
            const winSpan =
              bigIntRatioToNumber(
                step.intervalBefore.H - step.intervalBefore.L,
                step.intervalBefore.D,
              ) * 100;
            const isTiny = winSpan < 0.35;
            const isSelectedRow = step.index === safeActiveIdx;

            return (
              <button
                key={step.index}
                type="button"
                className={`truescale-row${isTiny ? ' compact' : ''}${
                  isSelectedRow ? ' active' : ''
                }`}
                title={`#${step.index + 1} ${step.symbolDisplayName}`}
                onClick={() => onSelectStep(step.index)}
              >
                <div
                  className="truescale-window"
                  style={{
                    left: `${Math.min(99.6, winLeft)}%`,
                    width: `${Math.max(winSpan, 0.28)}%`,
                  }}
                >
                  {winSpan >= 3 ? (
                    step.visualSegments.map((seg) => {
                      const w = (seg.endFrac - seg.startFrac) * 100;
                      const showLabel =
                        seg.label !== '' &&
                        ((winSpan * w) / 100 >= 2.2 || (seg.isSelected && winSpan >= 5));
                      return (
                        <div
                          key={seg.id}
                          className={`segment-cell${seg.isSelected ? ' selected' : ''}${
                            seg.isEof ? ' eof' : ''
                          }`}
                          style={{
                            left: `${seg.startFrac * 100}%`,
                            width: `${Math.max(w, 0.2)}%`,
                          }}
                          onMouseEnter={() => setHoveredSegment({ stepIndex: step.index, seg })}
                          onMouseLeave={() => setHoveredSegment(null)}
                        >
                          {showLabel && <span>{seg.label}</span>}
                        </div>
                      );
                    })
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        background: 'var(--gold-on-forest)',
                      }}
                    />
                  )}
                </div>
              </button>
            );
          })}

          <div className="truescale-beam-dots" aria-hidden="true">
            <div
              className="truescale-dots-inner"
              style={{ left: `${Math.min(99, Math.max(1, clampedPointer * 100))}%` }}
            >
              <span className="truescale-dot" />
              <span className="truescale-dot" />
              <span className="truescale-dot" />
            </div>
          </div>
        </div>
      )}

      <div className="stage-footer">
        <div className="tabular-nums" style={{ minWidth: 0 }}>
          {hoveredSegment ? (
            <span>
              #{hoveredSegment.stepIndex + 1} ·{' '}
              <strong style={{ color: 'var(--paper-light)' }}>
                {hoveredSegment.seg.displayName}
              </strong>{' '}
              · {(hoveredSegment.seg.prob * 100).toFixed(1)}%
            </span>
          ) : activeStep ? (
            <span>
              {isStreaming && (
                <strong style={{ color: 'var(--gold-on-forest)', marginRight: '8px' }}>
                  实时流式 · 第 {steps.length} 步
                </strong>
              )}
              #{activeStep.index + 1}/{steps.length} ·{' '}
              <strong style={{ color: 'var(--paper-light)' }}>
                {activeStep.symbolDisplayName}
              </strong>{' '}
              · {(activeStep.prob * 100).toFixed(1)}% · {activeStep.surprisalBits.toFixed(2)} b
            </span>
          ) : (
            <span>—</span>
          )}
        </div>

        <div className="stage-controls">
          <div className="view-switch" role="group" aria-label="数轴视角">
            <button
              type="button"
              className={`view-switch-btn${viewMode === 'funnel' ? ' active' : ''}`}
              aria-pressed={viewMode === 'funnel'}
              onClick={() => setViewMode('funnel')}
            >
              <ZoomIn
                size={13}
                strokeWidth={1.5}
                aria-hidden="true"
                style={{ marginRight: 4, verticalAlign: '-2px' }}
              />
              聚焦
            </button>
            <button
              type="button"
              className={`view-switch-btn${viewMode === 'truescale' ? ' active' : ''}`}
              aria-pressed={viewMode === 'truescale'}
              onClick={() => setViewMode('truescale')}
            >
              <Layers
                size={13}
                strokeWidth={1.5}
                aria-hidden="true"
                style={{ marginRight: 4, verticalAlign: '-2px' }}
              />
              真实比例
            </button>
          </div>

          <button
            type="button"
            className="stage-ghost-btn"
            disabled={steps.length === 0 || isStreaming}
            onClick={handleTogglePlay}
          >
            {isPlaying ? (
              <>
                <Pause size={13} strokeWidth={1.5} aria-hidden="true" />
                暂停
              </>
            ) : (
              <>
                <Play size={13} strokeWidth={1.5} aria-hidden="true" />
                播放
              </>
            )}
          </button>

          <button
            type="button"
            className="stage-icon-btn"
            aria-label="上一步"
            title="上一步"
            disabled={safeActiveIdx <= 0}
            onClick={() => {
              setIsPlaying(false);
              onSelectStep(Math.max(0, safeActiveIdx - 1));
            }}
          >
            <ChevronLeft size={15} strokeWidth={1.5} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="stage-icon-btn"
            aria-label="下一步"
            title="下一步"
            disabled={safeActiveIdx >= steps.length - 1}
            onClick={() => {
              setIsPlaying(false);
              const nextIdx = Math.min(steps.length - 1, safeActiveIdx + 1);
              setRevealedCount((prev) => Math.max(prev, nextIdx + 1));
              onSelectStep(nextIdx);
            }}
          >
            <ChevronRight size={15} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
});
