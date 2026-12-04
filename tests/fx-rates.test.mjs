import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertCents, hkdPerUnit, hkdPerUnitFromRates, loadRates } from '../lib/fx-rates.mjs';

function fakeFetch(payload, ok = true) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    return { ok, status: ok ? 200 : 500, json: async () => payload };
  };
  impl.calls = calls;
  return impl;
}

test('汇率表换算：1 HKD = 0.1285 USD 时，5.30 USD 约 41.25 HKD', () => {
  const rate = hkdPerUnitFromRates({ USD: 0.1285 }, 'USD');
  assert.ok(Math.abs(rate - 7.782101) < 1e-4);
  assert.equal(convertCents(530, rate), 4125);
});

test('缺少币种或非法汇率时返回 null，不瞎猜', () => {
  assert.equal(hkdPerUnitFromRates({}, 'USD'), null);
  assert.equal(hkdPerUnitFromRates({ USD: 0 }, 'USD'), null);
  assert.equal(convertCents(530, 0), null);
  assert.equal(convertCents(530, null), null);
});

test('优先用缓存，12 小时内不重复请求', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-'));
  const cache = join(dir, 'rates.json');
  try {
    const impl = fakeFetch({ base: 'HKD', rates: { USD: 0.1285, CNY: 0.91 } });
    const first = await loadRates({ cachePath: cache, fetchImpl: impl, now: 1000 });
    assert.equal(first.source, 'frankfurter');
    assert.equal(impl.calls.length, 1);
    const again = await loadRates({ cachePath: cache, fetchImpl: impl, now: 2000 });
    assert.equal(again.fetchedAt, 1000);
    assert.equal(impl.calls.length, 1);
    const saved = JSON.parse(readFileSync(cache, 'utf8'));
    assert.equal(saved.rates.CNY, 0.91);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('过期后重新请求；frankfurter 失败时退回 er-api', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-'));
  const cache = join(dir, 'rates.json');
  try {
    const first = fakeFetch({ base: 'HKD', rates: { USD: 0.1285 } });
    await loadRates({ cachePath: cache, fetchImpl: first, now: 0 });
    const expired = fakeFetch({ base: 'HKD', rates: { USD: 0.13 } });
    const refreshed = await loadRates({ cachePath: cache, fetchImpl: expired, now: 13 * 3600 * 1000 });
    assert.equal(refreshed.rates.USD, 0.13);
    assert.equal(expired.calls.length, 1);

    const failing = async () => ({ ok: false, status: 500, json: async () => ({}) });
    const fallback = fakeFetch({ result: 'success', rates: { USD: 0.129 } });
    let call = 0;
    const hybrid = async (url, options) => (call++ === 0 ? failing() : fallback(url, options));
    const viaEr = await loadRates({ cachePath: cache, fetchImpl: hybrid, now: 30 * 3600 * 1000 });
    assert.equal(viaEr.source, 'er-api');
    assert.equal(viaEr.rates.USD, 0.129);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('两个源都失败时给出过期缓存而不是中断', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-'));
  const cache = join(dir, 'rates.json');
  try {
    await loadRates({ cachePath: cache, fetchImpl: fakeFetch({ base: 'HKD', rates: { USD: 0.1285 } }), now: 0 });
    const offline = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const stale = await loadRates({ cachePath: cache, fetchImpl: offline, now: 99 * 3600 * 1000 });
    assert.equal(stale.stale, true);
    assert.equal(stale.rates.USD, 0.1285);
    const rate = await hkdPerUnit('USD', { cachePath: cache, fetchImpl: offline, now: 99 * 3600 * 1000 });
    assert.ok(rate > 7.7 && rate < 7.9);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
