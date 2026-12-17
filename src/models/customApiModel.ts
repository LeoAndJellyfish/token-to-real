import { ContextNgramModel } from './lightweightModels';
import type { Utf8GrammarState } from '../core/utf8Grammar';
import { createInitialUtf8State } from '../core/utf8Grammar';
import type {
  CandidateProb,
  DistributionSymbolRange,
  ModelDistribution,
  ProbabilityModel,
  VisualSegment,
} from './types';

export type CustomApiEndpointMode = 'completions' | 'chat' | 'ollama-generate';
export type CustomApiPresetId = 'openai' | 'ollama' | 'llamacpp' | 'deepseek' | 'custom';

export interface CustomApiConfig {
  presetId: CustomApiPresetId;
  endpointMode: CustomApiEndpointMode;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  topK: number;
  persistKeyInLocalStorage: boolean;
}

export interface CustomApiProfile extends CustomApiConfig {
  id: string;
  label: string;
}

export interface CustomApiPreset {
  id: CustomApiPresetId;
  label: string;
  endpointMode: CustomApiEndpointMode;
  baseUrl: string;
  modelName: string;
  hint: string;
}

export const CUSTOM_API_PRESETS: CustomApiPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI 兼容',
    endpointMode: 'chat',
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o-mini',
    hint: '使用 /chat/completions + logprobs=true；需支持浏览器跨域或本地代理',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    endpointMode: 'ollama-generate',
    baseUrl: 'http://localhost:11434',
    modelName: 'qwen2.5:0.5b',
    hint: '使用 Ollama 原生 /api/generate + logprobs + raw；需设置 OLLAMA_ORIGINS="*" 允许浏览器直连',
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp / vLLM',
    endpointMode: 'completions',
    baseUrl: 'http://localhost:8080/v1',
    modelName: 'default',
    hint: '原生支持 /completions + logprobs，最贴合原始自回归续写分布',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek / SiliconFlow',
    endpointMode: 'chat',
    baseUrl: 'https://api.deepseek.com/v1',
    modelName: 'deepseek-chat',
    hint: '兼容 OpenAI Chat Completions logprobs 格式',
  },
];

const CONFIG_STORAGE_KEY = 'word2real.custom_api_config.v1';
const KEY_SESSION_STORAGE = 'word2real.custom_api_key.session.v1';
const KEY_LOCAL_STORAGE = 'word2real.custom_api_key.local.v1';
const PROFILES_STORAGE_KEY = 'word2real.custom_api_profiles.v2';
const PROFILE_KEY_PREFIX = 'word2real.custom_api_key.v2.';

export function getCustomProfileSignature(p: CustomApiConfig): string {
  return `${p.baseUrl.trim()}|${p.modelName.trim()}|${p.endpointMode}|${p.topK}`;
}

export function getCustomProfileLabel(
  p: Pick<CustomApiProfile, 'label' | 'modelName' | 'presetId'>,
): string {
  const custom = p.label.trim();
  if (custom) return custom;
  const model = p.modelName.trim();
  if (model) return model;
  return '自定义服务';
}

export function getMaxTopKForConfig(
  config: Pick<CustomApiConfig, 'presetId' | 'endpointMode'>,
): number {
  if (
    config.endpointMode === 'ollama-generate' ||
    config.endpointMode === 'chat' ||
    config.presetId === 'openai' ||
    config.presetId === 'deepseek'
  ) {
    return 20;
  }
  return 100;
}

export function buildOllamaGenerateUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (/\/api\/generate$/i.test(clean)) return clean;
  if (/\/api$/i.test(clean)) return `${clean}/generate`;
  if (/\/v1$/i.test(clean)) return `${clean.slice(0, -3)}/api/generate`;
  return `${clean}/api/generate`;
}

export function createCustomApiProfile(
  presetId: CustomApiPresetId = 'ollama',
): CustomApiProfile {
  const preset =
    CUSTOM_API_PRESETS.find((p) => p.id === presetId) ?? CUSTOM_API_PRESETS[0];
  const uniqueSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: `profile-${uniqueSuffix}`,
    label: `${preset.label} · ${preset.modelName}`,
    presetId: preset.id,
    endpointMode: preset.endpointMode,
    baseUrl: preset.baseUrl,
    modelName: preset.modelName,
    apiKey: '',
    topK: preset.id === 'llamacpp' ? 64 : preset.id === 'ollama' ? 20 : 10,
    persistKeyInLocalStorage: false,
  };
}

