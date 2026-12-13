import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { installDb, startApp, signToken, userRow, authHeader, findCall, findCalls, calls } from './helpers.js';
import waRouter from '../routes/whatsapp.js';
import { processWebhook } from '../services/whatsappService.js';

const APP = { META_APP_ID: '111', META_APP_SECRET: 'segredo-do-app', META_ES_CONFIG_ID: '222', META_WEBHOOK_VERIFY_TOKEN: 'conferir' };

function withPlatformEnv(t, extra = {}) {
  const env = { ...APP, ...extra };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

/** Simula a Graph API; o resto (o próprio servidor de teste) segue pelo fetch real. */
function mockGraph(t, handler) {
  const real = globalThis.fetch;
  const graph = [];
  globalThis.fetch = async (url, options = {}) => {
    if (!String(url).startsWith('https://graph.facebook.com/')) return real(url, options);
    const path = String(url).replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+/, '');
    const entry = { method: options.method || 'GET', path, body: options.body ? JSON.parse(options.body) : null, dbCalls: calls.length };
    graph.push(entry);
    const data = handler(entry) ?? { success: true };
    return new Response(JSON.stringify(data), { status: data.error ? 400 : 200 });
  };
  t.after(() => {
    globalThis.fetch = real;
  });
  return graph;
}

const graphForSignup = ({ onPhone = true } = {}) => (req) => {
  if (req.path.startsWith('/oauth/access_token')) return { access_token: 'token-do-cliente' };
  if (req.path.startsWith('/900/phone_numbers')) {
    return { data: [{ id: '555', display_phone_number: '+55 41 99000-0000', verified_name: 'Loja Teste', is_on_biz_app: onPhone }] };
  }
  if (req.path.endsWith('/smb_app_data')) return { request_id: `pedido-${req.body.sync_type}` };
  return { success: true };
};

