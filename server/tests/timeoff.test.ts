import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { getApp, registerOrg, createWorkerUser, createPlatformAdmin, authed, prisma } from './helpers.js';

// 2027-01-01 is a Friday. Fixed future year keeps balance math independent of "now".
const YEAR = 2027;

async function activeContract(workerId: string, orgId: string, ptoDays: number) {
  return prisma.contract.create({
    data: {
      workerId,
      orgId,
      countryCode: 'USA',
      currency: 'USD',
      annualSalary: new Prisma.Decimal('120000'),
      probationMonths: 3,
      ptoDays,
      noticeDays: 14,
      status: 'ACTIVE',
      startDate: new Date('2026-01-01T00:00:00Z'),
      signedAt: new Date('2025-12-15T00:00:00Z'),
    },
  });
}

describe('timeoff', () => {
  it('counts inclusive weekdays only (Fri -> Mon = 2 days)', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const res = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'SICK', startDate: '2027-01-01', endDate: '2027-01-04', note: 'flu' });
    expect(res.status).toBe(201);
    expect(res.body.days).toBe(2);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.startDate).toBe('2027-01-01');
    expect(res.body.endDate).toBe('2027-01-04');
    expect(res.body.workerId).toBe(w.worker.id);
    expect(res.body.orgId).toBe(org.orgId);
  });

  it('rejects endDate before startDate with 400 and bad bodies with 400', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const backwards = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'SICK', startDate: '2027-01-05', endDate: '2027-01-04' });
    expect(backwards.status).toBe(400);

    const badType = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'HOLIDAY', startDate: '2027-01-04', endDate: '2027-01-04' });
    expect(badType.status).toBe(400);
  });

  it('only workers can file requests', async () => {
    const org = await registerOrg();
    const res = await request(getApp())
      .post('/api/timeoff')
      .set(authed(org.token))
      .send({ type: 'SICK', startDate: '2027-01-04', endDate: '2027-01-04' });
    expect(res.status).toBe(403);
  });

  it('VACATION without an active contract is 409 no_active_contract', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const res = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'VACATION', startDate: '2027-01-04', endDate: '2027-01-05' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('no_active_contract');
  });

  it('enforces PTO balance and reports remaining after approval', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    await activeContract(w.worker.id, org.orgId, 5);

    // 10 weekdays (Mon 4 Jan .. Fri 15 Jan) > 5 PTO
    const tooMuch = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'VACATION', startDate: '2027-01-04', endDate: '2027-01-15' });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe('insufficient_balance');

    // 3 weekdays (Mon..Wed)
    const ok = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'VACATION', startDate: '2027-01-04', endDate: '2027-01-06' });
    expect(ok.status).toBe(201);
    expect(ok.body.days).toBe(3);

    const approve = await request(getApp()).post(`/api/timeoff/${ok.body.id}/approve`).set(authed(org.token));
    expect(approve.status).toBe(200);
    expect(approve.body.status).toBe('APPROVED');
    expect(approve.body.decidedAt).toBeTruthy();

    const bal = await request(getApp())
      .get(`/api/timeoff/balance/${w.worker.id}?year=${YEAR}`)
      .set(authed(w.token));
    expect(bal.status).toBe(200);
    expect(bal.body).toEqual({ workerId: w.worker.id, ptoDays: 5, usedDays: 3, remainingDays: 2 });

    // client can read the same balance
    const balClient = await request(getApp())
      .get(`/api/timeoff/balance/${w.worker.id}?year=${YEAR}`)
      .set(authed(org.token));
    expect(balClient.status).toBe(200);
    expect(balClient.body.remainingDays).toBe(2);

    // 3 more days now exceeds the remaining 2
    const over = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'VACATION', startDate: '2027-02-01', endDate: '2027-02-03' });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('insufficient_balance');

    // non-vacation types are not limited by PTO
    const sick = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'SICK', startDate: '2027-02-01', endDate: '2027-02-12' });
    expect(sick.status).toBe(201);
    expect(sick.body.days).toBe(10);
  });

  it('approve/deny only from PENDING (409 otherwise); workers cannot decide', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const a = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'UNPAID', startDate: '2027-03-01', endDate: '2027-03-02' });
    const b = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'UNPAID', startDate: '2027-03-08', endDate: '2027-03-08' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);

    const selfApprove = await request(getApp()).post(`/api/timeoff/${a.body.id}/approve`).set(authed(w.token));
    expect(selfApprove.status).toBe(403);

    const deny = await request(getApp()).post(`/api/timeoff/${a.body.id}/deny`).set(authed(org.token));
    expect(deny.status).toBe(200);
    expect(deny.body.status).toBe('DENIED');

    const approveDenied = await request(getApp()).post(`/api/timeoff/${a.body.id}/approve`).set(authed(org.token));
    expect(approveDenied.status).toBe(409);

    const admin = await createPlatformAdmin();
    const approve = await request(getApp()).post(`/api/timeoff/${b.body.id}/approve`).set(authed(admin.token));
    expect(approve.status).toBe(200);
    const denyApproved = await request(getApp()).post(`/api/timeoff/${b.body.id}/deny`).set(authed(org.token));
    expect(denyApproved.status).toBe(409);

    const stored = await prisma.timeOffRequest.findUniqueOrThrow({ where: { id: b.body.id } });
    expect(stored.decidedById).toBe(admin.user.id);
  });

  it('worker cancels own PENDING request; cannot cancel others or non-pending', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const other = await createWorkerUser(org.orgId);
    const req1 = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w.token))
      .send({ type: 'SICK', startDate: '2027-04-05', endDate: '2027-04-06' });
    expect(req1.status).toBe(201);

    const byOther = await request(getApp()).post(`/api/timeoff/${req1.body.id}/cancel`).set(authed(other.token));
    expect(byOther.status).toBe(404);

    const byClient = await request(getApp()).post(`/api/timeoff/${req1.body.id}/cancel`).set(authed(org.token));
    expect(byClient.status).toBe(403);

    const cancel = await request(getApp()).post(`/api/timeoff/${req1.body.id}/cancel`).set(authed(w.token));
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('CANCELLED');

    const again = await request(getApp()).post(`/api/timeoff/${req1.body.id}/cancel`).set(authed(w.token));
    expect(again.status).toBe(409);
  });

  it('lists: client sees org requests with workerName + status filter; worker sees own only', async () => {
    const org = await registerOrg();
    const w1 = await createWorkerUser(org.orgId);
    const w2 = await createWorkerUser(org.orgId);
    const r1 = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w1.token))
      .send({ type: 'SICK', startDate: '2027-05-03', endDate: '2027-05-03' });
    const r2 = await request(getApp())
      .post('/api/timeoff')
      .set(authed(w2.token))
      .send({ type: 'SICK', startDate: '2027-05-04', endDate: '2027-05-04' });
    await request(getApp()).post(`/api/timeoff/${r2.body.id}/approve`).set(authed(org.token));

    const all = await request(getApp()).get('/api/timeoff').set(authed(org.token));
    expect(all.status).toBe(200);
    expect(all.body).toHaveLength(2);
    const row1 = all.body.find((r: { id: string }) => r.id === r1.body.id);
    expect(row1.workerName).toBe(`${w1.worker.firstName} ${w1.worker.lastName}`);

    const pending = await request(getApp()).get('/api/timeoff?status=PENDING').set(authed(org.token));
    expect(pending.body.map((r: { id: string }) => r.id)).toEqual([r1.body.id]);

    const mine = await request(getApp()).get('/api/timeoff').set(authed(w1.token));
    expect(mine.status).toBe(200);
    expect(mine.body.map((r: { id: string }) => r.id)).toEqual([r1.body.id]);

    const badFilter = await request(getApp()).get('/api/timeoff?status=NOPE').set(authed(org.token));
    expect(badFilter.status).toBe(400);
  });

  it('cross-org access is 404', async () => {
    const orgA = await registerOrg();
    const orgB = await registerOrg();
    const wA = await createWorkerUser(orgA.orgId);
    const wB = await createWorkerUser(orgB.orgId);
    const r = await request(getApp())
      .post('/api/timeoff')
      .set(authed(wA.token))
      .send({ type: 'SICK', startDate: '2027-06-07', endDate: '2027-06-07' });
    expect(r.status).toBe(201);

    const approve = await request(getApp()).post(`/api/timeoff/${r.body.id}/approve`).set(authed(orgB.token));
    expect(approve.status).toBe(404);
    const deny = await request(getApp()).post(`/api/timeoff/${r.body.id}/deny`).set(authed(orgB.token));
    expect(deny.status).toBe(404);

    const bal = await request(getApp()).get(`/api/timeoff/balance/${wA.worker.id}`).set(authed(orgB.token));
    expect(bal.status).toBe(404);
    const balOtherWorker = await request(getApp()).get(`/api/timeoff/balance/${wA.worker.id}`).set(authed(wB.token));
    expect(balOtherWorker.status).toBe(404);

    const listB = await request(getApp()).get('/api/timeoff').set(authed(orgB.token));
    expect(listB.body.find((x: { id: string }) => x.id === r.body.id)).toBeUndefined();

    const stillPending = await prisma.timeOffRequest.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(stillPending.status).toBe('PENDING');
  });
});