export function loadStoredCustomApiConfig(): CustomApiConfig {
  const defaults: CustomApiConfig = {
    presetId: 'ollama',
    endpointMode: 'ollama-generate',
    baseUrl: 'http://localhost:11434',
    modelName: 'qwen2.5:0.5b',
    apiKey: '',
    topK: 20,
    persistKeyInLocalStorage: false,
  };

  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CustomApiConfig>;
      Object.assign(defaults, parsed);
    }
    const storedKey = defaults.persistKeyInLocalStorage
      ? window.localStorage.getItem(KEY_LOCAL_STORAGE)
      : window.sessionStorage.getItem(KEY_SESSION_STORAGE);
    if (storedKey) {
      defaults.apiKey = storedKey;
    }
  } catch {
    // ignore storage access issues
  }
  return defaults;
}

export function saveCustomApiConfig(config: CustomApiConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const { apiKey, ...withoutKey } = config;
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(withoutKey));
    if (config.persistKeyInLocalStorage) {
      window.localStorage.setItem(KEY_LOCAL_STORAGE, apiKey);
      window.sessionStorage.removeItem(KEY_SESSION_STORAGE);
    } else {
      window.sessionStorage.setItem(KEY_SESSION_STORAGE, apiKey);
      window.localStorage.removeItem(KEY_LOCAL_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

const CURRENT_PROFILES_SCHEMA_VERSION = 4;

function migrateLegacyOllamaProfile(
  base: CustomApiProfile,
  schemaVersion: number,
): CustomApiProfile {
  const isOllama =
    base.presetId === 'ollama' ||
    /localhost:11434|127\.0\.0\.1:11434/i.test(base.baseUrl);
  if (!isOllama || schemaVersion >= CURRENT_PROFILES_SCHEMA_VERSION) {
    return base;
  }

  let next = base;
  if (schemaVersion < 3 && next.endpointMode === 'completions') {
    const normalizedUrl =
      next.baseUrl.trim().replace(/\/v1\/?$/i, '') || 'http://localhost:11434';
    next = {
      ...next,
      endpointMode: 'ollama-generate',
      baseUrl: normalizedUrl,
    };
  }
  if (schemaVersion < 4 && next.topK === 10) {
    next = {
      ...next,
      topK: 20,
    };
  }
  return next;
}

export function loadStoredCustomApiProfiles(): {
  profiles: CustomApiProfile[];
  activeId: string;
} {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          schemaVersion?: number;
          profiles?: Array<Partial<CustomApiProfile>>;
          activeId?: string;
        };
        const storedSchema = Number(parsed.schemaVersion ?? 2);
        if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
          const restored: CustomApiProfile[] = parsed.profiles.map((item, idx) => {
            const id = item.id || `profile-${idx}`;
            const persist = Boolean(item.persistKeyInLocalStorage);
            const storageKey = `${PROFILE_KEY_PREFIX}${id}`;
            let apiKey = '';
            try {
              apiKey =
                (persist
                  ? window.localStorage.getItem(storageKey)
                  : window.sessionStorage.getItem(storageKey)) ?? '';
            } catch {
              apiKey = '';
            }
            const base: CustomApiProfile = migrateLegacyOllamaProfile(
              {
                id,
                label: item.label ?? '',
                presetId: item.presetId ?? 'custom',
                endpointMode: item.endpointMode ?? 'completions',
                baseUrl: item.baseUrl ?? '',
                modelName: item.modelName ?? '',
                apiKey,
                topK: Number.isFinite(Number(item.topK)) ? Number(item.topK) : 10,
                persistKeyInLocalStorage: persist,
              },
              storedSchema,
            );
            const presetMeta = CUSTOM_API_PRESETS.find((x) => x.id === base.presetId);
            if (
              presetMeta &&
              base.modelName.trim() &&
              base.modelName !== presetMeta.modelName &&
              base.label === `${presetMeta.label} · ${presetMeta.modelName}`
            ) {
              base.label = `${presetMeta.label} · ${base.modelName}`;
            }
            base.label = getCustomProfileLabel(base);
            return base;
          });
          const activeId = restored.some((p) => p.id === parsed.activeId)
            ? (parsed.activeId as string)
            : restored[0].id;
          return { profiles: restored, activeId };
        }
      }
    } catch {
      // Fall back to v1 migration
    }
  }

  const legacy = loadStoredCustomApiConfig();
  const presetMeta = CUSTOM_API_PRESETS.find((p) => p.id === legacy.presetId);
  const label = presetMeta
    ? `${presetMeta.label} · ${legacy.modelName || presetMeta.modelName}`
    : legacy.modelName.trim() || '默认服务';
  const fallback = migrateLegacyOllamaProfile(
    {
      ...legacy,
      id: 'default',
      label,
    },
    1,
  );
  return { profiles: [fallback], activeId: fallback.id };
}

