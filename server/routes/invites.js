import express from 'express';
import { requirePerm, verifyToken } from '../middleware/auth.js';
import { acceptInvite, createInvite, getInviteByToken, listInvites, resendInvite, revokeInvite } from '../services/inviteService.js';
import pool from '../db.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

const send = (res, err) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ message: err.message });
  throw err;
};

// Rotas públicas (o convidado ainda não tem sessão)
router.get('/:token', rateLimit({ name: 'invite-view', limit: 60, windowSec: 3600 }), async (req, res) => {
  const invite = await getInviteByToken(req.params.token);
  if (!invite) return res.status(404).json({ message: 'Convite não encontrado' });
  return res.json(invite);
});

router.post('/:token/accept', rateLimit({ name: 'invite-accept', limit: 10, windowSec: 3600 }), async (req, res) => {
  try {
    const { password, name } = req.body ?? {};
    return res.status(201).json(await acceptInvite(req.params.token, password, { name }));
  } catch (err) {
    return send(res, err);
  }
});

// Rotas administrativas (convites do próprio workspace)
router.use(verifyToken, requirePerm('team.manage'));

const inviterName = async (req) => {
  const [rows] = await pool.query('SELECT name FROM users WHERE id = ?', [req.authUserId]);
  return rows[0]?.name || 'Administrador';
};

router.get('/', async (req, res) => {
  res.json(await listInvites(req.userId));
});

router.post('/', async (req, res) => {
  try {
    const { name, email, profileId } = req.body ?? {};
    const result = await createInvite({
      accountId: req.userId,
      invitedBy: req.authUserId,
      inviterName: await inviterName(req),
      name,
      email,
      profileId,
    });
    return res.status(201).json(result);
  } catch (err) {
    return send(res, err);
  }
});

router.post('/:id/resend', async (req, res) => {
  try {
    return res.json(await resendInvite(req.params.id, req.userId, await inviterName(req)));
  } catch (err) {
    return send(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    await revokeInvite(req.params.id, req.userId);
    return res.status(204).send();
  } catch (err) {
    return send(res, err);
  }
});

export default router;
