import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { getApp, registerOrg, createWorkerUser, createPlatformAdmin, authed, prisma, uniq } from './helpers.js';

const D = (s: string) => new Prisma.Decimal(s);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const daysFromToday = (n: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + n));
};

async function worker(orgId: string, countryCode: string, status: 'ACTIVE' | 'ONBOARDING' | 'TERMINATED') {
  return prisma.worker.create({
    data: {
      orgId,
      countryCode,
      firstName: 'Dash',
      lastName: uniq('w'),
      email: `${uniq('dash')}@worker.dev`,
      title: 'Engineer',
      status,
      startDate: day('2026-01-01'),
    },
  });
}

async function run(orgId: string, status: 'DRAFT' | 'PENDING_APPROVAL' | 'PROCESSED', start: string, end: string) {
  return prisma.payrollRun.create({
    data: { orgId, countryCode: 'USA', currency: 'USD', periodStart: day(start), periodEnd: day(end), status },
  });
}

async function invoice(orgId: string, status: 'DRAFT' | 'ISSUED' | 'PAID' | 'OVERDUE', total: string) {
  return prisma.invoice.create({
    data: {
      orgId,
      number: uniq('TEST-DASH-'),
      periodStart: day('2026-01-01'),
      periodEnd: day('2026-01-31'),
      status,
      subtotalUsd: D(total),
      feesUsd: D('0'),
      totalUsd: D(total),
    },
  });
}

describe('dashboard', () => {
  it('counts match hand-built fixtures for a client org', async () => {
    const org = await registerOrg();
    const other = await registerOrg(); // noise in another org must not leak in

    // headcount: 2 ACTIVE USA (one via createWorkerUser), 1 ONBOARDING DEU, 1 TERMINATED GBR (excluded)
    const w1 = await createWorkerUser(org.orgId, 'USA');
    await worker(org.orgId, 'USA', 'ACTIVE');
    const deu = await worker(org.orgId, 'DEU', 'ONBOARDING');
    await worker(org.orgId, 'GBR', 'TERMINATED');
    const noise = await worker(other.orgId, 'USA', 'ACTIVE');

    // time off: 1 pending, 1 approved
    await prisma.timeOffRequest.createMany({
      data: [
        { workerId: w1.worker.id, orgId: org.orgId, type: 'SICK', startDate: day('2027-01-04'), endDate: day('2027-01-04'), days: 1, status: 'PENDING' },
        { workerId: w1.worker.id, orgId: org.orgId, type: 'SICK', startDate: day('2027-01-05'), endDate: day('2027-01-05'), days: 1, status: 'APPROVED' },
        { workerId: noise.id, orgId: other.orgId, type: 'SICK', startDate: day('2027-01-05'), endDate: day('2027-01-05'), days: 1, status: 'PENDING' },
      ],
    });

    // expenses: 2 pending, 1 approved
    await prisma.expenseClaim.createMany({
      data: [
        { workerId: w1.worker.id, orgId: org.orgId, category: 'A', description: 'a', amount: D('1'), currency: 'USD', status: 'PENDING' },
        { workerId: w1.worker.id, orgId: org.orgId, category: 'B', description: 'b', amount: D('2'), currency: 'USD', status: 'PENDING' },
        { workerId: w1.worker.id, orgId: org.orgId, category: 'C', description: 'c', amount: D('3'), currency: 'USD', status: 'APPROVED' },
        { workerId: noise.id, orgId: other.orgId, category: 'D', description: 'd', amount: D('4'), currency: 'USD', status: 'PENDING' },
      ],
    });

    // payroll: 1 awaiting approval (Nov), 1 draft (Oct), 1 processed (Dec, excluded from "next")
    await run(org.orgId, 'DRAFT', '2026-10-01', '2026-10-31');
    await run(org.orgId, 'PENDING_APPROVAL', '2026-11-01', '2026-11-30');
    await run(org.orgId, 'PROCESSED', '2026-12-01', '2026-12-31');

    // documents: only VERIFIED expiring within 60 days count
    await prisma.complianceDocument.createMany({
      data: [
        { workerId: w1.worker.id, kind: 'PASSPORT', status: 'VERIFIED', expiresOn: daysFromToday(30) },
        { workerId: deu.id, kind: 'PASSPORT', status: 'VERIFIED', expiresOn: daysFromToday(59) },
        { workerId: deu.id, kind: 'VISA', status: 'VERIFIED', expiresOn: daysFromToday(200) },
        { workerId: w1.worker.id, kind: 'NATIONAL_ID', status: 'SUBMITTED', expiresOn: daysFromToday(10) },
        { workerId: w1.worker.id, kind: 'TAX_FORM', status: 'VERIFIED', expiresOn: null },
        { workerId: noise.id, kind: 'PASSPORT', status: 'VERIFIED', expiresOn: daysFromToday(5) },
      ],
    });

    // invoices: ISSUED 100.00 + OVERDUE 50.25 unpaid; PAID / DRAFT excluded
    await invoice(org.orgId, 'ISSUED', '100.00');
    await invoice(org.orgId, 'OVERDUE', '50.25');
    await invoice(org.orgId, 'PAID', '999.00');
    await invoice(org.orgId, 'DRAFT', '10.00');
    await invoice(other.orgId, 'ISSUED', '7777.00');

    const res = await request(getApp()).get('/api/dashboard').set(authed(org.token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      headcount: {
        total: 3,
        byStatus: { ACTIVE: 2, ONBOARDING: 1 },
        byCountry: { USA: 2, DEU: 1 },
      },
      pendingTimeOff: 1,
      pendingExpenses: 2,
      payrollRunsAwaitingApproval: 1,
      expiringDocuments: 2,
      unpaidInvoicesUsd: '150.25',
      nextPayrollPeriodEnd: '2026-11-30',
    });

    // ADMIN scoped to the org via ?orgId= sees the same numbers
    const admin = await createPlatformAdmin();
    const scoped = await request(getApp()).get(`/api/dashboard?orgId=${org.orgId}`).set(authed(admin.token));
    expect(scoped.status).toBe(200);
    expect(scoped.body).toEqual(res.body);

    // ADMIN without orgId gets platform-wide totals (at least this org's)
    const wide = await request(getApp()).get('/api/dashboard').set(authed(admin.token));
    expect(wide.status).toBe(200);
    expect(wide.body.headcount.total).toBeGreaterThanOrEqual(4);
    expect(Number(wide.body.unpaidInvoicesUsd)).toBeGreaterThanOrEqual(7927.25);
  });

  it('empty org returns zeros and null next period', async () => {
    const org = await registerOrg();
    const res = await request(getApp()).get('/api/dashboard').set(authed(org.token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      headcount: { total: 0, byStatus: {}, byCountry: {} },
      pendingTimeOff: 0,
      pendingExpenses: 0,
      payrollRunsAwaitingApproval: 0,
      expiringDocuments: 0,
      unpaidInvoicesUsd: '0.00',
      nextPayrollPeriodEnd: null,
    });
  });

  it('worker gets 403', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const res = await request(getApp()).get('/api/dashboard').set(authed(w.token));
    expect(res.status).toBe(403);
  });
});
