import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { installDb, startApp, signToken, userRow, authHeader, findCall } from './helpers.js';
import waRouter from '../routes/whatsapp.js';
import { processPlatformWebhook } from '../services/whatsappService.js';

const settings = (provider) => ({
  userId: 1,
  provider,
  instanceName: '555',
  apiKey: 'token',
  phone: '5541900000000',
  status: 'connected',
  webhookSecret: 's',
});

/** Envia pela rota real; a Meta é simulada e o banco também. */
async function send(t, body, { provider = 'meta', graph = { status: 200, data: { messages: [{ id: 'wamid.1' }] } } } = {}) {
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://graph.facebook.com')) return realFetch(url, options);
    sent.push(JSON.parse(options.body));
    return new Response(JSON.stringify(graph.data), { status: graph.status });
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  installDb((sql) => {
    if (/FROM users/.test(sql)) return [userRow({ id: 1, role: 'admin', account_id: 1 })];
    if (/SELECT assigned_to AS assignedTo FROM whatsapp_chats/.test(sql)) return [{ assignedTo: null }];
    if (/FROM whatsapp_settings WHERE user_id/.test(sql)) return [settings(provider)];
    if (/SELECT remote_jid AS remoteJid FROM whatsapp_chats/.test(sql)) {
      return [{ remoteJid: '5541988887777@s.whatsapp.net' }];
    }
    return undefined;
  });
  const app = await startApp({ '/wa': waRouter });
  try {
    const res = await fetch(`${app.url}/wa/chats/3/messages`, {
      method: 'POST',
      headers: authHeader(signToken({ id: 1, role: 'admin' })),
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), sent };
  } finally {
    await app.close();
  }
}

test('envio de utilidade leva a categoria para a Meta', async (t) => {
  const { status, sent } = await send(t, { text: 'Pedido confirmado', utility: true });
  assert.equal(status, 200);
  assert.equal(sent[0].category, 'utility');
  assert.deepEqual(sent[0].text, { body: 'Pedido confirmado' });
});

test('envio comum não leva categoria', async (t) => {
  const { sent } = await send(t, { text: 'oi' });
  assert.equal(sent.length, 1);
  assert.equal('category' in sent[0], false);
});

test('conta sem Direct Send: erro claro e nada é gravado', async (t) => {
  const graph = {
    status: 400,
    data: {
      error: {
        code: 100,
        message: '(#100) Invalid parameter',
        error_data: { details: "Category 'utility' requires Direct Send, which isn't enabled for this account." },
      },
    },
  };
  const { status, body } = await send(t, { text: 'x', utility: true }, { graph });
  assert.equal(status, 400);
  assert.match(body.message, /ainda não liberou o Direct Send/);
  assert.equal(findCall(/^INSERT INTO whatsapp_messages/), undefined);
});

test('utilidade é recusada sem a API oficial e acima de 1024 caracteres', async (t) => {
  const other = await send(t, { text: 'x', utility: true }, { provider: 'evolution' });
  assert.equal(other.status, 400);
  assert.equal(other.sent.length, 0);

  const long = await send(t, { text: 'x'.repeat(1025), utility: true });
  assert.equal(long.status, 400);
  assert.equal(long.sent.length, 0);
});

test('aviso de categoria da Meta acha a conta pelo id da WABA, sem número no evento', async (t) => {
  const previous = process.env.META_APP_SECRET;
  process.env.META_APP_SECRET = 'segredo';
  t.after(() => {
    if (previous === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = previous;
  });
  installDb((sql) => {
    if (/AND waba_id = \?/.test(sql)) return [{ userId: 1, webhookSecret: 's' }];
    if (/FROM whatsapp_settings WHERE user_id/.test(sql)) return [settings('meta')];
    return undefined;
  });
  const raw = {
    object: 'whatsapp_business_account',
    entry: [{ id: '900', changes: [{ field: 'template_correct_category_detection', value: { correct_category: 'MARKETING' } }] }],
  };
  const signature = `sha256=${crypto.createHmac('sha256', 'segredo').update(JSON.stringify(raw)).digest('hex')}`;
  await processPlatformWebhook(raw, { rawBody: JSON.stringify(raw), signature });

  assert.deepEqual(findCall(/AND waba_id = \?/).params, ['900']);
  assert.ok(findCall(/^INSERT INTO whatsapp_webhook_logs/));
});
