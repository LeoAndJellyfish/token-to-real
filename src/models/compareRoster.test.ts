import { describe, expect, it } from 'vitest';
import {
  buildCompareContestants,
  getFreshCompareEntry,
  makeCompareCacheKey,
  orderLocalLlmQueue,
  type CompareCacheEntry,
} from './compareRoster';
import {
  CustomApiModel,
  createCustomApiProfile,
  getCustomProfileSignature,
  type CustomApiProfile,
} from './customApiModel';
import type { EncodeResult } from './types';

function makeStubResult(modelName: string, inputText: string, bits: number): EncodeResult {
  return {
    modelId: 'browser-llm',
    modelName,
    inputText,
    steps: [],
    finalInterval: { L: 0n, H: 1n, D: 2n },
    shortestDecimal: '0.5',
    shortestDecimalRational: { num: 1n, den: 2n },
    shortestBinary: '0.1',
    shortestBinaryBits: bits,
    shortestBinaryRational: { num: 1n, den: 2n },
    totalShannonBits: bits,
    rawUtf8Bytes: inputText.length || 1,
    rawUtf8Bits: (inputText.length || 1) * 8,
    compressionRatio: bits / ((inputText.length || 1) * 8),
    roundTripVerified: true,
    elapsedMs: 1,
  };
}

describe('compareRoster & CustomApiProfile multi-model helpers', () => {
  it('orders local LLM queue with already-loaded model first without mutating input', () => {
    const baseProfile: CustomApiProfile = {
      ...createCustomApiProfile('ollama'),
      id: 'p1',
      label: 'Ollama Qwen',
    };
    const contestants = buildCompareContestants([], [baseProfile]);
    const llms = contestants.filter((c) => c.kind === 'llm');
    expect(llms.length).toBeGreaterThanOrEqual(3);

    const snapshotOrder = llms.map((c) => c.repoId);
    const reordered = orderLocalLlmQueue(
      llms,
      'onnx-community/Qwen2.5-0.5B-Instruct',
    );

    expect(llms.map((c) => c.repoId)).toEqual(snapshotOrder);
    expect(reordered[0].repoId).toBe('onnx-community/Qwen2.5-0.5B-Instruct');
    expect(reordered.length).toBe(llms.length);
  });

  it('deduplicates preset & custom HF repos and preserves multi-profile configs', () => {
    const p1: CustomApiProfile = {
      ...createCustomApiProfile('ollama'),
      id: 'p1',
      label: '本地 Ollama',
    };
    const p2: CustomApiProfile = {
      ...createCustomApiProfile('deepseek'),
      id: 'p2',
      label: 'DeepSeek API',
    };
    const all = buildCompareContestants(
      [
        'Xenova/distilgpt2', // duplicate preset
        '  onnx-community/Custom-Repo  ',
        'onnx-community/Custom-Repo', // duplicate custom
        '',
      ],
      [p1, p2],
    );

    const llms = all.filter((c) => c.kind === 'llm');
    const customs = all.filter((c) => c.kind === 'custom');
    expect(llms).toHaveLength(4);
    expect(llms[3].repoId).toBe('onnx-community/Custom-Repo');
    expect(customs).toHaveLength(2);
    expect(customs.map((c) => c.label)).toEqual(['本地 Ollama', 'DeepSeek API']);
  });

  it('enforces exact (sampleText, configSignature) freshness on cached compare results', () => {
    const p1: CustomApiProfile = {
      ...createCustomApiProfile('ollama'),
      id: 'p1',
      label: '本地 Ollama',
      modelName: 'qwen2.5:0.5b',
    };
    const contestants = buildCompareContestants([], [p1]);
    const customContestant = contestants.find((c) => c.key === 'custom:p1')!;

    const cache: Record<string, CompareCacheEntry> = {
      [makeCompareCacheKey('Hello', customContestant.key)]: {
        contestantKey: customContestant.key,
        sampleText: 'Hello',
        configSignature: customContestant.configSignature,
        result: makeStubResult('自定义 · 本地 Ollama', 'Hello', 16),
      },
    };

    expect(getFreshCompareEntry(cache, 'Hello', customContestant)?.shortestBinaryBits).toBe(16);
    expect(getFreshCompareEntry(cache, 'Hello 世界', customContestant)).toBeNull();

    const updatedProfile: CustomApiProfile = { ...p1, modelName: 'qwen2.5:7b' };
    const updatedContestant = buildCompareContestants([], [updatedProfile]).find(
      (c) => c.key === 'custom:p1',
    )!;
    expect(getCustomProfileSignature(updatedProfile)).not.toBe(
      customContestant.configSignature,
    );
    expect(getFreshCompareEntry(cache, 'Hello', updatedContestant)).toBeNull();
  });

  it('formats CustomApiModel name from active profile label and modelName', () => {
    const profile: CustomApiProfile = {
      ...createCustomApiProfile('openai'),
      id: 'p-openai',
      label: 'GPT-4o mini',
      modelName: 'gpt-4o-mini',
    };
    const model = new CustomApiModel(profile);
    expect(model.name).toBe('自定义 · GPT-4o mini');

    model.setProfile({ ...profile, label: '  ', modelName: 'llama3.2' });
    expect(model.name).toBe('自定义 · llama3.2');
  });
});
