import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { installDb, startApp, signToken, userRow, authHeader, findCall, findCalls } from './helpers.js';
import { can, verifyToken } from '../middleware/auth.js';
import crmRouter from '../routes/crm.js';
import usersRouter from '../routes/users.js';
import whatsappRouter from '../routes/whatsapp.js';
import { effectivePermissions } from '../services/accountService.js';
import { ALL_PERMISSIONS, MEMBER_PERMISSIONS, sanitizePermissions } from '../utils/permissions.js';

// Usuário #7 do workspace 1 com um perfil (#20) cujas permissões vêm do banco.
function db(user, profilePermissions, extra = () => undefined) {
  installDb((sql, params) => {
    if (/^SELECT permissions FROM access_profiles WHERE id = \?/.test(sql)) {
      return profilePermissions === null ? [] : [{ permissions: profilePermissions }];
    }
    if (/^SELECT id, email, role, active, account_id/.test(sql)) return [user];
    return extra(sql, params);
  });
}

async function call(mounts, method, path, token, body) {
  const app = await startApp(mounts);
  try {
    const res = await fetch(`${app.url}${path}`, {
      method,
      headers: authHeader(token),
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } finally {
    await app.close();
  }
}

const probe = express.Router();
probe.get('/perms', verifyToken, (req, res) =>
  res.json({ owner: req.isOwner, perms: [...req.perms], viewAll: can(req, 'crm.view_all') })
);

test('catálogo: só chaves conhecidas, sem repetição, na ordem do catálogo', () => {
  assert.deepEqual(sanitizePermissions(['team.manage', 'xpto', 'crm.view_all', 'team.manage']), [
    'crm.view_all',
    'team.manage',
  ]);
});

test('dono da conta tem acesso total mesmo com perfil restrito; sem perfil vale o papel antigo', () => {
  assert.deepEqual(effectivePermissions({ isOwner: true, role: 'user', profilePermissions: [], hasProfile: true }), ALL_PERMISSIONS);
  assert.deepEqual(effectivePermissions({ isOwner: false, role: 'admin', hasProfile: false }), ALL_PERMISSIONS);
  assert.deepEqual(effectivePermissions({ isOwner: false, role: 'user', hasProfile: false }), MEMBER_PERMISSIONS);
});

test('permissões do perfil vêm do banco a cada requisição (não do token)', async () => {
  db(userRow({ profile_id: 20 }), ['crm.view_all', 'whatsapp.access']);
  const { body } = await call({ '/t': probe }, 'GET', '/t/perms', signToken({ role: 'admin' }));
  assert.deepEqual(body, { owner: false, perms: ['crm.view_all', 'whatsapp.access'], viewAll: true });
});

test('perfil com "ver toda a equipe" lista contatos de todos; sem ele, só os próprios', async () => {
  db(userRow({ profile_id: 20 }), ['crm.view_all']);
  await call({ '/crm': crmRouter }, 'GET', '/crm/contacts?page=1', signToken());
  assert.ok(!/created_by = \?/.test(findCall(/FROM contacts c/).sql));

  db(userRow({ profile_id: 20 }), ['crm.delete']);
  await call({ '/crm': crmRouter }, 'GET', '/crm/contacts?page=1', signToken());
  assert.ok(/created_by = \?/.test(findCall(/FROM contacts c/).sql));
});

test('sem "Excluir contatos e negócios" a exclusão é recusada antes de tocar no banco', async () => {
  db(userRow({ profile_id: 20 }), ['whatsapp.access']);
  const res = await call({ '/crm': crmRouter }, 'DELETE', '/crm/contacts/10', signToken());
  assert.equal(res.status, 403);
  assert.equal(findCalls(/contacts/).length, 0);
});

test('sem "Configurar funis" não cria funil; sem "Importar" não importa', async () => {
  db(userRow({ profile_id: 20 }), ['crm.delete']);
  assert.equal((await call({ '/crm': crmRouter }, 'POST', '/crm/pipelines', signToken(), { nome: 'X' })).status, 403);
  assert.equal(
    (await call({ '/crm': crmRouter }, 'POST', '/crm/contacts/import-sheet', signToken(), { rows: [] })).status,
    403
  );
});

test('sem acesso ao WhatsApp: conversas recusadas e contador de não lidas zerado', async () => {
  db(userRow({ profile_id: 20 }), ['crm.view_all']);
  const chats = await call({ '/wa': whatsappRouter }, 'GET', '/wa/chats', signToken());
  assert.equal(chats.status, 403);
  const unread = await call({ '/wa': whatsappRouter }, 'GET', '/wa/unread-count', signToken());
  assert.deepEqual(unread.body, { count: 0 });
});

test('quem só configura o WhatsApp acessa a configuração sem ver conversas', async () => {
  db(userRow({ profile_id: 20 }), ['whatsapp.manage'], (sql) => (/whatsapp_settings/.test(sql) ? [] : undefined));
  const res = await call({ '/wa': whatsappRouter }, 'GET', '/wa/config', signToken());
  assert.notEqual(res.status, 403);
});

test('disparo em massa exige a permissão de disparos', async () => {
  db(userRow({ profile_id: 20 }), ['whatsapp.access']);
  const res = await call({ '/wa': whatsappRouter }, 'POST', '/wa/bulk-send', signToken(), { phones: ['1'] });
  assert.equal(res.status, 403);
});

test('trocar a senha derruba tokens emitidos antes da troca', async () => {
  const changedAt = new Date(Date.now() - 60_000);
  db(userRow({ password_changed_at: changedAt }), null);
  const before = jwt.sign(
    { id: 7, accountId: 1, iat: Math.floor(changedAt.getTime() / 1000) - 600 },
    process.env.JWT_SECRET
  );
  assert.equal((await call({ '/t': probe }, 'GET', '/t/perms', before)).status, 401);
  assert.equal((await call({ '/t': probe }, 'GET', '/t/perms', signToken())).status, 200);
});

// Equipe: dono e a própria pessoa não podem ser removidos/desativados; registros podem ser transferidos.
function teamDb(members) {
  db(userRow({ id: 1, role: 'admin', account_id: null }), null, (sql, params) => {
    if (/FROM users u LEFT JOIN access_profiles p ON p.id = u.profile_id WHERE u.id = \?/.test(sql)) {
      const m = members.find((x) => x.id === Number(params[0]));
      return m ? [m] : [];
    }
    return undefined;
  });
}
const member = (id, extra = {}) => ({ id, name: `U${id}`, email: `u${id}@t.com`, role: 'user', active: true, account_id: 1, ...extra });
const OWNER_TOKEN = () => signToken({ id: 1, role: 'admin' });

test('o dono da conta não pode ser removido, desativado nem perder o perfil de Administrador', async () => {
  // Quem age é um admin (#2) que não é o dono.
  const admin2 = member(2, { role: 'admin' });
  installDb((sql, params) => {
    if (/^SELECT permissions FROM access_profiles WHERE id = \?/.test(sql)) return [];
    if (/^SELECT id, email, role, active, account_id/.test(sql)) return [admin2];
    if (/WHERE u.id = \? AND/.test(sql)) return Number(params[0]) === 1 ? [member(1, { account_id: null, role: 'admin' })] : [admin2];
    return undefined;
  });
  const token = signToken({ id: 2, role: 'admin' });
  const mounts = { '/u': usersRouter };
  assert.equal((await call(mounts, 'DELETE', '/u/1', token)).status, 403);
  assert.equal((await call(mounts, 'PATCH', '/u/1/active', token, { active: false })).status, 403);
  assert.equal((await call(mounts, 'PUT', '/u/1', token, { profileId: 99 })).status, 403);
  assert.equal(findCalls(/^(DELETE FROM users|UPDATE users)/).length, 0);
});

test('remover alguém transfere contatos, negócios e conversas para quem foi escolhido; nada é apagado do CRM', async () => {
  teamDb([member(7), member(8)]);
  const res = await call({ '/u': usersRouter }, 'DELETE', '/u/7', OWNER_TOKEN(), { transferTo: 8 });
  assert.equal(res.status, 204);
  const moves = findCalls(/^UPDATE (contacts|companies|deals|activities|emails|proposals|whatsapp_chats) SET/);
  assert.equal(moves.length, 8);
  for (const m of moves) assert.deepEqual(m.params, [8, 1, 7]);
  assert.equal(findCalls(/^DELETE FROM (contacts|deals|whatsapp_chats|whatsapp_messages)/).length, 0);
  assert.ok(findCall(/^DELETE FROM users WHERE id = \? AND account_id = \?/));
});

test('não dá para transferir os registros para alguém desativado', async () => {
  teamDb([member(7), member(8, { active: false })]);
  const res = await call({ '/u': usersRouter }, 'DELETE', '/u/7', OWNER_TOKEN(), { transferTo: 8 });
  assert.equal(res.status, 400);
  assert.equal(findCalls(/^DELETE FROM users/).length, 0);
});
