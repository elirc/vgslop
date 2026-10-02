import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createWorkerUser, createPlatformAdmin, authed, prisma } from './helpers.js';

describe('expenses', () => {
  it('worker files a claim in their country currency; client approves', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId, 'DEU');
    const filed = await request(getApp())
      .post('/api/expenses')
      .set(authed(w.token))
      .send({ category: 'Equipment', description: 'Monitor', amount: 320.5, receiptName: 'receipt.pdf' });
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({
      workerId: w.worker.id,
      orgId: org.orgId,
      category: 'Equipment',
      description: 'Monitor',
      amount: '320.50',
      currency: 'EUR',
      receiptName: 'receipt.pdf',
      status: 'PENDING',
      decidedAt: null,
    });

    const approved = await request(getApp()).post(`/api/expenses/${filed.body.id}/approve`).set(authed(org.token));
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.decidedAt).toBeTruthy();

    const stored = await prisma.expenseClaim.findUniqueOrThrow({ where: { id: filed.body.id } });
    expect(stored.decidedById).toBe(org.user.id);

    const again = await request(getApp()).post(`/api/expenses/${filed.body.id}/approve`).set(authed(org.token));
    expect(again.status).toBe(409);
    const rejectApproved = await request(getApp()).post(`/api/expenses/${filed.body.id}/reject`).set(authed(org.token));
    expect(rejectApproved.status).toBe(409);
  });

  it('accepts string amounts and rejects non-positive / malformed bodies', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const ok = await request(getApp())
      .post('/api/expenses')
      .set(authed(w.token))
      .send({ category: 'Travel', description: 'Train', amount: '45.10' });
    expect(ok.status).toBe(201);
    expect(ok.body.amount).toBe('45.10');
    expect(ok.body.currency).toBe('USD');
    expect(ok.body.receiptName).toBeNull();

    for (const amount of [0, -5, '0.00', 'abc', 1.234]) {
      const bad = await request(getApp())
        .post('/api/expenses')
        .set(authed(w.token))
        .send({ category: 'Travel', description: 'Train', amount });
      expect(bad.status).toBe(400);
    }
    const missing = await request(getApp()).post('/api/expenses').set(authed(w.token)).send({ amount: 10 });
    expect(missing.status).toBe(400);
  });

  it('reject flow', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const filed = await request(getApp())
      .post('/api/expenses')
      .set(authed(w.token))
      .send({ category: 'Meals', description: 'Team dinner', amount: 99.99 });
    expect(filed.status).toBe(201);

    const rejected = await request(getApp()).post(`/api/expenses/${filed.body.id}/reject`).set(authed(org.token));
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(rejected.body.decidedAt).toBeTruthy();

    const approveRejected = await request(getApp()).post(`/api/expenses/${filed.body.id}/approve`).set(authed(org.token));
    expect(approveRejected.status).toBe(409);
  });

  it('REIMBURSED is terminal here', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const filed = await request(getApp())
      .post('/api/expenses')
      .set(authed(w.token))
      .send({ category: 'Internet', description: 'Home internet', amount: 50 });
    await prisma.expenseClaim.update({ where: { id: filed.body.id }, data: { status: 'REIMBURSED' } });
    const approve = await request(getApp()).post(`/api/expenses/${filed.body.id}/approve`).set(authed(org.token));
    expect(approve.status).toBe(409);
    const reject = await request(getApp()).post(`/api/expenses/${filed.body.id}/reject`).set(authed(org.token));
    expect(reject.status).toBe(409);
  });

  it('worker cannot approve or reject (403), and client cannot file (403)', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const filed = await request(getApp())
      .post('/api/expenses')
      .set(authed(w.token))
      .send({ category: 'Books', description: 'DDD book', amount: 40 });
    const approve = await request(getApp()).post(`/api/expenses/${filed.body.id}/approve`).set(authed(w.token));
    expect(approve.status).toBe(403);
    const reject = await request(getApp()).post(`/api/expenses/${filed.body.id}/reject`).set(authed(w.token));
    expect(reject.status).toBe(403);

    const clientFile = await request(getApp())
      .post('/api/expenses')
      .set(authed(org.token))
      .send({ category: 'Books', description: 'x', amount: 1 });
    expect(clientFile.status).toBe(403);
  });

  it('org scoping: lists, status filter, worker-own, and cross-org 404', async () => {
    const orgA = await registerOrg();
    const orgB = await registerOrg();
    const w1 = await createWorkerUser(orgA.orgId);
    const w2 = await createWorkerUser(orgA.orgId);
    const e1 = await request(getApp())
      .post('/api/expenses')
      .set(authed(w1.token))
      .send({ category: 'Travel', description: 'Taxi', amount: 12 });
    const e2 = await request(getApp())
      .post('/api/expenses')
      .set(authed(w2.token))
      .send({ category: 'Travel', description: 'Bus', amount: 3 });
    await request(getApp()).post(`/api/expenses/${e2.body.id}/approve`).set(authed(orgA.token));

    const listA = await request(getApp()).get('/api/expenses').set(authed(orgA.token));
    expect(listA.status).toBe(200);
    expect(listA.body).toHaveLength(2);
    const row = listA.body.find((x: { id: string }) => x.id === e1.body.id);
    expect(row.workerName).toBe(`${w1.worker.firstName} ${w1.worker.lastName}`);

    const pendingA = await request(getApp()).get('/api/expenses?status=PENDING').set(authed(orgA.token));
    expect(pendingA.body.map((x: { id: string }) => x.id)).toEqual([e1.body.id]);

    const mine = await request(getApp()).get('/api/expenses').set(authed(w1.token));
    expect(mine.body.map((x: { id: string }) => x.id)).toEqual([e1.body.id]);

    const listB = await request(getApp()).get('/api/expenses').set(authed(orgB.token));
    expect(listB.status).toBe(200);
    expect(listB.body).toHaveLength(0);

    const crossApprove = await request(getApp()).post(`/api/expenses/${e1.body.id}/approve`).set(authed(orgB.token));
    expect(crossApprove.status).toBe(404);
    const crossReject = await request(getApp()).post(`/api/expenses/${e1.body.id}/reject`).set(authed(orgB.token));
    expect(crossReject.status).toBe(404);

    const admin = await createPlatformAdmin();
    const adminScoped = await request(getApp()).get(`/api/expenses?orgId=${orgA.orgId}`).set(authed(admin.token));
    expect(adminScoped.status).toBe(200);
    expect(adminScoped.body).toHaveLength(2);
  });
});
