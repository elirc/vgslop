import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createPlatformAdmin, createWorkerUser, authed, prisma } from './helpers.js';
import { computePayslip } from '../src/modules/payroll/service.js';

async function activeContract(orgId: string, workerId: string, annualSalary: string, countryCode = 'USA', currency = 'USD') {
  return prisma.contract.create({
    data: {
      workerId,
      orgId,
      countryCode,
      currency,
      annualSalary,
      probationMonths: 3,
      ptoDays: 20,
      noticeDays: 30,
      status: 'ACTIVE',
      startDate: new Date('2025-06-01T00:00:00Z'),
    },
  });
}

async function claim(orgId: string, workerId: string, amount: string, createdAt: string, status: 'APPROVED' | 'PENDING', description: string) {
  return prisma.expenseClaim.create({
    data: { orgId, workerId, category: 'Travel', description, amount, currency: 'USD', status, createdAt: new Date(createdAt) },
  });
}

/** USA org with two ACTIVE workers: 120000.00 and 50000.00 annual. */
async function setup() {
  const org = await registerOrg();
  const w1 = await createWorkerUser(org.orgId);
  const w2 = await createWorkerUser(org.orgId);
  await activeContract(org.orgId, w1.worker.id, '120000.00');
  await activeContract(org.orgId, w2.worker.id, '50000.00');
  return { org, w1, w2 };
}

function createRun(token: string, body: Record<string, unknown>) {
  return request(getApp()).post('/api/payroll/runs').set(authed(token)).send({ countryCode: 'USA', ...body });
}

type Slip = { workerId: string; gross: string; employerCost: string; deductions: string; reimbursements: string; net: string; lines: { kind: string; label: string; amount: string }[]; workerName?: string };

describe('payroll service (pure)', () => {
  it('rounds each component to 2dp from the rounded gross', () => {
    const c = computePayslip({ annualSalary: '50000.00', employerBurdenPct: '12.50' });
    // 50000/12 = 4166.666.. -> 4166.67; burden 4166.67*12.5% = 520.83375 -> 520.83; tax 20% = 833.334 -> 833.33
    expect(c.gross.toFixed(2)).toBe('4166.67');
    expect(c.employerCost.toFixed(2)).toBe('520.83');
    expect(c.deductions.toFixed(2)).toBe('833.33');
    expect(c.reimbursements.toFixed(2)).toBe('0.00');
    expect(c.net.toFixed(2)).toBe('3333.34');
    expect(c.lines.map((l) => l.kind)).toEqual(['EARNING', 'EMPLOYER_COST', 'DEDUCTION']);
  });
});

