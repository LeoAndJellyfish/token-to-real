import {
  ArrowRight,
  Loader2,
  Play,
  RefreshCw,
  Settings2,
  Shuffle,
  Square,
} from 'lucide-react';
import { type CSSProperties, useRef } from 'react';
import {
  getLlmShortLabel,
  type LlmProgressState,
} from '../models/browserLlmModel';
import {
  getCustomProfileLabel,
  type CustomApiConfig,
  type CustomApiProfile,
} from '../models/customApiModel';
import type { DecodeResult, LiveDecodeStream, ModelId } from '../models/types';
import { LocalLlmShelf } from './LocalLlmShelf';

interface DecodePanelProps {
  rawInput: string;
  onRawInputChange: (val: string) => void;
  onSelectPreset: (val: string) => void;
  base: 10 | 2;
  onBaseChange: (base: 10 | 2) => void;
  maxSteps: number;
  onMaxStepsChange: (n: number) => void;
  modelId: ModelId;
  modelName: string;
  isRunning: boolean;
  onRunAsyncDecode: () => void;
  onCancelRun: () => void;
  onScrubbingChange: (scrubbing: boolean) => void;
  decodeResult: DecodeResult | null;
  streamingDecode?: LiveDecodeStream | null;
  parseError: string | null;
  runError: string | null;
  onSendTextToEncode: (decodedText: string) => void;
  llmState: LlmProgressState;
  selectedLlmPreset: string;
  onSelectedLlmPresetChange: (presetId: string) => void;
  customLlmRepo: string;
  onCustomLlmRepoChange: (repo: string) => void;
  llmUseMirror: boolean;
  onLlmUseMirrorChange: (val: boolean) => void;
  onLoadLlm: (modelId: string, useMirror: boolean) => void;
  onUnloadLlm: () => void;
  customConfig: CustomApiConfig;
  customProfiles: CustomApiProfile[];
  activeCustomProfileId: string;
  onSelectCustomProfile: (id: string) => void;
  onOpenCustomDialog: () => void;
}

const CONSTANT_PRESETS = [
  { label: 'π − 3', value: '0.141592653589793238' },
  { label: 'e − 2', value: '0.718281828459045235' },
  { label: 'φ − 1', value: '0.618033988749894848' },
  { label: '0.5001025', value: '0.5001025' },
  { label: '0.5201314', value: '0.5201314' },
];

