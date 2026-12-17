import type { TopTokenEntry } from '../workers/llmWorker';
import type {
  CandidateProb,
  DistributionSymbolRange,
  ModelDistribution,
  ProbabilityModel,
  VisualSegment,
} from './types';

export interface LlmModelPreset {
  id: string;
  label: string;
  shortLabel: string;
  sizeNote: string;
  languageNote: string;
}

export const BROWSER_LLM_PRESETS: LlmModelPreset[] = [
  {
    id: 'Xenova/distilgpt2',
    label: 'DistilGPT-2 (82M)',
    shortLabel: 'DistilGPT-2',
    sizeNote: '~90 MB',
    languageNote: '英文极速 · 经典 GPT-2 分词',
  },
  {
    id: 'onnx-community/SmolLM2-135M-ONNX',
    label: 'SmolLM2-135M',
    shortLabel: 'SmolLM2-135M',
    sizeNote: '~100 MB',
    languageNote: '英文轻量现代架构',
  },
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Qwen2.5-0.5B-Instruct',
    shortLabel: 'Qwen2.5-0.5B',
    sizeNote: '~350 MB',
    languageNote: '支持中英文与多语种 Token',
  },
];

export function getLlmShortLabel(repoId: string): string {
  const trimmed = repoId.trim();
  if (!trimmed) return '';
  const preset = BROWSER_LLM_PRESETS.find((p) => p.id === trimmed);
  if (preset) return preset.shortLabel;
  return trimmed.split('/').pop() || trimmed;
}

export type LlmStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface LlmProgressState {
  status: LlmStatus;
  modelId: string;
  loadedModelId: string | null;
  loadedLabel: string | null;
  loadingModelId: string | null;
  loadedUseMirror: boolean;
  device: 'webgpu' | 'wasm' | null;
  dtype: string | null;
  hasWebGpuApi: boolean;
  progressPercent: number;
  currentFile: string;
  loadedBytes: number;
  totalBytes: number;
  errorMessage: string | null;
}

interface TokenPiece {
  id: number;
  text: string;
  label: string;
  displayName: string;
}

interface BrowserLlmState {
  tokenIds: number[];
  plannedTokens: TokenPiece[] | null;
  cursor: number;
  decodedText: string;
}

class BrowserLlmDistribution implements ModelDistribution {
  readonly totalWeight: bigint;
  readonly vocabLabel: string;
  private readonly weights: Int32Array;
  private readonly topTokens: TopTokenEntry[];
  private readonly topSet: Set<number>;
  private readonly topRanges: Map<number, DistributionSymbolRange>;
  private readonly topTotalWeight: bigint;
  private readonly eosTokenId: number;

  constructor(
    weights: Int32Array,
    totalWeightNumber: number,
    topTokens: TopTokenEntry[],
    eosTokenId: number,
    modelLabel: string,
  ) {
    this.weights = weights;
    this.totalWeight = BigInt(totalWeightNumber);
    this.topTokens = topTokens;
    this.eosTokenId = eosTokenId;
    this.vocabLabel = `${modelLabel} (${weights.length.toLocaleString()} tokens)`;
    this.topSet = new Set(topTokens.map((t) => t.id));
    this.topRanges = new Map();

    let cum = 0n;
    for (const entry of topTokens) {
      const w = BigInt(entry.weight);
      const cLow = cum;
      const cHigh = cum + w;
      this.topRanges.set(entry.id, {
        id: String(entry.id),
        label: entry.label,
        displayName: entry.displayName,
        cLow,
        cHigh,
        weight: w,
        isEof: entry.id === eosTokenId,
      });
      cum = cHigh;
    }
    this.topTotalWeight = cum;
  }

  getSymbolRange(symbolId: string): DistributionSymbolRange {
    const id = Number(symbolId);
    const cachedTop = this.topRanges.get(id);
    if (cachedTop) return cachedTop;

    if (id < 0 || id >= this.weights.length) {
      throw new Error(`词元 ID 超出词表范围: ${symbolId}`);
    }

    let cum = this.topTotalWeight;
    for (let i = 0; i < id; i += 1) {
      if (!this.topSet.has(i)) {
        cum += BigInt(this.weights[i]);
      }
    }
    const w = BigInt(this.weights[id]);
    return {
      id: String(id),
      label: id === this.eosTokenId ? 'EOF' : `#${id}`,
      displayName: id === this.eosTokenId ? `EOF (#${id})` : `Token #${id}`,
      cLow: cum,
      cHigh: cum + w,
      weight: w,
      isEof: id === this.eosTokenId,
    };
  }

