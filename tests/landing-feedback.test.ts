// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../landing/app/api/feedback/route';

const delivery = vi.fn();

// Takes raw JSON so that cases like 1e999 reach the handler unchanged.
function submit(rawBody: string) {
  return POST(
    new Request('http://localhost/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
    }),
  );
}

describe('landing feedback API rating validation (#96)', () => {
  beforeEach(() => {
    delivery.mockReset();
    delivery.mockImplementation(async () => Response.json({ success: true }));
    vi.stubGlobal('fetch', delivery);
    vi.stubEnv('WEB3FORMS_ACCESS_KEY', 'dummy-key');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ['true', '{"rating":true}'],
    ['false', '{"rating":false}'],
    ['single-item array', '{"rating":[5]}'],
    ['empty array', '{"rating":[]}'],
    ['object', '{"rating":{"value":5}}'],
    ['numeric string', '{"rating":"5"}'],
    ['empty string', '{"rating":""}'],
    ['null', '{"rating":null}'],
    ['missing rating', '{}'],
    ['null body', 'null'],
    ['decimal', '{"rating":4.5}'],
    ['zero', '{"rating":0}'],
    ['six', '{"rating":6}'],
    ['negative', '{"rating":-1}'],
    ['overflow to Infinity', '{"rating":1e999}'],
  ])('rejects %s with 400 and does not deliver', async (_label, rawBody) => {
    const res = await submit(rawBody);

    expect(res.status).toBe(400);
    expect(delivery).not.toHaveBeenCalled();
  });

  it.each([
    [1, 'Awful'],
    [2, 'Poor'],
    [3, 'Okay'],
    [4, 'Good'],
    [5, 'Great'],
  ])('delivers rating %i unchanged', async (rating, moodLabel) => {
    const res = await submit(JSON.stringify({ rating }));

    expect(res.status).toBe(200);
    expect(delivery).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(delivery.mock.calls[0][1].body);
    expect(payload).toEqual({
      access_key: 'dummy-key',
      subject: `[AI Context Companion] Feedback: ${moodLabel} (${rating}/5)`,
      from_name: 'AI Context Companion Website',
      message: `Rating: ${moodLabel} (${rating}/5)\nFrom: Anonymous website visitor\n\nNo additional comment provided.`,
    });
    expect(payload.subject.match(/\[AI Context Companion\]/g)).toHaveLength(1);
  });
});
