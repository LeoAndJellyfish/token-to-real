import { Check, Copy } from 'lucide-react';
import { memo, useId, useState } from 'react';
import { formatIntervalBounds } from '../core/arithmetic';
import type {
  DecodeResult,
  EncodeResult,
  LiveInspectorMeta,
  StepRecord,
} from '../models/types';
import { HatchBar, HatchPatternDefs } from './HatchBar';

interface ResultInspectorProps {
  encodeResult: EncodeResult | null;
  decodeResult: DecodeResult | null;
  steps: StepRecord[];
  activeStepIndex: number;
  liveMeta?: LiveInspectorMeta | null;
}

export const ResultInspector = memo(function ResultInspector({
  encodeResult,
  decodeResult,
  steps,
  activeStepIndex,
  liveMeta = null,
}: ResultInspectorProps) {
  const hatchId = useId();
  const [copiedBin, setCopiedBin] = useState(false);
  const [intervalFormat, setIntervalFormat] = useState<'decimal' | 'rational'>('decimal');

  const activeStep = steps[Math.min(activeStepIndex, Math.max(0, steps.length - 1))];
  const intervalSource =
    encodeResult?.finalInterval ?? decodeResult?.finalInterval ?? liveMeta?.interval ?? null;
  const bounds = intervalSource
    ? formatIntervalBounds(intervalSource.L, intervalSource.H, intervalSource.D, 5, 56)
    : null;

  const formatHugeInt = (n: bigint) => {
    const s = n.toString();
    return s.length > 32 ? `${s.slice(0, 14)}…(${s.length}位)…${s.slice(-10)}` : s;
  };

  const handleCopyBinary = async (binary: string) => {
    try {
      await navigator.clipboard.writeText(binary);
      setCopiedBin(true);
      window.setTimeout(() => setCopiedBin(false), 1600);
    } catch {
      // Clipboard blocked in non-HTTPS test context
    }
  };

  if (!encodeResult && !decodeResult && !activeStep) {
    return null;
  }

  return (
    <section className="details-shelf panel-enter" aria-label="码流与单步候选分布">
      <HatchPatternDefs id={hatchId} />

      {/* Left: Bitstream & Interval */}
      <div className="details-card">
        <div className="section-heading">
          <span>
            <span className="editorial-index" style={{ marginRight: 7 }} aria-hidden="true">
              01
            </span>
            {encodeResult ? '码流与区间' : decodeResult ? '解码区间' : '实时区间'}
          </span>
          {(encodeResult || decodeResult || liveMeta) && (
            <span className="tabular-nums" style={{ fontSize: '12px', color: 'var(--ink-tertiary)' }}>
              {encodeResult
                ? `${encodeResult.elapsedMs} ms`
                : decodeResult
                  ? `${decodeResult.elapsedMs} ms`
                  : `${liveMeta?.elapsedMs ?? 0} ms`}
            </span>
          )}
        </div>

        <div className="kv-list">
          {encodeResult && (
            <div className="kv-row">
              <span className="kv-key">二进制 · {encodeResult.shortestBinaryBits} bits</span>
              <span
                className="kv-val"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexWrap: 'wrap',
                  justifyContent: 'flex-end',
                }}
              >
                <span style={{ color: 'var(--ink)' }}>{encodeResult.shortestBinary}</span>
                <button
                  type="button"
                  className="ghost-action"
                  style={{ padding: '3px 8px', fontSize: '11.5px' }}
                  onClick={() => handleCopyBinary(encodeResult.shortestBinary)}
                >
                  {copiedBin ? (
                    <>
                      <Check size={12} strokeWidth={1.5} aria-hidden="true" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
                      复制
                    </>
                  )}
                </button>
              </span>
            </div>
          )}

          {encodeResult ? (
            <div className="kv-row">
              <span className="kv-key">信息熵</span>
              <span className="kv-val">
                {encodeResult.totalShannonBits.toFixed(1)} / {encodeResult.rawUtf8Bits} bits
              </span>
            </div>
          ) : liveMeta?.shannonBits !== undefined ? (
            <div className="kv-row">
              <span className="kv-key">累计信息熵</span>
              <span className="kv-val">
                {liveMeta.shannonBits.toFixed(1)} / {liveMeta.rawUtf8Bits ?? 0} bits
              </span>
            </div>
          ) : null}

          {decodeResult && (
            <div className="kv-row">
              <span className="kv-key">目标实数</span>
              <span className="kv-val">{decodeResult.inputValueStr}</span>
            </div>
          )}

          {intervalSource && (
            <div className="kv-row">
              <span
                className="kv-key"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
              >
                <span>区间</span>
                <button
                  type="button"
                  className="text-link-btn active"
                  style={{ padding: '1px 6px', fontSize: '11px' }}
                  onClick={() =>
                    setIntervalFormat((m) => (m === 'decimal' ? 'rational' : 'decimal'))
                  }
                >
                  {intervalFormat === 'decimal' ? '分数' : '小数'}
                </button>
              </span>

              {intervalFormat === 'decimal' && bounds ? (
                <span className="kv-val" style={{ fontSize: '12px' }}>
                  [{bounds.low}, {bounds.high})
                </span>
              ) : (
                <span className="kv-val" style={{ fontSize: '11.5px', lineHeight: 1.55 }}>
                  L = {formatHugeInt(intervalSource.L)}
                  <br />H = {formatHugeInt(intervalSource.H)}
                  <br />D = {formatHugeInt(intervalSource.D)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Candidate Probabilities */}
      <div className="details-card">
        <div className="section-heading">
          <span>
            <span className="editorial-index" style={{ marginRight: 7 }} aria-hidden="true">
              02
            </span>
            {activeStep ? `候选分布 · #${activeStep.index + 1}` : '候选分布'}
          </span>
          {activeStep && (
            <span className="mono" style={{ fontSize: '12px', color: 'var(--gold-ink)' }}>
              {(activeStep.prob * 100).toFixed(1)}% · {activeStep.surprisalBits.toFixed(2)} b
            </span>
          )}
        </div>

        {activeStep ? (
          <>
            <div style={{ fontSize: '12px', color: 'var(--ink-tertiary)' }}>
              <span className="mono" style={{ color: 'var(--ink-secondary)' }}>
                {activeStep.contextPreview ? `"${activeStep.contextPreview}"` : '⟨起点⟩'}
              </span>
              <span className="mono" style={{ marginLeft: '8px' }}>
                {(activeStep.cHigh - activeStep.cLow).toString()}/{activeStep.totalWeight.toString()}
              </span>
            </div>

            <div className="cand-list">
              {activeStep.topCandidates.slice(0, 6).map((cand) => (
                <div
                  key={cand.id}
                  className={`cand-row${cand.isChosen ? ' chosen' : ''}`}
                  title={cand.displayName}
                >
                  <div className="cand-label-wrap">
                    <span className="cand-dot" aria-hidden="true" />
                    <span className="cand-label">{cand.label}</span>
                  </div>
                  <HatchBar ratio={cand.prob} patternId={hatchId} accent={cand.isChosen} />
                  <span className="cand-pct">{(cand.prob * 100).toFixed(1)}%</span>
                  <span className="cand-bits">{cand.bits.toFixed(1)} b</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div style={{ fontSize: '12.5px', color: 'var(--ink-tertiary)' }}>—</div>
        )}
      </div>
    </section>
  );
});
