const $ = s => document.querySelector(s);
const api = async (url, opt = {}) => {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) }, ...opt });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  return r.status === 204 ? null : r.json();
};

let boards = [];
let board = null;
let active = null;
let saveTimer = null;
let drag = null;
let suppressClickUntil = 0;
let suppressNextCardClick = false;
function suppressNextCardClickBriefly() {
  suppressNextCardClick = true;
  setTimeout(() => { suppressNextCardClick = false; }, 1200);
}
let currentBoardId = Number(localStorage.getItem('miniboard-current-board')) || null;

let revealedSwipe = null;
let revealedTimer = null;
const REVEAL_MS = 2000;
const UNDO_MS = 5000;

function resetSwipeVisuals(el) {
  if (!el) return;
  el.classList.remove('swiping', 'swipe-archive', 'swipe-delete', 'swipe-ready', 'swipe-revealed');
  el.style.removeProperty('--swipe-progress');
  const reveal = el.querySelector('.cardSwipeReveal');
  if (reveal) {
    reveal.style.background = '';
    reveal.setAttribute('aria-hidden', 'true');
    reveal.querySelectorAll('.swipeAction').forEach(btn => { btn.disabled = true; btn.tabIndex = -1; });
  }
  const inner = el.querySelector('.cardInner');
  if (inner) { inner.style.transition = ''; inner.style.transform = ''; }
}

function dismissRevealedSwipe() {
  clearTimeout(revealedTimer);
  revealedTimer = null;
  const old = revealedSwipe;
  revealedSwipe = null;
  if (old) resetSwipeVisuals(old.el);
}

function refreshRevealTimer() {
  clearTimeout(revealedTimer);
  revealedTimer = setTimeout(dismissRevealedSwipe, REVEAL_MS);
}

function revealSwipe(el, id, dx, width) {
  dismissRevealedSwipe();
  revealedSwipe = { el, id, action: dx > 0 ? 'archive' : 'delete' };
  const reveal = el.querySelector('.cardSwipeReveal');
  const btn = reveal.querySelector(dx > 0 ? '.swipeArchiveLabel' : '.swipeDeleteLabel');
  el.classList.remove('swiping', 'swipe-ready');
  el.classList.toggle('swipe-archive', dx > 0);
  el.classList.toggle('swipe-delete', dx < 0);
  el.classList.add('swipe-revealed');
  el.style.setProperty('--swipe-progress', '1');
  el.style.setProperty('--swipe-button-width', width + 'px');
  reveal.style.background = dx > 0 ? '#2d7d32' : '#c62828';
  reveal.setAttribute('aria-hidden', 'false');
  btn.disabled = false; btn.tabIndex = 0;
  // Do not let the click synthesized by the original swipe invoke this button.
  // Only a new press or a keyboard-generated click is allowed.
  el.querySelector('.cardInner').style.transform = `translateX(${dx > 0 ? width : -width}px)`;
  refreshRevealTimer();
}

function showUndo(message, undo) {
  const toast = document.createElement('div');
  toast.className = 'undoToast';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.textContent = message;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Undo';
  toast.append(status, button);
  $('#undoToasts').append(toast);
  const timer = setTimeout(() => toast.remove(), UNDO_MS);
  button.onclick = async () => {
    clearTimeout(timer);
    button.disabled = true;
    try {
      await undo();
      toast.remove();
      await load();
      if ($('#archive').open) await showArchive();
    } catch(err) {
      toast.remove();
      alert('Could not undo: ' + err.message);
      await load().catch(() => {});
    }
  };
}

async function performCardRemoval(id, action) {
  if (action === 'archive') {
    await api('/api/cards/' + id, { method: 'PATCH', body: JSON.stringify({ archived: 1 }) });
    return () => api('/api/cards/' + id, { method: 'PATCH', body: JSON.stringify({ archived: 0 }) });
  }
  const result = await api('/api/cards/' + id + '/delete-with-undo', { method: 'POST', body: '{}' });
  return () => api('/api/cards/' + id + '/undo-delete', { method: 'POST', body: JSON.stringify({ token: result.token }) });
}

const boardThemes = [
  { id: 'sand', name: 'Sand', board: '#f4f1ea', stack: '#e7e2d8' },
  { id: 'sage', name: 'Sage', board: '#eef1e8', stack: '#d9e0cf' },
  { id: 'bluegray', name: 'Blue gray', board: '#eef2f4', stack: '#d8e0e5' },
  { id: 'rose', name: 'Dusty rose', board: '#f5efef', stack: '#e8dada' },
  { id: 'warmgray', name: 'Warm gray', board: '#f2f1ef', stack: '#dedbd6' },
  { id: 'clay', name: 'Clay', board: '#f4eee9', stack: '#e6d6ca' }
];

async function loadBoards() {
  boards = await api('/api/boards');
  if (!boards.length) {
    const b = await api('/api/boards', { method: 'POST', body: JSON.stringify({ name: 'Untitled Board' }) });
    boards = [b];
  }
  if (!currentBoardId || !boards.some(b => b.id === currentBoardId)) currentBoardId = boards[0].id;
  localStorage.setItem('miniboard-current-board', currentBoardId);
  renderBoardSwitcher();
}

async function load() {
  await loadBoards();
  board = await api(`/api/board?board_id=${currentBoardId}`);
  $('#boardName').value = board.name;
  applyBoardTheme(board.theme || 'sand');
  renderColorPalette();
  render();
}

