import express from 'express';
import { requirePerm, verifyToken } from '../middleware/auth.js';
import { cancelGoogleMapsSearch, getGoogleMapsSearchStatus, startGoogleMapsSearch } from '../services/mapsScraperService.js';
import {
  clearSearchHistory,
  filterNewResults,
  listSearchHistory,
  loadExclusions,
} from '../services/scrapingDedupeService.js';

const router = express.Router();

// Buscar leads é uma forma de importar contatos: segue a mesma permissão.
router.use(verifyToken, requirePerm('crm.import'));

const fail = (res, err, fallback) => res.status(400).json({ message: err.message || fallback });

router.post('/maps/start', async (req, res) => {
  try {
    const { query, limit, filters } = req.body ?? {};
    const exclude = await loadExclusions(req.userId);
    res.json(await startGoogleMapsSearch({ query, limit, filters, exclude }));
  } catch (err) {
    fail(res, err, 'Erro ao iniciar busca no Google Maps');
  }
});

router.get('/maps/status/:jobId', async (req, res) => {
  try {
    res.json(await getGoogleMapsSearchStatus(req.params.jobId));
  } catch (err) {
    fail(res, err, 'Erro ao consultar busca');
  }
});

router.post('/maps/cancel/:jobId', async (req, res) => {
  await cancelGoogleMapsSearch(req.params.jobId);
  res.json({ ok: true });
});

router.post('/maps/dedupe', async (req, res) => {
  try {
    const { query, results, limit, filters } = req.body ?? {};
    const list = Array.isArray(results) ? results.slice(0, 120) : [];
    res.json(await filterNewResults(req.userId, query, list, limit, filters));
  } catch (err) {
    fail(res, err, 'Erro ao filtrar resultados');
  }
});

router.get('/maps/history', async (req, res) => {
  try {
    res.json({ terms: await listSearchHistory(req.userId) });
  } catch (err) {
    fail(res, err, 'Erro ao carregar o histórico');
  }
});

router.delete('/maps/history', async (req, res) => {
  try {
    await clearSearchHistory(req.userId, req.query.term);
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, 'Erro ao limpar o histórico');
  }
});

export default router;
