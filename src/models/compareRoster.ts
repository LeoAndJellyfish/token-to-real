import {
  BROWSER_LLM_PRESETS,
  getLlmShortLabel,
} from './browserLlmModel';
import {
  getCustomProfileLabel,
  getCustomProfileSignature,
  type CustomApiProfile,
} from './customApiModel';
import type { EncodeResult, ModelId } from './types';

export type CompareContestantKind = 'builtin' | 'llm' | 'custom';

export interface CompareContestant {
  key: string;
  kind: CompareContestantKind;
  modelId: ModelId;
  label: string;
  metaNote?: string;
  configSignature: string;
  repoId?: string;
  profile?: CustomApiProfile;
  isConfigured: boolean;
}

export interface CompareCacheEntry {
  contestantKey: string;
  sampleText: string;
  configSignature: string;
  result: EncodeResult;
}

export const DEFAULT_COMPARE_SELECTED_KEYS = [
  'builtin:uniform',
  'builtin:unigram',
  'builtin:context-ngram',
];

export function buildCompareContestants(
  customHfRepos: string[],
  customProfiles: CustomApiProfile[],
): CompareContestant[] {
  const builtins: CompareContestant[] = [
    {
      key: 'builtin:uniform',
      kind: 'builtin',
      modelId: 'uniform',
      label: '均匀分布',
      configSignature: 'builtin:uniform',
      isConfigured: true,
    },
    {
      key: 'builtin:unigram',
      kind: 'builtin',
      modelId: 'unigram',
      label: '静态字频',
      configSignature: 'builtin:unigram',
      isConfigured: true,
    },
    {
      key: 'builtin:context-ngram',
      kind: 'builtin',
      modelId: 'context-ngram',
      label: '上下文预测',
      configSignature: 'builtin:context-ngram',
      isConfigured: true,
    },
  ];

  const seenRepos = new Set<string>();
  const llms: CompareContestant[] = [];

  for (const preset of BROWSER_LLM_PRESETS) {
    seenRepos.add(preset.id);
    llms.push({
      key: `llm:${preset.id}`,
      kind: 'llm',
      modelId: 'browser-llm',
      label: preset.shortLabel,
      metaNote: preset.sizeNote,
      configSignature: preset.id,
      repoId: preset.id,
      isConfigured: true,
    });
  }

  for (const rawRepo of customHfRepos) {
    const repoId = rawRepo.trim();
    if (!repoId || seenRepos.has(repoId)) continue;
    seenRepos.add(repoId);
    llms.push({
      key: `llm:${repoId}`,
      kind: 'llm',
      modelId: 'browser-llm',
      label: getLlmShortLabel(repoId),
      metaNote: 'HF 自定义',
      configSignature: repoId,
      repoId,
      isConfigured: true,
    });
  }

  const customs: CompareContestant[] = customProfiles.map((profile) => ({
    key: `custom:${profile.id}`,
    kind: 'custom',
    modelId: 'custom-api',
    label: getCustomProfileLabel(profile),
    metaNote: `Top-${profile.topK}`,
    configSignature: getCustomProfileSignature(profile),
    profile,
    isConfigured: Boolean(profile.baseUrl.trim() && profile.modelName.trim()),
  }));

  return [...builtins, ...llms, ...customs];
}

export function makeCompareCacheKey(
  sampleText: string,
  contestantKey: string,
): string {
  return `${contestantKey}::${sampleText}`;
}

export function getFreshCompareEntry(
  cache: Record<string, CompareCacheEntry>,
  sampleText: string,
  contestant: CompareContestant,
): EncodeResult | null {
  const entry = cache[makeCompareCacheKey(sampleText, contestant.key)];
  if (!entry) return null;
  if (entry.sampleText !== sampleText) return null;
  if (entry.configSignature !== contestant.configSignature) return null;
  return entry.result;
}

export function orderLocalLlmQueue(
  pending: CompareContestant[],
  currentlyLoadedRepoId: string | null,
): CompareContestant[] {
  if (!currentlyLoadedRepoId || pending.length <= 1) {
    return [...pending];
  }
  const loadedFirst: CompareContestant[] = [];
  const rest: CompareContestant[] = [];
  for (const item of pending) {
    if (item.repoId === currentlyLoadedRepoId) {
      loadedFirst.push(item);
    } else {
      rest.push(item);
    }
  }
  return [...loadedFirst, ...rest];
}
