import { api } from './api.js';
import { avatar, h, icon, openModal, timeAgo, toast } from './dom.js';

let unread = 0;
let bellEl = null;

export function notificationText(n) {
  const who = n.actor?.name ?? 'Someone';
  if (n.type === 'assigned') return `${who} assigned you to “${n.cardTitle}”`;
  if (n.type === 'mentioned') return `${who} mentioned you on “${n.cardTitle}”`;
  return `${who} added you to “${n.boardTitle}”`;
}

function link(n) {
  return n.cardId ? `#/b/${n.boardId}/c/${n.cardId}` : `#/b/${n.boardId}`;
}

/** Updates the bell and the dot on the phone menu button. */
function paint() {
  document.documentElement.toggleAttribute('data-unread', unread > 0);
  if (!bellEl) return;
  bellEl.setAttribute('aria-label', unread ? `Notifications, ${unread} Unread` : 'Notifications');
  bellEl.querySelector('.bell-count')?.remove();
  if (unread) bellEl.append(h('span', { class: 'bell-count' }, unread > 9 ? '9+' : String(unread)));
}

export function bellButton() {
  bellEl = h('button', { class: 'icon-btn bell', type: 'button', title: 'Notifications', onclick: openPanel }, icon('bell'));
  paint();
  return bellEl;
}

export async function loadUnread() {
  try {
    unread = (await api.notifications()).unreadCount;
    paint();
  } catch {
    /* the bell just stays quiet */
  }
}

/** Socket events for the signed-in person. */
export function onNotification(event, p) {
  if (event === 'notification:new') {
    unread = p.unreadCount;
    paint();
    toast(notificationText(p.notification));
  } else if (event === 'notification:read') {
    unread = p.unreadCount;
    paint();
  }
}

export function resetNotifications() {
  unread = 0;
  bellEl = null;
  paint();
}

async function openPanel() {
  const list = h('ul', { class: 'notif-list' }, h('li', { class: 'notif-empty' }, 'Loading…'));
  const modal = openModal({
    title: 'Notifications',
    className: 'sm',
    body: list,
    footer: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Done')],
  });
  try {
    const { notifications } = await api.notifications();
    list.replaceChildren(
      ...(notifications.length
        ? notifications.map((n) =>
            h(
              'li',
              null,
              h(
                'a',
                { class: `notif ${n.read ? '' : 'unread'}`, href: link(n), onclick: () => modal.close() },
                avatar(n.actor ?? { name: '?' }, 'sm'),
                h('span', { class: 'notif-text' }, h('span', null, notificationText(n)), h('span', { class: 'notif-meta' }, `${n.boardTitle} · ${timeAgo(n.createdAt)}`)),
                n.read ? null : h('span', { class: 'notif-dot', 'aria-label': 'Unread' }),
              ),
            ),
          )
        : [h('li', { class: 'notif-empty' }, 'You are all caught up. Assignments and @mentions show up here.')]),
    );
    // Opening the panel counts as reading them. The dots stay until next time.
    if (notifications.some((n) => !n.read)) {
      unread = (await api.markRead()).unreadCount;
      paint();
    }
  } catch (err) {
    list.replaceChildren(h('li', { class: 'notif-empty' }, err.message));
  }
}
