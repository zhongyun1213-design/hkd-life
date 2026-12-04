import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestAccountId } from '../lib/import-mapping.mjs';

const wechat = (name, currency = 'CNY') => ({ id: 'wx', name, currency, importRef: 'ref-wx' });
const ling = { id: 'wechat|零钱', name: '微信 · 零钱', currency: 'CNY', importRef: 'ref-ling' };

test('微信零钱默认归到已有的「微信」账户，不再新建', () => {
  const accounts = [{ id: 'wx-id', name: '微信', currency: 'CNY' }];
  assert.equal(suggestAccountId(ling, accounts), 'wx-id');
});

test('历史 importRef 优先于名字回退', () => {
  const accounts = [{ id: 'old-id', name: '微信', currency: 'CNY', importRef: 'ref-ling' }];
  assert.equal(suggestAccountId(ling, accounts), 'old-id');
});

test('同名账户完全一致时直接使用', () => {
  const accounts = [{ id: 'ling-id', name: '微信 · 零钱', currency: 'CNY' }];
  assert.equal(suggestAccountId(ling, accounts), 'ling-id');
});

test('币种不同不硬套，仍然新建', () => {
  const accounts = [{ id: 'hkd-id', name: '微信', currency: 'HKD' }];
  assert.equal(suggestAccountId(ling, accounts), 'new');
});

test('非微信分组不做基础名回退，避免汇丰被误并', () => {
  const group = { id: 'hsbc|x|HKD', name: '汇丰 · HKD · 123', currency: 'HKD' };
  const accounts = [{ id: 'hsbc-id', name: '汇丰', currency: 'HKD' }];
  assert.equal(suggestAccountId(group, accounts), 'new');
});

test('没有同名账户时返回 new', () => {
  assert.equal(suggestAccountId(ling, []), 'new');
  assert.equal(suggestAccountId(null, [{ id: 'wx', name: '微信' }]), 'new');
});

test('微信银行卡等其他支付方式不会被并进「微信」', () => {
  const accounts = [{ id: 'wx-id', name: '微信', currency: 'CNY' }];
  const bank = { id: 'wechat|工商银行', name: '微信 · 工商银行(1234)', currency: 'CNY' };
  assert.equal(suggestAccountId(bank, accounts), 'new');
});
