// Empresa (workspace), perfis de acesso e dados da sessão. O workspace é identificado pelo id do usuário dono
// (users.account_id IS NULL); membros apontam para ele em users.account_id.
import pool from '../db.js';
import {
  ALL_PERMISSIONS,
  DEFAULT_PROFILES,
  fallbackPermissions,
  parsePermissions,
  sanitizePermissions,
} from '../utils/permissions.js';
import { ensureDefaultPipelineForUser } from './userService.js';

export class AccountError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const MAX_PROFILES = 30;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

/** Dono do workspace tem sempre acesso total (ninguém consegue trancá-lo para fora da própria conta). */
export function effectivePermissions({ isOwner, role, profilePermissions, hasProfile }) {
  if (isOwner) return [...ALL_PERMISSIONS];
  if (hasProfile) return parsePermissions(profilePermissions);
  return fallbackPermissions(role);
}

const mapProfile = (r) => ({
  id: Number(r.id),
  name: r.name,
  description: r.description || '',
  permissions: parsePermissions(r.permissions),
  systemKey: r.system_key || null,
  locked: r.system_key === 'admin',
  members: Number(r.members || 0),
  pendingInvites: Number(r.pending_invites || 0),
});

/**
 * Prepara um workspace: nome da empresa, perfis padrão (só na primeira vez — perfis excluídos pelo cliente não
 * voltam), perfil de quem ainda não tem um e o funil padrão. Idempotente: roda no cadastro e na migração.
 */
export async function ensureAccountSetup(accountId, { workspaceName } = {}) {
  const [ownerRows] = await pool.query('SELECT name FROM users WHERE id = ?', [accountId]);
  if (!ownerRows.length) return;

  const name = clean(workspaceName, 120) || clean(ownerRows[0].name, 120) || 'Minha empresa';
  await pool.query('INSERT INTO workspaces (account_id, name) VALUES (?, ?) ON CONFLICT (account_id) DO NOTHING', [
    accountId,
    name,
  ]);

  const [existing] = await pool.query('SELECT id, system_key FROM access_profiles WHERE account_id = ?', [accountId]);
  const seeds = existing.length === 0 ? DEFAULT_PROFILES : DEFAULT_PROFILES.filter((p) => p.systemKey === 'admin');
  const has = new Set(existing.map((r) => r.system_key).filter(Boolean));
  for (const p of seeds) {
    if (has.has(p.systemKey)) continue;
    await pool.query(
      `INSERT INTO access_profiles (account_id, name, description, permissions, system_key)
       VALUES (?, ?, ?, ?::jsonb, ?) ON CONFLICT DO NOTHING`,
      [accountId, p.name, p.description, JSON.stringify(p.permissions), p.systemKey]
    );
  }

  const [profiles] = await pool.query(
    'SELECT id, system_key FROM access_profiles WHERE account_id = ? AND system_key IN (?, ?)',
    [accountId, 'admin', 'member']
  );
  const adminId = profiles.find((p) => p.system_key === 'admin')?.id;
  const memberId = profiles.find((p) => p.system_key === 'member')?.id;
  if (adminId) {
    await pool.query(
      `UPDATE users SET profile_id = ? WHERE profile_id IS NULL AND role = 'admin' AND (id = ? OR account_id = ?)`,
      [adminId, accountId, accountId]
    );
  }
  if (memberId) {
    await pool.query(
      `UPDATE users SET profile_id = ? WHERE profile_id IS NULL AND COALESCE(role, 'user') <> 'admin' AND (id = ? OR account_id = ?)`,
      [memberId, accountId, accountId]
    );
  }

  await ensureDefaultPipelineForUser(accountId);
}

/** Tudo o que o front precisa saber de quem está logado. */
export async function buildSessionUser(userId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.name, u.email, u.role, u.active, u.account_id, u.profile_id,
            p.name AS profile_name, p.permissions, p.system_key, w.name AS workspace_name
     FROM users u
     LEFT JOIN access_profiles p ON p.id = u.profile_id
     LEFT JOIN workspaces w ON w.account_id = COALESCE(u.account_id, u.id)
     WHERE u.id = ?`,
    [userId]
  );
  const r = rows[0];
  if (!r) return null;
  const isOwner = r.account_id == null;
  const hasProfile = r.profile_id != null;
  return {
    id: Number(r.id),
    name: r.name,
    email: r.email,
    role: r.role || 'user',
    active: r.active !== false,
    accountId: Number(r.account_id || r.id),
    accountName: r.workspace_name || '',
    isOwner,
    profileId: hasProfile ? Number(r.profile_id) : null,
    profileName: r.profile_name || (r.role === 'admin' ? 'Administrador' : 'Vendedor'),
    permissions: effectivePermissions({ isOwner, role: r.role, profilePermissions: r.permissions, hasProfile }),
  };
}

export async function getWorkspace(accountId) {
  const [rows] = await pool.query('SELECT name FROM workspaces WHERE account_id = ?', [accountId]);
  return { id: Number(accountId), name: rows[0]?.name || '' };
}

export async function renameWorkspace(accountId, name) {
  const value = clean(name, 120);
  if (!value) throw new AccountError('Informe o nome da empresa');
  await pool.query(
    `INSERT INTO workspaces (account_id, name) VALUES (?, ?)
     ON CONFLICT (account_id) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
    [accountId, value]
  );
  return { id: Number(accountId), name: value };
}

