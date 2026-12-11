import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClientId, uuidV4FromBytes } from './client-id';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Replaces globalThis.crypto for one test; restored in afterEach. */
function withCrypto(value: unknown) {
  vi.stubGlobal('crypto', value);
}

describe('createClientId (Portal PAC, ANO-13 parity)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses the native crypto.randomUUID when available', () => {
    const randomUUID = vi.fn(() => '0f1e2d3c-4b5a-4968-8776-655443322110');
    withCrypto({ randomUUID, getRandomValues: vi.fn() });
    expect(createClientId()).toBe('0f1e2d3c-4b5a-4968-8776-655443322110');
    expect(randomUUID).toHaveBeenCalledTimes(1);
  });

  it('insecure context (no randomUUID): falls back to getRandomValues, UUID-v4 shaped, distinct per call', () => {
    const real = globalThis.crypto;
    const getRandomValues = vi.fn(<T extends ArrayBufferView | null>(array: T) => real.getRandomValues(array as Uint8Array) as unknown as T);
    withCrypto({ getRandomValues });
    const ids = Array.from({ length: 50 }, () => createClientId());
    for (const id of ids) {
      expect(id).toMatch(UUID_V4);
      expect(id[14]).toBe('4');
      expect(['8', '9', 'a', 'b']).toContain(id[19]);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(getRandomValues).toHaveBeenCalledTimes(50);
  });

  it('no crypto at all: Math.random last resort, still UUID-v4 shaped and distinct', () => {
    withCrypto(undefined);
    const ids = Array.from({ length: 50 }, () => createClientId());
    for (const id of ids) expect(id).toMatch(UUID_V4);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('sets the version and variant bits whatever the random bytes', () => {
    expect(uuidV4FromBytes(new Uint8Array(16).fill(0xff))).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(uuidV4FromBytes(new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000');
  });
});