describe('payroll runs', () => {
  it('creates a run with exact payslip math and reimburses approved expenses in period', async () => {
    const { org, w1, w2 } = await setup();
    const inPeriod = await claim(org.orgId, w1.worker.id, '150.25', '2026-01-15T12:00:00Z', 'APPROVED', 'Train ticket');
    const pending = await claim(org.orgId, w1.worker.id, '99.00', '2026-01-20T12:00:00Z', 'PENDING', 'Pending lunch');
    const outOfPeriod = await claim(org.orgId, w1.worker.id, '40.00', '2026-02-03T12:00:00Z', 'APPROVED', 'Taxi');

    const res = await createRun(org.token, { periodStart: '2026-01-01', periodEnd: '2026-01-31' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      orgId: org.orgId,
      countryCode: 'USA',
      currency: 'USD',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      status: 'DRAFT',
      payslipCount: 2,
      // 10000.00 + 4166.67 ; 1250.00 + 520.83 ; 8150.25 + 3333.34
      totalGross: '14166.67',
      totalEmployerCost: '1770.83',
      totalNet: '11483.59',
      rejectedReason: null,
      processedAt: null,
    });

    const slips = res.body.payslips as Slip[];
    const s1 = slips.find((s) => s.workerId === w1.worker.id)!;
    const s2 = slips.find((s) => s.workerId === w2.worker.id)!;
    // 120000/12 = 10000.00; burden 12.5% = 1250.00; tax 20% = 2000.00; net = 10000 - 2000 + 150.25
    expect(s1).toMatchObject({ gross: '10000.00', employerCost: '1250.00', deductions: '2000.00', reimbursements: '150.25', net: '8150.25' });
    expect(s1.workerName).toBe(`${w1.worker.firstName} ${w1.worker.lastName}`);
    expect(s1.lines).toEqual([
      { kind: 'EARNING', label: 'Base salary', amount: '10000.00' },
      { kind: 'EMPLOYER_COST', label: 'Employer burden (12.5%)', amount: '1250.00' },
      { kind: 'DEDUCTION', label: 'Income tax (20%)', amount: '2000.00' },
      { kind: 'REIMBURSEMENT', label: 'Expense: Train ticket', amount: '150.25' },
    ]);
    expect(s2).toMatchObject({ gross: '4166.67', employerCost: '520.83', deductions: '833.33', reimbursements: '0.00', net: '3333.34' });

    const flipped = await prisma.expenseClaim.findUnique({ where: { id: inPeriod.id } });
    expect(flipped!.status).toBe('REIMBURSED');
    const slipRow = await prisma.payslip.findFirst({ where: { payrollRunId: res.body.id, workerId: w1.worker.id } });
    expect(flipped!.reimbursedInPayslipId).toBe(slipRow!.id);
    expect((await prisma.expenseClaim.findUnique({ where: { id: pending.id } }))!.status).toBe('PENDING');
    expect((await prisma.expenseClaim.findUnique({ where: { id: outOfPeriod.id } }))!.status).toBe('APPROVED');

    // GET detail returns the same payslips.
    const detail = await request(getApp()).get(`/api/payroll/runs/${res.body.id}`).set(authed(org.token));
    expect(detail.status).toBe(200);
    expect(detail.body.payslips).toHaveLength(2);
    expect(detail.body.totalNet).toBe('11483.59');

    // List has payslipCount but no payslips array.
    const list = await request(getApp()).get('/api/payroll/runs').set(authed(org.token));
    expect(list.status).toBe(200);
    const row = list.body.find((r: { id: string }) => r.id === res.body.id);
    expect(row.payslipCount).toBe(2);
    expect(row.payslips).toBeUndefined();
  });

  it('reimburses an approved expense exactly once across overlapping runs', async () => {
    const { org, w1 } = await setup();
    const jan = await claim(org.orgId, w1.worker.id, '150.25', '2026-01-15T12:00:00Z', 'APPROVED', 'Train ticket');
    const feb = await claim(org.orgId, w1.worker.id, '40.00', '2026-02-03T12:00:00Z', 'APPROVED', 'Taxi');

    const first = await createRun(org.token, { periodStart: '2026-01-01', periodEnd: '2026-01-31' });
    expect(first.status).toBe(201);
    const firstSlip = (first.body.payslips as Slip[]).find((s) => s.workerId === w1.worker.id)!;
    expect(firstSlip.reimbursements).toBe('150.25');

    // Overlaps the Jan 15 claim, but it's already REIMBURSED; only the Feb 3 claim lands.
    const second = await createRun(org.token, { periodStart: '2026-01-15', periodEnd: '2026-02-14' });
    expect(second.status).toBe(201);
    const secondSlip = (second.body.payslips as Slip[]).find((s) => s.workerId === w1.worker.id)!;
    expect(secondSlip.reimbursements).toBe('40.00');
    expect(secondSlip.net).toBe('8040.00');
    expect(secondSlip.lines.filter((l) => l.kind === 'REIMBURSEMENT')).toEqual([
      { kind: 'REIMBURSEMENT', label: 'Expense: Taxi', amount: '40.00' },
    ]);

    const janRow = await prisma.expenseClaim.findUnique({ where: { id: jan.id } });
    const firstSlipRow = await prisma.payslip.findFirst({ where: { payrollRunId: first.body.id, workerId: w1.worker.id } });
    expect(janRow!.reimbursedInPayslipId).toBe(firstSlipRow!.id);
    expect((await prisma.expenseClaim.findUnique({ where: { id: feb.id } }))!.status).toBe('REIMBURSED');
  });

  it('returns 409 duplicate_period for the same org/country/period', async () => {
    const { org } = await setup();
    const body = { periodStart: '2026-03-01', periodEnd: '2026-03-31' };
    expect((await createRun(org.token, body)).status).toBe(201);
    const dup = await createRun(org.token, body);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate_period');
  });

  it('returns 400 when there are no ACTIVE contracts or the body is invalid', async () => {
    const org = await registerOrg();
    const none = await createRun(org.token, { periodStart: '2026-03-01', periodEnd: '2026-03-31' });
    expect(none.status).toBe(400);

    const { org: o2 } = await setup();
    const backwards = await createRun(o2.token, { periodStart: '2026-03-31', periodEnd: '2026-03-01' });
    expect(backwards.status).toBe(400);
    const badDate = await createRun(o2.token, { periodStart: '2026-02-30', periodEnd: '2026-03-01' });
    expect(badDate.status).toBe(400);
  });

  it('enforces lifecycle guards: submit -> approve -> process (ADMIN only)', async () => {
    const { org } = await setup();
    const admin = await createPlatformAdmin();
    const run = await createRun(org.token, { periodStart: '2026-04-01', periodEnd: '2026-04-30' });
    const id = run.body.id as string;

    const earlyProcess = await request(getApp()).post(`/api/payroll/runs/${id}/process`).set(authed(admin.token));
    expect(earlyProcess.status).toBe(409);
    const earlyApprove = await request(getApp()).post(`/api/payroll/runs/${id}/approve`).set(authed(org.token));
    expect(earlyApprove.status).toBe(409);

    const submitted = await request(getApp()).post(`/api/payroll/runs/${id}/submit`).set(authed(org.token));
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('PENDING_APPROVAL');

    const approved = await request(getApp()).post(`/api/payroll/runs/${id}/approve`).set(authed(org.token));
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');

    const clientProcess = await request(getApp()).post(`/api/payroll/runs/${id}/process`).set(authed(org.token));
    expect(clientProcess.status).toBe(403);

    const processed = await request(getApp()).post(`/api/payroll/runs/${id}/process`).set(authed(admin.token));
    expect(processed.status).toBe(200);
    expect(processed.body.status).toBe('PROCESSED');
    expect(typeof processed.body.processedAt).toBe('string');
    expect(processed.body.payslipCount).toBe(2);

    const again = await request(getApp()).post(`/api/payroll/runs/${id}/process`).set(authed(admin.token));
    expect(again.status).toBe(409);

    const actions = (await prisma.auditEvent.findMany({ where: { entityId: id } })).map((e) => e.action).sort();
    expect(actions).toEqual(['payroll.approve', 'payroll.create', 'payroll.process', 'payroll.submit']);
  });

  it('rejects a pending run with a reason and releases its expense claims', async () => {
    const { org, w1 } = await setup();
    const c = await claim(org.orgId, w1.worker.id, '75.50', '2026-05-10T09:00:00Z', 'APPROVED', 'Hotel');
    const run = await createRun(org.token, { periodStart: '2026-05-01', periodEnd: '2026-05-31' });
    const id = run.body.id as string;
    expect((await prisma.expenseClaim.findUnique({ where: { id: c.id } }))!.status).toBe('REIMBURSED');

    await request(getApp()).post(`/api/payroll/runs/${id}/submit`).set(authed(org.token)).expect(200);
    const noReason = await request(getApp()).post(`/api/payroll/runs/${id}/reject`).set(authed(org.token)).send({});
    expect(noReason.status).toBe(400);

    const rejected = await request(getApp())
      .post(`/api/payroll/runs/${id}/reject`)
      .set(authed(org.token))
      .send({ reason: 'Wrong salary for one worker' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(rejected.body.rejectedReason).toBe('Wrong salary for one worker');

    const released = await prisma.expenseClaim.findUnique({ where: { id: c.id } });
    expect(released!.status).toBe('APPROVED');
    expect(released!.reimbursedInPayslipId).toBeNull();

    const approveRejected = await request(getApp()).post(`/api/payroll/runs/${id}/approve`).set(authed(org.token));
    expect(approveRejected.status).toBe(409);
  });

  it('scopes runs to the org (cross-org = 404) and blocks workers', async () => {
    const { org, w1 } = await setup();
    const other = await registerOrg();
    const run = await createRun(org.token, { periodStart: '2026-06-01', periodEnd: '2026-06-30' });
    const id = run.body.id as string;

    expect((await request(getApp()).get(`/api/payroll/runs/${id}`).set(authed(other.token))).status).toBe(404);
    expect((await request(getApp()).post(`/api/payroll/runs/${id}/submit`).set(authed(other.token))).status).toBe(404);
    const otherList = await request(getApp()).get('/api/payroll/runs').set(authed(other.token));
    expect(otherList.body.map((r: { id: string }) => r.id)).not.toContain(id);

    expect((await request(getApp()).get('/api/payroll/runs').set(authed(w1.token))).status).toBe(403);
    expect((await createRun(w1.token, { periodStart: '2026-07-01', periodEnd: '2026-07-31' })).status).toBe(403);

    const admin = await createPlatformAdmin();
    const adminNoOrg = await createRun(admin.token, { periodStart: '2026-07-01', periodEnd: '2026-07-31' });
    expect(adminNoOrg.status).toBe(400);
    const adminRun = await createRun(admin.token, { orgId: org.orgId, periodStart: '2026-07-01', periodEnd: '2026-07-31' });
    expect(adminRun.status).toBe(201);
    expect(adminRun.body.orgId).toBe(org.orgId);
  });

  it('GET /payslips/mine returns only the caller own payslips, newest period first', async () => {
    const { org, w1, w2 } = await setup();
    await createRun(org.token, { periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(201);
    await createRun(org.token, { periodStart: '2026-09-01', periodEnd: '2026-09-30' }).expect(201);

    const mine1 = await request(getApp()).get('/api/payslips/mine').set(authed(w1.token));
    expect(mine1.status).toBe(200);
    expect(mine1.body).toHaveLength(2);
    expect(mine1.body.every((p: Slip) => p.workerId === w1.worker.id)).toBe(true);
    expect(mine1.body.map((p: { periodStart: string }) => p.periodStart)).toEqual(['2026-09-01', '2026-08-01']);
    expect(mine1.body[0].periodEnd).toBe('2026-09-30');
    expect(mine1.body[0].net).toBe('8000.00');

    const mine2 = await request(getApp()).get('/api/payslips/mine').set(authed(w2.token));
    expect(mine2.body).toHaveLength(2);
    expect(mine2.body.every((p: Slip) => p.workerId === w2.worker.id)).toBe(true);

    const asClient = await request(getApp()).get('/api/payslips/mine').set(authed(org.token));
    expect(asClient.status).toBe(403);
  });
});
