#!/usr/bin/env node
/**
 * 汇丰交易提醒 → 自动入账。
 *
 * 用法：
 *   node scripts/watch-hsbc-alerts.mjs --dry-run        # 只解析，不写账本
 *   node scripts/watch-hsbc-alerts.mjs                  # 读一次新邮件并入账
 *   node scripts/watch-hsbc-alerts.mjs --loop           # 每 60 秒轮询一次
 *   node scripts/watch-hsbc-alerts.mjs --sample x.eml   # 解析本地样本
 *
 * 配置：仓库根目录的 alerts.config.json（已加入 .gitignore，不要提交）。
 * 详见 README「汇丰交易提醒自动入账」。
 */
import { readFileSync, writeFileSync, existsSync, renameSync, appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { parseHsbcAlert } from '../lib/hsbc-alert.mjs';
import { uuidFor } from '../lib/statement-import.mjs';
import { convertCents, hkdPerUnit } from '../lib/fx-rates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag, fallback = null) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const dryRun = has('--dry-run');
const loop = has('--loop');
const sinceDays = Number(valueOf('--since', '7'));
const samplePath = valueOf('--sample');
const configPath = resolve(ROOT, process.env.HKD_ALERTS_CONFIG || 'alerts.config.json');
const LOG_FILE = resolve(ROOT, process.env.HKD_ALERTS_LOG || 'alerts-run.log');

function loadConfig() {
  if (!existsSync(configPath)) {
    console.error(`找不到配置：${configPath}`);
    console.error('复制 alerts.config.example.json 为 alerts.config.json 后再运行。');
    process.exit(2);
  }
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.imap = config.imap || {};
  config.imap.user = process.env.HKD_IMAP_USER || config.imap.user;
  config.imap.password = process.env.HKD_IMAP_PASS || config.imap.password;
  config.imap.host = config.imap.host || 'imap.gmail.com';
  config.imap.port = Number(config.imap.port || 993);
  config.workerUrl = (process.env.HKD_WORKER_URL || config.workerUrl || '').replace(/\/$/, '');
  config.syncKey = process.env.HKD_SYNC_KEY || config.syncKey;
  if (!config.imap.user || !config.imap.password) {
    console.error('缺少 imap.user / imap.password（Gmail 需要应用专用密码）。');
    process.exit(2);
  }
  if (!config.workerUrl || !config.syncKey) {
    console.error('缺少 workerUrl / syncKey，无法入账（可以先加 --dry-run 只看解析）。');
  }
  config.days = Number(config.days || sinceDays);
  config.cutover = config.cutover ? new Date(config.cutover) : null;
  config.stateFile = resolve(ROOT, config.stateFile || 'alerts-state.json');
  config.ratesFile = resolve(ROOT, config.ratesFile || 'alerts-rates.json');
  config.ignoreEventIds = Array.isArray(config.ignoreEventIds) ? config.ignoreEventIds : [];
  if (!config.accounts || typeof config.accounts !== 'object') config.accounts = {};
  return config;
}

function loadState(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { processed: {} };
  }
}

function saveState(path, state) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmp, path);
}

