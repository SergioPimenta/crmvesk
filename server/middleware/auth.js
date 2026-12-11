import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import pool from '../db.js';
import { logger } from '../utils/logger.js';
import { effectivePermissions } from '../services/accountService.js';

dotenv.config();

const USER_CACHE_TTL_MS = 15_000;
const REFRESH_AFTER_SEC = 30 * 60;

// Perfil, status e workspace vêm do banco (com cache curto por instância) e não do token: desativar ou
// rebaixar um usuário passa a valer em segundos, não só quando o token de 4 h expira.
const userCache = new Map();

export function invalidateAuthCache(userId) {
  if (userId === undefined) userCache.clear();
  else userCache.delete(Number(userId));
}

// Antes da migração dos perfis rodar, as colunas novas não existem: cai na consulta antiga para não derrubar o login.
const USER_SQL = 'SELECT id, email, role, active, account_id, profile_id, password_changed_at FROM users WHERE id = ?';
const LEGACY_USER_SQL = 'SELECT id, email, role, active, account_id FROM users WHERE id = ?';

async function loadAuthUser(id) {
  const cached = userCache.get(id);
  if (cached && cached.expires > Date.now()) return cached.user;

  let rows;
  try {
    [rows] = await pool.query(USER_SQL, [id]);
  } catch (err) {
    if (err?.code !== '42703') throw err; // 42703 = coluna inexistente
    [rows] = await pool.query(LEGACY_USER_SQL, [id]);
  }
  const row = rows[0];
  let user = null;
  if (row) {
    let profilePermissions = null;
    let hasProfile = false;
    if (row.profile_id != null) {
      const [profileRows] = await pool.query('SELECT permissions FROM access_profiles WHERE id = ?', [row.profile_id]);
      if (profileRows.length) {
        hasProfile = true;
        profilePermissions = profileRows[0].permissions;
      }
    }
    const isOwner = row.account_id == null;
    user = {
      id: Number(row.id),
      email: row.email,
      role: row.role || 'user',
      active: row.active !== false,
      accountId: Number(row.account_id || row.id),
      isOwner,
      permissions: new Set(effectivePermissions({ isOwner, role: row.role, profilePermissions, hasProfile })),
      passwordChangedAt: row.password_changed_at ? new Date(row.password_changed_at).getTime() : null,
    };
  }
  userCache.set(id, { user, expires: Date.now() + USER_CACHE_TTL_MS });
  return user;
}

export const verifyToken = async (req, res, next) => {
  const token = req.headers['authorization'];

  if (!token) {
    return res.status(403).json({ message: 'No token provided' });
  }

  // Expecting format: Bearer <token>
  const tokenParts = token.split(' ');
  if (tokenParts[0] !== 'Bearer' || !tokenParts[1]) {
    return res.status(401).json({ message: 'Unauthorized - invalid token format' });
  }

  let decoded;
  try {
    decoded = jwt.verify(tokenParts[1], process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'Unauthorized - invalid token' });
  }

  let user;
  try {
    user = await loadAuthUser(Number(decoded.id));
  } catch (err) {
    logger.error('verify_token_db_failed', { error: err });
    return res.status(503).json({ message: 'Serviço temporariamente indisponível' });
  }

  if (!user || !user.active) {
    return res.status(401).json({ message: 'Unauthorized - sessão inválida ou conta desativada' });
  }

  // Trocar ou redefinir a senha encerra as sessões abertas antes disso (em outros aparelhos, por exemplo).
  if (user.passwordChangedAt && decoded.iat && decoded.iat + 2 < Math.floor(user.passwordChangedAt / 1000)) {
    return res.status(401).json({ message: 'Sua senha foi alterada. Entre novamente.' });
  }

  // authUserId = identidade real de quem logou (para "sou eu mesmo?", subscriptions de push etc.)
  // userId = id do workspace/conta (dono original convidou membros) — usado para escopar todos os
  // dados do CRM (leads, pipeline, whatsapp, relatórios), que agora são compartilhados pela conta.
  req.authUserId = user.id;
  req.userId = user.accountId;
  req.userRole = user.role;
  req.isOwner = user.isOwner;
  req.perms = user.permissions;

  // Sessão deslizante: quem está usando o sistema recebe um token novo a cada ~30 min e não é deslogado
  // no meio do trabalho. O front guarda o valor do cabeçalho X-Refresh-Token.
  if (decoded.iat && Date.now() / 1000 - decoded.iat > REFRESH_AFTER_SEC) {
    const refreshed = jwt.sign(
      { id: user.id, role: user.role, email: user.email, accountId: user.accountId },
      process.env.JWT_SECRET,
      { expiresIn: '4h' }
    );
    res.setHeader('X-Refresh-Token', refreshed);
    res.setHeader('Access-Control-Expose-Headers', 'X-Refresh-Token');
  }

  return next();
};

/** O usuário da requisição tem a permissão do perfil de acesso? (ver server/utils/permissions.js) */
export const can = (req, key) => Boolean(req.perms?.has(key));

const PERMISSION_DENIED = {
  'team.manage': 'Seu perfil de acesso não permite gerenciar a equipe',
  'settings.integrations': 'Seu perfil de acesso não permite mexer em integrações e automações',
  'whatsapp.manage': 'Seu perfil de acesso não permite configurar o WhatsApp',
  'whatsapp.access': 'Seu perfil de acesso não inclui as conversas do WhatsApp',
  'whatsapp.broadcast': 'Seu perfil de acesso não permite fazer disparos em massa',
  'crm.delete': 'Seu perfil de acesso não permite excluir registros',
  'crm.import': 'Seu perfil de acesso não permite importar contatos',
  'crm.pipelines': 'Seu perfil de acesso não permite configurar funis e etapas',
};

export const permissionDenied = (key) => PERMISSION_DENIED[key] || 'Seu perfil de acesso não permite esta ação';

/** Middleware: exige a permissão (use depois de verifyToken). */
export const requirePerm = (key) => (req, res, next) => {
  if (!can(req, key)) return res.status(403).json({ message: permissionDenied(key) });
  return next();
};
