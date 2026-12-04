/**
 * 导入时的账户归属建议。
 *
 * 目标：同一个支付方式不要每次导入都新建账户。
 * - 优先按 importRef（历史导入过的同一账户）
 * - 其次按组名完全一致
 * - 微信账单里「微信 · 零钱」这类组，回退到同名基础账户「微信」
 */
export function suggestAccountId(group, accounts) {
  const list = Array.isArray(accounts) ? accounts : [];
  if (!group) return 'new';
  const currency = group.currency;

  const byRef = list.find((item) => item.importRef && item.importRef === group.importRef
    && (!currency || item.currency === currency));
  if (byRef) return byRef.id;

  const exact = list.find((item) => item.name === group.name
    && (!currency || item.currency === currency));
  if (exact) return exact.id;

  if (String(group.id || '').startsWith('wechat|')) {
    // 只把「微信 · 零钱」并回「微信」；银行卡等其他支付方式保持独立，
    // 否则会把不同渠道的钱混成一个账户。
    const parts = String(group.name || '').split(' · ');
    const base = (parts[0] || '').trim();
    const method = parts.slice(1).join(' · ').trim();
    if (base && /零钱/.test(method)) {
      const byBase = list.find((item) => item.name === base
        && (!currency || item.currency === currency));
      if (byBase) return byBase.id;
    }
  }
  return 'new';
}
