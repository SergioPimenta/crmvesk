import express from 'express';
import {
  changeOwnPassword,
  getPasswordResetInfo,
  loginUser,
  normalizeEmail,
  registerAccount,
  requestPasswordReset,
  resetPassword,
  updateOwnProfile,
} from '../services/authService.js';
import { buildSessionUser } from '../services/accountService.js';
import { invalidateAuthCache, verifyToken } from '../middleware/auth.js';
import { clientIp, rateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

const loginPerIp = rateLimit({ name: 'login-ip', limit: 30, windowSec: 900 });
const loginPerAccount = rateLimit({
  name: 'login',
  limit: 8,
  windowSec: 900,
  key: (req) => `${clientIp(req)}:${normalizeEmail(req.body?.email)}`,
});
const forgotPerIp = rateLimit({ name: 'forgot-ip', limit: 10, windowSec: 3600 });
const forgotPerEmail = rateLimit({
  name: 'forgot',
  limit: 3,
  windowSec: 3600,
  key: (req) => normalizeEmail(req.body?.email),
});

/** Erros esperados (AccountError) viram 4xx com a mensagem; o resto segue para o handler global. */
const send = (res, err) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ message: err.message });
  throw err;
};

// Cadastro público de empresas (SaaS). Para fechar novos cadastros numa instalação: ALLOW_PUBLIC_REGISTER=false.
router.post('/register', rateLimit({ name: 'register', limit: 5, windowSec: 3600 }), async (req, res) => {
  if (process.env.ALLOW_PUBLIC_REGISTER === 'false') {
    return res.status(403).json({ message: 'Novos cadastros estão fechados no momento.' });
  }
  const { name, company, email, password, website } = req.body ?? {};
  // Campo invisível: só robôs preenchem.
  if (website) return res.status(400).json({ message: 'Não foi possível criar a conta' });
  try {
    const session = await registerAccount({ name, company, email, password });
    return res.status(201).json(session);
  } catch (err) {
    return send(res, err);
  }
});

router.post('/login', loginPerIp, loginPerAccount, async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) return res.status(400).json({ message: 'Informe e-mail e senha' });
  try {
    return res.json(await loginUser(email, password));
  } catch (err) {
    return send(res, err);
  }
});

router.post('/forgot-password', forgotPerIp, forgotPerEmail, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ message: 'Informe seu e-mail' });
  await requestPasswordReset(email);
  return res.json({ ok: true });
});

router.get('/reset-password/:token', async (req, res) => {
  try {
    return res.json(await getPasswordResetInfo(req.params.token));
  } catch (err) {
    return send(res, err);
  }
});

router.post(
  '/reset-password/:token',
  rateLimit({ name: 'reset-password', limit: 10, windowSec: 3600 }),
  async (req, res) => {
    try {
      const session = await resetPassword(req.params.token, req.body?.password);
      invalidateAuthCache(session.user.id);
      return res.json(session);
    } catch (err) {
      return send(res, err);
    }
  }
);

router.get('/me', verifyToken, async (req, res) => {
  const user = await buildSessionUser(req.authUserId);
  if (!user) return res.status(404).json({ message: 'Usuário não encontrado' });
  if (!user.active) return res.status(403).json({ message: 'Conta desativada' });
  return res.json(user);
});

router.put('/me', verifyToken, async (req, res) => {
  try {
    const user = await updateOwnProfile(req.authUserId, req.body ?? {});
    invalidateAuthCache(req.authUserId);
    return res.json(user);
  } catch (err) {
    return send(res, err);
  }
});

router.put(
  '/me/password',
  verifyToken,
  rateLimit({ name: 'change-password', limit: 10, windowSec: 900 }),
  async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      const session = await changeOwnPassword(req.authUserId, currentPassword, newPassword);
      invalidateAuthCache(req.authUserId);
      return res.json(session);
    } catch (err) {
      return send(res, err);
    }
  }
);

export default router;
