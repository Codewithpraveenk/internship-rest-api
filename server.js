import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDatabase = fileURLToPath(new URL('./data/internships.sqlite', import.meta.url));
const databasePath = resolve(process.env.DB_PATH || defaultDatabase);
mkdirSync(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);

const fields = {
  title: 120,
  employer: 120,
  domain: 80,
  mode: 20,
  location: 120,
  duration: 80,
  description: 2000,
};
const modes = ['Remote', 'Hybrid', 'On-site'];
const columns = Object.keys(fields);
const dbColumns = columns.join(', ');
const values = columns.map(() => '?').join(', ');
const insert = (() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS internships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      employer TEXT NOT NULL,
      domain TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('Remote', 'Hybrid', 'On-site')),
      location TEXT NOT NULL,
      duration TEXT NOT NULL,
      description TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT;
  `);
  return db.prepare(`INSERT INTO internships (${dbColumns}) VALUES (${values}) RETURNING *`);
})();

db.exec('BEGIN IMMEDIATE');
try {
  const seeded = db.prepare('SELECT name FROM migrations WHERE name = ?').get('initial-seed');
  if (!seeded) {
    const seed = JSON.parse(readFileSync(new URL('./internships.json', import.meta.url), 'utf8'));
    for (const record of seed) insert.get(...columns.map((field) => record[field]));
    db.prepare('INSERT INTO migrations VALUES (?)').run('initial-seed');
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const getRecord = db.prepare('SELECT * FROM internships WHERE id = ?');
const countRecords = db.prepare('SELECT COUNT(*) AS total FROM internships');
const listRecords = db.prepare('SELECT * FROM internships ORDER BY id LIMIT ? OFFSET ?');
const updateRecord = db.prepare(`
  UPDATE internships SET ${columns.map((field) => `${field} = ?`).join(', ')},
    updatedAt = CURRENT_TIMESTAMP
  WHERE id = ? RETURNING *
`);
const deleteRecord = db.prepare('DELETE FROM internships WHERE id = ?');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

function fail(res, status, code, message, details) {
  return res.status(status).json({ error: { code, message, ...(details && { details }) } });
}

function positiveInt(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function validateRecord(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: { body: 'Provide a JSON object.' } };
  }
  const errors = Object.create(null);
  const record = {};
  for (const key of Object.keys(body)) {
    if (!Object.hasOwn(fields, key)) errors[key] = 'Unknown field.';
  }
  for (const field of columns) {
    if (partial && !Object.hasOwn(body, field)) continue;
    const value = typeof body[field] === 'string' ? body[field].trim() : '';
    if (!value || value.length > fields[field]) {
      errors[field] = `Use a string between 1 and ${fields[field]} characters.`;
    } else if (field === 'mode' && !modes.includes(value)) {
      errors[field] = `Choose one of ${modes.join(', ')}.`;
    } else {
      record[field] = value;
    }
  }
  if (partial && Object.keys(body).length === 0) errors.body = 'Provide at least one field.';
  return { record, errors };
}

function requireRecord(req, res, next) {
  const id = positiveInt(req.params.id);
  if (!id) return fail(res, 400, 'INVALID_ID', 'Use a positive integer ID.');
  const record = getRecord.get(id);
  if (!record) return fail(res, 404, 'NOT_FOUND', 'Internship not found.');
  req.internship = record;
  next();
}

function writeRecord(req, res) {
  if (!req.is('application/json')) {
    return fail(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json.');
  }
  const previous = req.internship;
  const { record, errors } = validateRecord(req.body, req.method === 'PATCH');
  if (Object.keys(errors).length) {
    return fail(res, 400, 'VALIDATION_ERROR', 'Check the supplied internship fields.', errors);
  }
  const changes = columns.map((field) => record[field] ?? previous?.[field]);
  if (previous) return res.json({ data: updateRecord.get(...changes, previous.id) });
  const data = insert.get(...changes);
  return res.location(`/api/internships/${data.id}`).status(201).json({ data });
}

app.get('/', (_req, res) => res.json({ name: 'Internship REST API', internships: '/api/internships' }));
app.get('/api/internships', (req, res) => {
  const page = positiveInt(req.query.page ?? '1');
  const limit = positiveInt(req.query.limit ?? '10');
  if (!page || !limit || limit > 100 || !Number.isSafeInteger((page - 1) * limit)) {
    return fail(res, 400, 'INVALID_PAGINATION', 'Use a positive page and a limit between 1 and 100.');
  }
  const { total } = countRecords.get();
  res.json({ data: listRecords.all(limit, (page - 1) * limit), pagination: {
    page, limit, total, totalPages: Math.ceil(total / limit),
  } });
});
app.post('/api/internships', writeRecord);
app.route('/api/internships/:id')
  .all(requireRecord)
  .get((req, res) => res.json({ data: req.internship }))
  .put(writeRecord)
  .patch(writeRecord)
  .delete((req, res) => {
    deleteRecord.run(req.internship.id);
    res.status(204).end();
  });

app.use((_req, res) => fail(res, 404, 'NOT_FOUND', 'Endpoint not found.'));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return fail(res, 400, 'INVALID_JSON', 'Send valid JSON.');
  if (error.type === 'entity.too.large') return fail(res, 413, 'BODY_TOO_LARGE', 'Use a body under 32 KB.');
  if (error.status === 415) return fail(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Use supported JSON encoding.');
  if (error instanceof URIError) return fail(res, 400, 'INVALID_URL', 'Use a valid request URL.');
  console.error(error);
  return fail(res, 500, 'INTERNAL_ERROR', 'The request could not be completed.');
});

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`Internship API listening on port ${server.address().port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.close()));
}

