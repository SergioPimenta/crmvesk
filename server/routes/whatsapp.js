import express from 'express';
import { handleUpload } from '@vercel/blob/client';
import { can, permissionDenied, requirePerm, verifyToken } from '../middleware/auth.js';
import { detectMediaKind, META_SUPPORTED_MIMES } from '../utils/waMessageBody.js';
import {
  assignChat,
  deleteSettings,
  getConnectionView,
  getSettings,
  listChats,
  listMessages,
  loadMessagesFromProvider,
  maskSettings,
  openChatFromContact,
  startNewAttendance,
  processWebhook,
  processPlatformWebhook,
  refreshConnectionStatus,
  saveSettings,
  sendChatMessage,
  sendChatMedia,
  setChatAttendance,
  finishChats,
  startConnection,
  syncChatsFromProvider,
  verifyMetaWebhook,
  getWebhookDiagnostics,
  getMessageTemplates,
  getChatMessagingWindow,
  sendBulkTemplates,
  getUnreadCount,
  getWindowForPhone,
  assertChatAccess,
  getCachedConnectionStatus,
  invalidateConnectionStatus,
} from '../services/whatsappService.js';
import {
  connectEmbeddedSignup,
  disconnectEmbedded,
  embeddedSignupConfig,
} from '../services/whatsappOnboardingService.js';
import pool from '../db.js';
import { normalizeRow } from '../utils/rows.js';
import { listTeamMembers } from '../services/userService.js';
import { addChatNote } from '../services/chatEventService.js';
import {
  createQuickReply,
  deleteQuickReply,
  listQuickReplies,
  updateQuickReply,
} from '../services/quickReplyService.js';
import {
  listDispatchGroups,
  createDispatchGroup,
  updateDispatchGroup,
  deleteDispatchGroup,
} from '../services/dispatchGroupService.js';

const router = express.Router();

// Limites reais da Meta Cloud API por tipo de mídia.
const MEDIA_BYTES_LIMITS = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 100 * 1024 * 1024,
};

function maxMediaBytesFor(mimeType) {
  return MEDIA_BYTES_LIMITS[detectMediaKind(mimeType)] ?? MEDIA_BYTES_LIMITS.document;
}

// Webhook geral do app do CRM na Meta (conexão pelo botão). A Meta manda para cá o que não respeita o
// endereço por conta, como o cliente desconectar pelo celular, e as mensagens se o endereço por conta faltar.
router.get('/webhook/meta', (req, res) => {
  const expected = String(process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
  if (expected && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === expected) {
    return res.status(200).send(String(req.query['hub.challenge'] || ''));
  }
  return res.status(403).send('Verificação do webhook falhou');
});

router.post('/webhook/meta', async (req, res) => {
  try {
    const result = await processPlatformWebhook(req.body, {
      rawBody: req.rawBody || JSON.stringify(req.body ?? {}),
      signature: req.get('x-hub-signature-256') || '',
    });
    res.json(result);
  } catch (err) {
    console.error('WhatsApp webhook (app):', err.message);
    if (err.statusCode === 401) return res.status(401).json({ message: err.message });
    res.json({ ok: false, error: err.message });
  }
});

router.get('/webhook/:userId/:secret', async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isFinite(userId)) return res.status(400).send('ID inválido');
    const challenge = await verifyMetaWebhook(userId, req.params.secret, req.query);
    res.status(200).send(String(challenge));
  } catch (err) {
    console.error('WhatsApp webhook verify:', err.message);
    res.status(403).send(err.message);
  }
});

router.post('/webhook/:userId/:secret', async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isFinite(userId)) return res.status(400).json({ message: 'ID inválido' });

    const rawBody = req.rawBody || JSON.stringify(req.body ?? {});
    const signature = req.get('x-hub-signature-256') || req.get('X-Hub-Signature-256') || '';
    const rawBodyTrusted = Boolean(req.rawBodyTrusted);

    const result = await processWebhook(userId, req.params.secret, req.body, {
      rawBody,
      signature,
      rawBodyTrusted,
    });
    res.json(result);
  } catch (err) {
    console.error('WhatsApp webhook:', err.message);
    const unauthorized =
      err.message.includes('não autorizado') || err.message.includes('Assinatura do webhook inválida');
    if (unauthorized) {
      return res.status(401).json({ message: err.message });
    }
    res.json({ ok: false, error: err.message });
  }
});