export function saveCustomApiProfiles(
  profiles: CustomApiProfile[],
  activeId: string,
): void {
  if (typeof window === 'undefined') return;
  try {
    const stripped = profiles.map(({ apiKey: _key, ...rest }) => rest);
    window.localStorage.setItem(
      PROFILES_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: CURRENT_PROFILES_SCHEMA_VERSION,
        profiles: stripped,
        activeId,
      }),
    );
    for (const p of profiles) {
      const storageKey = `${PROFILE_KEY_PREFIX}${p.id}`;
      if (p.persistKeyInLocalStorage) {
        window.localStorage.setItem(storageKey, p.apiKey);
        window.sessionStorage.removeItem(storageKey);
      } else {
        window.sessionStorage.setItem(storageKey, p.apiKey);
        window.localStorage.removeItem(storageKey);
      }
    }
    const active = profiles.find((p) => p.id === activeId) ?? profiles[0];
    if (active) {
      saveCustomApiConfig(active);
    }
  } catch {
    // ignore storage errors
  }
}

export interface ApiTokenProb {
  token: string;
  prob: number;
}

export interface CustomApiTestResult {
  ok: boolean;
  latencyMs: number;
  hasLogprobs: boolean;
  tokens: ApiTokenProb[];
  message: string;
}

interface CustomApiState {
  prefix: string;
  inOtherFallback: boolean;
  fallbackState: Utf8GrammarState;
}

function formatApiTokenLabel(token: string): string {
  const clean = token.replace(/ /g, '␣').replace(/\n/g, '↵').replace(/\t/g, '⇥');
  return clean.length > 12 ? `${clean.slice(0, 11)}…` : clean;
}

export function extractTopLogprobsFromResponse(data: any): ApiTokenProb[] {
  const candidates: Array<{ token: string; logprob: number }> = [];

  // Format 0: Ollama native /api/generate -> root data.logprobs[0].top_logprobs
  if (Array.isArray(data?.logprobs) && data.logprobs.length > 0) {
    const first = data.logprobs[0];
    if (Array.isArray(first?.top_logprobs)) {
      for (const item of first.top_logprobs) {
        if (typeof item?.token === 'string' && typeof item?.logprob === 'number') {
          candidates.push({ token: item.token, logprob: item.logprob });
        }
      }
    } else if (typeof first?.token === 'string' && typeof first?.logprob === 'number') {
      candidates.push({ token: first.token, logprob: first.logprob });
    }
  }

  const choice = data?.choices?.[0];
  if (candidates.length === 0 && choice) {
    // Format A: /v1/chat/completions -> choice.logprobs.content[0].top_logprobs
    const chatTop = choice?.logprobs?.content?.[0]?.top_logprobs;
    if (Array.isArray(chatTop)) {
      for (const item of chatTop) {
        if (typeof item?.token === 'string' && typeof item?.logprob === 'number') {
          candidates.push({ token: item.token, logprob: item.logprob });
        }
      }
    }

    // Format B: /v1/completions -> choice.logprobs.top_logprobs[0] (Record<string, number>)
    const compTop = choice?.logprobs?.top_logprobs?.[0];
    if (
      candidates.length === 0 &&
      compTop &&
      typeof compTop === 'object' &&
      !Array.isArray(compTop)
    ) {
      for (const [tok, lp] of Object.entries(compTop)) {
        if (typeof lp === 'number') {
          candidates.push({ token: tok, logprob: lp });
        }
      }
    }

    // Format C: llama.cpp native completion_probabilities inside choice
    const choiceProbs = choice?.completion_probabilities?.[0]?.probs;
    if (candidates.length === 0 && Array.isArray(choiceProbs)) {
      for (const item of choiceProbs) {
        const tok = item?.tok_str ?? item?.token;
        const prob = item?.prob;
        if (typeof tok === 'string' && typeof prob === 'number' && prob > 0) {
          candidates.push({ token: tok, logprob: Math.log(prob) });
        }
      }
    }
  }

  // Format C (root fallback): llama.cpp native completion_probabilities
  const rootProbs = data?.completion_probabilities?.[0]?.probs;
  if (candidates.length === 0 && Array.isArray(rootProbs)) {
    for (const item of rootProbs) {
      const tok = item?.tok_str ?? item?.token;
      const prob = item?.prob;
      if (typeof tok === 'string' && typeof prob === 'number' && prob > 0) {
        candidates.push({ token: tok, logprob: Math.log(prob) });
      }
    }
  }

  // Deduplicate empty/replacement tokens and duplicate token strings
  const merged = new Map<string, number>();
  for (const c of candidates) {
    if (!c.token || c.token.length === 0 || c.token.includes('\uFFFD')) continue;
    const p = Math.exp(c.logprob);
    if (!Number.isFinite(p) || p <= 0) continue;
    merged.set(c.token, (merged.get(c.token) ?? 0) + p);
  }

  const list: ApiTokenProb[] = [];
  for (const [token, prob] of merged.entries()) {
    list.push({ token, prob });
  }
  list.sort((a, b) => b.prob - a.prob || (a.token < b.token ? -1 : 1));
  return list;
}

