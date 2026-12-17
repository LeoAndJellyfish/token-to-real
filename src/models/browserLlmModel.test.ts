import { describe, expect, it } from 'vitest';
import {
  BROWSER_LLM_PRESETS,
  BrowserLlmModel,
  getLlmShortLabel,
} from './browserLlmModel';

describe('BrowserLlmModel lifecycle state invariants', () => {
  it('resolves short display labels for presets and custom Hugging Face repos', () => {
    expect(getLlmShortLabel(BROWSER_LLM_PRESETS[0].id)).toBe('DistilGPT-2');
    expect(getLlmShortLabel(BROWSER_LLM_PRESETS[1].id)).toBe('SmolLM2-135M');
    expect(getLlmShortLabel(BROWSER_LLM_PRESETS[2].id)).toBe('Qwen2.5-0.5B');
    expect(getLlmShortLabel('  onnx-community/Custom-Model-1B  ')).toBe('Custom-Model-1B');
    expect(getLlmShortLabel('   ')).toBe('');
  });

  it('starts strictly idle with null loadedModelId and refuses inference before loading', async () => {
    const model = new BrowserLlmModel();
    const state = model.getState();

    expect(state.status).toBe('idle');
    expect(state.modelId).toBe('');
    expect(state.loadedModelId).toBeNull();
    expect(state.loadedLabel).toBeNull();
    expect(state.loadingModelId).toBeNull();
    expect(model.isReady()).toBe(false);
    expect(model.name).toBe('本地 LLM');
    expect(() => model.createInitialState()).toThrow();

    await model.unloadModel();
    expect(model.getState().status).toBe('idle');
    expect(model.getState().loadedModelId).toBeNull();
  });
});