router.use(verifyToken);

// Quem configura o WhatsApp (whatsapp.manage) acessa estas rotas mesmo sem atender conversas.
const MANAGE_PATHS = new Set([
  '/diagnostics',
  '/config',
  '/status',
  '/connect',
  '/sync',
  '/embedded/config',
  '/embedded/connect',
]);
router.use((req, res, next) => {
  if (can(req, 'whatsapp.access')) return next();
  if (MANAGE_PATHS.has(req.path) && can(req, 'whatsapp.manage')) return next();
  // O contador do menu é consultado por todos: sem acesso às conversas, simplesmente não há não lidas.
  if (req.path === '/unread-count') return res.json({ count: 0 });
  return res.status(403).json({ message: permissionDenied('whatsapp.access') });
});

// "admin" para o serviço = enxerga todas as conversas do workspace; os demais, a fila sem dono e as suas.
const chatViewerRole = (req) => (can(req, 'whatsapp.view_all') ? 'admin' : 'user');

// Configuração do canal (chaves/segredos, conexão): só perfis com "Configurar o WhatsApp".
router.get('/diagnostics', requirePerm('whatsapp.manage'), async (req, res) => {
  try {
    const data = await getWebhookDiagnostics(req.userId);
    res.json(data);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/config', requirePerm('whatsapp.manage'), async (req, res) => {
  const settings = await getSettings(req.userId);
  res.json({ configured: Boolean(settings), settings: maskSettings(settings) });
});

router.put('/config', requirePerm('whatsapp.manage'), async (req, res) => {
  invalidateConnectionStatus(req.userId);
  try {
    const body = req.body ?? {};
    const existing = await getSettings(req.userId);
    const provider = body.provider === 'meta' ? 'meta' : body.provider === 'evolution' ? 'evolution' : existing?.provider || 'evolution';

    if (provider === 'meta') {
      const mergedToken = body.accessToken?.trim() || body.apiKey?.trim() || existing?.apiKey;
      if (!mergedToken) {
        return res.status(400).json({ message: 'Access Token é obrigatório' });
      }
      await saveSettings(req.userId, {
        provider: 'meta',
        phoneNumberId: body.phoneNumberId || body.instanceName || existing?.instanceName,
        accessToken: mergedToken,
        phone: body.phone,
        appSecret: body.appSecret,
        wabaId: body.wabaId,
        metaAppId: body.metaAppId || body.appId,
      });
    } else {
      const mergedKey = body.apiKey?.trim() || existing?.apiKey;
      if (!mergedKey) {
        return res.status(400).json({ message: 'Token / API Key é obrigatório' });
      }
      await saveSettings(req.userId, {
        provider: 'evolution',
        baseUrl: body.baseUrl,
        instanceName: body.instanceName,
        apiKey: mergedKey,
        phone: body.phone,
      });
    }

    const settings = await getSettings(req.userId);
    res.json({ settings: maskSettings(settings) });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/embedded/config', requirePerm('whatsapp.manage'), (req, res) => {
  res.json(embeddedSignupConfig());
});

router.post('/embedded/connect', requirePerm('whatsapp.manage'), async (req, res) => {
  try {
    res.json(await connectEmbeddedSignup(req.userId, req.body ?? {}));
  } catch (err) {
    console.error('WhatsApp conexão em um clique:', err.message);
    res.status(err.statusCode || 400).json({ message: err.message });
  }
});

router.delete('/config', requirePerm('whatsapp.manage'), async (req, res) => {
  invalidateConnectionStatus(req.userId);
  await disconnectEmbedded(req.userId);
  await deleteSettings(req.userId);
  res.status(204).send();
});

router.get('/status', requirePerm('whatsapp.manage'), async (req, res) => {
  try {
    const view = await getConnectionView(req.userId);
    res.json(view);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/templates', async (req, res) => {
  try {
    const data = await getMessageTemplates(req.userId);
    res.json(data);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/bulk-send', requirePerm('whatsapp.broadcast'), async (req, res) => {
  const { phones, templateName, templateLanguage, templateBody } = req.body ?? {};
  try {
    const list = Array.isArray(phones) ? phones : [];
    const data = await sendBulkTemplates(req.userId, {
      phones: list,
      templateName,
      templateLanguage,
      templateBody,
      actorId: req.authUserId,
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Administradores enxergam todos os grupos do workspace; os demais só os que criaram.
const dispatchOwner = (req) => (can(req, 'whatsapp.view_all') ? null : req.authUserId);

// Respostas rápidas da equipe (atalho "/" no campo de mensagem).
router.get('/quick-replies', async (req, res) => {
  res.json({ replies: await listQuickReplies(req.userId) });
});

const quickReplyActor = (req) => ({ id: req.authUserId, isAdmin: can(req, 'whatsapp.manage') });

router.post('/quick-replies', async (req, res) => {
  try {
    const reply = await createQuickReply(req.userId, req.authUserId, req.body ?? {});
    res.status(201).json({ reply });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.put('/quick-replies/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: 'ID inválido' });
  try {
    const reply = await updateQuickReply(req.userId, quickReplyActor(req), id, req.body ?? {});
    res.json({ reply });
  } catch (err) {
    res.status(err.statusCode || 400).json({ message: err.message });
  }
});

router.delete('/quick-replies/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: 'ID inválido' });
  try {
    await deleteQuickReply(req.userId, quickReplyActor(req), id);
    res.status(204).send();
  } catch (err) {
    res.status(err.statusCode || 400).json({ message: err.message });
  }
});

router.get('/dispatch-groups', async (req, res) => {
  try {
    const groups = await listDispatchGroups(req.userId, dispatchOwner(req));
    res.json({ groups });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/dispatch-groups', requirePerm('whatsapp.broadcast'), async (req, res) => {
  try {
    const group = await createDispatchGroup(
      req.userId,
      { name: req.body?.name, contactIds: req.body?.contactIds },
      req.authUserId,
      dispatchOwner(req)
    );
    res.status(201).json({ group });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.put('/dispatch-groups/:id', requirePerm('whatsapp.broadcast'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: 'ID inválido' });
  try {
    const group = await updateDispatchGroup(
      req.userId,
      id,
      { name: req.body?.name, contactIds: req.body?.contactIds },
      dispatchOwner(req)
    );
    res.json({ group });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/dispatch-groups/:id', requirePerm('whatsapp.broadcast'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: 'ID inválido' });
  try {
    await deleteDispatchGroup(req.userId, id, dispatchOwner(req));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/connect', requirePerm('whatsapp.manage'), async (req, res) => {
  invalidateConnectionStatus(req.userId);
  try {
    const result = await startConnection(req.userId);
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/sync', requirePerm('whatsapp.manage'), async (req, res) => {
  try {
    const status = await refreshConnectionStatus(req.userId);
    if (status.status !== 'connected') {
      return res.status(400).json({ message: 'WhatsApp não está conectado' });
    }
    const chats = await syncChatsFromProvider(req.userId);
    res.json({ chats });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/chats', async (req, res) => {
  const status = await getCachedConnectionStatus(req.userId);
  if (!status.configured) {
    return res.json({ configured: false, status: 'disconnected', chats: [] });
  }
  const chats = await listChats(req.userId, {
    viewerId: req.authUserId,
    viewerRole: chatViewerRole(req),
    throttleDedupe: true,
  });
  res.json({ configured: true, status: status.status, provider: status.provider, chats });
});

// Finalização em massa. O serviço aplica a mesma regra de visibilidade das rotas por conversa.
const MAX_BULK_FINISH = 2000;
router.post('/bulk-finish', async (req, res) => {
  const list = Array.isArray(req.body?.chatIds) ? req.body.chatIds.map(Number) : [];
  if (!list.length || !list.every((id) => Number.isInteger(id) && id > 0 && id <= 2147483647)) {
    return res.status(400).json({ message: 'Selecione ao menos uma conversa' });
  }
  if (list.length > MAX_BULK_FINISH) {
    return res.status(400).json({ message: `Finalize no máximo ${MAX_BULK_FINISH} conversas por vez` });
  }
  try {
    const result = await finishChats(req.userId, list, {
      viewerId: req.authUserId,
      viewerRole: chatViewerRole(req),
      actorId: req.authUserId,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/unread-count', async (req, res) => {
  try {
    const count = await getUnreadCount(req.userId, { viewerId: req.authUserId, viewerRole: chatViewerRole(req) });
    res.json({ count });
  } catch (err) {
    res.status(500).json({ message: err.message, count: 0 });
  }
});

// Membros do workspace disponíveis para transferir uma conversa.
router.get('/team-members', async (req, res) => {
  try {
    const rows = await listTeamMembers(req.userId);
    res.json(rows.map(normalizeRow));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/chats/window-by-phone', async (req, res) => {
  try {
    const phone = String(req.query.phone || '');
    const result = await getWindowForPhone(req.userId, phone);
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/chats', async (req, res) => {
  const { phone, contactId, name, templateName, templateLanguage, templateBody } = req.body ?? {};
  try {
    if (templateName?.trim() && templateLanguage?.trim()) {
      const result = await startNewAttendance(req.userId, {
        phone,
        name,
        contactId: contactId ? Number(contactId) : undefined,
        templateName: templateName.trim(),
        templateLanguage: templateLanguage.trim(),
        templateBody: templateBody?.trim(),
        actorId: req.authUserId,
      });
      return res.status(201).json(result);
    }
    const chat = await openChatFromContact(req.userId, {
      phone,
      contactId: contactId ? Number(contactId) : undefined,
      name,
      actorId: req.authUserId,
    });
    res.status(201).json({ chat, messages: [] });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Toda rota por id de conversa confere o acesso (404 se não existe, 403 se é de outro usuário).
router.use('/chats/:id', async (req, res, next) => {
  const chatId = Number(req.params.id);
  if (!Number.isFinite(chatId)) return next(); // a própria rota responde "ID inválido"
  try {
    await assertChatAccess(req.userId, chatId, { viewerId: req.authUserId, viewerRole: chatViewerRole(req) });
    return next();
  } catch (err) {
    return res.status(err.statusCode || 400).json({ message: err.message });
  }
});

router.put('/chats/:id/assign', async (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });

  const rawUserId = req.body?.userId;
  const targetUserId = rawUserId === null || rawUserId === undefined || rawUserId === '' ? null : Number(rawUserId);
  if (targetUserId !== null && !Number.isFinite(targetUserId)) {
    return res.status(400).json({ message: 'Usuário inválido' });
  }

  try {
    const result = await assignChat(req.userId, chatId, targetUserId, {
      claim: req.body?.claim === true && targetUserId !== null,
      actorId: req.authUserId,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Conversas fixadas por quem está logado (só ids; a lista de conversas continua vindo de /chats).
router.get('/pins', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.chat_id AS chat_id FROM whatsapp_chat_pins p
       JOIN whatsapp_chats c ON c.id = p.chat_id
       WHERE p.user_id = ? AND c.user_id = ? ORDER BY p.pinned_at ASC`,
      [req.authUserId, req.userId]
    );
    res.json({ chatIds: rows.map((r) => String(r.chat_id)) });
  } catch (err) {
    res.status(500).json({ message: err.message, chatIds: [] });
  }
});

router.put('/chats/:id/pin', async (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });
  try {
    if (req.body?.pinned === false) {
      await pool.query('DELETE FROM whatsapp_chat_pins WHERE user_id = ? AND chat_id = ?', [req.authUserId, chatId]);
    } else {
      await pool.query(
        'INSERT INTO whatsapp_chat_pins (user_id, chat_id) VALUES (?, ?) ON CONFLICT (user_id, chat_id) DO NOTHING',
        [req.authUserId, chatId]
      );
    }
    res.json({ pinned: req.body?.pinned !== false });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Liga a conversa a um contato já cadastrado (usado pelo cadastro rápido do cabeçalho do chat).
router.put('/chats/:id/contact', async (req, res) => {
  const chatId = Number(req.params.id);
  const contactId = Number(req.body?.contactId);
  if (!Number.isFinite(chatId) || !Number.isFinite(contactId)) {
    return res.status(400).json({ message: 'ID inválido' });
  }
  try {
    const [contacts] = await pool.query('SELECT id, nome FROM contacts WHERE id = ? AND user_id = ?', [
      contactId,
      req.userId,
    ]);
    if (!contacts[0]) return res.status(404).json({ message: 'Contato não encontrado' });
    await pool.query('UPDATE whatsapp_chats SET contact_id = ?, updated_at = NOW() WHERE id = ? AND user_id = ?', [
      contactId,
      chatId,
      req.userId,
    ]);
    res.json({ contatoId: String(contactId), nome: normalizeRow(contacts[0]).nome });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/chats/:id/messages', async (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });

  // Só grava quando há algo a zerar: esta rota é consultada a cada poucos segundos com a conversa aberta.
  await pool.query('UPDATE whatsapp_chats SET unread = 0 WHERE id = ? AND user_id = ? AND unread <> 0', [chatId, req.userId]);

  let messages = await listMessages(req.userId, chatId);
  if (!messages.some((m) => m.kind === 'message')) {
    try {
      messages = await loadMessagesFromProvider(req.userId, chatId);
    } catch {
      /* histórico remoto indisponível */
    }
  }

  const messagingWindow = await getChatMessagingWindow(req.userId, chatId);
  res.json({ messages, messagingWindow });
});

// Nota interna: aparece só para a equipe, nunca é enviada ao cliente.
router.post('/chats/:id/notes', async (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });
  try {
    await addChatNote(req.userId, chatId, req.authUserId, req.body?.text);
    res.status(201).json({ messages: await listMessages(req.userId, chatId) });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/chats/:id/attendance', async (req, res) => {
  const chatId = Number(req.params.id);
  const { status } = req.body ?? {};
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });
  if (status !== 'open' && status !== 'closed') {
    return res.status(400).json({ message: 'Status inválido' });
  }

  try {
    const result = await setChatAttendance(req.userId, chatId, status, req.authUserId);
    res.json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/chats/:id/messages', async (req, res) => {
  const chatId = Number(req.params.id);
  const { text, utility } = req.body ?? {};
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });
  if (!text?.trim()) return res.status(400).json({ message: 'Mensagem é obrigatória' });

  try {
    const messages = await sendChatMessage(req.userId, chatId, text.trim(), req.authUserId, {
      utility: utility === true,
    });
    res.json({ messages });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Emite um token de upload de curta duração para o navegador subir o arquivo
// direto no Vercel Blob, sem passar pelo corpo da função serverless (limite
// fixo de 4,5 MB da Vercel — ver https://vercel.com/docs/functions/limitations).
router.post('/blob-upload-token', async (req, res) => {
  try {
    const jsonResponse = await handleUpload({
      body: req.body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: Array.from(META_SUPPORTED_MIMES),
        addRandomSuffix: true,
        maximumSizeInBytes: MEDIA_BYTES_LIMITS.document,
        tokenPayload: JSON.stringify({ userId: req.userId }),
      }),
      onUploadCompleted: async () => {},
    });
    res.json(jsonResponse);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/chats/:id/media', async (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isFinite(chatId)) return res.status(400).json({ message: 'ID inválido' });

  const { blobUrl, mimeType, filename, caption } = req.body ?? {};
  if (!blobUrl || typeof blobUrl !== 'string') {
    return res.status(400).json({ message: 'Arquivo é obrigatório' });
  }

  let buffer;
  try {
    const fileRes = await fetch(blobUrl);
    if (!fileRes.ok) throw new Error(`Falha ao baixar arquivo enviado (${fileRes.status})`);
    buffer = Buffer.from(await fileRes.arrayBuffer());
  } catch (err) {
    return res.status(400).json({ message: err.message || 'Não foi possível ler o arquivo enviado' });
  }

  if (!buffer.length) return res.status(400).json({ message: 'Arquivo vazio' });
  const limit = maxMediaBytesFor(mimeType);
  if (buffer.length > limit) {
    return res.status(400).json({ message: `Arquivo muito grande (máx. ${Math.floor(limit / 1024 / 1024)} MB)` });
  }

  try {
    const messages = await sendChatMedia(req.userId, chatId, {
      buffer,
      mimeType: mimeType || 'application/octet-stream',
      filename: filename || 'arquivo',
      caption: String(caption || '').trim(),
      previewUrl: blobUrl,
      actorId: req.authUserId,
    });
    res.json({ messages });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

export default router;
