import { h, icon } from './dom.js';

// New passwords: at least 12 characters with a symbol. Matches the server rule.
export const PASSWORD_HINT = 'At least 12 characters, with a symbol like ! @ # or -.';

export function passwordProblem(value) {
  if (value.length < 12) return 'Password must be at least 12 characters.';
  if (!/[^A-Za-z0-9\s]/.test(value)) return 'Password must include a symbol, like ! @ # or -.';
  return null;
}

/** Password input with a show/hide button. Returns { el, input }. */
export function passwordField({ id, name = 'password', label = 'Password', autocomplete, placeholder, hint }) {
  const input = h('input', {
    id,
    class: 'input',
    name,
    type: 'password',
    autocomplete,
    required: true,
    maxlength: 128,
    placeholder,
    'aria-describedby': hint ? `${id}-hint` : null,
  });
  const toggle = h('button', { class: 'pw-toggle', type: 'button', 'aria-label': 'Show password', 'aria-pressed': 'false', 'aria-controls': id }, icon('eye'));
  toggle.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    toggle.setAttribute('aria-pressed', String(show));
    toggle.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
  });
  const el = h(
    'div',
    { class: 'field' },
    h('label', { for: id }, label),
    h('div', { class: 'pw-wrap' }, input, toggle),
    hint ? h('p', { class: 'hint', id: `${id}-hint` }, hint) : null,
  );
  return { el, input };
}
