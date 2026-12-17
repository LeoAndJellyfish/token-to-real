import { Eye, EyeOff, Loader2, PlugZap, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { attachDialogBehavior, closeTopLayerDialog } from '../utils/dialogHelpers';
import {
  CUSTOM_API_PRESETS,
  createCustomApiProfile,
  getCustomProfileLabel,
  getMaxTopKForConfig,
  testCustomService,
  type CustomApiEndpointMode,
  type CustomApiProfile,
  type CustomApiTestResult,
} from '../models/customApiModel';

interface CustomServiceDialogProps {
  open: boolean;
  profiles: CustomApiProfile[];
  activeProfileId: string;
  onSaveProfiles: (profiles: CustomApiProfile[], activeId: string) => void;
  onClose: () => void;
}

export function CustomServiceDialog({
  open,
  profiles,
  activeProfileId,
  onSaveProfiles,
  onClose,
}: CustomServiceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const baseUrlInputRef = useRef<HTMLInputElement | null>(null);

  const [draftProfiles, setDraftProfiles] = useState<CustomApiProfile[]>(() =>
    profiles.map((p) => ({ ...p })),
  );
  const [draftActiveId, setDraftActiveId] = useState<string>(activeProfileId);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<CustomApiTestResult | null>(null);

  useEffect(() => {
    const cloned = profiles.map((p) => ({ ...p }));
    setDraftProfiles(cloned);
    setDraftActiveId(
      cloned.some((p) => p.id === activeProfileId)
        ? activeProfileId
        : (cloned[0]?.id ?? 'default'),
    );
    setTestResult(null);
  }, [profiles, activeProfileId, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.removeAttribute('data-closing');
      dialog.showModal();
      baseUrlInputRef.current?.focus();
    } else if (!open && dialog.open) {
      void closeTopLayerDialog(dialog);
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    return attachDialogBehavior(dialog, onClose);
  }, [onClose]);

  const draft =
    draftProfiles.find((p) => p.id === draftActiveId) ??
    draftProfiles[0] ??
    createCustomApiProfile('ollama');
  const maxTopK = getMaxTopKForConfig(draft);
  const clampedTopK = Math.min(maxTopK, Math.max(5, draft.topK));

  const updateCurrentDraft = (
    updater: (prev: CustomApiProfile) => CustomApiProfile,
  ) => {
    setDraftProfiles((list) =>
      list.map((item) => (item.id === draft.id ? updater(item) : item)),
    );
  };

  const applyPreset = (presetId: string) => {
    const found = CUSTOM_API_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    updateCurrentDraft((prev) => {
      const oldPreset = CUSTOM_API_PRESETS.find((x) => x.id === prev.presetId);
      const oldDefaultLabel = oldPreset
        ? `${oldPreset.label} · ${prev.modelName || oldPreset.modelName}`
        : '';
      const shouldUpdateLabel =
        !prev.label.trim() ||
        prev.label === oldDefaultLabel ||
        prev.label === `${oldPreset?.label ?? ''} · ${oldPreset?.modelName ?? ''}`;
      const presetMax = getMaxTopKForConfig({
        presetId: found.id,
        endpointMode: found.endpointMode,
      });
      const nextTopK =
        found.id === 'llamacpp'
          ? 64
          : found.id === 'ollama'
            ? 20
            : Math.min(prev.topK, presetMax);
      return {
        ...prev,
        presetId: found.id,
        label: shouldUpdateLabel ? `${found.label} · ${found.modelName}` : prev.label,
        endpointMode: found.endpointMode,
        baseUrl: found.baseUrl,
        modelName: found.modelName,
        topK: nextTopK,
      };
    });
    setTestResult(null);
  };

  const handleAddProfile = () => {
    const next = createCustomApiProfile('openai');
    setDraftProfiles((prev) => [...prev, next]);
    setDraftActiveId(next.id);
    setTestResult(null);
  };

  const handleDeleteProfile = () => {
    if (draftProfiles.length <= 1) return;
    const idx = draftProfiles.findIndex((p) => p.id === draft.id);
    const remaining = draftProfiles.filter((p) => p.id !== draft.id);
    const nextActive = remaining[Math.max(0, idx - 1)] ?? remaining[0];
    setDraftProfiles(remaining);
    setDraftActiveId(nextActive.id);
    setTestResult(null);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testCustomService({ ...draft, topK: clampedTopK });
    setTestResult(res);
    setTesting(false);
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const sanitized = draftProfiles.map((p) => ({
      ...p,
      label: getCustomProfileLabel(p),
      baseUrl: p.baseUrl.trim(),
      modelName: p.modelName.trim(),
      topK: Math.min(getMaxTopKForConfig(p), Math.max(5, p.topK)),
    }));
    onSaveProfiles(sanitized, draft.id);
    void closeTopLayerDialog(dialogRef.current);
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="custom-service-title"
      className="service-dialog"
    >
      <div className="dialog-head">
        <h1 id="custom-service-title" className="dialog-title">
          自定义模型服务
        </h1>
        <button
          type="button"
          className="icon-btn"
          aria-label="关闭"
          onClick={() => void closeTopLayerDialog(dialogRef.current)}
        >
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSaveSubmit}>
        <div className="dialog-body">
          {/* Profile switcher strip */}
          <div className="profile-bar">
            <div className="inline-links-row" style={{ flex: 1 }}>
              {draftProfiles.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`text-link-btn${item.id === draft.id ? ' active' : ''}`}
                  onClick={() => {
                    setDraftActiveId(item.id);
                    setTestResult(null);
                  }}
                >
                  {getCustomProfileLabel(item)}
                </button>
              ))}
            </div>

            <div style={{ display: 'inline-flex', gap: '6px', flexShrink: 0 }}>
              <button
                type="button"
                className="secondary-btn"
                style={{ padding: '4px 8px', fontSize: '12px' }}
                onClick={handleAddProfile}
              >
                <Plus size={13} strokeWidth={1.5} aria-hidden="true" />
                新建
              </button>
              <button
                type="button"
                className="secondary-btn"
                style={{ padding: '4px 8px', fontSize: '12px' }}
                disabled={draftProfiles.length <= 1}
                aria-label="删除当前服务"
                onClick={handleDeleteProfile}
              >
                <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                删除
              </button>
            </div>
          </div>

          <div className="inline-links-row">
            {CUSTOM_API_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`text-link-btn${draft.presetId === preset.id ? ' active' : ''}`}
                onClick={() => applyPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="form-grid">
            <div className="form-field full">
              <label htmlFor="api-base-url" className="form-label">
                Base URL
              </label>
              <input
                ref={baseUrlInputRef}
                id="api-base-url"
                type="url"
                required
                autoFocus
                className="field-input mono"
                value={draft.baseUrl}
                onChange={(e) =>
                  updateCurrentDraft((p) => ({
                    ...p,
                    baseUrl: e.target.value,
                    presetId: 'custom',
                  }))
                }
                placeholder="http://localhost:11434/v1"
              />
            </div>

            <div className="form-field">
              <label htmlFor="api-profile-label" className="form-label">
                服务名称
              </label>
              <input
                id="api-profile-label"
                type="text"
                className="field-input"
                value={draft.label}
                onChange={(e) =>
                  updateCurrentDraft((p) => ({ ...p, label: e.target.value }))
                }
                placeholder="例如：Ollama Qwen2.5"
              />
            </div>

            <div className="form-field">
              <label htmlFor="api-model-name" className="form-label">
                Model
              </label>
              <input
                id="api-model-name"
                type="text"
                required
                className="field-input mono"
                value={draft.modelName}
                onChange={(e) => {
                  const nextModel = e.target.value;
                  updateCurrentDraft((p) => {
                    const presetMeta = CUSTOM_API_PRESETS.find((x) => x.id === p.presetId);
                    const matchedPrefixPreset = CUSTOM_API_PRESETS.find(
                      (x) => p.label === `${x.label} · ${p.modelName}`,
                    );
                    const activePrefixPreset = presetMeta ?? matchedPrefixPreset;
                    const shouldSyncLabel =
                      !p.label.trim() ||
                      p.label === p.modelName ||
                      Boolean(matchedPrefixPreset) ||
                      (presetMeta &&
                        (p.label === `${presetMeta.label} · ${p.modelName}` ||
                          p.label === `${presetMeta.label} · ${presetMeta.modelName}`));
                    const nextAuto = activePrefixPreset
                      ? `${activePrefixPreset.label} · ${nextModel}`
                      : nextModel;
                    return {
                      ...p,
                      modelName: nextModel,
                      label: shouldSyncLabel ? nextAuto : p.label,
                    };
                  });
                }}
                placeholder="qwen2.5:0.5b"
              />
            </div>

            <div className="form-field">
              <label htmlFor="api-endpoint-mode" className="form-label">
                接口协议
              </label>
              <select
                id="api-endpoint-mode"
                className="field-select"
                value={draft.endpointMode}
                onChange={(e) => {
                  const nextMode = e.target.value as CustomApiEndpointMode;
                  updateCurrentDraft((p) => {
                    let nextUrl = p.baseUrl;
                    if (nextMode === 'ollama-generate' && /\/v1\/?$/i.test(nextUrl.trim())) {
                      nextUrl = nextUrl.trim().replace(/\/v1\/?$/i, '') || 'http://localhost:11434';
                    }
                    const nextMax = getMaxTopKForConfig({
                      presetId: p.presetId,
                      endpointMode: nextMode,
                    });
                    return {
                      ...p,
                      endpointMode: nextMode,
                      baseUrl: nextUrl,
                      topK: Math.min(p.topK, nextMax),
                    };
                  });
                }}
              >
                <option value="ollama-generate">Ollama 原生 (/api/generate)</option>
                <option value="completions">OpenAI Completions (/v1/completions)</option>
                <option value="chat">OpenAI Chat (/v1/chat/completions)</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="api-topk-range" className="form-label">
                Top-K ({clampedTopK} / 上限 {maxTopK})
              </label>
              <input
                id="api-topk-range"
                type="range"
                min={5}
                max={maxTopK}
                step={1}
                value={clampedTopK}
                onChange={(e) =>
                  updateCurrentDraft((p) => ({ ...p, topK: Number(e.target.value) }))
                }
              />
            </div>

            <div className="form-field full">
              <label htmlFor="api-key-input" className="form-label">
                API Key
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  id="api-key-input"
                  type={showKey ? 'text' : 'password'}
                  className="field-input mono"
                  style={{ flex: 1 }}
                  value={draft.apiKey}
                  onChange={(e) =>
                    updateCurrentDraft((p) => ({ ...p, apiKey: e.target.value }))
                  }
                  placeholder="sk-..."
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? (
                    <EyeOff size={15} strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <Eye size={15} strokeWidth={1.5} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="form-field full">
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  color: 'var(--ink-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={draft.persistKeyInLocalStorage}
                  onChange={(e) =>
                    updateCurrentDraft((p) => ({
                      ...p,
                      persistKeyInLocalStorage: e.target.checked,
                    }))
                  }
                />
                记住 Key 到 localStorage
              </label>
            </div>
          </div>

          <div className="info-banner">
            Ollama 请使用原生 /api/generate 以获取 top_logprobs · Top-K + OTHER 回退保证无损 · 浏览器直连需开启 CORS
          </div>

          {testResult && (
            <div className={testResult.ok ? 'success-banner' : 'error-banner'}>
              <div style={{ fontWeight: 500 }}>{testResult.message}</div>
              {testResult.tokens.length > 0 && (
                <div className="mono" style={{ marginTop: '6px', fontSize: '11.5px', opacity: 0.9 }}>
                  {testResult.tokens
                    .slice(0, 5)
                    .map((t) => `'${t.token}'`)
                    .join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="dialog-foot">
          <button
            type="button"
            className="secondary-btn"
            disabled={testing || !draft.baseUrl.trim() || !draft.modelName.trim()}
            onClick={handleTest}
          >
            {testing ? (
              <>
                <Loader2 size={14} strokeWidth={1.5} className="icon-spin" aria-hidden="true" />
                测试中
              </>
            ) : (
              <>
                <PlugZap size={14} strokeWidth={1.5} aria-hidden="true" />
                测试连接
              </>
            )}
          </button>

          <div style={{ display: 'inline-flex', gap: '8px' }}>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => void closeTopLayerDialog(dialogRef.current)}
            >
              取消
            </button>
            <button type="submit" className="primary-btn">
              保存
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
