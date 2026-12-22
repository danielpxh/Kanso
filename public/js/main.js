import { api } from './api.js';
import { avatar, avatarStack, brandMark, h, icon, openModal, themeButton, timeAgo, toast } from './dom.js';
import { BoardView } from './board.js';

export const BOARD_COLORS = ['emerald', 'sky', 'violet', 'rose', 'amber', 'slate', 'lime', 'orange'];
export const colorVar = (c) => `var(--c-${BOARD_COLORS.includes(c) ? c : 'emerald'})`;

const app = document.getElementById('app');
const state = { me: null, boards: [], socket: null, view: null, shell: null };

/* ---------------- Auth ---------------- */

function renderAuth(mode = 'login') {
  teardown();
  const isLogin = mode === 'login';
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, isLogin ? 'Sign in' : 'Create account');
  const fields = [
    !isLogin && field('Name', h('input', { class: 'input', name: 'name', autocomplete: 'name', required: true, maxlength: 60, placeholder: 'Ada Lovelace' })),
    field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true, placeholder: 'you@company.com' })),
    field(
      'Password',
      h('input', {
        class: 'input',
        name: 'password',
        type: 'password',
        autocomplete: isLogin ? 'current-password' : 'new-password',
        required: true,
        minlength: isLogin ? null : 8,
        placeholder: isLogin ? 'Your password' : 'At least 8 characters',
      }),
    ),
  ];

  const form = h('form', { novalidate: false }, fields, error, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    const body = Object.fromEntries(new FormData(form));
    try {
      const { user } = isLogin ? await api.login(body) : await api.register(body);
      state.me = user;
      await startApp();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  const preview = h(
    'div',
    { class: 'auth-preview', 'aria-hidden': 'true' },
    ['Backlog', 'In progress', 'Done'].map((t, i) =>
      h('div', { class: 'pcol' }, h('div', { class: 'phead' }, `0${i + 1} ${t}`), Array.from({ length: 3 - i }, (_, k) => h('div', { class: `pcard ${i === 1 && k === 0 ? 'live' : ''}` }))),
    ),
  );

  app.replaceChildren(
    h(
      'div',
      { class: 'auth' },
      h(
        'section',
        { class: 'auth-art' },
        h('div', { class: 'brand' }, brandMark(), 'kanso'),
        h('div', null, h('h1', null, 'Plan together. See it move live.'), h('p', null, 'Boards, lists and cards that sync in real time for everyone on your team. Calm by design.'), preview),
        h('div', { class: 'auth-foot' }, h('span', null, '● Real-time sync'), h('span', null, '● Shared boards'), h('span', null, '● Dark by default')),
      ),
      h(
        'section',
        { class: 'auth-panel' },
        h('div', { class: 'auth-theme' }, themeButton()),
        h(
          'div',
          { class: 'auth-card' },
          h('div', { class: 'brand' }, brandMark(), 'kanso'),
          h('h2', null, isLogin ? 'Welcome back' : 'Create your account'),
          h('p', { class: 'sub' }, isLogin ? 'Sign in to your boards.' : 'Start a board and invite your team.'),
          form,
          h(
            'p',
            { class: 'auth-switch' },
            isLogin ? 'New to Kanso? ' : 'Already have an account? ',
            h('button', { class: 'link', type: 'button', onclick: () => renderAuth(isLogin ? 'register' : 'login') }, isLogin ? 'Create an account' : 'Sign in'),
          ),
        ),
      ),
    ),
  );
  form.querySelector('input')?.focus();
}

function field(label, input) {
  return h('label', { class: 'field' }, h('span', null, label), input);
}

/* ---------------- Shell ---------------- */

async function startApp() {
  connectSocket();
  renderShell();
  await refreshBoards();
  route();
}

function renderShell() {
  const nav = h('nav', { class: 'sidebar-nav', 'aria-label': 'Boards' });
  const shell = h(
    'div',
    { class: 'shell' },
    h(
      'aside',
      { class: 'sidebar' },
      h(
        'div',
        { class: 'sidebar-top' },
        h('div', { class: 'brand' }, brandMark(), 'kanso'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'New board'),
      ),
      nav,
      h(
        'div',
        { class: 'sidebar-foot' },
        h('div', { class: 'me' }, avatar(state.me, 'lg'), h('div', { class: 'me-text' }, h('div', { class: 'me-name' }, state.me.name), h('div', { class: 'me-email' }, state.me.email))),
        themeButton(),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sign out', title: 'Sign out', onclick: signOut }, icon('logout')),
      ),
    ),
    h('div', { class: 'scrim', onclick: () => setNav(false) }),
    h('main', { class: 'main', id: 'view' }),
  );
  state.shell = { root: shell, nav, view: shell.querySelector('#view') };
  app.replaceChildren(shell);
}

export function setNav(open) {
  state.shell?.root.classList.toggle('nav-open', open);
}

export function menuButton() {
  return h('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Open menu', onclick: () => setNav(true) }, icon('menu'));
}

