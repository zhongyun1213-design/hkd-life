import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balances } from '../lib/finance.mjs';
import {
  alertMerchant,
  applyMovement,
  isAlertTransaction,
  matchAlerts,
  merchantKey,
  refundPairs,
  transferCandidates,
} from '../lib/reconcile.mjs';

const state = () => ({
  accounts: [
    { id: 'hkd', name: '汇丰', currency: 'HKD', opening: 100000 },
    { id: 'cny', name: '微信', currency: 'CNY', opening: 0 },
  ],
  transactions: [],
  plans: [],
  settings: { rate: 1.08, daily: 120, nextIncome: '', rateDate: '2026-11-01' },
  events: [],
  imports: [],
});

const tx = (over = {}) => ({
  id: crypto.randomUUID(), type: 'expense', account: 'hkd', to: '', amount: 1000,
  received: 0, fee: 0, category: '餐饮', note: '', date: '2026-11-10', planId: '', ...over,
});

test('识别汇丰提醒并取商户名', () => {
  const alert = tx({ note: '汇丰提醒 · Keeta HONG KONG HK', amount: 8050 });
  assert.equal(isAlertTransaction(alert), true);
  assert.equal(alertMerchant(alert), 'Keeta HONG KONG HK');
  assert.equal(merchantKey(alert), merchantKey(tx({ note: 'Keeta · 订单' })));
});

test('提醒与结单按账户、金额、日期±1 配对', () => {
  const s = state();
  const alert = tx({ note: '汇丰提醒 · Keeta HONG KONG HK', amount: 8050, date: '2026-11-19' });
  const statement = tx({
    amount: 8050, date: '2026-11-18', category: '餐饮',
    source: { provider: 'hsbc', key: 'a'.repeat(64), fileId: 'b'.repeat(64), batchId: crypto.randomUUID(), fileName: 'x.pdf', location: 'p1', timestamp: '', status: '', raw: { 交易对方: 'Keeta' } },
  });
  s.transactions.push(alert, statement, tx({ note: '汇丰提醒 · Apple', amount: 4800 }));
  const result = matchAlerts(s);
  assert.equal(result.pairs.length, 1);
  assert.equal(result.pairs[0].alert.id, alert.id);
  assert.equal(result.unmatchedAlerts.length, 1);
  assert.equal(result.unmatchedStatements.length, 0);
  assert.equal(result.hasStatement, true);
});

test('退款：后来的同商户收入匹配原消费', () => {
  const s = state();
  const original = tx({ note: 'Keeta · 1001', amount: 6485, date: '2026-11-08' });
  const refund = tx({ type: 'income', note: 'Keeta · Keeta', amount: 6485, date: '2026-11-08' });
  s.transactions.push(original, refund);
  const pairs = refundPairs(s);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].original.id, original.id);
  assert.equal(pairs[0].refund.id, refund.id);
});

test('退款不会匹配金额更大的消费', () => {
  const s = state();
  s.transactions.push(
    tx({ note: 'Keeta · 1001', amount: 3000, date: '2026-11-08' }),
    tx({ type: 'income', note: 'Keeta · Keeta', amount: 6485, date: '2026-11-08' }),
  );
  assert.equal(refundPairs(s).length, 0);
});

test('转账候选：转账备注、充值、提现都能识别，普通消费不动', () => {
  const s = state();
  s.transactions.push(
    tx({ type: 'income', note: '崔娟 · 转账备注:微信转账', amount: 66600, date: '2026-11-07' }),
    tx({ note: '云 · 转账备注:微信转账', amount: 30000, date: '2026-11-01' }),
    tx({ note: '八达通充值', amount: 10000, date: '2026-11-02', category: '交通' }),
    tx({ note: 'Keeta · 订单', amount: 5000, date: '2026-11-03' }),
  );
  const candidates = transferCandidates(s);
  assert.equal(candidates.length, 3);
  assert.deepEqual(candidates.filter((c) => c.direction === 'in').length, 1);
  assert.ok(candidates.every((c) => !/Keeta/.test(c.note)));
});

test('改成资金往来后余额不变，只是不计消费', () => {
  const s = state();
  s.transactions.push(
    tx({ type: 'income', note: '崔娟 · 转账备注:微信转账', amount: 66600, date: '2026-11-07' }),
    tx({ note: '云 · 转账备注:微信转账', amount: 30000, date: '2026-11-01' }),
  );
  const before = balances(s);
  const next = applyMovement(s, s.transactions.map((t) => t.id));
  const after = balances(next);
  assert.deepEqual(after, before);
  assert.ok(next.transactions.every((t) => t.type === 'movement' && t.direction));
  assert.equal(next.transactions.find((t) => t.note.startsWith('崔娟')).direction, 'in');
  assert.equal(next.transactions.find((t) => t.note.startsWith('云')).direction, 'out');
});

test('没有选择记录时拒绝转换', () => {
  assert.throws(() => applyMovement(state(), []), /请先选择/);
});

test('生活费/工资类转账备注不算账户划转', () => {
  const s = state();
  s.transactions.push(
    tx({ type: 'income', note: '崔娟 · 转账备注:生活费', amount: 200000, date: '2026-11-07' }),
    tx({ type: 'income', note: '公司 · 工资', amount: 500000, date: '2026-11-05' }),
  );
  assert.equal(transferCandidates(s).length, 0);
});
