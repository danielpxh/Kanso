export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Network error. Check your connection.');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      window.dispatchEvent(new CustomEvent('kanso:signed-out'));
    }
    throw new ApiError(res.status, data.details?.[0]?.message || data.error || 'Request failed.');
  }
  return data;
}

const get = (u) => request('GET', u);
const post = (u, b = {}) => request('POST', u, b);
const patch = (u, b) => request('PATCH', u, b);
const del = (u) => request('DELETE', u);

export const api = {
  me: () => get('/api/auth/me'),
  login: (body) => post('/api/auth/login', body),
  register: (body) => post('/api/auth/register', body),
  providers: () => get('/api/auth/providers'),
  updateMe: (body) => patch('/api/auth/me', body),
  changePassword: (body) => request('PUT', '/api/auth/me/password', body),
  logout: () => post('/api/auth/logout'),

  boards: () => get('/api/boards'),
  createBoard: (body) => post('/api/boards', body),
  board: (id) => get(`/api/boards/${id}`),
  updateBoard: (id, body) => patch(`/api/boards/${id}`, body),
  deleteBoard: (id) => del(`/api/boards/${id}`),
  activity: (id) => get(`/api/boards/${id}/activity`),
  addMember: (id, email) => post(`/api/boards/${id}/members`, { email }),
  removeMember: (id, userId) => del(`/api/boards/${id}/members/${userId}`),

  createList: (boardId, title) => post(`/api/boards/${boardId}/lists`, { title }),
  updateList: (id, body) => patch(`/api/lists/${id}`, body),
  deleteList: (id) => del(`/api/lists/${id}`),

  createCard: (listId, body) => post(`/api/lists/${listId}/cards`, body),
  updateCard: (id, body) => patch(`/api/cards/${id}`, body),
  moveCard: (id, listId, index) => post(`/api/cards/${id}/move`, { listId, index }),
  deleteCard: (id) => del(`/api/cards/${id}`),

  templates: () => get('/api/boards/templates'),
  archivedCards: (boardId) => get(`/api/boards/${boardId}/archived`),
  tasks: () => get('/api/me/tasks'),
  notifications: () => get('/api/me/notifications'),
  markRead: (ids) => post('/api/me/notifications/read', ids ? { ids } : {}),

  addItem: (cardId, text) => post(`/api/cards/${cardId}/checklist`, { text }),
  updateItem: (cardId, itemId, body) => patch(`/api/cards/${cardId}/checklist/${itemId}`, body),
  deleteItem: (cardId, itemId) => request('DELETE', `/api/cards/${cardId}/checklist/${itemId}`),

  comments: (cardId) => get(`/api/cards/${cardId}/comments`),
  addComment: (cardId, body) => post(`/api/cards/${cardId}/comments`, { body }),
  deleteComment: (id) => del(`/api/comments/${id}`),

  signUpload: (cardId, body) => post(`/api/cards/${cardId}/attachments/sign`, body),
  addAttachment: (cardId, body) => post(`/api/cards/${cardId}/attachments`, body),
  deleteAttachment: (cardId, id) => request('DELETE', `/api/cards/${cardId}/attachments/${id}`),
};
