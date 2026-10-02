import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma } from './helpers.js';

/** Org + worker user with a single REQUIRED passport document. */
async function setup() {
  const org = await registerOrg();
  const wk = await createWorkerUser(org.orgId);
  const doc = await prisma.complianceDocument.create({
    data: { workerId: wk.worker.id, kind: 'PASSPORT', status: 'REQUIRED' },
  });
  return { org, wk, doc };
}

describe('documents', () => {
  it('lists documents for a worker (client admin + worker self)', async () => {
    const { org, wk, doc } = await setup();
    const asClient = await request(getApp()).get(`/api/workers/${wk.worker.id}/documents`).set(authed(org.token));
    expect(asClient.status).toBe(200);
    expect(asClient.body).toHaveLength(1);
    expect(asClient.body[0]).toMatchObject({
      id: doc.id,
      workerId: wk.worker.id,
      kind: 'PASSPORT',
      status: 'REQUIRED',
      fileName: null,
      expiresOn: null,
      submittedAt: null,
      verifiedAt: null,
      rejectedReason: null,
    });
    const asSelf = await request(getApp()).get(`/api/workers/${wk.worker.id}/documents`).set(authed(wk.token));
    expect(asSelf.status).toBe(200);
  });

  it('documents created by worker onboarding are listed', async () => {
    const { token } = await registerOrg({ countryCode: 'USA' });
    const created = await request(getApp()).post('/api/workers').set(authed(token)).send({
      firstName: 'Visa',
      lastName: 'Needed',
      email: `visa${Date.now()}@worker.dev`,
      title: 'Designer',
      countryCode: 'PHL',
      startDate: '2026-12-01',
    });
    expect(created.status).toBe(201);
    const list = await request(getApp()).get(`/api/workers/${created.body.id}/documents`).set(authed(token));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(5);
  });

  it('submit → verify flow', async () => {
    const { wk, doc } = await setup();
    const submit = await request(getApp())
      .post(`/api/documents/${doc.id}/submit`)
      .set(authed(wk.token))
      .send({ fileName: 'passport.pdf', expiresOn: '2031-05-01' });
    expect(submit.status).toBe(200);
    expect(submit.body.status).toBe('SUBMITTED');
    expect(submit.body.fileName).toBe('passport.pdf');
    expect(submit.body.expiresOn).toBe('2031-05-01');
    expect(submit.body.submittedAt).toBeTruthy();

    const again = await request(getApp()).post(`/api/documents/${doc.id}/submit`).set(authed(wk.token)).send({ fileName: 'x.pdf' });
    expect(again.status).toBe(409);

    const admin = await createPlatformAdmin();
    const verify = await request(getApp()).post(`/api/documents/${doc.id}/verify`).set(authed(admin.token));
    expect(verify.status).toBe(200);
    expect(verify.body.status).toBe('VERIFIED');
    expect(verify.body.verifiedAt).toBeTruthy();

    const reverify = await request(getApp()).post(`/api/documents/${doc.id}/verify`).set(authed(admin.token));
    expect(reverify.status).toBe(409);

    const actions = (await prisma.auditEvent.findMany({ where: { entityId: doc.id } })).map((e) => e.action).sort();
    expect(actions).toEqual(['document.submit', 'document.verify']);
  });

  it('reject with reason, then resubmit clears the reason', async () => {
    const { org, doc } = await setup();
    await request(getApp()).post(`/api/documents/${doc.id}/submit`).set(authed(org.token)).send({ fileName: 'blurry.jpg' });

    const admin = await createPlatformAdmin();
    const noReason = await request(getApp()).post(`/api/documents/${doc.id}/reject`).set(authed(admin.token)).send({});
    expect(noReason.status).toBe(400);

    const reject = await request(getApp())
      .post(`/api/documents/${doc.id}/reject`)
      .set(authed(admin.token))
      .send({ reason: 'Image is blurry' });
    expect(reject.status).toBe(200);
    expect(reject.body.status).toBe('REJECTED');
    expect(reject.body.rejectedReason).toBe('Image is blurry');

    const verifyRejected = await request(getApp()).post(`/api/documents/${doc.id}/verify`).set(authed(admin.token));
    expect(verifyRejected.status).toBe(409);

    const resubmit = await request(getApp()).post(`/api/documents/${doc.id}/submit`).set(authed(org.token)).send({ fileName: 'clear.jpg' });
    expect(resubmit.status).toBe(200);
    expect(resubmit.body.status).toBe('SUBMITTED');
    expect(resubmit.body.rejectedReason).toBeNull();
  });

  it('reject from REQUIRED is 409', async () => {
    const { doc } = await setup();
    const admin = await createPlatformAdmin();
    const res = await request(getApp()).post(`/api/documents/${doc.id}/reject`).set(authed(admin.token)).send({ reason: 'x' });
    expect(res.status).toBe(409);
  });

  it('worker submits own doc but cannot verify or reject it; client admin cannot verify', async () => {
    const { org, wk, doc } = await setup();
    const submit = await request(getApp()).post(`/api/documents/${doc.id}/submit`).set(authed(wk.token)).send({ fileName: 'p.pdf' });
    expect(submit.status).toBe(200);

    const workerVerify = await request(getApp()).post(`/api/documents/${doc.id}/verify`).set(authed(wk.token));
    expect(workerVerify.status).toBe(403);
    const workerReject = await request(getApp()).post(`/api/documents/${doc.id}/reject`).set(authed(wk.token)).send({ reason: 'x' });
    expect(workerReject.status).toBe(403);
    const clientVerify = await request(getApp()).post(`/api/documents/${doc.id}/verify`).set(authed(org.token));
    expect(clientVerify.status).toBe(403);
  });

  it("worker cannot see or submit a colleague's documents (404)", async () => {
    const { org, doc, wk } = await setup();
    const colleague = await createWorkerUser(org.orgId);
    const list = await request(getApp()).get(`/api/workers/${wk.worker.id}/documents`).set(authed(colleague.token));
    expect(list.status).toBe(404);
    const submit = await request(getApp()).post(`/api/documents/${doc.id}/submit`).set(authed(colleague.token)).send({ fileName: 'p.pdf' });
    expect(submit.status).toBe(404);
  });

  it('cross-org access is 404 for list, add and submit', async () => {
    const { wk, doc } = await setup();
    const other = await registerOrg();
    const list = await request(getApp()).get(`/api/workers/${wk.worker.id}/documents`).set(authed(other.token));
    expect(list.status).toBe(404);
    const add = await request(getApp()).post(`/api/workers/${wk.worker.id}/documents`).set(authed(other.token)).send({ kind: 'VISA' });
    expect(add.status).toBe(404);
    const submit = await request(getApp()).post(`/api/documents/${doc.id}/submit`).set(authed(other.token)).send({ fileName: 'p.pdf' });
    expect(submit.status).toBe(404);
  });

  it('client admin adds a document requirement; worker cannot; bad kind is 400', async () => {
    const { org, wk } = await setup();
    const add = await request(getApp())
      .post(`/api/workers/${wk.worker.id}/documents`)
      .set(authed(org.token))
      .send({ kind: 'VISA', expiresOn: '2027-06-30' });
    expect(add.status).toBe(201);
    expect(add.body.kind).toBe('VISA');
    expect(add.body.status).toBe('REQUIRED');
    expect(add.body.expiresOn).toBe('2027-06-30');
    const event = await prisma.auditEvent.findFirst({ where: { entityId: add.body.id, action: 'document.require' } });
    expect(event).toBeTruthy();

    const byWorker = await request(getApp()).post(`/api/workers/${wk.worker.id}/documents`).set(authed(wk.token)).send({ kind: 'VISA' });
    expect(byWorker.status).toBe(403);
    const badKind = await request(getApp()).post(`/api/workers/${wk.worker.id}/documents`).set(authed(org.token)).send({ kind: 'DRIVING' });
    expect(badKind.status).toBe(400);
  });

  it('unknown document id is 404', async () => {
    const admin = await createPlatformAdmin();
    const res = await request(getApp()).post('/api/documents/nope/verify').set(authed(admin.token));
    expect(res.status).toBe(404);
  });
});
