import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { getApp, registerOrg, createWorkerUser, createPlatformAdmin, authed, prisma, uniq } from './helpers.js';

const D = (s: string) => new Prisma.Decimal(s);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

let periodSeq = 0;

/**
 * Hand-build a payroll run for a DEU (fx 1.08, fee 649.00) workforce of two:
 *   gross 6000.00 + 4000.00 = 10000.00
 *   employer cost 1290.00 + 860.00 = 2150.00
 *   reimbursements 100.00 + 50.50 = 150.50
 */
async function buildRun(orgId: string, status: 'PROCESSED' | 'APPROVED' = 'PROCESSED', withExpenses = true) {
  // distinct period per call so the (org,country,period) unique key never collides
  const n = periodSeq++;
  const month = String((n % 12) + 1).padStart(2, '0');
  const year = 2030 + Math.floor(n / 12);
  const periodStart = day(`${year}-${month}-01`);
  const periodEnd = new Date(Date.UTC(year, Number(month), 0)); // last day of month

  const workers = await Promise.all(
    [0, 1].map((i) =>
      prisma.worker.create({
        data: {
          orgId,
          countryCode: 'DEU',
          firstName: 'Inv',
          lastName: `${uniq('w')}${i}`,
          email: `${uniq('invw')}@worker.dev`,
          title: 'Engineer',
          status: 'ACTIVE',
          startDate: day('2026-01-01'),
        },
      }),
    ),
  );

  return prisma.payrollRun.create({
    data: {
      orgId,
      countryCode: 'DEU',
      currency: 'EUR',
      periodStart,
      periodEnd,
      status,
      totalGross: D('10000.00'),
      totalEmployerCost: D('2150.00'),
      totalNet: D('7000.00'),
      processedAt: status === 'PROCESSED' ? new Date() : null,
      payslips: {
        create: [
          {
            workerId: workers[0].id,
            currency: 'EUR',
            gross: D('6000.00'),
            employerCost: D('1290.00'),
            deductions: D('1800.00'),
            reimbursements: withExpenses ? D('100.00') : D('0'),
            net: D('4300.00'),
            lines: [],
          },
          {
            workerId: workers[1].id,
            currency: 'EUR',
            gross: D('4000.00'),
            employerCost: D('860.00'),
            deductions: D('1200.00'),
            reimbursements: withExpenses ? D('50.50') : D('0'),
            net: D('2850.50'),
            lines: [],
          },
        ],
      },
    },
  });
}

