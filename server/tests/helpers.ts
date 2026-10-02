import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { hashPassword, signToken } from '../src/lib/auth.js';

export { prisma };

let app: Express | null = null;
export function getApp(): Express {
  if (!app) app = createApp();
  return app;
}

let seq = 0;
/** Unique suffix so fixtures never collide across tests/suites. */
export function uniq(prefix = 'x'): string {
  return `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;
}

/** Register a fresh org + CLIENT_ADMIN via the real endpoint. */
export async function registerOrg(opts: { countryCode?: string } = {}) {
  const u = uniq('org');
  const res = await request(getApp())
    .post('/api/auth/register-org')
    .send({
      orgName: `Org ${u}`,
      legalName: `Org ${u} GmbH`,
      countryCode: opts.countryCode ?? 'USA',
      name: `Admin ${u}`,
      email: `${u}@test.dev`,
      password: 'password123',
    });
  if (res.status !== 201) {
    throw new Error(`registerOrg failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.token as string,
    user: res.body.user,
    orgId: res.body.user.orgId as string,
  };
}

/** Create a platform ADMIN directly in the DB (no public endpoint for this). */
export async function createPlatformAdmin() {
  const u = uniq('adm');
  const user = await prisma.user.create({
    data: {
      email: `${u}@strata.dev`,
      passwordHash: hashPassword('password123'),
      name: `Platform ${u}`,
      role: 'ADMIN',
    },
  });
  const token = signToken({ sub: user.id, role: 'ADMIN', orgId: null, workerId: null });
  return { token, user };
}

/** Create a worker row + linked WORKER user; returns worker, user and token. */
export async function createWorkerUser(orgId: string, countryCode = 'USA') {
  const u = uniq('wkr');
  const worker = await prisma.worker.create({
    data: {
      orgId,
      countryCode,
      firstName: 'Test',
      lastName: `Worker${u}`,
      email: `${u}@worker.dev`,
      title: 'Engineer',
      status: 'ACTIVE',
      startDate: new Date('2026-01-01T00:00:00Z'),
    },
  });
  const user = await prisma.user.create({
    data: {
      email: worker.email,
      passwordHash: hashPassword('password123'),
      name: `${worker.firstName} ${worker.lastName}`,
      role: 'WORKER',
      orgId,
      workerId: worker.id,
    },
  });
  const token = signToken({ sub: user.id, role: 'WORKER', orgId, workerId: worker.id });
  return { worker, user, token };
}

export function authed(token: string) {
  return { Authorization: `Bearer ${token}` };
}
