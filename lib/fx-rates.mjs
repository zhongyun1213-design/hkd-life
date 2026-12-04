/**
 * 汇率：把外币提醒换算成账户币种（目前用于 HKD 账户）。
 *
 * 汇率来自公开的 ECB 参考价（frankfurter.app），不需要密钥；失败时退回
 * open.er-api.com。结果缓存到本地 JSON，默认 12 小时内不重复请求。
 */
import { readFileSync, writeFileSync, renameSync } from 'node:fs';

const DEFAULT_TTL = 12 * 60 * 60 * 1000;

export function hkdPerUnitFromRates(rates, currency) {
  if (!rates || typeof rates !== 'object') return null;
  const value = Number(rates[String(currency || '').toUpperCase()]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return 1 / value;
}

export function convertCents(amountCents, rate) {
  if (!Number.isFinite(amountCents) || !Number.isFinite(rate) || rate <= 0) return null;
  const value = amountCents * rate;
  if (!Number.isFinite(value)) return null;
  return Math.round(value);
}

function readCache(path) {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof data?.fetchedAt === 'number' && data.rates) return data;
  } catch {
    /* 没有缓存就用远程 */
  }
  return null;
}

function writeCache(path, payload) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  renameSync(tmp, path);
}

async function fromFrankfurter(fetchImpl) {
  const response = await fetchImpl('https://api.frankfurter.app/latest?from=HKD', {
    headers: { 'User-Agent': 'hkd-life-alerts/1.0' },
  });
  if (!response.ok) throw new Error(`frankfurter HTTP ${response.status}`);
  const data = await response.json();
  if (!data?.rates || data.base !== 'HKD') throw new Error('frankfurter 返回格式异常');
  return { source: 'frankfurter', rates: data.rates };
}

async function fromErApi(fetchImpl) {
  const response = await fetchImpl('https://open.er-api.com/v6/latest/HKD', {
    headers: { 'User-Agent': 'hkd-life-alerts/1.0' },
  });
  if (!response.ok) throw new Error(`er-api HTTP ${response.status}`);
  const data = await response.json();
  if (!data?.rates || data.result !== 'success') throw new Error('er-api 返回格式异常');
  return { source: 'er-api', rates: data.rates };
}

/**
 * 读取「1 HKD 等于多少外币」的汇率表；优先新鲜缓存，其次远程，最后过期缓存。
 */
export async function loadRates({ cachePath, fetchImpl = fetch, now = Date.now(), ttl = DEFAULT_TTL } = {}) {
  const cached = cachePath ? readCache(cachePath) : null;
  if (cached && now - cached.fetchedAt < ttl) return { ...cached, stale: false };

  for (const provider of [fromFrankfurter, fromErApi]) {
    try {
      const result = await provider(fetchImpl);
      const payload = { fetchedAt: now, ...result };
      if (cachePath) writeCache(cachePath, payload);
      return { ...payload, stale: false };
    } catch {
      /* 换下一个源 */
    }
  }
  if (cached) return { ...cached, stale: true };
  throw new Error('无法获取汇率（frankfurter 与 er-api 都失败）');
}

export async function hkdPerUnit(currency, options = {}) {
  const rates = await loadRates(options);
  return hkdPerUnitFromRates(rates.rates, currency);
}
