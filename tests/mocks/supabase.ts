// The SDK is only installed in landing/. Route tests must supply an offline client.
export function createClient(): never {
  throw new Error('Mock the Supabase client before calling this route');
}