async function request(method, path, { body, headers, db = () => undefined } = {}) {
  installDb((sql, params) => {
    if (/FROM users/.test(sql)) return [userRow({ id: 1, role: 'admin', account_id: 1 })];
    return db(sql, params);
  });
  const app = await startApp({ '/wa': waRouter });
  try {
    const res = await fetch(`${app.url}/wa${path}`, {
      method,
      headers: headers ?? authHeader(signToken({ id: 1, role: 'admin' })),
      body,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* resposta em texto */
    }
    return { status: res.status, body: json, text };
  } finally {
    await app.close();
  }
}

const connectBody = JSON.stringify({ code: 'abc', wabaId: '900', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' });

test('configuração do botão: sem o app da Meta fica indisponível e nunca devolve o segredo', async (t) => {
  const off = await request('GET', '/embedded/config');
  assert.deepEqual(off.body, { available: false });

  withPlatformEnv(t);
  const on = await request('GET', '/embedded/config');
  assert.equal(on.body.available, true);
  assert.equal(on.body.appId, '111');
  assert.equal(on.body.configId, '222');
  assert.ok(!on.text.includes(APP.META_APP_SECRET));
});

test('conectar pelo botão grava antes de inscrever o webhook e pede contatos e histórico', async (t) => {
  withPlatformEnv(t);
  const graph = mockGraph(t, graphForSignup());
  const res = await request('POST', '/embedded/connect', { body: connectBody });

  assert.equal(res.status, 200);
  assert.equal(res.body.coexistence, true);
  assert.equal(res.body.phone, '5541990000000');
  assert.deepEqual(res.body.warnings, []);

  const insert = calls.findIndex((c) => /INSERT INTO whatsapp_settings/.test(c.sql));
  const subscribe = graph.find((g) => g.path === '/900/subscribed_apps');
  assert.ok(insert >= 0 && insert < subscribe.dbCalls, 'o segredo do webhook precisa estar gravado antes');
  assert.match(subscribe.body.override_callback_uri, /\/api\/whatsapp\/webhook\/1\/[0-9a-f]{48}$/);
  assert.ok(subscribe.body.override_callback_uri.endsWith(subscribe.body.verify_token));

  assert.deepEqual(
    graph.filter((g) => g.path.endsWith('/smb_app_data')).map((g) => g.body.sync_type),
    ['smb_app_state_sync', 'history']
  );
  assert.ok(!graph.some((g) => g.path.endsWith('/register')), 'número do celular não é registrado de novo');
});

test('número só na API é registrado com PIN, sem pedir histórico', async (t) => {
  withPlatformEnv(t);
  const graph = mockGraph(t, graphForSignup({ onPhone: false }));
  const res = await request('POST', '/embedded/connect', {
    body: JSON.stringify({ code: 'abc', wabaId: '900', phoneNumberId: '555', event: 'FINISH' }),
  });

  assert.equal(res.body.coexistence, false);
  assert.match(res.body.pin, /^\d{6}$/);
  assert.ok(graph.some((g) => g.path === '/555/register'));
  assert.ok(!graph.some((g) => g.path.endsWith('/smb_app_data')));
});

test('sem a Meta afirmar que o número está fora do app, ele não é registrado', async (t) => {
  withPlatformEnv(t);
  const base = graphForSignup();
  const graph = mockGraph(t, (req) =>
    req.path.startsWith('/900/phone_numbers')
      ? { data: [{ id: '555', display_phone_number: '+55 41 99000-0000' }] }
      : base(req)
  );
  const res = await request('POST', '/embedded/connect', {
    body: JSON.stringify({ code: 'abc', wabaId: '900', phoneNumberId: '555', event: 'FINISH' }),
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.pin, undefined);
  assert.equal(res.body.warnings.length, 1);
  assert.match(res.body.warnings[0], /não foi registrado/);
  assert.ok(!graph.some((g) => g.path.endsWith('/register')));
});

test('quem tem configuração manual não é sobrescrito pelo botão', async (t) => {
  withPlatformEnv(t);
  const graph = mockGraph(t, graphForSignup());
  const res = await request('POST', '/embedded/connect', {
    body: connectBody,
    db: (sql) =>
      /FROM whatsapp_settings WHERE user_id/.test(sql)
        ? [{ provider: 'meta', connectionMethod: 'manual', instanceName: '1', apiKey: 'x' }]
        : undefined,
  });

  assert.equal(res.status, 409);
  assert.equal(graph.length, 0);
  assert.equal(findCall(/INSERT INTO whatsapp_settings/), undefined);
});

test('número já ligado a outra conta do CRM é recusado', async (t) => {
  withPlatformEnv(t);
  mockGraph(t, graphForSignup());
  const res = await request('POST', '/embedded/connect', {
    body: connectBody,
    db: (sql) => (/instance_name = \? AND user_id <> \?/.test(sql) ? [{ user_id: 2 }] : undefined),
  });

  assert.equal(res.status, 409);
  assert.equal(findCall(/INSERT INTO whatsapp_settings/), undefined);
});

test('se a Meta recusar o webhook, a conexão nova não fica pela metade', async (t) => {
  withPlatformEnv(t);
  const base = graphForSignup();
  mockGraph(t, (req) => (req.path === '/900/subscribed_apps' ? { error: { message: 'URL inválida' } } : base(req)));
  const res = await request('POST', '/embedded/connect', { body: connectBody });

  assert.equal(res.status, 400);
  assert.match(res.body.message, /URL inválida/);
  assert.ok(findCall(/DELETE FROM whatsapp_settings/));
});

const sign = (raw, secret = APP.META_APP_SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;

test('webhook do app: verificação, assinatura obrigatória e desconexão pelo celular', async (t) => {
  withPlatformEnv(t);
  const ok = await request('GET', '/webhook/meta?hub.mode=subscribe&hub.verify_token=conferir&hub.challenge=42', { headers: {} });
  assert.equal(ok.text, '42');
  const wrong = await request('GET', '/webhook/meta?hub.mode=subscribe&hub.verify_token=x&hub.challenge=42', { headers: {} });
  assert.equal(wrong.status, 403);

  const raw = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '900', changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: '900' } } }] }],
  });
  const unsigned = await request('POST', '/webhook/meta', { body: raw, headers: { 'Content-Type': 'application/json' } });
  assert.equal(unsigned.status, 401);
  assert.equal(findCall(/UPDATE whatsapp_settings SET status/), undefined);

  const signed = await request('POST', '/webhook/meta', {
    body: raw,
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign(raw) },
  });
  assert.equal(signed.status, 200);
  const update = findCall(/UPDATE whatsapp_settings SET status/);
  assert.match(update.sql, /connection_method = 'embedded'/);
  assert.deepEqual(update.params, ['offboarded', '900']);
});

test('depois de removido pelo celular, o status não volta a "conectado" sozinho', async (t) => {
  withPlatformEnv(t);
  const graph = mockGraph(t, () => ({ display_phone_number: '5541990000000' }));
  const res = await request('GET', '/status', {
    db: (sql) =>
      /FROM whatsapp_settings WHERE user_id/.test(sql)
        ? [{ ...coexistenceSettings, status: 'offboarded' }]
        : undefined,
  });

  assert.equal(res.body.status, 'disconnected');
  assert.equal(graph.length, 0);
});

const coexistenceSettings = {
  provider: 'meta',
  connectionMethod: 'embedded',
  coexistence: true,
  webhookSecret: 's',
  apiKey: 'token-do-cliente',
  instanceName: '555',
  appSecret: '',
};

async function webhook(value, field, db = () => undefined) {
  installDb((sql, params) => {
    if (/FROM whatsapp_settings WHERE user_id/.test(sql)) return [coexistenceSettings];
    return db(sql, params);
  });
  const payload = { object: 'whatsapp_business_account', entry: [{ id: '900', changes: [{ field, value }] }] };
  const rawBody = JSON.stringify(payload);
  await processWebhook(1, 's', payload, { rawBody, signature: sign(rawBody), rawBodyTrusted: true });
}

