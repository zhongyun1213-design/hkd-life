/**
 * HSBC 交易提醒邮件解析器。
 *
 * 只依赖纯文本，不联网、不依赖第三方库；输入可以是邮件纯文本、
 * 去掉标签的 HTML，或直接粘贴的提醒正文。
 *
 * 支持英文段与中文段（同一封邮件两者都有时取英文段，字段缺失再用中文补）。
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp|#39|#x27);/gi, (match, key) => {
    const name = String(key).toLowerCase();
    if (name === '#39' || name === '#x27') return "'";
    return ENTITIES[name] ?? match;
  });
}

/** 粗粒度 HTML → 文本：保留换行，去掉样式与标签。 */
export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|h\d|li|table)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  );
}

export function normalizeAlert(input) {
  let text = String(input ?? '');
  if (/<(html|body|div|table|p)\b/i.test(text)) text = htmlToText(text);
  text = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function grab(text, labels) {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = text.match(new RegExp(escaped + '\\s*[:：]?\\s*([^\\n]+)', 'i'));
    if (match) {
      const value = match[1].trim();
      if (value) return value;
    }
  }
  return null;
}

function parseAmount(raw) {
  if (!raw) return null;
  const match = String(raw).match(/([A-Z]{3})\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const currency = match[1].toUpperCase();
  const value = Number(match[2].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  return { currency, value, cents: Math.round(value * 100) };
}

function parseDateTime(raw) {
  if (!raw) return null;
  const match = String(raw).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match;
  const date = `${y}-${mo}-${d}`;
  const stamp = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  const check = new Date(stamp);
  if (Number.isNaN(check.getTime())) return null;
  if (check.getUTCFullYear() !== Number(y) || check.getUTCMonth() + 1 !== Number(mo)
    || check.getUTCDate() !== Number(d) || check.getUTCHours() !== Number(h)
    || check.getUTCMinutes() !== Number(mi)) return null;
  return { date, time: `${h}:${mi}` };
}

/**
 * 解析一封 HSBC 提醒。
 * @returns {{ok:boolean, errors:string[], warnings:string[], fields:object|null}}
 */
export function parseHsbcAlert(input) {
  const text = normalizeAlert(input);
  const errors = [];
  const warnings = [];

  if (!text) return { ok: false, errors: ['提醒正文为空'], warnings, fields: null };
  if (!/hsbc|滙豐|汇丰/i.test(text) && !/transaction|交易/i.test(text)) {
    errors.push('看起来不是 HSBC 交易提醒');
  }

  const amountRaw = grab(text, ['Transaction currency and amount', '交易貨幣及金額', '交易货币及金额']);
  const amount = parseAmount(amountRaw);
  if (!amount) errors.push('找不到「交易貨幣及金額 / Transaction currency and amount」');
  else if (amount.cents <= 0 || amount.cents > 1_000_000_000) errors.push('金额不在合理范围');

  let merchant = grab(text, ['Merchant', '商戶名稱', '商户名称']);
  if (!merchant) errors.push('找不到「商戶名稱 / Merchant」');
  else {
    merchant = merchant.replace(/\s+/g, ' ').trim();
    if (merchant.length > 200) merchant = merchant.slice(0, 200);
    if (/transaction|need more help|查詢|查询/i.test(merchant)) {
      errors.push('商户字段疑似抓到说明文字，请检查提醒模板');
      merchant = null;
    }
  }

  const whenRaw = grab(text, ['Transaction date and time', '交易日期及時間', '交易日期及时间']);
  const when = parseDateTime(whenRaw);
  if (!when) errors.push('找不到「交易日期及時間 / Transaction date and time」');

  const cardMatch = text.match(/(?:number ending|結尾號碼|结尾号码)\s*[:：]?\s*(\d{4})/i);
  const card = cardMatch ? cardMatch[1] : null;
  if (!card) warnings.push('没有识别到卡尾号，将使用默认账户');

  const kind = /debit card|扣賬卡|扣账卡/i.test(text)
    ? 'debit'
    : /credit card|信用卡/i.test(text) ? 'credit' : 'unknown';

  if (/refund|退款/i.test(text)) warnings.push('正文含退款字样，请确认这笔要不要按支出记');

  const fields = {
    currency: amount?.currency ?? null,
    amountCents: amount?.cents ?? null,
    amountText: amount ? (amount.cents / 100).toFixed(2) : null,
    merchant,
    date: when?.date ?? null,
    time: when?.time ?? null,
    card,
    kind,
  };
  return { ok: errors.length === 0, errors, warnings, fields };
}
