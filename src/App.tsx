import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { EncodePanel } from './components/EncodePanel';
import { HeaderBar, type AppMode } from './components/HeaderBar';
import { NumberLineStage } from './components/NumberLineStage';
import { ResultInspector } from './components/ResultInspector';
import {
  arithmeticDecode,
  arithmeticEncode,
  bigIntRatioToNumber,
  computeStreamingRealPreview,
  parseRealNumber,
  type DecodeStepProgress,
  type EncodeStepProgress,
} from './core/arithmetic';
import { scheduleTask } from './core/scheduler';
import type { Utf8GrammarState } from './core/utf8Grammar';
import {
  browserLlmModel,
  customApiModel,
  MODEL_REGISTRY,
} from './models';
import {
  BROWSER_LLM_PRESETS,
  getLlmShortLabel,
  type LlmProgressState,
} from './models/browserLlmModel';
import {
  DEFAULT_COMPARE_SELECTED_KEYS,
  makeCompareCacheKey,
  type CompareCacheEntry,
  type CompareContestant,
} from './models/compareRoster';
import {
  createCustomApiProfile,
  getCustomProfileSignature,
  loadStoredCustomApiProfiles,
  saveCustomApiProfiles,
  type CustomApiProfile,
} from './models/customApiModel';
import type {
  DecodeResult,
  EncodeResult,
  LiveDecodeStream,
  LiveEncodeStream,
  LiveInspectorMeta,
  ModelId,
  ProbabilityModel,
  Rational,
  StepRecord,
} from './models/types';

const DecodePanel = lazy(() =>
  import('./components/DecodePanel').then((m) => ({ default: m.DecodePanel })),
);
const CompareView = lazy(() =>
  import('./components/CompareView').then((m) => ({ default: m.CompareView })),
);
const CustomServiceDialog = lazy(() =>
  import('./components/CustomServiceDialog').then((m) => ({
    default: m.CustomServiceDialog,
  })),
);
const HelpDialog = lazy(() =>
  import('./components/HelpDialog').then((m) => ({
    default: m.HelpDialog,
  })),
);

interface EncodeEntry {
  signature: string;
  result: EncodeResult;
}

interface DecodeEntry {
  signature: string;
  result: DecodeResult;
}

interface InspectedSnapshot {
  text: string;
  modelId: ModelId;
  variant: string;
  result: EncodeResult;
}

