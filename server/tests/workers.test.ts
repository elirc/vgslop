import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma, uniq } from './helpers.js';

function workerBody(overrides: Record<string, unknown> = {}) {
  const u = uniq('w');
  return {
    firstName: 'Ada',
    lastName: `Lovelace${u}`,
    email: `${u}@worker.dev`,
    title: 'Engineer',
    countryCode: 'USA',
    startDate: '2026-11-01',
    ...overrides,
  };
}

async function docKinds(workerId: string) {
  const docs = await prisma.complianceDocument.findMany({ where: { workerId } });
  return docs.map((d) => d.kind).sort();
}

describe('workers', () => {
  it('CLIENT_ADMIN creates a worker (ONBOARDING) with base required documents', async () => {
    const { token, orgId, user } = await registerOrg({ countryCode: 'USA' });
    const res = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody());
    expect(res.status).toBe(201);
    expect(res.body.orgId).toBe(orgId);
    expect(res.body.status).toBe('ONBOARDING');
    expect(res.body.startDate).toBe('2026-11-01');
    expect(res.body.activeContractId).toBeNull();

    expect(await docKinds(res.body.id)).toEqual(['BANK_DETAILS', 'NATIONAL_ID', 'PASSPORT', 'TAX_FORM']);
    const docs = await prisma.complianceDocument.findMany({ where: { workerId: res.body.id } });
    expect(docs.every((d) => d.status === 'REQUIRED')).toBe(true);

    const event = await prisma.auditEvent.findFirst({
      where: { actorUserId: user.id, action: 'worker.create', entityId: res.body.id },
    });
    expect(event).toBeTruthy();
  });

  it('adds a VISA requirement when worker country differs from org country', async () => {
    const { token } = await registerOrg({ countryCode: 'USA' });
    const res = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody({ countryCode: 'DEU' }));
    expect(res.status).toBe(201);
    expect(res.body.countryCode).toBe('DEU');
    expect(await docKinds(res.body.id)).toEqual(['BANK_DETAILS', 'NATIONAL_ID', 'PASSPORT', 'TAX_FORM', 'VISA']);
  });

  it('rejects an unknown countryCode with 400 and invalid bodies with 400', async () => {
    const { token } = await registerOrg();
    const bad = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody({ countryCode: 'ZZZ' }));
    expect(bad.status).toBe(400);
    const badDate = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody({ startDate: '11/01/2026' }));
    expect(badDate.status).toBe(400);
    const badEmail = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody({ email: 'nope' }));
    expect(badEmail.status).toBe(400);
  });

  it('CLIENT_ADMIN is pinned to own org even if orgId is passed; ADMIN must pass orgId', async () => {
    const a = await registerOrg();
    const b = await registerOrg();
    const pinned = await request(getApp()).post('/api/workers').set(authed(a.token)).send(workerBody({ orgId: b.orgId }));
    expect(pinned.status).toBe(201);
    expect(pinned.body.orgId).toBe(a.orgId);

    const admin = await createPlatformAdmin();
    const noOrg = await request(getApp()).post('/api/workers').set(authed(admin.token)).send(workerBody());
    expect(noOrg.status).toBe(400);
    const withOrg = await request(getApp()).post('/api/workers').set(authed(admin.token)).send(workerBody({ orgId: b.orgId }));
    expect(withOrg.status).toBe(201);
    expect(withOrg.body.orgId).toBe(b.orgId);
  });

  it('org scoping: two orgs cannot see each other (list + 404 on GET/PATCH)', async () => {
    const a = await registerOrg();
    const b = await registerOrg();
    const wa = await request(getApp()).post('/api/workers').set(authed(a.token)).send(workerBody());
    const wb = await request(getApp()).post('/api/workers').set(authed(b.token)).send(workerBody());

    const listA = await request(getApp()).get('/api/workers').set(authed(a.token));
    expect(listA.status).toBe(200);
    const idsA = listA.body.map((w: { id: string }) => w.id);
    expect(idsA).toContain(wa.body.id);
    expect(idsA).not.toContain(wb.body.id);
    expect(listA.body.every((w: { orgId: string }) => w.orgId === a.orgId)).toBe(true);

    const cross = await request(getApp()).get(`/api/workers/${wb.body.id}`).set(authed(a.token));
    expect(cross.status).toBe(404);
    const crossPatch = await request(getApp()).patch(`/api/workers/${wb.body.id}`).set(authed(a.token)).send({ title: 'Hacked' });
    expect(crossPatch.status).toBe(404);

    const admin = await createPlatformAdmin();
    const adminGet = await request(getApp()).get(`/api/workers/${wb.body.id}`).set(authed(admin.token));
    expect(adminGet.status).toBe(200);
  });

  it('list supports status and countryCode filters and exposes activeContractId', async () => {
    const { token, orgId } = await registerOrg();
    const onboarding = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody({ countryCode: 'GBR' }));
    const { worker: active } = await createWorkerUser(orgId); // ACTIVE, USA
    const contract = await prisma.contract.create({
      data: {
        workerId: active.id,
        orgId,
        countryCode: 'USA',
        currency: 'USD',
        annualSalary: '100000',
        probationMonths: 3,
        ptoDays: 15,
        noticeDays: 14,
        status: 'ACTIVE',
        startDate: new Date('2026-01-01T00:00:00Z'),
      },
    });

    const byStatus = await request(getApp()).get('/api/workers?status=ACTIVE').set(authed(token));
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.map((w: { id: string }) => w.id)).toEqual([active.id]);
    expect(byStatus.body[0].activeContractId).toBe(contract.id);

    const byCountry = await request(getApp()).get('/api/workers?countryCode=GBR').set(authed(token));
    expect(byCountry.body.map((w: { id: string }) => w.id)).toEqual([onboarding.body.id]);
    expect(byCountry.body[0].activeContractId).toBeNull();

    const badFilter = await request(getApp()).get('/api/workers?status=NOPE').set(authed(token));
    expect(badFilter.status).toBe(400);
  });

  it('WORKER can GET self but not colleagues, and cannot list or create', async () => {
    const { orgId } = await registerOrg();
    const me = await createWorkerUser(orgId);
    const colleague = await createWorkerUser(orgId);

    const self = await request(getApp()).get(`/api/workers/${me.worker.id}`).set(authed(me.token));
    expect(self.status).toBe(200);
    expect(self.body.id).toBe(me.worker.id);

    const other = await request(getApp()).get(`/api/workers/${colleague.worker.id}`).set(authed(me.token));
    expect(other.status).toBe(404);

    const list = await request(getApp()).get('/api/workers').set(authed(me.token));
    expect(list.status).toBe(403);
    const create = await request(getApp()).post('/api/workers').set(authed(me.token)).send(workerBody());
    expect(create.status).toBe(403);
    const patch = await request(getApp()).patch(`/api/workers/${me.worker.id}`).set(authed(me.token)).send({ title: 'CEO' });
    expect(patch.status).toBe(403);
  });

  it('status transitions follow ONBOARDING→ACTIVE→OFFBOARDING→TERMINATED', async () => {
    const { token } = await registerOrg();
    const created = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody());
    const id = created.body.id;

    const skip = await request(getApp()).patch(`/api/workers/${id}`).set(authed(token)).send({ status: 'OFFBOARDING' });
    expect(skip.status).toBe(409);

    for (const status of ['ACTIVE', 'OFFBOARDING', 'TERMINATED']) {
      const res = await request(getApp()).patch(`/api/workers/${id}`).set(authed(token)).send({ status });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(status);
    }

    const back = await request(getApp()).patch(`/api/workers/${id}`).set(authed(token)).send({ status: 'ACTIVE' });
    expect(back.status).toBe(409);
    const audits = await prisma.auditEvent.count({ where: { entityId: id, action: 'worker.status_change' } });
    expect(audits).toBe(3);
  });

  it('PATCH updates profile fields', async () => {
    const { token } = await registerOrg();
    const created = await request(getApp()).post('/api/workers').set(authed(token)).send(workerBody());
    const res = await request(getApp())
      .patch(`/api/workers/${created.body.id}`)
      .set(authed(token))
      .send({ firstName: 'Grace', title: 'Staff Engineer' });
    expect(res.status).toBe(200);
    expect(res.body.firstName).toBe('Grace');
    expect(res.body.title).toBe('Staff Engineer');
    expect(res.body.status).toBe('ONBOARDING');
  });

  it('GET unknown worker is 404', async () => {
    const { token } = await createPlatformAdmin();
    const res = await request(getApp()).get('/api/workers/does-not-exist').set(authed(token));
    expect(res.status).toBe(404);
  });
});
