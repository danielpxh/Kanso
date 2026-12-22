import { api } from './api.js';
import { avatar, avatarStack, brandMark, h, icon, logo, openModal, themeButton, timeAgo, toast } from './dom.js';
import { BoardView } from './board.js';
import { openAccountModal } from './account.js';
import { TasksView } from './tasks.js';
import { bellButton, loadUnread, onNotification, resetNotifications } from './notifications.js';
import { installShortcuts, openShortcutsHelp } from './shortcuts.js';
import { PASSWORD_HINT, passwordField, passwordProblem } from './password.js';

export const BOARD_COLORS = ['emerald', 'sky', 'violet', 'rose', 'amber', 'slate', 'lime', 'orange'];
export const colorVar = (c) => `var(--c-${BOARD_COLORS.includes(c) ? c : 'emerald'})`;

const app = document.getElementById('app');
const state = { me: null, boards: [], socket: null, view: null, shell: null };

/* ---------------- Auth ---------------- */

// The server sends only a short code after a failed Google, GitHub or SSO sign-in.
const AUTH_ERRORS = {
  cancelled: 'Sign-in was cancelled.',
  expired: 'Sign-in took too long. Please try again.',
  mismatch: 'Sign-in could not be checked. Please try again.',
  unreachable: 'Could not reach the sign-in service. Please try again.',
  rejected: 'The sign-in service turned down the request. Please try again.',
  no_email: 'That account did not share an email address with Kanso.',
  unverified: 'Please verify your email address with that service first.',
  setup: 'This sign-in option is not set up correctly.',
  failed: 'Sign-in failed. Please try again.',
};

/** Reads ?auth_error=<code> once, then removes it from the address bar. */
function takeAuthError() {
  const params = new URLSearchParams(location.search);
  const code = params.get('auth_error');
  if (!code) return null;
  params.delete('auth_error');
  const query = params.toString();
  history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  return AUTH_ERRORS[code] ?? AUTH_ERRORS.failed;
}

let pendingAuthError = takeAuthError();
let providersPromise = null;
// Public server settings: sign-in providers and whether file uploads are on.
const loadServerInfo = () => (providersPromise ??= api.providers().catch(() => ({ providers: [], uploads: false })));
const loadProviders = () => loadServerInfo().then((r) => r.providers ?? []);