const ollamaNoThinkUnsupported = new Set<string>();

export function resetOllamaThinkCache(): void {
  ollamaNoThinkUnsupported.clear();
}

async function extractHttpErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text);
      return parsed?.error?.message || parsed?.error || parsed?.message || text;
    } catch {
      return text;
    }
  } catch {
    return '';
  }
}

async function fetchNextTokenLogprobs(
  config: CustomApiConfig,
  prefix: string,
  signal?: AbortSignal,
): Promise<{ tokens: ApiTokenProb[]; hasLogprobs: boolean }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  let response: Response;

  if (config.endpointMode === 'ollama-generate') {
    const url = buildOllamaGenerateUrl(config.baseUrl);
    const modelKey = `${url}|${config.modelName.trim()}`;
    const sendOllama = (includeThinkFalse: boolean) =>
      fetch(url, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model: config.modelName.trim(),
          prompt: prefix.length > 0 ? prefix : '\n',
          stream: false,
          raw: true,
          ...(includeThinkFalse ? { think: false } : {}),
          logprobs: true,
          top_logprobs: Math.min(getMaxTopKForConfig(config), Math.max(1, config.topK)),
          options: {
            num_predict: 1,
            temperature: 1,
          },
        }),
      });

    const tryThinkFalse = !ollamaNoThinkUnsupported.has(modelKey);
    response = await sendOllama(tryThinkFalse);
    if (!response.ok) {
      const detail = await extractHttpErrorDetail(response);
      if (
        tryThinkFalse &&
        response.status === 400 &&
        /does not support thinking|thinking|unknown field.*think/i.test(detail)
      ) {
        ollamaNoThinkUnsupported.add(modelKey);
        response = await sendOllama(false);
        if (!response.ok) {
          const retryDetail = await extractHttpErrorDetail(response);
          throw new Error(
            `HTTP ${response.status} ${response.statusText}${retryDetail ? `: ${retryDetail}` : ''}`,
          );
        }
      } else {
        throw new Error(
          `HTTP ${response.status} ${response.statusText}${detail ? `: ${detail}` : ''}`,
        );
      }
    }
  } else {
    const base = config.baseUrl.trim().replace(/\/+$/, '');
    const url =
      config.endpointMode === 'completions' ? `${base}/completions` : `${base}/chat/completions`;
    const clampedK = Math.min(getMaxTopKForConfig(config), Math.max(1, config.topK));

    const body =
      config.endpointMode === 'completions'
        ? {
            model: config.modelName.trim(),
            prompt: prefix.length > 0 ? prefix : '\n',
            max_tokens: 1,
            temperature: 1,
            logprobs: clampedK,
            ...(config.presetId === 'llamacpp' ? { n_probs: clampedK } : {}),
            echo: false,
          }
        : {
            model: config.modelName.trim(),
            messages: [
              {
                role: 'system',
                content:
                  'Continue the raw text immediately in the same language without repeating it.',
              },
              {
                role: 'user',
                content: prefix.length > 0 ? prefix : '\n',
              },
            ],
            max_tokens: 1,
            temperature: 1,
            logprobs: true,
            top_logprobs: clampedK,
          };

    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const detail = await extractHttpErrorDetail(response);
      throw new Error(
        `HTTP ${response.status} ${response.statusText}${detail ? `: ${detail}` : ''}`,
      );
    }
  }

  const data = await response.json();
  const tokens = extractTopLogprobsFromResponse(data);
  return {
    tokens,
    hasLogprobs: tokens.length > 0,
  };
}

