// Dedicated ES Module Web Worker for on-demand Browser Local LLM inference (@huggingface/transformers)

type TransformersModule = typeof import('@huggingface/transformers');
type LoadedTokenizer = Awaited<ReturnType<TransformersModule['AutoTokenizer']['from_pretrained']>>;
type LoadedModel = Awaited<ReturnType<TransformersModule['AutoModelForCausalLM']['from_pretrained']>>;

export interface LlmLoadRequest {
  type: 'load';
  requestId: number;
  modelId: string;
  useMirror: boolean;
}

export interface LlmEncodePreprocessRequest {
  type: 'tokenize';
  requestId: number;
  text: string;
}

export interface LlmLogitsRequest {
  type: 'logits';
  requestId: number;
  tokenIds: number[];
}

export interface LlmDecodeTokenRequest {
  type: 'decode_token';
  requestId: number;
  tokenId: number;
}

export interface LlmUnloadRequest {
  type: 'unload';
  requestId: number;
}

export type WorkerRequest =
  | LlmLoadRequest
  | LlmEncodePreprocessRequest
  | LlmLogitsRequest
  | LlmDecodeTokenRequest
  | LlmUnloadRequest;

export interface TopTokenEntry {
  id: number;
  label: string;
  displayName: string;
  weight: number;
}

interface WorkerScopeMinimal {
  addEventListener(type: 'message', listener: (ev: MessageEvent<WorkerRequest>) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const workerScope = globalThis as unknown as WorkerScopeMinimal;

let tfPromise: Promise<TransformersModule> | null = null;
let tokenizer: LoadedTokenizer | null = null;
let model: LoadedModel | null = null;
let activeModelId = '';
let activeDevice: 'webgpu' | 'wasm' = 'wasm';
let activeDtype = 'q8';
let bosTokenId = 0;
let eosTokenId = 0;
let vocabSize = 0;
let tokenLabelCache = new Map<number, { label: string; displayName: string }>();

let queue: Promise<void> = Promise.resolve();

function getTransformers(): Promise<TransformersModule> {
  tfPromise ??= import('@huggingface/transformers');
  return tfPromise;
}

function formatTokenVisual(raw: string, tokenId: number, isEos: boolean): { label: string; displayName: string } {
  if (isEos) {
    return { label: 'EOF', displayName: `EOF / EOS (#${tokenId})` };
  }
  if (!raw) {
    return { label: `#${tokenId}`, displayName: `Token #${tokenId}` };
  }
  const clean = raw.replace(/ /g, '␣').replace(/\n/g, '↵').replace(/\t/g, '⇥');
  const short = clean.length > 10 ? `${clean.slice(0, 9)}…` : clean;
  return {
    label: short,
    displayName: `'${raw}' (#${tokenId})`,
  };
}

function getTokenLabels(tokenId: number): { label: string; displayName: string } {
  const cached = tokenLabelCache.get(tokenId);
  if (cached) return cached;
  let decoded = '';
  if (tokenizer) {
    try {
      decoded = tokenizer.decode([tokenId], {
        skip_special_tokens: false,
        clean_up_tokenization_spaces: false,
      });
    } catch {
      decoded = '';
    }
  }
  const formatted = formatTokenVisual(decoded, tokenId, tokenId === eosTokenId);
  tokenLabelCache.set(tokenId, formatted);
  return formatted;
}

async function detectDeviceAndDtype(): Promise<{ device: 'webgpu' | 'wasm'; dtype: 'q4f16' | 'q4' | 'q8' }> {
  try {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter(): Promise<{ features: Set<string> } | null>;
      };
    };
    if (nav && 'gpu' in nav && nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        const supportsF16 = adapter.features.has('shader-f16');
        return {
          device: 'webgpu',
          dtype: supportsF16 ? 'q4f16' : 'q4',
        };
      }
    }
  } catch {
    // Fallback to WASM
  }
  return { device: 'wasm', dtype: 'q8' };
}

