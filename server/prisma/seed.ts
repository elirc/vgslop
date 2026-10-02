import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const hash = (p: string) => bcrypt.hashSync(p, 10);
const D = (s: string | number) => new Prisma.Decimal(s);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

const countries = [
  { code: 'USA', name: 'United States', currency: 'USD', fxToUsd: D('1'), employerBurdenPct: D('12.50'), probationMaxMonths: 6, minAnnualLeaveDays: 0, noticePeriodDays: 0, platformFeeMonthly: D('599.00') },
  { code: 'DEU', name: 'Germany', currency: 'EUR', fxToUsd: D('1.08'), employerBurdenPct: D('21.50'), probationMaxMonths: 6, minAnnualLeaveDays: 20, noticePeriodDays: 28, platformFeeMonthly: D('649.00') },
  { code: 'GBR', name: 'United Kingdom', currency: 'GBP', fxToUsd: D('1.27'), employerBurdenPct: D('15.05'), probationMaxMonths: 6, minAnnualLeaveDays: 28, noticePeriodDays: 7, platformFeeMonthly: D('599.00') },
  { code: 'PHL', name: 'Philippines', currency: 'PHP', fxToUsd: D('0.017'), employerBurdenPct: D('10.75'), probationMaxMonths: 6, minAnnualLeaveDays: 5, noticePeriodDays: 30, platformFeeMonthly: D('399.00') },
  { code: 'IND', name: 'India', currency: 'INR', fxToUsd: D('0.012'), employerBurdenPct: D('16.75'), probationMaxMonths: 6, minAnnualLeaveDays: 15, noticePeriodDays: 30, platformFeeMonthly: D('399.00') },
  { code: 'CAN', name: 'Canada', currency: 'CAD', fxToUsd: D('0.72'), employerBurdenPct: D('14.00'), probationMaxMonths: 3, minAnnualLeaveDays: 10, noticePeriodDays: 14, platformFeeMonthly: D('549.00') },
];

async function main() {
  for (const c of countries) {
    await prisma.country.upsert({ where: { code: c.code }, create: c, update: c });
  }

  await prisma.user.upsert({
    where: { email: 'admin@strata.dev' },
    update: {},
    create: { email: 'admin@strata.dev', passwordHash: hash('admin123'), name: 'Platform Admin', role: 'ADMIN' },
  });

  const existing = await prisma.organization.findFirst({ where: { name: 'Acme Robotics' } });
  if (existing) {
    console.log('Demo org already seeded.');
    return;
  }

  const org = await prisma.organization.create({
    data: { name: 'Acme Robotics', legalName: 'Acme Robotics Inc.', countryCode: 'USA' },
  });

  await prisma.user.create({
    data: { email: 'client@acme.dev', passwordHash: hash('client123'), name: 'Casey Client', role: 'CLIENT_ADMIN', orgId: org.id },
  });

  const workersSpec = [
    { firstName: 'Lena', lastName: 'Vogel', countryCode: 'DEU', title: 'Senior Engineer', salary: '95000', email: 'lena@acme.dev' },
    { firstName: 'Oliver', lastName: 'Hart', countryCode: 'GBR', title: 'Product Designer', salary: '68000', email: 'oliver@acme.dev' },
    { firstName: 'Maria', lastName: 'Santos', countryCode: 'PHL', title: 'Support Lead', salary: '1200000', email: 'maria@acme.dev' },
    { firstName: 'Priya', lastName: 'Sharma', countryCode: 'IND', title: 'Backend Engineer', salary: '3200000', email: 'priya@acme.dev' },
  ];

  for (const w of workersSpec) {
    const country = countries.find((c) => c.code === w.countryCode)!;
    const worker = await prisma.worker.create({
      data: {
        orgId: org.id,
        countryCode: w.countryCode,
        firstName: w.firstName,
        lastName: w.lastName,
        email: w.email,
        title: w.title,
        status: 'ACTIVE',
        startDate: day('2026-02-01'),
      },
    });
    await prisma.contract.create({
      data: {
        workerId: worker.id,
        orgId: org.id,
        countryCode: w.countryCode,
        currency: country.currency,
        annualSalary: D(w.salary),
        probationMonths: Math.min(3, country.probationMaxMonths),
        ptoDays: Math.max(country.minAnnualLeaveDays, 15),
        noticeDays: country.noticePeriodDays,
        status: 'ACTIVE',
        startDate: day('2026-02-01'),
        signedAt: new Date('2026-01-20T10:00:00Z'),
      },
    });
    await prisma.complianceDocument.createMany({
      data: [
        { workerId: worker.id, kind: 'PASSPORT', status: 'VERIFIED', fileName: 'passport.pdf', submittedAt: new Date('2026-01-15T10:00:00Z'), verifiedAt: new Date('2026-01-16T10:00:00Z'), expiresOn: day('2030-01-01') },
        { workerId: worker.id, kind: 'TAX_FORM', status: 'SUBMITTED', fileName: 'tax.pdf', submittedAt: new Date('2026-01-18T10:00:00Z') },
        { workerId: worker.id, kind: 'BANK_DETAILS', status: 'REQUIRED' },
      ],
    });
  }

  // One worker login (Lena)
  const lena = await prisma.worker.findFirst({ where: { email: 'lena@acme.dev' } });
  await prisma.user.create({
    data: { email: 'worker@acme.dev', passwordHash: hash('worker123'), name: 'Lena Vogel', role: 'WORKER', orgId: org.id, workerId: lena!.id },
  });

  const lenaId = lena!.id;
  await prisma.timeOffRequest.create({
    data: { workerId: lenaId, orgId: org.id, type: 'VACATION', startDate: day('2026-11-02'), endDate: day('2026-11-06'), days: 5, status: 'PENDING', note: 'Family trip' },
  });
  await prisma.expenseClaim.create({
    data: { workerId: lenaId, orgId: org.id, category: 'Equipment', description: 'Monitor', amount: D('320.00'), currency: 'EUR', status: 'PENDING' },
  });

  console.log('Seeded. Logins: admin@strata.dev/admin123, client@acme.dev/client123, worker@acme.dev/worker123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
