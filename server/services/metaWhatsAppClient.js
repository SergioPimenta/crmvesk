import crypto from 'crypto';

export const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

export function digitsOnly(phone) {
  return String(phone || '').replace(/\D/g, '');
}

export function phoneToJid(phone) {
  const digits = digitsOnly(phone);
  if (!digits) return '';
  return `${digits}@s.whatsapp.net`;
}

export function jidToPhone(remoteJid) {
  if (!remoteJid) return '';
  return digitsOnly(String(remoteJid).split('@')[0]);
}

export async function metaRequest(accessToken, method, path, body) {
  const url = `${GRAPH_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const message =
      metaErrorMessage(data, typeof data === 'string' ? data : null) || res.statusText;
    const err = new Error(String(message));
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

/** Valida token e phone_number_id consultando a Meta Graph API. */
export async function validateConnection(phoneNumberId, accessToken) {
  const data = await metaRequest(accessToken, 'GET', `/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`);
  return {
    phone: digitsOnly(data?.display_phone_number || ''),
    displayName: data?.verified_name || '',
    qualityRating: data?.quality_rating?.score || null,
  };
}

export async function sendText(phoneNumberId, accessToken, to, text) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: digitsOnly(to),
    type: 'text',
    text: { preview_url: false, body: text },
  };
  return metaRequest(accessToken, 'POST', `/${phoneNumberId}/messages`, payload);
}

export const UTILITY_TEXT_MAX = 1024;

/**
 * Direct Send: texto de utilidade fora da janela de 24 h, sem modelo criado antes. A Meta só libera para
 * contas elegíveis e pune a conta que usar isso para conteúdo promocional.
 */
export async function sendUtilityText(phoneNumberId, accessToken, to, text) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: digitsOnly(to),
    type: 'text',
    category: 'utility',
    text: { body: text },
  };
  try {
    return await metaRequest(accessToken, 'POST', `/${phoneNumberId}/messages`, payload);
  } catch (err) {
    const error = err.data?.error;
    const notEnabled = error?.code === 100 && /direct send/i.test(`${error.message} ${error.error_data?.details}`);
    const friendly = notEnabled
      ? 'A Meta ainda não liberou o Direct Send para esta conta do WhatsApp. Use um modelo aprovado.'
      : directSendErrorMessage(error?.code);
    if (friendly) err.message = friendly;
    throw err;
  }
}

function directSendErrorMessage(code) {
  if (code === 131064) {
    return 'A Meta limitou as mensagens de utilidade desta conta porque entendeu que parte delas era marketing.';
  }
  if (code === 139200) {
    return 'A Meta bloqueou o envio de utilidade sem modelo nesta conta (mensagens entendidas como marketing).';
  }
  if (code === 135000) {
    return 'A Meta reteve ou descartou esta mensagem pelo controle de ritmo de envio.';
  }
  return '';
}

/** Envia modelo aprovado (obrigatório fora da janela de 24 h). */
export async function sendTemplate(phoneNumberId, accessToken, to, templateName, languageCode) {
  const name = String(templateName || '').trim();
  const code = String(languageCode || '').trim();
  if (!name || !code) {
    throw new Error('Nome e idioma do modelo são obrigatórios');
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: digitsOnly(to),
    type: 'template',
    template: {
      name,
      language: { code },
    },
  };
  return metaRequest(accessToken, 'POST', `/${phoneNumberId}/messages`, payload);
}

function metaErrorMessage(data, fallback) {
  const err = data?.error;
  if (!err) return fallback;
  const parts = [err.message, err.error_user_msg, err.error_data?.details].filter(Boolean);
  return parts.length ? parts.join(' — ') : fallback;
}

function buildMetaMultipartBody(fileBuffer, mime, filename) {
  const boundary = `----MetaWa${crypto.randomBytes(12).toString('hex')}`;
  const safeName = String(filename || 'arquivo').replace(/"/g, '_');
  const chunks = [
    Buffer.from(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="messaging_product"\r\n\r\n' +
        'whatsapp\r\n'
    ),
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${safeName}"\r\n` +
        `Content-Type: ${mime}\r\n\r\n`
    ),
    fileBuffer,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ];
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function parseMetaUploadResponse(res) {
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    throw new Error(metaErrorMessage(data, res.statusText || 'Falha no upload para Meta'));
  }

  if (!data?.id) throw new Error('Meta não retornou o ID da mídia');
  return data;
}