async function handleLoad(req: LlmLoadRequest) {
  const tf = await getTransformers();
  tf.env.allowLocalModels = false;
  tf.env.useBrowserCache = true;
  tf.env.remoteHost = req.useMirror ? 'https://hf-mirror.com/' : 'https://huggingface.co/';

  // Dispose any existing model before loading new one
  if (model && typeof (model as unknown as { dispose?: () => Promise<void> }).dispose === 'function') {
    try {
      await (model as unknown as { dispose: () => Promise<void> }).dispose();
    } catch {
      // ignore disposal error
    }
  }
  model = null;
  tokenizer = null;
  tokenLabelCache = new Map();

  const progressCallback = (info: unknown) => {
    workerScope.postMessage({
      type: 'progress',
      requestId: req.requestId,
      info,
    });
  };

  tokenizer = await tf.AutoTokenizer.from_pretrained(req.modelId, {
    progress_callback: progressCallback,
  });

  const preferred = await detectDeviceAndDtype();
  const attempts: Array<{ device: 'webgpu' | 'wasm'; dtype: 'q4f16' | 'q4' | 'q8' | 'fp32' }> =
    preferred.device === 'webgpu'
      ? [
          { device: 'webgpu', dtype: preferred.dtype },
          { device: 'webgpu', dtype: 'q4' },
          { device: 'webgpu', dtype: 'q8' },
          { device: 'wasm', dtype: 'q8' },
          { device: 'wasm', dtype: 'fp32' },
        ]
      : [
          { device: 'wasm', dtype: 'q8' },
          { device: 'wasm', dtype: 'q4' },
          { device: 'wasm', dtype: 'fp32' },
        ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      model = await tf.AutoModelForCausalLM.from_pretrained(req.modelId, {
        device: attempt.device,
        dtype: attempt.dtype,
        progress_callback: progressCallback,
      });
      activeDevice = attempt.device;
      activeDtype = attempt.dtype;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!model || !tokenizer) {
    throw lastError instanceof Error ? lastError : new Error('模型加载失败');
  }

  activeModelId = req.modelId;
  const rawConfig = (model as unknown as { config?: Record<string, unknown> }).config ?? {};
  const rawEos = rawConfig.eos_token_id;
  const resolvedEos = Array.isArray(rawEos)
    ? Number(rawEos[0])
    : rawEos !== undefined && rawEos !== null
      ? Number(rawEos)
      : Number(tokenizer.eos_token_id ?? 0);
  eosTokenId = Number.isFinite(resolvedEos) ? resolvedEos : 0;

  const rawBos = rawConfig.bos_token_id ?? tokenizer.bos_token_id;
  const resolvedBos =
    rawBos !== undefined && rawBos !== null ? Number(rawBos) : eosTokenId;
  bosTokenId = Number.isFinite(resolvedBos) ? resolvedBos : eosTokenId;

  const vocabFromConfig = Number(rawConfig.vocab_size ?? 0);
  const vocabFromTokenizer = tokenizer.get_vocab().size;
  vocabSize = Math.max(vocabFromConfig, vocabFromTokenizer);

  workerScope.postMessage({
    type: 'loaded',
    requestId: req.requestId,
    modelId: activeModelId,
    device: activeDevice,
    dtype: activeDtype,
    bosTokenId,
    eosTokenId,
    vocabSize,
  });
}

async function runForwardLogits(tokenIds: number[]): Promise<Float32Array> {
  if (!model) {
    throw new Error('模型尚未加载');
  }
  const tf = await getTransformers();
  const ids = tokenIds.length > 0 ? tokenIds : [bosTokenId];
  const makeInputs = () => ({
    input_ids: new tf.Tensor('int64', BigInt64Array.from(ids.map((id) => BigInt(id))), [1, ids.length]),
    attention_mask: new tf.Tensor('int64', new BigInt64Array(ids.length).fill(1n), [1, ids.length]),
  });

  let outputs: { logits: { dims: number[]; data: Float32Array | Float64Array } };
  try {
    outputs = await (model as unknown as (inp: Record<string, unknown>) => Promise<typeof outputs>)(makeInputs());
  } catch (err) {
    // If WebGPU inference throws at runtime, fall back to WASM session
    if (activeDevice === 'webgpu') {
      model = await tf.AutoModelForCausalLM.from_pretrained(activeModelId, {
        device: 'wasm',
        dtype: 'q8',
      });
      activeDevice = 'wasm';
      activeDtype = 'q8';
      outputs = await (model as unknown as (inp: Record<string, unknown>) => Promise<typeof outputs>)(makeInputs());
    } else {
      throw err;
    }
  }

  const logits = outputs.logits;
  const seqLen = logits.dims[1];
  const vSize = logits.dims[2];
  vocabSize = vSize;
  const offset = (seqLen - 1) * vSize;
  const slice = logits.data.subarray(offset, offset + vSize);
  return slice instanceof Float32Array ? slice : Float32Array.from(slice);
}

const TOTAL_SCALE = 10_000_000;