describe('invoices', () => {
  it('generates a DRAFT invoice from a PROCESSED run with correct USD line math and number format', async () => {
    const org = await registerOrg();
    const admin = await createPlatformAdmin();
    const run = await buildRun(org.orgId);

    const res = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(admin.token))
      .send({ payrollRunId: run.id });
    expect(res.status).toBe(201);
    const inv = res.body;
    expect(inv.number).toMatch(new RegExp(`^INV-${new Date().getUTCFullYear()}-\\d{4,}$`));
    expect(inv.status).toBe('DRAFT');
    expect(inv.orgId).toBe(org.orgId);
    expect(inv.payrollRunId).toBe(run.id);
    expect(inv.periodStart).toBe(run.periodStart.toISOString().slice(0, 10));
    expect(inv.periodEnd).toBe(run.periodEnd.toISOString().slice(0, 10));
    expect(inv.issuedAt).toBeNull();
    expect(inv.dueDate).toBeNull();

    const byKind = Object.fromEntries(
      inv.lines.map((l: { kind: string; amountUsd: string; description: string }) => [l.kind, l]),
    );
    expect(inv.lines).toHaveLength(4);
    expect(byKind.PAYROLL.amountUsd).toBe('10800.00'); // 10000 * 1.08
    expect(byKind.PAYROLL.description).toBe('Salaries (2 workers)');
    expect(byKind.EMPLOYER_COST.amountUsd).toBe('2322.00'); // 2150 * 1.08
    expect(byKind.EMPLOYER_COST.description).toBe('Statutory employer costs');
    expect(byKind.EXPENSE.amountUsd).toBe('162.54'); // 150.50 * 1.08
    expect(byKind.EXPENSE.description).toBe('Reimbursed expenses');
    expect(byKind.PLATFORM_FEE.amountUsd).toBe('1298.00'); // 2 * 649
    expect(byKind.PLATFORM_FEE.description).toBe('Platform fee (2 workers × $649.00)');

    expect(inv.subtotalUsd).toBe('13284.54');
    expect(inv.feesUsd).toBe('1298.00');
    expect(inv.totalUsd).toBe('14582.54');

    // number seq is zero-padded and not lower than the existing invoice count
    const seq = Number(inv.number.split('-')[2]);
    expect(seq).toBeGreaterThanOrEqual(1);
    expect(inv.number.split('-')[2].length).toBeGreaterThanOrEqual(4);

    const detail = await request(getApp()).get(`/api/invoices/${inv.id}`).set(authed(org.token));
    expect(detail.status).toBe(200);
    expect(detail.body.lines).toHaveLength(4);
    expect(detail.body.totalUsd).toBe('14582.54');

    const auditRow = await prisma.auditEvent.findFirst({ where: { entityId: inv.id, action: 'invoice.generate' } });
    expect(auditRow).not.toBeNull();
  });

  it('omits the expense line when there are no reimbursements', async () => {
    const org = await registerOrg();
    const admin = await createPlatformAdmin();
    const run = await buildRun(org.orgId, 'PROCESSED', false);
    const res = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(admin.token))
      .send({ payrollRunId: run.id });
    expect(res.status).toBe(201);
    expect(res.body.lines.map((l: { kind: string }) => l.kind)).toEqual(['PAYROLL', 'EMPLOYER_COST', 'PLATFORM_FEE']);
    expect(res.body.subtotalUsd).toBe('13122.00');
    expect(res.body.totalUsd).toBe('14420.00');
  });

  it('sequential invoices get increasing numbers', async () => {
    const org = await registerOrg();
    const admin = await createPlatformAdmin();
    const r1 = await buildRun(org.orgId);
    const r2 = await buildRun(org.orgId);
    const a = await request(getApp()).post('/api/invoices/generate').set(authed(admin.token)).send({ payrollRunId: r1.id });
    const b = await request(getApp()).post('/api/invoices/generate').set(authed(admin.token)).send({ payrollRunId: r2.id });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(Number(b.body.number.split('-')[2])).toBeGreaterThan(Number(a.body.number.split('-')[2]));
  });

  it('non-processed run is 409, double-generate is 409 already_invoiced, unknown run 404', async () => {
    const org = await registerOrg();
    const admin = await createPlatformAdmin();
    const approved = await buildRun(org.orgId, 'APPROVED');
    const notProcessed = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(admin.token))
      .send({ payrollRunId: approved.id });
    expect(notProcessed.status).toBe(409);

    const processed = await buildRun(org.orgId);
    const first = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(admin.token))
      .send({ payrollRunId: processed.id });
    expect(first.status).toBe(201);
    const second = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(admin.token))
      .send({ payrollRunId: processed.id });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('already_invoiced');

    const missing = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(admin.token))
      .send({ payrollRunId: 'does-not-exist' });
    expect(missing.status).toBe(404);

    const badBody = await request(getApp()).post('/api/invoices/generate').set(authed(admin.token)).send({});
    expect(badBody.status).toBe(400);
  });

  it('only ADMIN can generate', async () => {
    const org = await registerOrg();
    const run = await buildRun(org.orgId);
    const res = await request(getApp())
      .post('/api/invoices/generate')
      .set(authed(org.token))
      .send({ payrollRunId: run.id });
    expect(res.status).toBe(403);
  });

  it('issue/pay lifecycle with guards', async () => {
    const org = await registerOrg();
    const admin = await createPlatformAdmin();
    const run = await buildRun(org.orgId);
    const gen = await request(getApp()).post('/api/invoices/generate').set(authed(admin.token)).send({ payrollRunId: run.id });
    const id = gen.body.id as string;

    const payDraft = await request(getApp()).post(`/api/invoices/${id}/pay`).set(authed(org.token));
    expect(payDraft.status).toBe(409);

    const clientIssue = await request(getApp()).post(`/api/invoices/${id}/issue`).set(authed(org.token));
    expect(clientIssue.status).toBe(403);

    const issued = await request(getApp()).post(`/api/invoices/${id}/issue`).set(authed(admin.token));
    expect(issued.status).toBe(200);
    expect(issued.body.status).toBe('ISSUED');
    expect(issued.body.issuedAt).toBeTruthy();
    const issuedDay = new Date(issued.body.issuedAt);
    const expectedDue = new Date(
      Date.UTC(issuedDay.getUTCFullYear(), issuedDay.getUTCMonth(), issuedDay.getUTCDate() + 30),
    );
    expect(issued.body.dueDate).toBe(expectedDue.toISOString().slice(0, 10));

    const issueAgain = await request(getApp()).post(`/api/invoices/${id}/issue`).set(authed(admin.token));
    expect(issueAgain.status).toBe(409);

    const otherOrg = await registerOrg();
    const crossPay = await request(getApp()).post(`/api/invoices/${id}/pay`).set(authed(otherOrg.token));
    expect(crossPay.status).toBe(404);

    const paid = await request(getApp()).post(`/api/invoices/${id}/pay`).set(authed(org.token));
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe('PAID');
    expect(paid.body.paidAt).toBeTruthy();

    const payAgain = await request(getApp()).post(`/api/invoices/${id}/pay`).set(authed(admin.token));
    expect(payAgain.status).toBe(409);

    const actions = await prisma.auditEvent.findMany({ where: { entityId: id }, select: { action: true } });
    expect(actions.map((a) => a.action).sort()).toEqual(['invoice.generate', 'invoice.issue', 'invoice.pay']);
  });

  it('client sees own org invoices only; worker gets 403', async () => {
    const orgA = await registerOrg();
    const orgB = await registerOrg();
    const admin = await createPlatformAdmin();
    const runA = await buildRun(orgA.orgId);
    const runB = await buildRun(orgB.orgId);
    const invA = await request(getApp()).post('/api/invoices/generate').set(authed(admin.token)).send({ payrollRunId: runA.id });
    const invB = await request(getApp()).post('/api/invoices/generate').set(authed(admin.token)).send({ payrollRunId: runB.id });
    expect(invA.status).toBe(201);
    expect(invB.status).toBe(201);

    const listA = await request(getApp()).get('/api/invoices').set(authed(orgA.token));
    expect(listA.status).toBe(200);
    expect(listA.body.map((i: { id: string }) => i.id)).toEqual([invA.body.id]);
    expect(listA.body[0].lines).toBeUndefined();

    const crossRead = await request(getApp()).get(`/api/invoices/${invB.body.id}`).set(authed(orgA.token));
    expect(crossRead.status).toBe(404);

    const adminScoped = await request(getApp()).get(`/api/invoices?orgId=${orgB.orgId}`).set(authed(admin.token));
    expect(adminScoped.body.map((i: { id: string }) => i.id)).toEqual([invB.body.id]);

    const w = await createWorkerUser(orgA.orgId);
    const workerList = await request(getApp()).get('/api/invoices').set(authed(w.token));
    expect(workerList.status).toBe(403);
    const workerRead = await request(getApp()).get(`/api/invoices/${invA.body.id}`).set(authed(w.token));
    expect(workerRead.status).toBe(403);
  });
});