function renderBoardSwitcher() {
  const root = $('#boardSwitcher');
  root.innerHTML = '';
  boards.forEach(b => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `boardSwitchOption${b.id === currentBoardId ? ' current' : ''}`;
    btn.textContent = b.name;
    btn.onclick = async e => {
      e.stopPropagation();
      if (active) await saveNow();
      currentBoardId = b.id;
      localStorage.setItem('miniboard-current-board', currentBoardId);
      root.classList.remove('open');
      $('#search').value = '';
      await load();
    };
    root.append(btn);
  });
  const sep = document.createElement('div');
  sep.className = 'boardSwitcherSep';
  root.append(sep);
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'newBoardOption';
  add.textContent = '+ New Board';
  add.onclick = async e => {
    e.stopPropagation();
    const created = await api('/api/boards', { method: 'POST', body: JSON.stringify({ name: 'Untitled Board', theme: board?.theme || 'sand' }) });
    currentBoardId = created.id;
    localStorage.setItem('miniboard-current-board', currentBoardId);
    root.classList.remove('open');
    $('#search').value = '';
    await load();
  };
  root.append(add);
}

function render() {
  const root = $('#board');
  const query = $('#search').value.trim().toLowerCase();
  dismissRevealedSwipe();
  root.innerHTML = '';
  const renderedStacks = [];

  board.stacks.forEach(s => {
    const visible = s.cards.filter(c => !query || `${c.title} ${plainBody(c.body)}`.toLowerCase().includes(query));
    if (query && !visible.length) return;

    const el = document.createElement('section');
    el.className = 'stack';
    el.draggable = false;
    el.dataset.sid = s.id;
    el.innerHTML = `<div class="stackHead"><span class="stackGrab" title="Drag stack" aria-hidden="true">⋮⋮</span><input class="stackTitle" value="${esc(s.title)}"><div class="stackMenuWrap"><button class="stackMenu" title="Stack options" aria-label="Stack options">…</button><div class="stackMenuPopup"><button class="stackArchiveAll">Archive all cards</button><button class="stackArchive">Archive</button><button class="stackDelete">Delete</button></div></div></div><div class="cards"></div><button class="addCard">+ Add card</button>`;

    const cards = el.querySelector('.cards');
    visible.forEach(c => {
      const x = document.createElement('div');
      x.className = 'card';
      x.draggable = false;
      x.dataset.cid = c.id;
      x.innerHTML = `<div class="cardSwipeReveal" aria-hidden="true"><button type="button" class="swipeArchiveLabel swipeAction" data-action="archive" disabled tabindex="-1">Archive</button><button type="button" class="swipeDeleteLabel swipeAction" data-action="delete" disabled tabindex="-1">Delete</button></div><div class="cardInner"><div class="cardText"><div class="cardName">${escHtml(c.title)}</div>${c.body ? `<div class="cardPreview">${escHtml(plainBody(c.body)).slice(0, 120)}</div>` : ''}</div></div>`;
      x.onclick = e => {
        if (e.target.closest('.swipeAction')) return;
        if (suppressNextCardClick || Date.now() < suppressClickUntil) {
          suppressNextCardClick = false;
          e.preventDefault(); e.stopPropagation(); return;
        }
        openCard(c);
      };
      cards.append(x);
    });

    const cardMarker = document.createElement('div');
    cardMarker.className = 'cardDropMarker';
    cards.append(cardMarker);

    const setCardSlot = y => {
      if (drag?.type !== 'card' || query) return;
      const els = [...cards.querySelectorAll('.card')].filter(x => +x.dataset.cid !== drag.id);
      let slot = els.length;
      for (let i = 0; i < els.length; i++) {
        const r = els[i].getBoundingClientRect();
        if (y < r.top + r.height / 2) { slot = i; break; }
      }
      let top;
      if (!els.length) top = 0;
      else if (slot === 0) top = els[0].offsetTop - 5;
      else if (slot === els.length) top = els.at(-1).offsetTop + els.at(-1).offsetHeight + 5;
      else top = (els[slot - 1].offsetTop + els[slot - 1].offsetHeight + els[slot].offsetTop) / 2;
      cardMarker.style.top = top + 'px';
      cardMarker.classList.add('show');
      cardMarker.dataset.slot = slot;
    };

    cards.ondragover = e => { if (drag?.type === 'card') { e.preventDefault(); setCardSlot(e.clientY); } };
    cards.ondragleave = e => { if (!cards.contains(e.relatedTarget)) cardMarker.classList.remove('show'); };
    cards.ondrop = async e => {
      if (drag?.type !== 'card') return;
      e.preventDefault();
      const moved = drag.id;
      const slot = Number(cardMarker.dataset.slot ?? 0);
      const ids = s.cards.filter(c => c.id !== moved).map(c => c.id);
      ids.splice(slot, 0, moved);
      cardMarker.classList.remove('show');
      drag = null;
      await api('/api/cards/' + moved, { method: 'PATCH', body: JSON.stringify({ stack_id: s.id, pos: slot }) });
      for (let i = 0; i < ids.length; i++) await api('/api/cards/' + ids[i], { method: 'PATCH', body: JSON.stringify({ stack_id: s.id, pos: i }) });
      await normalize();
    };

    el.querySelector('.stackTitle').onchange = e => api('/api/stacks/' + s.id, { method: 'PATCH', body: JSON.stringify({ title: e.target.value || 'Untitled' }) });
    el.querySelector('.stackMenu').onclick = e => {
      e.stopPropagation();
      document.querySelectorAll('.stackMenuPopup.open').forEach(m => { if (m !== el.querySelector('.stackMenuPopup')) m.classList.remove('open'); });
      el.querySelector('.stackMenuPopup').classList.toggle('open');
    };
    el.querySelector('.stackArchiveAll').onclick = async e => {
      e.stopPropagation();
      if (confirm(`Archive all cards in “${s.title}”? The stack itself will remain.`)) {
        try {
          await api('/api/stacks/' + s.id + '/archive-cards', { method: 'POST', body: JSON.stringify({}) });
          await load();
        } catch (err) {
          alert('Could not archive the cards: ' + err.message);
        }
      }
    };
    el.querySelector('.stackArchive').onclick = async e => {
      e.stopPropagation();
      if (confirm('Archive this stack? Its cards will be hidden with it.')) {
        await api('/api/stacks/' + s.id, { method: 'PATCH', body: JSON.stringify({ archived: 1 }) });
        load();
      }
    };
    el.querySelector('.stackDelete').onclick = async e => {
      e.stopPropagation();
      if (confirm(`Permanently delete stack “${s.title}” and all of its cards?`)) {
        await api('/api/stacks/' + s.id, { method: 'DELETE' });
        load();
      }
    };
    el.querySelector('.addCard').onclick = async () => {
      const r = await api('/api/cards', { method: 'POST', body: JSON.stringify({ stack_id: s.id, title: 'Untitled' }) });
      await load();
      const c = findCard(Number(r.lastInsertRowid));
      if (c) openCard(c, { isNew: true });
    };

    root.append(el);
    renderedStacks.push(el);
  });

  if (!query) {
    const add = document.createElement('button');
    add.className = 'addStackColumn';
    add.type = 'button';
    add.textContent = '+ Add stack';
    add.onclick = async () => {
      await api('/api/stacks', { method: 'POST', body: JSON.stringify({ title: 'Untitled', board_id: currentBoardId }) });
      load();
    };
    root.append(add);
  }

  const marker = document.createElement('div');
  marker.className = 'stackDropMarker';
  root.append(marker);
}