function quantizeLogits(logits: Float32Array): {
  weights: Int32Array;
  totalWeight: number;
  topTokens: TopTokenEntry[];
} {
  const V = logits.length;
  let maxLogit = -Infinity;
  for (let i = 0; i < V; i += 1) {
    const v = logits[i];
    if (Number.isFinite(v) && v > maxLogit) maxLogit = v;
  }

  const probs = new Float64Array(V);
  let sumExp = 0;
  for (let i = 0; i < V; i += 1) {
    const v = logits[i];
    const e = Number.isFinite(v) ? Math.exp(v - maxLogit) : 0;
    probs[i] = e;
    sumExp += e;
  }

  // Reserve 1 unit per token so NO token ever receives weight 0
  const allocatable = Math.max(1, TOTAL_SCALE - V);
  const weights = new Int32Array(V);
  let totalWeight = 0;
  const invSum = sumExp > 0 ? 1 / sumExp : 1 / V;

  for (let i = 0; i < V; i += 1) {
    const p = sumExp > 0 ? probs[i] * invSum : 1 / V;
    const w = 1 + Math.round(p * allocatable);
    weights[i] = w;
    totalWeight += w;
  }

  // Maintain Top-64 token IDs sorted by (weight desc, id asc)
  const TOP_K = Math.min(64, V);
  const topIds: number[] = [];
  for (let i = 0; i < V; i += 1) {
    const w = weights[i];
    if (topIds.length < TOP_K) {
      topIds.push(i);
      if (topIds.length === TOP_K) {
        topIds.sort((a, b) => weights[b] - weights[a] || a - b);
      }
    } else {
      const last = topIds[TOP_K - 1];
      if (w > weights[last] || (w === weights[last] && i < last)) {
        topIds[TOP_K - 1] = i;
        // Bubble into sorted position
        for (let j = TOP_K - 1; j > 0; j -= 1) {
          const cur = topIds[j];
          const prev = topIds[j - 1];
          if (weights[cur] > weights[prev] || (weights[cur] === weights[prev] && cur < prev)) {
            topIds[j] = prev;
            topIds[j - 1] = cur;
          } else {
            break;
          }
        }
      }
    }
  }
  if (topIds.length < TOP_K) {
    topIds.sort((a, b) => weights[b] - weights[a] || a - b);
  }

  const topTokens: TopTokenEntry[] = topIds.map((id) => {
    const labels = getTokenLabels(id);
    return {
      id,
      label: labels.label,
      displayName: labels.displayName,
      weight: weights[id],
    };
  });

  return { weights, totalWeight, topTokens };
}

async function handleTokenize(req: LlmEncodePreprocessRequest) {
  if (!tokenizer) throw new Error('分词器尚未加载');
  const ids = req.text.length > 0 ? tokenizer.encode(req.text, { add_special_tokens: false }) : [];
  const pieces = ids.map((id) => {
    let raw = '';
    try {
      raw = tokenizer!.decode([id], {
        skip_special_tokens: false,
        clean_up_tokenization_spaces: false,
      });
    } catch {
      raw = '';
    }
    const labels = formatTokenVisual(raw, id, id === eosTokenId);
    tokenLabelCache.set(id, labels);
    return { id, text: raw, label: labels.label, displayName: labels.displayName };
  });

  workerScope.postMessage({
    type: 'tokenized',
    requestId: req.requestId,
    tokens: pieces,
    bosTokenId,
    eosTokenId,
  });
}

async function handleLogits(req: LlmLogitsRequest) {
  const logits = await runForwardLogits(req.tokenIds);
  const { weights, totalWeight, topTokens } = quantizeLogits(logits);

  workerScope.postMessage(
    {
      type: 'logits_result',
      requestId: req.requestId,
      device: activeDevice,
      dtype: activeDtype,
      weightsBuffer: weights.buffer,
      vocabSize: weights.length,
      totalWeight,
      topTokens,
      eosTokenId,
    },
    [weights.buffer],
  );
}

async function handleDecodeToken(req: LlmDecodeTokenRequest) {
  if (!tokenizer) throw new Error('分词器尚未加载');
  let text = '';
  if (req.tokenId !== eosTokenId) {
    try {
      text = tokenizer.decode([req.tokenId], {
        skip_special_tokens: false,
        clean_up_tokenization_spaces: false,
      });
    } catch {
      text = '';
    }
  }
  const labels = formatTokenVisual(text, req.tokenId, req.tokenId === eosTokenId);
  workerScope.postMessage({
    type: 'decoded_token',
    requestId: req.requestId,
    tokenId: req.tokenId,
    text,
    label: labels.label,
    displayName: labels.displayName,
    isEof: req.tokenId === eosTokenId,
  });
}

async function handleUnload(req: LlmUnloadRequest) {
  if (model && typeof (model as unknown as { dispose?: () => Promise<void> }).dispose === 'function') {
    try {
      await (model as unknown as { dispose: () => Promise<void> }).dispose();
    } catch {
      // ignore
    }
  }
  model = null;
  tokenizer = null;
  activeModelId = '';
  tokenLabelCache = new Map();
  workerScope.postMessage({ type: 'unloaded', requestId: req.requestId });
}

workerScope.addEventListener('message', (event) => {
  const req = event.data;
  queue = queue.then(async () => {
    try {
      switch (req.type) {
        case 'load':
          await handleLoad(req);
          break;
        case 'tokenize':
          await handleTokenize(req);
          break;
        case 'logits':
          await handleLogits(req);
          break;
        case 'decode_token':
          await handleDecodeToken(req);
          break;
        case 'unload':
          await handleUnload(req);
          break;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      workerScope.postMessage({
        type: 'error',
        requestId: req.requestId,
        message,
      });
    }
  });
});