export function App() {
  const [mode, setMode] = useState<AppMode>('encode');
  const [activeModelId, setActiveModelId] = useState<ModelId>('context-ngram');

  // Encode state
  const [encodeText, setEncodeText] = useState<string>('successful');
  const [encodeEntry, setEncodeEntry] = useState<EncodeEntry | null>(null);
  const [encodeError, setEncodeError] = useState<string | null>(null);
  const [encodeActiveStep, setEncodeActiveStep] = useState<number>(0);
  const [inspectedSnapshot, setInspectedSnapshot] = useState<InspectedSnapshot | null>(null);

  // Decode state
  const [decodeRawInput, setDecodeRawInput] = useState<string>('0.141592653589793238');
  const [decodeBase, setDecodeBase] = useState<10 | 2>(10);
  const [decodeMaxSteps, setDecodeMaxSteps] = useState<number>(32);
  const [decodeEntry, setDecodeEntry] = useState<DecodeEntry | null>(null);
  const [decodeParseError, setDecodeParseError] = useState<string | null>(null);
  const [decodeRunError, setDecodeRunError] = useState<string | null>(null);
  const [decodeActiveStep, setDecodeActiveStep] = useState<number>(0);
  const [isScrubbingDecode, setIsScrubbingDecode] = useState<boolean>(false);

  // Compare shared state (persists across tab switches & replay jumps)
  const [compareText, setCompareText] = useState<string>(
    'successful shippath in the rest of the middle',
  );
  const [compareSelectedKeys, setCompareSelectedKeys] = useState<string[]>(
    DEFAULT_COMPARE_SELECTED_KEYS,
  );
  const [compareCustomHfRepos, setCompareCustomHfRepos] = useState<string[]>([]);
  const [compareCache, setCompareCache] = useState<Record<string, CompareCacheEntry>>({});

  // Lifted local LLM selector & progress state
  const [selectedLlmPreset, setSelectedLlmPreset] = useState<string>(
    BROWSER_LLM_PRESETS[0].id,
  );
  const [customLlmRepo, setCustomLlmRepo] = useState<string>('');
  const [llmUseMirror, setLlmUseMirror] = useState<boolean>(false);
  const [llmState, setLlmState] = useState<LlmProgressState>(() =>
    browserLlmModel.getState(),
  );

  // Multi-profile custom API configs
  const [initialProfileBundle] = useState(() => loadStoredCustomApiProfiles());
  const [customProfiles, setCustomProfiles] = useState<CustomApiProfile[]>(
    initialProfileBundle.profiles,
  );
  const [activeCustomProfileId, setActiveCustomProfileId] = useState<string>(
    initialProfileBundle.activeId,
  );
  const [customDialogOpen, setCustomDialogOpen] = useState<boolean>(false);
  const [hasMountedDialog, setHasMountedDialog] = useState<boolean>(false);
  const [helpDialogOpen, setHelpDialogOpen] = useState<boolean>(false);
  const [hasMountedHelpDialog, setHasMountedHelpDialog] = useState<boolean>(false);

  // Async model execution refs & live streams
  const [isRunningAsync, setIsRunningAsync] = useState<boolean>(false);
  const [streamingEncode, setStreamingEncode] = useState<LiveEncodeStream | null>(null);
  const [streamingDecode, setStreamingDecode] = useState<LiveDecodeStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeRunSigRef = useRef<string | null>(null);
  const immediateAutoRunRef = useRef<boolean>(false);
  const userCancelledEncodeSigRef = useRef<string | null>(null);
  const userCancelledDecodeSigRef = useRef<string | null>(null);

  useEffect(() => {
    return browserLlmModel.subscribe(setLlmState);
  }, []);

  const activeCustomProfile =
    customProfiles.find((p) => p.id === activeCustomProfileId) ??
    customProfiles[0] ??
    createCustomApiProfile('ollama');

  useEffect(() => {
    customApiModel.setProfile(activeCustomProfile);
  }, [activeCustomProfile]);

  // Automatically include newly loaded local LLM in compare roster
  useEffect(() => {
    if (llmState.status !== 'ready' || !llmState.loadedModelId) return;
    const loadedId = llmState.loadedModelId;
    if (!BROWSER_LLM_PRESETS.some((p) => p.id === loadedId)) {
      setCompareCustomHfRepos((prev) => (prev.includes(loadedId) ? prev : [...prev, loadedId]));
    }
    const key = `llm:${loadedId}`;
    setCompareSelectedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, [llmState.status, llmState.loadedModelId]);

  const activeModel = MODEL_REGISTRY[activeModelId];

  const effectiveLlmRepo =
    selectedLlmPreset === '__custom__' ? customLlmRepo.trim() : selectedLlmPreset;
  const isLlmModelMatched =
    llmState.status === 'ready' && llmState.loadedModelId === effectiveLlmRepo;
  const hasPendingLlmSwitch =
    llmState.status === 'ready' && llmState.loadedModelId !== effectiveLlmRepo;

  const customSignature = getCustomProfileSignature(activeCustomProfile);

  const activeModelVariant =
    activeModelId === 'browser-llm'
      ? llmState.loadedModelId ?? ''
      : activeModelId === 'custom-api'
        ? customSignature
        : activeModelId;

  const selectedEncodeVariant =
    activeModelId === 'browser-llm'
      ? effectiveLlmRepo
      : activeModelId === 'custom-api'
        ? customSignature
        : activeModelId;

  const expectedEncodeSig = `${activeModelId}::${activeModelVariant}::${encodeText}`;
  const expectedDecodeSig = `${activeModelId}::${activeModelVariant}::${decodeBase}::${decodeMaxSteps}::${decodeRawInput.trim()}`;

  const handleCancelAsync = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    activeRunSigRef.current = null;
    setIsRunningAsync(false);
    setStreamingEncode(null);
    setStreamingDecode(null);
  }, []);

  const syncSelectedLlmRepo = useCallback((repoId: string) => {
    if (BROWSER_LLM_PRESETS.some((p) => p.id === repoId)) {
      setSelectedLlmPreset(repoId);
    } else {
      setSelectedLlmPreset('__custom__');
      setCustomLlmRepo(repoId);
    }
  }, []);

  const runAsyncEncodeWithController = useCallback(
    async (
      controller: AbortController,
      targetModel: ProbabilityModel,
      targetText: string,
      targetSig: string,
    ) => {
      abortRef.current = controller;
      activeRunSigRef.current = targetSig;
      setIsRunningAsync(true);
      setStreamingEncode(null);
      setEncodeError(null);

      if (targetModel.id === 'custom-api') {
        customApiModel.setAbortSignal(controller.signal);
      }

      const liveSteps: StepRecord[] = [];
      let latestProgress: EncodeStepProgress | null = null;
      let rafId: number | null = null;
      let lastFlushAt = 0;

      const flushStream = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (controller.signal.aborted || !latestProgress) return;
        lastFlushAt = performance.now();
        const { L, H, D } = latestProgress.intervalAfter;
        const preview = computeStreamingRealPreview(L, H, D);
        const snapshotSteps = liveSteps.slice();
        setStreamingEncode({
          modelName: targetModel.name,
          steps: snapshotSteps,
          consumedBytes: latestProgress.consumedBytes,
          totalBytes: latestProgress.totalBytes,
          totalShannonBits: latestProgress.totalShannonBits,
          intervalAfter: latestProgress.intervalAfter,
          preview,
          elapsedMs: latestProgress.elapsedMs,
        });
        setEncodeActiveStep(Math.max(0, snapshotSteps.length - 1));
      };

      try {
        const res = await arithmeticEncode(targetModel, targetText, {
          signal: controller.signal,
          onStep: (step, progress) => {
            liveSteps.push(step);
            latestProgress = progress;
            if (performance.now() - lastFlushAt >= 32) {
              flushStream();
            } else if (rafId === null) {
              rafId = window.requestAnimationFrame(flushStream);
            }
          },
        });
        if (controller.signal.aborted) return;
        setEncodeEntry({ signature: targetSig, result: res });
        setInspectedSnapshot(null);
        setEncodeActiveStep(Math.max(0, res.steps.length - 1));
      } catch (err) {
        if (!controller.signal.aborted && (err as Error)?.name !== 'AbortError') {
          setEncodeError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (abortRef.current === controller) {
          setStreamingEncode(null);
          abortRef.current = null;
          activeRunSigRef.current = null;
          setIsRunningAsync(false);
        }
      }
    },
    [],
  );

  const runAsyncDecodeWithController = useCallback(
    async (
      controller: AbortController,
      targetModel: ProbabilityModel,
      targetRational: Rational,
      targetMaxSteps: number,
      targetSig: string,
    ) => {
      abortRef.current = controller;
      activeRunSigRef.current = targetSig;
      setIsRunningAsync(true);
      setStreamingDecode(null);
      setDecodeRunError(null);

      if (targetModel.id === 'custom-api') {
        customApiModel.setAbortSignal(controller.signal);
      }

      const liveSteps: StepRecord[] = [];
      let latestProgress: DecodeStepProgress | null = null;
      let rafId: number | null = null;
      let lastFlushAt = 0;

      const flushStream = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (controller.signal.aborted || !latestProgress) return;
        lastFlushAt = performance.now();
        const snapshotSteps = liveSteps.slice();
        setStreamingDecode({
          modelName: targetModel.name,
          steps: snapshotSteps,
          maxSteps: latestProgress.maxSteps,
          decodedText: latestProgress.decodedText,
          intervalAfter: latestProgress.intervalAfter,
          elapsedMs: latestProgress.elapsedMs,
        });
        setDecodeActiveStep(Math.max(0, snapshotSteps.length - 1));
      };

      try {
        const res = await arithmeticDecode(targetModel, targetRational, {
          maxSteps: targetMaxSteps,
          signal: controller.signal,
          onStep: (step, progress) => {
            liveSteps.push(step);
            latestProgress = progress;
            if (performance.now() - lastFlushAt >= 32) {
              flushStream();
            } else if (rafId === null) {
              rafId = window.requestAnimationFrame(flushStream);
            }
          },
        });
        if (controller.signal.aborted) return;
        setDecodeEntry({ signature: targetSig, result: res });
        setDecodeActiveStep(0);
      } catch (err) {
        if (!controller.signal.aborted && (err as Error)?.name !== 'AbortError') {
          setDecodeRunError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (abortRef.current === controller) {
          setStreamingDecode(null);
          abortRef.current = null;
          activeRunSigRef.current = null;
          setIsRunningAsync(false);
        }
      }
    },
    [],
  );

  // Prioritized, cancellable lightweight encode
  useEffect(() => {
    if (mode !== 'encode' || activeModel.isAsync) return;

    const sig = `${activeModelId}::${activeModelId}::${encodeText}`;
    const controller = new AbortController();
    setEncodeError(null);

    scheduleTask(
      () =>
        arithmeticEncode(activeModel, encodeText, {
          signal: controller.signal,
          verifyFullDecode: encodeText.length <= 160,
        }),
      'user-visible',
      controller.signal,
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setEncodeEntry({ signature: sig, result: res });
        setEncodeActiveStep((prev) =>
          res.steps.length === 0 ? 0 : Math.min(prev, res.steps.length - 1),
        );
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setEncodeError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      controller.abort();
    };
  }, [mode, activeModel, activeModelId, encodeText]);

  // Parse decode number & run lightweight decode
  useEffect(() => {
    if (mode !== 'decode') return;

    const parsed = parseRealNumber(decodeRawInput, decodeBase);
    if (!parsed.ok) {
      setDecodeParseError(parsed.error);
      if (!activeModel.isAsync) setDecodeEntry(null);
      return;
    }
    setDecodeParseError(null);

    if (activeModel.isAsync) return;

    const sig = `${activeModelId}::${activeModelId}::${decodeBase}::${decodeMaxSteps}::${decodeRawInput.trim()}`;
    const controller = new AbortController();
    setDecodeRunError(null);

    scheduleTask(
      () =>
        arithmeticDecode(activeModel, parsed.rational, {
          maxSteps: decodeMaxSteps,
          signal: controller.signal,
          canStopAtMaxSteps: (s) => (s as Utf8GrammarState).phase === 'top',
        }),
      'user-visible',
      controller.signal,
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setDecodeEntry({ signature: sig, result: res });
        setDecodeActiveStep((prev) =>
          res.steps.length === 0 ? 0 : Math.min(prev, res.steps.length - 1),
        );
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setDecodeRunError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      controller.abort();
    };
  }, [mode, activeModel, activeModelId, decodeRawInput, decodeBase, decodeMaxSteps]);

  // Auto-run local LLM in Encode mode when loaded model matches selector
  useEffect(() => {
    if (mode !== 'encode' || activeModelId !== 'browser-llm' || !isLlmModelMatched) {
      return;
    }
    if (encodeEntry?.signature === expectedEncodeSig) return;
    if (userCancelledEncodeSigRef.current === expectedEncodeSig) return;

    const delay = immediateAutoRunRef.current ? 0 : 220;
    immediateAutoRunRef.current = false;
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      if (activeRunSigRef.current === expectedEncodeSig) return;
      handleCancelAsync();
      void runAsyncEncodeWithController(
        controller,
        activeModel,
        encodeText,
        expectedEncodeSig,
      );
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    mode,
    activeModelId,
    activeModel,
    isLlmModelMatched,
    encodeText,
    encodeEntry?.signature,
    expectedEncodeSig,
    handleCancelAsync,
    runAsyncEncodeWithController,
  ]);

  // Auto-run local LLM in Decode mode when loaded model matches selector
  useEffect(() => {
    if (
      mode !== 'decode' ||
      activeModelId !== 'browser-llm' ||
      !isLlmModelMatched ||
      decodeParseError ||
      isScrubbingDecode
    ) {
      return;
    }
    if (decodeEntry?.signature === expectedDecodeSig) return;
    if (userCancelledDecodeSigRef.current === expectedDecodeSig) return;

    const parsed = parseRealNumber(decodeRawInput, decodeBase);
    if (!parsed.ok) return;

    const delay = immediateAutoRunRef.current ? 0 : 320;
    immediateAutoRunRef.current = false;
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      if (activeRunSigRef.current === expectedDecodeSig) return;
      handleCancelAsync();
      void runAsyncDecodeWithController(
        controller,
        activeModel,
        parsed.rational,
        decodeMaxSteps,
        expectedDecodeSig,
      );
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    mode,
    activeModelId,
    activeModel,
    isLlmModelMatched,
    decodeParseError,
    isScrubbingDecode,
    decodeRawInput,
    decodeBase,
    decodeMaxSteps,
    decodeEntry?.signature,
    expectedDecodeSig,
    handleCancelAsync,
    runAsyncDecodeWithController,
  ]);

  const handleRunAsyncEncode = useCallback(() => {
    handleCancelAsync();
    userCancelledEncodeSigRef.current = null;
    const controller = new AbortController();
    void runAsyncEncodeWithController(
      controller,
      activeModel,
      encodeText,
      expectedEncodeSig,
    );
  }, [
    activeModel,
    encodeText,
    expectedEncodeSig,
    handleCancelAsync,
    runAsyncEncodeWithController,
  ]);

  const handleRunAsyncDecode = useCallback(() => {
    const parsed = parseRealNumber(decodeRawInput, decodeBase);
    if (!parsed.ok) {
      setDecodeParseError(parsed.error);
      return;
    }
    handleCancelAsync();
    userCancelledDecodeSigRef.current = null;
    const controller = new AbortController();
    void runAsyncDecodeWithController(
      controller,
      activeModel,
      parsed.rational,
      decodeMaxSteps,
      expectedDecodeSig,
    );
  }, [
    activeModel,
    decodeBase,
    decodeMaxSteps,
    decodeRawInput,
    expectedDecodeSig,
    handleCancelAsync,
    runAsyncDecodeWithController,
  ]);

  const handleUserCancelEncode = useCallback(() => {
    userCancelledEncodeSigRef.current = expectedEncodeSig;
    handleCancelAsync();
  }, [expectedEncodeSig, handleCancelAsync]);

  const handleUserCancelDecode = useCallback(() => {
    userCancelledDecodeSigRef.current = expectedDecodeSig;
    handleCancelAsync();
  }, [expectedDecodeSig, handleCancelAsync]);

  const handleLoadLlm = useCallback(
    async (targetModelId: string, useMirror: boolean) => {
      handleCancelAsync();
      userCancelledEncodeSigRef.current = null;
      userCancelledDecodeSigRef.current = null;
      immediateAutoRunRef.current = true;
      setEncodeError(null);
      setDecodeRunError(null);
      try {
        await browserLlmModel.loadModel(targetModelId, useMirror);
      } catch {
        // Error surfaced via llmState.errorMessage
      }
    },
    [handleCancelAsync],
  );

  const handleUnloadLlm = useCallback(() => {
    handleCancelAsync();
    userCancelledEncodeSigRef.current = null;
    userCancelledDecodeSigRef.current = null;
    void browserLlmModel.unloadModel();
  }, [handleCancelAsync]);

  const handleSaveProfiles = useCallback(
    (nextProfiles: CustomApiProfile[], nextActiveId: string) => {
      const prevIds = new Set(customProfiles.map((p) => p.id));
      saveCustomApiProfiles(nextProfiles, nextActiveId);
      setCustomProfiles(nextProfiles);
      setActiveCustomProfileId(nextActiveId);

      const validIds = new Set(nextProfiles.map((p) => p.id));
      const newConfiguredKeys = nextProfiles
        .filter(
          (p) =>
            (!prevIds.has(p.id) || p.id === nextActiveId) &&
            p.baseUrl.trim() &&
            p.modelName.trim(),
        )
        .map((p) => `custom:${p.id}`);

      setCompareSelectedKeys((prev) => {
        const kept = prev.filter(
          (key) => !key.startsWith('custom:') || validIds.has(key.slice(7)),
        );
        for (const key of newConfiguredKeys) {
          if (!kept.includes(key)) kept.push(key);
        }
        return kept;
      });
    },
    [customProfiles],
  );

  const handleOpenCustomDialog = useCallback(() => {
    setHasMountedDialog(true);
    setCustomDialogOpen(true);
  }, []);

  const handleOpenHelpDialog = useCallback(() => {
    setHasMountedHelpDialog(true);
    setHelpDialogOpen(true);
  }, []);

  const handleCacheCompareResult = useCallback((entry: CompareCacheEntry) => {
    const key = makeCompareCacheKey(entry.sampleText, entry.contestantKey);
    setCompareCache((prev) => ({ ...prev, [key]: entry }));
  }, []);

  const currentEncodeResult = !encodeEntry
    ? null
    : activeModel.isAsync
      ? encodeEntry.signature === expectedEncodeSig &&
        (activeModelId !== 'browser-llm' || llmState.status === 'ready')
        ? encodeEntry.result
        : null
      : encodeEntry.result.modelId === activeModelId
        ? encodeEntry.result
        : null;

  const activeInspectedResult =
    inspectedSnapshot !== null &&
    inspectedSnapshot.text === encodeText &&
    inspectedSnapshot.modelId === activeModelId &&
    inspectedSnapshot.variant === selectedEncodeVariant
      ? inspectedSnapshot.result
      : null;

  const displayedEncodeResult = currentEncodeResult ?? activeInspectedResult;
  const isReplaySnapshot = Boolean(!currentEncodeResult && activeInspectedResult);

  const currentDecodeResult = !decodeEntry
    ? null
    : activeModel.isAsync
      ? decodeEntry.signature === expectedDecodeSig &&
        (activeModelId !== 'browser-llm' || llmState.status === 'ready')
        ? decodeEntry.result
        : null
      : decodeEntry.result.modelId === activeModelId
        ? decodeEntry.result
        : null;

  const handleSendToDecode = useCallback(
    (decimal: string) => {
      const requiredSteps = Math.max(32, (displayedEncodeResult?.steps.length ?? 16) + 12);
      const clampedMax = requiredSteps <= 32 ? 32 : requiredSteps <= 64 ? 64 : 128;
      immediateAutoRunRef.current = true;
      userCancelledDecodeSigRef.current = null;
      setDecodeBase(10);
      setDecodeMaxSteps(clampedMax);
      setDecodeRawInput(decimal);
      setMode('decode');
    },
    [displayedEncodeResult?.steps.length],
  );

  const handleSendTextToEncode = useCallback((decodedText: string) => {
    immediateAutoRunRef.current = true;
    userCancelledEncodeSigRef.current = null;
    setInspectedSnapshot(null);
    setEncodeText(decodedText);
    setMode('encode');
  }, []);

  const handleInspectCompareResult = useCallback(
    (contestant: CompareContestant, row: EncodeResult) => {
      handleCancelAsync();
      if (contestant.kind === 'llm' && contestant.repoId) {
        syncSelectedLlmRepo(contestant.repoId);
      } else if (contestant.kind === 'custom' && contestant.profile) {
        setActiveCustomProfileId(contestant.profile.id);
        customApiModel.setProfile(contestant.profile);
      }

      const isLiveMatch =
        contestant.kind === 'builtin' ||
        (contestant.kind === 'llm' &&
          llmState.status === 'ready' &&
          llmState.loadedModelId === contestant.repoId) ||
        contestant.kind === 'custom';

      if (isLiveMatch) {
        setEncodeEntry({
          signature: `${row.modelId}::${contestant.configSignature}::${row.inputText}`,
          result: row,
        });
      }

      setInspectedSnapshot({
        text: row.inputText,
        modelId: row.modelId,
        variant: contestant.configSignature,
        result: row,
      });
      setEncodeText(row.inputText);
      setActiveModelId(row.modelId);
      setEncodeActiveStep(Math.max(0, row.steps.length - 1));
      setEncodeError(null);
      setMode('encode');
    },
    [handleCancelAsync, llmState.loadedModelId, llmState.status, syncSelectedLlmRepo],
  );

  const activeEncodeStream =
    mode === 'encode' && !displayedEncodeResult ? streamingEncode : null;
  const activeDecodeStream =
    mode === 'decode' && !currentDecodeResult ? streamingDecode : null;

  const stageSteps =
    mode === 'encode'
      ? displayedEncodeResult?.steps ?? activeEncodeStream?.steps ?? []
      : mode === 'decode'
        ? currentDecodeResult?.steps ?? activeDecodeStream?.steps ?? []
        : [];

  const stageActiveStep = mode === 'encode' ? encodeActiveStep : decodeActiveStep;
  const setStageActiveStep = mode === 'encode' ? setEncodeActiveStep : setDecodeActiveStep;

  const isStageStreaming =
    (mode === 'encode' && Boolean(activeEncodeStream && activeEncodeStream.steps.length > 0)) ||
    (mode === 'decode' && Boolean(activeDecodeStream && activeDecodeStream.steps.length > 0));

  const finalDecimalLabel =
    mode === 'encode'
      ? displayedEncodeResult?.shortestDecimal ??
        (activeEncodeStream ? `${activeEncodeStream.preview.fullPreview}…` : '—')
      : currentDecodeResult?.inputValueStr ?? decodeRawInput;

  const finalPointerPos =
    mode === 'encode'
      ? displayedEncodeResult
        ? bigIntRatioToNumber(
            displayedEncodeResult.shortestDecimalRational.num,
            displayedEncodeResult.shortestDecimalRational.den,
          )
        : activeEncodeStream
          ? activeEncodeStream.preview.pointerPos
          : 0.5
      : mode === 'decode'
        ? currentDecodeResult
          ? bigIntRatioToNumber(
              currentDecodeResult.inputRational.num,
              currentDecodeResult.inputRational.den,
            )
          : activeDecodeStream
            ? bigIntRatioToNumber(
                activeDecodeStream.intervalAfter.L +
                  (activeDecodeStream.intervalAfter.H - activeDecodeStream.intervalAfter.L) / 2n,
                activeDecodeStream.intervalAfter.D,
              )
            : 0.5
        : 0.5;

  const liveInspectorMeta: LiveInspectorMeta | null =
    mode === 'encode' && activeEncodeStream && activeEncodeStream.steps.length > 0
      ? {
          interval: activeEncodeStream.intervalAfter,
          shannonBits: activeEncodeStream.totalShannonBits,
          rawUtf8Bits: activeEncodeStream.totalBytes * 8,
          elapsedMs: activeEncodeStream.elapsedMs,
        }
      : mode === 'decode' && activeDecodeStream && activeDecodeStream.steps.length > 0
        ? {
            interval: activeDecodeStream.intervalAfter,
            elapsedMs: activeDecodeStream.elapsedMs,
          }
        : null;

  const stageEmptyLabel = (() => {
    if (isRunningAsync) {
      const label =
        activeModelId === 'browser-llm' && llmState.loadedLabel
          ? llmState.loadedLabel
          : activeModel.name;
      return `正在用 ${label} 计算数轴区间…`;
    }
    if (activeModelId === 'browser-llm') {
      if (llmState.status === 'loading') {
        return `正在加载本地模型 (${llmState.progressPercent}%)…`;
      }
      if (hasPendingLlmSwitch) {
        const target = effectiveLlmRepo ? getLlmShortLabel(effectiveLlmRepo) : '目标模型';
        return `已选中 ${target}，请点击上方「${mode === 'decode' ? '切换并解码' : '切换并编码'}」`;
      }
      if (llmState.status !== 'ready') {
        return '请先在上方加载本地 LLM';
      }
    }
    if (activeModelId === 'custom-api') {
      return `点击上方「${mode === 'decode' ? '解码' : '编码'}」开始计算数轴区间`;
    }
    return mode === 'decode' ? '输入合法实数即可查看数轴解码' : '无编码步骤';
  })();

  return (
    <div className="app-shell">
      <HeaderBar
        mode={mode}
        onModeChange={(nextMode) => {
          handleCancelAsync();
          immediateAutoRunRef.current = true;
          setMode(nextMode);
        }}
        activeModelId={activeModelId}
        onModelChange={(id) => {
          handleCancelAsync();
          immediateAutoRunRef.current = true;
          setInspectedSnapshot(null);
          setActiveModelId(id);
          setEncodeError(null);
          setDecodeRunError(null);
        }}
        llmState={llmState}
        customConfig={activeCustomProfile}
        onOpenCustomDialog={handleOpenCustomDialog}
        onOpenHelpDialog={handleOpenHelpDialog}
      />

      <main className="main-container">
        {mode === 'encode' && (
          <>
            <EncodePanel
              text={encodeText}
              onTextChange={(val) => {
                setInspectedSnapshot(null);
                setEncodeText(val);
              }}
              onSelectPreset={(val) => {
                immediateAutoRunRef.current = true;
                userCancelledEncodeSigRef.current = null;
                setInspectedSnapshot(null);
                setEncodeText(val);
              }}
              modelId={activeModelId}
              modelName={activeModel.name}
              isRunning={isRunningAsync}
              onRunAsyncEncode={handleRunAsyncEncode}
              onCancelRun={handleUserCancelEncode}
              encodeResult={displayedEncodeResult}
              streamingEncode={activeEncodeStream}
              isReplaySnapshot={isReplaySnapshot}
              onSendToDecode={handleSendToDecode}
              llmState={llmState}
              selectedLlmPreset={selectedLlmPreset}
              onSelectedLlmPresetChange={(preset) => {
                setInspectedSnapshot(null);
                setSelectedLlmPreset(preset);
              }}
              customLlmRepo={customLlmRepo}
              onCustomLlmRepoChange={(repo) => {
                setInspectedSnapshot(null);
                setCustomLlmRepo(repo);
              }}
              llmUseMirror={llmUseMirror}
              onLlmUseMirrorChange={setLlmUseMirror}
              onLoadLlm={handleLoadLlm}
              onUnloadLlm={handleUnloadLlm}
              customConfig={activeCustomProfile}
              customProfiles={customProfiles}
              activeCustomProfileId={activeCustomProfile.id}
              onSelectCustomProfile={(id) => {
                setInspectedSnapshot(null);
                setActiveCustomProfileId(id);
              }}
              onOpenCustomDialog={handleOpenCustomDialog}
              errorMsg={encodeError}
            />

            <NumberLineStage
              steps={stageSteps}
              finalDecimalLabel={finalDecimalLabel}
              finalPointerPos={finalPointerPos}
              activeStepIndex={stageActiveStep}
              onSelectStep={setStageActiveStep}
              isStreaming={isStageStreaming}
              emptyLabel={stageEmptyLabel}
            />

            <ResultInspector
              encodeResult={displayedEncodeResult}
              decodeResult={null}
              steps={stageSteps}
              activeStepIndex={encodeActiveStep}
              liveMeta={liveInspectorMeta}
            />
          </>
        )}

        {mode === 'decode' && (
          <Suspense fallback={<div className="lazy-fallback">加载解码面板…</div>}>
            <DecodePanel
              rawInput={decodeRawInput}
              onRawInputChange={setDecodeRawInput}
              onSelectPreset={(val) => {
                immediateAutoRunRef.current = true;
                userCancelledDecodeSigRef.current = null;
                setDecodeRawInput(val);
              }}
              base={decodeBase}
              onBaseChange={setDecodeBase}
              maxSteps={decodeMaxSteps}
              onMaxStepsChange={setDecodeMaxSteps}
              modelId={activeModelId}
              modelName={activeModel.name}
              isRunning={isRunningAsync}
              onRunAsyncDecode={handleRunAsyncDecode}
              onCancelRun={handleUserCancelDecode}
              onScrubbingChange={setIsScrubbingDecode}
              decodeResult={currentDecodeResult}
              streamingDecode={activeDecodeStream}
              parseError={decodeParseError}
              runError={decodeRunError}
              onSendTextToEncode={handleSendTextToEncode}
              llmState={llmState}
              selectedLlmPreset={selectedLlmPreset}
              onSelectedLlmPresetChange={setSelectedLlmPreset}
              customLlmRepo={customLlmRepo}
              onCustomLlmRepoChange={setCustomLlmRepo}
              llmUseMirror={llmUseMirror}
              onLlmUseMirrorChange={setLlmUseMirror}
              onLoadLlm={handleLoadLlm}
              onUnloadLlm={handleUnloadLlm}
              customConfig={activeCustomProfile}
              customProfiles={customProfiles}
              activeCustomProfileId={activeCustomProfile.id}
              onSelectCustomProfile={setActiveCustomProfileId}
              onOpenCustomDialog={handleOpenCustomDialog}
            />

            <NumberLineStage
              steps={stageSteps}
              finalDecimalLabel={finalDecimalLabel}
              finalPointerPos={finalPointerPos}
              activeStepIndex={stageActiveStep}
              onSelectStep={setStageActiveStep}
              isStreaming={isStageStreaming}
              emptyLabel={stageEmptyLabel}
            />

            <ResultInspector
              encodeResult={null}
              decodeResult={currentDecodeResult}
              steps={stageSteps}
              activeStepIndex={decodeActiveStep}
              liveMeta={liveInspectorMeta}
            />
          </Suspense>
        )}

        {mode === 'compare' && (
          <Suspense fallback={<div className="lazy-fallback">加载多模型对比…</div>}>
            <CompareView
              text={compareText}
              onTextChange={setCompareText}
              llmState={llmState}
              llmUseMirror={llmUseMirror}
              onLlmUseMirrorChange={setLlmUseMirror}
              onSyncSelectedLlmRepo={syncSelectedLlmRepo}
              customProfiles={customProfiles}
              onOpenCustomDialog={handleOpenCustomDialog}
              selectedKeys={compareSelectedKeys}
              onSelectedKeysChange={setCompareSelectedKeys}
              customHfRepos={compareCustomHfRepos}
              onCustomHfReposChange={setCompareCustomHfRepos}
              compareCache={compareCache}
              onCacheResult={handleCacheCompareResult}
              onInspectResult={handleInspectCompareResult}
            />
          </Suspense>
        )}
      </main>

      {hasMountedDialog && (
        <Suspense fallback={null}>
          <CustomServiceDialog
            open={customDialogOpen}
            profiles={customProfiles}
            activeProfileId={activeCustomProfile.id}
            onSaveProfiles={handleSaveProfiles}
            onClose={() => setCustomDialogOpen(false)}
          />
        </Suspense>
      )}

      {hasMountedHelpDialog && (
        <Suspense fallback={null}>
          <HelpDialog
            open={helpDialogOpen}
            onClose={() => setHelpDialogOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