function findCard(id) {
  for (const s of board.stacks) {
    const c = s.cards.find(c => c.id === id);
    if (c) return c;
  }
}

async function normalize() {
  await load();
  for (let i = 0; i < board.stacks.length; i++) {
    await api('/api/stacks/' + board.stacks[i].id, { method: 'PATCH', body: JSON.stringify({ pos: i }) });
    for (let j = 0; j < board.stacks[i].cards.length; j++) await api('/api/cards/' + board.stacks[i].cards[j].id, { method: 'PATCH', body: JSON.stringify({ pos: j }) });
  }
  await load();
}

function openCard(c, { isNew = false } = {}) {
  active = c;
  $('#cardTitle').value = c.title;
  const body = normalizeOldBody(c.body || '');
  $('#markdownEditor').value = body;
  active.body = body;
  renderMoveMenu();
  renderMarkdown();
  setEditing(false);
  $('#editor').showModal();
  if (isNew) {
    requestAnimationFrame(() => {
      const title = $('#cardTitle');
      title.focus();
      title.select();
    });
  }
}

function setEditing(on) {
  $('#editor').classList.toggle('editing', on);
  if (on) $('#markdownEditor').focus(); else renderMarkdown();
}

function renderMarkdown() {
  const md = $('#markdownEditor').value || '';
  const html = window.marked ? marked.parse(md, { gfm: true, breaks: true }) : escHtml(md).replaceAll('\n', '<br>');
  $('#markdownPreview').innerHTML = window.DOMPurify ? DOMPurify.sanitize(html, { ADD_ATTR: ['target'] }) : html;
  $('#markdownPreview').querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
}

async function saveNow() {
  clearTimeout(saveTimer);
  if (!active) return;
  active.title = $('#cardTitle').value || 'Untitled';
  active.body = $('#markdownEditor').value;
  await api('/api/cards/' + active.id, { method: 'PATCH', body: JSON.stringify({ title: active.title, body: active.body }) });
  render();
}

function schedule() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 350); }

$('#cardTitle').oninput = schedule;
$('#cardTitle').onkeydown = e => {
  if (e.key === 'Tab' && !e.shiftKey) {
    e.preventDefault();
    setEditing(true);
  }
};
$('#markdownEditor').oninput = schedule;
$('#markdownPreview').onclick = e => { if (!e.target.closest('a')) setEditing(true); };
$('#markdownPreview').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); setEditing(true); } };
$('#doneEditing').onclick = async () => { await saveNow(); setEditing(false); };
$('#markdownEditor').onkeydown = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); saveNow(); setEditing(false); } };
$('#editor').addEventListener('click', e => { if (e.target === $('#editor')) $('#editor').close(); });
$('#editor').addEventListener('close', async () => { if (active) await saveNow(); active = null; setEditing(false); });

function renderMoveMenu() {
  const menu = $('#moveCardMenu');
  if (!menu || !active) return;
  menu.innerHTML = board.stacks.map(s => `<button type="button" class="moveStackOption${s.id === active.stack_id ? ' current' : ''}" data-sid="${s.id}">${escHtml(s.title)}${s.id === active.stack_id ? ' ✓' : ''}</button>`).join('');
  menu.querySelectorAll('.moveStackOption').forEach(btn => btn.onclick = async e => {
    e.stopPropagation();
    const target = Number(btn.dataset.sid);
    if (!active || target === active.stack_id) { menu.classList.remove('open'); return; }
    await saveNow();
    const dest = board.stacks.find(s => s.id === target);
    const pos = dest ? dest.cards.length : 0;
    const id = active.id;
    await api('/api/cards/' + id, { method: 'PATCH', body: JSON.stringify({ stack_id: target, pos }) });
    await load();
    const moved = findCard(id);
    if (moved) { active = moved; renderMoveMenu(); }
    menu.classList.remove('open');
  });
}

