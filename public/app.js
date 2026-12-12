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
let currentBoardId = Number(localStorage.getItem('miniboard-current-board')) || null;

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
  root.innerHTML = '';
  const renderedStacks = [];

  board.stacks.forEach(s => {
    const visible = s.cards.filter(c => !query || `${c.title} ${plainBody(c.body)}`.toLowerCase().includes(query));
    if (query && !visible.length) return;

    const el = document.createElement('section');
    el.className = 'stack';
    el.draggable = !query;
    el.dataset.sid = s.id;
    el.innerHTML = `<div class="stackHead"><input class="stackTitle" value="${esc(s.title)}"><div class="stackMenuWrap"><button class="stackMenu" title="Stack options" aria-label="Stack options">…</button><div class="stackMenuPopup"><button class="stackArchiveAll">Archive all cards</button><button class="stackArchive">Archive</button><button class="stackDelete">Delete</button></div></div></div><div class="cards"></div><button class="addCard">+ Add card</button>`;

    const cards = el.querySelector('.cards');
    visible.forEach(c => {
      const x = document.createElement('div');
      x.className = 'card';
      x.draggable = !query;
      x.dataset.cid = c.id;
      x.innerHTML = `<div class="cardName">${escHtml(c.title)}</div>${c.body ? `<div class="cardPreview">${escHtml(plainBody(c.body)).slice(0, 120)}</div>` : ''}`;
      x.onclick = () => openCard(c);
      x.ondragstart = e => { e.stopPropagation(); drag = { type: 'card', id: c.id }; x.classList.add('dragging'); };
      x.ondragend = () => { x.classList.remove('dragging'); document.querySelectorAll('.cardDropMarker.show').forEach(m => m.classList.remove('show')); };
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
      if (c) openCard(c);
    };

    el.ondragstart = e => { if (e.target === el) { drag = { type: 'stack', id: s.id }; requestAnimationFrame(() => el.classList.add('dragging')); } };
    el.ondragend = () => { el.classList.remove('dragging'); document.querySelector('.stackDropMarker')?.classList.remove('show'); };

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

  const setSlot = x => {
    if (drag?.type !== 'stack' || query) return;
    const els = renderedStacks.filter(el => +el.dataset.sid !== drag.id);
    let slot = els.length;
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (x < r.left + r.width / 2) { slot = i; break; }
    }
    let left;
    if (!els.length) left = 16;
    else if (slot === 0) left = els[0].offsetLeft - 7;
    else if (slot === els.length) left = els.at(-1).offsetLeft + els.at(-1).offsetWidth + 7;
    else left = (els[slot - 1].offsetLeft + els[slot - 1].offsetWidth + els[slot].offsetLeft) / 2;
    marker.style.left = left + 'px';
    marker.classList.add('show');
    marker.dataset.slot = slot;
  };

  root.ondragover = e => { if (drag?.type === 'stack') { e.preventDefault(); setSlot(e.clientX); } };
  root.ondragleave = e => { if (!root.contains(e.relatedTarget)) marker.classList.remove('show'); };
  root.ondrop = async e => {
    if (drag?.type !== 'stack') return;
    e.preventDefault();
    const moved = drag.id;
    const els = renderedStacks.filter(el => +el.dataset.sid !== moved);
    const slot = Number(marker.dataset.slot ?? els.length);
    const ids = els.map(el => +el.dataset.sid);
    ids.splice(slot, 0, moved);
    marker.classList.remove('show');
    drag = null;
    for (let i = 0; i < ids.length; i++) await api('/api/stacks/' + ids[i], { method: 'PATCH', body: JSON.stringify({ pos: i }) });
    await load();
  };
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

function openCard(c) {
  active = c;
  $('#cardTitle').value = c.title;
  const body = normalizeOldBody(c.body || '');
  $('#markdownEditor').value = body;
  active.body = body;
  renderMoveMenu();
  renderMarkdown();
  setEditing(false);
  $('#editor').showModal();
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
$('#archiveCard').onclick = async () => {
  if (active && confirm('Archive this card?')) {
    await api('/api/cards/' + active.id, { method: 'PATCH', body: JSON.stringify({ archived: 1 }) });
    active = null;
    $('#editor').close();
    load();
  }
};
$('#deleteCard').onclick = async () => {
  if (!active) return;
  const title = active.title || 'Untitled';
  if (!confirm(`Permanently delete card “${title}”?`)) return;
  const id = active.id;
  active = null;
  await api('/api/cards/' + id, { method: 'DELETE' });
  $('#editor').close();
  await load();
};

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
  if (!e.target.closest('.stackMenuWrap')) document.querySelectorAll('.stackMenuPopup.open').forEach(m => m.classList.remove('open'));
  if (!e.target.closest('.boardMenuWrap')) $('#boardMenuPopup')?.classList.remove('open');
  if (!e.target.closest('.moveMenuWrap')) $('#moveCardMenu')?.classList.remove('open');
  if (!e.target.closest('.cardMoreWrap')) $('#cardMoreMenu')?.classList.remove('open');
  if (!e.target.closest('.boardSwitcherWrap')) $('#boardSwitcher')?.classList.remove('open');
});

// Touch/pointer dragging for mobile Safari. A short hold starts a drag so taps still open cards.
(function enableTouchDragging() {
  let p = null, timer = null, ghost = null;
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const cleanup = () => {
    clearTimer(); ghost?.remove(); ghost = null;
    document.querySelectorAll('.dragging').forEach(x => x.classList.remove('dragging'));
    document.querySelectorAll('.cardDropMarker.show,.stackDropMarker.show').forEach(x => x.classList.remove('show'));
    p = null; drag = null;
  };
  const ghostFor = (el, x, y) => { ghost = el.cloneNode(true); ghost.classList.add('touchGhost'); const r = el.getBoundingClientRect(); ghost.style.width = r.width + 'px'; ghost.style.height = r.height + 'px'; document.body.append(ghost); moveGhost(x, y); };
  const moveGhost = (x, y) => { if (ghost) { ghost.style.left = (x - ghost.offsetWidth / 2) + 'px'; ghost.style.top = (y - 24) + 'px'; } };
  const cardSlot = (cards, y, id) => {
    const els = [...cards.querySelectorAll('.card')].filter(x => +x.dataset.cid !== id);
    let slot = els.length;
    for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { slot = i; break; } }
    const marker = cards.querySelector('.cardDropMarker'); let top;
    if (!els.length) top = 0;
    else if (slot === 0) top = els[0].offsetTop - 5;
    else if (slot === els.length) top = els.at(-1).offsetTop + els.at(-1).offsetHeight + 5;
    else top = (els[slot - 1].offsetTop + els[slot - 1].offsetHeight + els[slot].offsetTop) / 2;
    marker.style.top = top + 'px'; marker.dataset.slot = slot; marker.classList.add('show'); return slot;
  };
  const stackSlot = x => {
    const root = $('#board'), els = [...root.querySelectorAll('.stack')].filter(el => +el.dataset.sid !== p.id);
    let slot = els.length;
    for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (x < r.left + r.width / 2) { slot = i; break; } }
    const marker = root.querySelector('.stackDropMarker'); let left;
    if (!els.length) left = 8;
    else if (slot === 0) left = els[0].offsetLeft - 5;
    else if (slot === els.length) left = els.at(-1).offsetLeft + els.at(-1).offsetWidth + 5;
    else left = (els[slot - 1].offsetLeft + els[slot - 1].offsetWidth + els[slot].offsetLeft) / 2;
    marker.style.left = left + 'px'; marker.dataset.slot = slot; marker.classList.add('show'); return slot;
  };

  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || $('#search').value.trim()) return;
    if (e.target.closest('input,button,textarea,a')) return;
    const card = e.target.closest('.card'), head = e.target.closest('.stackHead');
    const el = card || (head && head.closest('.stack')); if (!el) return;
    p = { pointerId: e.pointerId, type: card ? 'card' : 'stack', id: +el.dataset[card ? 'cid' : 'sid'], el, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false, slot: null, targetStack: null };
    timer = setTimeout(() => { if (!p) return; p.active = true; drag = { type: p.type, id: p.id }; p.el.classList.add('dragging'); ghostFor(p.el, p.x, p.y); navigator.vibrate?.(20); }, 220);
  }, { passive: true });

  document.addEventListener('pointermove', e => {
    if (!p || e.pointerId !== p.pointerId) return;
    p.x = e.clientX; p.y = e.clientY;
    if (!p.active) { if (Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > 10) { clearTimer(); p = null; } return; }
    e.preventDefault(); moveGhost(e.clientX, e.clientY);
    if (p.type === 'card') {
      const under = document.elementFromPoint(e.clientX, e.clientY), cards = under?.closest('.cards');
      if (cards) {
        document.querySelectorAll('.cardDropMarker.show').forEach(m => { if (m !== cards.querySelector('.cardDropMarker')) m.classList.remove('show'); });
        p.targetStack = +cards.closest('.stack').dataset.sid; p.slot = cardSlot(cards, e.clientY, p.id);
      }
      const edge = 45; if (e.clientX < edge) $('#board').scrollLeft -= 8; else if (e.clientX > innerWidth - edge) $('#board').scrollLeft += 8;
    } else p.slot = stackSlot(e.clientX);
  }, { passive: false });

  document.addEventListener('pointerup', async e => {
    if (!p || e.pointerId !== p.pointerId) return;
    clearTimer(); if (!p.active) { p = null; return; }
    e.preventDefault(); const q = p; ghost?.remove(); ghost = null; q.el.classList.remove('dragging');
    try {
      if (q.type === 'card' && q.targetStack != null) {
        const dest = board.stacks.find(s => s.id === q.targetStack), ids = dest.cards.filter(c => c.id !== q.id).map(c => c.id), slot = Math.min(q.slot ?? ids.length, ids.length);
        ids.splice(slot, 0, q.id);
        await api('/api/cards/' + q.id, { method: 'PATCH', body: JSON.stringify({ stack_id: q.targetStack, pos: slot }) });
        for (let i = 0; i < ids.length; i++) await api('/api/cards/' + ids[i], { method: 'PATCH', body: JSON.stringify({ stack_id: q.targetStack, pos: i }) });
        await normalize();
      }
      if (q.type === 'stack') {
        const ids = board.stacks.map(s => s.id).filter(id => id !== q.id), slot = Math.min(q.slot ?? ids.length, ids.length);
        ids.splice(slot, 0, q.id);
        for (let i = 0; i < ids.length; i++) await api('/api/stacks/' + ids[i], { method: 'PATCH', body: JSON.stringify({ pos: i }) });
        await load();
      }
    } finally {
      document.querySelectorAll('.cardDropMarker.show,.stackDropMarker.show').forEach(x => x.classList.remove('show'));
      p = null; drag = null;
    }
  }, { passive: false });
  document.addEventListener('pointercancel', cleanup);
})();

load();
