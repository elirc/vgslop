import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma } from './helpers.js';

/** Org + CLIENT_ADMIN + an ONBOARDING DEU worker (with its own WORKER login). */
async function setup() {
  const org = await registerOrg({ countryCode: 'DEU' });
  const w = await createWorkerUser(org.orgId, 'DEU');
  await prisma.worker.update({ where: { id: w.worker.id }, data: { status: 'ONBOARDING' } });
  return { org, w };
}

const validDeu = {
  annualSalary: '84000.00',
  probationMonths: 6,
  ptoDays: 25,
  noticeDays: 30,
  startDate: '2026-11-01',
};

async function createContract(token: string, workerId: string, overrides: Record<string, unknown> = {}) {
  return request(getApp())
    .post('/api/contracts')
    .set(authed(token))
    .send({ workerId, ...validDeu, ...overrides });
}

describe('contracts', () => {
  it('runs the full lifecycle DRAFT -> SENT -> SIGNED -> ACTIVE and activates the worker', async () => {
    const { org, w } = await setup();

    const created = await createContract(org.token, w.worker.id);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      workerId: w.worker.id,
      orgId: org.orgId,
      countryCode: 'DEU',
      currency: 'EUR',
      annualSalary: '84000.00',
      probationMonths: 6,
      ptoDays: 25,
      noticeDays: 30,
      status: 'DRAFT',
      startDate: '2026-11-01',
      endDate: null,
      signedAt: null,
      terminatedAt: null,
      terminationReason: null,
    });
    const id = created.body.id as string;

    const sent = await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(org.token));
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('SENT');

    const signed = await request(getApp()).post(`/api/contracts/${id}/sign`).set(authed(w.token));
    expect(signed.status).toBe(200);
    expect(signed.body.status).toBe('SIGNED');
    expect(typeof signed.body.signedAt).toBe('string');

    const active = await request(getApp()).post(`/api/contracts/${id}/activate`).set(authed(org.token));
    expect(active.status).toBe(200);
    expect(active.body.status).toBe('ACTIVE');

    const worker = await prisma.worker.findUnique({ where: { id: w.worker.id } });
    expect(worker!.status).toBe('ACTIVE');

    const actions = (await prisma.auditEvent.findMany({ where: { entityId: id } })).map((e) => e.action).sort();
    expect(actions).toEqual(['contract.activate', 'contract.create', 'contract.send', 'contract.sign']);
  });

  it('rejects country-rule violations with 400 country_rule', async () => {
    const { org, w } = await setup();
    // DEU: probationMaxMonths 6, minAnnualLeaveDays 20, noticePeriodDays 28
    const probation = await createContract(org.token, w.worker.id, { probationMonths: 7 });
    expect(probation.status).toBe(400);
    expect(probation.body.error.code).toBe('country_rule');

    const pto = await createContract(org.token, w.worker.id, { ptoDays: 19 });
    expect(pto.status).toBe(400);
    expect(pto.body.error.code).toBe('country_rule');

    const notice = await createContract(org.token, w.worker.id, { noticeDays: 27 });
    expect(notice.status).toBe(400);
    expect(notice.body.error.code).toBe('country_rule');

    // Boundary values are allowed.
    const ok = await createContract(org.token, w.worker.id, { probationMonths: 6, ptoDays: 20, noticeDays: 28 });
    expect(ok.status).toBe(201);
  });

  it('rejects invalid bodies with 400', async () => {
    const { org, w } = await setup();
    const neg = await createContract(org.token, w.worker.id, { annualSalary: -1 });
    expect(neg.status).toBe(400);
    const badDate = await createContract(org.token, w.worker.id, { startDate: '2026-13-40' });
    expect(badDate.status).toBe(400);
  });

  it('refuses a second open contract with 409 active_contract_exists', async () => {
    const { org, w } = await setup();
    const first = await createContract(org.token, w.worker.id);
    expect(first.status).toBe(201);
    const second = await createContract(org.token, w.worker.id);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('active_contract_exists');
  });

  it('lets a worker sign their own contract but not send it, nor touch others', async () => {
    const { org, w } = await setup();
    const other = await createWorkerUser(org.orgId, 'DEU');
    const created = await createContract(org.token, w.worker.id);
    const id = created.body.id as string;

    const workerSend = await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(w.token));
    expect(workerSend.status).toBe(403);

    await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(org.token)).expect(200);

    // Another worker in the same org can't see or sign it.
    const otherGet = await request(getApp()).get(`/api/contracts/${id}`).set(authed(other.token));
    expect(otherGet.status).toBe(404);
    const otherSign = await request(getApp()).post(`/api/contracts/${id}/sign`).set(authed(other.token));
    expect(otherSign.status).toBe(404);

    // CLIENT_ADMIN cannot sign on the worker's behalf.
    const adminSign = await request(getApp()).post(`/api/contracts/${id}/sign`).set(authed(org.token));
    expect(adminSign.status).toBe(403);

    const own = await request(getApp()).post(`/api/contracts/${id}/sign`).set(authed(w.token));
    expect(own.status).toBe(200);
    expect(own.body.status).toBe('SIGNED');

    // Worker list shows only their own contracts.
    const list = await request(getApp()).get('/api/contracts').set(authed(w.token));
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThan(0);
    expect(list.body.every((c: { workerId: string }) => c.workerId === w.worker.id)).toBe(true);
  });

  it('terminates an ACTIVE contract and moves the worker to OFFBOARDING', async () => {
    const { org, w } = await setup();
    const admin = await createPlatformAdmin();
    const id = (await createContract(org.token, w.worker.id)).body.id as string;
    await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(org.token)).expect(200);
    // Platform ADMIN may sign too.
    await request(getApp()).post(`/api/contracts/${id}/sign`).set(authed(admin.token)).expect(200);
    await request(getApp()).post(`/api/contracts/${id}/activate`).set(authed(org.token)).expect(200);

    const noReason = await request(getApp()).post(`/api/contracts/${id}/terminate`).set(authed(org.token)).send({});
    expect(noReason.status).toBe(400);

    const term = await request(getApp())
      .post(`/api/contracts/${id}/terminate`)
      .set(authed(org.token))
      .send({ reason: 'Role eliminated' });
    expect(term.status).toBe(200);
    expect(term.body.status).toBe('TERMINATED');
    expect(term.body.terminationReason).toBe('Role eliminated');
    expect(typeof term.body.terminatedAt).toBe('string');
    expect(term.body.endDate).toBe(new Date().toISOString().slice(0, 10));

    const worker = await prisma.worker.findUnique({ where: { id: w.worker.id } });
    expect(worker!.status).toBe('OFFBOARDING');

    // A terminated contract no longer blocks a new one.
    const again = await createContract(org.token, w.worker.id);
    expect(again.status).toBe(201);
  });

  it('returns 409 on invalid transitions', async () => {
    const { org, w } = await setup();
    const id = (await createContract(org.token, w.worker.id)).body.id as string;

    const activateDraft = await request(getApp()).post(`/api/contracts/${id}/activate`).set(authed(org.token));
    expect(activateDraft.status).toBe(409);
    const signDraft = await request(getApp()).post(`/api/contracts/${id}/sign`).set(authed(w.token));
    expect(signDraft.status).toBe(409);
    const terminateDraft = await request(getApp())
      .post(`/api/contracts/${id}/terminate`)
      .set(authed(org.token))
      .send({ reason: 'x' });
    expect(terminateDraft.status).toBe(409);

    await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(org.token)).expect(200);
    const sendTwice = await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(org.token));
    expect(sendTwice.status).toBe(409);
  });

  it('hides other orgs contracts and workers (404) and filters lists', async () => {
    const a = await setup();
    const b = await registerOrg();
    const id = (await createContract(a.org.token, a.w.worker.id)).body.id as string;

    const crossGet = await request(getApp()).get(`/api/contracts/${id}`).set(authed(b.token));
    expect(crossGet.status).toBe(404);
    const crossSend = await request(getApp()).post(`/api/contracts/${id}/send`).set(authed(b.token));
    expect(crossSend.status).toBe(404);
    const crossCreate = await createContract(b.token, a.w.worker.id);
    expect(crossCreate.status).toBe(404);

    const listB = await request(getApp()).get('/api/contracts').set(authed(b.token));
    expect(listB.body.map((c: { id: string }) => c.id)).not.toContain(id);

    const drafts = await request(getApp()).get('/api/contracts?status=DRAFT').set(authed(a.org.token));
    expect(drafts.status).toBe(200);
    expect(drafts.body.map((c: { id: string }) => c.id)).toContain(id);
    const sentOnly = await request(getApp()).get('/api/contracts?status=SENT').set(authed(a.org.token));
    expect(sentOnly.body.map((c: { id: string }) => c.id)).not.toContain(id);
    const byWorker = await request(getApp()).get(`/api/contracts?workerId=${a.w.worker.id}`).set(authed(a.org.token));
    expect(byWorker.body.map((c: { id: string }) => c.id)).toEqual([id]);
  });
});
