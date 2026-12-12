// Número que continua no app WhatsApp Business do celular ("coexistência"): o que chega a mais pelo webhook.
// - smb_message_echoes: mensagens enviadas pelo celular.
// - history: conversas anteriores à conexão (até 6 meses), em blocos.
// - smb_app_state_sync: nomes dos contatos da agenda do celular (só para identificar conversas).
// - account_update: o cliente desconectou pelo celular.
// Importar histórico nunca gera aviso, mensagem automática nem "não lida", e não cria contatos no CRM.
import pool from '../db.js';
import { normalizeRow } from '../utils/rows.js';
import { canonicalWhatsAppPhone, phoneToCanonicalJid, phonesMatch } from '../utils/whatsappPhone.js';
import { digitsOnly, extractMediaRef, extractMessageText } from './metaWhatsAppClient.js';

export const HISTORY_MEDIA_PLACEHOLDER = '[Mídia — abra no WhatsApp]';
const COEXISTENCE_FIELDS = new Set(['history', 'smb_message_echoes', 'smb_app_state_sync', 'account_update']);
const RECENT_MS = 24 * 60 * 60_000;
const BATCH = 200;

const changesOf = (payload) =>
  (payload?.entry || []).flatMap((entry) => (entry.changes || []).map((change) => ({ entry, change })));

export const hasCoexistenceEvents = (payload) =>
  changesOf(payload).some(({ change }) => COEXISTENCE_FIELDS.has(change.field));

/** Resumo para o registro de webhooks: o conteúdo das conversas não é copiado para o log. */
export function summarizeCoexistence(payload) {
  return changesOf(payload).map(({ change }) => ({
    field: change.field,
    event: change.value?.event,
    contacts: change.value?.state_sync?.length,
    echoes: change.value?.message_echoes?.length,
    history: change.value?.history?.map((h) => ({
      ...h.metadata,
      threads: h.threads?.length,
      errors: h.errors?.map((e) => e.code),
    })),
  }));
}

export async function handleAccountUpdate(value, entryId) {
  const event = String(value?.event || '');
  // 'offboarded' (e não 'disconnected'): o token pode continuar respondendo à Meta, e a consulta de status
  // não pode voltar a mostrar "conectado" só por isso.
  const status = ['PARTNER_REMOVED', 'ACCOUNT_OFFBOARDED'].includes(event)
    ? 'offboarded'
    : event === 'ACCOUNT_RECONNECTED'
      ? 'connected'
      : null;
  const wabaId = String(value?.waba_info?.waba_id || entryId || '').trim();
  if (!status || !wabaId) return false;

  // Só conexões feitas pelo botão: a configuração manual usa o app do próprio cliente.
  await pool.query("UPDATE whatsapp_settings SET status = ? WHERE waba_id = ? AND connection_method = 'embedded'", [
    status,
    wabaId,
  ]);
  return true;
}

const messageTime = (message) =>
  message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();

const ignored = (message) => message.type === 'revoke' || message.type === 'edit';

async function bodyFor(message, { buildMediaBody }) {
  if (message.type === 'media_placeholder') {
    return { body: HISTORY_MEDIA_PLACEHOLDER, preview: HISTORY_MEDIA_PLACEHOLDER };
  }
  const text = extractMessageText(message);
  const media = extractMediaRef(message);
  if (!media) return { body: text, preview: text };
  return buildMediaBody({ media, text, waMessageId: message.id });
}

async function applyReaction(userId, message) {
  await pool.query('UPDATE whatsapp_messages SET reaction = ? WHERE user_id = ? AND wa_message_id = ?', [
    message.reaction?.emoji || '',
    userId,
    message.reaction?.message_id,
  ]);
}

async function existingMessages(userId, ids) {
  const found = new Map();
  for (let i = 0; i < ids.length; i += BATCH) {
    const slice = ids.slice(i, i + BATCH);
    const [rows] = await pool.query(
      `SELECT wa_message_id AS waMessageId, body FROM whatsapp_messages
       WHERE user_id = ? AND wa_message_id IN (${slice.map(() => '?').join(', ')})`,
      [userId, ...slice]
    );
    for (const row of rows.map(normalizeRow)) found.set(row.waMessageId, row.body);
  }
  return found;
}

async function phoneNames(userId) {
  const [rows] = await pool.query('SELECT phone, name FROM whatsapp_phone_contacts WHERE user_id = ?', [userId]);
  return new Map(rows.map((r) => [r.phone, r.name]));
}

// ---------- agenda do celular ----------

