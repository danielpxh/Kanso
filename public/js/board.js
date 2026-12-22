import { api } from './api.js';
import { attachmentsSection, checklistSection, commentsSection } from './card-extras.js';
import { avatar, avatarStack, confirmModal, h, icon, openModal, promptModal, timeAgo, toast } from './dom.js';

const LABELS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue'];
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
const GAP = 1024;

const byPosition = (a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const pad = (n) => String(n).padStart(2, '0');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Same rule as the server: a position between the neighbours at `index`. */
function positionAt(siblings, index) {
  const prev = siblings[index - 1]?.position;
  const next = siblings[index]?.position;
  if (prev == null && next == null) return GAP;
  if (prev == null) return next - GAP;
  if (next == null) return prev + GAP;
  return (prev + next) / 2;
}

function localDateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Due dates are stored as UTC midnight of the chosen day. */
function dueInfo(dueDate) {
  if (!dueDate) return null;
  const key = String(dueDate).slice(0, 10);
  const today = localDateKey();
  const soon = localDateKey(new Date(Date.now() + 2 * 86400000));
  const label = new Date(`${key}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { key, label, state: key < today ? 'overdue' : key <= soon ? 'soon' : '' };
}

function priorityIcon(p) {
  return h('span', { class: `prio prio-${p}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
}

/** Small dropdown menu anchored to a button. */
function popover(anchor, items) {
  document.querySelector('.popover')?.remove();
  const menu = h(
    'div',
    { class: 'popover', role: 'menu' },
    items.map((it) =>
      h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          class: `popover-item ${it.danger ? 'danger' : ''}`,
          onclick: () => {
            close();
            it.onSelect();
          },
        },
        icon(it.icon),
        it.label,
      ),
    ),
  );
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.top = `${Math.min(r.bottom + 6, window.innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  menu.querySelector('button')?.focus();

  function onDown(e) {
    if (!menu.contains(e.target)) close();
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
  }
  function close() {
    menu.remove();
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
  }
  setTimeout(() => {
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
  });
}

export class BoardView {
  constructor(root, boardId, ctx) {
    this.root = root;
    this.id = boardId;
    this.ctx = ctx;
    this.me = ctx.me;
    this.socket = ctx.socket;

    this.board = null;
    this.members = [];
    this.lists = [];
    this.cards = new Map();
    this.presence = [];
    this.activity = [];
    this.showActivity = window.innerWidth > 1100 && localStorage.getItem('kanso-activity') !== 'closed';
    this.unread = false;
    this.connected = ctx.isOnline();

    this.composer = null; // { listId, value }
    this.listComposer = null; // { value }
    this.drag = null; // { type, id, target }
    this.pendingRender = false;
    this.flash = new Set();
    this.mine = new Map(); // cardId -> time of my own last change
    this.modal = null; // open card modal
    this.membersModal = null;
    this.destroyed = false;
    this.kind = 'board';
    this.initialCardId = ctx.initialCardId ?? null;
    this.uploads = Boolean(ctx.uploads);
    // Filters only change what is shown. Positions always use every card.
    this.filters = { q: '', assignee: '', priority: '', due: '', labels: new Set() };

    this.root.replaceChildren(h('div', { class: 'boot' }, h('div', { class: 'spinner', 'aria-label': 'Loading Board' })));
    this.load(true);
  }

  /* ---------------- Data ---------------- */

  async load(first = false) {
    try {
      const [data, { activity }] = await Promise.all([api.board(this.id), api.activity(this.id)]);
      if (this.destroyed) return;
      this.board = data.board;
      this.members = data.members;
      this.lists = data.lists;
      this.cards = new Map(data.cards.map((c) => [c.id, c]));
      this.activity = activity;
      this.join();
      if (first) {
        this.render();
        if (this.initialCardId) this.focusCard(this.initialCardId);
      } else {
        this.renderHeader();
        this.renderBanner();
        this.renderFilters();
        this.scheduleRender();
        this.renderDrawer();
        this.modal?.refill();
      }
    } catch (err) {
      if (this.destroyed) return;
      if (err.status === 404) toast('That board was not found, or you no longer have access.', 'error');
      else if (err.status !== 401) toast(err.message, 'error');
      if (err.status !== 401) this.ctx.goHome();
    }
  }

  /** Opens a card from a link like #/b/<board>/c/<card>, then tidies the address. */
  focusCard(cardId) {
    this.initialCardId = null;
    history.replaceState(null, '', `#/b/${this.id}`);
    if (!this.board) {
      this.initialCardId = cardId; // still loading; open it once the board arrives
      return;
    }
    if (this.cards.has(cardId)) this.openCard(cardId);
    else toast('That card was archived or deleted.');
  }

  join() {
    this.socket?.emit('board:join', this.id, (res) => {
      if (res && !res.ok && !this.destroyed) toast(res.error || 'Live updates are off for this board.', 'error');
    });
  }

  resync() {
    if (!this.destroyed) this.load(false);
  }

  setConnected(on) {
    this.connected = on;
    if (this.el) {
      this.el.conn.hidden = on;
      this.renderPresence();
    }
  }

  destroy() {
    this.destroyed = true;
    this.socket?.emit('board:leave', this.id);
    this.modal?.close();
    this.membersModal?.close();
    document.querySelector('.popover')?.remove();
  }

  get filtering() {
    const f = this.filters;
    return Boolean(f.q.trim() || f.assignee || f.priority || f.due || f.labels.size);
  }

  matches(card) {
    const f = this.filters;
    const q = f.q.trim().toLowerCase();
    if (q && !`${card.title}\n${card.description}`.toLowerCase().includes(q)) return false;
    if (f.assignee === 'me' && card.assigneeId !== this.me.id) return false;
    if (f.assignee === 'none' && card.assigneeId) return false;
    if (f.assignee && !['me', 'none'].includes(f.assignee) && card.assigneeId !== f.assignee) return false;
    if (f.priority && card.priority !== f.priority) return false;
    if (f.labels.size && !card.labels.some((l) => f.labels.has(l))) return false;
    if (f.due) {
      const due = dueInfo(card.dueDate);
      if (f.due === 'none' && due) return false;
      if (f.due === 'overdue' && due?.state !== 'overdue') return false;
      if (f.due === 'week' && !(due && due.key >= localDateKey() && due.key <= localDateKey(new Date(Date.now() + 7 * 86400000)))) return false;
    }
    return true;
  }

  /** What a column shows: every card, or only matches while filtering. */
  visibleIn(listId) {
    const all = this.cardsIn(listId);
    return this.filtering ? all.filter((c) => this.matches(c)) : all;
  }

  cardsIn(listId) {
    const out = [];
    for (const c of this.cards.values()) if (c.listId === listId) out.push(c);
    return out.sort(byPosition);
  }

  sortedLists() {
    return [...this.lists].sort(byPosition);
  }

  member(id) {
    return this.members.find((m) => m.id === id) ?? null;
  }

  markMine(id) {
    this.mine.set(id, Date.now());
  }

  isMine(id) {
    return Date.now() - (this.mine.get(id) ?? 0) < 2000;
  }

  upsertCard(card) {
    // Archived cards leave the board view until restored.
    if (card.archived) this.cards.delete(card.id);
    else this.cards.set(card.id, { ...this.cards.get(card.id), ...card });
  }

  upsertList(list) {
    const i = this.lists.findIndex((l) => l.id === list.id);
    if (i === -1) this.lists.push(list);
    else this.lists[i] = { ...this.lists[i], ...list };
  }

  /* ---------------- Realtime ---------------- */

  handle(event, p) {
    if (this.destroyed || !this.board || !p) return;
    const forThisBoard = p.boardId === this.id;

    switch (event) {
      case 'presence':
        if (!forThisBoard) return;
        this.presence = p.users;
        this.renderPresence();
        break;
      case 'board:updated':
        if (p.id !== this.id) return;
        this.board = { ...this.board, ...p, isOwner: this.board.isOwner };
        this.renderHeader();
        this.renderBanner();
        break;
      case 'board:deleted':
        if (p.id !== this.id) return;
        if (!this.deletingSelf) toast(`${p.by} deleted this board.`);
        this.ctx.goHome();
        break;
      case 'board:refresh':
        if (forThisBoard) this.resync();
        break;
      case 'member:added':
        if (!forThisBoard || this.member(p.member.id)) return;
        this.members.push(p.member);
        this.renderHeader();
        this.renderFilters();
        this.membersModal?.render();
        this.modal?.renderAssignees();
        break;
      case 'member:updated': {
        if (!forThisBoard) return;
        const m = this.member(p.member.id);
        if (!m) return;
        Object.assign(m, p.member);
        this.renderHeader();
        this.renderFilters();
        this.membersModal?.render();
        this.modal?.renderAssignees();
        this.scheduleRender();
        break;
      }
      case 'member:removed':
        if (!forThisBoard) return;
        if (p.userId === this.me.id) {
          if (!this.leavingSelf) toast('You were removed from this board.');
          this.ctx.goHome();
          return;
        }
        this.members = this.members.filter((m) => m.id !== p.userId);
        if (this.filters.assignee === p.userId) this.filters.assignee = '';
        this.renderFilters();
        for (const c of this.cards.values()) if (c.assigneeId === p.userId) c.assigneeId = null;
        this.renderHeader();
        this.membersModal?.render();
        this.modal?.renderAssignees();
        this.scheduleRender();
        break;
      case 'list:created':
      case 'list:updated':
        if (!forThisBoard) return;
        this.upsertList(p);
        this.scheduleRender();
        this.modal?.renderLists();
        break;
      case 'list:deleted':
        if (!forThisBoard) return;
        this.lists = this.lists.filter((l) => l.id !== p.id);
        for (const c of [...this.cards.values()]) if (c.listId === p.id) this.cards.delete(c.id);
        if (this.modal && !this.cards.has(this.modal.id)) {
          this.modal.close();
          toast('The list holding this card was deleted.');
        } else this.modal?.renderLists();
        this.scheduleRender();
        break;
      case 'comment:created':
      case 'comment:deleted':
        if (forThisBoard && this.modal?.id === p.cardId) this.modal.onComment?.(event, p);
        break;
      case 'card:created':
      case 'card:updated':
      case 'card:moved':
        if (!forThisBoard) return;
        if (p.archived) {
          if (!this.cards.has(p.id)) return;
          this.cards.delete(p.id);
          if (this.modal?.id === p.id) {
            this.modal.close();
            if (!this.isMine(p.id)) toast('Someone archived this card.');
          }
          this.scheduleRender();
          return;
        }
        this.upsertCard(p);
        if (!this.isMine(p.id)) this.flashCard(p.id);
        if (this.modal?.id === p.id) this.modal.refill();
        this.scheduleRender();
        break;
      case 'card:deleted':
        if (!forThisBoard || !this.cards.has(p.id)) return;
        this.cards.delete(p.id);
        if (this.modal?.id === p.id) {
          this.modal.close();
          if (!this.isMine(p.id)) toast('Someone else deleted this card.');
        }
        this.scheduleRender();
        break;
      case 'activity:new':
        if (!forThisBoard || this.activity.some((a) => a.id === p.id)) return;
        this.activity.unshift({ ...p, fresh: true });
        this.activity = this.activity.slice(0, 50);
        if (!this.showActivity) this.unread = true;
        this.renderDrawer();
        this.renderHeader();
        break;
    }
  }

  /* ---------------- Keyboard ---------------- */

  /** Board shortcuts. Returns true when the key was used. */
  handleKey(e) {
    if (!this.el) return false;
    if (e.key === '/') {
      this.el.search.focus();
      this.el.search.select();
      return true;
    }
    const current = document.activeElement?.closest?.('.card');
    if (e.key.toLowerCase() === 'n') {
      const listId = current?.closest('.cards')?.dataset.listId ?? this.sortedLists()[0]?.id;
      if (!listId) return false;
      this.openComposer(listId);
      return true;
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return false;
    const columns = [...this.el.canvas.querySelectorAll('.cards')].map((c) => [...c.querySelectorAll('.card')]).filter((c) => c.length);
    if (!columns.length) return false;
    let col = columns.findIndex((c) => c.includes(current));
    let row = col === -1 ? 0 : columns[col].indexOf(current);
    if (col === -1) col = 0;
    else if (e.key === 'ArrowUp') row = Math.max(0, row - 1);
    else if (e.key === 'ArrowDown') row = Math.min(columns[col].length - 1, row + 1);
    else if (e.key === 'ArrowLeft') col = Math.max(0, col - 1);
    else col = Math.min(columns.length - 1, col + 1);
    const target = columns[col][Math.min(row, columns[col].length - 1)];
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }

  flashCard(id) {
    this.flash.add(id);
    setTimeout(() => this.flash.delete(id), 1600);
  }

  scheduleRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      if (this.destroyed || !this.el) return;
      if (this.drag) this.pendingRender = true;
      else this.renderCanvas();
    });
  }

  /* ---------------- Render ---------------- */

  render() {
    const header = h('header', { class: 'topbar' });
    const canvas = h('div', { class: 'canvas' });
    const drawer = h('aside', { class: 'drawer', 'aria-label': 'Activity' });
    const conn = h('div', { class: 'conn', hidden: this.connected }, 'Reconnecting…');
    const banner = h('div', { class: 'banner', hidden: true });
    const filterBar = h('div', { class: 'filter-bar', role: 'search' });
    this.el = { header, canvas, drawer, conn, banner, filterBar };
    this.bindCanvasDnD(canvas);
    this.root.replaceChildren(header, banner, filterBar, h('div', { class: 'board-wrap' }, canvas, drawer, conn));
    this.renderHeader();
    this.renderBanner();
    this.renderFilters();
    this.renderCanvas();
    this.renderDrawer();
  }

  renderBanner() {
    const el = this.el?.banner;
    if (!el) return;
    el.hidden = !this.board.archived;
    if (!this.board.archived) return el.replaceChildren();
    el.replaceChildren(
      icon('archive'),
      h('span', null, 'This board is archived. It is hidden from your board list.'),
      this.board.isOwner ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => this.setBoardArchived(false) }, icon('restore'), 'Restore Board') : null,
    );
  }

  async setBoardArchived(archived) {
    try {
      const { board } = await api.updateBoard(this.id, { archived });
      this.board = { ...this.board, ...board, isOwner: this.board.isOwner };
      this.renderBanner();
      this.ctx.refreshBoards();
      toast(archived ? 'Board archived. Find it under Archived Boards on the overview.' : 'Board restored.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /** Search box and filters. Rebuilt only when members change, so typing keeps focus. */
  renderFilters() {
    if (!this.el?.filterBar) return;
    const f = this.filters;
    const search = h('input', { class: 'input search', type: 'search', placeholder: 'Search cards', 'aria-label': 'Search Cards', value: f.q });
    search.addEventListener('input', () => {
      f.q = search.value;
      this.onFiltersChanged();
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        search.value = '';
        f.q = '';
        this.onFiltersChanged();
        search.blur();
      }
    });
    const select = (key, label, options) => {
      const el = h('select', { class: 'select', 'aria-label': label }, options.map(([v, t]) => h('option', { value: v }, t)));
      el.value = f[key];
      el.addEventListener('change', () => {
        f[key] = el.value;
        this.onFiltersChanged();
      });
      return el;
    };
    const assignee = select('assignee', 'Assignee', [
      ['', 'Anyone'],
      ['me', 'Assigned to Me'],
      ['none', 'Unassigned'],
      ...this.members.filter((m) => m.id !== this.me.id).map((m) => [m.id, m.name]),
    ]);
    const priority = select('priority', 'Priority', [['', 'Any Priority'], ...PRIORITIES.slice(1).reverse().map((p) => [p, capital(p)]), ['none', 'No Priority']]);
    const due = select('due', 'Due Date', [
      ['', 'Any Due Date'],
      ['overdue', 'Overdue'],
      ['week', 'Due This Week'],
      ['none', 'No Due Date'],
    ]);
    const labels = h(
      'div',
      { class: 'filter-labels', role: 'group', 'aria-label': 'Labels' },
      LABELS.map((l) =>
        h(
          'button',
          {
            type: 'button',
            class: 'label-dot',
            style: { '--lc': `var(--l-${l})` },
            'aria-pressed': String(f.labels.has(l)),
            'aria-label': `${capital(l)} Label`,
            title: capital(l),
            onclick: (e) => {
              if (f.labels.has(l)) f.labels.delete(l);
              else f.labels.add(l);
              e.currentTarget.setAttribute('aria-pressed', String(f.labels.has(l)));
              this.onFiltersChanged();
            },
          },
          h('i'),
        ),
      ),
    );
    const summary = h('span', { class: 'filter-summary', 'aria-live': 'polite' });
    const clear = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => this.clearFilters() }, 'Clear Filters');
    const archived = h('button', { class: 'icon-btn bordered', type: 'button', title: 'Archived Cards', 'aria-label': 'Archived Cards', onclick: () => this.openArchived() }, icon('archive'));
    this.el.search = search;
    this.el.filterSummary = summary;
    this.el.filterClear = clear;
    this.el.filterBar.replaceChildren(
      h('div', { class: 'search-wrap' }, icon('search'), search),
      h('div', { class: 'filter-controls' }, assignee, priority, due, labels),
      h('div', { class: 'filter-end' }, summary, clear, archived),
    );
    this.renderFilterSummary();
  }

  clearFilters() {
    Object.assign(this.filters, { q: '', assignee: '', priority: '', due: '' });
    this.filters.labels.clear();
    this.renderFilters();
    this.onFiltersChanged();
  }

  onFiltersChanged() {
    this.renderFilterSummary();
    this.scheduleRender();
  }

  renderFilterSummary() {
    if (!this.el?.filterSummary) return;
    const on = this.filtering;
    const total = this.cards.size;
    const shown = on ? [...this.cards.values()].filter((c) => this.matches(c)).length : total;
    this.el.filterSummary.textContent = on ? `${shown} of ${total} cards` : '';
    this.el.filterSummary.title = on ? 'Clear filters to drag cards.' : '';
    this.el.filterClear.hidden = !on;
    this.el.filterBar.classList.toggle('active', on);
  }

  renderHeader() {
    if (!this.el) return;
    const b = this.board;
    const owner = b.isOwner;
    const titleBits = [
      h('span', { class: 'swatch', style: { '--sw': this.ctx.colorVar(b.color) } }),
      h('h1', null, b.title),
    ];
    const presence = h('div', { class: 'presence', title: 'People Viewing This Board Now' });
    this.el.presence = presence;

    const activityBtn = h(
      'button',
      {
        class: 'icon-btn bordered',
        type: 'button',
        'aria-label': 'Activity',
        title: 'Activity',
        'aria-pressed': String(this.showActivity),
        onclick: () => this.toggleActivity(),
      },
      icon('activity'),
      this.unread ? h('span', { class: 'dot' }) : null,
    );

    this.el.header.replaceChildren(
      this.ctx.menuButton(),
      h(
        'div',
        { class: 'topbar-title' },
        owner
          ? h('button', { class: 'title-btn', type: 'button', title: 'Edit Board Details', onclick: () => this.openSettings() }, h('span', { class: 'topbar-title' }, titleBits))
          : titleBits,
        b.description ? [h('span', { class: 'divider' }), h('span', { class: 'desc' }, b.description)] : null,
      ),
      h(
        'div',
        { class: 'topbar-actions' },
        presence,
        h(
          'button',
          { class: 'btn', type: 'button', onclick: () => this.openMembers(), title: owner ? 'Share Board' : 'Members' },
          icon(owner ? 'userPlus' : 'users'),
          h('span', { class: 'hide-sm' }, owner ? 'Share' : 'Members'),
          h('span', { class: 'mono faint' }, String(this.members.length)),
        ),
        activityBtn,
        owner ? h('button', { class: 'icon-btn bordered hide-sm', type: 'button', 'aria-label': 'Board Settings', title: 'Board Settings', onclick: () => this.openSettings() }, icon('settings')) : null,
      ),
    );
    this.renderPresence();
  }

  renderPresence() {
    const el = this.el?.presence;
    if (!el) return;
    const users = this.presence.length ? this.presence : [{ id: this.me.id, name: this.me.name }];
    const n = users.length;
    el.replaceChildren(
      h('span', { class: 'live' }, h('span', { class: `pulse ${this.connected ? '' : 'off'}` }), h('span', { class: 'live-text' }, this.connected ? `${n} Online` : 'Offline')),
      avatarStack(users, 4, 'sm'),
    );
  }

  renderCanvas() {
    const canvas = this.el.canvas;
    this.renderFilterSummary();
    // Keep scroll and composer focus across re-renders.
    const scrollLeft = canvas.scrollLeft;
    const scrolls = new Map([...canvas.querySelectorAll('.cards')].map((c) => [c.dataset.listId, c.scrollTop]));
    const active = document.activeElement;
    const refocus = active?.closest?.('[data-composer]') ? active.closest('[data-composer]').dataset.composer : null;

    const lists = this.sortedLists();
    canvas.replaceChildren(...lists.map((l, i) => this.columnEl(l, i)), this.addListEl());

    canvas.scrollLeft = scrollLeft;
    for (const el of canvas.querySelectorAll('.cards')) el.scrollTop = scrolls.get(el.dataset.listId) ?? 0;
    if (refocus) {
      const input = canvas.querySelector(`[data-composer="${refocus}"] textarea, [data-composer="${refocus}"] input`);
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  columnEl(list, index) {
    const all = this.cardsIn(list.id);
    const cards = this.visibleIn(list.id);
    const cardsEl = h('div', { class: 'cards', dataset: { listId: list.id } }, cards.map((c) => this.cardEl(c)));
    const menuBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': `List Actions for ${list.title}`, draggable: 'false' }, icon('more'));
    menuBtn.addEventListener('click', () =>
      popover(menuBtn, [
        { icon: 'edit', label: 'Rename List', onSelect: () => this.renameList(list) },
        { icon: 'plus', label: 'Add Card', onSelect: () => this.openComposer(list.id) },
        { icon: 'trash', label: 'Delete List', danger: true, onSelect: () => this.deleteList(list) },
      ]),
    );

    const head = h(
      'header',
      { class: 'column-head', draggable: 'true', title: 'Drag to Reorder' },
      h('span', { class: 'column-index' }, pad(index + 1)),
      h('h2', { class: 'column-title' }, list.title),
      h('span', { class: 'count' }, this.filtering ? `${cards.length}/${all.length}` : String(all.length)),
      menuBtn,
    );
    head.addEventListener('dblclick', () => this.renameList(list));

    const column = h('section', { class: 'column', dataset: { listId: list.id }, 'aria-label': list.title }, head, cardsEl, h('div', { class: 'column-foot' }, this.composerEl(list.id)));

    head.addEventListener('dragstart', (e) => {
      if (e.target !== head) return;
      this.drag = { type: 'list', id: list.id, target: null };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', list.id);
      requestAnimationFrame(() => column.classList.add('dragging'));
    });
    head.addEventListener('dragend', () => this.endDrag());

    column.addEventListener('dragover', (e) => {
      if (this.drag?.type !== 'card') return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const items = [...cardsEl.querySelectorAll('.card:not(.dragging)')];
      let i = items.findIndex((it) => {
        const r = it.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
      });
      if (i === -1) i = items.length;
      this.drag.target = { listId: list.id, index: i };
      const marker = this.marker('drop-marker');
      if (i < items.length) cardsEl.insertBefore(marker, items[i]);
      else cardsEl.append(marker);
    });
    column.addEventListener('drop', (e) => {
      if (this.drag?.type !== 'card') return;
      e.preventDefault();
      this.dropCard();
    });
    return column;
  }

  cardEl(card) {
    const due = dueInfo(card.dueDate);
    const assignee = card.assigneeId ? this.member(card.assigneeId) : null;
    const foot = [];
    if (card.priority !== 'none') foot.push(h('span', { class: `chip prio-${card.priority}`, title: `${capital(card.priority)} Priority` }, priorityIcon(card.priority), capital(card.priority)));
    if (due) foot.push(h('span', { class: `chip ${due.state}`, title: `Due ${due.label}` }, icon('calendar'), due.label));
    if (card.description) foot.push(h('span', { class: 'chip', title: 'Has a Description' }, icon('text')));
    const items = card.checklist ?? [];
    if (items.length) {
      const done = items.filter((i) => i.done).length;
      foot.push(h('span', { class: `chip ${done === items.length ? 'done' : ''}`, title: `Checklist: ${done} of ${items.length} Done` }, icon('checklist'), `${done}/${items.length}`));
    }
    if (card.commentCount) foot.push(h('span', { class: 'chip', title: card.commentCount === 1 ? '1 Comment' : `${card.commentCount} Comments` }, icon('comment'), String(card.commentCount)));
    if (card.attachments?.length) foot.push(h('span', { class: 'chip', title: card.attachments.length === 1 ? '1 File' : `${card.attachments.length} Files` }, icon('paperclip'), String(card.attachments.length)));
    if (assignee) foot.push(avatar(assignee, 'sm'));

    const el = h(
      'article',
      {
        class: `card ${this.flash.has(card.id) ? 'flash' : ''}`,
        // A filtered column hides cards, so drop positions would be wrong.
        draggable: this.filtering ? 'false' : 'true',
        tabindex: '0',
        role: 'button',
        'aria-label': `Open Card ${card.title}`,
        dataset: { cardId: card.id },
      },
      card.labels.length ? h('div', { class: 'card-labels' }, card.labels.map((l) => h('span', { class: 'lbl', style: { '--lc': `var(--l-${l})` }, title: l }))) : null,
      h('div', { class: 'card-title' }, card.title),
      foot.length ? h('div', { class: 'card-foot' }, foot) : null,
    );
    el.addEventListener('click', () => {
      if (!this.justDragged) this.openCard(card.id);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.openCard(card.id);
      }
    });
    el.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      this.drag = { type: 'card', id: card.id, target: null };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', card.id);
      requestAnimationFrame(() => el.classList.add('dragging'));
    });
    el.addEventListener('dragend', () => this.endDrag());
    return el;
  }

  marker(cls) {
    if (!this.markerEl || this.markerEl.className !== cls) {
      this.markerEl?.remove();
      this.markerEl = h('div', { class: cls, 'aria-hidden': 'true' });
    }
    return this.markerEl;
  }

  bindCanvasDnD(canvas) {
    canvas.addEventListener('dragover', (e) => {
      if (this.drag?.type !== 'list') return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const cols = [...canvas.querySelectorAll('.column:not(.dragging)')];
      let i = cols.findIndex((c) => {
        const r = c.getBoundingClientRect();
        return e.clientX < r.left + r.width / 2;
      });
      if (i === -1) i = cols.length;
      this.drag.target = { index: i };
      const marker = this.marker('col-marker');
      canvas.insertBefore(marker, cols[i] ?? canvas.querySelector('.add-list'));
    });
    canvas.addEventListener('drop', (e) => {
      if (this.drag?.type !== 'list') return;
      e.preventDefault();
      this.dropList();
    });
  }

  endDrag() {
    this.markerEl?.remove();
    this.markerEl = null;
    this.drag = null;
    this.justDragged = true;
    setTimeout(() => (this.justDragged = false), 60);
    this.pendingRender = false;
    this.renderCanvas();
  }

  async dropCard() {
    const { id, target } = this.drag ?? {};
    const card = this.cards.get(id);
    if (!card || !target) return;
    const current = this.cardsIn(card.listId).findIndex((c) => c.id === id);
    if (card.listId === target.listId && current === target.index) return;

    const siblings = this.cardsIn(target.listId).filter((c) => c.id !== id);
    const fromList = card.listId;
    this.upsertCard({ id, listId: target.listId, position: positionAt(siblings, target.index) });
    this.markMine(id);
    try {
      const res = await api.moveCard(id, target.listId, target.index);
      this.markMine(id);
      this.upsertCard(res.card);
      this.scheduleRender();
    } catch (err) {
      toast(err.message, 'error');
      this.upsertCard({ id, listId: fromList });
      this.resync();
    }
  }

  async dropList() {
    const { id, target } = this.drag ?? {};
    if (!id || !target) return;
    const lists = this.sortedLists();
    const current = lists.findIndex((l) => l.id === id);
    if (current === target.index) return;
    const siblings = lists.filter((l) => l.id !== id);
    this.upsertList({ id, position: positionAt(siblings, target.index) });
    try {
      const res = await api.updateList(id, { index: target.index });
      this.upsertList(res.list);
      this.scheduleRender();
    } catch (err) {
      toast(err.message, 'error');
      this.resync();
    }
  }

  /* ---------------- Composers ---------------- */

  openComposer(listId) {
    this.composer = { listId, value: '' };
    this.renderCanvas();
    this.el.canvas.querySelector(`[data-composer="${listId}"] textarea`)?.focus();
  }

  composerEl(listId) {
    if (this.composer?.listId !== listId) {
      return h('button', { class: 'btn btn-ghost add-card', type: 'button', onclick: () => this.openComposer(listId) }, icon('plus'), 'Add Card');
    }
    const ta = h('textarea', { class: 'textarea', rows: 2, maxlength: 140, placeholder: 'What needs doing?', value: this.composer.value, 'aria-label': 'Card Title' });
    const close = () => {
      this.composer = null;
      this.renderCanvas();
    };
    const submit = async () => {
      const title = ta.value.trim();
      if (!title) return ta.focus();
      this.composer.value = '';
      ta.value = '';
      try {
        const { card } = await api.createCard(listId, { title });
        this.markMine(card.id);
        this.upsertCard(card);
        this.scheduleRender();
        const cardsEl = this.el.canvas.querySelector(`.cards[data-list-id="${listId}"]`);
        requestAnimationFrame(() => cardsEl && (cardsEl.scrollTop = cardsEl.scrollHeight));
      } catch (err) {
        toast(err.message, 'error');
        if (this.composer) this.composer.value = title;
        ta.value = title;
      }
    };
    ta.addEventListener('input', () => {
      if (this.composer) this.composer.value = ta.value;
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') close();
    });
    return h(
      'div',
      { class: 'composer', dataset: { composer: listId } },
      ta,
      h(
        'div',
        { class: 'composer-actions' },
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: submit }, 'Add Card'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancel', onclick: close }, icon('close')),
        h('span', { class: 'hint hide-sm' }, '↵ add · esc close'),
      ),
    );
  }

  addListEl() {
    if (!this.listComposer) {
      return h(
        'div',
        { class: 'add-list' },
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              this.listComposer = { value: '' };
              this.renderCanvas();
              this.el.canvas.querySelector('[data-composer="new-list"] input')?.focus();
            },
          },
          icon('plus'),
          'Add List',
        ),
      );
    }
    const input = h('input', { class: 'input', maxlength: 60, placeholder: 'List Name', value: this.listComposer.value, 'aria-label': 'List Name' });
    const close = () => {
      this.listComposer = null;
      this.renderCanvas();
    };
    input.addEventListener('input', () => {
      if (this.listComposer) this.listComposer.value = input.value;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
    const form = h(
      'form',
      { dataset: { composer: 'new-list' } },
      input,
      h('div', { class: 'composer-actions' }, h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Add List'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancel', onclick: close }, icon('close'))),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = input.value.trim();
      if (!title) return input.focus();
      try {
        const { list } = await api.createList(this.id, title);
        this.upsertList(list);
        this.listComposer = { value: '' };
        this.renderCanvas();
        this.el.canvas.scrollLeft = this.el.canvas.scrollWidth;
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    return h('div', { class: 'add-list' }, form);
  }

  /* ---------------- List actions ---------------- */

  async renameList(list) {
    const title = await promptModal({ title: 'Rename List', label: 'List Name', value: list.title, maxLength: 60 });
    if (!title || title === list.title) return;
    try {
      const res = await api.updateList(list.id, { title });
      this.upsertList(res.list);
      this.scheduleRender();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async deleteList(list) {
    const n = this.cardsIn(list.id).length;
    const ok = await confirmModal({
      title: `Delete “${list.title}”?`,
      message: n ? `This also deletes its ${n} card${n === 1 ? '' : 's'}. This cannot be undone.` : 'This cannot be undone.',
      confirmText: 'Delete List',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteList(list.id);
      this.lists = this.lists.filter((l) => l.id !== list.id);
      for (const c of [...this.cards.values()]) if (c.listId === list.id) this.cards.delete(c.id);
      this.scheduleRender();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* ---------------- Activity ---------------- */

  toggleActivity() {
    this.showActivity = !this.showActivity;
    localStorage.setItem('kanso-activity', this.showActivity ? 'open' : 'closed');
    if (this.showActivity) this.unread = false;
    this.renderHeader();
    this.renderDrawer();
  }

  renderDrawer() {
    const drawer = this.el?.drawer;
    if (!drawer) return;
    drawer.hidden = !this.showActivity;
    if (!this.showActivity) return;
    const items = this.activity.map((a) => {
      const li = h(
        'li',
        { class: a.fresh ? 'new' : '' },
        avatar(a.actor ?? { name: '?' }, 'sm'),
        h('div', null, h('b', null, a.actor?.name ?? 'Someone'), ' ', a.summary, h('time', { datetime: a.createdAt }, timeAgo(a.createdAt))),
      );
      a.fresh = false;
      return li;
    });
    drawer.replaceChildren(
      h('div', { class: 'drawer-head' }, h('h3', null, 'Activity'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close Activity', onclick: () => this.toggleActivity() }, icon('close'))),
      items.length ? h('ul', { class: 'feed' }, items) : h('p', { class: 'nav-empty', style: { padding: '0 16px' } }, 'No activity yet.'),
    );
  }

  /* ---------------- Card modal ---------------- */

  openCard(id) {
    const card = this.cards.get(id);
    if (!card) return;
    this.modal?.close();

    const view = this;
    let dirty = false;
    const touch = () => (dirty = true);

    const crumb = h('span', { class: 'crumb' });
    const titleEl = h('textarea', { class: 'title-input', rows: 1, maxlength: 140, 'aria-label': 'Title' });
    const autosize = () => {
      titleEl.style.height = 'auto';
      titleEl.style.height = `${titleEl.scrollHeight}px`;
    };
    titleEl.addEventListener('input', () => {
      touch();
      autosize();
    });
    titleEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.preventDefault();
    });

    const listSelect = h('select', { class: 'select', 'aria-label': 'List', onchange: touch });
    const assigneeSelect = h('select', { class: 'select', 'aria-label': 'Assignee', onchange: touch });
    const dueInput = h('input', { class: 'input', type: 'date', 'aria-label': 'Due Date', onchange: touch });
    const clearDue = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => ((dueInput.value = ''), touch()) }, 'Clear');
    const desc = h('textarea', { class: 'textarea', rows: 5, maxlength: 4000, placeholder: 'Add details, links or acceptance notes…', 'aria-label': 'Description', oninput: touch });

    let priority = card.priority;
    let labels = new Set(card.labels);
    const prioSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Priority' });
    const paintPriority = () =>
      prioSeg.replaceChildren(
        ...PRIORITIES.map((p) =>
          h(
            'button',
            { type: 'button', 'aria-pressed': String(p === priority), class: `prio-${p}`, onclick: () => ((priority = p), touch(), paintPriority()) },
            p === 'none' ? null : priorityIcon(p),
            capital(p),
          ),
        ),
      );
    const labelGroup = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Labels' });
    const paintLabels = () =>
      labelGroup.replaceChildren(
        ...LABELS.map((l) =>
          h(
            'button',
            {
              type: 'button',
              class: 'label-toggle',
              style: { '--lc': `var(--l-${l})` },
              'aria-pressed': String(labels.has(l)),
              'aria-label': `${capital(l)} Label`,
              title: capital(l),
              onclick: () => {
                labels.has(l) ? labels.delete(l) : labels.add(l);
                touch();
                paintLabels();
              },
            },
            h('i'),
          ),
        ),
      );

    // These save on their own. The board learns of each change through the socket echo too.
    const onCard = (c) => {
      view.markMine(id);
      view.upsertCard(c);
      view.scheduleRender();
      updateExtras(c);
    };
    const checklist = checklistSection({ cardId: id, onCard });
    const files = attachmentsSection({ cardId: id, enabled: view.uploads, onCard });
    const comments = commentsSection({ cardId: id, me: view.me, members: () => view.members, isOwner: () => view.board.isOwner, onCard });
    function updateExtras(c) {
      checklist.update(c);
      files.update(c);
    }

    const meta = h('p', { class: 'meta-line' });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save');
    const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close' }, icon('close'));

    function renderLists() {
      const c = view.cards.get(id);
      if (!c) return;
      const selected = dirty ? listSelect.value : c.listId;
      listSelect.replaceChildren(...view.sortedLists().map((l) => h('option', { value: l.id }, l.title)));
      listSelect.value = selected;
      crumb.textContent = `${view.board.title} / ${view.lists.find((l) => l.id === c.listId)?.title ?? 'List'}`;
    }
    function renderAssignees() {
      const c = view.cards.get(id);
      const selected = dirty ? assigneeSelect.value : c?.assigneeId ?? '';
      assigneeSelect.replaceChildren(h('option', { value: '' }, 'Unassigned'), ...view.members.map((m) => h('option', { value: m.id }, m.id === view.me.id ? `${m.name} (You)` : m.name)));
      assigneeSelect.value = view.member(selected) ? selected : '';
    }
    function fill() {
      const c = view.cards.get(id);
      if (!c) return;
      titleEl.value = c.title;
      desc.value = c.description;
      dueInput.value = c.dueDate ? String(c.dueDate).slice(0, 10) : '';
      priority = c.priority;
      labels = new Set(c.labels);
      dirty = false;
      renderLists();
      renderAssignees();
      paintPriority();
      paintLabels();
      updateExtras(c);
      const creator = view.member(c.createdById)?.name ?? 'a former member';
      meta.textContent = `Created by ${creator} · ${timeAgo(c.createdAt)} · updated ${timeAgo(c.updatedAt)}`;
      requestAnimationFrame(autosize);
    }

    const body = [
      titleEl,
      h(
        'dl',
        { class: 'props' },
        h('dt', null, 'List'),
        h('dd', null, listSelect),
        h('dt', null, 'Priority'),
        h('dd', null, prioSeg),
        h('dt', null, 'Assignee'),
        h('dd', null, assigneeSelect),
        h('dt', null, 'Due Date'),
        h('dd', null, dueInput, clearDue),
        h('dt', null, 'Labels'),
        h('dd', null, labelGroup),
      ),
      h('label', { class: 'field' }, h('span', null, 'Description'), desc),
      error,
      checklist.el,
      files.el,
      comments.el,
      meta,
    ];

    const deleteBtn = h('button', { class: 'btn btn-danger left', type: 'button', title: 'Delete Card' }, icon('trash'), h('span', { class: 'hide-sm' }, 'Delete'));
    const archiveBtn = h('button', { class: 'btn btn-ghost', type: 'button', title: 'Archive Card' }, icon('archive'), h('span', { class: 'hide-sm' }, 'Archive'));
    const { dialog, close } = openModal({
      className: 'card-modal',
      head: h('div', { class: 'modal-head' }, crumb, closeBtn),
      body,
      footer: [deleteBtn, archiveBtn, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), saveBtn],
      onClose: () => {
        if (view.modal?.id === id) view.modal = null;
      },
    });
    closeBtn.addEventListener('click', () => close());

    async function save() {
      const c = view.cards.get(id);
      if (!c) return close();
      const patch = {};
      const title = titleEl.value.trim();
      if (!title) {
        error.textContent = 'Title is required.';
        return titleEl.focus();
      }
      if (title !== c.title) patch.title = title;
      if (desc.value !== c.description) patch.description = desc.value;
      if (priority !== c.priority) patch.priority = priority;
      const nextLabels = LABELS.filter((l) => labels.has(l));
      if (nextLabels.join() !== LABELS.filter((l) => c.labels.includes(l)).join()) patch.labels = nextLabels;
      const due = dueInput.value || null;
      if (due !== (c.dueDate ? String(c.dueDate).slice(0, 10) : null)) patch.dueDate = due;
      const assigneeId = assigneeSelect.value || null;
      if (assigneeId !== c.assigneeId) patch.assigneeId = assigneeId;
      const moveTo = listSelect.value !== c.listId ? listSelect.value : null;

      if (!Object.keys(patch).length && !moveTo) return close();
      saveBtn.disabled = true;
      error.textContent = '';
      try {
        view.markMine(id);
        if (Object.keys(patch).length) view.upsertCard((await api.updateCard(id, patch)).card);
        if (moveTo) view.upsertCard((await api.moveCard(id, moveTo, view.cardsIn(moveTo).length)).card);
        view.markMine(id);
        view.scheduleRender();
        close();
      } catch (err) {
        error.textContent = err.message;
        saveBtn.disabled = false;
      }
    }

    saveBtn.addEventListener('click', save);
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        save();
      }
    });
    archiveBtn.addEventListener('click', async () => {
      try {
        view.markMine(id);
        await api.updateCard(id, { archived: true });
        view.cards.delete(id);
        view.scheduleRender();
        close();
        toast('Card archived. Restore it from Archived on the board.');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    deleteBtn.addEventListener('click', async () => {
      const ok = await confirmModal({ title: 'Delete This Card?', message: 'This cannot be undone.', confirmText: 'Delete Card', danger: true });
      if (!ok) return;
      try {
        view.markMine(id);
        await api.deleteCard(id);
        view.cards.delete(id);
        view.scheduleRender();
        close();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    fill();
    this.modal = {
      id,
      close,
      refill: () => {
        if (!dirty) return fill();
        renderLists();
        const c = view.cards.get(id);
        if (c) updateExtras(c);
      },
      renderLists,
      renderAssignees: () => {
        renderAssignees();
        comments.render();
      },
      onComment: (event, p) => comments.onEvent(event, p),
    };
    titleEl.focus();
  }

  /* ---------------- Archived cards ---------------- */

  async openArchived() {
    const view = this;
    const list = h('ul', { class: 'archived-list' }, h('li', { class: 'faint' }, 'Loading…'));
    const modal = openModal({
      title: 'Archived Cards',
      body: [h('p', null, 'Archived cards are hidden from the board. Restore one to put it back at the end of its list.'), list],
      footer: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Done')],
    });
    let cards = [];
    function render() {
      if (!cards.length) return list.replaceChildren(h('li', { class: 'faint' }, 'No archived cards.'));
      list.replaceChildren(
        ...cards.map((c) =>
          h(
            'li',
            null,
            h('div', { class: 'who' }, h('b', null, c.title), h('span', null, `${view.lists.find((l) => l.id === c.listId)?.title ?? 'List'} · archived ${timeAgo(c.archivedAt)}`)),
            h(
              'button',
              {
                class: 'btn btn-sm',
                type: 'button',
                onclick: async () => {
                  try {
                    view.markMine(c.id);
                    view.upsertCard((await api.updateCard(c.id, { archived: false })).card);
                    view.scheduleRender();
                    cards = cards.filter((x) => x.id !== c.id);
                    render();
                    toast(`Restored “${c.title}”.`);
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              },
              icon('restore'),
              'Restore',
            ),
            h(
              'button',
              {
                class: 'icon-btn',
                type: 'button',
                'aria-label': `Delete ${c.title}`,
                title: 'Delete Forever',
                onclick: async () => {
                  const ok = await confirmModal({ title: 'Delete This Card?', message: 'This cannot be undone.', confirmText: 'Delete Card', danger: true });
                  if (!ok) return;
                  try {
                    view.markMine(c.id);
                    await api.deleteCard(c.id);
                    cards = cards.filter((x) => x.id !== c.id);
                    render();
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              },
              icon('trash'),
            ),
          ),
        ),
      );
    }
    try {
      cards = (await api.archivedCards(this.id)).cards;
      render();
    } catch (err) {
      list.replaceChildren(h('li', { class: 'form-error' }, err.message));
    }
  }

  /* ---------------- Members ---------------- */

  openMembers() {
    const view = this;
    const owner = this.board.isOwner;
    const list = h('ul', { class: 'member-list' });
    const error = h('p', { class: 'form-error', role: 'alert' });

    function render() {
      list.replaceChildren(
        ...view.members.map((m) => {
          const isOwner = m.id === view.board.ownerId;
          return h(
            'li',
            null,
            avatar(m, 'lg'),
            h('div', { class: 'who' }, h('b', null, m.id === view.me.id ? `${m.name} (You)` : m.name), h('span', null, m.email)),
            isOwner ? h('span', { class: 'badge accent' }, 'Owner') : null,
            owner && !isOwner
              ? h(
                  'button',
                  {
                    class: 'icon-btn',
                    type: 'button',
                    'aria-label': `Remove ${m.name}`,
                    title: 'Remove from Board',
                    onclick: async () => {
                      const ok = await confirmModal({ title: `Remove ${m.name}?`, message: 'They will lose access to this board right away.', confirmText: 'Remove', danger: true });
                      if (!ok) return;
                      try {
                        await api.removeMember(view.id, m.id);
                        view.members = view.members.filter((x) => x.id !== m.id);
                        render();
                        view.renderHeader();
                      } catch (err) {
                        toast(err.message, 'error');
                      }
                    },
                  },
                  icon('trash'),
                )
              : null,
          );
        }),
      );
    }

    const body = [];
    if (owner) {
      const email = h('input', { class: 'input', type: 'email', required: true, placeholder: 'teammate@company.com', 'aria-label': 'Email to Invite', autocomplete: 'off' });
      const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Invite');
      const form = h('form', { class: 'invite' }, email, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        error.textContent = '';
        btn.disabled = true;
        try {
          const { member } = await api.addMember(view.id, email.value.trim());
          if (!view.member(member.id)) view.members.push(member);
          email.value = '';
          render();
          view.renderHeader();
          toast(`${member.name} can now see and edit this board.`);
        } catch (err) {
          error.textContent = err.message;
        } finally {
          btn.disabled = false;
          email.focus();
        }
      });
      body.push(h('p', null, 'Invite people who already have a Kanso account. Members can edit lists and cards. Only you can change settings or delete the board.'), form, error);
    } else {
      body.push(h('p', null, 'Everyone here can edit lists and cards. Only the owner can invite people or change settings.'));
    }
    body.push(list);

    const footer = owner
      ? [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Done')]
      : [
          h(
            'button',
            {
              class: 'btn btn-danger left',
              type: 'button',
              onclick: async () => {
                const ok = await confirmModal({ title: 'Leave This Board?', message: 'You will need a new invite to get back in.', confirmText: 'Leave Board', danger: true });
                if (!ok) return;
                try {
                  view.leavingSelf = true;
                  await api.removeMember(view.id, view.me.id);
                  toast(`You left “${view.board.title}”.`);
                  view.ctx.refreshBoards();
                  view.ctx.goHome();
                } catch (err) {
                  view.leavingSelf = false;
                  toast(err.message, 'error');
                }
              },
            },
            icon('logout'),
            'Leave Board',
          ),
          h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Done'),
        ];

    const modal = openModal({
      title: owner ? 'Share Board' : 'Members',
      body,
      footer,
      onClose: () => (view.membersModal = null),
    });
    render();
    modal.dialog.querySelector('input')?.focus();
    this.membersModal = { render, close: modal.close };
  }

  /* ---------------- Settings ---------------- */

  openSettings() {
    if (!this.board.isOwner) return;
    let modal;
    const extra = h(
      'div',
      { class: 'danger-zone' },
      h('p', null, this.board.archived ? 'Restore this board, or delete it with its lists and cards for everyone.' : 'Archive this board to hide it, or delete it with its lists and cards for everyone.'),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: async () => {
            modal?.close();
            await this.setBoardArchived(!this.board.archived);
          },
        },
        icon(this.board.archived ? 'restore' : 'archive'),
        this.board.archived ? 'Restore' : 'Archive',
      ),
      h(
        'button',
        {
          class: 'btn btn-danger',
          type: 'button',
          onclick: async () => {
            const ok = await confirmModal({
              title: `Delete “${this.board.title}”?`,
              message: 'All lists, cards and activity will be removed for every member. This cannot be undone.',
              confirmText: 'Delete Board',
              danger: true,
            });
            if (!ok) return;
            try {
              this.deletingSelf = true;
              await api.deleteBoard(this.id);
              modal?.close();
              toast('Board deleted.');
              this.ctx.refreshBoards();
              this.ctx.goHome();
            } catch (err) {
              this.deletingSelf = false;
              toast(err.message, 'error');
            }
          },
        },
        'Delete',
      ),
    );
    modal = this.ctx.boardFormModal({
      title: 'Board Settings',
      board: this.board,
      submitText: 'Save Changes',
      extra,
      onSubmit: async (body) => {
        const { board } = await api.updateBoard(this.id, body);
        this.board = { ...this.board, ...board };
        this.renderHeader();
        this.ctx.refreshBoards();
      },
    });
  }
}
