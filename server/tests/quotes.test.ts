import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma } from './helpers.js';

describe('quotes', () => {
  it('computes a DEU quote exactly (Decimal math, fx 1.08)', async () => {
    const { token, orgId } = await registerOrg({ countryCode: 'DEU' });
    const res = await request(getApp())
      .post('/api/quotes')
      .set(authed(token))
      .send({ countryCode: 'DEU', grossAnnualSalary: 100000 });

    expect(res.status).toBe(201);
    // Hand-computed from seeded DEU: burden 21.50%, platformFeeMonthly 649.00 USD, fxToUsd 1.08
    //   burden            = 100000 * 21.50 / 100           = 21500.00 EUR
    //   platformFeeAnnual = 649.00 * 12                     = 7788.00 USD
    //   totalAnnualCost   = 100000 + 21500 + 7788 / 1.08    = 121500 + 7211.111.. = 128711.11 EUR
    //   totalAnnualCostUsd= (100000 + 21500) * 1.08 + 7788  = 131220 + 7788      = 139008.00 USD
    expect(res.body).toMatchObject({
      orgId,
      countryCode: 'DEU',
      currency: 'EUR',
      grossAnnualSalary: '100000.00',
      employerBurden: '21500.00',
      platformFeeAnnual: '7788.00',
      totalAnnualCost: '128711.11',
      totalAnnualCostUsd: '139008.00',
    });
    expect(typeof res.body.id).toBe('string');
    expect(typeof res.body.createdAt).toBe('string');

    const saved = await prisma.quote.findUnique({ where: { id: res.body.id } });
    expect(saved).not.toBeNull();
    expect(saved!.totalAnnualCostUsd.toFixed(2)).toBe('139008.00');

    const events = await prisma.auditEvent.findMany({ where: { entityId: res.body.id, action: 'quote.create' } });
    expect(events).toHaveLength(1);
  });

  it('computes a USA quote with fx 1 and accepts string salaries', async () => {
    const { token } = await registerOrg();
    const res = await request(getApp())
      .post('/api/quotes')
      .set(authed(token))
      .send({ countryCode: 'USA', grossAnnualSalary: '120000.00' });
    expect(res.status).toBe(201);
    // burden 120000 * 12.5% = 15000; fee 599 * 12 = 7188; totals 120000 + 15000 + 7188 = 142188
    expect(res.body.employerBurden).toBe('15000.00');
    expect(res.body.platformFeeAnnual).toBe('7188.00');
    expect(res.body.totalAnnualCost).toBe('142188.00');
    expect(res.body.totalAnnualCostUsd).toBe('142188.00');
  });

  it('rejects non-positive gross and unknown countries with 400', async () => {
    const { token } = await registerOrg();
    const neg = await request(getApp()).post('/api/quotes').set(authed(token)).send({ countryCode: 'DEU', grossAnnualSalary: -5000 });
    expect(neg.status).toBe(400);
    const zero = await request(getApp()).post('/api/quotes').set(authed(token)).send({ countryCode: 'DEU', grossAnnualSalary: 0 });
    expect(zero.status).toBe(400);
    const junk = await request(getApp()).post('/api/quotes').set(authed(token)).send({ countryCode: 'DEU', grossAnnualSalary: 'abc' });
    expect(junk.status).toBe(400);
    const nowhere = await request(getApp()).post('/api/quotes').set(authed(token)).send({ countryCode: 'ZZZ', grossAnnualSalary: 1000 });
    expect(nowhere.status).toBe(400);
  });

  it('scopes quote lists to the caller org; admin can target any org', async () => {
    const a = await registerOrg();
    const b = await registerOrg();
    const qa = await request(getApp()).post('/api/quotes').set(authed(a.token)).send({ countryCode: 'GBR', grossAnnualSalary: 50000 });
    expect(qa.status).toBe(201);
    const qb = await request(getApp()).post('/api/quotes').set(authed(b.token)).send({ countryCode: 'GBR', grossAnnualSalary: 60000 });
    expect(qb.status).toBe(201);

    const listA = await request(getApp()).get('/api/quotes').set(authed(a.token));
    expect(listA.status).toBe(200);
    const idsA = listA.body.map((q: { id: string }) => q.id);
    expect(idsA).toContain(qa.body.id);
    expect(idsA).not.toContain(qb.body.id);
    expect(listA.body.every((q: { orgId: string }) => q.orgId === a.orgId)).toBe(true);

    const admin = await createPlatformAdmin();
    const listAdmin = await request(getApp()).get(`/api/quotes?orgId=${b.orgId}`).set(authed(admin.token));
    expect(listAdmin.status).toBe(200);
    const idsAdmin = listAdmin.body.map((q: { id: string }) => q.id);
    expect(idsAdmin).toContain(qb.body.id);
    expect(idsAdmin).not.toContain(qa.body.id);
  });

  it('lists newest first', async () => {
    const { token } = await registerOrg();
    const first = await request(getApp()).post('/api/quotes').set(authed(token)).send({ countryCode: 'CAN', grossAnnualSalary: 70000 });
    await new Promise((r) => setTimeout(r, 15));
    const second = await request(getApp()).post('/api/quotes').set(authed(token)).send({ countryCode: 'CAN', grossAnnualSalary: 80000 });
    const list = await request(getApp()).get('/api/quotes').set(authed(token));
    expect(list.body.map((q: { id: string }) => q.id)).toEqual([second.body.id, first.body.id]);
  });

  it('admin must pass a real orgId; workers cannot quote', async () => {
    const admin = await createPlatformAdmin();
    const missing = await request(getApp()).post('/api/quotes').set(authed(admin.token)).send({ countryCode: 'USA', grossAnnualSalary: 1000 });
    expect(missing.status).toBe(400);
    const bogus = await request(getApp())
      .post('/api/quotes')
      .set(authed(admin.token))
      .send({ countryCode: 'USA', grossAnnualSalary: 1000, orgId: 'does-not-exist' });
    expect(bogus.status).toBe(404);

    const org = await registerOrg();
    const ok = await request(getApp())
      .post('/api/quotes')
      .set(authed(admin.token))
      .send({ countryCode: 'USA', grossAnnualSalary: 1000, orgId: org.orgId });
    expect(ok.status).toBe(201);
    expect(ok.body.orgId).toBe(org.orgId);

    const w = await createWorkerUser(org.orgId);
    const asWorker = await request(getApp()).post('/api/quotes').set(authed(w.token)).send({ countryCode: 'USA', grossAnnualSalary: 1000 });
    expect(asWorker.status).toBe(403);
  });

  it('requires auth', async () => {
    const res = await request(getApp()).get('/api/quotes');
    expect(res.status).toBe(401);
  });
});
