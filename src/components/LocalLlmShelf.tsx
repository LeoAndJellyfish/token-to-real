import { Cpu, Globe, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { type CSSProperties, useId } from 'react';
import {
  BROWSER_LLM_PRESETS,
  getLlmShortLabel,
  type LlmProgressState,
} from '../models/browserLlmModel';

interface LocalLlmShelfProps {
  llmState: LlmProgressState;
  selectedPreset: string;
  onSelectedPresetChange: (presetId: string) => void;
  customRepo: string;
  onCustomRepoChange: (repo: string) => void;
  useMirror: boolean;
  onUseMirrorChange: (val: boolean) => void;
  onLoadLlm: (repoId: string, useMirror: boolean) => void;
  onUnloadLlm: () => void;
}

export function LocalLlmShelf({
  llmState,
  selectedPreset,
  onSelectedPresetChange,
  customRepo,
  onCustomRepoChange,
  useMirror,
  onUseMirrorChange,
  onLoadLlm,
  onUnloadLlm,
}: LocalLlmShelfProps) {
  const selectId = useId();
  const customInputId = useId();

  const effectiveRepo =
    selectedPreset === '__custom__' ? customRepo.trim() : selectedPreset;
  const isLoading = llmState.status === 'loading';
  const isLoadedMatching =
    llmState.status === 'ready' && llmState.loadedModelId === effectiveRepo;
  const hasPendingSwitch =
    llmState.status === 'ready' && llmState.loadedModelId !== effectiveRepo;

  return (
    <div className="extension-shelf" style={{ marginTop: '14px' }}>
      <div className="extension-row">
        <div className="extension-fields">
          <Cpu
            size={16}
            strokeWidth={1.5}
            style={{ color: 'var(--ink-secondary)', flexShrink: 0 }}
            aria-hidden="true"
          />
          <label htmlFor={selectId} className="sr-only">
            本地模型权重
          </label>
          <select
            id={selectId}
            className="field-select"
            value={selectedPreset}
            onChange={(e) => onSelectedPresetChange(e.target.value)}
            disabled={isLoading}
          >
            {BROWSER_LLM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} · {p.sizeNote}
              </option>
            ))}
            <option value="__custom__">自定义 HF 仓库…</option>
          </select>

          {selectedPreset === '__custom__' && (
            <>
              <label htmlFor={customInputId} className="sr-only">
                自定义 Hugging Face 仓库 ID
              </label>
              <input
                id={customInputId}
                type="text"
                className="field-input"
                placeholder="onnx-community/Qwen2.5-0.5B-Instruct"
                value={customRepo}
                onChange={(e) => onCustomRepoChange(e.target.value)}
                disabled={isLoading}
                style={{ minWidth: '210px' }}
              />
            </>
          )}

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: 'var(--ink-secondary)',
              cursor: isLoading ? 'not-allowed' : 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={useMirror}
              onChange={(e) => onUseMirrorChange(e.target.checked)}
              disabled={isLoading}
            />
            <Globe size={14} strokeWidth={1.5} aria-hidden="true" />
            hf-mirror
          </label>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          {isLoading ? (
            <>
              <span
                className="tabular-nums"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  color: 'var(--ink-secondary)',
                }}
              >
                <Loader2
                  size={14}
                  strokeWidth={1.5}
                  className="icon-spin"
                  aria-hidden="true"
                />
                {getLlmShortLabel(llmState.loadingModelId ?? '')} · {llmState.progressPercent}%
              </span>
              <button type="button" className="secondary-btn" onClick={onUnloadLlm}>
                <X size={14} strokeWidth={1.5} aria-hidden="true" />
                取消
              </button>
            </>
          ) : isLoadedMatching ? (
            <>
              <span style={{ fontSize: '12px', color: 'var(--ink-tertiary)' }}>
                {llmState.loadedLabel} · {llmState.device?.toUpperCase()} · {llmState.dtype}
              </span>
              <button type="button" className="secondary-btn" onClick={onUnloadLlm}>
                <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                卸载
              </button>
            </>
          ) : hasPendingSwitch ? (
            <>
              <span className="shelf-status-warn">
                当前运行：{llmState.loadedLabel}
              </span>
              <button
                type="button"
                className="primary-btn"
                disabled={!effectiveRepo}
                onClick={() => onLoadLlm(effectiveRepo, useMirror)}
              >
                <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
                切换并加载
              </button>
              <button type="button" className="secondary-btn" onClick={onUnloadLlm}>
                <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                卸载
              </button>
            </>
          ) : (
            <>
              <span style={{ fontSize: '12px', color: 'var(--ink-tertiary)' }}>
                {llmState.hasWebGpuApi ? 'WebGPU 可用' : 'WASM CPU'}
              </span>
              <button
                type="button"
                className="primary-btn"
                disabled={!effectiveRepo}
                onClick={() => onLoadLlm(effectiveRepo, useMirror)}
              >
                加载模型
              </button>
            </>
          )}
        </div>
      </div>

      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={llmState.progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="progress-fill"
              style={{ '--progress-ratio': llmState.progressPercent / 100 } as CSSProperties}
            />
          </div>
          <div className="mono" style={{ fontSize: '11.5px', color: 'var(--ink-tertiary)' }}>
            {llmState.currentFile || 'Loading…'}{' '}
            {llmState.totalBytes > 0 &&
              `${(llmState.loadedBytes / (1024 * 1024)).toFixed(1)} / ${(llmState.totalBytes / (1024 * 1024)).toFixed(1)} MB`}
          </div>
        </div>
      )}

      {llmState.errorMessage && <div className="error-banner">{llmState.errorMessage}</div>}
    </div>
  );
}
