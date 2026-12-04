import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupChoices, groupNet, openingFromClosing } from '../lib/opening.mjs';

const parsed = {
  groups: [
    { id: 'wechat|零钱', name: '微信 · 零钱', currency: 'CNY' },
    { id: 'wechat|银行卡', name: '微信 · 银行卡', currency: 'CNY' },
    { id: 'empty', name: '空分组', currency: 'CNY' },
  ],
  rows: [
    { groupId: 'wechat|零钱', direction: 'out', amount: 9450 },
    { groupId: 'wechat|零钱', direction: 'in', amount: 3000 },
    { groupId: 'wechat|零钱', direction: 'out', amount: 500 },
    { groupId: 'wechat|银行卡', direction: 'out', amount: 1000 },
  ],
};

test('账单净流水 = 收入 − 支出', () => {
  assert.equal(groupNet(parsed, 'wechat|零钱'), 3000 - 9450 - 500);
  assert.equal(groupNet(parsed, 'empty'), 0);
});

test('期初 = 期末 − 净流水', () => {
  const result = openingFromClosing(parsed, 'wechat|零钱', 21261);
  assert.equal(result.net, -6950);
  assert.equal(result.opening, 21261 + 6950);
  assert.equal(result.group.currency, 'CNY');
});

test('期末余额全花光也能反推', () => {
  const result = openingFromClosing(parsed, 'wechat|银行卡', 0);
  assert.equal(result.opening, 1000);
});

test('分组选择只保留有流水的分组', () => {
  const choices = groupChoices(parsed);
  assert.deepEqual(choices.map((c) => c.id), ['wechat|零钱', 'wechat|银行卡']);
  assert.equal(choices[0].count, 3);
});

test('未知分组与非法期末余额都会报错', () => {
  assert.throws(() => openingFromClosing(parsed, 'nope', 100), /找不到/);
  assert.throws(() => openingFromClosing(parsed, 'wechat|零钱', Number.NaN), /期末余额/);
});
