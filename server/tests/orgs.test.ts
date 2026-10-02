import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma, uniq } from './helpers.js';

describe('orgs', () => {
  it('CLIENT_ADMIN sees only their own org, with workerCount', async () => {
    const a = await registerOrg();
    await registerOrg(); // another org that must not leak
    await createWorkerUser(a.orgId); // ACTIVE worker
    const terminated = await createWorkerUser(a.orgId);
    await prisma.worker.update({ where: { id: terminated.worker.id }, data: { status: 'TERMINATED' } });

    const res = await request(getApp()).get('/api/orgs').set(authed(a.token));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe(a.orgId);
    expect(res.body[0].workerCount).toBe(1); // TERMINATED excluded
    expect(res.body[0].countryCode).toBe('USA');
    expect(res.body[0].status).toBe('ACTIVE');
  });

  it('ADMIN sees all orgs', async () => {
    const a = await registerOrg();
    const b = await registerOrg({ countryCode: 'DEU' });
    const { token } = await createPlatformAdmin();
    const res = await request(getApp()).get('/api/orgs').set(authed(token));
    expect(res.status).toBe(200);
    const ids = res.body.map((o: { id: string }) => o.id);
    expect(ids).toContain(a.orgId);
    expect(ids).toContain(b.orgId);
  });

  it('CLIENT_ADMIN can GET own org by id', async () => {
    const a = await registerOrg();
    const res = await request(getApp()).get(`/api/orgs/${a.orgId}`).set(authed(a.token));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(a.orgId);
    expect(res.body.workerCount).toBe(0);
  });

  it('cross-org GET is 404 for CLIENT_ADMIN', async () => {
    const a = await registerOrg();
    const b = await registerOrg();
    const res = await request(getApp()).get(`/api/orgs/${b.orgId}`).set(authed(a.token));
    expect(res.status).toBe(404);
  });

  it('ADMIN can GET any org; unknown id is 404', async () => {
    const a = await registerOrg();
    const { token } = await createPlatformAdmin();
    const ok = await request(getApp()).get(`/api/orgs/${a.orgId}`).set(authed(token));
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(a.orgId);
    const missing = await request(getApp()).get('/api/orgs/does-not-exist').set(authed(token));
    expect(missing.status).toBe(404);
  });

  it('WORKER gets 403 on org endpoints', async () => {
    const a = await registerOrg();
    const { token } = await createWorkerUser(a.orgId);
    const one = await request(getApp()).get(`/api/orgs/${a.orgId}`).set(authed(token));
    expect(one.status).toBe(403);
    const list = await request(getApp()).get('/api/orgs').set(authed(token));
    expect(list.status).toBe(403);
  });

  it('ADMIN creates an org (201) and it is audited', async () => {
    const { token, user } = await createPlatformAdmin();
    const name = `Created ${uniq('o')}`;
    const res = await request(getApp()).post('/api/orgs').set(authed(token)).send({ name, countryCode: 'GBR' });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe(name);
    expect(res.body.legalName).toBe(name);
    expect(res.body.countryCode).toBe('GBR');
    expect(res.body.status).toBe('ACTIVE');
    const event = await prisma.auditEvent.findFirst({
      where: { actorUserId: user.id, action: 'org.create', entityId: res.body.id },
    });
    expect(event).toBeTruthy();
  });

  it('POST validates body and country; CLIENT_ADMIN cannot create', async () => {
    const { token } = await createPlatformAdmin();
    const badCountry = await request(getApp()).post('/api/orgs').set(authed(token)).send({ name: 'X', countryCode: 'ZZZ' });
    expect(badCountry.status).toBe(400);
    const missingName = await request(getApp()).post('/api/orgs').set(authed(token)).send({ countryCode: 'USA' });
    expect(missingName.status).toBe(400);

    const client = await registerOrg();
    const forbidden = await request(getApp()).post('/api/orgs').set(authed(client.token)).send({ name: 'X', countryCode: 'USA' });
    expect(forbidden.status).toBe(403);
  });

  it('ADMIN can PATCH name/status; CLIENT_ADMIN cannot', async () => {
    const a = await registerOrg();
    const { token } = await createPlatformAdmin();
    const res = await request(getApp())
      .patch(`/api/orgs/${a.orgId}`)
      .set(authed(token))
      .send({ name: 'Renamed Co', status: 'SUSPENDED' });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Renamed Co');
    expect(res.body.status).toBe('SUSPENDED');

    const forbidden = await request(getApp()).patch(`/api/orgs/${a.orgId}`).set(authed(a.token)).send({ name: 'Mine' });
    expect(forbidden.status).toBe(403);

    const badStatus = await request(getApp()).patch(`/api/orgs/${a.orgId}`).set(authed(token)).send({ status: 'GONE' });
    expect(badStatus.status).toBe(400);

    const missing = await request(getApp()).patch('/api/orgs/nope').set(authed(token)).send({ name: 'x' });
    expect(missing.status).toBe(404);
  });
});