$('#moveCardButton').onclick = e => { e.stopPropagation(); $('#cardMoreMenu')?.classList.remove('open'); renderMoveMenu(); $('#moveCardMenu').classList.toggle('open'); };
$('#cardMoreButton').onclick = e => { e.stopPropagation(); $('#moveCardMenu')?.classList.remove('open'); $('#cardMoreMenu').classList.toggle('open'); };
async function removeOpenCard(action) {
  if (!active) return;
  if (action === 'archive' && !confirm('Archive this card?')) return;
  if (action === 'delete' && !confirm(`Delete card “${$('#cardTitle').value || 'Untitled'}”? You can undo for five seconds.`)) return;
  const id = active.id;
  try {
    await saveNow();
    const undo = await performCardRemoval(id, action);
    active = null;
    $('#editor').close();
    showUndo(action === 'archive' ? 'Card archived' : 'Card deleted', undo);
    await load();
  } catch(err) { alert('Could not update card: ' + err.message); }
}
$('#archiveCard').onclick = () => removeOpenCard('archive');
$('#deleteCard').onclick = () => removeOpenCard('delete');

function insertAtCursor(text) {
  const e = $('#markdownEditor');
  const a = e.selectionStart ?? e.value.length, b = e.selectionEnd ?? a;
  e.value = e.value.slice(0, a) + text + e.value.slice(b);
  e.selectionStart = e.selectionEnd = a + text.length;
  schedule();
}
async function imageFile(file) {
  if (!file?.type?.startsWith('image/')) return;
  const fd = new FormData(); fd.append('image', file);
  const r = await fetch('/api/upload', { method: 'POST', body: fd });
  const { url } = await r.json();
  const name = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
  insertAtCursor(`\n![${name}](${url})\n`);
}
$('#markdownEditor').ondragover = e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) e.preventDefault(); };
$('#markdownEditor').ondrop = async e => { if (e.dataTransfer.files.length) { e.preventDefault(); for (const f of e.dataTransfer.files) await imageFile(f); } };
$('#markdownEditor').onpaste = async e => { for (const x of e.clipboardData.items) if (x.type.startsWith('image/')) { e.preventDefault(); await imageFile(x.getAsFile()); break; } };

$('#search').oninput = render;
$('#boardMenu').onclick = e => { e.stopPropagation(); $('#boardMenuPopup').classList.toggle('open'); };
$('#archiveView').onclick = () => { $('#boardMenuPopup').classList.remove('open'); showArchive(); };

async function showArchive() {
  const a = await api(`/api/archive?board_id=${currentBoardId}`), root = $('#archiveContents');
  root.innerHTML = '';
  const h = document.createElement('h3'); h.textContent = 'Cards'; root.append(h);
  if (!a.cards.length) root.append(Object.assign(document.createElement('p'), { textContent: 'No archived cards.' }));
  a.cards.forEach(c => root.append(archiveRow(c.title, `from ${c.stack_title}`, async () => {
    await api('/api/cards/' + c.id, { method: 'PATCH', body: JSON.stringify({ archived: 0 }) }); showArchive(); load();
  }, async () => { if (confirm('Permanently delete this card?')) { await api('/api/cards/' + c.id, { method: 'DELETE' }); showArchive(); } })));
  const hs = document.createElement('h3'); hs.textContent = 'Stacks'; root.append(hs);
  if (!a.stacks.length) root.append(Object.assign(document.createElement('p'), { textContent: 'No archived stacks.' }));
  a.stacks.forEach(s => root.append(archiveRow(s.title, '', async () => {
    await api('/api/stacks/' + s.id, { method: 'PATCH', body: JSON.stringify({ archived: 0 }) }); showArchive(); load();
  }, async () => { if (confirm('Permanently delete this stack and all its cards?')) { await api('/api/stacks/' + s.id, { method: 'DELETE' }); showArchive(); } })));
  if (!$('#archive').open) $('#archive').showModal();
}

function archiveRow(title, sub, restore, del) {
  const r = document.createElement('div'); r.className = 'archiveRow';
  r.innerHTML = `<div><strong>${escHtml(title)}</strong>${sub ? `<small>${escHtml(sub)}</small>` : ''}</div>`;
  const a = document.createElement('button'); a.textContent = 'Restore'; a.className = 'secondary'; a.onclick = restore;
  const d = document.createElement('button'); d.textContent = 'Delete'; d.className = 'stackDelete'; d.onclick = del;
  r.append(a, d); return r;
}

function applyBoardTheme(id) {
  const t = boardThemes.find(x => x.id === id) || boardThemes[0];
  document.documentElement.style.setProperty('--board-bg', t.board);
  document.documentElement.style.setProperty('--stack-bg', t.stack);
  document.documentElement.style.setProperty('--header-bg', t.stack);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.board);
  document.querySelectorAll('.colorChoice').forEach(b => b.classList.toggle('selected', b.dataset.theme === t.id));
}

