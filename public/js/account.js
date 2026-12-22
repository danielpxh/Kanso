import { api } from './api.js';
import { h, icon, logo, openModal, toast } from './dom.js';
import { PASSWORD_HINT, passwordField, passwordProblem } from './password.js';

const PROVIDER_LABELS = { google: 'Google', github: 'GitHub', sso: 'SSO' };

/**
 * Account settings: display name, password and sign-in methods.
 * ctx: { me, providers: Promise<[{id,label}]>, onChange(user) }
 */
export function openAccountModal(ctx) {
  let me = { connected: [], ...ctx.me };
  const body = h('div', { class: 'account' });
  const modal = openModal({
    title: 'Account Settings',
    body,
    footer: [h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => modal.close() }, 'Close')],
  });

  function changed(user) {
    me = { ...me, ...user };
    ctx.onChange(user);
  }

  /* ---- Profile ---- */
  const nameInput = h('input', { id: 'acct-name', class: 'input', name: 'name', required: true, maxlength: 60, autocomplete: 'name', value: me.name });
  const nameError = h('p', { class: 'form-error', role: 'alert' });
  const saveName = h('button', { class: 'btn btn-primary', type: 'submit', disabled: true }, 'Save Name');
  nameInput.addEventListener('input', () => {
    const v = nameInput.value.trim();
    saveName.disabled = !v || v === me.name;
  });
  const profileForm = h(
    'form',
    { class: 'account-section', 'aria-labelledby': 'acct-profile' },
    h('h4', { id: 'acct-profile' }, 'Profile'),
    h('div', { class: 'field' }, h('label', { for: 'acct-name' }, 'Display Name'), nameInput, h('p', { class: 'hint' }, 'Shown to everyone on your boards.')),
    h('div', { class: 'field' }, h('span', null, 'Email'), h('div', { class: 'readonly' }, me.email), h('p', { class: 'hint' }, 'You cannot change your email yet.')),
    nameError,
    h('div', { class: 'account-actions' }, saveName),
  );
  profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    nameError.textContent = '';
    saveName.disabled = true;
    try {
      const { user } = await api.updateMe({ name: nameInput.value.trim() });
      changed(user);
      nameInput.value = user.name;
      toast('Name saved.');
    } catch (err) {
      nameError.textContent = err.message;
      saveName.disabled = false;
    }
  });

  /* ---- Password ---- */
  const passwordSection = h('section', { class: 'account-section', 'aria-labelledby': 'acct-password' });
  function renderPassword() {
    const has = me.hasPassword;
    const current = has ? passwordField({ id: 'acct-current', name: 'currentPassword', label: 'Current Password', autocomplete: 'current-password' }) : null;
    const next = passwordField({ id: 'acct-new', name: 'newPassword', label: has ? 'New Password' : 'Password', autocomplete: 'new-password', hint: PASSWORD_HINT });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, has ? 'Change Password' : 'Add Password');
    // Lets password managers save the new password against the right account.
    const username = h('input', { type: 'email', name: 'username', autocomplete: 'username', value: me.email, class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true', readonly: true });
    const form = h(
      'form',
      null,
      username,
      has ? null : h('p', { class: 'hint' }, 'You sign in with Google, GitHub or SSO. Add a password to also sign in with your email.'),
      current?.el,
      next.el,
      error,
      h('div', { class: 'account-actions' }, submit),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      error.textContent = '';
      const problem = passwordProblem(next.input.value);
      if (problem) {
        error.textContent = problem;
        next.input.focus();
        return;
      }
      submit.disabled = true;
      try {
        const payload = { newPassword: next.input.value };
        if (has) payload.currentPassword = current.input.value;
        const { user } = await api.changePassword(payload);
        changed(user);
        toast(has ? 'Password changed.' : 'Password added. You can now sign in with your email too.');
        renderPassword();
        renderMethods();
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
        (/current/i.test(err.message) ? current?.input : next.input)?.focus();
      }
    });
    passwordSection.replaceChildren(h('h4', { id: 'acct-password' }, 'Password'), form);
  }

  /* ---- Sign-in methods ---- */
  const methodsSection = h('section', { class: 'account-section', 'aria-labelledby': 'acct-methods' });
  let enabled = [];
  function renderMethods() {
    const ids = [...new Set([...enabled.map((p) => p.id), ...me.connected])];
    const label = (id) => enabled.find((p) => p.id === id)?.label ?? PROVIDER_LABELS[id] ?? id;
    const row = (mark, name, on, onText) =>
      h('li', null, h('span', { class: 'method-icon' }, mark), h('span', { class: 'method-name' }, name), h('span', { class: `badge ${on ? 'on' : ''}` }, on ? onText : 'Not Set Up'));
    const missing = ids.filter((id) => !me.connected.includes(id));
    // No hint gives an empty string, not null: replaceChildren would print "null".
    methodsSection.replaceChildren(
      h('h4', { id: 'acct-methods' }, 'Sign-In Methods'),
      h(
        'ul',
        { class: 'methods' },
        row(icon('lock'), 'Email and Password', me.hasPassword, 'On'),
        ids.map((id) => row(logo(id), label(id), me.connected.includes(id), 'Connected')),
      ),
      missing.length
        ? h('p', { class: 'hint' }, `To connect ${missing.map(label).join(' or ')}, sign out and choose it on the sign-in page. Use the same email: ${me.email}.`)
        : '',
    );
  }

  body.replaceChildren(profileForm, passwordSection, methodsSection);
  renderPassword();
  renderMethods();
  nameInput.focus();

  // Get fresh account details and the list of set-up providers.
  Promise.all([api.me().catch(() => null), ctx.providers]).then(([fresh, providers]) => {
    if (!modal.dialog.open) return;
    enabled = providers ?? [];
    if (fresh?.user) {
      const passwordChanged = fresh.user.hasPassword !== me.hasPassword;
      me = { ...me, ...fresh.user };
      if (passwordChanged) renderPassword();
    }
    renderMethods();
  });
  return modal;
}
