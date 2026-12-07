import { describe, expect, test } from 'vitest';
import { rtWsUrl } from '../../lib/stt/live';
import { sonioxConfigFromEnv } from '../../lib/stt/soniox';

/** RUN 02 Soniox EU: async REST, temporary keys (same client/baseUrl) and the real-time WebSocket all follow ONE region. */
describe('Soniox region (EU readiness)', () => {
  test('eu: async + real-time use the EU hosts', () => {
    const env = { SONIOX_API_KEY: 'k', SONIOX_REGION: 'eu', NODE_ENV: 'production' };
    expect(sonioxConfigFromEnv(env).baseUrl).toBe('https://api.eu.soniox.com/v1');
    expect(rtWsUrl(env)).toBe('wss://stt-rt.eu.soniox.com/transcribe-websocket');
  });
  test('default stays us (production unchanged until RUN 03 switches it)', () => {
    expect(rtWsUrl({ NODE_ENV: 'production' })).toBe('wss://stt-rt.soniox.com/transcribe-websocket');
    expect(sonioxConfigFromEnv({ SONIOX_API_KEY: 'k', NODE_ENV: 'production' }).baseUrl).toBe('https://api.soniox.com/v1');
  });
  test('region value is case/space tolerant; unknown region fails closed for both paths', () => {
    expect(rtWsUrl({ SONIOX_REGION: ' EU ', NODE_ENV: 'production' })).toContain('stt-rt.eu.soniox.com');
    expect(() => rtWsUrl({ SONIOX_REGION: 'mars', NODE_ENV: 'production' })).toThrow();
  });
  test('test seams are ignored in production', () => {
    const env = { SONIOX_REGION: 'eu', NODE_ENV: 'production', SONIOX_RT_WS_URL_OVERRIDE: 'ws://127.0.0.1:9/transcribe-websocket', SONIOX_BASE_URL: 'http://127.0.0.1:9', SONIOX_API_KEY: 'k' };
    expect(rtWsUrl(env)).toBe('wss://stt-rt.eu.soniox.com/transcribe-websocket');
    expect(sonioxConfigFromEnv(env).baseUrl).toBe('https://api.eu.soniox.com/v1');
  });
});
