#!/usr/bin/env node
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function usage() {
  console.log(`Usage:\n  node import_trello_once.js /path/to/trello.json [data_dir]\n\nExamples:\n  node import_trello_once.js ~/Downloads/watts-house.json\n  node import_trello_once.js ~/Downloads/watts-house.json ./data\n\nThe default data_dir is ./data next to this script.`);
}

const jsonPath = process.argv[2] ? path.resolve(process.argv[2]) : null;
const dataDir = path.resolve(process.argv[3] || path.join(__dirname, 'data'));
if (!jsonPath) { usage(); process.exit(1); }
if (!fs.existsSync(jsonPath)) { console.error(`Trello JSON not found: ${jsonPath}`); process.exit(1); }

const dbPath = path.join(dataDir, 'board.db');
const uploadDir = path.join(dataDir, 'uploads');
if (!fs.existsSync(dbPath)) {
  console.error(`MiniBoard database not found: ${dbPath}\nStart MiniBoard once first, or pass the correct data directory as the second argument.`);
  process.exit(1);
}
fs.mkdirSync(uploadDir, { recursive: true });

const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const boardName = raw.name || 'Imported Trello Board';

// Safety first: back up the database before making any changes.
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = `${dbPath}.before-trello-import-${stamp}.bak`;
fs.copyFileSync(dbPath, backupPath);
console.log(`Backup created: ${backupPath}`);

const db = new Database(dbPath);
db.pragma('foreign_keys = ON');

const required = ['boards', 'stacks', 'cards'];
for (const table of required) {
  const found = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!found) {
    console.error(`This does not look like a current MiniBoard database (missing table: ${table}).`);
    db.close();
    process.exit(1);
  }
}

const existing = db.prepare('SELECT id FROM boards WHERE name=?').get(boardName);
if (existing && process.env.MINIBOARD_ALLOW_DUPLICATE_IMPORT !== '1') {
  console.error(`A MiniBoard board named ${JSON.stringify(boardName)} already exists (id ${existing.id}).`);
  console.error('Nothing was imported. If you truly want a duplicate, rerun with MINIBOARD_ALLOW_DUPLICATE_IMPORT=1.');
  db.close();
  process.exit(2);
}

const lists = [...(raw.lists || [])].sort((a,b) => (a.pos ?? 0) - (b.pos ?? 0));
const cards = [...(raw.cards || [])];
const checklists = [...(raw.checklists || [])];
const actions = [...(raw.actions || [])];

const commentsByCard = new Map();
for (const a of actions) {
  if (a.type !== 'commentCard' || !a.data?.card?.id) continue;
  const arr = commentsByCard.get(a.data.card.id) || [];
  arr.push({
    text: a.data.text || '',
    date: a.date || '',
    author: a.memberCreator?.fullName || a.memberCreator?.username || 'Unknown'
  });
  commentsByCard.set(a.data.card.id, arr);
}
for (const arr of commentsByCard.values()) arr.sort((a,b) => String(a.date).localeCompare(String(b.date)));

const checklistsByCard = new Map();
for (const cl of checklists) {
  const arr = checklistsByCard.get(cl.idCard) || [];
  arr.push(cl);
  checklistsByCard.set(cl.idCard, arr);
}