export async function testCustomService(config: CustomApiConfig): Promise<CustomApiTestResult> {
  const start = performance.now();
  try {
    const res = await fetchNextTokenLogprobs(config, 'Compression is');
    const latencyMs = Math.round(performance.now() - start);
    if (!res.hasLogprobs) {
      const isOllamaCompat =
        config.endpointMode === 'completions' && /11434|ollama/i.test(config.baseUrl);
      return {
        ok: true,
        latencyMs,
        hasLogprobs: false,
        tokens: [],
        message: isOllamaCompat
          ? '接口连通成功，但 Ollama 的 OpenAI 兼容接口会忽略 logprobs 参数，请将协议切换为「Ollama 原生 (/api/generate)」。'
          : '接口连通成功，但未返回 top_logprobs 分布。编码时将自动走本地上下文回退编码；建议确认服务端开启了 logprobs 支持。',
      };
    }
    return {
      ok: true,
      latencyMs,
      hasLogprobs: true,
      tokens: res.tokens,
      message: `连接成功（${latencyMs} ms），获取到 ${res.tokens.length} 个候选 Top-K 词元概率。`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const raw = err instanceof Error ? err.message : String(err);
    const isNetwork =
      err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(raw);
    const hint = isNetwork
      ? `无法连接 ${config.baseUrl}（可能是服务未启动、HTTPS 页面访问 HTTP、或服务端未开启浏览器 CORS 跨域头）。Ollama 请设置 OLLAMA_ORIGINS="*"`
      : raw;
    return {
      ok: false,
      latencyMs,
      hasLogprobs: false,
      tokens: [],
      message: hint,
    };
  }
}

export interface ExpandedApiToken extends ApiTokenProb {
  isPrefixRollup: boolean;
}

/**
 * Symmetrically split a fraction (15%) of each multi-character Top-K token's probability
 * across its proper prefixes (length-weighted, capped at 8 chars) so single-character or
 * sub-phrase predictions match directly without triggering OTHER + UTF-8 fallback.
 */
export function expandTokensWithPrefixRollup(tokens: ApiTokenProb[]): ExpandedApiToken[] {
  const exactSet = new Set<string>();
  const probMap = new Map<string, number>();

  for (const item of tokens) {
    if (!item.token || item.token.includes('\uFFFD') || !Number.isFinite(item.prob) || item.prob <= 0) {
      continue;
    }
    exactSet.add(item.token);
    const chars = Array.from(item.token);
    const prefixLimit = Math.min(8, chars.length - 1);

    if (prefixLimit <= 0) {
      probMap.set(item.token, (probMap.get(item.token) ?? 0) + item.prob);
      continue;
    }

    const exactShare = item.prob * 0.85;
    probMap.set(item.token, (probMap.get(item.token) ?? 0) + exactShare);

    const prefixBudget = item.prob * 0.15;
    const weightSum = (prefixLimit * (prefixLimit + 1)) / 2;
    for (let k = 1; k <= prefixLimit; k += 1) {
      const sub = chars.slice(0, k).join('');
      if (!sub || sub.includes('\uFFFD')) continue;
      const share = prefixBudget * (k / weightSum);
      probMap.set(sub, (probMap.get(sub) ?? 0) + share);
    }
  }

  const result: ExpandedApiToken[] = [];
  for (const [token, prob] of probMap.entries()) {
    if (prob <= 0 || !Number.isFinite(prob)) continue;
    result.push({
      token,
      prob,
      isPrefixRollup: !exactSet.has(token),
    });
  }
  result.sort((a, b) => b.prob - a.prob || (a.token < b.token ? -1 : a.token > b.token ? 1 : 0));
  return result;
}

class CustomApiDistribution implements ModelDistribution {
  readonly totalWeight: bigint;
  readonly vocabLabel: string;
  private readonly ranges: DistributionSymbolRange[];
  private readonly byId = new Map<string, DistributionSymbolRange>();
  readonly topTokens: Array<{ id: string; token: string; range: DistributionSymbolRange }>;

  constructor(tokens: ApiTokenProb[], modelName: string) {
    const SCALE = 1_000_000;
    const expanded = expandTokensWithPrefixRollup(tokens);
    const rawSum = expanded.reduce((acc, t) => acc + t.prob, 0);
    // Reserve at least 2% for OTHER_FALLBACK and 1% for EOF
    const eofWeight = 15_000;
    const otherWeight = Math.max(
      25_000,
      rawSum > 0 && rawSum < 0.96 ? Math.round((1 - rawSum) * SCALE) : 35_000,
    );
    const availableForTokens = Math.max(10_000, SCALE - eofWeight - otherWeight);

    const ranges: DistributionSymbolRange[] = [];
    const topList: Array<{ id: string; token: string; range: DistributionSymbolRange }> = [];
    let cum = 0n;

    if (expanded.length > 0 && rawSum > 0) {
      for (const item of expanded) {
        const wNum = Math.max(1, Math.round((item.prob / rawSum) * availableForTokens));
        const weight = BigInt(wNum);
        const id = `tok:${item.token}`;
        const range: DistributionSymbolRange = {
          id,
          label: formatApiTokenLabel(item.token),
          displayName: item.isPrefixRollup
            ? `API 前缀 '${item.token}'`
            : `API Token '${item.token}'`,
          cLow: cum,
          cHigh: cum + weight,
          weight,
        };
        ranges.push(range);
        this.byId.set(id, range);
        topList.push({ id, token: item.token, range });
        cum += weight;
      }
    }

    const eofRange: DistributionSymbolRange = {
      id: 'EOF',
      label: 'EOF',
      displayName: 'EOF (文本结束符)',
      cLow: cum,
      cHigh: cum + BigInt(eofWeight),
      weight: BigInt(eofWeight),
      isEof: true,
    };
    ranges.push(eofRange);
    this.byId.set('EOF', eofRange);
    cum += BigInt(eofWeight);

    const otherFinalWeight = BigInt(otherWeight);
    const otherRange: DistributionSymbolRange = {
      id: 'OTHER_FALLBACK',
      label: 'OTHER',
      displayName: 'OTHER (未命中 Top-K · 上下文字符回退)',
      cLow: cum,
      cHigh: cum + otherFinalWeight,
      weight: otherFinalWeight,
      isEscape: true,
    };
    ranges.push(otherRange);
    this.byId.set('OTHER_FALLBACK', otherRange);
    cum += otherFinalWeight;

    this.ranges = ranges;
    this.topTokens = topList;
    this.totalWeight = cum;
    this.vocabLabel = `API (${modelName} · Top-${tokens.length} + 回退)`;
  }

  getSymbolRange(symbolId: string): DistributionSymbolRange {
    const found = this.byId.get(symbolId);
    if (!found) {
      throw new Error(`未知 API 符号: ${symbolId}`);
    }
    return found;
  }

  findSymbolAtTarget(target: bigint): DistributionSymbolRange {
    for (const r of this.ranges) {
      if (target >= r.cLow && target < r.cHigh) return r;
    }
    return this.ranges[this.ranges.length - 1];
  }

  buildVisualSegments(chosenId: string, maxSegments = 64): VisualSegment[] {
    const totalNum = Number(this.totalWeight);
    const toSegment = (r: DistributionSymbolRange): VisualSegment => {
      const startFrac = Number(r.cLow) / totalNum;
      const endFrac = Number(r.cHigh) / totalNum;
      return {
        id: r.id,
        label: r.label,
        displayName: r.displayName,
        startFrac,
        endFrac,
        prob: endFrac - startFrac,
        isSelected: r.id === chosenId,
        isEof: r.isEof,
        isEscape: r.isEscape,
      };
    };

    if (this.ranges.length <= maxSegments) {
      return this.ranges.map(toSegment);
    }

    const collapsedSeg = (id: string, cLow: bigint, cHigh: bigint): VisualSegment => {
      const startFrac = Number(cLow) / totalNum;
      const endFrac = Number(cHigh) / totalNum;
      return {
        id,
        label: '其他候选',
        displayName: '低概率候选区间',
        startFrac,
        endFrac,
        prob: endFrac - startFrac,
        isSelected: false,
        isEscape: true,
      };
    };

    const tokenRanges = this.ranges.slice(0, -2);
    const eofRange = this.ranges[this.ranges.length - 2];
    const otherRange = this.ranges[this.ranges.length - 1];
    const headLimit = Math.max(1, Math.min(tokenRanges.length, maxSegments - 5));

    const segments: VisualSegment[] = tokenRanges.slice(0, headLimit).map(toSegment);
    const headEnd = tokenRanges[headLimit - 1]?.cHigh ?? 0n;
    const chosenTokenIdx = tokenRanges.findIndex((r) => r.id === chosenId);

    if (chosenTokenIdx >= headLimit) {
      const chosenRange = tokenRanges[chosenTokenIdx];
      if (chosenRange.cLow > headEnd) {
        segments.push(collapsedSeg('REST_BEFORE', headEnd, chosenRange.cLow));
      }
      segments.push(toSegment(chosenRange));
      if (eofRange.cLow > chosenRange.cHigh) {
        segments.push(collapsedSeg('REST_AFTER', chosenRange.cHigh, eofRange.cLow));
      }
    } else if (eofRange.cLow > headEnd) {
      segments.push(collapsedSeg('REST_TOKENS', headEnd, eofRange.cLow));
    }

    segments.push(toSegment(eofRange));
    segments.push(toSegment(otherRange));
    return segments;
  }

  getTopCandidates(chosenId: string, topN = 8): CandidateProb[] {
    const totalNum = Number(this.totalWeight);
    const slice = this.ranges.slice(0, topN);
    if (!slice.some((r) => r.id === chosenId)) {
      const chosen = this.byId.get(chosenId);
      if (chosen) slice[slice.length - 1] = chosen;
    }
    return slice.map((r) => {
      const prob = Number(r.weight) / totalNum;
      return {
        id: r.id,
        label: r.label,
        displayName: r.displayName,
        prob,
        bits: prob > 0 ? -Math.log2(prob) : 0,
        isChosen: r.id === chosenId,
      };
    });
  }
}

export class CustomApiModel implements ProbabilityModel {
  readonly id = 'custom-api' as const;
  readonly subtitle = 'OpenAI / Ollama / vLLM 兼容 Top-K 混合算术编码';
  readonly isAsync = true;

  get name(): string {
    const label = this.profileLabel.trim();
    if (label) return `自定义 · ${label}`;
    const model = this.config.modelName.trim();
    return model ? `自定义 · ${model}` : '自定义服务';
  }

  private config: CustomApiConfig;
  private profileLabel: string;
  private fallbackModel = new ContextNgramModel();
  private prefixCache = new Map<string, ApiTokenProb[]>();
  private activeSignal: AbortSignal | undefined;

  constructor(initialConfig: CustomApiConfig | CustomApiProfile = loadStoredCustomApiConfig()) {
    this.config = initialConfig;
    this.profileLabel = 'label' in initialConfig ? initialConfig.label : '';
  }

  getConfig(): CustomApiConfig {
    return this.config;
  }

  setConfig(next: CustomApiConfig): void {
    this.config = { ...next };
    if ('label' in next && typeof (next as Partial<CustomApiProfile>).label === 'string') {
      this.profileLabel = (next as Partial<CustomApiProfile>).label ?? '';
    }
    this.prefixCache.clear();
    saveCustomApiConfig(this.config);
  }

  setProfile(profile: CustomApiProfile): void {
    this.config = { ...profile };
    this.profileLabel = profile.label;
    this.prefixCache.clear();
  }

  setAbortSignal(signal?: AbortSignal): void {
    this.activeSignal = signal;
  }

  clearSessionCache(): void {
    this.prefixCache.clear();
  }

  isReady(): boolean {
    return Boolean(this.config.baseUrl.trim() && this.config.modelName.trim());
  }

  createInitialState(): CustomApiState {
    if (!this.isReady()) {
      throw new Error('请先配置自定义模型服务的 Base URL 与模型名称。');
    }
    return {
      prefix: '',
      inOtherFallback: false,
      fallbackState: createInitialUtf8State(),
    };
  }

  async getDistribution(state: unknown): Promise<ModelDistribution> {
    const s = state as CustomApiState;
    if (s.inOtherFallback) {
      return this.fallbackModel.getDistribution(s.fallbackState);
    }

    const cacheKey = `${this.config.endpointMode}|${this.config.baseUrl}|${this.config.modelName}|${this.config.topK}|${s.prefix}`;
    let tokens = this.prefixCache.get(cacheKey);
    if (!tokens) {
      const res = await fetchNextTokenLogprobs(this.config, s.prefix, this.activeSignal);
      tokens = res.tokens;
      this.prefixCache.set(cacheKey, tokens);
    }

    return new CustomApiDistribution(tokens, this.config.modelName);
  }

  pickNextEncodeSymbol(
    state: unknown,
    remainingText: string,
    remainingBytes: Uint8Array,
    byteOffset: number,
    dist: ModelDistribution,
  ) {
    const s = state as CustomApiState;
    if (s.inOtherFallback) {
      const pick = this.fallbackModel.pickNextEncodeSymbol(
        s.fallbackState,
        remainingText,
        remainingBytes,
        byteOffset,
      );
      const nextFallback = pick.nextState;
      const finishedChar = nextFallback.phase === 'top' && pick.consumedBytes > 0;
      return {
        symbolId: pick.symbolId,
        consumedBytes: pick.consumedBytes,
        consumedChars: pick.consumedChars,
        nextState: {
          prefix: finishedChar ? nextFallback.decodedPrefix : s.prefix,
          inOtherFallback: !finishedChar,
          fallbackState: nextFallback,
        } satisfies CustomApiState,
      };
    }

    if (remainingText.length === 0) {
      return {
        symbolId: 'EOF',
        consumedBytes: 0,
        consumedChars: 0,
        nextState: s,
      };
    }

    // Match longest Top-K token that prefixes remainingText
    if (dist instanceof CustomApiDistribution) {
      let best: { id: string; token: string } | null = null;
      for (const item of dist.topTokens) {
        if (remainingText.startsWith(item.token)) {
          if (!best || item.token.length > best.token.length) {
            best = { id: item.id, token: item.token };
          }
        }
      }
      if (best) {
        const consumedBytes = new TextEncoder().encode(best.token).length;
        return {
          symbolId: best.id,
          consumedBytes,
          consumedChars: best.token.length,
          nextState: {
            prefix: s.prefix + best.token,
            inOtherFallback: false,
            fallbackState: {
              ...createInitialUtf8State(),
              decodedPrefix: s.prefix + best.token,
            },
          } satisfies CustomApiState,
        };
      }
    }

    // Fallback into OTHER -> ContextNgramModel
    return {
      symbolId: 'OTHER_FALLBACK',
      consumedBytes: 0,
      consumedChars: 0,
      nextState: {
        prefix: s.prefix,
        inOtherFallback: true,
        fallbackState: {
          ...createInitialUtf8State(),
          decodedPrefix: s.prefix,
        },
      } satisfies CustomApiState,
    };
  }

  advanceDecodeState(state: unknown, chosenRange: DistributionSymbolRange) {
    const s = state as CustomApiState;
    if (s.inOtherFallback) {
      const adv = this.fallbackModel.advanceDecodeState(s.fallbackState, chosenRange);
      const nextFallback = adv.nextState;
      const finishedChar = nextFallback.phase === 'top' && adv.emittedText.length > 0;
      return {
        emittedText: adv.emittedText,
        isEof: adv.isEof,
        nextState: {
          prefix: finishedChar ? nextFallback.decodedPrefix : s.prefix,
          inOtherFallback: !finishedChar,
          fallbackState: nextFallback,
        } satisfies CustomApiState,
      };
    }

    if (chosenRange.isEof || chosenRange.id === 'EOF') {
      return {
        emittedText: '',
        isEof: true,
        nextState: s,
      };
    }

    if (chosenRange.id === 'OTHER_FALLBACK') {
      return {
        emittedText: '',
        isEof: false,
        nextState: {
          prefix: s.prefix,
          inOtherFallback: true,
          fallbackState: {
            ...createInitialUtf8State(),
            decodedPrefix: s.prefix,
          },
        } satisfies CustomApiState,
      };
    }

    const token = chosenRange.id.startsWith('tok:') ? chosenRange.id.slice(4) : '';
    return {
      emittedText: token,
      isEof: false,
      nextState: {
        prefix: s.prefix + token,
        inOtherFallback: false,
        fallbackState: {
          ...createInitialUtf8State(),
          decodedPrefix: s.prefix + token,
        },
      } satisfies CustomApiState,
    };
  }
}