/** Envia arquivo para a Meta e retorna o media id. */
export async function uploadMetaMedia(phoneNumberId, accessToken, { buffer, mimeType, filename }) {
  const mime = mimeType || 'application/octet-stream';
  const fileBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!fileBuffer.length) throw new Error('Arquivo vazio');
  const name = filename || 'arquivo';
  const url = `${GRAPH_BASE}/${phoneNumberId}/media`;
  const { body, contentType } = buildMetaMultipartBody(fileBuffer, mime, name);

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': contentType,
      'Content-Length': String(body.length),
    },
    body,
  });

  return parseMetaUploadResponse(res);
}

/** Envia imagem, documento, áudio ou vídeo via media id. */
export async function sendMetaMedia(phoneNumberId, accessToken, to, { kind, mediaId, caption, filename }) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: digitsOnly(to),
    type: kind,
  };

  if (kind === 'image') {
    payload.image = { id: mediaId };
    if (caption?.trim()) payload.image.caption = caption.trim();
  } else if (kind === 'video') {
    payload.video = { id: mediaId };
    if (caption?.trim()) payload.video.caption = caption.trim();
  } else if (kind === 'audio') {
    payload.audio = { id: mediaId };
  } else {
    payload.document = {
      id: mediaId,
      filename: filename || 'documento',
    };
    if (caption?.trim()) payload.document.caption = caption.trim();
  }

  return metaRequest(accessToken, 'POST', `/${phoneNumberId}/messages`, payload);
}

/** Envia mídia por URL pública (recomendado no Vercel/serverless). */
export async function sendMetaMediaByLink(phoneNumberId, accessToken, to, { kind, url, caption, filename }) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: digitsOnly(to),
    type: kind,
  };

  if (kind === 'image') {
    payload.image = { link: url };
    if (caption?.trim()) payload.image.caption = caption.trim();
  } else if (kind === 'video') {
    payload.video = { link: url };
    if (caption?.trim()) payload.video.caption = caption.trim();
  } else if (kind === 'audio') {
    payload.audio = { link: url };
  } else {
    payload.document = { link: url, filename: filename || 'documento' };
    if (caption?.trim()) payload.document.caption = caption.trim();
  }

  return metaRequest(accessToken, 'POST', `/${phoneNumberId}/messages`, payload);
}

export function extractMessageText(message = {}) {
  if (!message || typeof message !== 'object') return '';
  if (message.type === 'text' && message.text?.body) return message.text.body;
  if (message.type === 'button' && message.button?.text) return message.button.text;
  if (message.type === 'interactive') {
    if (message.interactive?.button_reply?.title) return message.interactive.button_reply.title;
    if (message.interactive?.list_reply?.title) return message.interactive.list_reply.title;
  }
  if (message.image?.caption) return message.image.caption;
  if (message.video?.caption) return message.video.caption;
  if (message.document?.caption) return message.document.caption;
  const type = message.type || 'desconhecido';
  return `[Mensagem ${type} — abra no WhatsApp]`;
}

const MEDIA_MESSAGE_TYPES = ['image', 'video', 'audio', 'document', 'sticker'];

/** Extrai a referência de mídia (id, mime, legenda) de uma mensagem recebida da Meta. */
export function extractMediaRef(message = {}) {
  const type = message?.type;
  if (!MEDIA_MESSAGE_TYPES.includes(type)) return null;
  const node = message[type];
  if (!node?.id) return null;
  return {
    kind: type === 'sticker' ? 'image' : type,
    id: node.id,
    mimeType: node.mime_type || '',
    filename: node.filename || '',
    caption: node.caption || '',
  };
}