  findSymbolAtTarget(target: bigint): DistributionSymbolRange {
    if (target < this.topTotalWeight) {
      for (const entry of this.topTokens) {
        const r = this.topRanges.get(entry.id)!;
        if (target >= r.cLow && target < r.cHigh) {
          return r;
        }
      }
    }

    let cum = this.topTotalWeight;
    for (let i = 0; i < this.weights.length; i += 1) {
      if (this.topSet.has(i)) continue;
      const w = BigInt(this.weights[i]);
      if (target < cum + w) {
        return {
          id: String(i),
          label: i === this.eosTokenId ? 'EOF' : `#${i}`,
          displayName: i === this.eosTokenId ? `EOF (#${i})` : `Token #${i}`,
          cLow: cum,
          cHigh: cum + w,
          weight: w,
          isEof: i === this.eosTokenId,
        };
      }
      cum += w;
    }

    const lastId = this.weights.length - 1;
    return this.getSymbolRange(String(lastId));
  }

  buildVisualSegments(chosenId: string, maxSegments = 64): VisualSegment[] {
    const totalNum = Number(this.totalWeight);
    const limit = Math.min(maxSegments, this.topTokens.length);
    const segments: VisualSegment[] = [];

    for (let i = 0; i < limit; i += 1) {
      const entry = this.topTokens[i];
      const r = this.topRanges.get(entry.id)!;
      const startFrac = Number(r.cLow) / totalNum;
      const endFrac = Number(r.cHigh) / totalNum;
      segments.push({
        id: r.id,
        label: r.label,
        displayName: r.displayName,
        startFrac,
        endFrac,
        prob: endFrac - startFrac,
        isSelected: r.id === chosenId,
        isEof: r.isEof,
      });
    }

    const topUsedEnd = segments.length > 0 ? segments[segments.length - 1].endFrac : 0;
    const chosenNumId = Number(chosenId);

    if (!this.topSet.has(chosenNumId) && Number.isFinite(chosenNumId)) {
      const chosenRange = this.getSymbolRange(chosenId);
      const chosenStart = Number(chosenRange.cLow) / totalNum;
      const chosenEnd = Number(chosenRange.cHigh) / totalNum;
      if (chosenStart > topUsedEnd) {
        segments.push({
          id: 'REST_BEFORE',
          label: '其他词元',
          displayName: '低概率词元区间',
          startFrac: topUsedEnd,
          endFrac: chosenStart,
          prob: chosenStart - topUsedEnd,
          isSelected: false,
          isEscape: true,
        });
      }
      segments.push({
        id: chosenRange.id,
        label: chosenRange.label,
        displayName: chosenRange.displayName,
        startFrac: chosenStart,
        endFrac: chosenEnd,
        prob: chosenEnd - chosenStart,
        isSelected: true,
        isEof: chosenRange.isEof,
      });
      if (chosenEnd < 1) {
        segments.push({
          id: 'REST_AFTER',
          label: '其余词表',
          displayName: '剩余词表尾区间',
          startFrac: chosenEnd,
          endFrac: 1,
          prob: 1 - chosenEnd,
          isSelected: false,
          isEscape: true,
        });
      }
    } else if (topUsedEnd < 1) {
      const restCount = this.weights.length - limit;
      segments.push({
        id: 'REST_VOCAB',
        label: `其余 ${restCount.toLocaleString()} 词`,
        displayName: `其余 ${restCount.toLocaleString()} 个低概率词元`,
        startFrac: topUsedEnd,
        endFrac: 1,
        prob: 1 - topUsedEnd,
        isSelected: false,
        isEscape: true,
      });
    }

    return segments;
  }

  getTopCandidates(chosenId: string, topN = 8): CandidateProb[] {
    const totalNum = Number(this.totalWeight);
    const list = this.topTokens.slice(0, topN).map((entry) => {
      const prob = entry.weight / totalNum;
      return {
        id: String(entry.id),
        label: entry.label,
        displayName: entry.displayName,
        prob,
        bits: prob > 0 ? -Math.log2(prob) : 0,
        isChosen: String(entry.id) === chosenId,
      };
    });

    if (!list.some((item) => item.id === chosenId)) {
      try {
        const chosen = this.getSymbolRange(chosenId);
        const prob = Number(chosen.weight) / totalNum;
        list[list.length - 1] = {
          id: chosen.id,
          label: chosen.label,
          displayName: chosen.displayName,
          prob,
          bits: prob > 0 ? -Math.log2(prob) : 0,
          isChosen: true,
        };
      } catch {
        // ignore
      }
    }
    return list;
  }
}

export class BrowserLlmModel implements ProbabilityModel {
  readonly id = 'browser-llm' as const;
  readonly subtitle = '浏览器内 Transformers.js 真实 Token 预测 (WebGPU/WASM)';
  readonly isAsync = true;

  get name(): string {
    return this.progressState.loadedLabel
      ? `本地 LLM · ${this.progressState.loadedLabel}`
      : '本地 LLM';
  }

