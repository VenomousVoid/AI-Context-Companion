import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST } from '../landing/app/api/feedback/route';

describe('POST /api/feedback', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv, WEB3FORMS_ACCESS_KEY: 'test-key' };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns 400 for invalid JSON body', async () => {
    const req = new Request('http://localhost/api/feedback', {
      method: 'POST',
      body: '{invalid-json',
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('returns 503 when access key is missing', async () => {
    delete process.env.WEB3FORMS_ACCESS_KEY;
    delete process.env.NEXT_PUBLIC_WEB3FORMS_ACCESS_KEY;

    const req = new Request('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 5 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it('returns 502 when fetch throws a network error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network error'));

    const req = new Request('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 4, comment: 'Nice' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(502);
  });

  it('returns 502 when provider returns unreadable JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('not-json', { status: 200 }),
    );

    const req = new Request('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 4 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(502);
  });

  it('returns 502 when provider returns success: false', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, message: 'Failed' }), { status: 200 }),
    );

    const req = new Request('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 3 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(502);
  });

  it('returns 200 on successful delivery', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );

    const req = new Request('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 5, name: 'Test', comment: 'Great!' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
  });
});