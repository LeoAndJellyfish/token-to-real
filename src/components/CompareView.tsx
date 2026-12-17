import {
  ArrowUpRight,
  Globe,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Square,
} from 'lucide-react';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { arithmeticEncode, type EncodeStepProgress } from '../core/arithmetic';
import { scheduleTask } from '../core/scheduler';
import {
  browserLlmModel,
  contextNgramModel,
  uniformModel,
  unigramModel,
} from '../models';
import type { LlmProgressState } from '../models/browserLlmModel';
import {
  buildCompareContestants,
  getFreshCompareEntry,
  orderLocalLlmQueue,
  type CompareCacheEntry,
  type CompareContestant,
} from '../models/compareRoster';
import { CustomApiModel, type CustomApiProfile } from '../models/customApiModel';
import type { EncodeResult, ProbabilityModel, StepRecord } from '../models/types';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { HatchBar, HatchPatternDefs } from './HatchBar';

interface CompareViewProps {
  text: string;
  onTextChange: (val: string) => void;
  llmState: LlmProgressState;
  llmUseMirror: boolean;
  onLlmUseMirrorChange: (val: boolean) => void;
  onSyncSelectedLlmRepo: (repoId: string) => void;
  customProfiles: CustomApiProfile[];
  onOpenCustomDialog: () => void;
  selectedKeys: string[];
  onSelectedKeysChange: (next: string[] | ((prev: string[]) => string[])) => void;
  customHfRepos: string[];
  onCustomHfReposChange: (next: string[] | ((prev: string[]) => string[])) => void;
  compareCache: Record<string, CompareCacheEntry>;
  onCacheResult: (entry: CompareCacheEntry) => void;
  onInspectResult: (contestant: CompareContestant, row: EncodeResult) => void;
}

type SortMode = 'compression' | 'group';

interface RowStatus {
  state: 'queued' | 'loading' | 'encoding' | 'error';
  stepCount?: number;
  consumedBytes?: number;
  totalBytes?: number;
  shannonBits?: number;
  latestLabel?: string;
  message?: string;
}

const COMPARE_PRESETS = [
  'successful shippath in the rest of the middle',
  'compression is intelligence',
  '压缩即智能',
  'Hello 世界',
  '床前明月光，疑是地上霜',
];

const sharedEncoder = new TextEncoder();

const BUILTIN_MODEL_MAP: Record<string, ProbabilityModel> = {
  'builtin:uniform': uniformModel,
  'builtin:unigram': unigramModel,
  'builtin:context-ngram': contextNgramModel,
};

function splitRealDisplay(decimal: string): { prefix: string; body: string } {
  return decimal.startsWith('0.')
    ? { prefix: '0.', body: decimal.slice(2) }
    : { prefix: '', body: decimal };
}

