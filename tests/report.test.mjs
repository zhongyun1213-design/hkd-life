import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptiveDaily, monthlyReport, shiftMonth, daysInMonth } from '../lib/report.mjs';
import { today } from '../lib/finance.mjs';

const source = (raw = {}) => ({
  provider: 'hsbc', key: 'a'.repeat(64), fileId: 'b'.repeat(64), batchId: crypto.randomUUID(),
  fileName: 'statement.pdf', location: 'p1', timestamp: '', status: '', raw,
});

const tx = (over = {}) => ({
  id: crypto.randomUUID(), type: 'expense', account: 'hkd', to: '', amount: 1000,
  received: 0, fee: 0, category: '餐饮', note: '', date: '2026-10-10', planId: '', ...over,
});

function sample() {
  return {
    accounts: [
      { id: 'hkd', name: '汇丰', currency: 'HKD', opening: 500000 },
      { id: 'cny', name: '微信', currency: 'CNY', opening: 0 },
    ],
    transactions: [
      tx({ type: 'income', note: '生活费', amount: 10000, date: '2026-10-01', category: '其他' }),
      tx({ note: '汇丰提醒 · Keeta HONG KONG HK', amount: 8050, date: '2026-10-10' }),
      tx({ note: 'Keeta', amount: 8050, date: '2026-10-10', source: source({ 交易对方: 'Keeta' }) }),
      tx({ note: 'Keeta · 1001', amount: 6485, date: '2026-10-11' }),
      tx({ type: 'income', note: 'Keeta · Keeta', amount: 6485, date: '2026-10-12' }),
      tx({ note: '午饭', amount: 5000, date: '2026-10-15' }),
      tx({ note: '买鞋', amount: 50000, date: '2026-10-20', category: '购物' }),
      tx({ type: 'income', note: '崔娟 · 转账备注:微信转账', amount: 66600, date: '2026-10-05' }),
      tx({ type: 'movement', direction: 'out', note: '转到银行卡', amount: 30000, date: '2026-10-06', category: '资金往来' }),
      tx({ note: '九月消费', amount: 2000, date: '2026-09-15' }),
    ],
    plans: [],
    settings: { rate: 1.08, daily: 120, nextIncome: '', rateDate: '2026-10-01' },
    events: [],
    imports: [],
  };
}

test('月份工具', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(daysInMonth('2026-02'), 28);
  assert.equal(daysInMonth('2028-02'), 29);
});

test('月度报告：提醒与结单只算一次，退款不计收入', () => {
  const report = monthlyReport(sample(), '2026-10');
  // 支出：8050（提醒与结单同笔，只算一次）+ 6485 + 5000 + 50000
  assert.equal(report.expense, 695.35);
  assert.equal(report.refundTotal, 64.85);
  assert.equal(report.netExpense, 630.5);
  // 收入：10000；退款 6485 不算收入，转账 66600 也不算
  assert.equal(report.income, 100);
  assert.equal(report.balance, 100 - 630.5);
  assert.equal(report.reconcile.pairs.length, 1);
});

test('分类与商户合计不重复计算退款', () => {
  const report = monthlyReport(sample(), '2026-10');
  const dining = report.categories.find((c) => c.name === '餐饮');
  assert.equal(dining.amount, 195.35);
  const keeta = report.merchants.find((m) => m.name === 'Keeta');
  assert.equal(keeta.amount, 145.35);
  assert.equal(keeta.count, 2);
  assert.ok(report.categories.every((c) => c.share > 0 && c.share <= 1));
});

test('预算偏差与月底预测', () => {
  const report = monthlyReport(sample(), '2026-10');
  assert.equal(report.budget.expected, 120 * 31);
  assert.equal(report.budget.projected, 631);
  assert.equal(report.budget.variance, 630.5 - 3720);
});

test('异常消费按日均预算和典型值识别', () => {
  const report = monthlyReport(sample(), '2026-10');
  assert.equal(report.anomalies.length, 1);
  assert.equal(report.anomalies[0].amount, 500);
});

test('转账候选只在当月统计', () => {
  const report = monthlyReport(sample(), '2026-10');
  assert.equal(report.transfers.length, 1);
  assert.equal(report.transfers[0].amountHKD, 666);
});

test('对比上个月', () => {
  const report = monthlyReport(sample(), '2026-10');
  assert.equal(report.previous.month, '2026-09');
  assert.equal(report.previous.expense, 20);
});

test('当月天数与当前月标记', () => {
  const report = monthlyReport(sample(), '2026-10');
  assert.equal(report.days, 31);
  assert.equal(report.current, false);
  const current = monthlyReport(sample());
  assert.equal(current.month, today().slice(0, 7));
  assert.equal(current.current, true);
});

test('每日数据带笔数，提醒与结单重复只算一次', () => {
  const report = monthlyReport(sample(), '2026-10');
  assert.equal(report.daily.find((d) => d.date === '2026-10-10').count, 1);
  assert.equal(report.daily.find((d) => d.date === '2026-10-10').amount, 80.5);
  assert.equal(report.daily.reduce((sum, d) => sum + d.count, 0), 4);
});

test('自适应日均按最近 30 天的真实消费速度算', () => {
  const day = (n) => new Date(Date.parse(today() + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
  const state = sample();
  state.transactions = [
    tx({ amount: 10000, date: day(1) }),
    tx({ amount: 30000, date: day(3) }),
    tx({ type: 'income', note: '崔娟 · 转账备注:微信转账', amount: 99999, date: day(2) }),
  ];
  const auto = adaptiveDaily(state);
  assert.equal(auto.observed, 4);
  assert.ok(Math.abs(auto.daily - 100) < 0.01);
  assert.equal(auto.fallback, false);
});

test('没有近期消费时自适应日均回退到设置值', () => {
  const auto = adaptiveDaily(sample());
  assert.equal(auto.fallback, true);
  assert.equal(auto.daily, 120);
});

test('预算口径可切换为自动', () => {
  const day = (n) => new Date(Date.parse(today() + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
  const state = sample();
  state.transactions = [tx({ amount: 10000, date: day(1) }), tx({ amount: 30000, date: day(3) })];
  const report = monthlyReport(state, today().slice(0, 7), { budgetMode: 'auto' });
  assert.equal(report.budget.mode, 'auto');
  assert.equal(report.budget.sampleDays, 4);
  assert.ok(Math.abs(report.budget.daily - 100) < 0.01);
});

test('忽略的转账不再提示，但仍按原来的收入统计', () => {
  const s = sample();
  const transfer = s.transactions.find((t) => t.note.includes('转账备注'));
  s.settings.ignoredTransfers = [transfer.id];
  const report = monthlyReport(s, '2026-10');
  assert.equal(report.transfers.length, 0);
  assert.equal(report.ignoredCount, 1);
  assert.equal(report.income, 100 + 666);
});
