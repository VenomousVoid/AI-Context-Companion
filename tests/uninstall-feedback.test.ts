import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { insert, from } = vi.hoisted(() => {
  const insert = vi.fn();
  return { insert, from: vi.fn(() => ({ insert })) };
});

vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from }) }));
vi.mock('@/lib/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkRateLimit: () => ({ allowed: true }),
}));

// Resolve through Vitest after registering both mocks. Keep the landing
// app outside the extension compiler's static module graph.
const route = '../landing/app/api/uninstall-feedback/route';
const { POST } = await import(/* @vite-ignore */ route);

function submit(body: Record<string, unknown>) {
  return POST(new Request('https://example.test/api/uninstall-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

describe('uninstall feedback', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network call'); }));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-only');
    insert.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([{}, { reason: 42 }, { reason: '   ' }])('rejects %j before insertion', async (body) => {
    const response = await submit(body);
    expect(response.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    [{ reason: ' Slow ' }, { reason: 'Slow', details: null, version: null }],
    [{ reason: ' Slow ', details: '  ', version: ' 1.2 ' },
      { reason: 'Slow', details: null, version: '1.2' }],
  ])('normalizes %j before saving', async (body, expected) => {
    const response = await submit(body);
    expect(response.status).toBe(200);
    expect(from).toHaveBeenCalledWith('uninstall_feedback');
    expect(insert).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it.each([0, 1])('trims before applying field limits (%i extra characters)', async (extra) => {
    const row = { reason: 'r'.repeat(200), details: 'd'.repeat(5000), version: 'v'.repeat(40) };
    const padded = (value: string) => ' ' + value + 'x'.repeat(extra) + ' ';
    const response = await submit({
      reason: padded(row.reason), details: padded(row.details), version: padded(row.version),
    });
    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledExactlyOnceWith(row);
  });
});