export function CompareView({
  text,
  onTextChange,
  llmState,
  llmUseMirror,
  onLlmUseMirrorChange,
  onSyncSelectedLlmRepo,
  customProfiles,
  onOpenCustomDialog,
  selectedKeys,
  onSelectedKeysChange,
  customHfRepos,
  onCustomHfReposChange,
  compareCache,
  onCacheResult,
  onInspectResult,
}: CompareViewProps) {
  const hatchId = useId();
  const addRepoInputId = useId();

  const [sortMode, setSortMode] = useState<SortMode>('compression');
  const [showAddHf, setShowAddHf] = useState(false);
  const [hfRepoDraft, setHfRepoDraft] = useState('');
  const [rowStatus, setRowStatus] = useState<Record<string, RowStatus>>({});
  const [isQueueRunning, setIsQueueRunning] = useState(false);

  const queueAbortRef = useRef<AbortController | null>(null);
  const queueOwnedLlmLoadRef = useRef(false);
  const llmAutoAbortRef = useRef<AbortController | null>(null);
  const immediateAutoLlmRef = useRef(false);
  const cancelledAutoLlmKeyRef = useRef<string | null>(null);
  const isQueueRunningRef = useRef(isQueueRunning);
  isQueueRunningRef.current = isQueueRunning;

  const bounded = text.slice(0, 200);
  const rawUtf8Bytes = useMemo(() => sharedEncoder.encode(bounded).length, [bounded]);
  const rawUtf8Bits = rawUtf8Bytes * 8;

  const contestants = useMemo(
    () => buildCompareContestants(customHfRepos, customProfiles),
    [customHfRepos, customProfiles],
  );

  const selectedContestants = useMemo(
    () => contestants.filter((c) => selectedKeys.includes(c.key)),
    [contestants, selectedKeys],
  );

  const builtinContestants = useMemo(
    () => contestants.filter((c) => c.kind === 'builtin'),
    [contestants],
  );
  const llmContestants = useMemo(
    () => contestants.filter((c) => c.kind === 'llm'),
    [contestants],
  );
  const customContestants = useMemo(
    () => contestants.filter((c) => c.kind === 'custom'),
    [contestants],
  );

  const updateRowStatus = useCallback(
    (key: string, next: RowStatus | null) => {
      setRowStatus((prev) => {
        if (next === null) {
          if (!(key in prev)) return prev;
          const copy = { ...prev };
          delete copy[key];
          return copy;
        }
        return { ...prev, [key]: next };
      });
    },
    [],
  );

  const createThrottledStepHandler = useCallback(
    (contestantKey: string, signal: AbortSignal) => {
      let lastEmitAt = 0;
      return (step: StepRecord, progress: EncodeStepProgress) => {
        if (signal.aborted) return;
        const now = performance.now();
        if (now - lastEmitAt < 40 && progress.consumedBytes < progress.totalBytes) {
          return;
        }
        lastEmitAt = now;
        updateRowStatus(contestantKey, {
          state: 'encoding',
          stepCount: progress.stepsCount,
          consumedBytes: progress.consumedBytes,
          totalBytes: progress.totalBytes,
          shannonBits: progress.totalShannonBits,
          latestLabel: step.symbolLabel,
        });
      };
    },
    [updateRowStatus],
  );

  // Abort background runs and cancel any queue-initiated model load on unmount
  useEffect(() => {
    return () => {
      llmAutoAbortRef.current?.abort();
      queueAbortRef.current?.abort();
      if (queueOwnedLlmLoadRef.current) {
        queueOwnedLlmLoadRef.current = false;
        void browserLlmModel.unloadModel();
      }
    };
  }, []);

  // Recompute synchronous built-in contestants whenever sample or selection changes
  useEffect(() => {
    const missingBuiltins = selectedContestants.filter(
      (c) =>
        c.kind === 'builtin' &&
        !getFreshCompareEntry(compareCache, bounded, c),
    );
    if (missingBuiltins.length === 0) return;

    const controller = new AbortController();
    scheduleTask(
      () =>
        Promise.all(
          missingBuiltins.map(async (c) => {
            const model = BUILTIN_MODEL_MAP[c.key];
            const res = await arithmeticEncode(model, bounded, {
              signal: controller.signal,
            });
            return { contestant: c, result: res };
          }),
        ),
      'user-visible',
      controller.signal,
    )
      .then((list) => {
        if (controller.signal.aborted) return;
        for (const item of list) {
          onCacheResult({
            contestantKey: item.contestant.key,
            sampleText: bounded,
            configSignature: item.contestant.configSignature,
            result: item.result,
          });
        }
      })
      .catch(() => {
        // aborted
      });

    return () => {
      controller.abort();
    };
  }, [bounded, selectedContestants, compareCache, onCacheResult]);

  // Clear stale row statuses on sample text change if not currently inside batch queue
  useEffect(() => {
    if (!isQueueRunningRef.current) {
      setRowStatus({});
    }
  }, [bounded]);

  // Auto-run ONLY the currently loaded local LLM if selected and uncached (zero surprise downloads)
  const loadedRepoId = llmState.status === 'ready' ? llmState.loadedModelId : null;
  const loadedContestant = useMemo(
    () =>
      loadedRepoId
        ? selectedContestants.find((c) => c.kind === 'llm' && c.repoId === loadedRepoId)
        : undefined,
    [loadedRepoId, selectedContestants],
  );
  const loadedFreshResult = loadedContestant
    ? getFreshCompareEntry(compareCache, bounded, loadedContestant)
    : null;
  const loadedKey = loadedContestant?.key ?? null;
  const loadedConfigSig = loadedContestant?.configSignature ?? null;
  const hasLoadedFreshResult = Boolean(loadedFreshResult);

  useEffect(() => {
    if (!loadedKey || !loadedConfigSig || isQueueRunning || hasLoadedFreshResult) return;
    const cancelToken = `${loadedKey}::${loadedConfigSig}::${bounded}`;
    if (cancelledAutoLlmKeyRef.current === cancelToken) return;

    const delay = immediateAutoLlmRef.current ? 0 : 200;
    immediateAutoLlmRef.current = false;
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      llmAutoAbortRef.current?.abort();
      llmAutoAbortRef.current = controller;
      updateRowStatus(loadedKey, { state: 'encoding', stepCount: 0 });

      void arithmeticEncode(browserLlmModel, bounded, {
        signal: controller.signal,
        onStep: createThrottledStepHandler(loadedKey, controller.signal),
      })
        .then((res) => {
          if (controller.signal.aborted || llmAutoAbortRef.current !== controller) return;
          onCacheResult({
            contestantKey: loadedKey,
            sampleText: bounded,
            configSignature: loadedConfigSig,
            result: res,
          });
          updateRowStatus(loadedKey, null);
        })
        .catch((err) => {
          if (controller.signal.aborted || (err as Error)?.name === 'AbortError') {
            if (llmAutoAbortRef.current === controller) {
              updateRowStatus(loadedKey, null);
            }
            return;
          }
          cancelledAutoLlmKeyRef.current = cancelToken;
          if (llmAutoAbortRef.current === controller) {
            updateRowStatus(loadedKey, {
              state: 'error',
              message: err instanceof Error ? err.message : String(err),
            });
          }
        })
        .finally(() => {
          if (llmAutoAbortRef.current === controller) {
            llmAutoAbortRef.current = null;
          }
        });
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    bounded,
    loadedKey,
    loadedConfigSig,
    hasLoadedFreshResult,
    isQueueRunning,
    onCacheResult,
    updateRowStatus,
    createThrottledStepHandler,
  ]);

  const runBatchTargets = useCallback(
    async (targets: CompareContestant[]) => {
      if (targets.length === 0) return;

      llmAutoAbortRef.current?.abort();
      llmAutoAbortRef.current = null;
      queueAbortRef.current?.abort();

      const controller = new AbortController();
      queueAbortRef.current = controller;
      setIsQueueRunning(true);

      const customTargets = targets.filter((c) => c.kind === 'custom' && c.profile);
      const llmTargets = orderLocalLlmQueue(
        targets.filter((c) => c.kind === 'llm' && c.repoId),
        browserLlmModel.getState().loadedModelId,
      );

      for (const c of customTargets) {
        updateRowStatus(c.key, { state: 'encoding', stepCount: 0 });
      }
      for (const c of llmTargets) {
        updateRowStatus(c.key, { state: 'queued' });
      }

      const customPromise = Promise.all(
        customTargets.map(async (c) => {
          if (controller.signal.aborted || !c.profile) return;
          const isolatedApi = new CustomApiModel(c.profile);
          isolatedApi.setAbortSignal(controller.signal);
          try {
            const res = await arithmeticEncode(isolatedApi, bounded, {
              signal: controller.signal,
              onStep: createThrottledStepHandler(c.key, controller.signal),
            });
            if (controller.signal.aborted) return;
            onCacheResult({
              contestantKey: c.key,
              sampleText: bounded,
              configSignature: c.configSignature,
              result: res,
            });
            updateRowStatus(c.key, null);
          } catch (err) {
            if (controller.signal.aborted || (err as Error)?.name === 'AbortError') {
              if (queueAbortRef.current === controller) {
                updateRowStatus(c.key, null);
              }
              return;
            }
            updateRowStatus(c.key, {
              state: 'error',
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }),
      );

      const llmPromise = (async () => {
        for (const c of llmTargets) {
          if (controller.signal.aborted || !c.repoId) break;
          try {
            if (browserLlmModel.getState().loadedModelId !== c.repoId) {
              updateRowStatus(c.key, { state: 'loading' });
              queueOwnedLlmLoadRef.current = true;
              await browserLlmModel.loadModel(c.repoId, llmUseMirror);
              queueOwnedLlmLoadRef.current = false;
              if (controller.signal.aborted) break;
              onSyncSelectedLlmRepo(c.repoId);
            }

            updateRowStatus(c.key, { state: 'encoding', stepCount: 0 });
            const res = await arithmeticEncode(browserLlmModel, bounded, {
              signal: controller.signal,
              onStep: createThrottledStepHandler(c.key, controller.signal),
            });

            if (controller.signal.aborted) break;
            onCacheResult({
              contestantKey: c.key,
              sampleText: bounded,
              configSignature: c.configSignature,
              result: res,
            });
            updateRowStatus(c.key, null);
          } catch (err) {
            queueOwnedLlmLoadRef.current = false;
            if (controller.signal.aborted || (err as Error)?.name === 'AbortError') {
              if (queueAbortRef.current === controller) {
                updateRowStatus(c.key, null);
              }
              break;
            }
            updateRowStatus(c.key, {
              state: 'error',
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }
      })();

      try {
        await Promise.all([customPromise, llmPromise]);
      } finally {
        queueOwnedLlmLoadRef.current = false;
        if (queueAbortRef.current === controller) {
          queueAbortRef.current = null;
          setIsQueueRunning(false);
        }
        setRowStatus((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const [k, v] of Object.entries(next)) {
            if (v.state === 'queued') {
              delete next[k];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    },
    [
      bounded,
      llmUseMirror,
      onCacheResult,
      onSyncSelectedLlmRepo,
      updateRowStatus,
      createThrottledStepHandler,
    ],
  );

  const handleStopQueue = () => {
    if (loadedContestant) {
      cancelledAutoLlmKeyRef.current = `${loadedContestant.key}::${loadedContestant.configSignature}::${bounded}`;
    }
    llmAutoAbortRef.current?.abort();
    llmAutoAbortRef.current = null;
    queueAbortRef.current?.abort();
    queueAbortRef.current = null;
    if (queueOwnedLlmLoadRef.current) {
      queueOwnedLlmLoadRef.current = false;
      void browserLlmModel.unloadModel();
    }
    setIsQueueRunning(false);
  };

  const handleToggleKey = (key: string) => {
    onSelectedKeysChange((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleAddHfRepo = () => {
    const cleaned = hfRepoDraft.trim();
    if (!cleaned) return;
    onCustomHfReposChange((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]));
    const newKey = `llm:${cleaned}`;
    onSelectedKeysChange((prev) => (prev.includes(newKey) ? prev : [...prev, newKey]));
    setHfRepoDraft('');
    setShowAddHf(false);
  };

  // Pending & runnable async selections
  const pendingAsyncContestants = useMemo(
    () =>
      selectedContestants.filter(
        (c) =>
          c.kind !== 'builtin' &&
          c.isConfigured &&
          !getFreshCompareEntry(compareCache, bounded, c),
      ),
    [selectedContestants, compareCache, bounded],
  );

  const runnableAsyncContestants = useMemo(
    () => selectedContestants.filter((c) => c.kind !== 'builtin' && c.isConfigured),
    [selectedContestants],
  );

  // Build rows with fresh cache lookup and compression rank
  const evaluatedRows = useMemo(() => {
    return selectedContestants.map((c, idx) => ({
      contestant: c,
      rosterOrder: idx,
      result: getFreshCompareEntry(compareCache, bounded, c),
      status: rowStatus[c.key] ?? null,
    }));
  }, [selectedContestants, compareCache, bounded, rowStatus]);

  const completedSorted = useMemo(
    () =>
      evaluatedRows
        .filter((r) => r.result !== null)
        .sort(
          (a, b) =>
            a.result!.shortestBinaryBits - b.result!.shortestBinaryBits ||
            a.rosterOrder - b.rosterOrder,
        ),
    [evaluatedRows],
  );

  const rankByKey = useMemo(() => {
    const map = new Map<string, number>();
    completedSorted.forEach((r, idx) => {
      map.set(r.contestant.key, idx + 1);
    });
    return map;
  }, [completedSorted]);

  const displayRows = useMemo(() => {
    if (sortMode === 'group') return evaluatedRows;
    const statusPriority = (row: (typeof evaluatedRows)[number]) => {
      if (row.result) return 0;
      if (row.status?.state === 'loading' || row.status?.state === 'encoding') return 1;
      if (row.status?.state === 'queued') return 2;
      if (row.status?.state === 'error') return 3;
      return 4;
    };
    return [...evaluatedRows].sort((a, b) => {
      const pa = statusPriority(a);
      const pb = statusPriority(b);
      if (pa !== pb) return pa - pb;
      if (a.result && b.result) {
        return (
          a.result.shortestBinaryBits - b.result.shortestBinaryBits ||
          a.rosterOrder - b.rosterOrder
        );
      }
      return a.rosterOrder - b.rosterOrder;
    });
  }, [evaluatedRows, sortMode]);

  const kpiRows = useMemo(() => {
    const source = sortMode === 'compression' ? completedSorted : evaluatedRows.filter((r) => r.result);
    return source.slice(0, 4);
  }, [sortMode, completedSorted, evaluatedRows]);

  const bestBits =
    completedSorted.length > 0 ? completedSorted[0].result!.shortestBinaryBits : 0;

  const scaleMaxBits = Math.max(
    1,
    rawUtf8Bits,
    ...completedSorted.map((r) => r.result!.shortestBinaryBits),
  );
  const baselineRatio = rawUtf8Bits > 0 ? rawUtf8Bits / scaleMaxBits : undefined;

  const anyRunning =
    isQueueRunning ||
    Object.values(rowStatus).some((s) => s.state === 'loading' || s.state === 'encoding');

  return (
    <div className="panel-enter" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <HatchPatternDefs id={hatchId} />

      {/* 01 Sample Input */}
      <section className="compare-section" aria-label="对比样本输入">
        <div className="eyebrow-row">
          <span className="eyebrow-title">
            <span className="editorial-index" aria-hidden="true">01</span>
            样本
          </span>
          <span className="tabular-nums">
            UTF-8 {rawUtf8Bytes} B · {rawUtf8Bits} bits
          </span>
        </div>

        <label htmlFor="compare-text-input" className="sr-only">
          输入对比文本
        </label>
        <AutoGrowTextarea
          id="compare-text-input"
          className="editorial-input"
          value={text}
          onChange={(e) => {
            cancelledAutoLlmKeyRef.current = null;
            onTextChange(e.target.value);
          }}
          placeholder="输入任意单词、中文诗词或句段，对比各模型压缩率"
        />

        <div className="inline-links-row">
          {COMPARE_PRESETS.map((sample) => (
            <button
              key={sample}
              type="button"
              className={`text-link-btn${text === sample ? ' active' : ''}`}
              onClick={() => {
                if (anyRunning) handleStopQueue();
                immediateAutoLlmRef.current = true;
                cancelledAutoLlmKeyRef.current = null;
                onTextChange(sample);
              }}
            >
              {sample}
            </button>
          ))}
        </div>
      </section>

      {/* 02 Contestant Roster */}
      <section className="roster-section" aria-label="参赛模型选择">
        <div className="eyebrow-row">
          <span className="eyebrow-title">
            <span className="editorial-index" aria-hidden="true">02</span>
            参赛模型
          </span>
          <span className="tabular-nums">
            已选 {selectedContestants.length} · 完成 {completedSorted.length}
          </span>
        </div>

        <div className="roster-group">
          <span className="roster-group-label">基线</span>
          <div className="roster-chips" role="group" aria-label="内置基线模型">
            {builtinContestants.map((c) => {
              const active = selectedKeys.includes(c.key);
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={active}
                  className={`roster-chip${active ? ' active' : ''}`}
                  onClick={() => handleToggleKey(c.key)}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="roster-group">
          <span className="roster-group-label">本地 LLM</span>
          <div className="roster-chips" role="group" aria-label="浏览器本地 LLM">
            {llmContestants.map((c) => {
              const active = selectedKeys.includes(c.key);
              const isLoaded = llmState.status === 'ready' && llmState.loadedModelId === c.repoId;
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={active}
                  className={`roster-chip${active ? ' active' : ''}`}
                  onClick={() => handleToggleKey(c.key)}
                >
                  {isLoaded && <span className="status-dot ready" aria-hidden="true" />}
                  <span>{c.label}</span>
                  {c.metaNote && <span className="chip-meta">{c.metaNote}</span>}
                </button>
              );
            })}

            <button
              type="button"
              className="text-link-btn"
              onClick={() => setShowAddHf((v) => !v)}
            >
              <Plus size={12} strokeWidth={1.5} aria-hidden="true" style={{ verticalAlign: '-1px', marginRight: 2 }} />
              HF
            </button>

            {showAddHf && (
              <div className="roster-inline-add">
                <label htmlFor={addRepoInputId} className="sr-only">
                  Hugging Face 仓库 ID
                </label>
                <input
                  id={addRepoInputId}
                  type="text"
                  className="field-input mono"
                  style={{ padding: '4px 8px', fontSize: '12px', minWidth: '210px' }}
                  placeholder="onnx-community/Qwen2.5-0.5B-Instruct"
                  value={hfRepoDraft}
                  onChange={(e) => setHfRepoDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddHfRepo();
                    }
                  }}
                />
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ padding: '4px 10px', fontSize: '12px' }}
                  disabled={!hfRepoDraft.trim()}
                  onClick={handleAddHfRepo}
                >
                  添加
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="roster-group">
          <span className="roster-group-label">自定义服务</span>
          <div className="roster-chips" role="group" aria-label="自定义模型服务配置">
            {customContestants.map((c) => {
              const active = selectedKeys.includes(c.key);
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={active}
                  className={`roster-chip${active ? ' active' : ''}`}
                  onClick={() => handleToggleKey(c.key)}
                >
                  {c.isConfigured && <span className="status-dot ready" aria-hidden="true" />}
                  <span>{c.label}</span>
                  {c.metaNote && <span className="chip-meta">{c.metaNote}</span>}
                </button>
              );
            })}

            <button
              type="button"
              className="text-link-btn"
              onClick={onOpenCustomDialog}
            >
              <Settings2 size={12} strokeWidth={1.5} aria-hidden="true" style={{ verticalAlign: '-1px', marginRight: 4 }} />
              配置服务
            </button>
          </div>
        </div>

        <div className="roster-toolbar">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div className="light-switch" role="group" aria-label="排序方式">
              <button
                type="button"
                aria-pressed={sortMode === 'compression'}
                className={`light-switch-btn${sortMode === 'compression' ? ' active' : ''}`}
                onClick={() => setSortMode('compression')}
              >
                按压缩率
              </button>
              <button
                type="button"
                aria-pressed={sortMode === 'group'}
                className={`light-switch-btn${sortMode === 'group' ? ' active' : ''}`}
                onClick={() => setSortMode('group')}
              >
                按分组
              </button>
            </div>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                color: 'var(--ink-secondary)',
                cursor: isQueueRunning ? 'not-allowed' : 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={llmUseMirror}
                onChange={(e) => onLlmUseMirrorChange(e.target.checked)}
                disabled={isQueueRunning}
              />
              <Globe size={13} strokeWidth={1.5} aria-hidden="true" />
              hf-mirror
            </label>
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {anyRunning ? (
              <button type="button" className="secondary-btn" onClick={handleStopQueue}>
                <Square size={13} strokeWidth={1.5} aria-hidden="true" />
                停止队列
              </button>
            ) : pendingAsyncContestants.length > 0 ? (
              <button
                type="button"
                className="primary-btn"
                onClick={() => void runBatchTargets(pendingAsyncContestants)}
              >
                <Play size={13} strokeWidth={1.5} aria-hidden="true" />
                开始对比 ({pendingAsyncContestants.length})
              </button>
            ) : runnableAsyncContestants.length > 0 ? (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => void runBatchTargets(runnableAsyncContestants)}
              >
                <RefreshCw size={13} strokeWidth={1.5} aria-hidden="true" />
                重测异步模型
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* Top-4 KPI Summary */}
      {kpiRows.length > 0 && (
        <section className="compare-kpi-grid" aria-label="模型压缩比排行摘要">
          {kpiRows.map(({ contestant, result }) => {
            if (!result) return null;
            const rank = rankByKey.get(contestant.key) ?? 1;
            const isBest = result.shortestBinaryBits === bestBits;
            const isOver = rawUtf8Bits > 0 && result.compressionRatio > 1;
            const bpb =
              rawUtf8Bytes > 0
                ? (result.shortestBinaryBits / rawUtf8Bytes).toFixed(2)
                : '—';
            const deltaPct = (1 - result.compressionRatio) * 100;
            const deltaLabel =
              rawUtf8Bits > 0
                ? deltaPct >= 0
                  ? `省 ${deltaPct.toFixed(1)}%`
                  : `膨 ${Math.abs(deltaPct).toFixed(1)}%`
                : '—';

            return (
              <div key={contestant.key} className="compare-kpi-item">
                <span className="editorial-index" aria-hidden="true">
                  {String(rank).padStart(2, '0')}
                </span>
                <span style={{ fontSize: '13px', color: 'var(--ink-secondary)' }}>
                  {contestant.label}
                </span>
                <span
                  className="compare-kpi-num"
                  style={
                    isOver
                      ? { color: 'var(--danger)' }
                      : isBest
                        ? { color: 'var(--forest)' }
                        : { color: 'var(--ink-tertiary)' }
                  }
                >
                  {rawUtf8Bits > 0 ? `${(result.compressionRatio * 100).toFixed(1)}%` : '—'}
                </span>
                <span className="mono" style={{ fontSize: '12px', color: 'var(--ink-tertiary)' }}>
                  {result.shortestBinaryBits} b · {bpb} b/B · {deltaLabel}
                </span>
              </div>
            );
          })}
        </section>
      )}

      {/* Comparison Leaderboard Table */}
      <section style={{ paddingTop: '12px' }} aria-label="模型压缩率对比表">
        {displayRows.length === 0 ? (
          <div style={{ padding: '24px 0', fontSize: '13px', color: 'var(--ink-tertiary)' }}>
            请在上方至少选择一个参赛模型。
          </div>
        ) : (
          <div className="compare-table-wrap">
            <table className="compare-table">
              <thead>
                <tr>
                  <th style={{ width: '48px' }}>排名</th>
                  <th>模型</th>
                  <th className="num">步数</th>
                  <th className="num">信息熵</th>
                  <th>编码长度 / {rawUtf8Bits} bits</th>
                  <th className="num">b/B</th>
                  <th className="num">压缩率</th>
                  <th>实数</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map(({ contestant, result, status }) => {
                  const rank = rankByKey.get(contestant.key);
                  const isBest =
                    result !== null && result.shortestBinaryBits === bestBits;
                  const isOver =
                    result !== null && rawUtf8Bits > 0 && result.compressionRatio > 1;
                  const canSingleRun =
                    contestant.kind !== 'builtin' &&
                    contestant.isConfigured &&
                    !anyRunning &&
                    status?.state !== 'loading' &&
                    status?.state !== 'encoding';

                  if (result && status?.state !== 'loading' && status?.state !== 'encoding') {
                    const split = splitRealDisplay(result.shortestDecimal);
                    const bpb =
                      rawUtf8Bytes > 0
                        ? (result.shortestBinaryBits / rawUtf8Bytes).toFixed(2)
                        : '—';

                    return (
                      <tr key={contestant.key}>
                        <td>
                          <span className="rank-num">
                            {rank ? String(rank).padStart(2, '0') : '—'}
                          </span>
                        </td>
                        <td style={{ fontWeight: 500, color: 'var(--ink)' }}>
                          {contestant.label}
                        </td>
                        <td className="num">{result.steps.length}</td>
                        <td className="num">{result.totalShannonBits.toFixed(1)} b</td>
                        <td>
                          <div className="compare-inline-bar">
                            <div style={{ flex: 1, minWidth: 80 }}>
                              <HatchBar
                                ratio={result.shortestBinaryBits / scaleMaxBits}
                                patternId={hatchId}
                                baselineRatio={baselineRatio}
                                tone={isOver ? 'over' : isBest ? 'accent' : 'default'}
                              />
                            </div>
                            <span
                              className="mono"
                              style={{
                                fontSize: '12.5px',
                                color: isOver
                                  ? 'var(--danger)'
                                  : isBest
                                    ? 'var(--ink)'
                                    : 'var(--ink-secondary)',
                                fontWeight: isBest ? 600 : 400,
                                minWidth: '52px',
                                textAlign: 'right',
                              }}
                            >
                              {result.shortestBinaryBits} b
                            </span>
                          </div>
                        </td>
                        <td className="num">{bpb}</td>
                        <td
                          className={`num${isOver ? ' ratio-over' : isBest ? ' ratio-best' : ''}`}
                        >
                          {rawUtf8Bits > 0
                            ? `${(result.compressionRatio * 100).toFixed(1)}%`
                            : '—'}
                        </td>
                        <td
                          className="mono"
                          style={{
                            maxWidth: '210px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            color: 'var(--ink)',
                          }}
                        >
                          {split.prefix && <span className="real-zero">{split.prefix}</span>}
                          <span>{split.body}</span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="row-actions">
                            {contestant.kind !== 'builtin' && (
                              <button
                                type="button"
                                className="icon-btn"
                                disabled={!canSingleRun}
                                aria-label={`重测 ${contestant.label}`}
                                title={`重测 ${contestant.label}`}
                                onClick={() => void runBatchTargets([contestant])}
                              >
                                <Play size={13} strokeWidth={1.5} aria-hidden="true" />
                              </button>
                            )}
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`查看 ${contestant.label} 数轴`}
                              title={`查看 ${contestant.label} 数轴`}
                              onClick={() => onInspectResult(contestant, result)}
                            >
                              <ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  // Pending / Queued / Loading / Encoding / Error / Unconfigured Row
                  const loadingPercent =
                    llmState.loadingModelId === contestant.repoId
                      ? llmState.progressPercent
                      : 0;

                  return (
                    <tr key={contestant.key}>
                      <td>
                        <span className="rank-num" style={{ color: 'var(--ink-tertiary)' }}>
                          —
                        </span>
                      </td>
                      <td style={{ fontWeight: 500, color: 'var(--ink)' }}>
                        {contestant.label}
                      </td>
                      <td colSpan={6} className="compare-pending-cell">
                        {!contestant.isConfigured ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                            <span>未配置服务地址与模型名</span>
                            <button
                              type="button"
                              className="text-link-btn active"
                              onClick={onOpenCustomDialog}
                            >
                              配置
                            </button>
                          </span>
                        ) : status?.state === 'loading' ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <Loader2 size={13} strokeWidth={1.5} className="icon-spin" aria-hidden="true" />
                            正在加载模型 ({loadingPercent}%)…
                          </span>
                        ) : status?.state === 'encoding' ? (
                          <div className="compare-stream-wrap tabular-nums">
                            <div className="compare-mini-track" aria-hidden="true">
                              <div
                                className="progress-fill"
                                style={
                                  {
                                    '--progress-ratio':
                                      (status.totalBytes ?? rawUtf8Bytes) > 0
                                        ? Math.min(
                                            1,
                                            (status.consumedBytes ?? 0) /
                                              (status.totalBytes ?? rawUtf8Bytes),
                                          )
                                        : 0.2,
                                  } as CSSProperties
                                }
                              />
                            </div>
                            <Loader2 size={13} strokeWidth={1.5} className="icon-spin" aria-hidden="true" />
                            <span>
                              第 {status.stepCount ?? 0} 步 · {status.consumedBytes ?? 0}/
                              {status.totalBytes ?? rawUtf8Bytes} B
                            </span>
                            {status.shannonBits !== undefined && (
                              <span>· 熵 {status.shannonBits.toFixed(1)} b</span>
                            )}
                            {status.latestLabel && (
                              <span className="mono" style={{ color: 'var(--ink)' }}>
                                {status.latestLabel}
                              </span>
                            )}
                          </div>
                        ) : status?.state === 'queued' ? (
                          <span>排队等待…</span>
                        ) : status?.state === 'error' ? (
                          <span className="row-error-text">{status.message}</span>
                        ) : (
                          <span>待评测</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row-actions">
                          {contestant.kind !== 'builtin' && contestant.isConfigured && (
                            <button
                              type="button"
                              className="icon-btn"
                              disabled={!canSingleRun}
                              aria-label={`运行 ${contestant.label}`}
                              title={`运行 ${contestant.label}`}
                              onClick={() => void runBatchTargets([contestant])}
                            >
                              <Play size={13} strokeWidth={1.5} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
