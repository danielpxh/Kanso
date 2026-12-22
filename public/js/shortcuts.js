import { h, openModal } from './dom.js';

const SHORTCUTS = [
  ['?', 'Show Keyboard Shortcuts'],
  ['/', 'Search Cards on a Board'],
  ['N', 'New Card in the Selected List'],
  ['← ↑ → ↓', 'Move Between Cards'],
  ['Enter', 'Open the Selected Card'],
  ['G then H', 'Go to Overview'],
  ['G then T', 'Go to My Tasks'],
  ['Esc', 'Close a Dialog or Clear Search'],
  ['Ctrl + Enter', 'Save a Card or Post a Comment'],
];

export function openShortcutsHelp() {
  const modal = openModal({
    title: 'Keyboard Shortcuts',
    className: 'sm',
    body: h('dl', { class: 'shortcuts' }, SHORTCUTS.map(([keys, what]) => [h('dt', null, keys.split(' ').map((k) => (/^(then|\+)$/.test(k) ? ` ${k} ` : h('kbd', null, k)))), h('dd', null, what)])),
    footer: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Done')],
  });
}

const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * One global key handler. Views get first say through view.handleKey(e);
 * it returns true when it used the key.
 */
export function installShortcuts(getView) {
  let pendingG = 0;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (typing(e.target) || document.querySelector('dialog[open], .popover')) return;

    if (pendingG && Date.now() - pendingG < 1200) {
      pendingG = 0;
      const to = { h: '#/', t: '#/tasks' }[e.key.toLowerCase()];
      if (to) {
        e.preventDefault();
        location.hash = to;
        return;
      }
    }
    if (e.key === '?') {
      e.preventDefault();
      openShortcutsHelp();
      return;
    }
    if (e.key.toLowerCase() === 'g') {
      pendingG = Date.now();
      return;
    }
    if (getView()?.handleKey?.(e)) e.preventDefault();
  });
}