async function importPhoneContacts(userId, items) {
  let count = 0;
  for (const item of items) {
    if (item?.type !== 'contact') continue;
    const phone = canonicalWhatsAppPhone(item.contact?.phone_number);
    if (!phone) continue;

    if (item.action === 'remove') {
      await pool.query('DELETE FROM whatsapp_phone_contacts WHERE user_id = ? AND phone = ?', [userId, phone]);
      continue;
    }
    const name = String(item.contact.full_name || item.contact.first_name || '').trim().slice(0, 160);
    if (!name) continue;

    await pool.query(
      `INSERT INTO whatsapp_phone_contacts (user_id, phone, name) VALUES (?, ?, ?)
       ON CONFLICT (user_id, phone) DO UPDATE SET name = EXCLUDED.name`,
      [userId, phone, name]
    );
    // Só dá nome a conversa que ainda aparece como número.
    const jid = phoneToCanonicalJid(phone);
    await pool.query(
      "UPDATE whatsapp_chats SET name = ? WHERE user_id = ? AND remote_jid = ? AND COALESCE(name, '') IN ('', ?, ?)",
      [name, userId, jid, phone, jid]
    );
    count += 1;
  }
  return count;
}

// ---------- conversas antigas ----------

async function loadHistoryContext(userId) {
  const [chats] = await pool.query(
    'SELECT id, remote_jid AS remoteJid, last_message_at AS lastMessageAt FROM whatsapp_chats WHERE user_id = ?',
    [userId]
  );
  const chatByPhone = new Map();
  for (const chat of chats.map(normalizeRow)) {
    chatByPhone.set(canonicalWhatsAppPhone(digitsOnly(String(chat.remoteJid).split('@')[0])), chat);
  }

  const [contacts] = await pool.query(
    "SELECT id, telefone FROM contacts WHERE user_id = ? AND COALESCE(telefone, '') <> ''",
    [userId]
  );
  const contactByTail = new Map();
  for (const contact of contacts) {
    const tail = digitsOnly(contact.telefone).slice(-8);
    if (tail.length === 8 && !contactByTail.has(tail)) contactByTail.set(tail, contact.id);
  }

  return { chatByPhone, contactByTail, names: await phoneNames(userId) };
}

async function ensureHistoryChat(userId, phone, latest, context) {
  const known = context.chatByPhone.get(phone);
  if (known) {
    // Conversa que já existe: nada de mexer em status, não lidas, responsável ou nome.
    await pool.query(
      `UPDATE whatsapp_chats SET last_message = ?, last_message_at = ?
       WHERE id = ? AND user_id = ? AND (last_message_at IS NULL OR last_message_at < ?)`,
      [latest.preview, latest.at, known.id, userId, latest.at]
    );
    return known.id;
  }

  // Conversa antiga entra como finalizada, para não encher a fila de "Aguardando".
  const status = Date.now() - latest.at.getTime() < RECENT_MS ? 'open' : 'closed';
  const jid = phoneToCanonicalJid(phone);
  const [ins] = await pool.query(
    `INSERT INTO whatsapp_chats
       (user_id, remote_jid, contact_id, name, last_message, last_message_at, unread, attendance_status)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT DO NOTHING`,
    [userId, jid, context.contactByTail.get(phone.slice(-8)) ?? null, context.names.get(phone) || phone, latest.preview, latest.at, status]
  );
  let chatId = ins.insertId;
  if (!chatId) {
    const [rows] = await pool.query('SELECT id FROM whatsapp_chats WHERE user_id = ? AND remote_jid = ?', [userId, jid]);
    chatId = rows[0]?.id;
  }
  context.chatByPhone.set(phone, { id: chatId, remoteJid: jid });
  return chatId;
}

const HISTORY_STATUS = { DELIVERED: 'delivered', READ: 'read', PLAYED: 'read', ERROR: 'failed' };