  private worker: Worker | null = null;
  private nextRequestId = 1;
  private loadGeneration = 0;
  private pending = new Map<
    number,
    { resolve: (data: any) => void; reject: (err: Error) => void }
  >();
  private listeners = new Set<(state: LlmProgressState) => void>();

  private bosTokenId = 0;
  private eosTokenId = 0;
  private progressState: LlmProgressState = {
    status: 'idle',
    modelId: '',
    loadedModelId: null,
    loadedLabel: null,
    loadingModelId: null,
    loadedUseMirror: false,
    device: null,
    dtype: null,
    hasWebGpuApi: typeof navigator !== 'undefined' && 'gpu' in navigator,
    progressPercent: 0,
    currentFile: '',
    loadedBytes: 0,
    totalBytes: 0,
    errorMessage: null,
  };

  getState(): LlmProgressState {
    return this.progressState;
  }

  subscribe(listener: (state: LlmProgressState) => void): () => void {
    this.listeners.add(listener);
    listener(this.progressState);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateState(patch: Partial<LlmProgressState>) {
    this.progressState = { ...this.progressState, ...patch };
    for (const listener of this.listeners) {
      listener(this.progressState);
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../workers/llmWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.addEventListener('message', (ev: MessageEvent<any>) => {
      if (this.worker !== worker) return;
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === 'progress') {
        if (this.progressState.status !== 'loading') return;
        const info = msg.info ?? {};
        if (info.status === 'progress' && typeof info.progress === 'number') {
          this.updateState({
            progressPercent: Math.min(100, Math.max(0, Math.round(info.progress))),
            currentFile: String(info.file ?? ''),
            loadedBytes: Number(info.loaded ?? 0),
            totalBytes: Number(info.total ?? 0),
          });
        } else if (info.status === 'initiate' || info.status === 'download') {
          this.updateState({
            currentFile: String(info.file ?? ''),
          });
        }
        return;
      }

      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      this.pending.delete(msg.requestId);
      if (msg.type === 'error') {
        entry.reject(new Error(String(msg.message ?? 'Worker 执行出错')));
      } else {
        entry.resolve(msg);
      }
    });
    worker.addEventListener('error', (err) => {
      if (this.worker !== worker) return;
      this.updateState({
        status: 'error',
        modelId: '',
        loadedModelId: null,
        loadedLabel: null,
        loadingModelId: null,
        errorMessage: err.message || '本地推理 Worker 发生错误',
      });
    });
    this.worker = worker;
    return worker;
  }

  private callWorker<T = any>(
    payload: Record<string, unknown>,
    workerInstance?: Worker,
  ): Promise<T> {
    const worker = workerInstance ?? this.ensureWorker();
    const requestId = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      worker.postMessage({ ...payload, requestId });
    });
  }

  private async teardownWorker(): Promise<void> {
    const worker = this.worker;
    const prevPending = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of prevPending) {
      entry.reject(new DOMException('模型已切换或卸载', 'AbortError'));
    }

    if (!worker) return;

    if (this.progressState.status === 'ready') {
      try {
        await Promise.race([
          this.callWorker({ type: 'unload' }, worker),
          new Promise<void>((resolve) => setTimeout(resolve, 600)),
        ]);
      } catch {
        // ignore unload errors during teardown
      }
    }

    this.pending.clear();
    if (this.worker === worker) {
      worker.terminate();
      this.worker = null;
    }
  }

  isReady(): boolean {
    return this.progressState.status === 'ready' && this.progressState.loadedModelId !== null;
  }

  async loadModel(modelId: string, useMirror: boolean): Promise<void> {
    const trimmed = modelId.trim();
    if (!trimmed) {
      throw new Error('请填写有效模型仓库 ID');
    }

    const gen = ++this.loadGeneration;
    const hadPrevModel = this.progressState.status === 'ready';

    this.updateState({
      status: 'loading',
      modelId: trimmed,
      loadingModelId: trimmed,
      loadedModelId: null,
      loadedLabel: null,
      loadedUseMirror: false,
      device: null,
      dtype: null,
      progressPercent: 0,
      currentFile: hadPrevModel
        ? `正在卸载旧模型并准备加载 ${getLlmShortLabel(trimmed)}…`
        : '正在准备加载模型…',
      loadedBytes: 0,
      totalBytes: 0,
      errorMessage: null,
    });

    await this.teardownWorker();
    if (gen !== this.loadGeneration) return;

    try {
      const res = await this.callWorker<{
        modelId: string;
        device: 'webgpu' | 'wasm';
        dtype: string;
        bosTokenId: number;
        eosTokenId: number;
      }>({
        type: 'load',
        modelId: trimmed,
        useMirror,
      });

      if (gen !== this.loadGeneration) return;

      this.bosTokenId = res.bosTokenId;
      this.eosTokenId = res.eosTokenId;

      this.updateState({
        status: 'ready',
        modelId: res.modelId,
        loadedModelId: res.modelId,
        loadedLabel: getLlmShortLabel(res.modelId),
        loadingModelId: null,
        loadedUseMirror: useMirror,
        device: res.device,
        dtype: res.dtype,
        progressPercent: 100,
        currentFile: '',
        errorMessage: null,
      });
    } catch (err) {
      if (gen !== this.loadGeneration) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.updateState({
        status: 'error',
        modelId: '',
        loadedModelId: null,
        loadedLabel: null,
        loadingModelId: null,
        loadedUseMirror: false,
        device: null,
        dtype: null,
        errorMessage: `模型加载失败：${msg}`,
      });
      throw err;
    }
  }

  async unloadModel(): Promise<void> {
    this.loadGeneration += 1;
    await this.teardownWorker();
    this.updateState({
      status: 'idle',
      modelId: '',
      loadedModelId: null,
      loadedLabel: null,
      loadingModelId: null,
      loadedUseMirror: false,
      device: null,
      dtype: null,
      progressPercent: 0,
      currentFile: '',
      loadedBytes: 0,
      totalBytes: 0,
      errorMessage: null,
    });
  }

  createInitialState(): BrowserLlmState {
    if (!this.isReady()) {
      throw new Error('请先加载本地 LLM 后再进行编码或解码。');
    }
    return {
      tokenIds: [this.bosTokenId],
      plannedTokens: null,
      cursor: 0,
      decodedText: '',
    };
  }

  async getDistribution(state: unknown): Promise<ModelDistribution> {
    const s = state as BrowserLlmState;
    const res = await this.callWorker<{
      device: 'webgpu' | 'wasm';
      dtype: string;
      weightsBuffer: ArrayBuffer;
      totalWeight: number;
      topTokens: TopTokenEntry[];
      eosTokenId: number;
    }>({
      type: 'logits',
      tokenIds: s.tokenIds,
    });

    if (res.device !== this.progressState.device || res.dtype !== this.progressState.dtype) {
      this.updateState({ device: res.device, dtype: res.dtype });
    }

    const weights = new Int32Array(res.weightsBuffer);
    return new BrowserLlmDistribution(
      weights,
      res.totalWeight,
      res.topTokens,
      res.eosTokenId,
      this.progressState.loadedLabel ?? (this.progressState.modelId.split('/').pop() || 'LLM'),
    );
  }

  async pickNextEncodeSymbol(
    state: unknown,
    remainingText: string,
    _remainingBytes: Uint8Array,
    _byteOffset: number,
  ) {
    const s = state as BrowserLlmState;
    let planned = s.plannedTokens;
    if (planned === null) {
      const tokRes = await this.callWorker<{ tokens: TokenPiece[] }>({
        type: 'tokenize',
        text: remainingText,
      });
      planned = tokRes.tokens;
    }

    if (s.cursor >= planned.length) {
      return {
        symbolId: String(this.eosTokenId),
        consumedBytes: 0,
        consumedChars: 0,
        labelOverride: 'EOF',
        displayNameOverride: `EOF / EOS (#${this.eosTokenId})`,
        nextState: s,
      };
    }

    const piece = planned[s.cursor];
    const utf8Bytes = new TextEncoder().encode(piece.text).length;
    const consumedChars =
      !piece.text.includes('\uFFFD') && remainingText.startsWith(piece.text)
        ? piece.text.length
        : 0;

    return {
      symbolId: String(piece.id),
      consumedBytes: utf8Bytes,
      consumedChars,
      labelOverride: piece.label,
      displayNameOverride: piece.displayName,
      nextState: {
        tokenIds: [...s.tokenIds, piece.id],
        plannedTokens: planned,
        cursor: s.cursor + 1,
        decodedText: s.decodedText + piece.text,
      } satisfies BrowserLlmState,
    };
  }

  async advanceDecodeState(state: unknown, chosenRange: DistributionSymbolRange) {
    const s = state as BrowserLlmState;
    const tokenId = Number(chosenRange.id);
    const decoded = await this.callWorker<{
      tokenId: number;
      text: string;
      label: string;
      displayName: string;
      isEof: boolean;
    }>({
      type: 'decode_token',
      tokenId,
    });

    if (decoded.isEof) {
      return {
        emittedText: '',
        isEof: true,
        labelOverride: 'EOF',
        displayNameOverride: decoded.displayName,
        nextState: s,
      };
    }

    return {
      emittedText: decoded.text,
      isEof: false,
      labelOverride: decoded.label,
      displayNameOverride: decoded.displayName,
      nextState: {
        tokenIds: [...s.tokenIds, tokenId],
        plannedTokens: null,
        cursor: s.cursor + 1,
        decodedText: s.decodedText + decoded.text,
      } satisfies BrowserLlmState,
    };
  }
}