function renderNav() {
  if (!state.shell) return;
  const current = currentBoardId();
  const items = state.boards.map((b) =>
    h(
      'a',
      { class: `nav-item ${b.id === current ? 'active' : ''}`, href: `#/b/${b.id}`, onclick: () => setNav(false) },
      h('span', { class: 'swatch', style: { '--sw': colorVar(b.color) } }),
      h('span', { class: 'label' }, b.title),
      b.memberCount > 1 ? h('span', { class: 'shared', title: 'Shared board' }, icon('users')) : null,
    ),
  );
  state.shell.nav.replaceChildren(
    h('a', { class: `nav-item ${!current ? 'active' : ''}`, href: '#/', onclick: () => setNav(false) }, icon('grid'), h('span', { class: 'label' }, 'Overview')),
    h('div', { class: 'nav-label' }, h('span', null, 'Boards'), h('span', null, String(state.boards.length))),
    ...(items.length ? items : [h('p', { class: 'nav-empty' }, 'No boards yet.')]),
  );
}

// Debounced: bursts of socket events cause one fetch. Every caller's promise resolves.
let refreshTimer;
let refreshWaiters = [];
export function refreshBoards() {
  clearTimeout(refreshTimer);
  return new Promise((resolve) => {
    refreshWaiters.push(resolve);
    refreshTimer = setTimeout(async () => {
      const waiters = refreshWaiters;
      refreshWaiters = [];
      try {
        const { boards } = await api.boards();
        if (state.me) {
          state.boards = boards;
          renderNav();
          if (state.view?.kind === 'home') renderHome();
        }
      } catch (err) {
        if (err.status !== 401) toast(err.message, 'error');
      }
      waiters.forEach((done) => done());
    }, 60);
  });
}

/* ---------------- Routing ---------------- */

function currentBoardId() {
  const m = location.hash.match(/^#\/b\/([a-f0-9]{24})$/i);
  return m ? m[1] : null;
}

function route() {
  if (!state.me) return;
  const boardId = currentBoardId();
  state.view?.destroy?.();
  state.view = null;
  if (boardId) {
    state.view = new BoardView(state.shell.view, boardId, {
      me: state.me,
      socket: state.socket,
      refreshBoards,
      menuButton,
      colorVar,
      boardFormModal,
      isOnline: () => !!state.socket && (state.socket.connected || !state.everConnected),
      goHome: () => (location.hash = '#/'),
    });
    state.view.kind = 'board';
  } else {
    state.view = { kind: 'home' };
    renderHome();
  }
  renderNav();
}

window.addEventListener('hashchange', route);

/* ---------------- Overview ---------------- */

function renderHome() {
  const boards = state.boards;
  const totals = boards.reduce((acc, b) => ({ cards: acc.cards + (b.cardCount ?? 0), shared: acc.shared + (b.memberCount > 1 ? 1 : 0) }), { cards: 0, shared: 0 });
  const first = state.me.name.split(' ')[0];

  const tiles = boards.map((b) =>
    h(
      'a',
      { class: 'tile', href: `#/b/${b.id}`, style: { '--sw': colorVar(b.color) } },
      h('div', { class: 'tile-head' }, h('span', { class: 'swatch', style: { '--sw': colorVar(b.color) } }), h('h3', null, b.title), b.isOwner ? null : h('span', { class: 'badge' }, 'Shared')),
      b.description ? h('p', null, b.description) : h('p', { class: 'faint' }, 'No description'),
      h(
        'div',
        { class: 'tile-foot' },
        h('span', { class: 'tile-meta' }, `${b.listCount} lists · ${b.cardCount} cards · ${timeAgo(b.updatedAt)}`),
        avatarStack(b.members ?? [], 3),
      ),
    ),
  );

  state.shell.view.replaceChildren(
    h('header', { class: 'topbar' }, menuButton(), h('div', { class: 'topbar-title' }, h('h1', null, 'Overview'))),
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-head' },
        h('div', null, h('h2', null, `Good to see you, ${first}`), h('p', null, 'Pick up where your team left off.')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'New board'),
      ),
      h(
        'div',
        { class: 'stats' },
        stat(boards.length, 'Boards'),
        stat(totals.cards, 'Cards across boards'),
        stat(totals.shared, 'Shared with others'),
      ),
      boards.length
        ? h('div', { class: 'grid' }, tiles, h('button', { class: 'tile new', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'New board'))
        : h(
            'div',
            { class: 'empty' },
            h('h3', null, 'No boards yet'),
            h('p', null, 'Create your first board. It starts with four lists you can rename.'),
            h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'Create a board'),
          ),
    ),
  );
}