function log(...parts) {
  const stamp = new Date().toLocaleString('zh-HK', { hour12: false });
  const line = `[${stamp}] ${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}`;
  console.log(line);
  try {
    appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch {
    /* 日志写不进去不影响记账 */
  }
}

function accountFor(config, card) {
  const accounts = config.accounts;
  return (card && accounts[card]) || accounts.default || null;
}

async function postAlert(config, payload) {
  const response = await fetch(`${config.workerUrl}/api/capture/hsbc-alert`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.syncKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

async function handleMessage(config, state, message, ledger) {
  const eventId = await uuidFor(`hsbc-mail|${message.messageId || message.uid}`);
  if (config.ignoreEventIds.includes(eventId)) return 'skipped';
  const previous = state.processed[eventId];
  if (previous && ['ok', 'duplicate', 'existing'].includes(previous.status)) {
    return 'skipped';
  }

  const parsed = parseHsbcAlert(message.text || '');
  if (!parsed.ok) {
    log('解析失败：', (message.subject ? '[' + message.subject + '] ' : '') + parsed.errors.join('；'));
    state.processed[eventId] = { at: new Date().toISOString(), status: 'unparsed', errors: parsed.errors };
    return 'error';
  }

  const account = accountFor(config, parsed.fields.card);
  if (!account) {
    log(`缺少账户映射：卡尾号 ${parsed.fields.card || '未知'}，请在 accounts 里配置。`);
    state.processed[eventId] = { at: new Date().toISOString(), status: 'no-account' };
    return 'error';
  }

  // 外币（含人民币）先按当日汇率折成账户币种，入账金额始终是港币
  let currency = parsed.fields.currency;
  let amountCents = parsed.fields.amountCents;
  let noteSuffix = '';
  const accountCurrency = ledger?.account?.currency || 'HKD';
  if (currency !== accountCurrency) {
    let rate;
    try {
      rate = await hkdPerUnit(currency, { cachePath: config.ratesFile });
    } catch (error) {
      log('取汇率失败，跳过：', error.message);
      state.processed[eventId] = { at: new Date().toISOString(), status: 'fx-failed' };
      return 'error';
    }
    const converted = convertCents(amountCents, rate);
    if (!converted) {
      log(`无法把 ${currency} ${parsed.fields.amountText} 换成 ${accountCurrency}，跳过。`);
      state.processed[eventId] = { at: new Date().toISOString(), status: 'fx-failed' };
      return 'error';
    }
    noteSuffix = `${currency} ${parsed.fields.amountText} @ ${rate.toFixed(4)}`;
    amountCents = converted;
    currency = accountCurrency;
  }

  if (ledger && alreadyRecorded(ledger, { ...parsed.fields, amountCents, currency })) {
    log('账本里已有同日同金额同商户的记录，跳过：',
      `${currency} ${(amountCents / 100).toFixed(2)} · ${parsed.fields.merchant}`);
    state.processed[eventId] = { at: new Date().toISOString(), status: 'existing' };
    return 'existing';
  }

  const payload = {
    eventId,
    accountName: account,
    currency,
    amount: (amountCents / 100).toFixed(2),
    merchant: parsed.fields.merchant,
    date: parsed.fields.date,
    card: parsed.fields.card || undefined,
    noteSuffix: noteSuffix || undefined,
    dryRun,
  };

  if (dryRun) {
    log('解析通过（dry-run，未入账）：', JSON.stringify(payload));
    return 'dry-run';
  }
  if (!config.workerUrl || !config.syncKey) {
    log('没有配置 workerUrl / syncKey，跳过入账。');
    return 'error';
  }

  const { status, body } = await postAlert(config, payload);
  if (status === 200) {
    state.processed[eventId] = { at: new Date().toISOString(), status: body.duplicate ? 'duplicate' : 'ok' };
    log(body.duplicate ? '已存在，跳过：' : '已入账：',
      `${currency} ${(amountCents / 100).toFixed(2)} · ${parsed.fields.merchant}`
      + (noteSuffix ? `（${noteSuffix}）` : ''));
    return body.duplicate ? 'skipped' : 'ok';
  }
  state.processed[eventId] = { at: new Date().toISOString(), status: 'failed', error: body.error || status };
  log(`入账失败（HTTP ${status}）：`, body.error || body.message || '未知错误');
  return 'error';
}

function looksLikeHsbcAlert(envelope) {
  const from = (envelope.from || []).map((item) => item.address || '').join(' ').toLowerCase();
  const subject = String(envelope.subject || '');
  const fromHsbc = from.includes('hsbc.com.hk');
  // 只认真正的交易成功提醒；「留意交易是否經您授權」这类安全提示不算
  const subjectHit = /transaction has been made|交易已完成|交易已成功|交易完成/i.test(subject);
  return fromHsbc && subjectHit;
}

async function loadLedger(config) {
  const response = await fetch(`${config.workerUrl}/api/state`, {
    headers: { Authorization: `Bearer ${config.syncKey}`, Origin: config.workerUrl },
  });
  if (!response.ok) throw new Error(`读取账本失败：HTTP ${response.status}`);
  const { state } = await response.json();
  const account = state.accounts.find((item) => item.name === config.accounts.default
    || Object.values(config.accounts).includes(item.name));
  if (!account) throw new Error(`账本里找不到账户：${config.accounts.default}`);
  const existing = state.transactions
    .filter((item) => item.account === account.id)
    .map((item) => ({ date: item.date, amount: item.amount, note: String(item.note || '') }));
  return { account, existing };
}

/** 同一天、同金额、备注能对上商户 → 视为已经记过，避免和手工记录重复。 */
function alreadyRecorded(ledger, fields) {
  const key = String(fields.merchant || '').split(/\s+/)[0].toLowerCase();
  if (key.length < 2) return false;
  return ledger.existing.some((item) => item.date === fields.date
    && item.amount === fields.amountCents
    && item.note.trim().length >= 2
    && (item.note.toLowerCase().includes(key) || key.includes(item.note.trim().toLowerCase())));
}

async function runOnce(config, state) {
  const client = new ImapFlow({
    host: config.imap.host,
    port: config.imap.port,
    secure: config.imap.secure !== false,
    auth: { user: config.imap.user, pass: config.imap.password },
    logger: false,
  });
  await client.connect();
  const counts = { ok: 0, skipped: 0, existing: 0, error: 0, 'dry-run': 0 };
  let ledger = null;
  try {
    ledger = await loadLedger(config);
    log(`账本账户：${ledger.account.name}，已有 ${ledger.existing.length} 笔记录用于去重`);
  } catch (error) {
    log('读取账本失败，本轮不做跨来源去重：', error.message);
  }
  try {
    const lock = await client.getMailboxLock(config.mailbox || 'INBOX');
    try {
      const since = new Date(Date.now() - config.days * 86400000);
      const messages = [];
      for await (const msg of client.fetch({ since }, { envelope: true, source: true, uid: true })) {
        // 只处理 cutover 之后收到的邮件，避免把历史提醒一次性回填成重复记录
        if (config.cutover && msg.envelope?.date && new Date(msg.envelope.date) < config.cutover) continue;
        if (!looksLikeHsbcAlert(msg.envelope || {})) continue;
        messages.push(msg);
      }
      log(`找到 ${messages.length} 封汇丰提醒（最近 ${config.days} 天）`);
      for (const msg of messages) {
        let text = '';
        try {
          const mail = await simpleParser(msg.source);
          text = mail.text || mail.html || '';
        } catch (error) {
          log('邮件解析失败：', error.message);
          counts.error += 1;
          continue;
        }
        const result = await handleMessage(config, state, {
          uid: msg.uid,
          messageId: msg.envelope?.messageId,
          subject: msg.envelope?.subject,
          text,
        }, ledger);
        counts[result] = (counts[result] || 0) + 1;
        saveState(config.stateFile, state);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  log('本轮结果：', JSON.stringify(counts));
  return counts.error > 0 ? 1 : 0;
}

async function runSample(path) {
  const raw = readFileSync(path, 'utf8');
  const parsed = parseHsbcAlert(raw);
  console.log(JSON.stringify(parsed, null, 2));
  return parsed.ok ? 0 : 1;
}

async function main() {
  if (samplePath) return runSample(samplePath);
  const config = loadConfig();
  const state = loadState(config.stateFile);
  if (loop) {
    let stop = false;
    process.on('SIGINT', () => { stop = true; });
    while (!stop) {
      await runOnce(config, state).catch((error) => log('轮询出错：', error.message));
      for (let i = 0; i < 60 && !stop; i += 1) await new Promise((r) => setTimeout(r, 1000));
    }
    return 0;
  }
  return runOnce(config, state);
}

main().then((code) => process.exit(code)).catch((error) => {
  console.error(error);
  process.exit(1);
});