function renderAuth(mode = 'login') {
  teardown();
  const isLogin = mode === 'login';
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, isLogin ? 'Sign In' : 'Create Account');
  const password = passwordField(
    isLogin
      ? { id: 'password-login', autocomplete: 'current-password', placeholder: 'Your password' }
      : { id: 'password-new', autocomplete: 'new-password', placeholder: 'At least 12 characters', hint: PASSWORD_HINT },
  );
  const fields = [
    !isLogin && field('Name', h('input', { class: 'input', name: 'name', autocomplete: 'name', required: true, maxlength: 60, placeholder: 'Ada Lovelace' })),
    field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true, placeholder: 'you@company.com' })),
    password.el,
  ];

  const form = h('form', null, fields, error, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    const body = Object.fromEntries(new FormData(form));
    if (!isLogin) {
      const problem = passwordProblem(body.password);
      if (problem) {
        error.textContent = problem;
        password.input.focus();
        return;
      }
    }
    submit.disabled = true;
    try {
      const { user } = isLogin ? await api.login(body) : await api.register(body);
      state.me = user;
      await startApp();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  if (pendingAuthError) {
    error.textContent = pendingAuthError;
    pendingAuthError = null;
  }

  // Google, GitHub and SSO buttons. Hidden until the server says which are set up.
  const providers = h('div', { class: 'oauth', hidden: true });
  loadProviders().then((list) => {
    if (!list.length || !providers.isConnected) return;
    providers.replaceChildren(
      ...list.map((p) =>
        h('a', { class: 'btn btn-block btn-oauth', href: `/api/auth/${encodeURIComponent(p.id)}/start` }, logo(p.id), `Continue with ${p.label}`),
      ),
      h('div', { class: 'or', role: 'separator' }, h('span', null, isLogin ? 'Or Sign In with Email' : 'Or Sign Up with Email')),
    );
    providers.hidden = false;
  });

  const preview = h(
    'div',
    { class: 'auth-preview', 'aria-hidden': 'true' },
    ['Backlog', 'In Progress', 'Done'].map((t, i) =>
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
        h('div', { class: 'brand' }, brandMark(), 'Kanso'),
        h('div', null, h('h1', null, 'Plan together. See it move live.'), h('p', null, 'Boards, lists and cards that sync in real time for everyone on your team. Calm by design.'), preview),
        h('div', { class: 'auth-foot' }, h('span', null, '● Real-Time Sync'), h('span', null, '● Shared Boards'), h('span', null, '● Dark by Default')),
      ),
      h(
        'section',
        { class: 'auth-panel' },
        h('div', { class: 'auth-theme' }, themeButton()),
        h(
          'div',
          { class: 'auth-card' },
          h('div', { class: 'brand' }, brandMark(), 'Kanso'),
          h('h2', null, isLogin ? 'Welcome Back' : 'Create Your Account'),
          h('p', { class: 'sub' }, isLogin ? 'Sign in to your boards.' : 'Start a board and invite your team.'),
          providers,
          form,
          h(
            'p',
            { class: 'auth-switch' },
            isLogin ? 'New to Kanso? ' : 'Already have an account? ',
            h('button', { class: 'link', type: 'button', onclick: () => renderAuth(isLogin ? 'register' : 'login') }, isLogin ? 'Create an Account' : 'Sign In'),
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
  loadUnread();
  state.uploads = Boolean((await loadServerInfo()).uploads);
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
        h('div', { class: 'brand-row' }, h('div', { class: 'brand' }, brandMark(), 'Kanso'), bellButton()),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'New Board'),
      ),
      nav,
      h(
        'button',
        { class: 'shortcuts-link', type: 'button', onclick: openShortcutsHelp },
        icon('keyboard'),
        'Keyboard Shortcuts',
        h('kbd', null, '?'),
      ),
      h(
        'div',
        { class: 'sidebar-foot' },
        meButton(),
        themeButton(),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sign Out', title: 'Sign Out', onclick: signOut }, icon('logout')),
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
  return h('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Open Menu', onclick: () => setNav(true) }, icon('menu'));
}

function renderNav() {
  if (!state.shell) return;
  const { boardId: current, tasks } = parseHash();
  const items = activeBoards().map((b) =>
    h(
      'a',
      { class: `nav-item ${b.id === current ? 'active' : ''}`, href: `#/b/${b.id}`, onclick: () => setNav(false) },
      h('span', { class: 'swatch', style: { '--sw': colorVar(b.color) } }),
      h('span', { class: 'label' }, b.title),
      b.memberCount > 1 ? h('span', { class: 'shared', title: 'Shared Board' }, icon('users')) : null,
    ),
  );
  state.shell.nav.replaceChildren(
    h('a', { class: `nav-item ${!current && !tasks ? 'active' : ''}`, href: '#/', onclick: () => setNav(false) }, icon('grid'), h('span', { class: 'label' }, 'Overview')),
    h('a', { class: `nav-item ${tasks ? 'active' : ''}`, href: '#/tasks', onclick: () => setNav(false) }, icon('tasks'), h('span', { class: 'label' }, 'My Tasks')),
    h('div', { class: 'nav-label' }, h('span', null, 'Boards'), h('span', null, String(items.length))),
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

const activeBoards = () => state.boards.filter((b) => !b.archived);

/** #/ (overview), #/tasks, #/b/<board> or #/b/<board>/c/<card>. */
function parseHash() {
  if (/^#\/tasks\/?$/.test(location.hash)) return { tasks: true };
  const m = location.hash.match(/^#\/b\/([a-f0-9]{24})(?:\/c\/([a-f0-9]{24}))?$/i);
  return { boardId: m?.[1] ?? null, cardId: m?.[2] ?? null };
}

function route() {
  if (!state.me) return;
  const { boardId, cardId, tasks } = parseHash();
  // Same board already open: just open the card.
  if (boardId && state.view?.kind === 'board' && state.view.id === boardId) {
    if (cardId) state.view.focusCard(cardId);
    renderNav();
    return;
  }
  state.view?.destroy?.();
  state.view = null;
  if (tasks) {
    state.view = new TasksView(state.shell.view, { menuButton, colorVar });
  } else if (boardId) {
    state.view = new BoardView(state.shell.view, boardId, {
      initialCardId: cardId,
      uploads: state.uploads,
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
installShortcuts(() => state.view);

/* ---------------- Overview ---------------- */

function renderHome() {
  const boards = activeBoards();
  const archived = state.boards.filter((b) => b.archived);
  const totals = boards.reduce((acc, b) => ({ cards: acc.cards + (b.cardCount ?? 0), shared: acc.shared + (b.memberCount > 1 ? 1 : 0) }), { cards: 0, shared: 0 });
  const first = state.me.name.split(' ')[0];

  const tile = (b) =>
    h(
      'a',
      { class: `tile ${b.archived ? 'archived' : ''}`, href: `#/b/${b.id}`, style: { '--sw': colorVar(b.color) } },
      h('div', { class: 'tile-head' }, h('span', { class: 'swatch', style: { '--sw': colorVar(b.color) } }), h('h3', null, b.title), b.isOwner ? null : h('span', { class: 'badge' }, 'Shared')),
      b.description ? h('p', null, b.description) : h('p', { class: 'faint' }, 'No Description'),
      h(
        'div',
        { class: 'tile-foot' },
        h('span', { class: 'tile-meta' }, `${b.listCount} lists · ${b.cardCount} cards · ${timeAgo(b.updatedAt)}`),
        avatarStack(b.members ?? [], 3),
      ),
    );
  const tiles = boards.map(tile);

  state.shell.view.replaceChildren(
    h('header', { class: 'topbar' }, menuButton(), h('div', { class: 'topbar-title' }, h('h1', null, 'Overview'))),
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'page-head' },
        h('div', null, h('h2', null, `Good to See You, ${first}`), h('p', null, 'Pick up where your team left off.')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'New Board'),
      ),
      h(
        'div',
        { class: 'stats' },
        stat(boards.length, 'Boards'),
        stat(totals.cards, 'Cards Across Boards'),
        stat(totals.shared, 'Shared with Others'),
      ),
      boards.length
        ? h('div', { class: 'grid' }, tiles, h('button', { class: 'tile new', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'New Board'))
        : h(
            'div',
            { class: 'empty' },
            h('h3', null, 'No Boards Yet'),
            h('p', null, 'Create your first board. Pick a template to start with the right lists.'),
            h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newBoardModal() }, icon('plus'), 'Create a Board'),
          ),
      archived.length
        ? h(
            'details',
            { class: 'archived-boards' },
            h('summary', null, icon('archive'), `Archived Boards (${archived.length})`),
            h('p', { class: 'faint' }, 'Open a board to restore it. Only the owner can restore.'),
            h('div', { class: 'grid' }, archived.map(tile)),
          )
        : null,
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

let templatesPromise = null;
const loadTemplates = () => (templatesPromise ??= api.templates().then((r) => r.templates, () => []));

function newBoardModal() {
  setNav(false);
  let template = 'kanban';
  const grid = h('div', { class: 'templates', role: 'radiogroup', 'aria-label': 'Template' });
  const paint = (list) =>
    grid.replaceChildren(
      ...list.map((t) =>
        h(
          'button',
          {
            type: 'button',
            class: 'template',
            role: 'radio',
            'aria-checked': String(t.id === template),
            onclick: () => {
              template = t.id;
              paint(list);
            },
          },
          h('b', null, t.name),
          h('span', null, t.lists.length ? t.lists.join(' · ') : t.description),
        ),
      ),
    );
  loadTemplates().then(paint);
  boardFormModal({
    title: 'New Board',
    submitText: 'Create Board',
    extra: h('div', { class: 'field' }, h('span', null, 'Template'), grid),
    onSubmit: async (body) => {
      const { board } = await api.createBoard({ ...body, template });
      await refreshBoards();
      location.hash = `#/b/${board.id}`;
    },
  });
}

/* ---------------- Account ---------------- */

function meButton() {
  return h(
    'button',
    { class: 'me', type: 'button', title: 'Account Settings', 'aria-label': `Account settings for ${state.me.name}`, onclick: openAccount },
    avatar(state.me, 'lg'),
    h('span', { class: 'me-text' }, h('span', { class: 'me-name' }, state.me.name), h('span', { class: 'me-email' }, state.me.email)),
  );
}

function openAccount() {
  setNav(false);
  openAccountModal({ me: state.me, providers: loadProviders(), onChange: applyMe });
}

/** Updates the signed-in person everywhere: sidebar, greeting and open board. */
function applyMe(user) {
  if (!state.me) return;
  Object.assign(state.me, user); // the board view holds the same object
  document.querySelector('.sidebar-foot .me')?.replaceWith(meButton());
  if (state.view?.kind === 'home') renderHome();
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
  socket.on('me:updated', (p) => p?.user && applyMe(p.user));
  socket.on('notification:new', (p) => onNotification('notification:new', p));
  socket.on('notification:read', (p) => onNotification('notification:read', p));
  socket.onAny((event, payload) => state.view?.handle?.(event, payload));
}

function teardown() {
  state.view?.destroy?.();
  state.view = null;
  state.socket?.disconnect();
  state.socket = null;
  state.shell = null;
  resetNotifications();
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
