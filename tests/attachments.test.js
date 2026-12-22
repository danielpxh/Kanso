import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signParams } from '../src/cloudinary.js';
import { createBoard, signUp, startTestServer } from './helpers.js';

const cloud = { cloudName: 'demo-cloud', apiKey: '1234', apiSecret: 'test-secret' };
let t;
beforeAll(async () => {
  t = await startTestServer({ cloudinary: cloud });
});
afterAll(() => t.stop());
beforeEach(() => t.reset());
afterEach(() => vi.restoreAllMocks());

/** What Cloudinary would send back for an upload of `publicId`. */
function cloudinaryResult(publicId, extra = {}) {
  const version = 1734900000;
  return {
    publicId,
    version,
    signature: signParams({ public_id: publicId, version }, cloud.apiSecret),
    resourceType: 'image',
    format: 'png',
    bytes: 2048,
    name: 'mockup.png',
    ...extra,
  };
}

async function setup() {
  const owner = await signUp(t.app, 'Owner');
  const { board, lists } = await createBoard(owner.agent);
  const card = (await owner.agent.post(`/api/lists/${lists[0].id}/cards`).send({ title: 'Design' })).body.card;
  return { owner, board, card };
}

describe('attachments', () => {
  it('signs uploads only for members, scoped to the card', async () => {
    const { owner, board, card } = await setup();
    const stranger = await signUp(t.app, 'Stranger');
    await stranger.agent.post(`/api/cards/${card.id}/attachments/sign`).send({ filename: 'a.png', resourceType: 'image' }).expect(404);

    const { body } = await owner.agent.post(`/api/cards/${card.id}/attachments/sign`).send({ filename: 'Report.PDF', resourceType: 'raw' }).expect(200);
    expect(body.uploadUrl).toBe('https://api.cloudinary.com/v1_1/demo-cloud/raw/upload');
    expect(body.fields.public_id).toMatch(new RegExp(`^kanso/${board.id}/${card.id}/[\\w-]+\\.pdf$`));
    expect(body.fields.api_key).toBe('1234');
    expect(body.fields.signature).toBe(signParams({ public_id: body.fields.public_id, timestamp: body.fields.timestamp }, cloud.apiSecret));
    expect(JSON.stringify(body)).not.toMatch(/test-secret/);
  });

  it('saves a verified upload and builds the file URL itself', async () => {
    const { owner, board, card } = await setup();
    const { body } = await owner.agent.post(`/api/cards/${card.id}/attachments/sign`).send({ filename: 'mockup.png', resourceType: 'image' });
    const res = await owner.agent.post(`/api/cards/${card.id}/attachments`).send(cloudinaryResult(body.fields.public_id)).expect(201);
    const [file] = res.body.card.attachments;
    expect(file).toMatchObject({ name: 'mockup.png', isImage: true, bytes: 2048 });
    expect(file.url).toBe(`https://res.cloudinary.com/demo-cloud/image/upload/v1734900000/${body.fields.public_id}.png`);
    expect(file.thumbUrl).toContain('/c_fill,w_240,h_160');
    expect(board.id).toBeTruthy();

    // The same upload cannot be attached twice.
    await owner.agent.post(`/api/cards/${card.id}/attachments`).send(cloudinaryResult(body.fields.public_id)).expect(400);
  });

  it('refuses uploads with a bad signature or for another card', async () => {
    const { owner, board, card } = await setup();
    const other = (await owner.agent.post(`/api/lists/${(await owner.agent.get(`/api/boards/${board.id}`)).body.lists[1].id}/cards`).send({ title: 'Other' })).body.card;
    const publicId = `kanso/${board.id}/${card.id}/abcdefgh`;

    const forged = { ...cloudinaryResult(publicId), signature: 'f'.repeat(40) };
    await owner.agent.post(`/api/cards/${card.id}/attachments`).send(forged).expect(400);
    // A real upload for card A cannot be attached to card B.
    await owner.agent.post(`/api/cards/${other.id}/attachments`).send(cloudinaryResult(publicId)).expect(400);
    await owner.agent.post(`/api/cards/${card.id}/attachments`).send(cloudinaryResult(publicId, { bytes: 50 * 1024 * 1024 })).expect(400);
    await owner.agent.post(`/api/cards/${card.id}/attachments`).send(cloudinaryResult('kanso/../../evil')).expect(400);
  });

  it('removes a file and asks Cloudinary to delete it', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    const { owner, board, card } = await setup();
    const publicId = `kanso/${board.id}/${card.id}/abcdefgh`;
    const added = (await owner.agent.post(`/api/cards/${card.id}/attachments`).send(cloudinaryResult(publicId)).expect(201)).body.card;
    const res = await owner.agent.delete(`/api/cards/${card.id}/attachments/${added.attachments[0].id}`).expect(200);
    expect(res.body.card.attachments).toEqual([]);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [url, init] = fetchSpy.mock.calls.at(-1);
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/destroy');
    expect(new URLSearchParams(init.body).get('public_id')).toBe(publicId);
  });
});

describe('attachments when Cloudinary is not set up', () => {
  it('returns 503 with a clear message', async () => {
    const { owner, card } = await setup();
    t.config.cloudinary = null; // the app reads this on every request
    try {
      const res = await owner.agent.post(`/api/cards/${card.id}/attachments/sign`).send({ filename: 'a.png', resourceType: 'image' }).expect(503);
      expect(res.body.error).toMatch(/not set up/);
    } finally {
      t.config.cloudinary = cloud;
    }
  });
});
