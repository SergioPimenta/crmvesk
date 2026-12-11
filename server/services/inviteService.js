import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '../db.js';
import { sendMail } from '../utils/mailer.js';
import { passwordPolicyError } from '../utils/passwordPolicy.js';
import { AccountError, buildSessionUser, resolveProfile, roleForProfile } from './accountService.js';
import { emailInUse, frontendBaseUrl, normalizeEmail, signSessionToken } from './authService.js';

const INVITE_TTL_DAYS = 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const escapeHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const inviteLink = (token) => `${frontendBaseUrl()}/convite/${token}`;

function buildInviteEmail({ inviterName, workspaceName, name, profile, link }) {
  const team = workspaceName ? ` da ${escapeHtml(workspaceName)}` : '';
  const subject = `${inviterName} convidou você para a equipe${workspaceName ? ` da ${workspaceName}` : ''} no VESK CRM`;
  const html = `
    <div style="font-family: Arial, sans-serif; color: #1a1a1a; max-width: 480px; margin: 0 auto;">
      <h2 style="color: #ef6a27;">Você foi convidado para o VESK CRM</h2>
      <p>Olá, ${escapeHtml(name)}!</p>
      <p><strong>${escapeHtml(inviterName)}</strong> convidou você para a equipe${team} como <strong>${escapeHtml(profile.name)}</strong>.</p>
      ${profile.description ? `<p style="color:#555">${escapeHtml(profile.description)}</p>` : ''}
      <p style="margin: 24px 0;">
        <a href="${link}" style="background: #ef6a27; color: #fff; padding: 12px 22px; border-radius: 8px; text-decoration: none; font-weight: bold;">
          Aceitar convite
        </a>
      </p>
      <p style="font-size: 13px; color: #666;">O convite vale por ${INVITE_TTL_DAYS} dias. Se o botão não funcionar, copie e cole este link no navegador:<br />${link}</p>
    </div>
  `;
  return { subject, html };
}

const mapInvite = (r) => ({
  id: Number(r.id),
  name: r.name,
  email: r.email,
  profileId: r.profile_id == null ? null : Number(r.profile_id),
  profileName: r.profile_name || (r.role === 'admin' ? 'Administrador' : 'Vendedor'),
  invitedByName: r.invited_by_name || '',
  status: r.status,
  expiresAt: r.expires_at,
  expired: new Date(r.expires_at).getTime() < Date.now(),
  createdAt: r.created_at,
  link: r.token ? inviteLink(r.token) : undefined,
});

export async function listInvites(accountId) {
  const [rows] = await pool.query(
    `SELECT i.id, i.name, i.email, i.role, i.status, i.token, i.profile_id, i.expires_at, i.created_at,
            p.name AS profile_name, u.name AS invited_by_name
     FROM invites i
     LEFT JOIN access_profiles p ON p.id = i.profile_id
     LEFT JOIN users u ON u.id = i.invited_by
     WHERE i.account_id = ? AND i.status = 'pending'
     ORDER BY i.created_at DESC`,
    [accountId]
  );
  return rows.map(mapInvite);
}

async function deliver({ accountId, inviterName, invite, profile, token }) {
  const [ws] = await pool.query('SELECT name FROM workspaces WHERE account_id = ?', [accountId]);
  const link = inviteLink(token);
  const { subject, html } = buildInviteEmail({
    inviterName,
    workspaceName: ws[0]?.name || '',
    name: invite.name,
    profile,
    link,
  });
  try {
    await sendMail({ to: invite.email, subject, html });
    return { emailSent: true };
  } catch (mailError) {
    // O convite existe mesmo sem o e-mail: o admin pode copiar o link e mandar por WhatsApp.
    return { emailSent: false, emailError: mailError.message };
  }
}

export async function createInvite({ accountId, invitedBy, inviterName, name, email, profileId }) {
  const trimmedName = String(name ?? '').trim().slice(0, 100);
  const trimmedEmail = normalizeEmail(email);
  if (!trimmedName) throw new AccountError('Informe o nome de quem você está convidando');
  if (!EMAIL_RE.test(trimmedEmail) || trimmedEmail.length > 100) throw new AccountError('Informe um e-mail válido');
  if (await emailInUse(trimmedEmail)) throw new AccountError('Este e-mail já tem uma conta no VESK CRM', 409);

  const profile = await resolveProfile(accountId, profileId);

  // Reenvio: substitui o convite pendente anterior para o mesmo e-mail nesta conta.
  await pool.query(`DELETE FROM invites WHERE account_id = ? AND LOWER(email) = ? AND status = 'pending'`, [
    accountId,
    trimmedEmail,
  ]);

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  const [, rows] = await pool.query(
    `INSERT INTO invites (account_id, invited_by, name, email, role, profile_id, token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, created_at`,
    [accountId, invitedBy, trimmedName, trimmedEmail, roleForProfile(profile), profile.id, token, expiresAt]
  );

  const invite = mapInvite({
    id: rows[0].id,
    name: trimmedName,
    email: trimmedEmail,
    status: 'pending',
    token,
    profile_id: profile.id,
    profile_name: profile.name,
    invited_by_name: inviterName,
    expires_at: expiresAt,
    created_at: rows[0].created_at,
  });
  const delivery = await deliver({ accountId, inviterName, invite, profile, token });
  return { invite, ...delivery };
}

