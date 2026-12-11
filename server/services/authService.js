import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../db.js';
import dotenv from 'dotenv';
import { passwordPolicyError } from '../utils/passwordPolicy.js';
import { sendMail } from '../utils/mailer.js';
import { logger } from '../utils/logger.js';
import { AccountError, buildSessionUser, ensureAccountSetup } from './accountService.js';

dotenv.config();

const RESET_TTL_MS = 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase();
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
// password_changed_at usa o relógio do servidor (o mesmo do iat dos tokens), não o NOW() do banco.
const hashPassword = async (password) => bcrypt.hash(String(password), await bcrypt.genSalt(10));

export function frontendBaseUrl() {
  const raw = process.env.FRONTEND_URL || process.env.PRODUCTION_APP_URL || 'http://localhost:5173';
  return raw.split(',')[0].trim().replace(/\/$/, '');
}

/** Token de sessão (4 h, renovado pelo verifyToken enquanto a pessoa usa o sistema). */
export function signSessionToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, email: user.email, accountId: user.accountId },
    process.env.JWT_SECRET,
    { expiresIn: '4h' }
  );
}

async function findUserByEmail(email) {
  const [rows] = await pool.query('SELECT * FROM users WHERE LOWER(email) = ? ORDER BY id ASC LIMIT 1', [
    normalizeEmail(email),
  ]);
  return rows[0] || null;
}

export async function emailInUse(email, exceptUserId = 0) {
  const [rows] = await pool.query('SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?', [
    normalizeEmail(email),
    exceptUserId,
  ]);
  return rows.length > 0;
}

/** Cadastro público: cria a pessoa como dona de uma empresa nova, vazia, com os perfis e o funil padrão. */
export async function registerAccount({ name, company, email, password }) {
  const cleanName = String(name ?? '').trim().slice(0, 100);
  const cleanCompany = String(company ?? '').trim().slice(0, 120);
  const cleanEmail = normalizeEmail(email);
  if (!cleanName) throw new AccountError('Informe seu nome');
  if (!cleanCompany) throw new AccountError('Informe o nome da empresa');
  if (!EMAIL_RE.test(cleanEmail) || cleanEmail.length > 100) throw new AccountError('Informe um e-mail válido');
  const policyError = passwordPolicyError(password);
  if (policyError) throw new AccountError(policyError);
  if (await emailInUse(cleanEmail)) {
    throw new AccountError('Já existe uma conta com este e-mail. Entre ou redefina a senha.', 409);
  }

  const [, rows] = await pool.query(
    `INSERT INTO users (name, email, password, role, active) VALUES (?, ?, ?, 'admin', TRUE) RETURNING id`,
    [cleanName, cleanEmail, await hashPassword(password)]
  );
  const userId = Number(rows[0].id);
  await ensureAccountSetup(userId, { workspaceName: cleanCompany });
  await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [userId]);

  const user = await buildSessionUser(userId);
  return { token: signSessionToken(user), user };
}

export async function loginUser(email, password) {
  const row = await findUserByEmail(email);
  // Mesma mensagem para e-mail inexistente e senha errada: não revela quem tem conta.
  const invalid = new AccountError('E-mail ou senha incorretos', 401);
  if (!row) throw invalid;
  if (!(await bcrypt.compare(String(password ?? ''), row.password))) throw invalid;
  if (row.active === false) {
    throw new AccountError('Seu acesso foi desativado. Fale com o administrador da sua empresa.', 403);
  }

  await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [row.id]).catch(() => {});
  const user = await buildSessionUser(Number(row.id));
  return { token: signSessionToken(user), user };
}

function buildResetEmail({ name, link }) {
  return {
    subject: 'Redefinir sua senha do VESK CRM',
    html: `
    <div style="font-family: Arial, sans-serif; color: #1a1a1a; max-width: 480px; margin: 0 auto;">
      <h2 style="color: #ef6a27;">Redefinir senha</h2>
      <p>Olá, ${name}!</p>
      <p>Recebemos um pedido para redefinir a senha da sua conta no VESK CRM. O link vale por 1 hora.</p>
      <p style="margin: 24px 0;">
        <a href="${link}" style="background: #ef6a27; color: #fff; padding: 12px 22px; border-radius: 8px; text-decoration: none; font-weight: bold;">
          Criar nova senha
        </a>
      </p>
      <p style="font-size: 13px; color: #666;">Se não foi você, ignore este e-mail: sua senha continua a mesma.<br />Link: ${link}</p>
    </div>`,
  };
}

