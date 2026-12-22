import { api } from './api.js';
import { avatar, confirmModal, h, icon, timeAgo, toast } from './dom.js';

/* Card sections that save on their own, without the dialog's Save button. */

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/* ---------------- Checklist ---------------- */

export function checklistSection({ cardId, onCard }) {
  let items = [];
  let editing = null; // { id, value }
  const bar = h('i');
  const progress = h('span', { class: 'progress-text' });
  const list = h('ul', { class: 'checklist' });
  const addInput = h('input', { class: 'input', maxlength: 200, placeholder: 'Add an item', 'aria-label': 'New Checklist Item' });

  async function run(promise) {
    try {
      onCard((await promise).card);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  addInput.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    const text = addInput.value.trim();
    if (!text) return;
    addInput.disabled = true;
    await run(api.addItem(cardId, text));
    addInput.disabled = false;
    addInput.value = '';
    addInput.focus();
  });

  function itemEl(item) {
    if (editing?.id === item.id) {
      const input = h('input', { class: 'input', maxlength: 200, value: editing.value, 'aria-label': 'Edit Item' });
      input.addEventListener('input', () => (editing.value = input.value));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const text = input.value.trim();
          editing = null;
          if (text && text !== item.text) run(api.updateItem(cardId, item.id, { text }));
          else render();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          editing = null;
          render();
        }
      });
      input.addEventListener('blur', () => {
        if (editing?.id !== item.id) return;
        const text = input.value.trim();
        editing = null;
        if (text && text !== item.text) run(api.updateItem(cardId, item.id, { text }));
        else render();
      });
      requestAnimationFrame(() => input.isConnected && document.activeElement !== input && input.focus());
      return h('li', { class: 'editing' }, input);
    }
    const box = h('input', { type: 'checkbox', checked: item.done, 'aria-label': `Done: ${item.text}` });
    box.addEventListener('change', () => run(api.updateItem(cardId, item.id, { done: box.checked })));
    return h(
      'li',
      { class: item.done ? 'done' : '' },
      box,
      h(
        'button',
        {
          class: 'item-text',
          type: 'button',
          title: 'Edit Item',
          onclick: () => {
            editing = { id: item.id, value: item.text };
            render();
          },
        },
        item.text,
      ),
      h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': `Remove ${item.text}`, title: 'Remove Item', onclick: () => run(api.deleteItem(cardId, item.id)) }, icon('close')),
    );
  }

  function render() {
    const done = items.filter((i) => i.done).length;
    const pct = items.length ? Math.round((done / items.length) * 100) : 0;
    bar.style.width = `${pct}%`;
    progress.textContent = items.length ? `${done}/${items.length}` : '';
    if (editing && !items.some((i) => i.id === editing.id)) editing = null;
    list.replaceChildren(...items.map(itemEl));
    el.classList.toggle('complete', items.length > 0 && done === items.length);
  }

  const el = h(
    'section',
    { class: 'card-section', 'aria-label': 'Checklist' },
    h('h4', null, icon('checklist'), 'Checklist', progress),
    h('div', { class: 'progress' }, bar),
    list,
    addInput,
  );

  return {
    el,
    update(card) {
      items = card.checklist ?? [];
      render();
    },
  };
}

/* ---------------- Comments ---------------- */

