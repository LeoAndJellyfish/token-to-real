import type { StreamingRealPreview } from '../core/arithmetic';

export type ModelId =
  | 'uniform'
  | 'unigram'
  | 'context-ngram'
  | 'browser-llm'
  | 'custom-api';

export interface Rational {
  num: bigint;
  den: bigint;
}

export interface VisualSegment {
  id: string;
  label: string;
  displayName: string;
  startFrac: number;
  endFrac: number;
  prob: number;
  isSelected: boolean;
  isEof?: boolean;
  isEscape?: boolean;
}

export interface CandidateProb {
  id: string;
  label: string;
  displayName: string;
  prob: number;
  bits: number;
  isChosen: boolean;
}

export interface DistributionSymbolRange {
  id: string;
  label: string;
  displayName: string;
  cLow: bigint;
  cHigh: bigint;
  weight: bigint;
  isEof?: boolean;
  isEscape?: boolean;
}

export interface ModelDistribution {
  totalWeight: bigint;
  vocabLabel: string;
  getSymbolRange(symbolId: string): DistributionSymbolRange;
  findSymbolAtTarget(target: bigint): DistributionSymbolRange;
  buildVisualSegments(chosenId: string, maxSegments?: number): VisualSegment[];
  getTopCandidates(chosenId: string, topN?: number): CandidateProb[];
}

export interface StepRecord {
  index: number;
  contextPreview: string;
  symbolId: string;
  symbolLabel: string;
  symbolDisplayName: string;
  isEof: boolean;
  isEscape: boolean;
  prob: number;
  surprisalBits: number;
  cLow: bigint;
  cHigh: bigint;
  totalWeight: bigint;
  subLowFrac: number;
  subHighFrac: number;
  intervalBefore: { L: bigint; H: bigint; D: bigint };
  intervalAfter: { L: bigint; H: bigint; D: bigint };
  globalLowApprox: number;
  globalHighApprox: number;
  visualSegments: VisualSegment[];
  topCandidates: CandidateProb[];
}

export interface EncodeResult {
  modelId: ModelId;
  modelName: string;
  inputText: string;
  steps: StepRecord[];
  finalInterval: { L: bigint; H: bigint; D: bigint };
  shortestDecimal: string;
  shortestDecimalRational: Rational;
  shortestBinary: string;
  shortestBinaryBits: number;
  shortestBinaryRational: Rational;
  totalShannonBits: number;
  rawUtf8Bytes: number;
  rawUtf8Bits: number;
  compressionRatio: number;
  roundTripVerified: boolean;
  roundTripDecodedText?: string;
  elapsedMs: number;
  note?: string;
}

export interface DecodeResult {
  modelId: ModelId;
  modelName: string;
  inputValueStr: string;
  inputRational: Rational;
  steps: StepRecord[];
  decodedText: string;
  terminatedByEof: boolean;
  finalInterval: { L: bigint; H: bigint; D: bigint };
  elapsedMs: number;
  note?: string;
}

export interface LiveEncodeStream {
  modelName: string;
  steps: StepRecord[];
  consumedBytes: number;
  totalBytes: number;
  totalShannonBits: number;
  intervalAfter: { L: bigint; H: bigint; D: bigint };
  preview: StreamingRealPreview;
  elapsedMs: number;
}

export interface LiveDecodeStream {
  modelName: string;
  steps: StepRecord[];
  maxSteps: number;
  decodedText: string;
  intervalAfter: { L: bigint; H: bigint; D: bigint };
  elapsedMs: number;
}

export interface LiveInspectorMeta {
  interval: { L: bigint; H: bigint; D: bigint };
  shannonBits?: number;
  rawUtf8Bits?: number;
  elapsedMs: number;
}

export interface ModelStreamChunk {
  symbolId: string;
  symbolLabel: string;
  symbolDisplayName: string;
  isEof: boolean;
  consumedLength: number;
}

export interface EncodePlanItem {
  symbolId: string;
  consumedChars: number;
  nextContext: unknown;
}

export interface ProbabilityModel {
  readonly id: ModelId;
  readonly name: string;
  readonly subtitle: string;
  readonly isAsync: boolean;
  isReady(): boolean;
  createInitialState(): Promise<unknown> | unknown;
  getDistribution(state: unknown): Promise<ModelDistribution> | ModelDistribution;
  pickNextEncodeSymbol(
    state: unknown,
    remainingText: string,
    remainingBytes: Uint8Array,
    byteOffset: number,
    dist: ModelDistribution,
  ): Promise<{
    symbolId: string;
    consumedBytes: number;
    consumedChars: number;
    nextState: unknown;
    labelOverride?: string;
    displayNameOverride?: string;
  }> | {
    symbolId: string;
    consumedBytes: number;
    consumedChars: number;
    nextState: unknown;
    labelOverride?: string;
    displayNameOverride?: string;
  };
  advanceDecodeState(
    state: unknown,
    chosenRange: DistributionSymbolRange,
  ): Promise<{
    emittedText: string;
    isEof: boolean;
    nextState: unknown;
    labelOverride?: string;
    displayNameOverride?: string;
  }> | {
    emittedText: string;
    isEof: boolean;
    nextState: unknown;
    labelOverride?: string;
    displayNameOverride?: string;
  };
}