/** Resolve a URL temporária de uma mídia recebida e baixa o conteúdo binário. */
export async function downloadMetaMedia(accessToken, mediaId) {
  const meta = await metaRequest(accessToken, 'GET', `/${mediaId}`);
  if (!meta?.url) throw new Error('Meta não retornou a URL da mídia');

  const res = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Falha ao baixar mídia da Meta (${res.status})`);
  }

  const arrayBuffer = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType: meta.mime_type || res.headers.get('content-type') || '',
  };
}

/** Extrai mensagens recebidas do payload do webhook da Meta. */
export function parseWebhookMessages(payload) {
  const items = [];
  if (payload?.object !== 'whatsapp_business_account') return items;

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const value = change.value || {};
      const contactsByWaId = {};
      for (const contact of value.contacts || []) {
        if (contact.wa_id) {
          contactsByWaId[digitsOnly(contact.wa_id)] = contact.profile?.name || '';
        }
      }

      for (const message of value.messages || []) {
        if (!message.from) continue;
        const from = digitsOnly(message.from);
        const isReaction = message.type === 'reaction' && message.reaction;
        items.push({
          from,
          waMessageId: message.id,
          text: isReaction ? '' : extractMessageText(message),
          // Reação a uma mensagem existente (emoji vazio = reação removida); não vira mensagem nova.
          reaction: isReaction
            ? { targetWaMessageId: message.reaction.message_id, emoji: message.reaction.emoji || '' }
            : null,
          media: extractMediaRef(message),
          contactName: contactsByWaId[from] || '',
          messageAt: message.timestamp
            ? new Date(Number(message.timestamp) * 1000)
            : new Date(),
        });
      }
    }
  }

  return items;
}

/** Extrai atualizações de status (enviada, entregue, lida) do webhook da Meta. */
/** Traduz os erros mais comuns da Meta para uma frase clara, sem jargão de API. */
function friendlyStatusErrorMessage(err) {
  const code = err?.code;
  const raw = err?.error_data?.details || err?.title || err?.message || '';
  if (code === 131047 || /24 hours|janela/i.test(raw)) {
    return 'Fora da janela de 24 horas — o cliente precisa mandar uma mensagem antes, ou envie um modelo aprovado.';
  }
  if (code === 131026) {
    return 'Número não está no WhatsApp ou não pôde ser alcançado.';
  }
  if (code === 131031) {
    return 'Conta do WhatsApp Business restrita ou desabilitada pela Meta.';
  }
  if (code === 131049) {
    return 'A Meta não entregou (131049): ela limita mensagens de marketing para este destinatário. Não adianta reenviar; tente outro número ou outro tipo de modelo.';
  }
  if (code === 133010) {
    return 'Número de telefone da empresa não está registrado na Meta.';
  }
  const directSend = directSendErrorMessage(code);
  if (directSend) return directSend;
  return `${raw || 'A Meta recusou o envio desta mensagem.'}${code ? ` (código ${code})` : ''}`;
}

export function parseWebhookStatuses(payload) {
  const items = [];
  if (payload?.object !== 'whatsapp_business_account') return items;

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      for (const status of change.value?.statuses || []) {
        if (!status.id || !status.status) continue;
        const st = String(status.status).toLowerCase();
        const firstError = Array.isArray(status.errors) ? status.errors[0] : null;
        items.push({
          waMessageId: status.id,
          status: st,
          errorMessage: st === 'failed' && firstError ? friendlyStatusErrorMessage(firstError) : '',
        });
      }
    }
  }

  return items;
}

/** Inscreve o app na conta WhatsApp Business (necessário para receber webhooks). */
async function wabaOwnsPhoneNumber(wabaId, phoneNumberId, accessToken) {
  try {
    let after = null;
    for (;;) {
      const qs = new URLSearchParams({ fields: 'id', limit: '100' });
      if (after) qs.set('after', after);
      const data = await metaRequest(accessToken, 'GET', `/${wabaId}/phone_numbers?${qs.toString()}`);
      if ((data?.data || []).some((p) => String(p.id) === String(phoneNumberId))) {
        return true;
      }
      after = data?.paging?.cursors?.after;
      if (!after) break;
    }
  } catch {
    return false;
  }
  return false;
}

async function listWabaIdsFromDebugToken(accessToken, appId, appSecret) {
  const id = String(appId || process.env.META_APP_ID || '').trim();
  const secret = String(appSecret || process.env.META_APP_SECRET || '').trim();
  if (!id || !secret) return { all: [], management: [] };

  try {
    const appToken = `${id}|${secret}`;
    const data = await metaRequest(
      appToken,
      'GET',
      `/debug_token?input_token=${encodeURIComponent(accessToken)}`
    );
    const all = [];
    const management = [];
    for (const scope of data?.data?.granular_scopes || []) {
      const scopeName = String(scope.scope || '');
      if (!/whatsapp/i.test(scopeName)) continue;
      for (const targetId of scope.target_ids || []) {
        if (!targetId) continue;
        const wabaId = String(targetId);
        all.push(wabaId);
        if (scopeName === 'whatsapp_business_management') {
          management.push(wabaId);
        }
      }
    }
    return {
      all: [...new Set(all)],
      management: [...new Set(management)],
    };
  } catch {
    return { all: [], management: [] };
  }
}

async function listWabaIdsFromBusinesses(accessToken) {
  const ids = new Set();
  try {
    const businesses = await metaRequest(accessToken, 'GET', `/me/businesses?fields=id`);
    for (const biz of businesses?.data || []) {
      for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        try {
          const res = await metaRequest(accessToken, 'GET', `/${biz.id}/${edge}?fields=id`);
          for (const w of res?.data || []) {
            if (w?.id) ids.add(String(w.id));
          }
        } catch {
          /* empresa sem WABA neste edge */
        }
      }
    }
  } catch {
    /* sem permissão business_management */
  }
  return [...ids];
}

async function wabaCanListTemplates(wabaId, accessToken) {
  try {
    await metaRequest(accessToken, 'GET', `/${wabaId}/message_templates?limit=1&fields=id`);
    return true;
  } catch {
    return false;
  }
}

/** Resolve o WABA ID a partir do Phone Number ID (vários métodos da Graph API). */
export async function resolveWabaId(phoneNumberId, accessToken, options = {}) {
  const phoneId = String(phoneNumberId || '').trim();
  if (!phoneId) return null;

  const manualWabaId = String(options.cachedWabaId || options.wabaId || '').trim();
  if (manualWabaId) return manualWabaId;

  try {
    const legacy = await metaRequest(accessToken, 'GET', `/${phoneId}?fields=whatsapp_business_account`);
    if (legacy?.whatsapp_business_account?.id) {
      return String(legacy.whatsapp_business_account.id);
    }
  } catch (err) {
    const msg = String(err.message || '');
    if (!msg.includes('(#100)') && !msg.includes('nonexisting field')) {
      throw err;
    }
  }

  const { all: debugAll, management: debugManagement } = await listWabaIdsFromDebugToken(
    accessToken,
    options.appId,
    options.appSecret
  );
  const uniqueCandidates = [
    ...new Set([...debugManagement, ...debugAll, ...(await listWabaIdsFromBusinesses(accessToken))]),
  ];

  for (const wabaId of uniqueCandidates) {
    if (await wabaOwnsPhoneNumber(wabaId, phoneId, accessToken)) {
      return wabaId;
    }
  }

  for (const wabaId of uniqueCandidates) {
    if (await wabaCanListTemplates(wabaId, accessToken)) {
      return wabaId;
    }
  }

  if (debugManagement.length > 0) {
    return debugManagement[0];
  }

  if (uniqueCandidates.length === 1) {
    return uniqueCandidates[0];
  }

  return null;
}

export async function getWabaId(phoneNumberId, accessToken) {
  return resolveWabaId(phoneNumberId, accessToken);
}

export async function subscribeAppToWaba(phoneNumberId, accessToken, options = {}) {
  try {
    const wabaId = await resolveWabaId(phoneNumberId, accessToken, options);
    if (!wabaId) return null;
    await metaRequest(accessToken, 'POST', `/${wabaId}/subscribed_apps`);
    return wabaId;
  } catch (err) {
    console.warn('WhatsApp WABA subscribe:', err.message);
    return null;
  }
}

export function verifySignature(appSecret, rawBody, signatureHeader) {
  if (!appSecret?.trim()) return true;
  if (!signatureHeader?.startsWith('sha256=')) return false;

  const expected = crypto.createHmac('sha256', appSecret.trim()).update(rawBody).digest('hex');
  const received = signatureHeader.slice(7);

  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
  } catch {
    return false;
  }
}

function extractTemplateBody(components = []) {
  const body = components.find((c) => c.type === 'BODY');
  return body?.text || '';
}

function mapMessageTemplate(row) {
  return {
    id: String(row.id || ''),
    name: row.name || '',
    status: row.status || '',
    category: row.category || '',
    language: row.language || '',
    body: extractTemplateBody(row.components),
    rejectedReason: row.rejected_reason || '',
    qualityScore:
      typeof row.quality_score === 'object' ? row.quality_score?.score || null : row.quality_score || null,
  };
}

/** Lista modelos de mensagem da conta WABA (aprovados, rejeitados, pendentes, etc.). */
export async function listMessageTemplates(phoneNumberId, accessToken, cachedWabaId, options = {}) {
  let wabaId = String(cachedWabaId || options.cachedWabaId || options.wabaId || '').trim() || null;
  if (!wabaId) {
    wabaId = await resolveWabaId(phoneNumberId, accessToken, options);
  }
  if (!wabaId) {
    throw new Error(
      'Não foi possível identificar a conta WhatsApp Business (WABA). Informe o WABA ID em Integrações (WhatsApp) ou verifique permissões whatsapp_business_management no token.'
    );
  }

  const fields = 'id,name,status,category,language,components,rejected_reason,quality_score';
  const templates = [];
  let after = null;

  for (;;) {
    const qs = new URLSearchParams({ limit: '100', fields });
    if (after) qs.set('after', after);
    const data = await metaRequest(accessToken, 'GET', `/${wabaId}/message_templates?${qs.toString()}`);
    for (const row of data?.data || []) {
      templates.push(mapMessageTemplate(row));
    }
    after = data?.paging?.cursors?.after;
    if (!after) break;
  }

  const approved = templates.filter((t) => t.status === 'APPROVED');
  const rejected = templates.filter((t) => t.status === 'REJECTED');
  const pending = templates.filter((t) => t.status === 'PENDING' || t.status === 'IN_APPEAL');
  const other = templates.filter(
    (t) => !['APPROVED', 'REJECTED', 'PENDING', 'IN_APPEAL'].includes(t.status)
  );

  return {
    wabaId,
    total: templates.length,
    groups: { approved, rejected, pending, other },
    templates,
  };
}

// ---------- Cadastro Incorporado (conexão em um clique) ----------

/** Troca o código devolvido pela janela da Meta (vale 5 minutos) pelo token da empresa do cliente. */
export async function exchangeSignupCode(code, appId, appSecret) {
  const qs = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  const res = await fetch(`${GRAPH_BASE}/oauth/access_token?${qs.toString()}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw new Error(metaErrorMessage(data, 'A Meta não aceitou o código de autorização. Tente conectar de novo.'));
  }
  return data.access_token;
}

