import { afterEach, describe, expect, it, vi } from 'vitest';
import { arithmeticDecode, arithmeticEncode } from '../core/arithmetic';
import {
  CustomApiModel,
  buildOllamaGenerateUrl,
  createCustomApiProfile,
  expandTokensWithPrefixRollup,
  extractTopLogprobsFromResponse,
  getMaxTopKForConfig,
  loadStoredCustomApiProfiles,
  resetOllamaThinkCache,
  type CustomApiProfile,
} from './customApiModel';

afterEach(() => {
  resetOllamaThinkCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Ollama /api/generate & CustomApiModel support', () => {
  it('normalizes Ollama base URLs cleanly across root, /v1, /api, and /api/generate forms', () => {
    expect(buildOllamaGenerateUrl('http://localhost:11434')).toBe(
      'http://localhost:11434/api/generate',
    );
    expect(buildOllamaGenerateUrl('http://localhost:11434/')).toBe(
      'http://localhost:11434/api/generate',
    );
    expect(buildOllamaGenerateUrl('http://localhost:11434/v1')).toBe(
      'http://localhost:11434/api/generate',
    );
    expect(buildOllamaGenerateUrl('http://localhost:11434/v1/')).toBe(
      'http://localhost:11434/api/generate',
    );
    expect(buildOllamaGenerateUrl('http://localhost:11434/api')).toBe(
      'http://localhost:11434/api/generate',
    );
    expect(buildOllamaGenerateUrl('http://localhost:11434/api/generate')).toBe(
      'http://localhost:11434/api/generate',
    );
  });

  it('extracts Top-K tokens across all 4 formats and filters invalid UTF-8 fragments', () => {
    // 1. Ollama native /api/generate root logprobs array
    const ollamaTokens = extractTopLogprobsFromResponse({
      model: 'qwen3.5:4b',
      logprobs: [
        {
          token: '今天',
          logprob: -0.2,
          top_logprobs: [
            { token: '今天', logprob: -0.2 },
            { token: '吃\uFFFD', logprob: -0.5 }, // partial fragment should be ignored
            { token: '中午', logprob: -1.1 },
          ],
        },
      ],
    });
    expect(ollamaTokens.map((t) => t.token)).toEqual(['今天', '中午']);

    // 2. OpenAI chat completions
    const chatTokens = extractTopLogprobsFromResponse({
      choices: [
        {
          logprobs: {
            content: [
              {
                top_logprobs: [
                  { token: 'world', logprob: -0.1 },
                  { token: '\uFFFD', logprob: -0.4 },
                  { token: 'there', logprob: -2.0 },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(chatTokens.map((t) => t.token)).toEqual(['world', 'there']);

    // 3. OpenAI completions
    const compTokens = extractTopLogprobsFromResponse({
      choices: [
        {
          logprobs: {
            top_logprobs: [{ hello: -0.3, hi: -1.4 }],
          },
        },
      ],
    });
    expect(compTokens.map((t) => t.token)).toEqual(['hello', 'hi']);

    // 4. llama.cpp native completion_probabilities
    const llamaTokens = extractTopLogprobsFromResponse({
      completion_probabilities: [
        {
          probs: [
            { tok_str: '汉堡', prob: 0.7 },
            { tok_str: '面条', prob: 0.2 },
          ],
        },
      ],
    });
    expect(llamaTokens.map((t) => t.token)).toEqual(['汉堡', '面条']);
  });

  it('round-trips Chinese text via Ollama /api/generate with direct tokens and OTHER fallback', async () => {
    const requests: Array<{ url: string; body: any }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const body = JSON.parse(String(init?.body ?? '{}'));
        requests.push({ url, body });

        const topByPrompt: Record<string, Array<{ token: string; logprob: number }>> = {
          '\n': [
            { token: '今天', logprob: -0.3 },
            { token: '我', logprob: -0.9 },
          ],
          今天: [
            { token: '中午', logprob: -0.2 },
            { token: '早上', logprob: -1.6 },
          ],
          今天中午: [
            { token: '吃', logprob: -0.15 },
            { token: '去', logprob: -2.0 },
          ],
          // Misses Top-K for '汉堡' deliberately so OTHER_FALLBACK path is also exercised
          今天中午吃: [{ token: '饭', logprob: -0.4 }],
          今天中午吃汉: [{ token: '堡', logprob: -0.1 }],
          今天中午吃汉堡: [{ token: '。', logprob: -0.2 }],
        };

        const list = topByPrompt[body.prompt] ?? [{ token: ' ', logprob: -0.5 }];
        return new Response(
          JSON.stringify({
            model: body.model,
            done: true,
            logprobs: [{ token: list[0].token, logprob: list[0].logprob, top_logprobs: list }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const profile: CustomApiProfile = {
      ...createCustomApiProfile('ollama'),
      baseUrl: 'http://localhost:11434/v1',
      modelName: 'qwen3.5:4b',
      topK: 20,
    };
    const model = new CustomApiModel(profile);
    const inputText = '今天中午吃汉堡';

    const encoded = await arithmeticEncode(model, inputText);
    expect(encoded.roundTripVerified).toBe(true);

    const symbolLabels = encoded.steps.map((s) => s.symbolLabel);
    expect(symbolLabels).toContain('今天');
    expect(symbolLabels).toContain('中午');
    expect(symbolLabels).toContain('吃');
    expect(symbolLabels).toContain('OTHER');
    expect(symbolLabels).toContain('堡');

    // Verify wire protocol payload flags
    expect(requests[0].url).toBe('http://localhost:11434/api/generate');
    expect(requests[0].body).toMatchObject({
      model: 'qwen3.5:4b',
      prompt: '\n',
      stream: false,
      raw: true,
      think: false,
      logprobs: true,
      top_logprobs: 20,
      options: { num_predict: 1, temperature: 1 },
    });

    const decoded = await arithmeticDecode(model, encoded.shortestDecimalRational, {
      maxSteps: encoded.steps.length + 4,
    });
    expect(decoded.decodedText).toBe(inputText);
    expect(decoded.terminatedByEof).toBe(true);
  });

  it('transparently retries without think=false and caches model capability on 400 error', async () => {
    const callPayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        callPayloads.push(body);

        if ('think' in body) {
          return new Response(
            JSON.stringify({ error: '"qwen2.5:0.5b" does not support thinking' }),
            { status: 400, statusText: 'Bad Request' },
          );
        }

        const top =
          body.prompt === '\n'
            ? [{ token: 'hi', logprob: -0.2 }]
            : [{ token: '!', logprob: -0.3 }];

        return new Response(
          JSON.stringify({
            logprobs: [{ token: top[0].token, logprob: top[0].logprob, top_logprobs: top }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const profile: CustomApiProfile = {
      ...createCustomApiProfile('ollama'),
      modelName: 'qwen2.5:0.5b',
    };
    const model = new CustomApiModel(profile);

    const encoded = await arithmeticEncode(model, 'hi!');
    expect(encoded.steps.map((s) => s.symbolLabel)).toEqual(['hi', '!', 'EOF']);

    // Call 1 tried think:false -> failed 400 -> Call 2 retried without think ->
    // Call 3 ("hi") and Call 4 ("hi!") omitted think immediately via cache!
    expect(callPayloads[0]).toHaveProperty('think', false);
    expect(callPayloads[1]).not.toHaveProperty('think');
    expect(callPayloads[2]).not.toHaveProperty('think');
    expect(callPayloads[3]).not.toHaveProperty('think');

    const decoded = await arithmeticDecode(model, encoded.shortestDecimalRational, {
      maxSteps: 8,
    });
    expect(decoded.decodedText).toBe('hi!');
  });

  it('auto-migrates legacy Ollama v2 profiles (/v1 + completions) to ollama-generate while preserving modelName', () => {
    const store = new Map<string, string>([
      [
        'word2real.custom_api_profiles.v2',
        JSON.stringify({
          profiles: [
            {
              id: 'default',
              label: 'Ollama 本地 · qwen2.5:0.5b',
              presetId: 'ollama',
              endpointMode: 'completions',
              baseUrl: 'http://localhost:11434/v1',
              modelName: 'qwen3.5:4b',
              topK: 10,
              persistKeyInLocalStorage: false,
            },
          ],
          activeId: 'default',
        }),
      ],
    ]);

    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      sessionStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });

    const { profiles, activeId } = loadStoredCustomApiProfiles();
    expect(activeId).toBe('default');
    expect(profiles[0].endpointMode).toBe('ollama-generate');
    expect(profiles[0].baseUrl).toBe('http://localhost:11434');
    expect(profiles[0].modelName).toBe('qwen3.5:4b');
    expect(profiles[0].label).toBe('Ollama 本地 · qwen3.5:4b');
    expect(profiles[0].topK).toBe(20);
  });

  it('expands multi-character tokens into merged probability-preserving prefix rollups', () => {
    const expanded = expandTokensWithPrefixRollup([
      { token: '所以我', prob: 0.4 },
      { token: '所以说', prob: 0.2 },
      { token: '所以', prob: 0.1 },
    ]);

    const total = expanded.reduce((acc, t) => acc + t.prob, 0);
    expect(total).toBeCloseTo(0.7, 10);

    // No duplicate token strings
    const byToken = new Map(expanded.map((e) => [e.token, e]));
    expect(byToken.size).toBe(expanded.length);

    // Exact full token '所以' merges 0.1 * 0.85 + 0.4*0.15*(2/3) + 0.2*0.15*(2/3) = 0.085 + 0.04 + 0.02 = 0.145
    const exactPrefix = byToken.get('所以')!;
    expect(exactPrefix.isPrefixRollup).toBe(false);
    expect(exactPrefix.prob).toBeCloseTo(0.145, 8);

    // Pure rolled-up prefix '所' merges 0.4*0.15*(1/3) + 0.2*0.15*(1/3) + 0.1*0.15*1 = 0.02 + 0.01 + 0.015 = 0.045
    const rolledChar = byToken.get('所')!;
    expect(rolledChar.isPrefixRollup).toBe(true);
    expect(rolledChar.prob).toBeCloseTo(0.045, 8);
  });

  it('encodes & decodes partial prefixes losslessly without OTHER fallback and collapses >64 visual bars continuously', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const byPrompt: Record<string, Array<{ token: string; logprob: number }>> = {
          '\n': [{ token: '今天晚上', logprob: -0.25 }],
          今天: [{ token: '一个大', logprob: -0.2 }],
          今天一个: [{ token: '所以我', logprob: -0.15 }],
          今天一个所以: [{ token: '!', logprob: -0.2 }],
        };
        const list = byPrompt[body.prompt] ?? [{ token: '。', logprob: -0.5 }];
        return new Response(
          JSON.stringify({
            logprobs: [{ token: list[0].token, logprob: list[0].logprob, top_logprobs: list }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const model = new CustomApiModel({
      ...createCustomApiProfile('ollama'),
      modelName: 'qwen3.5:4b',
    });

    const target = '今天一个所以';
    const encoded = await arithmeticEncode(model, target);
    expect(encoded.roundTripVerified).toBe(true);
    expect(encoded.steps.map((s) => s.symbolLabel)).toEqual([
      '今天',
      '一个',
      '所以',
      'EOF',
    ]);
    expect(encoded.steps.some((s) => s.isEscape)).toBe(false);

    const decoded = await arithmeticDecode(model, encoded.shortestDecimalRational, {
      maxSteps: 10,
    });
    expect(decoded.decodedText).toBe(target);
    expect(decoded.terminatedByEof).toBe(true);

    // Also confirm exact full token '所以我' still wins over rollup '所以' via longest match
    const encodedFull = await arithmeticEncode(model, '今天一个所以我');
    expect(encodedFull.steps.map((s) => s.symbolLabel)).toEqual([
      '今天',
      '一个',
      '所以我',
      'EOF',
    ]);
  });

  it('enforces protocol-aware Top-K caps, sends n_probs & newline start for llama.cpp, and keeps 100-token visual bar contiguous', async () => {
    expect(getMaxTopKForConfig({ presetId: 'ollama', endpointMode: 'ollama-generate' })).toBe(20);
    expect(getMaxTopKForConfig({ presetId: 'openai', endpointMode: 'chat' })).toBe(20);
    expect(getMaxTopKForConfig({ presetId: 'llamacpp', endpointMode: 'completions' })).toBe(100);
    expect(getMaxTopKForConfig({ presetId: 'custom', endpointMode: 'completions' })).toBe(100);

    const sentPayloads: any[] = [];
    const manyTokens = Array.from({ length: 100 }, (_, idx) => ({
      token: `W${idx}`,
      logprob: -Math.log(100 + idx),
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentPayloads.push(body);
        return new Response(
          JSON.stringify({
            choices: [
              {
                text: manyTokens[0].token,
                completion_probabilities: [
                  {
                    probs: manyTokens.map((t) => ({ tok_str: t.token, prob: Math.exp(t.logprob) })),
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const profile = createCustomApiProfile('llamacpp');
    expect(profile.topK).toBe(64);
    const model = new CustomApiModel(profile);

    // Pick last token 'W99' so it lies beyond headLimit and exercises collapsed '其他候选' bands
    const encoded = await arithmeticEncode(model, 'W99');
    expect(encoded.roundTripVerified).toBe(true);
    expect(sentPayloads[0]).toMatchObject({
      prompt: '\n',
      logprobs: 64,
      n_probs: 64,
    });

    const segs = encoded.steps[0].visualSegments;
    expect(segs.some((s) => s.id === 'tok:W99' && s.isSelected)).toBe(true);
    expect(segs[0].startFrac).toBe(0);
    expect(segs[segs.length - 1].endFrac).toBeCloseTo(1, 10);
    expect(segs[segs.length - 1].id).toBe('OTHER_FALLBACK');
    for (let i = 1; i < segs.length; i += 1) {
      expect(segs[i].startFrac).toBeCloseTo(segs[i - 1].endFrac, 10);
    }
  });
});
