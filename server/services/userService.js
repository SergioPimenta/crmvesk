import pool from '../db.js';
import { AccountError, resolveProfile, roleForProfile } from './accountService.js';

const stageMap = {
  prospeccao: { titulo: 'Prospecção', cor: '#7a7880', pos: 0 },
  qualificacao: { titulo: 'Qualificação', cor: '#378add', pos: 1 },
  proposta: { titulo: 'Proposta', cor: '#ef9f27', pos: 2 },
  negociacao: { titulo: 'Negociação', cor: '#4ab3b8', pos: 3 },
  fechado: { titulo: 'Fechado', cor: '#4caf82', pos: 4 },
};

export async function ensureDefaultPipelineForUser(userId) {
  const [existing] = await pool.query('SELECT id FROM pipelines WHERE user_id = ? LIMIT 1', [userId]);
  let pipelineId = existing[0]?.id;

  if (!pipelineId) {
    const [ins] = await pool.query('INSERT INTO pipelines (user_id, nome, is_default) VALUES (?, ?, TRUE)', [
      userId,
      'Funil padrão',
    ]);
    pipelineId = ins.insertId;
  }

  const [stageCount] = await pool.query(
    'SELECT COUNT(*)::int AS c FROM pipeline_stages WHERE user_id = ? AND pipeline_id = ?',
    [userId, pipelineId]
  );

  if (Number(stageCount[0]?.c) === 0) {
    for (const [key, meta] of Object.entries(stageMap)) {
      await pool.query(
        'INSERT INTO pipeline_stages (user_id, pipeline_id, stage_key, titulo, cor, pos) VALUES (?, ?, ?, ?, ?, ?)',
        [userId, pipelineId, key, meta.titulo, meta.cor, meta.pos]
      );
    }
  }

  return pipelineId;
}

export async function listTeamMembers(accountId) {
  const [rows] = await pool.query(
    `SELECT id, name FROM users WHERE (id = ? OR account_id = ?) AND active = TRUE ORDER BY name ASC`,
    [accountId, accountId]
  );
  return rows;
}

const mapMember = (r) => ({
  id: Number(r.id),
  name: r.name,
  email: r.email,
  role: r.role || 'user',
  active: r.active !== false,
  isOwner: r.account_id == null,
  profileId: r.profile_id == null ? null : Number(r.profile_id),
  profileName: r.profile_name || (r.role === 'admin' ? 'Administrador' : 'Vendedor'),
  createdAt: r.created_at,
  lastLoginAt: r.last_login_at || null,
});

const MEMBER_SQL = `SELECT u.id, u.name, u.email, u.role, u.active, u.account_id, u.profile_id, u.created_at, u.last_login_at,
         p.name AS profile_name
  FROM users u LEFT JOIN access_profiles p ON p.id = u.profile_id`;

export async function listUsers(accountId) {
  const [rows] = await pool.query(
    `${MEMBER_SQL}
     WHERE u.id = ? OR u.account_id = ?
     ORDER BY CASE WHEN u.account_id IS NULL THEN 0 ELSE 1 END, u.active DESC, u.name ASC, u.id ASC`,
    [accountId, accountId]
  );
  return rows.map(mapMember);
}

async function getMember(accountId, id) {
  const userId = Number(id);
  if (!Number.isInteger(userId)) throw new AccountError('Usuário inválido');
  const [rows] = await pool.query(`${MEMBER_SQL} WHERE u.id = ? AND (u.id = ? OR u.account_id = ?)`, [
    userId,
    accountId,
    accountId,
  ]);
  if (!rows.length) throw new AccountError('Usuário não encontrado', 404);
  return mapMember(rows[0]);
}

/** Admin altera nome e/ou perfil de acesso de alguém da equipe. O dono da conta é sempre Administrador. */
export async function updateMember(accountId, id, { name, profileId }) {
  const member = await getMember(accountId, id);
  const fields = [];
  const params = [];

  if (name !== undefined) {
    const cleanName = String(name ?? '').trim().slice(0, 100);
    if (!cleanName) throw new AccountError('Informe o nome');
    fields.push('name = ?');
    params.push(cleanName);
  }

  if (profileId !== undefined && Number(profileId) !== member.profileId) {
    if (member.isOwner) throw new AccountError('O dono da conta é sempre Administrador', 403);
    const profile = await resolveProfile(accountId, profileId);
    fields.push('profile_id = ?', 'role = ?');
    params.push(profile.id, roleForProfile(profile));
  }

  if (fields.length) {
    await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, [...params, member.id]);
  }
  return getMember(accountId, member.id);
}

export async function setUserActive(accountId, id, active, actorId) {
  if (typeof active !== 'boolean') throw new AccountError('Status inválido');
  const member = await getMember(accountId, id);
  if (!active && member.id === Number(actorId)) throw new AccountError('Você não pode desativar o seu próprio acesso');
  if (!active && member.isOwner) throw new AccountError('O dono da conta não pode ser desativado', 403);
  await pool.query('UPDATE users SET active = ? WHERE id = ?', [active, member.id]);
  return getMember(accountId, member.id);
}

// Registros que passam para outra pessoa quando alguém sai da equipe (sem isso ficam "sem responsável").
const OWNED_COLUMNS = [
  ['contacts', 'created_by'],
  ['companies', 'created_by'],
  ['deals', 'created_by'],
  ['activities', 'created_by'],
  ['activities', 'assigned_to'],
  ['emails', 'created_by'],
  ['proposals', 'created_by'],
  ['whatsapp_chats', 'assigned_to'],
];

/**
 * Remove alguém da equipe. Nada do CRM é apagado: contatos, negócios, atividades, propostas e conversas
 * vão para transferTo ou ficam sem responsável (visíveis a quem vê os dados de toda a equipe).
 */
export async function deleteUser(accountId, id, actorId, { transferTo = null } = {}) {
  const member = await getMember(accountId, id);
  if (member.id === Number(actorId)) throw new AccountError('Você não pode remover a si mesmo');
  if (member.isOwner) throw new AccountError('O dono da conta não pode ser removido', 403);

  if (transferTo !== null && transferTo !== undefined && transferTo !== '') {
    const target = await getMember(accountId, transferTo);
    if (target.id === member.id) throw new AccountError('Escolha outra pessoa para receber os registros');
    if (!target.active) throw new AccountError('Escolha uma pessoa com acesso ativo para receber os registros');
    for (const [table, column] of OWNED_COLUMNS) {
      await pool.query(`UPDATE ${table} SET ${column} = ? WHERE user_id = ? AND ${column} = ?`, [
        target.id,
        accountId,
        member.id,
      ]);
    }
  }

  await pool.query('DELETE FROM users WHERE id = ? AND account_id = ?', [member.id, accountId]);
}
