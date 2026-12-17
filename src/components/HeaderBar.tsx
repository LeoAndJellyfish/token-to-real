import { CircleHelp, Settings2 } from 'lucide-react';
import type { LlmProgressState } from '../models/browserLlmModel';
import type { CustomApiConfig } from '../models/customApiModel';
import type { ModelId } from '../models/types';

export type AppMode = 'encode' | 'decode' | 'compare';

interface HeaderBarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  activeModelId: ModelId;
  onModelChange: (id: ModelId) => void;
  llmState: LlmProgressState;
  customConfig: CustomApiConfig;
  onOpenCustomDialog: () => void;
  onOpenHelpDialog: () => void;
}

const MODEL_META: Array<{ id: ModelId; label: string }> = [
  { id: 'uniform', label: '均匀' },
  { id: 'unigram', label: '字频' },
  { id: 'context-ngram', label: '上下文' },
  { id: 'browser-llm', label: '本地 LLM' },
  { id: 'custom-api', label: '自定义' },
];

export function HeaderBar({
  mode,
  onModeChange,
  activeModelId,
  onModelChange,
  llmState,
  customConfig,
  onOpenCustomDialog,
  onOpenHelpDialog,
}: HeaderBarProps) {
  const customReady = Boolean(customConfig.baseUrl.trim() && customConfig.modelName.trim());

  return (
    <header className="top-header">
      <div className="header-inner">
        <h1 className="brand-title">Word2Real</h1>

        <nav className="header-nav" role="tablist" aria-label="工作模式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'encode'}
            className="tab-btn"
            onClick={() => onModeChange('encode')}
          >
            <span className="editorial-index" aria-hidden="true">01</span>
            编码
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'decode'}
            className="tab-btn"
            onClick={() => onModeChange('decode')}
          >
            <span className="editorial-index" aria-hidden="true">02</span>
            解码
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'compare'}
            className="tab-btn"
            onClick={() => onModeChange('compare')}
          >
            <span className="editorial-index" aria-hidden="true">03</span>
            对比
          </button>
        </nav>

        {mode !== 'compare' && (
          <div className="header-models" role="group" aria-label="概率模型">
            {MODEL_META.map((item) => {
              const isActive = activeModelId === item.id;
              let dotClass = '';
              if (item.id === 'browser-llm') {
                dotClass =
                  llmState.status === 'ready'
                    ? 'ready'
                    : llmState.status === 'loading'
                      ? 'loading'
                      : '';
              } else if (item.id === 'custom-api' && customReady) {
                dotClass = 'ready';
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  className={`model-pill${isActive ? ' active' : ''}`}
                  aria-pressed={isActive}
                  onClick={() => onModelChange(item.id)}
                >
                  {(item.id === 'browser-llm' || item.id === 'custom-api') && (
                    <span className={`status-dot ${dotClass}`} aria-hidden="true" />
                  )}
                  {item.label}
                </button>
              );
            })}

            <button
              type="button"
              className="icon-btn"
              title="配置自定义模型服务"
              aria-label="配置自定义模型服务"
              onClick={onOpenCustomDialog}
            >
              <Settings2 size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="header-actions">
          <button
            type="button"
            className="icon-btn help-trigger-btn"
            title="原理与说明"
            aria-label="原理与说明"
            onClick={onOpenHelpDialog}
          >
            <CircleHelp size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