export function DecodePanel({
  rawInput,
  onRawInputChange,
  onSelectPreset,
  base,
  onBaseChange,
  maxSteps,
  onMaxStepsChange,
  modelId,
  modelName,
  isRunning,
  onRunAsyncDecode,
  onCancelRun,
  onScrubbingChange,
  decodeResult,
  streamingDecode = null,
  parseError,
  runError,
  onSendTextToEncode,
  llmState,
  selectedLlmPreset,
  onSelectedLlmPresetChange,
  customLlmRepo,
  onCustomLlmRepoChange,
  llmUseMirror,
  onLlmUseMirrorChange,
  onLoadLlm,
  onUnloadLlm,
  customConfig,
  customProfiles,
  activeCustomProfileId,
  onSelectCustomProfile,
  onOpenCustomDialog,
}: DecodePanelProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const isAsyncModel = modelId === 'browser-llm' || modelId === 'custom-api';
  const effectiveLlmRepo =
    selectedLlmPreset === '__custom__' ? customLlmRepo.trim() : selectedLlmPreset;
  const isLlmModelMatched =
    llmState.status === 'ready' && llmState.loadedModelId === effectiveLlmRepo;
  const hasPendingLlmSwitch =
    llmState.status === 'ready' && llmState.loadedModelId !== effectiveLlmRepo;

  const approxThumbValue = (() => {
    if (decodeResult) {
      const { num, den } = decodeResult.inputRational;
      const dBits = den.toString(2).length;
      if (dBits <= 900) return Math.min(0.999999, Math.max(0, Number(num) / Number(den)));
      const s = BigInt(dBits - 53);
      return Number(num >> s) / Number(den >> s);
    }
    const val = parseFloat(rawInput);
    if (Number.isFinite(val) && val >= 0 && val < 1) return val;
    return 0.5;
  })();

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(0.99999999, Math.max(0, (clientX - rect.left) / rect.width));
    if (base === 10) {
      onRawInputChange(`0.${ratio.toFixed(10).slice(2)}`);
    } else {
      const scaled = Math.floor(ratio * 2 ** 24);
      onRawInputChange(`0.${scaled.toString(2).padStart(24, '0')}`);
    }
  };

  const handleRandomReal = () => {
    if (base === 10) {
      const digits = Array.from({ length: 14 }, () => Math.floor(Math.random() * 10)).join('');
      onSelectPreset(`0.${digits}`);
    } else {
      const bits = Array.from({ length: 28 }, () => (Math.random() < 0.5 ? '0' : '1')).join('');
      onSelectPreset(`0.${bits}`);
    }
  };

  const renderEmptyStatus = () => {
    if (isRunning) {
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            color: 'var(--ink-secondary)',
          }}
        >
          <Loader2 size={14} strokeWidth={1.5} className="icon-spin" aria-hidden="true" />
          正在请求{' '}
          {modelId === 'browser-llm' && llmState.loadedLabel
            ? llmState.loadedLabel
            : modelName}{' '}
          首个词元…
        </span>
      );
    }
    if (modelId === 'browser-llm') {
      if (llmState.status === 'loading') {
        return `正在加载模型 (${llmState.progressPercent}%)…`;
      }
      if (hasPendingLlmSwitch) {
        return effectiveLlmRepo
          ? `点击「切换并解码」以使用 ${getLlmShortLabel(effectiveLlmRepo)} 解码`
          : '请填写有效的 Hugging Face 仓库 ID';
      }
      if (llmState.status !== 'ready') {
        return '请先在下方加载本地 LLM';
      }
    }
    if (modelId === 'custom-api') {
      return '点击左侧「解码」调用自定义服务';
    }
    return '输入合法实数即可解码';
  };

  return (
    <section className="panel-enter" aria-label="实数解码">
      <div className="hero-strip">
        <div className="hero-col">
          <div className="eyebrow-row">
            <span className="eyebrow-title">
              <span className="editorial-index" aria-hidden="true">01</span>
              实数
            </span>
            <div className="decode-controls-row">
              <button
                type="button"
                className={`text-link-btn${base === 10 ? ' active' : ''}`}
                onClick={() => {
                  if (base === 10) return;
                  onBaseChange(10);
                  onSelectPreset('0.5001025');
                }}
              >
                十进制
              </button>
              <button
                type="button"
                className={`text-link-btn${base === 2 ? ' active' : ''}`}
                onClick={() => {
                  if (base === 2) return;
                  onBaseChange(2);
                  onSelectPreset('0.1000000001');
                }}
              >
                二进制
              </button>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span>上限</span>
                <select
                  className="field-select"
                  style={{ padding: '2px 6px', fontSize: '12px' }}
                  value={maxSteps}
                  onChange={(e) => onMaxStepsChange(Number(e.target.value))}
                >
                  <option value={16}>16 步</option>
                  <option value={32}>32 步</option>
                  <option value={64}>64 步</option>
                  <option value={128}>128 步</option>
                </select>
              </label>
            </div>
          </div>

          <label htmlFor="decode-number-input" className="sr-only">
            输入 [0, 1) 实数
          </label>
          <input
            id="decode-number-input"
            type="text"
            className="editorial-input"
            value={rawInput}
            onChange={(e) => onRawInputChange(e.target.value)}
            placeholder={base === 10 ? '0.5001025' : '0.101101'}
          />

          <div
            ref={trackRef}
            className="scrubber-track"
            role="slider"
            tabIndex={0}
            aria-label="拖动选择 [0, 1) 实数"
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={Number(approxThumbValue.toFixed(6))}
            onPointerDown={(e) => {
              draggingRef.current = true;
              onScrubbingChange(true);
              e.currentTarget.setPointerCapture(e.pointerId);
              updateFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (draggingRef.current) updateFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              if (draggingRef.current) {
                draggingRef.current = false;
                onScrubbingChange(false);
              }
            }}
            onPointerCancel={() => {
              if (draggingRef.current) {
                draggingRef.current = false;
                onScrubbingChange(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                const delta = e.key === 'ArrowRight' ? 0.005 : -0.005;
                const next = Math.min(0.999999, Math.max(0, approxThumbValue + delta));
                onRawInputChange(`0.${next.toFixed(8).slice(2)}`);
              }
            }}
          >
            <div
              className="scrubber-fill"
              style={{ '--ratio': approxThumbValue } as CSSProperties}
            />
            <div className="scrubber-thumb" style={{ left: `${approxThumbValue * 100}%` }} />
          </div>

          <div className="inline-links-row">
            {CONSTANT_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`text-link-btn${rawInput === p.value ? ' active' : ''}`}
                onClick={() => {
                  onBaseChange(10);
                  onSelectPreset(p.value);
                }}
              >
                {p.label}
              </button>
            ))}
            <button type="button" className="text-link-btn" onClick={handleRandomReal}>
              <Shuffle
                size={12}
                strokeWidth={1.5}
                aria-hidden="true"
                style={{ marginRight: 4, verticalAlign: '-1px' }}
              />
              随机
            </button>

            {isAsyncModel && (
              <div style={{ marginLeft: 'auto', display: 'inline-flex', gap: '8px' }}>
                {isRunning ? (
                  <button type="button" className="secondary-btn" onClick={onCancelRun}>
                    <Square size={14} strokeWidth={1.5} aria-hidden="true" />
                    停止
                  </button>
                ) : modelId === 'browser-llm' && hasPendingLlmSwitch ? (
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={!effectiveLlmRepo}
                    onClick={() => onLoadLlm(effectiveLlmRepo, llmUseMirror)}
                  >
                    <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
                    切换并解码
                  </button>
                ) : modelId === 'browser-llm' ? (
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={Boolean(parseError) || !isLlmModelMatched}
                    onClick={onRunAsyncDecode}
                  >
                    <Play size={14} strokeWidth={1.5} aria-hidden="true" />
                    {decodeResult ? '重新解码' : '解码'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={Boolean(parseError)}
                    onClick={onRunAsyncDecode}
                  >
                    <Play size={14} strokeWidth={1.5} aria-hidden="true" />
                    解码
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="hero-col hero-output-col">
          <div className="eyebrow-row">
            <span className="eyebrow-title">
              <span className="editorial-index" aria-hidden="true">02</span>
              文本
            </span>
            <span>{decodeResult?.modelName ?? streamingDecode?.modelName ?? modelName}</span>
          </div>

          {decodeResult ? (
            <>
              <div className="hero-decoded-value">
                {decodeResult.decodedText === '' ? (
                  <span style={{ color: 'var(--ink-tertiary)', fontSize: '15px', fontWeight: 400 }}>
                    空串
                  </span>
                ) : (
                  decodeResult.decodedText
                )}
              </div>

              <div className="hero-actions-row">
                <button
                  type="button"
                  className="ghost-action accent"
                  onClick={() => onSendTextToEncode(decodeResult.decodedText)}
                >
                  送回编码
                  <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>

              <div className="quiet-stat-line tabular-nums">
                <span className="stat-strong">
                  {decodeResult.terminatedByEof
                    ? `EOF · ${decodeResult.steps.length} 步`
                    : `${decodeResult.steps.length} 步`}
                </span>
                <span>·</span>
                <span>{decodeResult.elapsedMs} ms</span>
              </div>
            </>
          ) : streamingDecode && streamingDecode.steps.length > 0 ? (
            <>
              <div className="hero-decoded-value" aria-live="polite">
                {streamingDecode.decodedText || (
                  <span style={{ color: 'var(--ink-tertiary)', fontSize: '15px', fontWeight: 400 }}>
                    首个字符解码中…
                  </span>
                )}
                <span className="stream-cursor" aria-hidden="true" />
              </div>

              <div className="stream-progress-meta">
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-valuenow={streamingDecode.steps.length}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, streamingDecode.maxSteps)}
                >
                  <div
                    className="progress-fill"
                    style={
                      {
                        '--progress-ratio': Math.min(
                          1,
                          streamingDecode.steps.length / Math.max(1, streamingDecode.maxSteps),
                        ),
                      } as CSSProperties
                    }
                  />
                </div>

                <div className="quiet-stat-line tabular-nums">
                  <Loader2 size={13} strokeWidth={1.5} className="icon-spin" aria-hidden="true" />
                  <span className="stat-strong">
                    第 {streamingDecode.steps.length}/{streamingDecode.maxSteps} 步
                  </span>
                  <span>·</span>
                  <span>{(streamingDecode.elapsedMs / 1000).toFixed(1)}s</span>
                </div>
              </div>
            </>
          ) : (
            <div style={{ fontSize: '13px', color: 'var(--ink-tertiary)', paddingTop: '8px' }}>
              {renderEmptyStatus()}
            </div>
          )}
        </div>
      </div>

      {modelId === 'browser-llm' && (
        <LocalLlmShelf
          llmState={llmState}
          selectedPreset={selectedLlmPreset}
          onSelectedPresetChange={onSelectedLlmPresetChange}
          customRepo={customLlmRepo}
          onCustomRepoChange={onCustomLlmRepoChange}
          useMirror={llmUseMirror}
          onUseMirrorChange={onLlmUseMirrorChange}
          onLoadLlm={onLoadLlm}
          onUnloadLlm={onUnloadLlm}
        />
      )}

      {modelId === 'custom-api' && (
        <div className="extension-shelf" style={{ marginTop: '14px' }}>
          <div className="extension-row">
            <div className="extension-fields">
              {customProfiles.length > 1 && (
                <>
                  <label htmlFor="decode-custom-profile-select" className="sr-only">
                    选择已保存自定义服务
                  </label>
                  <select
                    id="decode-custom-profile-select"
                    className="field-select"
                    value={activeCustomProfileId}
                    onChange={(e) => onSelectCustomProfile(e.target.value)}
                  >
                    {customProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {getCustomProfileLabel(p)}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <div className="quiet-stat-line">
                <span className="mono" style={{ color: 'var(--ink)' }}>
                  {customConfig.baseUrl || '未配置 URL'}
                </span>
                <span>·</span>
                <span>{customConfig.modelName || '未填模型'}</span>
                <span>·</span>
                <span>Top-{customConfig.topK}</span>
              </div>
            </div>

            <button type="button" className="secondary-btn" onClick={onOpenCustomDialog}>
              <Settings2 size={14} strokeWidth={1.5} aria-hidden="true" />
              配置服务
            </button>
          </div>
        </div>
      )}

      {parseError && (
        <div className="error-banner" style={{ marginTop: '12px' }}>
          {parseError}
        </div>
      )}
      {runError && (
        <div className="error-banner" style={{ marginTop: '12px' }}>
          {runError}
        </div>
      )}
    </section>
  );
}
