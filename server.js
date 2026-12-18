import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { catalog, courseById } from './lib/catalog.js';
import { analyze, emptyState } from './lib/planner.js';
import { extractPdf, parseDprText } from './lib/dpr.js';

const root = dirname(fileURLToPath(import.meta.url));
const requirementIds = new Set(catalog.requirements.map(requirement => requirement.id));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
});

function normalizeState(state) {
  if (!state || !Array.isArray(state.completed) || !Array.isArray(state.requirements) || !Array.isArray(state.inProgress) ||
      !Number.isInteger(state.electiveCredit) || state.electiveCredit < 0 || state.electiveCredit > 15 ||
      !state.planned || typeof state.planned !== 'object' || Array.isArray(state.planned) ||
      !Number.isInteger(state.target) || state.target < 1 || state.target > 21 ||
      [...state.completed, ...state.inProgress].some(id => !courseById.has(id)) ||
      state.requirements.some(id => !requirementIds.has(id)) ||
      Object.entries(state.planned).some(([id, term]) => !courseById.has(id) || !Number.isInteger(term) || term < 1 || term > 8)) {
    return null;
  }
  const completed = new Set(state.completed);
  const inProgress = new Set(state.inProgress.filter(id => !completed.has(id)));
  return {
    completed: [...completed],
    inProgress: [...inProgress],
    electiveCredit: state.electiveCredit,
    planned: Object.fromEntries(Object.entries(state.planned).filter(([id]) => !completed.has(id) && !inProgress.has(id))),
    requirements: [...new Set(state.requirements)],
    target: state.target,
  };
}

export function createApp(database) {
  database.exec('CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, state TEXT NOT NULL) STRICT');
  const get = database.prepare('SELECT state FROM plans WHERE id = ?');
  const save = database.prepare('INSERT INTO plans (id, state) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.static(resolve(root, 'public')));
  app.use('/api', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/api/catalog', (_request, response) => response.json(catalog));
  app.use('/api', (request, response, next) => {
    const token = /^Bearer ([\da-f]{32})$/.exec(request.get('authorization') ?? '');
    if (!token) return response.status(401).json({ error: 'A browser plan key is required.' });
    request.planId = token[1];
    next();
  });
  app.get('/api/plan', (request, response) => {
    const row = get.get(request.planId);
    const state = row ? { ...emptyState, ...JSON.parse(row.state) } : emptyState;
    response.json({ state, analysis: analyze(state) });
  });
  app.put('/api/plan', express.json({ limit: '16kb' }), (request, response) => {
    const state = normalizeState(request.body);
    if (!state) return response.status(400).json({ error: 'Check the course IDs, plan terms, GE areas, and unit target.' });
    save.run(request.planId, JSON.stringify(state));
    response.json({ state, analysis: analyze(state) });
  });
  let activeUploads = 0;
  app.post('/api/dpr', (request, response, next) => {
    if (activeUploads >= 2) return response.status(429).json({ error: 'PDF import is busy. Try again in a moment.' });
    activeUploads++;
    let released = false;
    const release = () => {
      if (!released) activeUploads--;
      released = true;
    };
    response.once('finish', release);
    response.once('close', release);
    next();
  }, upload.single('pdf'), async (request, response) => {
    const pdf = request.file?.buffer;
    if (!pdf || !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return response.status(400).json({ error: 'Select a DPR PDF to upload.' });
    }
    const result = parseDprText(await extractPdf(pdf));
    if (!result.rows) {
      return response.status(422).json({ error: 'No course rows with units and grades were recognized. You can mark courses complete manually.' });
    }
    response.json(result);
  });
  app.use('/api', (_request, response) => response.status(404).json({ error: 'API endpoint not found.' }));
  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.code === 'LIMIT_FILE_SIZE') return response.status(413).json({ error: 'Choose a PDF that is 5 MB or smaller.' });
    if (error instanceof multer.MulterError) return response.status(400).json({ error: 'Upload one PDF at a time.' });
    if (error.status >= 400 && error.status < 600) return response.status(error.status).json({ error: error.status === 400 ? 'Invalid request.' : error.message });
    console.error(error.code ?? error.name);
    response.status(500).json({ error: 'The server could not finish the request.' });
  });
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = resolve(process.env.DB_PATH ?? resolve(root, 'data/advisement.sqlite'));
  mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  const port = Number(process.env.PORT ?? 3000);
  createApp(database).listen(port, process.env.HOST ?? '127.0.0.1', function listening() {
    console.log(`Advisement listening on port ${this.address().port}`);
  });
}
