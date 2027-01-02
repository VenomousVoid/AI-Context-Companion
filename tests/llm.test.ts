import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeGroq, completeOpenAI } from '@/lib/llm';

const PROVIDERS = [
  {
    name: 'OpenAI',
    complete: completeOpenAI,
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
  },
  {
    name: 'Groq',
    complete: completeGroq,
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
  },
] as const;

const SYNTHETIC_API_KEY = 'test-api-key';
const SYNTHETIC_SYSTEM = 'You are a concise assistant.';
const SYNTHETIC_USER = 'Summarize the synthetic prompt.';
const CUSTOM_MODEL = 'custom-test-model';
const CUSTOM_MAX_TOKENS = 256;

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('completeOpenAI and completeGroq', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('send identical request bodies to each provider endpoint and return trimmed text for a custom model', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '  synthetic reply  \n' } }] }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '  synthetic reply  \n' } }] }));

    const openaiResult = await completeOpenAI(
      SYNTHETIC_API_KEY,
      CUSTOM_MODEL,
      SYNTHETIC_SYSTEM,
      SYNTHETIC_USER,
      CUSTOM_MAX_TOKENS,
    );
    const groqResult = await completeGroq(
      SYNTHETIC_API_KEY,
      CUSTOM_MODEL,
      SYNTHETIC_SYSTEM,
      SYNTHETIC_USER,
      CUSTOM_MAX_TOKENS,
    );

    expect(openaiResult).toBe('synthetic reply');
    expect(groqResult).toBe('synthetic reply');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [openaiUrl, openaiInit] = fetchMock.mock.calls[0];
    const [groqUrl, groqInit] = fetchMock.mock.calls[1];

    expect(openaiUrl).toBe('https://api.openai.com/v1/chat/completions');
    expect(groqUrl).toBe('https://api.groq.com/openai/v1/chat/completions');

    expect(openaiInit?.method).toBe('POST');
    expect(groqInit?.method).toBe('POST');
    expect(openaiInit?.headers).toEqual({
      'content-type': 'application/json',
      authorization: `Bearer ${SYNTHETIC_API_KEY}`,
    });
    expect(groqInit?.headers).toEqual(openaiInit?.headers);

    const openaiBody = JSON.parse(String(openaiInit?.body));
    const groqBody = JSON.parse(String(groqInit?.body));

    expect(openaiBody).toEqual(groqBody);
    expect(openaiBody).toEqual({
      model: CUSTOM_MODEL,
      max_tokens: CUSTOM_MAX_TOKENS,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYNTHETIC_SYSTEM },
        { role: 'user', content: SYNTHETIC_USER },
      ],
    });
  });

  describe.each(PROVIDERS)('$name', ({ name, complete, endpoint, defaultModel }) => {
    it.each([
      ['undefined', undefined],
      ['empty string', ''],
    ])('uses the default model and token limit when model is %s', async (_label, model) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '  ok  ' } }] }));

      const result = await complete(SYNTHETIC_API_KEY, model, SYNTHETIC_SYSTEM, SYNTHETIC_USER);

      expect(result).toBe('ok');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(endpoint);
      expect(JSON.parse(String(init?.body))).toEqual({
        model: defaultModel,
        max_tokens: 1500,
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYNTHETIC_SYSTEM },
          { role: 'user', content: SYNTHETIC_USER },
        ],
      });
    });

    it('throws the provider-specific error on HTTP failure', async () => {
      fetchMock.mockResolvedValueOnce(new Response('bad request details', { status: 400 }));

      await expect(
        complete(SYNTHETIC_API_KEY, CUSTOM_MODEL, SYNTHETIC_SYSTEM, SYNTHETIC_USER, CUSTOM_MAX_TOKENS),
      ).rejects.toThrow(`${name} API error 400: bad request details`);
    });

    it.each([
      ['missing choices', {}],
      ['empty choices', { choices: [] }],
      ['missing message', { choices: [{}] }],
      ['missing content', { choices: [{ message: {} }] }],
      ['empty content', { choices: [{ message: { content: '' } }] }],
    ])('throws the provider-specific error for %s', async (_label, payload) => {
      fetchMock.mockResolvedValueOnce(jsonResponse(payload));

      await expect(
        complete(SYNTHETIC_API_KEY, CUSTOM_MODEL, SYNTHETIC_SYSTEM, SYNTHETIC_USER, CUSTOM_MAX_TOKENS),
      ).rejects.toThrow(`No content returned by ${name} API`);
    });
  });
});