function renderColorPalette() {
  const root = $('#colorPalette');
  if (!root) return;
  const current = board?.theme || 'sand';
  root.innerHTML = boardThemes.map(t => `<button type="button" class="colorChoice${t.id === current ? ' selected' : ''}" data-theme="${t.id}" title="${t.name}" aria-label="${t.name}" style="--choice-board:${t.board};--choice-stack:${t.stack}"></button>`).join('');
  root.querySelectorAll('.colorChoice').forEach(btn => btn.onclick = async e => {
    e.stopPropagation();
    board.theme = btn.dataset.theme;
    applyBoardTheme(board.theme);
    document.querySelectorAll('.colorChoice').forEach(b => b.classList.toggle('selected', b === btn));
    await api('/api/boards/' + currentBoardId, { method: 'PATCH', body: JSON.stringify({ theme: board.theme }) });
    const b = boards.find(x => x.id === currentBoardId); if (b) b.theme = board.theme;
  });
}

$('#colorsButton').onclick = e => { e.stopPropagation(); $('#colorPalette').classList.toggle('open'); };

$('#miniBoardButton').onclick = e => {
  e.stopPropagation();
  renderBoardSwitcher();
  $('#boardSwitcher').classList.toggle('open');
};

$('#boardName').onchange = async e => {
  const name = e.target.value.trim() || 'Untitled Board';
  e.target.value = name;
  board.name = name;
  await api('/api/boards/' + currentBoardId, { method: 'PATCH', body: JSON.stringify({ name }) });
  const b = boards.find(x => x.id === currentBoardId); if (b) b.name = name;
  renderBoardSwitcher();
};

$('#deleteBoard').onclick = async e => {
  e.stopPropagation();
  const name = board?.name || 'this board';
  if (!confirm(`Delete “${name}”? This will permanently delete all stacks and cards on this board.`)) return;
  await api('/api/boards/' + currentBoardId, { method: 'DELETE' });
  boards = await api('/api/boards');
  if (!boards.length) {
    const created = await api('/api/boards', { method: 'POST', body: JSON.stringify({ name: 'Untitled Board', theme: 'sand' }) });
    boards = [created];
  }
  currentBoardId = boards[0].id;
  localStorage.setItem('miniboard-current-board', currentBoardId);
  $('#boardMenuPopup').classList.remove('open');
  $('#search').value = '';
  await load();
};