/** Splits a comment into text and highlighted @mentions of current members. */
function commentBody(body, members) {
  const names = members.map((m) => m.name.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return body;
  const re = new RegExp(`(^|[^\\w@])(@(?:${names.map(escapeRegex).join('|')}))(?![\\w])`, 'gi');
  const out = [];
  let last = 0;
  for (const m of body.matchAll(re)) {
    const start = m.index + m[1].length;
    out.push(body.slice(last, start), h('span', { class: 'mention' }, m[2]));
    last = start + m[2].length;
  }
  out.push(body.slice(last));
  return out;
}

export function commentsSection({ cardId, me, members, isOwner, onCard }) {
  let comments = [];
  let loaded = false;
  const list = h('ul', { class: 'comments' }, h('li', { class: 'faint' }, 'Loading comments…'));
  const input = h('textarea', { class: 'textarea', rows: 2, maxlength: 2000, placeholder: 'Write a comment. Type @ to mention someone.', 'aria-label': 'New Comment' });
  const postBtn = h('button', { class: 'btn btn-sm btn-primary', type: 'button' }, 'Comment');
  const suggest = h('ul', { class: 'mention-menu', role: 'listbox', hidden: true });
  let options = [];
  let active = 0;

  function render() {
    if (!loaded) return;
    if (!comments.length) return list.replaceChildren(h('li', { class: 'faint' }, 'No comments yet.'));
    list.replaceChildren(
      ...comments.map((c) =>
        h(
          'li',
          { class: 'comment' },
          avatar(c.author, 'sm'),
          h(
            'div',
            { class: 'comment-main' },
            h('div', { class: 'comment-head' }, h('b', null, c.author.name), h('span', { class: 'faint' }, timeAgo(c.createdAt))),
            h('p', null, commentBody(c.body, members())),
          ),
          c.author.id === me.id || isOwner()
            ? h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Delete Comment', title: 'Delete Comment', onclick: () => remove(c) }, icon('trash'))
            : null,
        ),
      ),
    );
  }

  async function remove(c) {
    const ok = await confirmModal({ title: 'Delete This Comment?', message: 'This cannot be undone.', confirmText: 'Delete Comment', danger: true });
    if (!ok) return;
    try {
      await api.deleteComment(c.id);
      comments = comments.filter((x) => x.id !== c.id);
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function post() {
    const body = input.value.trim();
    if (!body) return input.focus();
    postBtn.disabled = true;
    try {
      const res = await api.addComment(cardId, body);
      if (!comments.some((c) => c.id === res.comment.id)) comments.push(res.comment);
      input.value = '';
      closeSuggest();
      render();
      onCard(res.card);
      list.lastElementChild?.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      toast(err.message, 'error');
    }
    postBtn.disabled = false;
  }

  /* @ autocomplete */
  function mentionQuery() {
    const before = input.value.slice(0, input.selectionStart);
    const m = before.match(/(^|[^\w@])@([^@\n]{0,30})$/);
    return m ? { query: m[2], start: before.length - m[2].length - 1 } : null;
  }
  function closeSuggest() {
    suggest.hidden = true;
    options = [];
  }
  function openSuggest() {
    const q = mentionQuery();
    if (!q) return closeSuggest();
    const needle = q.query.toLowerCase();
    options = members()
      .filter((m) => m.name.toLowerCase().includes(needle))
      .sort((a, b) => a.name.toLowerCase().indexOf(needle) - b.name.toLowerCase().indexOf(needle))
      .slice(0, 6);
    if (!options.length) return closeSuggest();
    active = Math.min(active, options.length - 1);
    suggest.replaceChildren(
      ...options.map((m, i) =>
        h(
          'li',
          {
            role: 'option',
            'aria-selected': String(i === active),
            onmousedown: (e) => {
              e.preventDefault(); // keep focus in the textarea
              pick(m);
            },
          },
          avatar(m, 'sm'),
          m.name,
        ),
      ),
    );
    suggest.hidden = false;
  }
  function pick(member) {
    const q = mentionQuery();
    if (!q) return;
    const end = input.selectionStart;
    const insert = `@${member.name} `;
    input.value = input.value.slice(0, q.start) + insert + input.value.slice(end);
    const caret = q.start + insert.length;
    input.setSelectionRange(caret, caret);
    closeSuggest();
    input.focus();
  }

  input.addEventListener('input', () => {
    active = 0;
    openSuggest();
  });
  input.addEventListener('blur', () => setTimeout(closeSuggest, 100));
  input.addEventListener('keydown', (e) => {
    if (!suggest.hidden && options.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        openSuggest();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        pick(options[active]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSuggest();
        return;
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      // Post the comment instead of saving the card.
      e.preventDefault();
      e.stopPropagation();
      post();
    }
  });
  postBtn.addEventListener('click', post);

  const el = h(
    'section',
    { class: 'card-section', 'aria-label': 'Comments' },
    h('h4', null, icon('comment'), 'Comments'),
    list,
    h('div', { class: 'comment-composer' }, input, suggest, h('div', { class: 'composer-actions' }, h('span', { class: 'faint hint hide-sm' }, 'Ctrl + Enter to post'), postBtn)),
  );

  api.comments(cardId).then(
    (res) => {
      // Keep any that arrived live while loading.
      const ids = new Set(res.comments.map((c) => c.id));
      comments = [...res.comments, ...comments.filter((c) => !ids.has(c.id))];
      loaded = true;
      render();
    },
    (err) => list.replaceChildren(h('li', { class: 'form-error' }, err.message)),
  );

  return {
    el,
    render,
    onEvent(event, p) {
      if (event === 'comment:created' && !comments.some((c) => c.id === p.id)) comments.push(p);
      if (event === 'comment:deleted') comments = comments.filter((c) => c.id !== p.id);
      render();
    },
  };
}

/* ---------------- Attachments (Cloudinary) ---------------- */

function resourceTypeFor(file) {
  // SVG can carry scripts, so it is stored as a plain file.
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return 'image';
  if (file.type.startsWith('video/')) return 'video';
  return 'raw';
}

export function attachmentsSection({ cardId, enabled, onCard }) {
  let files = [];
  const uploading = new Map(); // temp id -> name
  const grid = h('ul', { class: 'files' });
  const picker = h('input', { type: 'file', multiple: true, hidden: true });
  const addBtn = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => picker.click() }, icon('upload'), 'Upload');
  const hint = h('p', { class: 'faint hint' }, enabled ? 'Up to 10 MB per file.' : 'File uploads are not set up on this server.');

  async function upload(file) {
    if (file.size > MAX_FILE_BYTES) {
      toast(`${file.name} is larger than 10 MB.`, 'error');
      return;
    }
    const temp = Math.random().toString(36).slice(2);
    uploading.set(temp, file.name);
    render();
    try {
      const resourceType = resourceTypeFor(file);
      const { uploadUrl, fields } = await api.signUpload(cardId, { filename: file.name.slice(0, 160), resourceType });
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      form.append('file', file);
      const res = await fetch(uploadUrl, { method: 'POST', body: form, credentials: 'omit' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error?.message || 'The upload failed. Please try again.');
      const { card } = await api.addAttachment(cardId, {
        publicId: out.public_id,
        version: out.version,
        signature: out.signature,
        resourceType,
        format: resourceType === 'raw' ? '' : String(out.format ?? '').toLowerCase(),
        bytes: out.bytes,
        name: file.name.slice(0, 160),
      });
      onCard(card);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      uploading.delete(temp);
      render();
    }
  }

  picker.addEventListener('change', () => {
    const chosen = [...picker.files];
    picker.value = '';
    chosen.forEach(upload);
  });

  async function remove(f) {
    const ok = await confirmModal({ title: `Remove ${f.name}?`, message: 'The file is deleted for everyone on this board.', confirmText: 'Remove File', danger: true });
    if (!ok) return;
    try {
      onCard((await api.deleteAttachment(cardId, f.id)).card);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function render() {
    el.hidden = !enabled && !files.length;
    addBtn.hidden = !enabled;
    grid.replaceChildren(
      ...files.map((f) =>
        h(
          'li',
          { class: 'file' },
          h(
            'a',
            { class: 'file-open', href: f.url, target: '_blank', rel: 'noopener noreferrer', title: `Open ${f.name}` },
            f.isImage ? h('img', { src: f.thumbUrl, alt: '', loading: 'lazy' }) : h('span', { class: 'file-icon' }, icon('file'), h('small', null, (f.format || f.name.split('.').pop() || 'file').slice(0, 5).toUpperCase())),
            h('span', { class: 'file-name' }, f.name),
            h('span', { class: 'faint' }, formatBytes(f.bytes)),
          ),
          h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': `Remove ${f.name}`, title: 'Remove File', onclick: () => remove(f) }, icon('trash')),
        ),
      ),
      ...[...uploading.values()].map((name) =>
        h('li', { class: 'file uploading' }, h('span', { class: 'file-open' }, h('span', { class: 'file-icon' }, h('span', { class: 'spinner sm' })), h('span', { class: 'file-name' }, name), h('span', { class: 'faint' }, 'Uploading…'))),
      ),
    );
  }

  const el = h(
    'section',
    { class: 'card-section', 'aria-label': 'Files' },
    h('h4', null, icon('paperclip'), 'Files', addBtn),
    grid,
    picker,
    enabled ? hint : null,
  );

  return {
    el,
    update(card) {
      files = card.attachments ?? [];
      render();
    },
  };
}