const unix = (msAgo) => String(Math.floor((Date.now() - msAgo) / 1000));
const DAY = 24 * 60 * 60_000;

test('histórico entra finalizado, sem não lidas, sem aviso e sem mensagem automática', async (t) => {
  withPlatformEnv(t);
  await webhook(
    {
      metadata: { display_phone_number: '5541990000000', phone_number_id: '555' },
      history: [
        {
          metadata: { phase: 1, chunk_order: 1, progress: 50 },
          threads: [
            {
              id: '5541988887777',
              messages: [
                { from: '5541988887777', id: 'm1', timestamp: unix(40 * DAY), type: 'text', text: { body: 'oi' } },
                { from: '5541990000000', id: 'm2', timestamp: unix(39 * DAY), type: 'text', text: { body: 'olá' }, history_context: { status: 'READ' } },
              ],
            },
          ],
        },
      ],
    },
    'history',
    (sql) => (/INSERT INTO whatsapp_chats/.test(sql) ? [{ id: 30 }] : undefined)
  );

  const chat = findCall(/INSERT INTO whatsapp_chats/);
  assert.equal(chat.params.at(-1), 'closed');
  assert.match(chat.sql, /VALUES \(\?, \?, \?, \?, \?, \?, 0, \?\)/);

  const insert = findCall(/INSERT INTO whatsapp_messages/);
  assert.equal(insert.params.length, 14);
  assert.deepEqual([insert.params[4], insert.params[11], insert.params[13]], [false, true, 'read']);

  assert.equal(findCall(/automation_settings|push_subscriptions/), undefined);
  assert.equal(findCall(/unread = unread|SET unread/), undefined);
  assert.equal(findCall(/INSERT INTO contacts/), undefined);
  assert.ok(!JSON.stringify(findCall(/whatsapp_webhook_logs/).params).includes('olá'), 'o log não copia a conversa');
});

test('histórico não muda status, dono nem nome de conversa que já existe, e não duplica mensagem', async (t) => {
  withPlatformEnv(t);
  await webhook(
    {
      metadata: { display_phone_number: '5541990000000' },
      history: [
        {
          threads: [
            {
              id: '5541988887777',
              messages: [
                { from: '5541988887777', id: 'm1', timestamp: unix(DAY * 3), type: 'text', text: { body: 'já gravada' } },
                { from: '5541988887777', id: 'm9', timestamp: unix(DAY * 2), type: 'text', text: { body: 'nova' } },
              ],
            },
          ],
        },
      ],
    },
    'history',
    (sql) => {
      if (/^SELECT id, remote_jid/.test(sql)) return [{ id: 8, remoteJid: '5541988887777@s.whatsapp.net' }];
      if (/SELECT wa_message_id/.test(sql)) return [{ waMessageId: 'm1', body: 'já gravada' }];
      return undefined;
    }
  );

  assert.equal(findCall(/INSERT INTO whatsapp_chats/), undefined);
  const update = findCall(/UPDATE whatsapp_chats/);
  assert.match(update.sql, /SET last_message = \?, last_message_at = \? WHERE/);
  const insert = findCall(/INSERT INTO whatsapp_messages/);
  assert.deepEqual([insert.params.length, insert.params[2]], [7, 'm9']);
});

test('mensagem enviada pelo celular aparece na conversa como nossa, sem contar não lida', async (t) => {
  withPlatformEnv(t);
  await webhook(
    { message_echoes: [{ from: '5541990000000', to: '5541988887777', id: 'e1', timestamp: unix(1000), type: 'text', text: { body: 'respondi pelo celular' } }] },
    'smb_message_echoes',
    (sql) => (/INSERT INTO whatsapp_chats/.test(sql) ? [{ id: 31 }] : undefined)
  );

  const insert = findCall(/INSERT INTO whatsapp_messages/);
  assert.equal(insert.params[3], 'respondi pelo celular');
  assert.equal(insert.params[4], true);
  assert.equal(findCall(/INSERT INTO whatsapp_chats/).params.at(-1), 0);
  assert.equal(findCall(/push_subscriptions/), undefined);
});

test('agenda do celular só dá nome a conversas; não cria contatos no CRM', async (t) => {
  withPlatformEnv(t);
  await webhook(
    { state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Maria Silva', phone_number: '5541988887777' } }] },
    'smb_app_state_sync'
  );

  assert.ok(findCall(/INSERT INTO whatsapp_phone_contacts/));
  assert.match(findCall(/UPDATE whatsapp_chats SET name/).sql, /COALESCE\(name, ''\) IN/);
  assert.equal(findCalls(/INSERT INTO contacts/).length, 0);
});
