import express from 'express';
import Database from 'better-sqlite3';
import multer from 'multer';
import fs from 'fs';
import { randomUUID } from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const uploadDir = path.join(dataDir, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const db = new Database(path.join(dataDir, 'board.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS boards(
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    theme TEXT NOT NULL DEFAULT 'sand',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS stacks(
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    pos REAL NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    board_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS cards(
    id INTEGER PRIMARY KEY,
    stack_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    pos REAL NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(stack_id) REFERENCES stacks(id) ON DELETE CASCADE
  );
`);

for (const [table, col, def] of [
  ['stacks', 'archived', 'INTEGER NOT NULL DEFAULT 0'],
  ['cards', 'archived', 'INTEGER NOT NULL DEFAULT 0'],
  ['stacks', 'board_id', 'INTEGER']
]) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch {}
}

let firstBoard = db.prepare('SELECT id FROM boards ORDER BY id LIMIT 1').get();
if (!firstBoard) {
  const hasExisting = db.prepare('SELECT 1 FROM stacks LIMIT 1').get();
  const r = db.prepare('INSERT INTO boards(name,theme) VALUES(?,?)').run(hasExisting ? 'My Board' : 'Untitled Board', 'sand');
  firstBoard = { id: Number(r.lastInsertRowid) };
}
db.prepare('UPDATE stacks SET board_id=? WHERE board_id IS NULL').run(firstBoard.id);

if (!db.prepare('SELECT 1 FROM stacks LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO stacks(title,pos,board_id) VALUES(?,?,?)');
  ['Ideas', 'In progress', 'Done'].forEach((x, i) => ins.run(x, i, firstBoard.id));
}

// A confirmed card delete is hidden immediately, but kept briefly on disk so
// Undo can restore the original row (including its ID, notes and position).
// The UI shows Undo for five seconds; allow extra time for network latency.
db.exec(`
  CREATE TABLE IF NOT EXISTS pending_card_deletions(
    card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
const DELETE_GRACE_MS = 30000;
const sweepPendingDeletes = db.transaction(() => {
  db.prepare(`DELETE FROM cards WHERE archived=2 AND id IN
    (SELECT card_id FROM pending_card_deletions WHERE expires_at<=?)`).run(Date.now());
});
sweepPendingDeletes();
setInterval(sweepPendingDeletes, 1000).unref();

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(uploadDir));

const getBoard = id => {
  const b = db.prepare('SELECT * FROM boards WHERE id=?').get(id);
  if (!b) return null;
  const stacks = db.prepare('SELECT * FROM stacks WHERE board_id=? AND archived=0 ORDER BY pos,id').all(id)
    .map(s => ({ ...s, cards: db.prepare('SELECT * FROM cards WHERE stack_id=? AND archived=0 ORDER BY pos,id').all(s.id) }));
  return { ...b, stacks };
};

app.get('/api/boards', (req, res) => res.json(db.prepare('SELECT id,name,theme FROM boards ORDER BY id').all()));
app.post('/api/boards', (req, res) => {
  const r = db.prepare('INSERT INTO boards(name,theme) VALUES(?,?)').run(req.body.name || 'Untitled Board', req.body.theme || 'sand');
  res.json({ id: Number(r.lastInsertRowid), name: req.body.name || 'Untitled Board', theme: req.body.theme || 'sand' });
});
app.patch('/api/boards/:id', (req, res) => {
  const b = db.prepare('SELECT * FROM boards WHERE id=?').get(req.params.id);
  if (!b) return res.sendStatus(404);
  db.prepare('UPDATE boards SET name=?,theme=? WHERE id=?').run(req.body.name ?? b.name, req.body.theme ?? b.theme, req.params.id);
  res.json({ ok: true });
});
app.delete('/api/boards/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM boards WHERE id=?').get(id)) return res.sendStatus(404);
  const tx = db.transaction(() => {
    const stackIds = db.prepare('SELECT id FROM stacks WHERE board_id=?').all(id).map(x => x.id);
    const delCards = db.prepare('DELETE FROM cards WHERE stack_id=?');
    stackIds.forEach(sid => delCards.run(sid));
    db.prepare('DELETE FROM stacks WHERE board_id=?').run(id);
    db.prepare('DELETE FROM boards WHERE id=?').run(id);
  });
  tx();
  res.json({ ok: true });
});

app.get('/api/board', (req, res) => {
  let id = Number(req.query.board_id);
  if (!id) id = db.prepare('SELECT id FROM boards ORDER BY id LIMIT 1').get()?.id;
  const b = getBoard(id);
  if (!b) return res.sendStatus(404);
  res.json(b);
});
app.get('/api/archive', (req, res) => {
  const id = Number(req.query.board_id);
  res.json({
    cards: db.prepare(`SELECT cards.*,stacks.title stack_title FROM cards JOIN stacks ON stacks.id=cards.stack_id WHERE stacks.board_id=? AND cards.archived=1 ORDER BY cards.id DESC`).all(id),
    stacks: db.prepare('SELECT * FROM stacks WHERE board_id=? AND archived=1 ORDER BY id DESC').all(id)
  });
});
app.post('/api/stacks', (req, res) => {
  const boardId = Number(req.body.board_id);
  const p = db.prepare('SELECT COALESCE(MAX(pos),-1)+1 p FROM stacks WHERE board_id=? AND archived=0').get(boardId).p;
  const r = db.prepare('INSERT INTO stacks(title,pos,board_id) VALUES(?,?,?)').run(req.body.title || 'Untitled', p, boardId);
  res.json({ lastInsertRowid: Number(r.lastInsertRowid) });
});
app.patch('/api/stacks/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM stacks WHERE id=?').get(req.params.id);
  if (!s) return res.sendStatus(404);
  db.prepare('UPDATE stacks SET title=?,pos=?,archived=? WHERE id=?').run(req.body.title ?? s.title, req.body.pos ?? s.pos, req.body.archived ?? s.archived, req.params.id);
  res.json({ ok: true });
});
app.post('/api/stacks/:id/archive-cards', (req, res) => {
  const s = db.prepare('SELECT id FROM stacks WHERE id=?').get(req.params.id);
  if (!s) return res.sendStatus(404);
  const r = db.prepare('UPDATE cards SET archived=1 WHERE stack_id=? AND archived=0').run(req.params.id);
  res.json({ ok: true, archived: r.changes });
});
app.delete('/api/stacks/:id', (req, res) => { db.prepare('DELETE FROM stacks WHERE id=?').run(req.params.id); res.json({ ok: true }); });

