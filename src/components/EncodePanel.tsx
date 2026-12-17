import {
  ArrowRightLeft,
  Check,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Settings2,
  Square,
} from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import {
  getLlmShortLabel,
  type LlmProgressState,
} from '../models/browserLlmModel';
import {
  getCustomProfileLabel,
  type CustomApiConfig,
  type CustomApiProfile,
} from '../models/customApiModel';
import type { EncodeResult, LiveEncodeStream, ModelId } from '../models/types';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { LocalLlmShelf } from './LocalLlmShelf';

interface EncodePanelProps {
  text: string;
  onTextChange: (val: string) => void;
  onSelectPreset: (val: string) => void;
  modelId: ModelId;
  modelName: string;
  isRunning: boolean;
  onRunAsyncEncode: () => void;
  onCancelRun: () => void;
  encodeResult: EncodeResult | null;
  streamingEncode?: LiveEncodeStream | null;
  onSendToDecode: (decimal: string) => void;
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
  isReplaySnapshot?: boolean;
  errorMsg: string | null;
}

const PRESET_INPUTS = [
  { label: 'successful', value: 'successful' },
  {
    label: 'shippath 长句',
    value: 'successful shippath in the rest of the middle',
  },
  { label: 'intelligence', value: 'intelligence' },
  { label: '压缩即智能', value: '压缩即智能' },
  { label: 'Hello 世界', value: 'Hello 世界' },
];

const sharedEncoder = new TextEncoder();

function splitRealDisplay(decimal: string): { prefix: string; body: string } {
  if (decimal.startsWith('0.')) {
    return { prefix: '0.', body: decimal.slice(2) };
  }
  return { prefix: '', body: decimal };
}