/** Gera um link novo (o anterior deixa de valer), renova o prazo e manda o e-mail de novo. */
export async function resendInvite(id, accountId, inviterName) {
  const [rows] = await pool.query(
    `SELECT id, name, email, profile_id FROM invites WHERE id = ? AND account_id = ? AND status = 'pending'`,
    [Number(id), accountId]
  );
  if (!rows.length) throw new AccountError('Convite não encontrado', 404);
  const profile = await resolveProfile(accountId, rows[0].profile_id ?? undefined);
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  await pool.query('UPDATE invites SET token = ?, expires_at = ?, profile_id = ?, role = ? WHERE id = ?', [
    token,
    expiresAt,
    profile.id,
    roleForProfile(profile),
    rows[0].id,
  ]);
  const [list] = await pool.query(
    `SELECT i.id, i.name, i.email, i.role, i.status, i.token, i.profile_id, i.expires_at, i.created_at,
            p.name AS profile_name, u.name AS invited_by_name
     FROM invites i LEFT JOIN access_profiles p ON p.id = i.profile_id LEFT JOIN users u ON u.id = i.invited_by
     WHERE i.id = ?`,
    [rows[0].id]
  );
  const invite = mapInvite(list[0]);
  const delivery = await deliver({ accountId, inviterName, invite, profile, token });
  return { invite, ...delivery };
}

export async function revokeInvite(id, accountId) {
  const inviteId = Number(id);
  if (!Number.isFinite(inviteId)) throw new AccountError('Convite inválido');
  const [result] = await pool.query(`DELETE FROM invites WHERE id = ? AND account_id = ? AND status = 'pending'`, [
    inviteId,
    accountId,
  ]);
  if (!result.rowCount && !result.affectedRows) throw new AccountError('Convite não encontrado', 404);
}

/** Dados públicos do convite (tela de aceite). */
export async function getInviteByToken(token) {
  const [rows] = await pool.query(
    `SELECT i.name, i.email, i.status, i.expires_at, i.role, p.name AS profile_name,
            COALESCE(NULLIF(w.name, ''), o.name) AS account_name, u.name AS invited_by_name
     FROM invites i
     JOIN users o ON o.id = i.account_id
     LEFT JOIN workspaces w ON w.account_id = i.account_id
     LEFT JOIN access_profiles p ON p.id = i.profile_id
     LEFT JOIN users u ON u.id = i.invited_by
     WHERE i.token = ?`,
    [token]
  );
  const r = rows[0];
  if (!r) return null;
  return {
    name: r.name,
    email: r.email,
    status: r.status,
    expiresAt: r.expires_at,
    expired: new Date(r.expires_at).getTime() < Date.now(),
    accountName: r.account_name,
    invitedByName: r.invited_by_name || '',
    profileName: r.profile_name || (r.role === 'admin' ? 'Administrador' : 'Vendedor'),
  };
}

export async function acceptInvite(token, password, { name } = {}) {
  const policyError = passwordPolicyError(password);
  if (policyError) throw new AccountError(policyError);

  const [rows] = await pool.query(
    'SELECT id, account_id, name, email, status, expires_at, profile_id FROM invites WHERE token = ?',
    [token]
  );
  const invite = rows[0];
  if (!invite) throw new AccountError('Convite inválido');
  if (invite.status !== 'pending') throw new AccountError('Este convite já foi usado ou foi cancelado');
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    throw new AccountError('Este convite expirou. Peça um novo ao administrador.');
  }
  if (await emailInUse(invite.email)) throw new AccountError('Este e-mail já tem uma conta no VESK CRM');

  const accountId = Number(invite.account_id);
  const profile = await resolveProfile(accountId, invite.profile_id ?? undefined);
  const finalName = String(name ?? '').trim().slice(0, 100) || invite.name;
  const hashedPassword = await bcrypt.hash(String(password), await bcrypt.genSalt(10));

  const [, inserted] = await pool.query(
    `INSERT INTO users (name, email, password, role, active, account_id, profile_id, last_login_at)
     VALUES (?, ?, ?, ?, TRUE, ?, ?, NOW()) RETURNING id`,
    [finalName, normalizeEmail(invite.email), hashedPassword, roleForProfile(profile), accountId, profile.id]
  );
  await pool.query(`UPDATE invites SET status = 'accepted', accepted_at = NOW() WHERE id = ?`, [invite.id]);

  const user = await buildSessionUser(Number(inserted[0].id));
  return { token: signSessionToken(user), user };
}
