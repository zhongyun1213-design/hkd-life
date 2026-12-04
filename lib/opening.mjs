/**
 * 用账单反推期初余额：期初 = 期末 − 账单净流水。
 * 账单只需要有逐笔方向和金额，不要求结单自带期初。
 */
export function groupNet(parsed, groupId) {
  const rows = (parsed?.rows || []).filter((row) => row.groupId === groupId);
  let net = 0;
  for (const row of rows) {
    if (row.direction === 'in') net += row.amount;
    else if (row.direction === 'out') net -= row.amount;
  }
  return net;
}

export function groupChoices(parsed) {
  return (parsed?.groups || [])
    .map((group) => ({
      ...group,
      count: (parsed.rows || []).filter((row) => row.groupId === group.id).length,
    }))
    .filter((group) => group.count > 0);
}

export function openingFromClosing(parsed, groupId, closingMinor) {
  const group = (parsed?.groups || []).find((item) => item.id === groupId);
  if (!group) throw Error('账单里找不到这个账户分组');
  if (!Number.isSafeInteger(closingMinor)) throw Error('请填写有效的期末余额');
  const net = groupNet(parsed, groupId);
  return { group, net, opening: closingMinor - net };
}
