/**
 * 对账与整理建议（纯函数，不依赖 UI）。
 *
 * 三件事：
 * 1. 汇丰提醒记的账 vs 结单导入的账，按账户 + 金额 + 日期（±1 天）配对；
 * 2. 收入里能对上原消费的，视为退款，报告里从消费中扣除；
 * 3. 转账/充值/提现/还款类流水，建议改成「资金往来」，不再算消费。
 */
export const ALERT_PREFIX = '汇丰提醒 · ';

const DAY = 86400000;
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);

export function isAlertTransaction(t) {
  return String(t?.note || '').startsWith(ALERT_PREFIX);
}

export function alertMerchant(t) {
  if (!isAlertTransaction(t)) return '';
  return String(t.note).slice(ALERT_PREFIX.length).split(' · ')[0].trim();
}

function rawText(t) {
  return Object.values(t?.source?.raw || {}).join(' ').slice(0, 600);
}

export function merchantName(t) {
  if (!t) return '';
  if (isAlertTransaction(t)) return alertMerchant(t);
  const raw = t.source?.raw || {};
  const candidate = raw['交易对方'] || raw['Merchant'] || String(t.note || '').split(' · ')[0];
  return String(candidate || '').trim().slice(0, 60);
}

export function merchantLabel(t) {
  const name = merchantName(t).split(/\s+/)[0] || merchantName(t);
  return name.length > 24 ? name.slice(0, 24) + '…' : name;
}

export function merchantKey(t) {
  const base = merchantName(t).split(/\s+/)[0] || '';
  return base
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .slice(0, 24);
}

export function matchAlerts(state) {
  const alerts = state.transactions.filter(isAlertTransaction);
  const statements = state.transactions.filter((t) => t.source?.provider === 'hsbc' && t.type === 'expense');
  const used = new Set();
  const pairs = [];
  const unmatchedAlerts = [];
  for (const alert of alerts) {
    const found = statements.find((s) => !used.has(s.id)
      && s.account === alert.account
      && s.amount === alert.amount
      && Math.abs(dayDiff(alert.date, s.date)) <= 1);
    if (found) {
      used.add(found.id);
      pairs.push({ alert, statement: found });
    } else {
      unmatchedAlerts.push(alert);
    }
  }
  return {
    pairs,
    unmatchedAlerts,
    unmatchedStatements: statements.filter((s) => !used.has(s.id)),
    hasStatement: statements.length > 0,
  };
}

/** 收入里能对上此前消费的，视为退款。 */
export function refundPairs(state) {
  const expenses = state.transactions.filter((t) => t.type === 'expense');
  const incomes = state.transactions.filter((t) => t.type === 'income');
  const used = new Set();
  const pairs = [];
  for (const income of incomes.slice().sort((a, b) => a.date.localeCompare(b.date))) {
    const key = merchantKey(income);
    if (!key) continue;
    const original = expenses
      .filter((e) => !used.has(e.id)
        && e.account === income.account
        && e.amount >= income.amount
        && e.date <= income.date
        && dayDiff(e.date, income.date) <= 30
        && merchantKey(e) === key)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (original) {
      used.add(original.id);
      pairs.push({ refund: income, original });
    }
  }
  return pairs;
}

const TRANSFER_RULES = [
  { label: '转账', pattern: /转账备注|微信转账|转账|轉賬/ },
  { label: '账户划转', pattern: /充值|提现|提現|零钱通|转入|转出|轉入|轉出|还款|還款/ },
];

export function transferCandidates(state) {
  const result = [];
  for (const t of state.transactions) {
    if (t.type !== 'income' && t.type !== 'expense') continue;
    const text = `${t.note} ${rawText(t)}`;
    const rule = TRANSFER_RULES.find((r) => r.pattern.test(text));
    if (!rule) continue;
    // 别人转来的生活费/工资/报销是收入，不是账户间划转
    if (/生活费|工资|薪|回款|报销|奖金/.test(text)) continue;
    result.push({
      id: t.id,
      date: t.date,
      amount: t.amount,
      account: t.account,
      note: t.note,
      type: t.type,
      direction: t.type === 'income' ? 'in' : 'out',
      reason: rule.label,
    });
  }
  return result.sort((a, b) => b.date.localeCompare(a.date));
}

/** 把选中的收入/支出改成资金往来；余额不变，只改变统计口径。 */
export function applyMovement(state, ids) {
  const selected = new Set(ids || []);
  if (!selected.size) throw Error('请先选择要整理的记录');
  const targets = state.transactions.filter((t) => selected.has(t.id));
  if (targets.length !== selected.size) throw Error('部分记录已不存在，请刷新后重试');
  for (const t of targets) {
    if (t.type !== 'income' && t.type !== 'expense') throw Error('只能把收入或支出改为资金往来');
  }
  return {
    ...state,
    transactions: state.transactions.map((t) => (selected.has(t.id)
      ? { ...t, type: 'movement', direction: t.type === 'income' ? 'in' : 'out', category: '资金往来' }
      : t)),
  };
}