function normalizeOldBody(s) {
  if (!s || !/<[a-z][\s\S]*>/i.test(s)) return s;
  const d = document.createElement('div'); d.innerHTML = s;
  d.querySelectorAll('img').forEach(img => img.replaceWith(`\n![image](${img.getAttribute('src') || ''})\n`));
  d.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  d.querySelectorAll('div,p').forEach(el => el.append('\n'));
  return d.textContent.replace(/\n{3,}/g, '\n\n').trim();
}
function plainBody(s) {
  const x = normalizeOldBody(s || '');
  return x.replace(/!\[[^\]]*\]\([^)]*\)/g, ' image ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_#>`~-]/g, ' ').replace(/\s+/g, ' ').trim();
}
function esc(s) { return String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'); }
function escHtml(s) { return esc(s).replaceAll("'", '&#39;'); }

document.addEventListener('click', e => {
  if ((suppressNextCardClick || Date.now() < suppressClickUntil) && e.target.closest('.card')) { suppressNextCardClick = false; e.preventDefault(); e.stopPropagation(); return; }
  if (!e.target.closest('.stackMenuWrap')) document.querySelectorAll('.stackMenuPopup.open').forEach(m => m.classList.remove('open'));
  if (!e.target.closest('.boardMenuWrap')) $('#boardMenuPopup')?.classList.remove('open');
  if (!e.target.closest('.moveMenuWrap')) $('#moveCardMenu')?.classList.remove('open');
  if (!e.target.closest('.cardMoreWrap')) $('#cardMoreMenu')?.classList.remove('open');
  if (!e.target.closest('.boardSwitcherWrap')) $('#boardSwitcher')?.classList.remove('open');
});

async function animateCardAction(el, direction) {
  if (!el) return;
  const inner = el.querySelector('.cardInner');
  const sign = direction === 'right' ? 1 : -1;
  const h = el.getBoundingClientRect().height;
  el.classList.add('swipe-committing');
  if (inner) {
    inner.style.transition = 'transform 220ms cubic-bezier(.18,.9,.28,1), opacity 210ms ease';
    inner.style.transform = `translateX(${sign * 125}%) scale(.985)`;
    inner.style.opacity = '0';
  }
  // Give the action a brief, visible "completion" beat before the card collapses away.
  el.style.height = h + 'px';
  el.style.transition = 'transform 140ms cubic-bezier(.2,.9,.25,1), opacity 180ms ease, height 220ms ease 120ms, margin 220ms ease 120ms';
  el.style.transform = 'scale(1.015)';
  await new Promise(resolve => setTimeout(resolve, 115));
  el.style.transform = 'scale(.98)';
  el.style.opacity = '0';
  el.style.height = '0px';
  el.style.marginTop = '0';
  el.style.marginBottom = '0';
  await new Promise(resolve => setTimeout(resolve, 245));
}

// Gesture interactions: quick horizontal card motion swipes; press-and-hold lifts a card for moving.
(function enableUnifiedDragging() {
  let p = null, ghost = null, holdTimer = null, edgeFrame = 0, busy = false;
  const HOLD_MS = 360;
  const HOLD_SLOP = 7;
  const clearHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
  const clearMarkers = () => document.querySelectorAll('.cardDropMarker.show,.stackDropMarker.show').forEach(x => x.classList.remove('show'));
  const swipeColor = (direction, progress) => {
    const a = direction > 0 ? [202,220,203] : [239,193,188];
    const b = direction > 0 ? [45,125,50] : [198,40,40];
    const t = Math.max(0, Math.min(1, progress));
    return `rgb(${Math.round(a[0]+(b[0]-a[0])*t)},${Math.round(a[1]+(b[1]-a[1])*t)},${Math.round(a[2]+(b[2]-a[2])*t)})`;
  };
  const stopEdgeScroll = () => {
    cancelAnimationFrame(edgeFrame); edgeFrame = 0;
    $('#board').classList.remove('gesture-moving');
  };
  const cleanup = () => {
    clearHold();
    const q = p; p = null; drag = null;
    stopEdgeScroll();
    ghost?.remove(); ghost = null;
    if (q?.type === 'cardswipe') resetSwipeVisuals(q.el);
    q?.el?.classList.remove('dragging','lift-pending');
    clearMarkers();
    if (q?.source === 'pointer') {
      try { q.el.releasePointerCapture(q.pointerId); } catch {}
    }
  };
  const moveGhost = (x,y) => {
    if (ghost) {
      ghost.style.left=(x-p.offsetX)+'px';
      ghost.style.top=(y-p.offsetY)+'px';
    }
  };
  const makeGhost = (el,x,y) => {
    const r=el.getBoundingClientRect();
    ghost=el.cloneNode(true);
    ghost.classList.remove('dragging','lift-pending');
    ghost.classList.add('touchGhost','cardLiftGhost');
    ghost.setAttribute('aria-hidden','true');
    ghost.style.width=r.width+'px'; ghost.style.height=r.height+'px';
    document.body.append(ghost); moveGhost(x,y);
  };
  const activateMove = () => {
    if (!p || p.active) return;
    clearHold();
    p.active=true;
    p.type = p.type === 'cardpending' ? 'cardmove' : p.type;
    drag={type:p.type==='cardmove'?'card':'stack',id:p.id};
    p.el.classList.remove('lift-pending');
    p.el.classList.add('dragging');
    $('#board').classList.add('gesture-moving');
    makeGhost(p.el,p.x,p.y);
    if (p.source === 'pointer') {
      try { p.el.setPointerCapture(p.pointerId); } catch {}
    }
    if(p.pointerType!=='mouse') navigator.vibrate?.(15);
    edgeFrame=requestAnimationFrame(edgeScroll);
  };
  const cardSlot = (cards,y,id) => {
    const els=[...cards.querySelectorAll('.card')].filter(x=>+x.dataset.cid!==id);
    let slot=els.length;
    for(let i=0;i<els.length;i++){const r=els[i].getBoundingClientRect(); if(y<r.top+r.height/2){slot=i;break}}
    const marker=cards.querySelector('.cardDropMarker'); if(!marker)return slot;
    let top;
    if(!els.length)top=0;
    else if(slot===0)top=els[0].offsetTop-5;
    else if(slot===els.length)top=els.at(-1).offsetTop+els.at(-1).offsetHeight+5;
    else top=(els[slot-1].offsetTop+els[slot-1].offsetHeight+els[slot].offsetTop)/2;
    marker.style.top=top+'px'; marker.dataset.slot=slot; marker.classList.add('show'); return slot;
  };
  const stackSlot = x => {
    const root=$('#board'); const els=[...root.querySelectorAll('.stack')].filter(el=>+el.dataset.sid!==p.id);
    let slot=els.length;
    for(let i=0;i<els.length;i++){const r=els[i].getBoundingClientRect(); if(x<r.left+r.width/2){slot=i;break}}
    const marker=root.querySelector('.stackDropMarker'); if(!marker)return slot;
    let left;
    if(!els.length)left=8;
    else if(slot===0)left=els[0].offsetLeft-5;
    else if(slot===els.length)left=els.at(-1).offsetLeft+els.at(-1).offsetWidth+5;
    else left=(els[slot-1].offsetLeft+els[slot-1].offsetWidth+els[slot].offsetLeft)/2;
    marker.style.left=left+'px'; marker.dataset.slot=slot; marker.classList.add('show'); return slot;
  };

  // Touch owns the entire gesture from touchstart. Do not wait until a long
  // press to capture: Safari may otherwise start scrolling and cancel it.
  let armedAction = null;
  const handleSwipePress = target => {
    armedAction = null;
    if (!revealedSwipe) return;
    const btn = target.closest('.swipeAction');
    if (btn && revealedSwipe.el.contains(btn) && !btn.disabled) {
      armedAction = btn;
      refreshRevealTimer();
    } else {
      dismissRevealedSwipe();
    }
  };
  document.addEventListener('click', async e => {
    const btn = e.target.closest('.swipeAction');
    if (!btn) {
      if (revealedSwipe && !revealedSwipe.el.contains(e.target)) dismissRevealedSwipe();
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    const q = revealedSwipe;
    const armed = armedAction === btn || e.detail === 0;
    armedAction = null;
    if (!q || busy || !armed || btn.disabled || !q.el.contains(btn) || btn.dataset.action !== q.action) return;
    if (q.action === 'delete' && !confirm('Delete this card? You can undo for five seconds.')) {
      dismissRevealedSwipe();
      return;
    }
    // Remove the timer and disable the action while the removal is running.
    clearTimeout(revealedTimer);
    revealedSwipe = null;
    btn.disabled = true; btn.tabIndex = -1;
    q.el.classList.remove('swipe-revealed');
    busy = true;
    try {
      const undo = await performCardRemoval(q.id, q.action);
      await animateCardAction(q.el, q.action === 'archive' ? 'right' : 'left');
      showUndo(q.action === 'archive' ? 'Card archived' : 'Card deleted', undo);
      await load();
    } catch(err) {
      resetSwipeVisuals(q.el);
      alert('Could not update card: ' + err.message);
      await load().catch(()=>{});
    } finally { busy = false; }
  }, true);

  const begin = (target, x, y, id, source, pointerType) => {
    if (p || busy || target.closest('button,textarea,a')) return false;
    const card = target.closest('.card');
    const head = target.closest('.stackHead');
    const searching = Boolean($('#search').value.trim());
    const el = card || (!searching && head && !target.closest('input') ? head.closest('.stack') : null);
    if (!el || (searching && source === 'pointer')) return false;
    if (source === 'touch' && !card && !target.closest('.stackGrab')) return false;
    suppressClickUntil=0; suppressNextCardClick=false;
    const rect = el.getBoundingClientRect();
    p={pointerId:id,source,pointerType,type:card?'cardpending':'stack',
      id:+(card?el.dataset.cid:el.dataset.sid),el,startX:x,startY:y,x,y,
      offsetX:x-rect.left,offsetY:y-rect.top,active:false,slot:null,targetStack:null,
      dx:0,ready:false,searching, scrollStart:window.scrollY};
    if (card && !searching) {
      el.classList.add('lift-pending');
      const q=p;
      holdTimer=setTimeout(()=>{
        if(p===q && q.type==='cardpending' && !q.active) activateMove();
      },HOLD_MS);
    }
    return true;
  };
  const updateDrop = () => {
    if (!p?.active) return;
    if (p.type==='cardmove') {
      const under=document.elementFromPoint(p.x,p.y);
      const cards=under?.closest('.cards')||under?.closest('.stack')?.querySelector('.cards');
      clearMarkers();
      p.targetStack=cards ? +cards.closest('.stack').dataset.sid : null;
      p.slot=cards ? cardSlot(cards,p.y,p.id) : null;
    } else if(p.type==='stack') {
      p.slot=stackSlot(p.x);
    }
  };
  // Keep scrolling at the edge even when the finger is held still.
  function edgeScroll() {
    if(!p?.active || !['cardmove','stack'].includes(p.type)) return;
    const root=$('#board'), r=root.getBoundingClientRect();
    const edge=48;
    const left=Math.max(0,r.left), right=Math.min(innerWidth,r.right);
    const speed=p.x<left+edge ? -Math.min(18,(left+edge-p.x)*.35)
      : p.x>right-edge ? Math.min(18,(p.x-right+edge)*.35) : 0;
    const prev=root.scrollLeft, prevY=window.scrollY;
    if(speed) root.scrollLeft+=speed;
    if(p.type==='cardmove') {
      const top=$('header').getBoundingClientRect().bottom;
      const dy=p.y<top+edge ? -Math.min(15,(top+edge-p.y)*.35)
        : p.y>innerHeight-edge ? Math.min(15,(p.y-innerHeight+edge)*.35) : 0;
      if(dy) window.scrollBy(0,dy);
    }
    if(prev!==root.scrollLeft || prevY!==window.scrollY) updateDrop();
    edgeFrame=requestAnimationFrame(edgeScroll);
  }

  const move = (x,y) => {
    if(!p)return;
    p.x=x; p.y=y;
    const dx=x-p.startX, dy=y-p.startY;
    const dist=Math.hypot(dx,dy);

    if (p.type==='cardpending') {
      if (dist < (p.source==='touch' ? 10 : HOLD_SLOP)) return;
      clearHold();
      p.el.classList.remove('lift-pending');
      if (!p.searching && Math.abs(dx) > Math.abs(dy)*1.05) {
        p.type='cardswipe'; p.active=true;
        p.el.classList.add('swiping');
        if(p.source==='pointer') {
          try { p.el.setPointerCapture(p.pointerId); } catch {}
        }
      } else if(p.source==='touch') {
        // Card-origin vertical swipes are ordinary page scrolling, not card
        // movement. The browser can't cancel an already owned touch.
        p.type=p.searching && Math.abs(dx)>Math.abs(dy) ? 'boardpan' : 'scroll';
        p.boardScrollStart=$('#board').scrollLeft;
      } else {
        suppressClickUntil=Date.now()+500;
        cleanup(); return;
      }
    }
    if(p.type==='scroll') { window.scrollTo(0,p.scrollStart-dy); return; }
    if(p.type==='boardpan') { $('#board').scrollLeft=p.boardScrollStart-dx; return; }

    if (p?.type==='cardswipe') {
      const width=p.el.getBoundingClientRect().width;
      const max=Math.min(110,Math.max(88,width*.36));
      const shown=Math.max(-max,Math.min(max,dx));
      const progress=Math.min(1,Math.abs(shown)/max);
      const commitAt=.40;
      const ready=progress>=commitAt;
      if (ready && !p.ready && p.pointerType!=='mouse') navigator.vibrate?.(12);
      p.ready=ready;
      p.dx=shown; p.maxSwipe=max; p.commitAt=commitAt;
      const inner=p.el.querySelector('.cardInner');
      if(inner) inner.style.transform=`translateX(${shown}px)`;
      p.el.style.setProperty('--swipe-progress',progress.toFixed(3));
      p.el.style.setProperty('--swipe-button-width',max+'px');
      const reveal=p.el.querySelector('.cardSwipeReveal');
      if(reveal) reveal.style.background=swipeColor(shown>=0?1:-1,progress);
      p.el.classList.toggle('swipe-archive',shown>0);
      p.el.classList.toggle('swipe-delete',shown<0);
      p.el.classList.toggle('swipe-ready',ready);
      return;
    }

    if(!p)return;
    if(!p.active){ if(dist<4)return; activateMove(); }
    moveGhost(x,y);
    updateDrop();
  };

  const finish = async () => {
    if(!p)return;
    clearHold();
    const q=p;
    p=null; drag=null;
    stopEdgeScroll();
    if(q.source==='pointer') {
      try { q.el.releasePointerCapture(q.pointerId); } catch {}
    }
    if(q.type==='cardpending' && !q.active){
      q.el.classList.remove('lift-pending');
      if(q.source==='touch') q.el.click();
      return;
    }
    if(q.type==='scroll'||q.type==='boardpan')return;
    if(q.type==='cardswipe'){
      suppressClickUntil=Date.now()+500;
      const max=q.maxSwipe || 96;
      if (Math.abs(q.dx) >= max*.40) {
        revealSwipe(q.el, q.id, q.dx, max);
      } else {
        resetSwipeVisuals(q.el);
      }
      return;
    }

    if(!q.active){return;}
    suppressClickUntil=Date.now()+500; busy=true;
    ghost?.remove(); ghost=null;
    q.el.classList.remove('dragging','lift-pending');
    clearMarkers(); p=null; drag=null;

    try {
      if(q.type==='cardmove'&&q.targetStack!=null){
        const dest=board.stacks.find(s=>s.id===q.targetStack);
        const ids=(dest?.cards||[]).filter(c=>c.id!==q.id).map(c=>c.id);
        const slot=Math.min(q.slot??ids.length,ids.length);
        ids.splice(slot,0,q.id);
        for(let i=0;i<ids.length;i++) await api('/api/cards/'+ids[i],{method:'PATCH',body:JSON.stringify({stack_id:q.targetStack,pos:i})});
        await normalize();
      } else if(q.type==='stack' && q.slot!=null){
        const ids=board.stacks.map(s=>s.id).filter(id=>id!==q.id);
        const slot=Math.min(q.slot??ids.length,ids.length);
        ids.splice(slot,0,q.id);
        for(let i=0;i<ids.length;i++) await api('/api/stacks/'+ids[i],{method:'PATCH',body:JSON.stringify({pos:i})});
        await load();
      }
    } catch(err){
      console.error('Drag failed',err); alert('Could not move item: '+err.message); await load().catch(()=>{});
    } finally { busy=false; }
  };

  // Pointer events are for mouse/pen only. iOS touch events are deliberately
  // handled separately so delayed capture and browser panning cannot compete.
  document.addEventListener('pointerdown', e => {
    if(e.pointerType==='touch'||e.button!==0||!e.isPrimary)return;
    handleSwipePress(e.target);
    begin(e.target,e.clientX,e.clientY,e.pointerId,'pointer',e.pointerType);
  });
  document.addEventListener('pointermove', e => {
    if(p?.source!=='pointer'||p.pointerId!==e.pointerId)return;
    move(e.clientX,e.clientY);
    if(p?.active && e.cancelable)e.preventDefault();
  },{passive:false});
  document.addEventListener('pointerup', e => {
    if(p?.source!=='pointer'||p.pointerId!==e.pointerId)return;
    if(p.active && e.cancelable)e.preventDefault();
    finish();
  });
  document.addEventListener('pointercancel', e => {
    if(p?.source==='pointer'&&p.pointerId===e.pointerId)cleanup();
  });

  const ownTouch = {capture:true,passive:false};
  document.addEventListener('touchstart', e => {
    if(p?.source==='touch') {
      if(e.cancelable)e.preventDefault();
      return;
    }
    if(e.touches.length!==1)return;
    handleSwipePress(e.target);
    if(busy && e.target.closest('.card,.stackGrab')) {
      if(e.cancelable)e.preventDefault();
      return;
    }
    const t=e.changedTouches[0];
    if(begin(e.target,t.clientX,t.clientY,t.identifier,'touch','touch')) {
      if(e.cancelable)e.preventDefault();
    }
  },ownTouch);
  document.addEventListener('touchmove', e => {
    if(p?.source!=='touch')return;
    const t=Array.from(e.changedTouches).find(t=>t.identifier===p.pointerId);
    if(!t)return;
    if(e.cancelable)e.preventDefault();
    move(t.clientX,t.clientY);
  },ownTouch);
  document.addEventListener('touchend', e => {
    if(p?.source!=='touch')return;
    const t=Array.from(e.changedTouches).find(t=>t.identifier===p.pointerId);
    if(!t)return;
    if(e.cancelable)e.preventDefault();
    finish();
  },ownTouch);
  document.addEventListener('touchcancel', e => {
    if(p?.source==='touch'&&Array.from(e.changedTouches).some(t=>t.identifier===p.pointerId))cleanup();
  },ownTouch);
  document.addEventListener('contextmenu', e => {
    if(e.target.closest('.card,.stackGrab')||p?.source==='touch')e.preventDefault();
  });
  window.addEventListener('blur', () => { if(p)cleanup(); dismissRevealedSwipe(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (revealedSwipe) { e.preventDefault(); dismissRevealedSwipe(); }
    if (!p) return;
    e.preventDefault();
    suppressClickUntil=Date.now()+500;
    cleanup();
  });

})();

load();