async function importThread(userId, thread, businessPhone, context, helpers) {
  const phone = canonicalWhatsAppPhone(thread.context?.wa_id || thread.id);
  // Grupos e contatos identificados só por nome de usuário (sem telefone) ficam de fora.
  if (phone.length < 10) return 0;

  const messages = (thread.messages || []).filter((m) => m?.id && !ignored(m));
  const known = await existingMessages(userId, messages.map((m) => m.id));
  const reactions = messages.filter((m) => m.type === 'reaction');
  const rows = [];

  for (const message of messages) {
    if (message.type === 'reaction') continue;
    const stored = known.get(message.id);
    // Já gravada: só volta a olhar se era uma mídia pendente e agora veio o arquivo.
    if (stored !== undefined && !(stored === HISTORY_MEDIA_PLACEHOLDER && extractMediaRef(message))) continue;

    const { body, preview } = await bodyFor(message, helpers);
    if (stored !== undefined) {
      await pool.query('UPDATE whatsapp_messages SET body = ? WHERE user_id = ? AND wa_message_id = ?', [
        body,
        userId,
        message.id,
      ]);
      continue;
    }
    const fromMe = businessPhone
      ? phonesMatch(message.from, businessPhone)
      : !phonesMatch(message.from, phone);
    const status = fromMe ? HISTORY_STATUS[message.history_context?.status] || 'sent' : '';
    rows.push({ id: message.id, body, preview, fromMe, at: messageTime(message), status });
    known.set(message.id, body);
  }

  if (rows.length) {
    const latest = rows.reduce((a, b) => (b.at > a.at ? b : a));
    const chatId = await ensureHistoryChat(userId, phone, latest, context);
    for (let i = 0; i < rows.length; i += BATCH) {
      const slice = rows.slice(i, i + BATCH);
      await pool.query(
        `INSERT INTO whatsapp_messages (user_id, chat_id, wa_message_id, body, from_me, message_at, status)
         VALUES ${slice.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}
         ON CONFLICT DO NOTHING`,
        slice.flatMap((r) => [userId, chatId, r.id, r.body, r.fromMe, r.at, r.status])
      );
    }
  }

  for (const reaction of reactions) await applyReaction(userId, reaction);
  return rows.length;
}

/** Arquivos das mídias antigas chegam depois, soltos: completa as mensagens que ficaram pendentes. */
async function fillPendingMedia(userId, messages, helpers) {
  const media = messages.filter((m) => m?.id && extractMediaRef(m));
  if (!media.length) return;
  const known = await existingMessages(userId, media.map((m) => m.id));
  for (const message of media) {
    if (known.get(message.id) !== HISTORY_MEDIA_PLACEHOLDER) continue;
    const { body } = await bodyFor(message, helpers);
    await pool.query('UPDATE whatsapp_messages SET body = ? WHERE user_id = ? AND wa_message_id = ?', [
      body,
      userId,
      message.id,
    ]);
  }
}

async function importHistory(userId, value, helpers) {
  await fillPendingMedia(userId, [...(value.messages || []), ...(value.message_echoes || [])], helpers);

  const blocks = value.history || [];
  if (!blocks.some((block) => block.threads?.length)) return 0;

  const context = await loadHistoryContext(userId);
  const businessPhone = digitsOnly(value.metadata?.display_phone_number);
  let count = 0;
  for (const block of blocks) {
    for (const thread of block.threads || []) {
      count += await importThread(userId, thread, businessPhone, context, helpers);
    }
  }
  return count;
}

// ---------- mensagens enviadas pelo celular ----------

async function importEchoes(userId, messages, helpers) {
  let count = 0;
  const names = messages.length ? await phoneNames(userId) : new Map();
  for (const message of messages) {
    if (!message?.id || ignored(message)) continue;
    if (message.type === 'reaction') {
      await applyReaction(userId, message);
      continue;
    }
    const phone = canonicalWhatsAppPhone(message.to);
    if (!phone) continue;
    const known = await existingMessages(userId, [message.id]);
    if (known.has(message.id)) continue;

    const { body, preview } = await bodyFor(message, helpers);
    const at = messageTime(message);
    const { chatId, isNew } = await helpers.upsertChat(userId, {
      remoteJid: phoneToCanonicalJid(phone),
      name: '',
      lastMessage: preview,
      lastMessageAt: at,
      incrementUnread: false,
    });
    if (isNew && names.get(phone)) {
      await pool.query('UPDATE whatsapp_chats SET name = ? WHERE id = ? AND user_id = ?', [names.get(phone), chatId, userId]);
    }
    await helpers.insertMessage(userId, chatId, {
      waMessageId: message.id,
      body,
      fromMe: true,
      messageAt: at,
      status: 'sent',
      advance: true,
    });
    count += 1;
  }
  return count;
}

/**
 * helpers: { upsertChat, insertMessage, buildMediaBody } do whatsappService (evita importação circular).
 * Devolve quantas mensagens e contatos entraram.
 */
export async function importCoexistenceEvents(userId, payload, helpers) {
  let count = 0;
  for (const { entry, change } of changesOf(payload)) {
    const value = change.value || {};
    if (change.field === 'smb_app_state_sync') count += await importPhoneContacts(userId, value.state_sync || []);
    else if (change.field === 'history') count += await importHistory(userId, value, helpers);
    else if (change.field === 'smb_message_echoes') count += await importEchoes(userId, value.message_echoes || [], helpers);
    else if (change.field === 'account_update') await handleAccountUpdate(value, entry.id);
  }
  return count;
}
