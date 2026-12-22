// Explicit response shapes. Never send password hashes or raw documents.

const id = (v) => (v == null ? null : String(v._id ?? v));

export function toUser(u) {
  return { id: id(u), name: u.name, email: u.email };
}

/** The signed-in person's own account. Never used for other people. */
export function toSelf(u) {
  return {
    ...toUser(u),
    hasPassword: Boolean(u.passwordHash),
    connected: [...new Set((u.identities ?? []).map((i) => i.provider))].sort(),
  };
}

export function toBoardSummary(b, extra = {}) {
  return {
    id: id(b),
    title: b.title,
    description: b.description,
    color: b.color,
    ownerId: id(b.owner),
    memberCount: b.members.length,
    updatedAt: b.updatedAt,
    createdAt: b.createdAt,
    ...extra,
  };
}

export function toList(l) {
  return { id: id(l), boardId: id(l.board), title: l.title, position: l.position };
}

export function toCard(c) {
  return {
    id: id(c),
    boardId: id(c.board),
    listId: id(c.list),
    title: c.title,
    description: c.description,
    position: c.position,
    priority: c.priority,
    labels: c.labels ?? [],
    dueDate: c.dueDate ?? null,
    assigneeId: id(c.assignee),
    createdById: id(c.createdBy),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function toActivity(a, actor) {
  return {
    id: id(a),
    boardId: id(a.board),
    summary: a.summary,
    actor: actor ? { id: id(actor), name: actor.name } : null,
    createdAt: a.createdAt,
  };
}