export function EncodePanel({
  text,
  onTextChange,
  onSelectPreset,
  modelId,
  modelName,
  isRunning,
  onRunAsyncEncode,
  onCancelRun,
  encodeResult,
  streamingEncode = null,
  onSendToDecode,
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
  isReplaySnapshot = false,
  errorMsg,
}: EncodePanelProps) {
  const [copied, setCopied] = useState(false);

  const charCount = useMemo(() => Array.from(text).length, [text]);
  const utf8Bytes = useMemo(() => sharedEncoder.encode(text).length, [text]);
  const isAsyncModel = modelId === 'browser-llm' || modelId === 'custom-api';
  const effectiveLlmRepo =
    selectedLlmPreset === '__custom__' ? customLlmRepo.trim() : selectedLlmPreset;
  const isLlmModelMatched =
    llmState.status === 'ready' && llmState.loadedModelId === effectiveLlmRepo;
  const hasPendingLlmSwitch =
    llmState.status === 'ready' && llmState.loadedModelId !== effectiveLlmRepo;

  const handleCopyReal = async () => {
    if (!encodeResult) return;
    try {
      await navigator.clipboard.writeText(encodeResult.shortestDecimal);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked in non-HTTPS test context
    }
  };

  const splitNum = encodeResult ? splitRealDisplay(encodeResult.shortestDecimal) : null;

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
          ? `点击「切换并编码」以使用 ${getLlmShortLabel(effectiveLlmRepo)} 编码`
          : '请填写有效的 Hugging Face 仓库 ID';
      }
      if (llmState.status !== 'ready') {
        return '请先在下方加载本地 LLM';
      }
    }
    if (modelId === 'custom-api') {
      return '点击「编码」调用自定义服务';
    }
    return '输入文本生成实数';
  };

  return (
    <section className="panel-enter" aria-label="输入文本与映射实数">
      <div className="hero-strip">
        <div className="hero-col">
          <div className="eyebrow-row">
            <span className="eyebrow-title">
              <span className="editorial-index" aria-hidden="true">01</span>
              输入
            </span>
            <span className="tabular-nums">
              {charCount} 字符 · {utf8Bytes} B
            </span>
          </div>

          <label htmlFor="encode-text-input" className="sr-only">
            输入文本
          </label>
          <AutoGrowTextarea
            id="encode-text-input"
            className="editorial-input"
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder="输入单词、短句或任意 Unicode 文本"
          />

          <div className="inline-links-row">
            {PRESET_INPUTS.map((item) => (
              <button
                key={item.label}
                type="button"
                className={`text-link-btn${text === item.value ? ' active' : ''}`}
                onClick={() => onSelectPreset(item.value)}
              >
                {item.label}
              </button>
            ))}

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
                    切换并编码
                  </button>
                ) : modelId === 'browser-llm' ? (
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={!isLlmModelMatched}
                    onClick={onRunAsyncEncode}
                  >
                    <Play size={14} strokeWidth={1.5} aria-hidden="true" />
                    {encodeResult ? '重新编码' : '编码'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={onRunAsyncEncode}
                  >
                    <Play size={14} strokeWidth={1.5} aria-hidden="true" />
                    编码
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
              实数
            </span>
            <span>
              {encodeResult?.modelName ?? streamingEncode?.modelName ?? modelName}
              {encodeResult && isReplaySnapshot ? ' · 回放' : ''}
            </span>
          </div>

          {encodeResult && splitNum ? (
            <>
              <div className="hero-real-value">
                {splitNum.prefix && <span className="real-zero">{splitNum.prefix}</span>}
                <span>{splitNum.body}</span>
              </div>

              <div className="hero-actions-row">
                <button type="button" className="ghost-action" onClick={handleCopyReal}>
                  {copied ? (
                    <>
                      <Check size={14} strokeWidth={1.5} aria-hidden="true" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
                      复制
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className="ghost-action accent"
                  onClick={() => onSendToDecode(encodeResult.shortestDecimal)}
                >
                  <ArrowRightLeft size={14} strokeWidth={1.5} aria-hidden="true" />
                  反向解码
                </button>
              </div>

              <div className="quiet-stat-line tabular-nums">
                <span className="stat-strong">{encodeResult.shortestBinaryBits} bits</span>
                <span>·</span>
                <span>
                  {encodeResult.rawUtf8Bits > 0
                    ? `${(encodeResult.compressionRatio * 100).toFixed(1)}%`
                    : '—'}
                </span>
                <span>·</span>
                <span>{encodeResult.shortestDecimal.length - 2} 位十进制</span>
              </div>
            </>
          ) : streamingEncode && streamingEncode.steps.length > 0 ? (
            <>
              <div className="hero-real-value" aria-live="polite">
                {streamingEncode.preview.lockedPrefix.startsWith('0.') && (
                  <span className="real-zero">0.</span>
                )}
                <span>
                  {streamingEncode.preview.lockedPrefix.startsWith('0.')
                    ? streamingEncode.preview.lockedPrefix.slice(2)
                    : streamingEncode.preview.lockedPrefix}
                </span>
                {streamingEncode.preview.tentativeSuffix && (
                  <span className="real-tentative">
                    {streamingEncode.preview.tentativeSuffix}…
                  </span>
                )}
                <span className="stream-cursor" aria-hidden="true" />
              </div>

              <div className="stream-progress-meta">
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-valuenow={streamingEncode.consumedBytes}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, streamingEncode.totalBytes)}
                >
                  <div
                    className="progress-fill"
                    style={
                      {
                        '--progress-ratio':
                          streamingEncode.totalBytes > 0
                            ? Math.min(1, streamingEncode.consumedBytes / streamingEncode.totalBytes)
                            : 0.2,
                      } as CSSProperties
                    }
                  />
                </div>

                <div className="quiet-stat-line tabular-nums">
                  <Loader2 size={13} strokeWidth={1.5} className="icon-spin" aria-hidden="true" />
                  <span className="stat-strong">第 {streamingEncode.steps.length} 步</span>
                  <span>·</span>
                  <span>
                    {streamingEncode.consumedBytes}/{streamingEncode.totalBytes} B
                  </span>
                  <span>·</span>
                  <span>~{streamingEncode.preview.approxBits} bits</span>
                  <span>·</span>
                  <span>熵 {streamingEncode.totalShannonBits.toFixed(1)} b</span>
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
                  <label htmlFor="encode-custom-profile-select" className="sr-only">
                    选择已保存自定义服务
                  </label>
                  <select
                    id="encode-custom-profile-select"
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

      {errorMsg && (
        <div className="error-banner" style={{ marginTop: '12px' }}>
          {errorMsg}
        </div>
      )}
    </section>
  );
}