/** Cria o link de redefinição e envia por e-mail. Lança se o e-mail não puder ser enviado. */
export async function sendPasswordReset(userRow) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL', [userRow.id]);
  await pool.query('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)', [
    userRow.id,
    hashToken(token),
    new Date(Date.now() + RESET_TTL_MS),
  ]);
  const { subject, html } = buildResetEmail({ name: userRow.name, link: `${frontendBaseUrl()}/redefinir-senha/${token}` });
  await sendMail({ to: userRow.email, subject, html });
}

/** "Esqueci minha senha": responde igual exista ou não a conta. */
export async function requestPasswordReset(email) {
  const row = await findUserByEmail(email);
  if (!row || row.active === false) return;
  try {
    await sendPasswordReset(row);
  } catch (err) {
    logger.error('password_reset_email_failed', { error: err });
  }
}

async function findValidReset(token) {
  const [rows] = await pool.query(
    `SELECT r.id, r.user_id, r.expires_at, r.used_at, u.name, u.email, u.active
     FROM password_resets r JOIN users u ON u.id = r.user_id
     WHERE r.token_hash = ?`,
    [hashToken(token)]
  );
  const r = rows[0];
  if (!r || r.used_at || r.active === false) throw new AccountError('Este link não é mais válido. Peça um novo.', 400);
  if (new Date(r.expires_at).getTime() < Date.now()) throw new AccountError('Este link expirou. Peça um novo.', 400);
  return r;
}

export async function getPasswordResetInfo(token) {
  const r = await findValidReset(token);
  return { name: r.name, email: r.email };
}

export async function resetPassword(token, password) {
  const policyError = passwordPolicyError(password);
  if (policyError) throw new AccountError(policyError);
  const r = await findValidReset(token);
  await pool.query('UPDATE users SET password = ?, password_changed_at = ? WHERE id = ?', [
    await hashPassword(password),
    new Date(),
    r.user_id,
  ]);
  await pool.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL', [r.user_id]);
  await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [r.user_id]);
  const user = await buildSessionUser(Number(r.user_id));
  return { token: signSessionToken(user), user };
}

export async function changeOwnPassword(userId, currentPassword, newPassword) {
  const [rows] = await pool.query('SELECT password FROM users WHERE id = ?', [userId]);
  if (!rows.length) throw new AccountError('Usuário não encontrado', 404);
  if (!(await bcrypt.compare(String(currentPassword ?? ''), rows[0].password))) {
    throw new AccountError('A senha atual não confere');
  }
  const policyError = passwordPolicyError(newPassword);
  if (policyError) throw new AccountError(policyError);
  await pool.query('UPDATE users SET password = ?, password_changed_at = ? WHERE id = ?', [
    await hashPassword(newPassword),
    new Date(),
    userId,
  ]);
  // As outras sessões caem; esta recebe um token novo, emitido depois da troca.
  const user = await buildSessionUser(userId);
  return { token: signSessionToken(user), user };
}

export async function updateOwnProfile(userId, { name, email, currentPassword }) {
  const [rows] = await pool.query('SELECT email, password FROM users WHERE id = ?', [userId]);
  if (!rows.length) throw new AccountError('Usuário não encontrado', 404);
  const cleanName = String(name ?? '').trim().slice(0, 100);
  if (!cleanName) throw new AccountError('Informe seu nome');
  const nextEmail = email === undefined ? normalizeEmail(rows[0].email) : normalizeEmail(email);
  const emailChanged = nextEmail !== normalizeEmail(rows[0].email);
  if (emailChanged) {
    if (!EMAIL_RE.test(nextEmail) || nextEmail.length > 100) throw new AccountError('Informe um e-mail válido');
    if (!(await bcrypt.compare(String(currentPassword ?? ''), rows[0].password))) {
      throw new AccountError('Confirme sua senha atual para trocar o e-mail');
    }
    if (await emailInUse(nextEmail, userId)) throw new AccountError('Este e-mail já está em uso', 409);
  }
  await pool.query('UPDATE users SET name = ?, email = ? WHERE id = ?', [
    cleanName,
    emailChanged ? nextEmail : rows[0].email,
    userId,
  ]);
  return buildSessionUser(userId);
}
