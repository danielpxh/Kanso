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
    archived: Boolean(b.archivedAt),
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
    archived: Boolean(c.archivedAt),
    archivedAt: c.archivedAt ?? null,
    checklist: (c.checklist ?? []).map((i) => ({ id: id(i), text: i.text, done: Boolean(i.done) })),
    attachments: (c.attachments ?? []).map(toAttachment),
    commentCount: c.commentCount ?? 0,
  };
}

// Cloudinary URLs are built here from stored fields, never taken from the client.
let cloudName = '';
export function setCloudName(name) {
  cloudName = name ?? '';
}

export function toAttachment(a) {
  const file = `${a.publicId}${a.resourceType !== 'raw' && a.format ? `.${a.format}` : ''}`;
  const base = `https://res.cloudinary.com/${cloudName}/${a.resourceType}/upload`;
  return {
    id: id(a),
    name: a.name,
    bytes: a.bytes,
    format: a.format,
    isImage: a.resourceType === 'image',
    url: `${base}/v${a.version}/${file}`,
    // A small preview for images. Cloudinary makes it on first request.
    thumbUrl: a.resourceType === 'image' ? `${base}/c_fill,w_240,h_160,q_auto,f_auto/v${a.version}/${file}` : null,
    uploadedById: id(a.uploadedBy),
    createdAt: a.createdAt,
  };
}

export function toComment(c, author) {
  return {
    id: id(c),
    boardId: id(c.board),
    cardId: id(c.card),
    body: c.body,
    author: author ? { id: id(author), name: author.name } : null,
    mentionIds: (c.mentions ?? []).map(id),
    createdAt: c.createdAt,
  };
}

export function toNotification(n, actor) {
  return {
    id: id(n),
    type: n.type,
    read: Boolean(n.read),
    actor: actor ? { id: id(actor), name: actor.name } : null,
    boardId: id(n.board),
    cardId: id(n.card),
    boardTitle: n.boardTitle,
    cardTitle: n.cardTitle,
    createdAt: n.createdAt,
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
