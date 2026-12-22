import { api } from './api.js';
import { h, icon, toast } from './dom.js';

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Puts a task in Overdue, Today, This Week, Later or No Due Date. */
function groupOf(task) {
  if (!task.dueDate) return 'none';
  const key = String(task.dueDate).slice(0, 10);
  const today = dateKey(new Date());
  const week = dateKey(new Date(Date.now() + 7 * 86400000));
  if (key < today) return 'overdue';
  if (key === today) return 'today';
  if (key <= week) return 'week';
  return 'later';
}

const GROUPS = [
  ['overdue', 'Overdue'],
  ['today', 'Today'],
  ['week', 'This Week'],
  ['later', 'Later'],
  ['none', 'No Due Date'],
];

/** "My Tasks": every open card assigned to me, across all my boards. */
export class TasksView {
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.kind = 'tasks';
    this.destroyed = false;
    this.root.replaceChildren(
      h('header', { class: 'topbar' }, ctx.menuButton(), h('div', { class: 'topbar-title' }, h('h1', null, 'My Tasks'))),
      (this.page = h('div', { class: 'page' }, h('div', { class: 'boot' }, h('div', { class: 'spinner', 'aria-label': 'Loading Tasks' })))),
    );
    this.load();
  }

  async load() {
    try {
      const { tasks } = await api.tasks();
      if (!this.destroyed) this.render(tasks);
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
    }
  }

  // Assignments change on other boards, so refresh on any card news for me.
  handle(event, p) {
    if (event === 'notification:new' && p?.notification?.type === 'assigned') this.load();
  }

  resync() {
    this.load();
  }

  destroy() {
    this.destroyed = true;
  }

  render(tasks) {
    const intro = h('div', { class: 'page-head' }, h('div', null, h('h2', null, 'My Tasks'), h('p', null, 'Cards assigned to you on all your boards, soonest due first.')));
    if (!tasks.length) {
      this.page.replaceChildren(
        intro,
        h('div', { class: 'empty' }, icon('tasks'), h('h3', null, 'Nothing Assigned to You'), h('p', null, 'When someone assigns you a card, it shows up here.')),
      );
      return;
    }
    const sections = GROUPS.map(([id, title]) => {
      const items = tasks.filter((t) => groupOf(t) === id);
      if (!items.length) return null;
      return h(
        'section',
        { class: `task-group ${id}`, 'aria-label': title },
        h('h3', null, title, h('span', { class: 'count' }, String(items.length))),
        h('ul', { class: 'task-list' }, items.map((t) => this.row(t))),
      );
    });
    this.page.replaceChildren(intro, ...sections.filter(Boolean));
  }

  row(t) {
    const done = t.checklist.filter((i) => i.done).length;
    const due = t.dueDate
      ? new Date(`${String(t.dueDate).slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
      : null;
    return h(
      'li',
      null,
      h(
        'a',
        { class: 'task', href: `#/b/${t.board.id}/c/${t.id}` },
        h('span', { class: 'swatch', style: { '--sw': this.ctx.colorVar(t.board.color) } }),
        h('span', { class: 'task-main' }, h('span', { class: 'task-title' }, t.title), h('span', { class: 'task-where' }, `${t.board.title} · ${t.listTitle}`)),
        h(
          'span',
          { class: 'task-meta' },
          t.priority !== 'none' ? h('span', { class: `chip prio-${t.priority}` }, capital(t.priority)) : null,
          t.checklist.length ? h('span', { class: `chip ${done === t.checklist.length ? 'done' : ''}` }, icon('checklist'), `${done}/${t.checklist.length}`) : null,
          due ? h('span', { class: `chip ${groupOf(t) === 'overdue' ? 'overdue' : ''}` }, icon('calendar'), due) : null,
        ),
      ),
    );
  }
}