app.post('/api/cards', (req, res) => {
  const p = db.prepare('SELECT COALESCE(MAX(pos),-1)+1 p FROM cards WHERE stack_id=? AND archived=0').get(req.body.stack_id).p;
  const r = db.prepare('INSERT INTO cards(stack_id,title,pos) VALUES(?,?,?)').run(req.body.stack_id, req.body.title || 'Untitled', p);
  res.json({ lastInsertRowid: Number(r.lastInsertRowid) });
});
app.patch('/api/cards/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM cards WHERE id=?').get(req.params.id);
  if (!c) return res.sendStatus(404);
  if (c.archived === 2) return res.sendStatus(409);
  db.prepare('UPDATE cards SET stack_id=?,title=?,body=?,pos=?,archived=? WHERE id=?').run(req.body.stack_id ?? c.stack_id, req.body.title ?? c.title, req.body.body ?? c.body, req.body.pos ?? c.pos, req.body.archived ?? c.archived, req.params.id);
  res.json({ ok: true });
});
const requestCardDelete = db.transaction((id) => {
  const card = db.prepare('SELECT id,archived FROM cards WHERE id=?').get(id);
  if (!card || card.archived !== 0) return null;
  const token = randomUUID();
  db.prepare('UPDATE cards SET archived=2 WHERE id=?').run(id);
  db.prepare('INSERT INTO pending_card_deletions(card_id,token,expires_at) VALUES(?,?,?)')
    .run(id, token, Date.now() + DELETE_GRACE_MS);
  return token;
});
app.post('/api/cards/:id/delete-with-undo', (req, res) => {
  const token = requestCardDelete(Number(req.params.id));
  if (!token) return res.sendStatus(409);
  res.json({ token });
});
const undoCardDelete = db.transaction((id, token) => {
  const pending = db.prepare('SELECT token,expires_at FROM pending_card_deletions WHERE card_id=?').get(id);
  if (!pending || pending.token !== token || pending.expires_at <= Date.now()) return false;
  const changed = db.prepare('UPDATE cards SET archived=0 WHERE id=? AND archived=2').run(id).changes;
  if (!changed) return false;
  db.prepare('DELETE FROM pending_card_deletions WHERE card_id=?').run(id);
  return true;
});
app.post('/api/cards/:id/undo-delete', (req, res) => {
  if (!undoCardDelete(Number(req.params.id), req.body.token)) return res.sendStatus(409);
  res.json({ ok: true });
});
app.delete('/api/cards/:id', (req, res) => { db.prepare('DELETE FROM cards WHERE id=?').run(req.params.id); res.json({ ok: true }); });

const upload = multer({
  storage: multer.diskStorage({ destination: uploadDir, filename: (req, f, cb) => cb(null, Date.now() + '-' + Math.random().toString(36).slice(2) + path.extname(f.originalname)) }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, f, cb) => cb(null, f.mimetype.startsWith('image/'))
});
app.post('/api/upload', upload.single('image'), (req, res) => res.json({ url: '/uploads/' + req.file.filename }));
app.get('/*splat', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(process.env.PORT || 3000, '0.0.0.0', () => console.log(`MiniBoard running at http://localhost:${process.env.PORT || 3000}`));
