import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma } from './helpers.js';

// PATCH mutates shared reference data (other suites rely on country rules),
// so we snapshot CAN and restore it after the suite.
const TARGET = 'CAN';
let original: Awaited<ReturnType<typeof prisma.country.findUnique>> = null;

async function snapshot() {
  if (!original) original = await prisma.country.findUnique({ where: { code: TARGET } });
}

afterAll(async () => {
  if (original) {
    const { code: _code, ...rest } = original;
    await prisma.country.update({ where: { code: TARGET }, data: rest });
  }
});

describe('countries', () => {
  it('lists countries publicly (no auth), sorted by name', async () => {
    const res = await request(getApp()).get('/api/countries');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThanOrEqual(6);
    const names = res.body.map((c: { name: string }) => c.name);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b)));
  });

  it('serializes CountryDto shape with decimal strings', async () => {
    const res = await request(getApp()).get('/api/countries');
    const deu = res.body.find((c: { code: string }) => c.code === 'DEU');
    expect(deu).toBeTruthy();
    expect(deu.currency).toBe('EUR');
    expect(typeof deu.fxToUsd).toBe('string');
    expect(deu.employerBurdenPct).toBe('21.50');
    expect(deu.platformFeeMonthly).toBe('649.00');
    expect(deu.minAnnualLeaveDays).toBe(20);
    expect(deu.noticePeriodDays).toBe(28);
  });

  it('keeps fx precision beyond 2 decimals', async () => {
    const res = await request(getApp()).get('/api/countries');
    const phl = res.body.find((c: { code: string }) => c.code === 'PHL');
    expect(Number(phl.fxToUsd)).toBeCloseTo(0.017, 6);
  });

  it('PATCH requires authentication (401)', async () => {
    const res = await request(getApp()).patch(`/api/countries/${TARGET}`).send({ noticePeriodDays: 20 });
    expect(res.status).toBe(401);
  });

  it('PATCH is forbidden for CLIENT_ADMIN (403)', async () => {
    const { token } = await registerOrg();
    const res = await request(getApp()).patch(`/api/countries/${TARGET}`).set(authed(token)).send({ noticePeriodDays: 20 });
    expect(res.status).toBe(403);
  });

  it('PATCH is forbidden for WORKER (403)', async () => {
    const { orgId } = await registerOrg();
    const { token } = await createWorkerUser(orgId);
    const res = await request(getApp()).patch(`/api/countries/${TARGET}`).set(authed(token)).send({ noticePeriodDays: 20 });
    expect(res.status).toBe(403);
  });

  it('ADMIN can update values and an audit event is recorded', async () => {
    await snapshot();
    const { token, user } = await createPlatformAdmin();
    const res = await request(getApp())
      .patch(`/api/countries/${TARGET}`)
      .set(authed(token))
      .send({ noticePeriodDays: 21, employerBurdenPct: '14.25', platformFeeMonthly: 555 });
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(TARGET);
    expect(res.body.noticePeriodDays).toBe(21);
    expect(res.body.employerBurdenPct).toBe('14.25');
    expect(res.body.platformFeeMonthly).toBe('555.00');

    const list = await request(getApp()).get('/api/countries');
    const can = list.body.find((c: { code: string }) => c.code === TARGET);
    expect(can.noticePeriodDays).toBe(21);

    const event = await prisma.auditEvent.findFirst({
      where: { actorUserId: user.id, action: 'country.update', entityId: TARGET },
    });
    expect(event).toBeTruthy();
  });

  it('PATCH unknown code returns 404', async () => {
    const { token } = await createPlatformAdmin();
    const res = await request(getApp()).patch('/api/countries/ZZZ').set(authed(token)).send({ noticePeriodDays: 5 });
    expect(res.status).toBe(404);
  });

  it('PATCH rejects invalid bodies with 400', async () => {
    await snapshot();
    const { token } = await createPlatformAdmin();
    const neg = await request(getApp()).patch(`/api/countries/${TARGET}`).set(authed(token)).send({ noticePeriodDays: -1 });
    expect(neg.status).toBe(400);
    const empty = await request(getApp()).patch(`/api/countries/${TARGET}`).set(authed(token)).send({});
    expect(empty.status).toBe(400);
    const bad = await request(getApp()).patch(`/api/countries/${TARGET}`).set(authed(token)).send({ fxToUsd: 'abc' });
    expect(bad.status).toBe(400);
  });
});