export async function listPhoneNumbers(wabaId, accessToken) {
  const data = await metaRequest(
    accessToken,
    'GET',
    `/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type&limit=100`
  );
  return data?.data || [];
}

/** Inscreve o app na conta do cliente já apontando as mensagens dela para a URL desta conta do CRM. */
export function subscribeWithOverride(wabaId, accessToken, callbackUrl, verifyToken) {
  return metaRequest(accessToken, 'POST', `/${wabaId}/subscribed_apps`, {
    override_callback_uri: callbackUrl,
    verify_token: verifyToken,
  });
}

export function unsubscribeApp(wabaId, accessToken) {
  return metaRequest(accessToken, 'DELETE', `/${wabaId}/subscribed_apps`);
}

export function registerPhoneNumber(phoneNumberId, accessToken, pin) {
  return metaRequest(accessToken, 'POST', `/${phoneNumberId}/register`, { messaging_product: 'whatsapp', pin });
}

/** syncType: 'smb_app_state_sync' (contatos) ou 'history' (conversas). */
export function requestBusinessAppSync(phoneNumberId, accessToken, syncType) {
  return metaRequest(accessToken, 'POST', `/${phoneNumberId}/smb_app_data`, {
    messaging_product: 'whatsapp',
    sync_type: syncType,
  });
}
