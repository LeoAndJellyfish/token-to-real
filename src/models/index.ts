import { BrowserLlmModel } from './browserLlmModel';
import { CustomApiModel } from './customApiModel';
import { ContextNgramModel, UniformModel, UnigramModel } from './lightweightModels';
import type { ModelId, ProbabilityModel } from './types';

export const uniformModel = new UniformModel();
export const unigramModel = new UnigramModel();
export const contextNgramModel = new ContextNgramModel();
export const browserLlmModel = new BrowserLlmModel();
export const customApiModel = new CustomApiModel();

export const MODEL_REGISTRY: Record<ModelId, ProbabilityModel> = {
  uniform: uniformModel,
  unigram: unigramModel,
  'context-ngram': contextNgramModel,
  'browser-llm': browserLlmModel,
  'custom-api': customApiModel,
};

export const MODEL_LIST: ProbabilityModel[] = [
  uniformModel,
  unigramModel,
  contextNgramModel,
  browserLlmModel,
  customApiModel,
];
