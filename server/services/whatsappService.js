import crypto from 'crypto';
import pool from '../db.js';
import { normalizeRow } from '../utils/rows.js';
import { addChatEvent, addChatEvents, getUserName } from './chatEventService.js';
import { advanceContactOnFirstMessage } from './contactProgressService.js';
import {
  connectInstance,
  createInstance,
  extractMessageText as extractEvolutionMessageText,
  extractQrBase64,
  findChats,
  findMessages,
  getConnectionState,
  isConnectedState,
  jidToPhone as evolutionJidToPhone,
  sendText as evolutionSendText,
  setWebhook,
} from './evolutionClient.js';
import {
  jidToPhone as metaJidToPhone,
  parseWebhookMessages,
  parseWebhookStatuses,
  sendText as metaSendText,
  sendTemplate as metaSendTemplate,
  sendUtilityText as metaSendUtilityText,
  UTILITY_TEXT_MAX,
  uploadMetaMedia,
  sendMetaMedia,
  downloadMetaMedia,
  validateConnection,
  verifySignature,
  subscribeAppToWaba,
  listMessageTemplates,
  resolveWabaId,
} from './metaWhatsAppClient.js';
import { sendPushToUser } from './pushService.js';
import {
  handleAccountUpdate,
  hasCoexistenceEvents,
  importCoexistenceEvents,
  summarizeCoexistence,
} from './whatsappCoexistenceService.js';
import { getAutomationSettings, renderWelcomeMessage } from './automationService.js';
import { computeMessagingWindow } from '../utils/whatsappWindow.js';
import { canonicalWhatsAppPhone, phoneToCanonicalJid, phonesMatch } from '../utils/whatsappPhone.js';
import {
  assertMetaMimeSupported,
  detectMediaKind,
  inlinePreviewDataUrl,
  mediaLabel,
  normalizeMetaMime,
  parseMessageBody,
  safeMediaFilename,
  serializeMediaMessage,
} from '../utils/waMessageBody.js';

const STATUS_RANK = { sent: 1, delivered: 2, read: 3, failed: 0 };

function toIso(date) {
  if (!date) return new Date().toISOString();
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

const webhookPublicBase = () =>
  process.env.WHATSAPP_WEBHOOK_PUBLIC_URL ||
  process.env.PRODUCTION_APP_URL ||
  process.env.PUBLIC_URL ||
  `http://localhost:${process.env.PORT || 3001}`;

export function jidToPhone(remoteJid) {
  return evolutionJidToPhone(remoteJid) || metaJidToPhone(remoteJid);
}

async function loadUserChats(userId) {
  const [rows] = await pool.query(
    `SELECT id, remote_jid AS remoteJid, last_message_at AS lastMessageAt, attendance_status AS attendanceStatus
     FROM whatsapp_chats WHERE user_id = ?`,
    [userId]
  );
  return rows.map((row) => normalizeRow(row));
}

async function mergeDuplicatesIntoChat(userId, keepChatId, phone) {
  const canonical = canonicalWhatsAppPhone(phone);
  const canonicalJid = phoneToCanonicalJid(canonical);
  if (!canonical || !keepChatId) return;

  const all = await loadUserChats(userId);
  for (const row of all) {
    if (Number(row.id) === Number(keepChatId)) continue;
    if (!phonesMatch(canonical, jidToPhone(row.remoteJid))) continue;
    await pool.query('UPDATE whatsapp_messages SET chat_id = ? WHERE chat_id = ? AND user_id = ?', [
      keepChatId,
      row.id,
      userId,
    ]);
    await pool.query('DELETE FROM whatsapp_chats WHERE id = ? AND user_id = ?', [row.id, userId]);
  }

  await pool.query('UPDATE whatsapp_chats SET remote_jid = ? WHERE id = ? AND user_id = ?', [
    canonicalJid,
    keepChatId,
    userId,
  ]);
}

async function resolveChatForPhone(userId, phone) {
  const canonical = canonicalWhatsAppPhone(phone);
  const canonicalJid = phoneToCanonicalJid(canonical);
  if (!canonical) return { chatId: null, remoteJid: '' };

  const all = await loadUserChats(userId);
  const matches = all.filter((row) => phonesMatch(canonical, jidToPhone(row.remoteJid)));
  if (!matches.length) return { chatId: null, remoteJid: canonicalJid };

  const sorted = [...matches].sort((a, b) => {
    const aOpen = a.attendanceStatus === 'open' ? 1 : 0;
    const bOpen = b.attendanceStatus === 'open' ? 1 : 0;
    if (bOpen !== aOpen) return bOpen - aOpen;
    return new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0);
  });

  const keep = sorted[0];
  for (const dup of sorted.slice(1)) {
    await pool.query('UPDATE whatsapp_messages SET chat_id = ? WHERE chat_id = ? AND user_id = ?', [
      keep.id,
      dup.id,
      userId,
    ]);
    await pool.query('DELETE FROM whatsapp_chats WHERE id = ? AND user_id = ?', [dup.id, userId]);
  }

  if (keep.remoteJid !== canonicalJid) {
    await pool.query('UPDATE whatsapp_chats SET remote_jid = ? WHERE id = ? AND user_id = ?', [
      canonicalJid,
      keep.id,
      userId,
    ]);
  }

  return { chatId: keep.id, remoteJid: canonicalJid };
}

// A limpeza de duplicadas lia todas as conversas duas vezes a cada atualização da lista. Mensagens novas já
// juntam duplicadas na hora (upsertChat); a varredura completa vira rede de segurança, no máximo a cada 10 min.
const DEDUPE_INTERVAL_MS = 10 * 60_000;
const lastDedupeAt = new Map();

async function dedupeUserChatsThrottled(userId) {
  const key = String(userId);
  if (Date.now() - (lastDedupeAt.get(key) || 0) < DEDUPE_INTERVAL_MS) return;
  lastDedupeAt.set(key, Date.now());
  await dedupeUserChats(userId);
}

async function dedupeUserChats(userId) {
  const all = await loadUserChats(userId);
  const byPhone = new Map();
  for (const row of all) {
    const key = canonicalWhatsAppPhone(jidToPhone(row.remoteJid));
    if (!key) continue;
    if (!byPhone.has(key)) byPhone.set(key, []);
    byPhone.get(key).push(row);
  }
  for (const [canonical, matches] of byPhone) {
    if (matches.length > 1) {
      await resolveChatForPhone(userId, canonical);
    } else if (matches[0].remoteJid !== phoneToCanonicalJid(canonical)) {
      await pool.query('UPDATE whatsapp_chats SET remote_jid = ? WHERE id = ? AND user_id = ?', [
        phoneToCanonicalJid(canonical),
        matches[0].id,
        userId,
      ]);
    }
  }
}