function safeName(name) {
  return String(name || 'attachment')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'attachment';
}
function mdEscapeLabel(s) {
  return String(s || '').replace(/([\\[\]])/g, '\\$1');
}
function formatDate(s) {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toISOString().replace('T', ' ').replace(/:\d\d\.\d\d\dZ$/, ' UTC');
}
function appendSection(body, title, text) {
  if (!text || !String(text).trim()) return body;
  const sep = body.trim() ? '\n\n' : '';
  return `${body}${sep}## ${title}\n\n${String(text).trim()}\n`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { redirect: 'follow', ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function importAttachment(card, att) {
  const label = att.name || 'Attachment';
  if (!att.isUpload) return `[${mdEscapeLabel(label)}](${att.url})`;

  const ext = path.extname(label) || (() => {
    if (att.mimeType === 'image/png') return '.png';
    if (att.mimeType === 'image/jpeg') return '.jpg';
    if (att.mimeType === 'application/pdf') return '.pdf';
    return '';
  })();
  const base = safeName(path.basename(label, path.extname(label)));
  const filename = `trello-${att.id || Date.now()}-${base}${ext}`;
  const dest = path.join(uploadDir, filename);

  const headers = {};
  if (process.env.TRELLO_COOKIE) headers.Cookie = process.env.TRELLO_COOKIE;
  let url = att.url;
  if (process.env.TRELLO_KEY && process.env.TRELLO_TOKEN && /trello\.com\//.test(url)) {
    const u = new URL(url);
    u.searchParams.set('key', process.env.TRELLO_KEY);
    u.searchParams.set('token', process.env.TRELLO_TOKEN);
    url = u.toString();
  }

  try {
    const r = await fetchWithTimeout(url, { headers });
    const contentType = r.headers.get('content-type') || '';
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (contentType.includes('text/html') && !String(att.mimeType || '').includes('text/html')) {
      throw new Error(`received HTML instead of ${att.mimeType || 'file data'} (Trello may require authentication)`);
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) throw new Error('empty response');
    fs.writeFileSync(dest, buf);
    const local = `/uploads/${encodeURIComponent(filename)}`;
    console.log(`  downloaded: ${card.name} -> ${label}`);
    if ((att.mimeType || '').startsWith('image/')) return `![${mdEscapeLabel(label)}](${local})`;
    return `[${mdEscapeLabel(label)}](${local})`;
  } catch (err) {
    console.warn(`  WARNING: could not download ${JSON.stringify(label)} for ${JSON.stringify(card.name)}: ${err.message}`);
    console.warn('           preserving the original Trello link instead.');
    return `[${mdEscapeLabel(label)}](${att.url})`;
  }
}

async function buildBody(card) {
  let body = card.desc || '';

  const cls = checklistsByCard.get(card.id) || [];
  for (const cl of cls) {
    const items = [...(cl.checkItems || [])].sort((a,b) => (a.pos ?? 0) - (b.pos ?? 0));
    const lines = items.map(i => `- [${i.state === 'complete' ? 'x' : ' '}] ${i.name}`);
    body = appendSection(body, `Checklist: ${cl.name || 'Checklist'}`, lines.join('\n'));
  }

  const comments = commentsByCard.get(card.id) || [];
  if (comments.length) {
    const text = comments.map(c => `**${c.author} — ${formatDate(c.date)}**\n\n${c.text}`).join('\n\n---\n\n');
    body = appendSection(body, 'Comments', text);
  }

  if ((card.attachments || []).length) {
    const rendered = [];
    for (const att of card.attachments) rendered.push(await importAttachment(card, att));
    body = appendSection(body, 'Attachments', rendered.join('\n\n'));
  }

  const metadata = [];
  if (card.start) metadata.push(`- Start date: ${formatDate(card.start)}`);
  if (card.due) metadata.push(`- Due date: ${formatDate(card.due)}`);
  if (metadata.length) body = appendSection(body, 'Trello metadata', metadata.join('\n'));

  return body.trim();
}

console.log(`Preparing Trello board: ${boardName}`);
console.log(`  lists: ${lists.length}`);
console.log(`  cards: ${cards.length}`);
console.log(`  archived lists: ${lists.filter(x => x.closed).length}`);
console.log(`  archived cards: ${cards.filter(x => x.closed).length}`);
console.log(`  comments in export: ${[...commentsByCard.values()].reduce((n,x)=>n+x.length,0)}`);
console.log(`  checklists: ${checklists.length}`);
console.log(`  attachments: ${cards.reduce((n,c)=>n+(c.attachments?.length||0),0)}`);

const insertBoard = db.prepare('INSERT INTO boards(name,theme) VALUES(?,?)');
const insertStack = db.prepare('INSERT INTO stacks(title,pos,archived,board_id) VALUES(?,?,?,?)');
const insertCard = db.prepare('INSERT INTO cards(stack_id,title,body,pos,archived) VALUES(?,?,?,?,?)');

// Download/compose bodies before opening the database transaction, so network delays do not hold a DB lock.
const preparedCards = new Map();
for (let i = 0; i < cards.length; i++) {
  const c = cards[i];
  if ((i + 1) % 25 === 0 || i === 0 || i + 1 === cards.length) console.log(`Preparing cards ${i + 1}/${cards.length}...`);
  preparedCards.set(c.id, await buildBody(c));
}

const tx = db.transaction(() => {
  // Trello board background is pink; MiniBoard's muted rose is the closest built-in palette.
  const theme = raw.prefs?.background === 'pink' ? 'rose' : 'sand';
  const boardResult = insertBoard.run(boardName, theme);
  const boardId = Number(boardResult.lastInsertRowid);

  const stackIds = new Map();
  for (let li = 0; li < lists.length; li++) {
    const l = lists[li];
    const r = insertStack.run(l.name || 'Untitled', li, l.closed ? 1 : 0, boardId);
    stackIds.set(l.id, Number(r.lastInsertRowid));
  }

  const cardsByList = new Map();
  for (const c of cards) {
    const arr = cardsByList.get(c.idList) || [];
    arr.push(c);
    cardsByList.set(c.idList, arr);
  }
  for (const arr of cardsByList.values()) arr.sort((a,b) => (a.pos ?? 0) - (b.pos ?? 0));

  for (const l of lists) {
    const stackId = stackIds.get(l.id);
    if (!stackId) continue;
    const arr = cardsByList.get(l.id) || [];
    for (let ci = 0; ci < arr.length; ci++) {
      const c = arr[ci];
      insertCard.run(stackId, c.name || 'Untitled', preparedCards.get(c.id) || '', ci, c.closed ? 1 : 0);
    }
  }

  return boardId;
});

try {
  const newBoardId = tx();
  db.close();
  console.log(`\nImport complete.`);
  console.log(`Created MiniBoard board ${JSON.stringify(boardName)} with id ${newBoardId}.`);
  console.log(`Database backup: ${backupPath}`);
  console.log('Restart MiniBoard and reload the browser; Watts House should appear in the board picker.');
} catch (err) {
  db.close();
  console.error(`\nIMPORT FAILED: ${err.stack || err.message}`);
  console.error(`Your pre-import database backup is still at: ${backupPath}`);
  process.exit(1);
}