export async function listProfiles(accountId) {
  const [rows] = await pool.query(
    `SELECT p.id, p.name, p.description, p.permissions, p.system_key,
            (SELECT COUNT(*)::int FROM users u WHERE u.profile_id = p.id) AS members,
            (SELECT COUNT(*)::int FROM invites i WHERE i.profile_id = p.id AND i.status = 'pending') AS pending_invites
     FROM access_profiles p
     WHERE p.account_id = ?
     ORDER BY CASE WHEN p.system_key = 'admin' THEN 0 ELSE 1 END, p.created_at ASC, p.id ASC`,
    [accountId]
  );
  return rows.map(mapProfile);
}

/** Perfil do próprio workspace (ou o padrão de convites quando id não vem). Lança AccountError. */
export async function resolveProfile(accountId, profileId) {
  if (profileId !== undefined && profileId !== null && profileId !== '') {
    const [rows] = await pool.query(
      'SELECT id, name, permissions, system_key FROM access_profiles WHERE id = ? AND account_id = ?',
      [Number(profileId), accountId]
    );
    if (!rows.length) throw new AccountError('Perfil de acesso não encontrado', 404);
    return mapProfile(rows[0]);
  }
  const [rows] = await pool.query(
    `SELECT id, name, permissions, system_key FROM access_profiles WHERE account_id = ?
     ORDER BY CASE system_key WHEN 'member' THEN 0 WHEN 'admin' THEN 2 ELSE 1 END, id ASC LIMIT 1`,
    [accountId]
  );
  if (!rows.length) throw new AccountError('Crie um perfil de acesso antes de convidar pessoas');
  return mapProfile(rows[0]);
}

async function assertUniqueName(accountId, name, exceptId = null) {
  const [rows] = await pool.query(
    'SELECT id FROM access_profiles WHERE account_id = ? AND LOWER(name) = LOWER(?) AND id <> ?',
    [accountId, name, exceptId ?? 0]
  );
  if (rows.length) throw new AccountError('Já existe um perfil com esse nome');
}

export async function createProfile(accountId, { name, description, permissions }) {
  const n = clean(name, 60);
  if (!n) throw new AccountError('Dê um nome ao perfil');
  const [count] = await pool.query('SELECT COUNT(*)::int AS c FROM access_profiles WHERE account_id = ?', [accountId]);
  if (Number(count[0]?.c) >= MAX_PROFILES) throw new AccountError(`Limite de ${MAX_PROFILES} perfis atingido`);
  await assertUniqueName(accountId, n);
  const [, rows] = await pool.query(
    `INSERT INTO access_profiles (account_id, name, description, permissions)
     VALUES (?, ?, ?, ?::jsonb) RETURNING id, name, description, permissions, system_key`,
    [accountId, n, clean(description, 200), JSON.stringify(sanitizePermissions(permissions))]
  );
  return mapProfile(rows[0]);
}

export async function updateProfile(accountId, id, { name, description, permissions }) {
  const current = await resolveProfile(accountId, id);
  if (current.locked) throw new AccountError('O perfil Administrador tem acesso total e não pode ser alterado', 403);
  const n = clean(name, 60);
  if (!n) throw new AccountError('Dê um nome ao perfil');
  await assertUniqueName(accountId, n, current.id);
  const [, rows] = await pool.query(
    `UPDATE access_profiles SET name = ?, description = ?, permissions = ?::jsonb, updated_at = NOW()
     WHERE id = ? AND account_id = ? RETURNING id, name, description, permissions, system_key`,
    [n, clean(description, 200), JSON.stringify(sanitizePermissions(permissions)), current.id, accountId]
  );
  return mapProfile(rows[0]);
}

export async function deleteProfile(accountId, id) {
  const current = await resolveProfile(accountId, id);
  if (current.locked) throw new AccountError('O perfil Administrador não pode ser excluído', 403);
  const [usage] = await pool.query(
    `SELECT (SELECT COUNT(*)::int FROM users WHERE profile_id = ?) AS members,
            (SELECT COUNT(*)::int FROM invites WHERE profile_id = ? AND status = 'pending') AS invites`,
    [current.id, current.id]
  );
  const members = Number(usage[0]?.members || 0);
  const invites = Number(usage[0]?.invites || 0);
  if (members || invites) {
    const parts = [];
    if (members) parts.push(members === 1 ? '1 pessoa usa' : `${members} pessoas usam`);
    if (invites) parts.push(invites === 1 ? '1 convite pendente usa' : `${invites} convites pendentes usam`);
    throw new AccountError(`${parts.join(' e ')} este perfil. Troque o perfil delas antes de excluir.`, 409);
  }
  await pool.query('DELETE FROM access_profiles WHERE id = ? AND account_id = ?', [current.id, accountId]);
}

/** Perfis do sistema antigo (admin/user) continuam coerentes para o código que ainda lê users.role. */
export const roleForProfile = (profile) => (profile.systemKey === 'admin' ? 'admin' : 'user');