async function logWebhookEvent(userId, { eventType, payload, processed, error = '' }) {
  try {
    await pool.query(
      `INSERT INTO whatsapp_webhook_logs (user_id, event_type, payload, processed, error)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, eventType || 'webhook', JSON.stringify(payload ?? {}), processed ?? 0, error || '']
    );
  } catch (err) {
    console.warn('Webhook log:', err.message);
  }
}

// Dispara a mensagem de boas-vindas configurada em Fluxos, se estiver ativa, sempre que
// um contato fala pela primeira vez com o workspace ou volta a escrever numa conversa finalizada. Não atribui a conversa a ninguém —
// ela continua em "Aguardando" esperando um humano assumir.
async function sendWelcomeMessageIfEnabled(userId, chatId, contactName) {
  const settings = await getAutomationSettings(userId);
  if (!settings.welcomeMessageEnabled) return;

  const text = renderWelcomeMessage(settings.welcomeMessageText, { name: contactName }).trim();
  if (!text) return;

  await sendChatMessage(userId, chatId, text);
}

export async function getWebhookDiagnostics(userId) {
  const settings = await getSettings(userId);
  const [chatRows] = await pool.query('SELECT COUNT(*)::int AS c FROM whatsapp_chats WHERE user_id = ?', [userId]);
  const [msgRows] = await pool.query('SELECT COUNT(*)::int AS c FROM whatsapp_messages WHERE user_id = ?', [userId]);

  let recentWebhooks = [];
  try {
    const [logs] = await pool.query(
      `SELECT id, event_type AS eventType, processed, error, created_at AS createdAt
       FROM whatsapp_webhook_logs WHERE user_id = ? ORDER BY id DESC LIMIT 10`,
      [userId]
    );
    recentWebhooks = logs.map((r) => {
      const row = normalizeRow(r);
      return {
        id: String(row.id),
        eventType: row.eventType,
        processed: Number(row.processed) || 0,
        error: row.error || '',
        createdAt: row.createdAt,
      };
    });
  } catch {
    /* tabela ainda não migrada */
  }

  return {
    configured: Boolean(settings),
    provider: settings?.provider || 'evolution',
    status: settings?.status || 'disconnected',
    phoneNumberId: settings?.instanceName,
    webhookUrl: settings ? webhookUrlFor(userId, settings.webhookSecret) : null,
    chatCount: Number(chatRows[0]?.c) || 0,
    messageCount: Number(msgRows[0]?.c) || 0,
    recentWebhooks,
  };
}

export async function getSettings(userId) {
  const [rows] = await pool.query(
    `SELECT user_id AS userId, provider, base_url AS baseUrl, instance_name AS instanceName,
            api_key AS apiKey, phone, status, webhook_secret AS webhookSecret,
            app_secret AS appSecret, waba_id AS wabaId, meta_app_id AS metaAppId,
            connection_method AS connectionMethod, coexistence
     FROM whatsapp_settings WHERE user_id = ?`,
    [userId]
  );
  return rows[0] ? normalizeRow(rows[0]) : null;
}

function metaResolveOptions(settings) {
  return {
    cachedWabaId: settings?.wabaId,
    appId: settings?.metaAppId || process.env.META_APP_ID,
    appSecret: settings?.appSecret || process.env.META_APP_SECRET,
  };
}

async function ensureWabaIdPersisted(userId, settings) {
  if (!settings || settings.provider !== 'meta') return settings?.wabaId || '';
  if (settings.wabaId) return settings.wabaId;

  const wabaId = await resolveWabaId(settings.instanceName, settings.apiKey, metaResolveOptions(settings));
  if (wabaId) {
    await pool.query('UPDATE whatsapp_settings SET waba_id = ? WHERE user_id = ?', [wabaId, userId]);
    return wabaId;
  }
  return '';
}

export async function saveSettings(userId, payload) {
  const provider = payload.provider === 'meta' ? 'meta' : 'evolution';
  const existing = await getSettings(userId);
  const webhookSecret = existing?.webhookSecret || crypto.randomBytes(24).toString('hex');

  if (provider === 'meta') {
    const phoneNumberId = String(
      payload.phoneNumberId || payload.instanceName || existing?.instanceName || ''
    ).trim();
    const accessToken = String(payload.accessToken || payload.apiKey || existing?.apiKey || '').trim();
    const phone = String(payload.phone ?? existing?.phone ?? '').trim();
    const appSecret = String(payload.appSecret ?? existing?.appSecret ?? '').trim();
    const wabaId = String(payload.wabaId ?? existing?.wabaId ?? '').trim();
    const metaAppId = String(payload.metaAppId ?? payload.appId ?? existing?.metaAppId ?? '').trim();

    if (!phoneNumberId || !accessToken) {
      throw new Error('Phone Number ID e Access Token são obrigatórios');
    }
    if (!appSecret) {
      throw new Error('App Secret é obrigatório');
    }
    if (!metaAppId) {
      throw new Error('App ID (Meta) é obrigatório');
    }

    await pool.query(
      `INSERT INTO whatsapp_settings
         (user_id, provider, base_url, instance_name, api_key, phone, status, webhook_secret, app_secret, waba_id, meta_app_id)
       VALUES (?, 'meta', '', ?, ?, ?, 'disconnected', ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         provider = 'meta',
         base_url = '',
         instance_name = EXCLUDED.instance_name,
         api_key = EXCLUDED.api_key,
         phone = EXCLUDED.phone,
         app_secret = EXCLUDED.app_secret,
         waba_id = EXCLUDED.waba_id,
         meta_app_id = EXCLUDED.meta_app_id,
         connection_method = 'manual',
         coexistence = FALSE,
         status = CASE WHEN whatsapp_settings.status = 'connected' THEN whatsapp_settings.status ELSE 'disconnected' END`,
      [userId, phoneNumberId, accessToken, phone, webhookSecret, appSecret, wabaId, metaAppId]
    );
  } else {
    const baseUrl = String(payload.baseUrl || '').trim();
    const instanceName = String(payload.instanceName || '').trim();
    const apiKey = String(payload.apiKey || existing?.apiKey || '').trim();
    const phone = String(payload.phone || '').trim();

    if (!baseUrl || !instanceName || !apiKey) {
      throw new Error('URL da API, instância e token são obrigatórios');
    }

    await pool.query(
      `INSERT INTO whatsapp_settings
         (user_id, provider, base_url, instance_name, api_key, phone, status, webhook_secret, app_secret)
       VALUES (?, 'evolution', ?, ?, ?, ?, 'disconnected', ?, '')
       ON CONFLICT (user_id) DO UPDATE SET
         provider = 'evolution',
         base_url = EXCLUDED.base_url,
         instance_name = EXCLUDED.instance_name,
         api_key = EXCLUDED.api_key,
         phone = EXCLUDED.phone,
         app_secret = '',
         connection_method = 'manual',
         coexistence = FALSE,
         status = CASE WHEN whatsapp_settings.status = 'connected' THEN whatsapp_settings.status ELSE 'disconnected' END`,
      [userId, baseUrl, instanceName, apiKey, phone, webhookSecret]
    );
  }

  return getSettings(userId);
}

export async function deleteSettings(userId) {
  await pool.query('DELETE FROM whatsapp_settings WHERE user_id = ?', [userId]);
}

export function webhookUrlFor(userId, webhookSecret) {
  return `${webhookPublicBase()}/api/whatsapp/webhook/${userId}/${webhookSecret}`;
}

// A lista de conversas é consultada a cada poucos segundos; validar a conexão na Meta a cada consulta custava
// chamadas externas e uma gravação no banco por vez. Conexão confirmada vale por alguns minutos (por instância);
// desconectado/erro continua sendo revalidado a cada consulta, como antes.
const CONNECTION_STATUS_TTL_MS = 5 * 60_000;
const connectionStatusCache = new Map();

export function invalidateConnectionStatus(userId) {
  if (userId === undefined) connectionStatusCache.clear();
  else connectionStatusCache.delete(String(userId));
}

export async function getCachedConnectionStatus(userId) {
  const key = String(userId);
  const hit = connectionStatusCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.status;
  const status = await refreshConnectionStatus(userId);
  if (status.configured && status.status === 'connected') {
    connectionStatusCache.set(key, { status, expires: Date.now() + CONNECTION_STATUS_TTL_MS });
  } else {
    connectionStatusCache.delete(key);
  }
  return status;
}

export async function refreshConnectionStatus(userId) {
  const settings = await getSettings(userId);
  if (!settings) return { configured: false, status: 'disconnected' };

  // O cliente removeu o CRM pelo celular: só volta conectando de novo (ou com o aviso de reconexão da Meta).
  if (settings.status === 'offboarded') {
    return { configured: true, status: 'disconnected', provider: 'meta', settings: maskSettings(settings) };
  }

  if (settings.provider === 'meta') {
    try {
      const info = await validateConnection(settings.instanceName, settings.apiKey);
      const wabaId =
        settings.wabaId ||
        (await resolveWabaId(settings.instanceName, settings.apiKey, metaResolveOptions(settings)));
      if (!settings.phone && info.phone) {
        await pool.query('UPDATE whatsapp_settings SET phone = ? WHERE user_id = ?', [info.phone, userId]);
      }
      await pool.query(
        'UPDATE whatsapp_settings SET status = ?, waba_id = COALESCE(NULLIF(?, \'\'), waba_id) WHERE user_id = ?',
        ['connected', wabaId || '', userId]
      );
      return {
        configured: true,
        status: 'connected',
        provider: 'meta',
        displayName: info.displayName,
        settings: maskSettings(await getSettings(userId)),
      };
    } catch (err) {
      await pool.query('UPDATE whatsapp_settings SET status = ? WHERE user_id = ?', ['disconnected', userId]);
      return {
        configured: true,
        status: 'disconnected',
        provider: 'meta',
        error: err.message,
        settings: maskSettings(settings),
      };
    }
  }

  try {
    const state = await getConnectionState(settings.baseUrl, settings.apiKey, settings.instanceName);
    const connected = isConnectedState(state);
    const status = connected ? 'connected' : state === 'connecting' ? 'connecting' : 'disconnected';
    await pool.query('UPDATE whatsapp_settings SET status = ? WHERE user_id = ?', [status, userId]);
    return { configured: true, status, state, provider: 'evolution', settings: maskSettings(settings) };
  } catch (err) {
    await pool.query('UPDATE whatsapp_settings SET status = ? WHERE user_id = ?', ['disconnected', userId]);
    return {
      configured: true,
      status: 'disconnected',
      provider: 'evolution',
      error: err.message,
      settings: maskSettings(settings),
    };
  }
}

export function maskSettings(settings) {
  if (!settings) return null;
  return {
    provider: settings.provider || 'evolution',
    connectionMethod: settings.connectionMethod || 'manual',
    coexistence: Boolean(settings.coexistence),
    baseUrl: settings.baseUrl || '',
    instanceName: settings.instanceName,
    phoneNumberId: settings.provider === 'meta' ? settings.instanceName : undefined,
    phone: settings.phone,
    status: settings.status,
    hasApiKey: Boolean(settings.apiKey),
    hasAppSecret: Boolean(settings.appSecret),
    wabaId: settings.wabaId || '',
    metaAppId: settings.metaAppId || '',
    hasWabaId: Boolean(settings.wabaId),
    apiKeyPreview: settings.apiKey ? `${settings.apiKey.slice(0, 4)}…${settings.apiKey.slice(-4)}` : '',
    webhookUrl: webhookUrlFor(settings.userId, settings.webhookSecret),
    verifyToken: settings.webhookSecret,
  };
}

export async function startConnection(userId) {
  const settings = await getSettings(userId);
  if (!settings) throw new Error('Configure a integração antes de conectar');

  if (settings.provider === 'meta') {
    const info = await validateConnection(settings.instanceName, settings.apiKey);
    const resolveOpts = metaResolveOptions(settings);
    const wabaId =
      settings.wabaId ||
      (await subscribeAppToWaba(settings.instanceName, settings.apiKey, resolveOpts)) ||
      (await resolveWabaId(settings.instanceName, settings.apiKey, resolveOpts));
    if (!settings.phone && info.phone) {
      await pool.query('UPDATE whatsapp_settings SET phone = ? WHERE user_id = ?', [info.phone, userId]);
    }
    await pool.query(
      'UPDATE whatsapp_settings SET status = ?, waba_id = COALESCE(NULLIF(?, \'\'), waba_id) WHERE user_id = ?',
      ['connected', wabaId || '', userId]
    );
    return {
      status: 'connected',
      provider: 'meta',
      displayName: info.displayName,
      webhookUrl: webhookUrlFor(userId, settings.webhookSecret),
    };
  }

  const { baseUrl, apiKey, instanceName } = settings;

  try {
    await createInstance(baseUrl, apiKey, instanceName);
  } catch (err) {
    if (err.status !== 409 && err.status !== 403) {
      const msg = String(err.message || '').toLowerCase();
      if (!msg.includes('already') && !msg.includes('exists')) {
        /* instância pode já existir */
      }
    }
  }

  const webhookUrl = webhookUrlFor(userId, settings.webhookSecret);
  try {
    await setWebhook(baseUrl, apiKey, instanceName, webhookUrl);
  } catch (err) {
    console.warn('WhatsApp webhook setup:', err.message);
  }

  const connectData = await connectInstance(baseUrl, apiKey, instanceName);
  const qrcode = extractQrBase64(connectData);
  await pool.query('UPDATE whatsapp_settings SET status = ? WHERE user_id = ?', ['connecting', userId]);

  return {
    status: 'connecting',
    provider: 'evolution',
    qrcode,
    pairingCode: connectData?.pairingCode ?? null,
  };
}

export async function getConnectionView(userId) {
  const refreshed = await refreshConnectionStatus(userId);
  if (!refreshed.configured) {
    return { configured: false, status: 'disconnected' };
  }

  if (refreshed.provider === 'meta') {
    const settings = await getSettings(userId);
    return {
      ...refreshed,
      webhookUrl: settings ? webhookUrlFor(userId, settings.webhookSecret) : null,
    };
  }

  let qrcode = null;
  if (refreshed.status === 'connecting') {
    try {
      const settings = await getSettings(userId);
      const connectData = await connectInstance(settings.baseUrl, settings.apiKey, settings.instanceName);
      qrcode = extractQrBase64(connectData);
    } catch {
      /* ignore */
    }
  }

  if (refreshed.status === 'connected') {
    await syncChatsFromProvider(userId);
  }

  return { ...refreshed, qrcode };
}

export async function upsertChat(userId, { remoteJid, name, lastMessage, lastMessageAt, incrementUnread = false }) {
  const phone = jidToPhone(remoteJid);
  const { chatId: resolvedId, remoteJid: canonicalJid } = await resolveChatForPhone(userId, phone);
  const effectiveJid = canonicalJid || phoneToCanonicalJid(phone) || remoteJid;

  if (resolvedId) {
    const [existing] = await pool.query(
      'SELECT unread, attendance_status AS attendanceStatus FROM whatsapp_chats WHERE id = ?',
      [resolvedId]
    );
    // Cliente escreveu numa conversa finalizada: ela volta para "Aguardando" (aberta e sem responsável).
    const reopened = incrementUnread && normalizeRow(existing[0])?.attendanceStatus === 'closed';
    const unread = incrementUnread ? Number(existing[0]?.unread || 0) + 1 : existing[0]?.unread || 0;
    await pool.query(
      `UPDATE whatsapp_chats SET name = COALESCE(NULLIF(?, ''), name), last_message = ?, last_message_at = ?, unread = ?
       WHERE id = ?`,
      [name || '', lastMessage || '', lastMessageAt, unread, resolvedId]
    );
    if (reopened) {
      await pool.query(
        "UPDATE whatsapp_chats SET attendance_status = 'open', assigned_to = NULL WHERE id = ?",
        [resolvedId]
      );
      await addChatEvent(userId, resolvedId, 'Conversa reaberta: o cliente enviou uma nova mensagem');
    }
    await mergeDuplicatesIntoChat(userId, resolvedId, phone);
    return { chatId: resolvedId, isNew: false, reopened };
  }

  let contactId = null;
  const canonicalPhone = canonicalWhatsAppPhone(phone);
  if (canonicalPhone) {
    const [contacts] = await pool.query(
      "SELECT id FROM contacts WHERE user_id = ? AND REPLACE(REPLACE(REPLACE(telefone, ' ', ''), '-', ''), '+', '') LIKE ? LIMIT 1",
      [userId, `%${canonicalPhone.slice(-8)}%`]
    );
    contactId = contacts[0]?.id ?? null;
  }

  const [ins] = await pool.query(
    `INSERT INTO whatsapp_chats (user_id, remote_jid, contact_id, name, last_message, last_message_at, unread)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      effectiveJid,
      contactId,
      name || canonicalPhone || effectiveJid,
      lastMessage || '',
      lastMessageAt,
      incrementUnread ? 1 : 0,
    ]
  );
  const newId = ins.insertId;
  if (newId) {
    await mergeDuplicatesIntoChat(userId, newId, phone);
  }
  return { chatId: newId, isNew: true, reopened: false };
}

// advance: a mensagem já está confirmada como entregue (ex.: enviada pelo celular / Evolution); com a API da Meta
// o avanço do contato acontece quando chega o status delivered/read (ver updateMessageStatus).
export async function insertMessage(userId, chatId, { waMessageId, body, fromMe, messageAt, status, advance = false }) {
  if (waMessageId) {
    const [dup] = await pool.query(
      'SELECT id FROM whatsapp_messages WHERE user_id = ? AND wa_message_id = ? LIMIT 1',
      [userId, waMessageId]
    );
    if (dup.length > 0) return dup[0].id;
  }

  const msgStatus = fromMe ? status || 'sent' : '';

  const [ins] = await pool.query(
    `INSERT INTO whatsapp_messages (user_id, chat_id, wa_message_id, body, from_me, message_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, chatId, waMessageId || null, body, fromMe ? true : false, messageAt, msgStatus]
  );
  if (fromMe && advance) await advanceContactOnFirstMessage(userId, chatId);
  return ins.insertId;
}

export async function updateMessageStatus(userId, waMessageId, status, errorMessage = '') {
  if (!waMessageId || !status) return;
  const next = String(status).toLowerCase();
  if (!['sent', 'delivered', 'read', 'failed'].includes(next)) return;

  const [rows] = await pool.query(
    'SELECT id, status, chat_id, from_me AS fromMe FROM whatsapp_messages WHERE user_id = ? AND wa_message_id = ? LIMIT 1',
    [userId, waMessageId]
  );
  if (!rows.length) return;

  const current = String(rows[0].status || 'sent').toLowerCase();
  const currentRank = STATUS_RANK[current] ?? 0;
  const nextRank = STATUS_RANK[next] ?? 0;
  if (next !== 'failed' && nextRank <= currentRank) return;

  await pool.query('UPDATE whatsapp_messages SET status = ?, error_message = ? WHERE id = ? AND user_id = ?', [
    next,
    next === 'failed' ? String(errorMessage || '').slice(0, 500) : '',
    rows[0].id,
    userId,
  ]);

  // Só uma entrega confirmada tira o contato de "Novo": mensagem recusada pela Meta não conta como contato feito.
  const msg = normalizeRow(rows[0]);
  if ((next === 'delivered' || next === 'read') && msg.fromMe) {
    await advanceContactOnFirstMessage(userId, msg.chat_id);
  }
}

export async function setChatAttendance(userId, chatId, status, actorId = null) {
  const next = status === 'closed' ? 'closed' : 'open';
  const [before] = await pool.query(
    "SELECT COALESCE(attendance_status, 'open') AS attendanceStatus FROM whatsapp_chats WHERE id = ? AND user_id = ?",
    [chatId, userId]
  );
  const previous = before[0] ? normalizeRow(before[0]).attendanceStatus : null;
  const [result] = await pool.query(
    'UPDATE whatsapp_chats SET attendance_status = ?, updated_at = NOW() WHERE id = ? AND user_id = ?',
    [next, chatId, userId]
  );
  if (!result.affectedRows) throw new Error('Conversa não encontrada');
  if (previous !== next) {
    const who = (await getUserName(actorId)) || 'Alguém da equipe';
    await addChatEvent(
      userId,
      chatId,
      next === 'closed' ? `${who} finalizou o atendimento` : `${who} reabriu o atendimento`,
      actorId
    );
  }
  return { attendanceStatus: next };
}

/**
 * Finaliza várias conversas de uma vez. Só altera o status e registra o evento no histórico: nada é apagado e
 * nada é enviado ao contato. Quem não vê todas as conversas só finaliza as sem responsável ou as próprias
 * (mesma regra de assertChatAccess). Duas consultas no total, qualquer que seja a quantidade.
 */
export async function finishChats(userId, chatIds, { viewerId, viewerRole, actorId = null } = {}) {
  const ids = [...new Set(chatIds)];
  if (!ids.length) return { finished: [] };

  const params = [userId, ...ids];
  let visibilityClause = '';
  if (viewerRole !== 'admin') {
    visibilityClause = ' AND (assigned_to IS NULL OR assigned_to = ?)';
    params.push(viewerId);
  }
  const [, rows] = await pool.query(
    `UPDATE whatsapp_chats SET attendance_status = 'closed', updated_at = NOW()
     WHERE user_id = ? AND id IN (${ids.map(() => '?').join(', ')})
       AND COALESCE(attendance_status, 'open') <> 'closed'${visibilityClause}`,
    params
  );
  const finished = (rows || []).map((row) => Number(row.id));

  const who = (await getUserName(actorId)) || 'Alguém da equipe';
  await addChatEvents(userId, finished, `${who} finalizou o atendimento`, actorId);
  return { finished: finished.map(String) };
}

export async function verifyMetaWebhook(userId, webhookSecret, query) {
  const settings = await getSettings(userId);
  if (!settings || settings.webhookSecret !== webhookSecret) {
    throw new Error('Webhook não autorizado');
  }

  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];

  if (mode === 'subscribe' && token === webhookSecret && challenge) {
    return challenge;
  }

  throw new Error('Verificação do webhook falhou');
}

/** Baixa a mídia de uma mensagem e devolve o que vai gravado nela; se falhar, fica o texto/aviso. */
async function buildMediaBody(userId, settings, { media, text, waMessageId }) {
  try {
    const { buffer, mimeType } = await downloadMetaMedia(settings.apiKey, media.id);
    const normalizedMime = normalizeMetaMime(media.filename, mimeType || media.mimeType, buffer);
    const kind = media.kind === 'document' ? 'document' : detectMediaKind(normalizedMime) || media.kind;
    const safeName = safeMediaFilename(media.filename || `${kind}-${waMessageId || Date.now()}`, normalizedMime);
    const previewUrl = await resolveMediaPreviewUrl(userId, buffer, safeName, normalizedMime, kind);
    return {
      body: serializeMediaMessage({ kind, name: safeName, caption: media.caption, url: previewUrl }),
      preview: media.caption?.trim() || mediaLabel({ kind, name: safeName }),
    };
  } catch (mediaErr) {
    console.error('WhatsApp webhook media download:', mediaErr.message);
    const fallback = text || `[Mídia recebida — falha ao baixar: ${mediaErr.message}]`;
    return { body: fallback, preview: fallback };
  }
}

// Número que também está no celular: quem já estava conversando nas últimas 24 h não é "primeiro contato".
async function talkedRecentlyBefore(userId, chatId, currentMessageId) {
  const [rows] = await pool.query(
    `SELECT 1 FROM whatsapp_messages
     WHERE user_id = ? AND chat_id = ? AND COALESCE(wa_message_id, '') <> ? AND COALESCE(kind, 'message') = 'message'
       AND message_at > NOW() - INTERVAL '24 hours' LIMIT 1`,
    [userId, chatId, currentMessageId || '']
  );
  return rows.length > 0;
}

export async function processWebhook(
  userId,
  webhookSecret,
  payload,
  { rawBody, signature, rawBodyTrusted = false, preVerified = false } = {}
) {
  const settings = await getSettings(userId);
  if (!settings || settings.webhookSecret !== webhookSecret) {
    throw new Error('Webhook não autorizado');
  }

  const isMetaPayload = payload?.object === 'whatsapp_business_account';
  const useMeta = settings.provider === 'meta' || isMetaPayload;

  if (useMeta) {
    // A Meta assina todo webhook (X-Hub-Signature-256) com o App Secret. Com o segredo cadastrado, assinatura
    // ausente ou inválida é rejeitada. WHATSAPP_SIGNATURE_MODE=warn mantém o comportamento antigo (só avisa),
    // útil se o App Secret cadastrado estiver errado e for preciso destravar as mensagens.
    // Conexão pelo botão: quem assina é o app do CRM, não um app do cliente.
    const signingSecret =
      settings.appSecret || (settings.connectionMethod === 'embedded' ? process.env.META_APP_SECRET : '');
    if (signingSecret && !preVerified) {
      const signatureOk = rawBodyTrusted ? verifySignature(signingSecret, rawBody, signature) : true;
      if (!rawBodyTrusted) {
        console.warn('WhatsApp webhook: corpo bruto indisponível — assinatura não pôde ser verificada');
      }
      if (!signatureOk) {
        if (process.env.WHATSAPP_SIGNATURE_MODE === 'warn') {
          console.warn('WhatsApp webhook: assinatura inválida — processando (modo warn)');
        } else {
          throw new Error('Assinatura do webhook inválida');
        }
      }
    }

    for (const entry of payload?.entry || []) {
      const entryWabaId = entry?.id ? String(entry.id).trim() : '';
      if (entryWabaId && payload?.object === 'whatsapp_business_account') {
        await pool.query(
          `UPDATE whatsapp_settings SET waba_id = ? WHERE user_id = ? AND COALESCE(waba_id, '') = ''`,
          [entryWabaId, userId]
        );
        break;
      }
    }

    const items = parseWebhookMessages(payload);
    const fields = (payload?.entry || [])
      .flatMap((e) => (e.changes || []).map((c) => c.field))
      .filter(Boolean);
    const coexistenceEvents = hasCoexistenceEvents(payload);
    await logWebhookEvent(userId, {
      eventType: fields.join(',') || payload?.object || 'unknown',
      payload: coexistenceEvents ? summarizeCoexistence(payload) : payload,
      processed: items.length,
    });
    console.log(`WhatsApp webhook Meta: ${items.length} mensagem(ns) para user ${userId}`);

    await notifyMarketingWarning(userId, payload);

    const statuses = parseWebhookStatuses(payload);
    for (const st of statuses) {
      await updateMessageStatus(userId, st.waMessageId, st.status, st.errorMessage);
    }

    if (coexistenceEvents) {
      await importCoexistenceEvents(userId, payload, {
        upsertChat,
        insertMessage,
        buildMediaBody: (item) => buildMediaBody(userId, settings, item),
      });
    }

    for (const item of items) {
      if (item.reaction) {
        try {
          await pool.query(
            'UPDATE whatsapp_messages SET reaction = ? WHERE user_id = ? AND wa_message_id = ?',
            [item.reaction.emoji, userId, item.reaction.targetWaMessageId]
          );
        } catch (reactionErr) {
          console.error('WhatsApp webhook reaction:', reactionErr.message);
        }
        continue;
      }
      if (!item.text && !item.media) continue;
      try {
        let body = item.text;
        let preview = item.text;

        if (item.media) {
          ({ body, preview } = await buildMediaBody(userId, settings, {
            media: item.media,
            text: item.text,
            waMessageId: item.waMessageId,
          }));
        }

        const remoteJid = phoneToCanonicalJid(item.from);
        const senderName = item.contactName || item.from;
        const { chatId, isNew, reopened } = await upsertChat(userId, {
          remoteJid,
          name: senderName,
          lastMessage: preview,
          lastMessageAt: item.messageAt,
          incrementUnread: true,
        });
        await pool.query(
          "UPDATE whatsapp_chats SET attendance_status = 'open' WHERE id = ? AND user_id = ?",
          [chatId, userId]
        );
        await insertMessage(userId, chatId, {
          waMessageId: item.waMessageId,
          body,
          fromMe: false,
          messageAt: item.messageAt,
        });

        const skipWelcome = settings.coexistence && reopened && (await talkedRecentlyBefore(userId, chatId, item.waMessageId));
        if ((isNew || reopened) && !skipWelcome) {
          void sendWelcomeMessageIfEnabled(userId, chatId, senderName).catch((welcomeErr) =>
            console.warn('Mensagem de boas-vindas:', welcomeErr.message)
          );
        }

        void sendPushToUser(userId, {
          title: `WhatsApp — ${senderName}`,
          body: (preview || 'Nova mensagem').slice(0, 120),
          url: '/admin/whatsapp',
          tag: `wa-${chatId}`,
        }).catch((pushErr) => console.warn('Push WhatsApp:', pushErr.message));
      } catch (err) {
        console.error('WhatsApp webhook insert:', err.message);
        await logWebhookEvent(userId, {
          eventType: 'error',
          payload: { waMessageId: item.waMessageId, from: item.from },
          processed: 0,
          error: err.message,
        });
      }
    }

    if (items.length > 0 || (isMetaPayload && !fields.includes('account_update'))) {
      await pool.query('UPDATE whatsapp_settings SET status = ? WHERE user_id = ?', ['connected', userId]);
    }
    return { ok: true, processed: items.length };
  }

  const event = String(payload?.event || payload?.type || '').toLowerCase();

  if (event.includes('connection')) {
    const state = payload?.data?.state || payload?.data?.status || payload?.state;
    if (isConnectedState(state)) {
      await pool.query('UPDATE whatsapp_settings SET status = ? WHERE user_id = ?', ['connected', userId]);
      await syncChatsFromProvider(userId);
    }
    return { ok: true };
  }

  if (!event.includes('messages')) return { ok: true };

  const items = [];
  if (Array.isArray(payload?.data)) items.push(...payload.data);
  else if (payload?.data) items.push(payload.data);
  else if (payload?.message) items.push(payload);

  for (const item of items) {
    const key = item?.key || item?.data?.key;
    const message = item?.message || item?.data?.message;
    if (!key?.remoteJid) continue;

    const remoteJid = key.remoteJid;
    const fromMe = Boolean(key.fromMe);
    const text = extractEvolutionMessageText(message);
    if (!text) continue;

    const messageAt = item?.messageTimestamp
      ? new Date(Number(item.messageTimestamp) * 1000)
      : new Date();

    const { chatId, isNew, reopened } = await upsertChat(userId, {
      remoteJid,
      name: item?.pushName || '',
      lastMessage: text,
      lastMessageAt: messageAt,
      incrementUnread: !fromMe,
    });

    await insertMessage(userId, chatId, {
      waMessageId: key.id,
      body: text,
      fromMe,
      messageAt,
      advance: fromMe,
    });

    if ((isNew || reopened) && !fromMe) {
      void sendWelcomeMessageIfEnabled(userId, chatId, item?.pushName || '').catch((welcomeErr) =>
        console.warn('Mensagem de boas-vindas:', welcomeErr.message)
      );
    }
  }

  return { ok: true };
}

const CATEGORY_WARNING_FIELD = 'template_correct_category_detection';

/** A Meta avisa quando entende que um envio de utilidade era marketing; ignorar leva a limite e bloqueio. */
async function notifyMarketingWarning(userId, payload) {
  const warned = (payload?.entry || []).some((entry) =>
    (entry.changes || []).some((change) => change.field === CATEGORY_WARNING_FIELD)
  );
  if (!warned) return;
  try {
    await sendPushToUser(userId, {
      title: 'WhatsApp: a Meta viu marketing em mensagem de utilidade',
      body: 'Pare de enviar conteúdo promocional como utilidade, ou a conta pode ser limitada e bloqueada.',
      url: '/admin/whatsapp',
      tag: 'wa-category-warning',
    });
  } catch (err) {
    console.warn('Push WhatsApp (categoria):', err.message);
  }
}

/** Webhook geral do app do CRM: descobre a conta pela conta do WhatsApp (WABA) e pelo número. */
export async function processPlatformWebhook(payload, { rawBody, signature } = {}) {
  const appSecret = String(process.env.META_APP_SECRET || '').trim();
  if (!appSecret || !verifySignature(appSecret, rawBody, signature)) {
    const err = new Error('Assinatura do webhook inválida');
    err.statusCode = 401;
    throw err;
  }
  if (payload?.object !== 'whatsapp_business_account') return { ok: true };

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field === 'account_update') {
        if (await handleAccountUpdate(change.value, entry.id)) invalidateConnectionStatus();
        continue;
      }
      // O aviso de categoria é da conta inteira (WABA), sem número: a conta do CRM sai do id da WABA.
      const byWaba = change.field === CATEGORY_WARNING_FIELD;
      const phoneNumberId = String((byWaba ? entry.id : change.value?.metadata?.phone_number_id) || '');
      if (!phoneNumberId) continue;
      const [rows] = await pool.query(
        `SELECT user_id AS userId, webhook_secret AS webhookSecret FROM whatsapp_settings
         WHERE connection_method = 'embedded' AND ${byWaba ? 'waba_id' : 'instance_name'} = ?`,
        [phoneNumberId]
      );
      const account = normalizeRow(rows[0]);
      if (!account) continue;
      await processWebhook(
        account.userId,
        account.webhookSecret,
        { object: payload.object, entry: [{ ...entry, changes: [change] }] },
        { preVerified: true }
      );
    }
  }
  return { ok: true };
}

export async function syncChatsFromProvider(userId) {
  const settings = await getSettings(userId);
  if (!settings) return [];

  if (settings.provider === 'meta') {
    return listChats(userId);
  }

  const chats = await findChats(settings.baseUrl, settings.apiKey, settings.instanceName);
  for (const chat of chats) {
    const remoteJid = chat.id || chat.remoteJid || chat.jid;
    if (!remoteJid || remoteJid.includes('@g.us')) continue;

    const lastMsg =
      chat.lastMessage?.message?.conversation ||
      chat.lastMessage?.message?.extendedTextMessage?.text ||
      chat.lastMessage ||
      '';

    const ts = chat.updatedAt || chat.lastMessage?.messageTimestamp;
    const lastMessageAt = ts ? new Date(Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000) : new Date();

    await upsertChat(userId, {
      remoteJid,
      name: chat.name || chat.pushName || jidToPhone(remoteJid),
      lastMessage: typeof lastMsg === 'string' ? lastMsg : '',
      lastMessageAt,
      incrementUnread: false,
    });
  }

  return listChats(userId);
}

export async function openChatFromContact(userId, { phone, contactId, name, actorId }) {
  const digits = canonicalWhatsAppPhone(phone);
  if (digits.length < 12) throw new Error('Informe um telefone com DDI + DDD + número');

  const remoteJid = phoneToCanonicalJid(digits);
  const { chatId: existingId } = await resolveChatForPhone(userId, digits);

  let chatId;
  if (existingId) {
    chatId = existingId;
    await pool.query(
      `UPDATE whatsapp_chats SET
         name = COALESCE(NULLIF(?, ''), name),
         contact_id = COALESCE(?, contact_id),
         attendance_status = 'open',
         updated_at = NOW()
       WHERE id = ? AND user_id = ?`,
      [name || '', contactId || null, chatId, userId]
    );
  } else {
    ({ chatId } = await upsertChat(userId, {
      remoteJid,
      name: name || digits,
      lastMessage: '',
      lastMessageAt: new Date(),
      incrementUnread: false,
    }));
    if (contactId) {
      await pool.query('UPDATE whatsapp_chats SET contact_id = ? WHERE id = ? AND user_id = ?', [
        contactId,
        chatId,
        userId,
      ]);
    }
    await pool.query("UPDATE whatsapp_chats SET attendance_status = 'open' WHERE id = ? AND user_id = ?", [
      chatId,
      userId,
    ]);
  }

  if (actorId) {
    // Quem abre/inicia a conversa assume o atendimento, se ainda não tiver dono.
    await pool.query(
      'UPDATE whatsapp_chats SET assigned_to = COALESCE(assigned_to, ?) WHERE id = ? AND user_id = ?',
      [actorId, chatId, userId]
    );
  }

  const chats = await listChats(userId);
  const chat = chats.find((c) => c.id === String(chatId));
  if (!chat) throw new Error('Não foi possível abrir a conversa');
  return chat;
}

export async function getChatMessagingWindow(userId, chatId) {
  const messages = await listMessages(userId, chatId);
  return computeMessagingWindow(messages);
}

/**
 * Verifica, só de leitura, se já existe conversa para esse telefone e se ela
 * está dentro da janela de 24h da Meta (nesse caso texto livre é permitido;
 * fora dela, só modelo aprovado). Usado pelo modal "Novo atendimento" para
 * decidir se mostra o campo de mensagem livre ou exige um modelo.
 */
export async function getWindowForPhone(userId, phone) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (canonical.length < 12) return { chatId: null, chatName: '', withinWindow: false };

  const all = await loadUserChats(userId);
  const match = all.find((row) => phonesMatch(canonical, jidToPhone(row.remoteJid)));
  if (!match) return { chatId: null, chatName: '', withinWindow: false };

  const messages = await listMessages(userId, match.id);
  const window = computeMessagingWindow(messages);
  return { chatId: String(match.id), chatName: match.name || '', withinWindow: window.withinWindow };
}

/** A Meta recusa mensagem do número para ele mesmo com um "Invalid parameter" que não explica nada. */
function assertNotOwnNumber(settings, number) {
  if (number && number === canonicalWhatsAppPhone(settings.phone)) {
    throw new Error(
      'Este é o próprio número conectado ao CRM, e o WhatsApp não envia mensagem de um número para ele mesmo. ' +
        'Para testar, use a conversa de outro número.'
    );
  }
}

export async function sendTemplateMessage(userId, chatId, { templateName, templateLanguage, bodyPreview, actorId }) {
  const settings = await getSettings(userId);
  if (!settings) throw new Error('WhatsApp não configurado');
  if (settings.status !== 'connected') throw new Error('WhatsApp não está conectado');
  if (settings.provider !== 'meta') {
    throw new Error('Envio de modelos disponível apenas com a API oficial Meta');
  }

  const name = String(templateName || '').trim();
  const language = String(templateLanguage || '').trim();
  if (!name || !language) {
    throw new Error('Modelo e idioma são obrigatórios');
  }

  const [chatRows] = await pool.query(
    'SELECT remote_jid AS remoteJid FROM whatsapp_chats WHERE id = ? AND user_id = ?',
    [chatId, userId]
  );
  const chat = chatRows[0] ? normalizeRow(chatRows[0]) : null;
  if (!chat) throw new Error('Conversa não encontrada');

  const number = canonicalWhatsAppPhone(jidToPhone(chat.remoteJid));
  assertNotOwnNumber(settings, number);
  const result = await metaSendTemplate(settings.instanceName, settings.apiKey, number, name, language);
  const waMessageId = result?.messages?.[0]?.id || null;
  const displayBody = String(bodyPreview || `[Modelo: ${name}]`).trim();
  const messageAt = new Date();

  await insertMessage(userId, chatId, {
    waMessageId,
    body: displayBody,
    fromMe: true,
    messageAt,
    status: 'sent',
  });

  await mergeDuplicatesIntoChat(userId, Number(chatId), number);
  await pool.query(
    `UPDATE whatsapp_chats SET remote_jid = ?, last_message = ?, last_message_at = ?, attendance_status = 'open',
            assigned_to = COALESCE(assigned_to, ?)
     WHERE id = ? AND user_id = ?`,
    [phoneToCanonicalJid(number), displayBody, messageAt, actorId ?? null, chatId, userId]
  );

  return listMessages(userId, chatId);
}

export async function startNewAttendance(userId, { phone, name, contactId: contactIdParam, templateName, templateLanguage, templateBody, actorId }) {
  const digits = canonicalWhatsAppPhone(phone);
  if (digits.length < 12) throw new Error('Informe um telefone com DDI + DDD + número');

  const tplName = String(templateName || '').trim();
  const tplLang = String(templateLanguage || '').trim();
  if (!tplName || !tplLang) {
    throw new Error('Selecione um modelo de mensagem aprovado pela Meta');
  }

  let contactId = contactIdParam ? Number(contactIdParam) : null;
  let contactName = String(name || '').trim();

  if (!contactId || !contactName) {
    const [contacts] = await pool.query(
      "SELECT id, nome FROM contacts WHERE user_id = ? AND REPLACE(REPLACE(REPLACE(telefone, ' ', ''), '-', ''), '+', '') LIKE ? LIMIT 1",
      [userId, `%${digits.slice(-8)}%`]
    );
    if (contacts[0]) {
      contactId = contactId || contacts[0].id;
      if (!contactName) contactName = contacts[0].nome;
    }
  }

  const chat = await openChatFromContact(userId, {
    phone: digits,
    contactId,
    name: contactName,
    actorId,
  });

  const messages = await sendTemplateMessage(userId, Number(chat.id), {
    templateName: tplName,
    templateLanguage: tplLang,
    bodyPreview: templateBody,
    actorId,
  });

  const chats = await listChats(userId);
  const updatedChat = chats.find((c) => c.id === chat.id) || chat;
  const messagingWindow = computeMessagingWindow(messages);
  return { chat: updatedChat, messages, messagingWindow };
}

const BULK_SEND_DELAY_MS_MIN = 2000;
const BULK_SEND_DELAY_MS_MAX = 3000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bulkSendDelayMs() {
  return BULK_SEND_DELAY_MS_MIN + Math.floor(Math.random() * (BULK_SEND_DELAY_MS_MAX - BULK_SEND_DELAY_MS_MIN + 1));
}

export async function sendBulkTemplates(userId, { phones, templateName, templateLanguage, templateBody, actorId }) {
  const settings = await getSettings(userId);
  if (!settings) throw new Error('WhatsApp não configurado');
  if (settings.provider !== 'meta') {
    throw new Error('Disparos em massa disponíveis apenas com a API oficial Meta');
  }
  if (settings.status !== 'connected') {
    throw new Error('Conecte o WhatsApp antes de enviar disparos');
  }

  const tplName = String(templateName || '').trim();
  const tplLang = String(templateLanguage || '').trim();
  if (!tplName || !tplLang) {
    throw new Error('Selecione um modelo de mensagem aprovado pela Meta');
  }

  const unique = [...new Set((phones || []).map((p) => canonicalWhatsAppPhone(p)).filter((p) => p.length >= 12))];
  if (!unique.length) {
    throw new Error('Informe ao menos um telefone válido');
  }

  const sent = [];
  const failed = [];

  for (let i = 0; i < unique.length; i++) {
    const phone = unique[i];
    if (i > 0) {
      await sleep(bulkSendDelayMs());
    }
    try {
      const chat = await openChatFromContact(userId, { phone, name: '', actorId });
      await sendTemplateMessage(userId, Number(chat.id), {
        templateName: tplName,
        templateLanguage: tplLang,
        bodyPreview: templateBody,
        actorId,
      });
      sent.push(phone);
    } catch (err) {
      failed.push({ phone, error: err.message || 'Falha no envio' });
    }
  }

  return { sent: sent.length, failed, phones: sent };
}

export async function getUnreadCount(userId, viewer = {}) {
  const { viewerId, viewerRole } = viewer;
  const params = [userId];
  let visibilityClause = '';
  if (viewerRole !== 'admin' && viewerId) {
    visibilityClause = ' AND (assigned_to IS NULL OR assigned_to = ?)';
    params.push(viewerId);
  }

  const [rows] = await pool.query(
    `SELECT COALESCE(SUM(unread), 0) AS total FROM whatsapp_chats
     WHERE user_id = ? AND COALESCE(attendance_status, 'open') = 'open'${visibilityClause}`,
    params
  );
  return Number(rows[0]?.total) || 0;
}

// claim: só atribui se a conversa ainda não tiver responsável ("Assumir conversa"); transferências
// normais (sem claim) continuam podendo reatribuir ou devolver para a equipe.
/**
 * Usuário comum só acessa conversas sem responsável ou atribuídas a ele (a lista já filtra assim; as rotas
 * por id também precisam conferir). Administradores acessam todas. Lança erro com statusCode 404/403.
 */
export async function assertChatAccess(accountId, chatId, { viewerId, viewerRole } = {}) {
  const [rows] = await pool.query('SELECT assigned_to AS assignedTo FROM whatsapp_chats WHERE id = ? AND user_id = ?', [
    chatId,
    accountId,
  ]);
  if (!rows.length) {
    const err = new Error('Conversa não encontrada');
    err.statusCode = 404;
    throw err;
  }
  const assignedTo = normalizeRow(rows[0]).assignedTo;
  if (viewerRole !== 'admin' && assignedTo != null && String(assignedTo) !== String(viewerId)) {
    const err = new Error('Você não tem acesso a esta conversa');
    err.statusCode = 403;
    throw err;
  }
}

export async function assignChat(accountId, chatId, targetUserId, { claim = false, actorId = null } = {}) {
  if (targetUserId !== null) {
    const [memberRows] = await pool.query(
      'SELECT id FROM users WHERE id = ? AND (id = ? OR account_id = ?)',
      [targetUserId, accountId, accountId]
    );
    if (!memberRows.length) throw new Error('Usuário não faz parte deste workspace');
  }

  const [result] = await pool.query(
    `UPDATE whatsapp_chats SET assigned_to = ?, updated_at = NOW() WHERE id = ? AND user_id = ?${
      claim ? ' AND assigned_to IS NULL' : ''
    }`,
    [targetUserId, chatId, accountId]
  );
  if (!result.affectedRows) {
    if (claim) {
      const [exists] = await pool.query('SELECT assigned_to FROM whatsapp_chats WHERE id = ? AND user_id = ?', [
        chatId,
        accountId,
      ]);
      if (exists.length) throw new Error('Esta conversa já foi assumida por outro usuário');
    }
    throw new Error('Conversa não encontrada');
  }

  const who = (await getUserName(actorId)) || 'Alguém da equipe';
  if (targetUserId === null) {
    await addChatEvent(accountId, chatId, `${who} devolveu a conversa para a equipe`, actorId);
  } else if (String(targetUserId) === String(actorId)) {
    await addChatEvent(accountId, chatId, `${who} assumiu a conversa`, actorId);
  } else {
    const target = (await getUserName(targetUserId)) || 'outro usuário';
    await addChatEvent(accountId, chatId, `${who} transferiu a conversa para ${target}`, actorId);
  }
  return { assignedTo: targetUserId };
}

// viewer: quando informado (viewerId + viewerRole !== 'admin'), restringe às conversas sem dono
// ou atribuídas ao próprio viewer. Chamadas internas (sem viewer) enxergam tudo do workspace.
export async function listChats(userId, viewer = {}) {
  const { viewerId, viewerRole, throttleDedupe = false } = viewer;
  if (throttleDedupe) await dedupeUserChatsThrottled(userId);
  else await dedupeUserChats(userId);

  const params = [userId];
  let visibilityClause = '';
  if (viewerRole !== 'admin' && viewerId) {
    visibilityClause = ' AND (c.assigned_to IS NULL OR c.assigned_to = ?)';
    params.push(viewerId);
  }

  const [rows] = await pool.query(
    `SELECT c.id, c.remote_jid AS remoteJid, c.contact_id AS contactId, c.name, c.last_message AS lastMessage,
            c.last_message_at AS lastMessageAt, c.unread, c.attendance_status AS attendanceStatus,
            c.assigned_to AS assignedTo, au.name AS assignedToName,
            ct.nome AS contactName
     FROM whatsapp_chats c
     LEFT JOIN contacts ct ON ct.id = c.contact_id
     LEFT JOIN users au ON au.id = c.assigned_to
     WHERE c.user_id = ?${visibilityClause}
     ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC`,
    params
  );

  return rows.map((r) => {
    const row = normalizeRow(r);
    return {
      id: String(row.id),
      remoteJid: row.remoteJid,
      contatoId: row.contactId ? String(row.contactId) : undefined,
      nome: row.contactName || row.name || jidToPhone(row.remoteJid),
      phone: jidToPhone(row.remoteJid),
      lastMessage: row.lastMessage || '',
      when: formatWhenLocal(row.lastMessageAt),
      unread: Number(row.unread) || 0,
      attendanceStatus: row.attendanceStatus === 'closed' ? 'closed' : 'open',
      assignedTo: row.assignedTo ? String(row.assignedTo) : undefined,
      assignedToName: row.assignedToName || undefined,
    };
  });
}

export async function listMessages(userId, chatId) {
  const [rows] = await pool.query(
    `SELECT m.id, m.body AS text, m.from_me AS fromMe, m.message_at AS messageAt, m.status,
            m.error_message AS errorMessage, COALESCE(m.reaction, '') AS reaction, COALESCE(m.kind, 'message') AS kind, u.name AS authorName
     FROM whatsapp_messages m LEFT JOIN users u ON u.id = m.author_id
     WHERE m.user_id = ? AND m.chat_id = ? ORDER BY m.message_at ASC, m.id ASC`,
    [userId, chatId]
  );

  return rows.map((r) => {
    const row = normalizeRow(r);
    const kind = row.kind === 'note' || row.kind === 'event' ? row.kind : 'message';
    if (kind !== 'message') {
      // Notas e eventos não têm mídia nem status de entrega: texto puro, só para a equipe.
      return {
        id: String(row.id),
        text: row.text,
        media: null,
        fromMe: true,
        messageAt: toIso(row.messageAt),
        kind,
        authorName: row.authorName || undefined,
      };
    }
    const fromMe = Boolean(row.fromMe);
    let status = row.status ? String(row.status).toLowerCase() : '';
    if (fromMe && !status) status = 'sent';
    const parsed = parseMessageBody(row.text);
    return {
      id: String(row.id),
      text: parsed.text,
      media: parsed.media,
      fromMe,
      messageAt: toIso(row.messageAt),
      kind: 'message',
      reaction: row.reaction || undefined,
      status: fromMe ? status : undefined,
      errorMessage: fromMe && status === 'failed' ? row.errorMessage || '' : undefined,
    };
  });
}

async function storeBlobPreview(userId, buffer, filename, contentType) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return '';
  try {
    const { put } = await import('@vercel/blob');
    const safeName = String(filename || 'arquivo').replace(/[^\w.\-()+]/g, '_');
    const blob = await put(`wa/${userId}/${Date.now()}-${safeName}`, buffer, {
      access: 'public',
      token,
      contentType: contentType || undefined,
    });
    return blob.url;
  } catch (err) {
    console.warn('WhatsApp media blob:', err.message);
    return '';
  }
}

async function resolveMediaPreviewUrl(userId, buffer, filename, contentType, kind) {
  const blobUrl = await storeBlobPreview(userId, buffer, filename, contentType);
  if (blobUrl) return blobUrl;
  return inlinePreviewDataUrl(buffer, contentType, kind);
}

async function sendMediaToMeta(settings, number, { kind, buffer, mimeType, filename, caption }) {
  let upload;
  try {
    upload = await uploadMetaMedia(settings.instanceName, settings.apiKey, {
      buffer,
      mimeType,
      filename,
    });
  } catch (err) {
    throw new Error(`Upload para Meta: ${err.message}`);
  }

  try {
    const result = await sendMetaMedia(settings.instanceName, settings.apiKey, number, {
      kind,
      mediaId: upload.id,
      caption,
      filename,
    });
    return { result, kind };
  } catch (err) {
    if (kind !== 'audio') throw new Error(`Envio para WhatsApp: ${err.message}`);
    try {
      const docUpload = await uploadMetaMedia(settings.instanceName, settings.apiKey, {
        buffer,
        mimeType,
        filename,
      });
      const result = await sendMetaMedia(settings.instanceName, settings.apiKey, number, {
        kind: 'document',
        mediaId: docUpload.id,
        caption,
        filename,
      });
      return { result, kind: 'document' };
    } catch (docErr) {
      throw new Error(`Envio para WhatsApp: ${docErr.message}`);
    }
  }
}

export async function sendChatMedia(userId, chatId, { buffer, mimeType, filename, caption, previewUrl: existingPreviewUrl, actorId }) {
  const settings = await getSettings(userId);
  if (!settings) throw new Error('WhatsApp não configurado');
  if (settings.status !== 'connected') throw new Error('WhatsApp não está conectado');
  if (settings.provider !== 'meta') {
    throw new Error('Envio de anexos disponível apenas com a API oficial Meta');
  }

  const [chatRows] = await pool.query(
    'SELECT remote_jid AS remoteJid FROM whatsapp_chats WHERE id = ? AND user_id = ?',
    [chatId, userId]
  );
  const chat = chatRows[0] ? normalizeRow(chatRows[0]) : null;
  if (!chat) throw new Error('Conversa não encontrada');

  const number = canonicalWhatsAppPhone(jidToPhone(chat.remoteJid));
  assertNotOwnNumber(settings, number);
  const fileBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!fileBuffer.length) throw new Error('Arquivo vazio');
  const normalizedMime = normalizeMetaMime(filename, mimeType, fileBuffer);
  assertMetaMimeSupported(normalizedMime);
  const kind = detectMediaKind(normalizedMime);
  const safeName = safeMediaFilename(filename, normalizedMime);

  const { result, kind: sendKind } = await sendMediaToMeta(settings, number, {
    kind,
    buffer: fileBuffer,
    mimeType: normalizedMime,
    filename: safeName,
    caption,
  });

  const waMessageId = result?.messages?.[0]?.id || null;
  const previewUrl =
    existingPreviewUrl ||
    (await resolveMediaPreviewUrl(userId, fileBuffer, safeName, normalizedMime, sendKind));
  const body = serializeMediaMessage({ kind: sendKind, name: safeName, caption, url: previewUrl });
  const preview = caption?.trim() || mediaLabel({ kind: sendKind, name: safeName });
  const messageAt = new Date();

  await insertMessage(userId, chatId, {
    waMessageId,
    body,
    fromMe: true,
    messageAt,
    status: 'sent',
  });

  await mergeDuplicatesIntoChat(userId, Number(chatId), number);
  await pool.query(
    `UPDATE whatsapp_chats SET remote_jid = ?, last_message = ?, last_message_at = ?, attendance_status = 'open',
            assigned_to = COALESCE(assigned_to, ?)
     WHERE id = ? AND user_id = ?`,
    [phoneToCanonicalJid(number), preview, messageAt, actorId ?? null, chatId, userId]
  );

  return listMessages(userId, chatId);
}

export async function loadMessagesFromProvider(userId, chatId) {
  const settings = await getSettings(userId);
  if (!settings) throw new Error('WhatsApp não configurado');

  if (settings.provider === 'meta') {
    return listMessages(userId, chatId);
  }

  const [chatRows] = await pool.query(
    'SELECT remote_jid AS remoteJid FROM whatsapp_chats WHERE id = ? AND user_id = ?',
    [chatId, userId]
  );
  const chat = chatRows[0] ? normalizeRow(chatRows[0]) : null;
  if (!chat) throw new Error('Conversa não encontrada');

  const messages = await findMessages(settings.baseUrl, settings.apiKey, settings.instanceName, chat.remoteJid);
  for (const item of messages) {
    const key = item?.key || item;
    const message = item?.message || item;
    const text = extractEvolutionMessageText(message);
    if (!text || !key?.remoteJid) continue;
    const messageAt = item?.messageTimestamp
      ? new Date(Number(item.messageTimestamp) * 1000)
      : new Date();
    await insertMessage(userId, chatId, {
      waMessageId: key.id,
      body: text,
      fromMe: Boolean(key.fromMe),
      messageAt,
    });
  }

  return listMessages(userId, chatId);
}

export async function sendChatMessage(userId, chatId, text, actorId, { utility = false } = {}) {
  const settings = await getSettings(userId);
  if (!settings) throw new Error('WhatsApp não configurado');
  if (settings.status !== 'connected') throw new Error('WhatsApp não está conectado');
  if (utility && settings.provider !== 'meta') {
    throw new Error('Mensagem de utilidade disponível apenas com a API oficial Meta');
  }
  if (utility && text.length > UTILITY_TEXT_MAX) {
    throw new Error(`Mensagem de utilidade aceita no máximo ${UTILITY_TEXT_MAX} caracteres`);
  }

  const [chatRows] = await pool.query(
    'SELECT remote_jid AS remoteJid FROM whatsapp_chats WHERE id = ? AND user_id = ?',
    [chatId, userId]
  );
  const chat = chatRows[0] ? normalizeRow(chatRows[0]) : null;
  if (!chat) throw new Error('Conversa não encontrada');

  const number = canonicalWhatsAppPhone(jidToPhone(chat.remoteJid));
  assertNotOwnNumber(settings, number);
  let result;
  let waMessageId = null;

  if (settings.provider === 'meta') {
    const send = utility ? metaSendUtilityText : metaSendText;
    result = await send(settings.instanceName, settings.apiKey, number, text);
    waMessageId = result?.messages?.[0]?.id || null;
  } else {
    result = await evolutionSendText(settings.baseUrl, settings.apiKey, settings.instanceName, number, text);
    waMessageId = result?.key?.id || result?.messageId || null;
  }

  const messageAt = new Date();

  await insertMessage(userId, chatId, {
    waMessageId,
    body: text,
    fromMe: true,
    messageAt,
    status: 'sent',
    advance: settings.provider !== 'meta',
  });

  await mergeDuplicatesIntoChat(userId, Number(chatId), number);
  await pool.query(
    `UPDATE whatsapp_chats SET remote_jid = ?, last_message = ?, last_message_at = ?, attendance_status = 'open',
            assigned_to = COALESCE(assigned_to, ?)
     WHERE id = ? AND user_id = ?`,
    [phoneToCanonicalJid(number), text, messageAt, actorId ?? null, chatId, userId]
  );

  return listMessages(userId, chatId);
}

const TZ_BR = 'America/Sao_Paulo';

function formatWhenLocal(date) {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';

  const now = new Date();
  const dayFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ_BR, year: 'numeric', month: '2-digit', day: '2-digit' });
  const timeFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ_BR, hour: '2-digit', minute: '2-digit' });

  const dDay = dayFmt.format(d);
  const nowDay = dayFmt.format(now);
  if (dDay === nowDay) return timeFmt.format(d);

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dDay === dayFmt.format(yesterday)) return 'Ontem';

  return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ_BR, day: '2-digit', month: '2-digit' }).format(d);
}

export async function getMessageTemplates(userId) {
  const settings = await getSettings(userId);
  if (!settings) {
    throw new Error('WhatsApp não configurado');
  }
  if (settings.provider !== 'meta') {
    throw new Error('Modelos disponíveis apenas com a API oficial Meta');
  }
  if (settings.status !== 'connected') {
    throw new Error('Conecte o WhatsApp antes de consultar os modelos');
  }

  const wabaId = await ensureWabaIdPersisted(userId, settings);
  return listMessageTemplates(settings.instanceName, settings.apiKey, wabaId, metaResolveOptions(settings));
}
