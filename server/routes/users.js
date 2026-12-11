// Equipe do workspace: membros, perfis de acesso e nome da empresa. Tudo exige "Gerenciar a equipe".
import express from 'express';
import { invalidateAuthCache, requirePerm, verifyToken } from '../middleware/auth.js';
import { deleteUser, listUsers, setUserActive, updateMember } from '../services/userService.js';
import {
  createProfile,
  deleteProfile,
  getWorkspace,
  listProfiles,
  renameWorkspace,
  updateProfile,
} from '../services/accountService.js';
import { sendPasswordReset } from '../services/authService.js';
import { PERMISSIONS } from '../utils/permissions.js';
import pool from '../db.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

router.use(verifyToken, requirePerm('team.manage'));

const send = (res, err) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ message: err.message });
  throw err;
};

// Tudo o que a tela de equipe precisa numa chamada só.
router.get('/overview', async (req, res) => {
  const [members, profiles, workspace] = await Promise.all([
    listUsers(req.userId),
    listProfiles(req.userId),
    getWorkspace(req.userId),
  ]);
  res.json({ members, profiles, workspace, permissions: PERMISSIONS });
});

router.get('/', async (req, res) => {
  res.json(await listUsers(req.userId));
});

router.put('/workspace', async (req, res) => {
  try {
    res.json(await renameWorkspace(req.userId, req.body?.name));
  } catch (err) {
    send(res, err);
  }
});

router.get('/profiles', async (req, res) => {
  res.json({ profiles: await listProfiles(req.userId), permissions: PERMISSIONS });
});

router.post('/profiles', async (req, res) => {
  try {
    res.status(201).json(await createProfile(req.userId, req.body ?? {}));
  } catch (err) {
    send(res, err);
  }
});

router.put('/profiles/:id', async (req, res) => {
  try {
    const profile = await updateProfile(req.userId, req.params.id, req.body ?? {});
    invalidateAuthCache(); // as permissões de quem usa o perfil mudam na hora
    res.json(profile);
  } catch (err) {
    send(res, err);
  }
});

router.delete('/profiles/:id', async (req, res) => {
  try {
    await deleteProfile(req.userId, req.params.id);
    res.status(204).send();
  } catch (err) {
    send(res, err);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const { name, profileId } = req.body ?? {};
    const member = await updateMember(req.userId, req.params.id, { name, profileId });
    invalidateAuthCache(member.id);
    res.json(member);
  } catch (err) {
    send(res, err);
  }
});

router.patch('/:id/active', async (req, res) => {
  try {
    const member = await setUserActive(req.userId, req.params.id, req.body?.active, req.authUserId);
    invalidateAuthCache(member.id);
    res.json(member);
  } catch (err) {
    send(res, err);
  }
});

// Admin não define a senha de ninguém: envia o link para a própria pessoa criar uma nova.
router.post(
  '/:id/password-reset',
  rateLimit({ name: 'admin-password-reset', limit: 10, windowSec: 3600 }),
  async (req, res) => {
    const [rows] = await pool.query(
      'SELECT id, name, email, active FROM users WHERE id = ? AND (id = ? OR account_id = ?)',
      [Number(req.params.id), req.userId, req.userId]
    );
    const member = rows[0];
    if (!member) return res.status(404).json({ message: 'Usuário não encontrado' });
    if (member.active === false) return res.status(400).json({ message: 'Reative o acesso antes de enviar o link' });
    try {
      await sendPasswordReset(member);
    } catch (err) {
      return res.status(502).json({ message: `Não foi possível enviar o e-mail (${err.message})` });
    }
    return res.json({ ok: true });
  }
);

router.delete('/:id', async (req, res) => {
  try {
    const transferTo = req.body?.transferTo ?? req.query.transferTo ?? null;
    await deleteUser(req.userId, req.params.id, req.authUserId, { transferTo });
    invalidateAuthCache(req.params.id);
    res.status(204).send();
  } catch (err) {
    send(res, err);
  }
});

export default router;
