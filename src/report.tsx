'use client';
import { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronRight, Link2, Printer, RefreshCw, Wallet, X,
} from 'lucide-react';
import { useCloud } from './use-cloud';
import { currentMonth, monthlyReport, shiftMonth } from '../lib/report.mjs';
import { applyMovement } from '../lib/reconcile.mjs';
type Any = any;
const fmt = (n: number) => new Intl.NumberFormat('en-HK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const short = (n: number) => new Intl.NumberFormat('en-HK', { maximumFractionDigits: 0 }).format(n);
const money = (n: number) => 'HK$ ' + fmt(n);
const COLORS = ['#b06c49', '#57746b', '#c7b582', '#829aaa', '#9a8ca1', '#a3a878', '#8a6f62'];

function monthOptions(): string[] {
  const base = currentMonth();
  return Array.from({ length: 12 }, (_, i) => shiftMonth(base, -i));
}

function Donut({ items, total }: Any) {
  let cursor = 0;
  const segments = items.map((item: Any, index: number) => {
    const start = cursor;
    cursor += item.share * 100;
    return `${COLORS[index % COLORS.length]} ${start}% ${cursor}%`;
  });
  return (
    <div className="report-donut-wrap">
      <div className="report-donut" style={{ background: segments.length ? `conic-gradient(${segments.join(',')})` : '#eee' }}>
        <div className="report-donut-hole">
          <small>净消费</small>
          <strong>{short(total)}</strong>
        </div>
      </div>
      <div className="report-legend">
        {items.slice(0, 6).map((item: Any, index: number) => (
          <div key={item.name}>
            <i style={{ background: COLORS[index % COLORS.length] }} />
            <span>{item.name}</span>
            <strong>{fmt(item.amount)}</strong>
            <small>{(item.share * 100).toFixed(0)}%</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function Trend({ report, active, onPick }: Any) {
  const width = 620;
  const height = 170;
  const pad = 18;
  const values = report.daily.map((d: Any) => d.amount);
  const max = Math.max(...values, report.budget.daily * 1.4, 1);
  const step = (width - pad * 2) / Math.max(1, values.length - 1);
  const pointY = (value: number) => height - pad - (value / max) * (height - pad * 2);
  const points = values.map((value: number, index: number) => `${(pad + index * step).toFixed(1)},${pointY(value).toFixed(1)}`).join(' ');
  const budgetY = pointY(report.budget.daily);
  const todayIndex = report.current ? Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Hong_Kong' }).slice(8, 10)) - 1 : -1;
  const todayX = todayIndex >= 0 ? pad + todayIndex * step : null;
  return (
    <svg className="report-trend" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="每日消费趋势，点击某一天查看金额">
      <line x1={pad} y1={budgetY} x2={width - pad} y2={budgetY} stroke="#c7b582" strokeDasharray="5 5" strokeWidth="1" />
      <text x={width - pad} y={budgetY - 6} textAnchor="end" fontSize="9" fill="#a79367">参考日均 {short(report.budget.daily)}</text>
      {todayX !== null && <line x1={todayX} y1={pad} x2={todayX} y2={height - pad} stroke="#9fb0a2" strokeDasharray="3 4" strokeWidth="1" />}
      <polyline points={points} fill="none" stroke="#294e44" strokeWidth="2" strokeLinejoin="round" />
      {values.map((value: number, index: number) => (
        <circle key={index} cx={pad + index * step} cy={pointY(value)} r={value > 0 ? 2.2 : 0} fill="#294e44" />
      ))}
      {active !== null && values[active] !== undefined && (
        <>
          <line x1={pad + active * step} y1={pad} x2={pad + active * step} y2={height - pad} stroke="#b06c49" strokeDasharray="4 3" strokeWidth="1" />
          <circle cx={pad + active * step} cy={pointY(values[active])} r="4" fill="#b06c49" />
        </>
      )}
      {report.daily.map((day: Any, index: number) => (
        <rect
          key={day.date}
          x={pad + index * step - step / 2}
          y={pad}
          width={Math.max(step, 4)}
          height={height - pad * 2}
          fill="transparent"
          style={{ cursor: 'pointer' }}
          role="button"
          tabIndex={0}
          aria-label={`${day.date} 消费 ${fmt(day.amount)}，${day.count} 笔`}
          onClick={() => onPick(index)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onPick(index);
            }
          }}
        />
      ))}
      <text x={pad} y={height - 4} fontSize="9" fill="#a0aa90">1 日</text>
      <text x={width - pad} y={height - 4} textAnchor="end" fontSize="9" fill="#a0aa90">{values.length} 日</text>
    </svg>
  );
}

export default function Report() {
  const { state, loaded, busy, status, error, setError, load, save } = useCloud();
  const [month, setMonth] = useState(currentMonth());
  const [budgetMode, setBudgetMode] = useState('manual');
  const [day, setDay] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<Any>(null);
  const [message, setMessage] = useState('');
  const report = useMemo(() => monthlyReport(state, month, { budgetMode }), [state, month, budgetMode]);

  function toggle(id: string) {
    setPicked((previous) => {
      const next = new Set(previous);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  async function commit() {
    setError('');
    setMessage('');
    try {
      const next = applyMovement(state, [...picked]);
      if (await save(next)) {
        setMessage(`已把 ${picked.size} 笔改成资金往来；余额不变，消费统计已修正。`);
        setPicked(new Set());
      }
    } catch (e: Any) {
      setError(e.message);
    }
  }

  async function moveOne(id: string) {
    setError('');
    try {
      const next = applyMovement(state, [id]);
      if (await save(next)) {
        setMessage('已把 1 笔改成资金往来；余额不变，消费统计已修正。');
        setDetail(null);
        setPicked(new Set());
      }
    } catch (e: Any) {
      setError(e.message);
    }
  }

  async function ignoreOne(id: string) {
    setError('');
    try {
      const next = structuredClone(state);
      next.settings.ignoredTransfers = [...(next.settings.ignoredTransfers || []), id];
      if (await save(next)) {
        setMessage('已忽略这笔，它仍按原来的收入/支出记录，不会再提示整理。');
        setDetail(null);
        setPicked(new Set());
      }
    } catch (e: Any) {
      setError(e.message);
    }
  }

  async function restoreIgnored() {
    setError('');
    try {
      const next = structuredClone(state);
      next.settings.ignoredTransfers = [];
      if (await save(next)) setMessage('已恢复全部被忽略的转账，会重新出现在待整理列表里。');
    } catch (e: Any) {
      setError(e.message);
    }
  }

  if (!loaded) return <div className="notice">正在读取账本。</div>;
  if (!state.accounts.length) return <div className="notice">先添加账户并记录几笔，报告才有内容。</div>;

  const diffs = report.reconcile;
  const diffCount = diffs.unmatchedAlerts.length + diffs.unmatchedStatements.length;

  return (
    <div className="report-page" id="report-print">
      <div className="report-toolbar">
        <div className="report-month">
          <select value={month} onChange={(e) => { setMonth(e.target.value); setPicked(new Set()); setDay(null); setMessage(''); }} aria-label="选择月份">
            {monthOptions().map((value) => <option key={value} value={value}>{value.replace('-', ' 年 ')} 月</option>)}
          </select>
          <button className="sync" onClick={load} disabled={busy}><span className="status-dot" />{status}<RefreshCw size={13} /></button>
        </div>
        <div className="report-budget-toggle">
          <span>预算口径</span>
          <div className="segmented">
            <button className={budgetMode === 'manual' ? 'selected' : ''} onClick={() => { setBudgetMode('manual'); setDay(null); }}>手动 {state.settings.daily}</button>
            <button className={budgetMode === 'auto' ? 'selected' : ''} onClick={() => { setBudgetMode('auto'); setDay(null); }}>按近 30 天</button>
          </div>
        </div>
        <button className="secondary compact" onClick={() => window.print()}><Printer size={14} />打印 / 存为 PDF</button>
      </div>

      {error && <div className="alert" role="alert">{error}</div>}
      {message && <div className="report-success">{message}</div>}

      <section className="report-kpis">
        <div className="report-kpi">
          <span>净消费 <small>已扣除退款、排除转账</small></span>
          <strong>{money(report.netExpense)}</strong>
          <p className={report.netExpense > report.previous.expense ? 'up' : 'down'}>
            {report.netExpense >= report.previous.expense ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            较上月 {report.previous.month}：{money(report.previous.expense)}
          </p>
        </div>
        <div className="report-kpi">
          <span>收入 <small>不含退款和转账</small></span>
          <strong>{money(report.income)}</strong>
          <p>结余 {money(report.balance)}</p>
        </div>
        <div className="report-kpi">
          <span>{report.budget.mode === 'auto' ? '自动日均' : '日均预算'} <small>{report.budget.mode === 'auto' ? `近 ${report.budget.sampleDays || 0} 天实际` : `按 ${report.elapsed} 天计`}</small></span>
          <strong>{money(report.budget.daily)}</strong>
          <p className={report.budget.variance > 0 ? 'up' : 'down'}>
            实际日均 {money(report.netExpense / Math.max(1, report.elapsed))}
          </p>
        </div>
        <div className="report-kpi">
          <span>月底预测 <small>按当前节奏</small></span>
          <strong>{money(report.budget.projected || 0)}</strong>
          <p className={report.budget.variance > 0 ? 'up' : 'down'}>
            预算 {money(report.budget.expected)}，{report.budget.variance > 0 ? '超出 ' : '还剩 '}{money(Math.abs(report.budget.variance))}
          </p>
        </div>
      </section>

      <div className="report-grid">
        <section className="panel">
          <div className="section-head"><h2>钱花在哪 <span>CATEGORY</span></h2></div>
          {report.categories.length ? <Donut items={report.categories} total={report.netExpense} /> : <p className="fine-print">本月还没有消费记录。</p>}
        </section>
        <section className="panel">
          <div className="section-head"><h2>商户排行 <span>MERCHANTS</span></h2></div>
          {report.merchants.length ? (
            <div className="category-bars">
              {report.merchants.slice(0, 8).map((m: Any, i: number) => (
                <div className="category" key={m.name}>
                  <div><span><i style={{ background: COLORS[i % COLORS.length] }} />{m.name}</span><strong>{fmt(m.amount)}</strong></div>
                  <div className="bar"><span style={{ width: `${(m.amount / report.merchants[0].amount) * 100}%`, background: COLORS[i % COLORS.length] }} /></div>
                  <small className="report-count">{m.count} 笔</small>
                </div>
              ))}
            </div>
          ) : <p className="fine-print">本月还没有消费记录。</p>}
        </section>
      </div>

      <section className="panel">
        <div className="section-head"><h2>每日消费 <span>DAILY</span></h2><p>点任意一天查看金额；虚线是参考日均</p></div>
        <Trend report={report} active={day} onPick={setDay} />
        {day !== null && report.daily[day] && (
          <div className="report-day-info">
            <strong>{report.daily[day].date}</strong>
            <span>消费 {money(report.daily[day].amount)}</span>
            <span>{report.daily[day].count} 笔</span>
            <button className="text-button" onClick={() => setDay(null)}>关闭</button>
          </div>
        )}
      </section>

      <div className="report-grid">
        <section className="panel">
          <div className="section-head"><h2>提醒与结单对账 <span>RECONCILE</span></h2></div>
          {!diffs.hasStatement ? (
            <p className="fine-print">还没有导入汇丰结单。导入后，这里会自动把「汇丰提醒」记的账和结单逐笔配对，重复的只算一次。</p>
          ) : (
            <>
              <div className="report-facts">
                <div><CheckCircle2 size={15} /><strong>{diffs.pairs.length}</strong><small>已配对</small></div>
                <div><AlertTriangle size={15} /><strong>{diffs.unmatchedAlerts.length}</strong><small>提醒未配对</small></div>
                <div><Link2 size={15} /><strong>{diffs.unmatchedStatements.length}</strong><small>结单未配对</small></div>
              </div>
              {diffs.unmatchedAlerts.slice(0, 5).map((t: Any) => (
                <div className="report-line" key={t.id}><span>{t.date}</span><strong>{fmt(t.amount / 100)}</strong><small>{t.note}</small></div>
              ))}
              {diffs.unmatchedStatements.slice(0, 5).map((t: Any) => (
                <div className="report-line" key={t.id}><span>{t.date}</span><strong>{fmt(t.amount / 100)}</strong><small>{t.note}</small></div>
              ))}
              {diffCount === 0 && <p className="fine-print">本月提醒和结单全部对上。</p>}
            </>
          )}
        </section>

        <section className="panel">
          <div className="section-head"><h2>退款 <span>REFUNDS</span></h2></div>
          {report.refunds.length ? (
            <>
              <div className="report-refund-total">已从消费中扣除 <strong>{money(report.refundTotal)}</strong></div>
              {report.refunds.slice(0, 6).map((pair: Any) => (
                <div className="report-line" key={pair.refund.id}>
                  <span>{pair.refund.date}</span>
                  <strong>{fmt(pair.refund.amount / 100)}</strong>
                  <small>{pair.refund.note} · 原消费 {pair.original.date}</small>
                </div>
              ))}
            </>
          ) : <p className="fine-print">本月没有识别到退款。</p>}
        </section>
      </div>

      <section className="panel">
        <div className="section-head">
          <h2>待整理的资金往来 <span>TRANSFERS</span></h2>
          <button className="primary compact" disabled={busy || !picked.size} onClick={commit}>
            改为资金往来（{picked.size}）
          </button>
        </div>
        {report.transfers.length ? (
          <>
            <p className="fine-print">这些是转账、充值、提现或还款，按收入/支出记会把消费和收入算大。改成「资金往来」后余额不变，只修正统计口径。</p>
            {report.transfers.map((c: Any) => (
              <div className="report-line report-check" key={c.id}>
                <input type="checkbox" checked={picked.has(c.id)} disabled={busy} onChange={() => toggle(c.id)} />
                <span>{c.date}</span>
                <strong>{fmt(c.amountHKD)}</strong>
                <small>{c.note} · {c.reason}</small>
                <button className="report-open" type="button" aria-label={`查看 ${c.date} 的详情`} onClick={() => setDetail(c)}>
                  <ChevronRight size={15} />
                </button>
              </div>
            ))}
          </>
        ) : <p className="fine-print">本月没有识别到转账类流水。</p>}
        {report.ignoredCount > 0 && (
          <p className="fine-print">
            已忽略 {report.ignoredCount} 笔，不再提示。
            <button className="text-button" onClick={restoreIgnored}>全部恢复</button>
          </p>
        )}
      </section>

      <section className="panel">
        <div className="section-head"><h2>异常消费 <span>UNUSUAL</span></h2><p>日均预算的 3 倍以上，或明显高于本月典型消费</p></div>
        {report.anomalies.length ? report.anomalies.map((a: Any) => (
          <div className="report-line" key={a.id}>
            <span>{a.date}</span><strong>{fmt(a.amount)}</strong>
            <small>{a.note}{a.ratio ? ` · 约典型值的 ${a.ratio.toFixed(1)} 倍` : ''}</small>
          </div>
        )) : <p className="fine-print">本月没有明显异常的消费。</p>}
      </section>

      <p className="fine-print report-note">
        口径：净消费 = 支出 − 已识别退款；转账、充值、提现、还款按建议口径排除；提醒与结单配对后只算一次。
        汇率使用「偏好与数据」里的参考汇率，实际结单金额可能有差异。
      </p>

      {detail && (() => {
        const tx = state.transactions.find((item: Any) => item.id === detail.id);
        const account = tx ? state.accounts.find((item: Any) => item.id === tx.account) : null;
        return (
          <div className="overlay" onClick={(event) => { if (event.target === event.currentTarget && !busy) setDetail(null); }}>
            <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-detail-title">
              <div className="section-head">
                <h2 id="transfer-detail-title">资金往来详情</h2>
                <button className="icon" aria-label="关闭详情" onClick={() => setDetail(null)}><X size={20} /></button>
              </div>
              {tx ? (
                <>
                  <dl className="raw-record">
                    <div><dt>日期</dt><dd>{tx.date}{tx.source?.timestamp ? ` · ${tx.source.timestamp}` : ''}</dd></div>
                    <div><dt>金额</dt><dd>{account?.name || '未知账户'} · {account?.currency || ''} {fmt(tx.amount / 100)}{account?.currency && account.currency !== 'HKD' ? `（折合 HK$ ${fmt(detail.amountHKD)}）` : ''}</dd></div>
                    <div><dt>类型</dt><dd>{tx.type === 'income' ? '收入' : '支出'} · 建议改为资金往来（{detail.direction === 'in' ? '转入' : '转出'}）</dd></div>
                    <div><dt>识别原因</dt><dd>{detail.reason}</dd></div>
                    <div><dt>备注</dt><dd>{tx.note || '—'}</dd></div>
                    {tx.source && <div><dt>来源账单</dt><dd>{tx.source.fileName} · {tx.source.location}</dd></div>}
                  </dl>
                  {tx.source?.raw && Object.keys(tx.source.raw).length > 0 && (
                    <details className="transfer-raw">
                      <summary>原始账单字段</summary>
                      <dl className="raw-record">
                        {Object.entries(tx.source.raw).map(([key, value]) => (
                          <div key={key}><dt>{key}</dt><dd>{String(value)}</dd></div>
                        ))}
                      </dl>
                    </details>
                  )}
                  <p className="fine-print">改成资金往来后余额不变，只是这笔不再计入收入和消费。之后想反悔，可以在收支明细里改回收入/支出。</p>
                </>
              ) : <p className="fine-print">这笔记录已经不存在，可能已在其他设备删除。</p>}
              <div className="dialog-actions">
                <button className="secondary" onClick={() => setDetail(null)}>关闭</button>
                {tx && <button className="secondary" disabled={busy} onClick={() => ignoreOne(tx.id)}>忽略这笔</button>}
                {tx && <button className="primary" disabled={busy} onClick={() => moveOne(tx.id)}>改为资金往来</button>}
              </div>
            </section>
          </div>
        );
      })()}
    </div>
  );
}