function stat(value, label) {
  return h('div', { class: 'stat' }, h('b', null, String(value)), h('span', null, label));
}

/** Board create and edit share this form. */
export function boardFormModal({ title, board, submitText, onSubmit, extra }) {
  let color = board?.color ?? 'emerald';
  const error = h('p', { class: 'form-error', role: 'alert' });
  const titleInput = h('input', { class: 'input', name: 'title', required: true, maxlength: 80, value: board?.title ?? '', placeholder: 'Website relaunch', autocomplete: 'off' });
  const desc = h('textarea', { class: 'textarea', name: 'description', maxlength: 280, rows: 3, value: board?.description ?? '', placeholder: 'What is this board for? (optional)' });
  const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Color' });
  const paintSwatches = () =>
    swatches.replaceChildren(
      ...BOARD_COLORS.map((c) =>
        h('button', {
          class: 'swatch-btn',
          type: 'button',
          style: { '--sw': colorVar(c) },
          'aria-label': c,
          'aria-pressed': String(c === color),
          onclick: () => {
            color = c;
            paintSwatches();
          },
        }),
      ),
    );
  paintSwatches();
  const submit = h('button', { class: 'btn btn-primary', type: 'submit', form: 'board-form' }, submitText);
  const form = h('form', { id: 'board-form', class: 'modal-body', style: { padding: '0' } }, field('Title', titleInput), field('Description', desc), h('div', { class: 'field' }, h('span', null, 'Color'), swatches), error, extra);

  const modal = openModal({
    title,
    body: form,
    footer: [h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => modal.close() }, 'Cancel'), submit],
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = true;
    error.textContent = '';
    try {
      await onSubmit({ title: titleInput.value.trim(), description: desc.value.trim(), color });
      modal.close();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });
  titleInput.focus();
  return modal;
}

function newBoardModal() {
  setNav(false);
  boardFormModal({
    title: 'New board',
    submitText: 'Create board',
    onSubmit: async (body) => {
      const { board } = await api.createBoard(body);
      await refreshBoards();
      location.hash = `#/b/${board.id}`;
    },
  });
}

/* ---------------- Realtime ---------------- */

function connectSocket() {
  if (state.socket || typeof window.io !== 'function') return;
  const socket = window.io({ withCredentials: true });
  state.socket = socket;
  state.everConnected = false;
  socket.on('connect', () => {
    if (state.everConnected) {
      // Catch up on anything missed while offline.
      state.view?.resync?.();
      refreshBoards();
    }
    state.everConnected = true;
    state.view?.setConnected?.(true);
  });
  socket.on('disconnect', () => state.view?.setConnected?.(false));
  socket.on('connect_error', (err) => {
    if (err.message === 'unauthorized') handleSignedOut();
  });
  socket.on('boards:changed', () => refreshBoards());
  socket.onAny((event, payload) => state.view?.handle?.(event, payload));
}

function teardown() {
  state.view?.destroy?.();
  state.view = null;
  state.socket?.disconnect();
  state.socket = null;
  state.shell = null;
  document.querySelectorAll('dialog.modal').forEach((d) => d.close());
}

async function signOut() {
  try {
    await api.logout();
  } finally {
    state.me = null;
    state.boards = [];
    renderAuth('login');
  }
}

function handleSignedOut() {
  if (!state.me) return;
  state.me = null;
  toast('Your session ended. Please sign in again.');
  renderAuth('login');
}
window.addEventListener('kanso:signed-out', handleSignedOut);

/* ---------------- Boot ---------------- */

async function boot() {
  try {
    const { user } = await api.me();
    state.me = user;
  } catch {
    return renderAuth('login');
  }
  await startApp();
}

boot();
