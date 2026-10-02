import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, uniq, authed } from './helpers.js';

describe('auth', () => {
  it('registers an org and returns a usable token', async () => {
    const { token, user } = await registerOrg();
    expect(user.role).toBe('CLIENT_ADMIN');
    expect(user.orgId).toBeTruthy();

    const me = await request(getApp()).get('/api/auth/me').set(authed(token));
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(user.email);
  });

  it('rejects duplicate email with 409', async () => {
    const u = uniq('dup');
    const body = {
      orgName: 'Dup Co',
      countryCode: 'USA',
      name: 'Dup',
      email: `${u}@test.dev`,
      password: 'password123',
    };
    const first = await request(getApp()).post('/api/auth/register-org').send(body);
    expect(first.status).toBe(201);
    const second = await request(getApp()).post('/api/auth/register-org').send(body);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('email_taken');
  });

  it('rejects unknown country with 400', async () => {
    const res = await request(getApp()).post('/api/auth/register-org').send({
      orgName: 'Nowhere Co',
      countryCode: 'ZZZ',
      name: 'No One',
      email: `${uniq('zz')}@test.dev`,
      password: 'password123',
    });
    expect(res.status).toBe(400);
  });

  it('logs in with correct credentials and rejects bad password', async () => {
    const { user } = await registerOrg();
    const ok = await request(getApp()).post('/api/auth/login').send({ email: user.email, password: 'password123' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();

    const bad = await request(getApp()).post('/api/auth/login').send({ email: user.email, password: 'wrong-pass' });
    expect(bad.status).toBe(401);
  });

  it('requires auth on protected routes', async () => {
    const res = await request(getApp()).get('/api/workers');
    expect(res.status).toBe(401);
  });
});
