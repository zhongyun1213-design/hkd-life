import { useMemo,useState } from 'react';
import { FileUp,CheckCircle2,AlertCircle,Trash2 } from 'lucide-react';
import { useCloud } from './use-cloud';
import { readStatement } from './import-readers';
import { prepareImport,applyImport,importStatus,undoImport } from '../lib/import-apply.mjs';
import { suggestAccountId } from '../lib/import-mapping.mjs';
import { cents,totals } from '../lib/statement-import.mjs';
type Any=any;
const money=(n:number)=>new Intl.NumberFormat('en-HK',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n/100);
export default function StatementImport(){
 const {state,busy,save,setError}=useCloud();
 const [file,setFile]=useState<File|null>(null),[password,setPassword]=useState(''),[reading,setReading]=useState(false),[preview,setPreview]=useState<Any>(null),[mappings,setMappings]=useState<Any>({}),[edits,setEdits]=useState<Any>({}),[message,setMessage]=useState(''),[issue,setIssue]=useState(''),[agreed,setAgreed]=useState(false),[undo,setUndo]=useState<Any>(null),[showRaw,setShowRaw]=useState<Any>(null),[confirm,setConfirm]=useState(false);
 const statuses=useMemo(()=>preview?importStatus(preview,state):[],[preview,state]);
 const accountRanges=useMemo(()=>{
  const ranges=new Map<string,{first:string,last:string}>();
  for(const entry of state.transactions){
   if(entry.source?.provider!=='wechat' && entry.source?.provider!=='hsbc')continue;
   const range=ranges.get(entry.account);
   if(!range)ranges.set(entry.account,{first:entry.date,last:entry.date});
   else {
    if(entry.date<range.first)range.first=entry.date;
    if(entry.date>range.last)range.last=entry.date;
   }
  }
  return ranges;
 },[state.transactions]);
 const fresh=statuses.filter((s:string)=>s==='new').length,duplicates=statuses.length-fresh;
 async function read(){
  if(!file)return;setReading(true);setIssue('');setMessage('');setPreview(null);setEdits({});setAgreed(false);setConfirm(false);
  try{
   const parsed=await readStatement(file,password),p=await prepareImport(parsed,file.name,parsed.fileId),mapping:Any={};
   for(const g of p.groups){mapping[g.id]={account:suggestAccountId(g,state.accounts),name:g.name,opening:g.opening??0};}
   setMappings(mapping);setPreview(p);
  }catch(e:Any){setIssue(e.message||'无法读取文件，请确认是原始导出格式');}finally{setReading(false);}
 }
 async function commit(){setIssue('');try{const result=await applyImport(state,preview,mappings,edits);if(await save(result.state)){setMessage(`已保存 ${result.added} 笔流水；${result.duplicates} 笔已存在，未重复入账。原文件未上传，流水将按现有同步设置同步。`);setPreview(null);setConfirm(false);setPassword('');}}catch(e:Any){setIssue(e.message);setConfirm(false);}}
 const possible=(r:Any)=>{
  if(!preview||statuses[r.index]!=='new')return false;const a=mappings[r.groupId]?.account;
  return a&&a!=='new'&&state.transactions.some((t:Any)=>t.account===a&&t.date===r.date&&t.amount===r.amount&&(t.type===r.type||t.type==='movement')&&t.source?.key!==r.key);
 };
 const possibleCount=preview?.rows.filter(possible).length||0;
 const directionLabel=(r:Any)=>r.direction==='in'?'收入':r.direction==='out'?'支出':'不计现金';
 return <div className="statement-import">
 <section className="panel"><h2>各账户已导入的账单范围</h2>
 <p className="fine-print">按已导入流水的首末交易日统计，中间可能有未导入的月份。</p>
 {state.accounts.map((account:Any)=>{
  const range=accountRanges.get(account.id);
  const formatDay=(iso:string)=>{const [year,month,day]=iso.split('-');return `${year}年${Number(month)}月${Number(day)}日`;};
  return <div className="import-history" key={account.id}><div><strong>{account.name} · {account.currency}</strong>
   <small>{range ? formatDay(range.first)+(range.last===range.first?'':' 至 '+formatDay(range.last)) : '尚未导入账单'}</small></div></div>;
 })}
 </section>
 <section className="panel"><div className="section-head"><h2>导入往期账单</h2><FileUp size={20}/></div><p className="import-intro">支持微信支付原始 Excel（.xlsx）和汇丰原始文字版 PDF 结单。先在本机解析、逐笔预览并核对，再确认入账。可导入覆盖更长时期的账单：按流水标识跳过已导入记录，只新增差集（A − B），不覆盖原有分类和备注。</p><div className="import-file-grid"><label className="field"><span>选择账单文件</span><input type="file" accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={reading||busy} onChange={e=>{setFile(e.target.files?.[0]||null);setPreview(null);setIssue('');setMessage('');setAgreed(false);}}/></label><label className="field"><span>PDF 打开密码（如有，仅用于本机读取）</span><input type="password" value={password} autoComplete="off" onChange={e=>setPassword(e.target.value)} disabled={reading}/></label></div><button className="primary" disabled={!file||reading||busy} onClick={read}><FileUp size={15}/>{reading?'正在本机解析…':'读取并预览'}</button><details className="import-help"><summary>从汇丰香港 App 获取消费记录</summary><ol><li>打开 HSBC HK App → 账户 → 选择扣账卡或信用卡 → 电子结单 / 交易记录。</li><li>选好月份后导出或分享为 PDF（要文字版，不要截图或扫描件）。</li><li>回到这里选择该 PDF 导入；「汇丰提醒」记过的账会和结单自动对账。</li></ol><p>应用不会代你登录汇丰或抓取账户数据：汇丰没有面向个人的交易 API，代为登录也不安全。你可以从 App 或网上理财导出结单再导入。</p></details><p className="fine-print">不会自动上传 PDF 或 Excel。确认后的交易明细会像手动记账一样保存和同步。扫描图片 PDF 暂不支持；遇到无法识别或余额不平会阻止导入，不会跳过后假装完成。</p></section>
 {issue&&<div className="alert" role="alert">{issue}</div>}{message&&<div className="import-success" role="status"><CheckCircle2 size={18}/>{message}</div>}
 {preview&&<>
 <section className="panel"><div className="section-head"><h2>{preview.label} · 导入预览</h2><small>{preview.fileName}</small></div><p className="fine-print">{preview.period}</p><div className="import-summary"><div><small>识别流水</small><strong>{preview.rows.length}<span> 笔</span></strong></div><div><small>本次新增</small><strong>{fresh}<span> 笔</span></strong></div><div><small>重复跳过</small><strong>{duplicates}<span> 笔</span></strong></div><div><small>核对项目</small><strong>{preview.checks.filter((c:Any)=>c.ok).length}<span> / {preview.checks.length}</span></strong></div></div>
 {preview.errors.length>0&&<div className="alert"><strong>存在 {preview.errors.length} 项问题，不能确认导入</strong><ul>{preview.errors.map((e:string,i:number)=><li key={i}>{e}</li>)}</ul></div>}
 <div className="import-warnings">{preview.warnings.map((w:string,i:number)=><p key={i}><AlertCircle size={14}/>{w}</p>)}</div>
 <h3>选择每份流水归入哪个账户</h3><p className="fine-print">已有账户的初始余额不会被自动修改。若曾以当前余额作为初始余额，请先调整为最早记账日期的期初余额，再导入历史记录，避免叠加。微信不同支付方式分别归组，不会全部当作微信零钱。</p>
 {preview.groups.map((g:Any)=>{const t=totals(preview.rows.filter((r:Any)=>r.groupId===g.id));return <div className="import-account" key={g.id}><div><strong>{g.name} <small>{g.currency}</small></strong><p>收入 {money(t.income)} · 支出 {money(t.expense)} · {t.count} 笔</p>{g.opening!==null?<p>原结单期初 {money(g.opening)} → 期末 {money(g.closing)}（含 {g.count||0} 笔流水）</p>:<p className="import-unknown">该微信账单没有期初余额；新建账户暂填 0，可能出现负余额，请按实际补充。</p>}</div><div><label className="field"><span>归入账户</span><select value={mappings[g.id]?.account} onChange={e=>setMappings({...mappings,[g.id]:{...mappings[g.id],account:e.target.value}})}><option value="new">新建独立账户</option>{state.accounts.filter((a:Any)=>a.currency===g.currency).map((a:Any)=><option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select></label>{mappings[g.id]?.account==='new'&&<><label className="field"><span>新账户名称</span><input maxLength={120} value={mappings[g.id].name} onChange={e=>setMappings({...mappings,[g.id]:{...mappings[g.id],name:e.target.value}})}/></label><label className="field"><span>新账户期初余额（{g.currency}）</span><input type="number" step="0.01" defaultValue={mappings[g.id].opening/100} onBlur={e=>{try{setMappings({...mappings,[g.id]:{...mappings[g.id],opening:cents(e.target.value)}});setIssue('');}catch{setIssue('期初余额请输入有效数字');}}}/></label></>}</div></div>;})}
 {possibleCount>0&&<div className="alert">发现 {possibleCount} 笔与所选账户现有记录的日期、金额相同。它们可能是手动录入或其他来源的同笔交易，也可能确实是两笔，请核实后再确认。这些记录不会被自动删除。</div>}
 <details className="import-checks"><summary>查看全部核对结果（{preview.checks.length} 项）</summary>{preview.checks.map((c:Any,i:number)=><p key={i}>{c.ok?'✓':'✗'} {c.label} · 原值 {c.expected} / 解析值 {c.actual}{/金额|余额|期初/.test(c.label)?'（分）':''}</p>)}</details>
 </section>
 <section className="panel"><div className="section-head"><h2>逐笔核对 · {preview.rows.length} 笔</h2><small>所有原文均可查看</small></div><div className="statement-table"><table><thead><tr><th>日期 / 原位置</th><th>交易详情</th><th>原金额</th><th>记账方式</th><th>状态</th><th>原文</th></tr></thead><tbody>{preview.rows.map((r:Any)=><tr key={r.key} className={statuses[r.index]==='duplicate'?'duplicate-row':''}><td>{r.timestamp}<small>{r.location}</small></td><td><span>{r.description}</span><small>{r.status}{r.review?' · 请核实是否为本人账户转移':''}</small>{possible(r)&&<strong className="possible-duplicate">疑似已有同日同金额记录</strong>}</td><td className="numeric">{preview.groups.find((g:Any)=>g.id===r.groupId)?.currency} {money(r.amount)}<small>原始方向：{directionLabel(r)}</small></td><td><select aria-label={'第 '+(r.index+1)+' 笔记账方式'} value={edits[r.key]?edits[r.key].type==='movement'?'movement:'+edits[r.key].direction:edits[r.key].type:r.type==='movement'?'movement:'+r.direction:r.type} disabled={statuses[r.index]==='duplicate'} onChange={e=>{const [type,direction]=e.target.value.split(':');setEdits({...edits,[r.key]:{type,direction}});setAgreed(false);}}><option value="income">收入</option><option value="expense">支出</option><option value="movement:in">资金转入（非收入）</option><option value="movement:out">资金转出（非消费）</option><option value="movement:none">不影响现金余额</option></select></td><td>{statuses[r.index]==='duplicate'?'已存在，跳过':'待导入'}</td><td><button className="text-button" onClick={()=>setShowRaw(r)}>查看</button></td></tr>)}</tbody></table></div><p className="fine-print">资金转入 / 转出仍保留金额、原文并影响账户余额，但不计入收入 / 消费分析。确认是本人账户转移、充值或提现时可使用；向他人付款或收到生活费通常保留原收支方向。</p>
 <label className="import-agree"><input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/><span>我已核对账户、期初余额和记账方向{possibleCount>0?'，并确认疑似重复记录确实需要再次入账':''}。</span></label><button className="primary" disabled={busy||!agreed||preview.errors.length>0||(!fresh&&preview.groups.every((g:Any)=>state.accounts.some((a:Any)=>a.importRef===g.importRef)))} onClick={()=>setConfirm(true)}>确认导入 {fresh} 笔</button></section>
 </>}
 <section className="panel"><div className="section-head"><h2>导入历史</h2><small>与账本一起同步</small></div>{(state.imports||[]).length?(state.imports||[]).slice().reverse().map((b:Any)=><div className="import-history" key={b.id}><div><strong>{b.fileName}</strong><small>{new Date(b.importedAt).toLocaleString('zh-CN')} · 识别 {b.detected} / 新增 {b.added} / 跳过 {b.duplicates}</small></div><button className="secondary compact" disabled={busy} onClick={()=>setUndo(b)}><Trash2 size={13}/>撤销批次</button></div>):<p className="review-empty">尚未导入账单。导入前可以先在“偏好与数据”导出完整备份。</p>}</section>
 {showRaw&&<div className="overlay"><section className="dialog wide" role="dialog" aria-modal="true"><h2>账单原始记录</h2><p className="fine-print">{showRaw.location}</p><dl className="raw-record">{Object.entries(showRaw.raw).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl><button className="secondary" onClick={()=>setShowRaw(null)}>关闭</button></section></div>}
 {confirm&&<div className="overlay"><section className="dialog" role="alertdialog" aria-modal="true"><h2>将 {fresh} 笔流水写入账本？</h2><p>同时跳过 {duplicates} 笔已经导入的记录。原文件留在本机，确认后的流水将按现有同步设置更新云端。</p><div className="dialog-actions"><button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>返回核对</button><button className="primary" disabled={busy} onClick={commit}>{busy?'正在保存…':'确认写入'}</button></div></section></div>}
 {undo&&<div className="overlay"><section className="dialog" role="alertdialog" aria-modal="true"><h2>撤销这一批导入？</h2><p>会删除本批次新增的流水，包括你之后编辑过的这些记录。仅由本批次创建、且已无流水的账户也会移除。建议先导出备份；撤销后可以重新导入原文件。</p><div className="dialog-actions"><button className="secondary" disabled={busy} onClick={()=>setUndo(null)}>取消</button><button className="primary" disabled={busy} onClick={async()=>{try{if(await save(undoImport(state,undo.id))){setUndo(null);setMessage('该批次已撤销。');}}catch(e:Any){setIssue(e.message);}}}>确认撤销</button></div></section></div>}
 </div>;
}
