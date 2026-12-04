import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHsbcAlert } from '../lib/hsbc-alert.mjs';

const EN = `The online transaction has been successfully made on your HSBC Mastercard Debit Card number ending 4690.

Transaction details are listed below:
Merchant: Keeta HONG KONG HK
Transaction currency and amount: HKD94.5
Transaction date and time: 2026-11-19 03:26

Need more help?
We're here for you!`;

const ZH = `您的滙豐Mastercard扣賬卡結尾號碼4690一項網上交易已成功完成。

交易詳情如下：
商戶名稱：Keeta HONG KONG HK
交易貨幣及金額：HKD94.5
交易日期及時間：2026-11-19 03:26`;

test('解析英文版汇丰扣账卡提醒', () => {
  const result = parseHsbcAlert(EN);
  assert.equal(result.ok, true, result.errors.join('；'));
  assert.deepEqual(
    {
      currency: result.fields.currency,
      cents: result.fields.amountCents,
      merchant: result.fields.merchant,
      date: result.fields.date,
      time: result.fields.time,
      card: result.fields.card,
      kind: result.fields.kind,
    },
    { currency: 'HKD', cents: 9450, merchant: 'Keeta HONG KONG HK', date: '2026-11-19', time: '03:26', card: '4690', kind: 'debit' },
  );
});

test('解析中文版（全角冒号）', () => {
  const result = parseHsbcAlert(ZH);
  assert.equal(result.ok, true, result.errors.join('；'));
  assert.equal(result.fields.merchant, 'Keeta HONG KONG HK');
  assert.equal(result.fields.amountCents, 9450);
  assert.equal(result.fields.card, '4690');
});

test('HTML 邮件去掉标签和实体后仍能解析', () => {
  const html = `<html><body><div>HSBC</div>
    <div>Merchant: Keeta&nbsp;HONG KONG HK</div>
    <div>Transaction currency and amount: HKD&nbsp;94.5</div>
    <div>Transaction date and time: 2026-11-19 03:26</div>
    <div>Debit Card ending 4690</div></body></html>`;
  const result = parseHsbcAlert(html);
  assert.equal(result.ok, true, result.errors.join('；'));
  assert.equal(result.fields.merchant, 'Keeta HONG KONG HK');
  assert.equal(result.fields.amountCents, 9450);
});

test('金额带千分位与空格也能识别', () => {
  const result = parseHsbcAlert('Merchant: Apple Store\nTransaction currency and amount: HKD 1,234.56\nTransaction date and time: 2026-11-18 21:05');
  assert.equal(result.ok, true, result.errors.join('；'));
  assert.equal(result.fields.amountCents, 123456);
});

test('缺少金额时明确报错而不是猜', () => {
  const result = parseHsbcAlert('Merchant: Keeta\nTransaction date and time: 2026-11-19 03:26');
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('金额') || e.includes('Transaction currency')));
});

test('商户字段抓到说明文字时拒绝入账', () => {
  const result = parseHsbcAlert('Merchant: Need more help?\nTransaction currency and amount: HKD 10\nTransaction date and time: 2026-11-19 03:26');
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('说明文字')));
});

test('人民币交易可用，退款给出提醒', () => {
  const result = parseHsbcAlert('Merchant: 京东 JD\nTransaction currency and amount: CNY 88.00\nTransaction date and time: 2026-11-17 10:00\nrefund');
  assert.equal(result.ok, true, result.errors.join('；'));
  assert.equal(result.fields.currency, 'CNY');
  assert.ok(result.warnings.some((w) => w.includes('退款')));
});

test('无关邮件不会被当成交易提醒', () => {
  const result = parseHsbcAlert('This is a marketing email from HSBC about credit card offers.');
  assert.equal(result.ok, false);
});

test('外币提醒（USD）也能解析，交给汇率层换算', () => {
  const result = parseHsbcAlert('Merchant: DeepSeek HK HK\nTransaction currency and amount: USD5.3\nTransaction date and time: 2026-11-19 08:00\nDebit Card ending 4690');
  assert.equal(result.ok, true, result.errors.join('；'));
  assert.equal(result.fields.currency, 'USD');
  assert.equal(result.fields.amountCents, 530);
});
