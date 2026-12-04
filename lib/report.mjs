/**
 * 月度财务报告（纯函数）。
 *
 * 口径：
 * - 收入/支出按账户币种折算成 HKD（用设置里的参考汇率）
 * - 转账不计入收支；资金往来（movement）也不计入
 * - 能对上原消费的收入视为退款，从当月消费里扣除，不计入收入
 */
import { toHKD, today, daysBetween } from './finance.mjs';
import {
  isAlertTransaction,
  matchAlerts,
  merchantKey,
  merchantLabel,
  refundPairs,
  transferCandidates,
} from './reconcile.mjs';

export function currentMonth() {
  return today().slice(0, 7);
}

export function shiftMonth(month, offset) {
  const [year, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, m - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}

export function daysInMonth(month) {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

function makeConverter(state) {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const rate = state.settings.rate;
  return (item) => toHKD(item.amount, accounts.get(item.account)?.currency || 'HKD', rate);
}

function monthTotals(state, month, convert, skip = new Set()) {
  const inMonth = (t) => String(t.date).startsWith(month);
  const refunds = refundPairs(state);
  const refundIds = new Set(refunds.filter((p) => inMonth(p.refund)).map((p) => p.refund.id));
  let income = 0;
  let expense = 0;
  for (const t of state.transactions) {
    if (!inMonth(t) || t.type === 'transfer' || t.type === 'movement' || skip.has(t.id)) continue;
    const amount = convert(t);
    if (t.type === 'income') {
      if (!refundIds.has(t.id)) income += amount;
    } else if (t.type === 'expense') {
      expense += amount;
    }
  }
  return { income, expense, refunds };
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * 按最近 30 天的真实消费速度算一条参考日均：
 * 只算支出，排除转账候选和「提醒/结单」重复项；天数从第一笔消费算起，最多 30 天。
 */
export function adaptiveDaily(state, reference = today()) {
  const convert = makeConverter(state);
  const reconcile = matchAlerts(state);
  const duplicate = new Set(reconcile.pairs.map((p) => p.alert.id));
  const ignored = new Set(state.settings.ignoredTransfers || []);
  const transfers = new Set(transferCandidates(state).filter((c) => !ignored.has(c.id)).map((c) => c.id));
  const start = new Date(Date.parse(reference + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
  const expenses = state.transactions.filter((t) => t.type === 'expense'
    && t.date >= start && t.date <= reference
    && !duplicate.has(t.id) && !transfers.has(t.id));
  if (!expenses.length) {
    return { daily: state.settings.daily, observed: 0, total: 0, fallback: true };
  }
  const first = expenses.map((t) => t.date).sort()[0];
  const observed = Math.min(30, Math.max(1, daysBetween(first, reference) + 1));
  const total = expenses.reduce((sum, t) => sum + convert(t), 0);
  return { daily: total / observed, observed, total, fallback: false };
}

export function monthlyReport(state, month = currentMonth(), options = {}) {
  const budgetMode = options.budgetMode === 'auto' ? 'auto' : 'manual';
  const convert = makeConverter(state);
  const inMonth = (t) => String(t.date).startsWith(month);
  const refunds = refundPairs(state);
  const refundsInMonth = refunds.filter((p) => inMonth(p.refund));
  const refundIds = new Set(refundsInMonth.map((p) => p.refund.id));
  const reconcile = matchAlerts(state);
  // 提醒和结单都记过同一笔时，只按结单算一次，避免双计
  const duplicateAlerts = new Set(reconcile.pairs.map((p) => p.alert.id));
  const ignored = new Set(state.settings.ignoredTransfers || []);
  const transfers = transferCandidates(state)
    .filter((c) => c.date.startsWith(month) && !ignored.has(c.id))
    .map((c) => ({ ...c, amountHKD: convert(c) }));
  // 建议改成资金往来的流水先按「非消费」口径统计，避免把转账算成收入/支出
  const exclusion = new Set([...duplicateAlerts, ...transfers.map((c) => c.id)]);

  const me = monthTotals(state, month, convert, exclusion);
  const previous = monthTotals(state, shiftMonth(month, -1), convert, exclusion);
  const refundTotal = refundsInMonth.reduce((sum, p) => sum + convert(p.refund), 0);
  const netExpense = me.expense - refundTotal;

  const categoryMap = new Map();
  const merchantMap = new Map();
  const daily = Array.from({ length: daysInMonth(month) }, (_, i) => ({
    date: `${month}-${String(i + 1).padStart(2, '0')}`,
    amount: 0,
    count: 0,
  }));
  const monthExpenses = [];
  for (const t of state.transactions) {
    if (!inMonth(t) || t.type !== 'expense' || exclusion.has(t.id)) continue;
    const amount = convert(t);
    monthExpenses.push({ ...t, amountHKD: amount });
    categoryMap.set(t.category, (categoryMap.get(t.category) || 0) + amount);
    const key = merchantKey(t) || 'unknown';
    const entry = merchantMap.get(key) || { name: merchantLabel(t) || '未识别商户', amount: 0, count: 0 };
    entry.amount += amount;
    entry.count += 1;
    merchantMap.set(key, entry);
    const day = Number(t.date.slice(8, 10)) - 1;
    if (daily[day]) {
      daily[day].amount += amount;
      daily[day].count += 1;
    }
  }

  const categories = [...categoryMap.entries()]
    .map(([name, amount]) => ({ name, amount, share: me.expense > 0 ? amount / me.expense : 0 }))
    .sort((a, b) => b.amount - a.amount);
  const merchants = [...merchantMap.values()].sort((a, b) => b.amount - a.amount);
  const expenses = monthExpenses.map((t) => t.amountHKD);
  const typical = median(expenses);
  const auto = budgetMode === 'auto' ? adaptiveDaily(state) : null;
  const dailyBudget = auto ? auto.daily : state.settings.daily;
  const total = daysInMonth(month);
  const now = today();
  const current = month === currentMonth();
  const elapsed = current ? Number(now.slice(8, 10)) : total;
  const expected = Math.round(dailyBudget * elapsed);
  const remainingDays = Math.max(0, total - elapsed);
  const projected = elapsed > 0 ? Math.round(netExpense / elapsed * total) : null;

  const anomalies = monthExpenses
    .filter((t) => t.amountHKD >= Math.max(dailyBudget * 3, typical * 4, 1))
    .sort((a, b) => b.amountHKD - a.amountHKD)
    .slice(0, 5)
    .map((t) => ({
      id: t.id,
      date: t.date,
      amount: t.amountHKD,
      note: t.note,
      ratio: typical > 0 ? t.amountHKD / typical : null,
    }));

  return {
    month,
    current,
    days: total,
    elapsed,
    remainingDays,
    income: me.income,
    expense: me.expense,
    netExpense,
    refundTotal,
    refunds: refundsInMonth,
    balance: me.income - netExpense,
    categories,
    merchants,
    daily,
    typical,
    budget: {
      mode: budgetMode,
      daily: dailyBudget,
      sampleDays: auto?.observed ?? null,
      expected,
      actual: netExpense,
      variance: netExpense - expected,
      projected,
    },
    anomalies,
    reconcile,
    transfers,
    ignoredCount: ignored.size,
    previous: {
      month: shiftMonth(month, -1),
      income: previous.income,
      expense: previous.expense,
    },
  };
}
