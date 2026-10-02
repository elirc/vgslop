// Shared API contract — DTOs exchanged between server and web.
// Money values are decimal strings ("1234.56"); dates are ISO strings, date-only as "YYYY-MM-DD".

export type Role = 'ADMIN' | 'CLIENT_ADMIN' | 'WORKER';

export type WorkerStatus = 'ONBOARDING' | 'ACTIVE' | 'OFFBOARDING' | 'TERMINATED';
export type ContractStatus = 'DRAFT' | 'SENT' | 'SIGNED' | 'ACTIVE' | 'TERMINATED';
export type DocumentKind = 'PASSPORT' | 'NATIONAL_ID' | 'TAX_FORM' | 'BANK_DETAILS' | 'VISA';
export type DocumentStatus = 'REQUIRED' | 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'EXPIRED';
export type PayrollRunStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'PROCESSED' | 'REJECTED';
export type TimeOffType = 'VACATION' | 'SICK' | 'PARENTAL' | 'UNPAID';
export type TimeOffStatus = 'PENDING' | 'APPROVED' | 'DENIED' | 'CANCELLED';
export type ExpenseStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REIMBURSED';
export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PAID' | 'OVERDUE';
export type OrgStatus = 'ACTIVE' | 'SUSPENDED';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: Role;
  orgId: string | null;
  workerId: string | null;
}

export interface AuthResponse {
  token: string;
  user: UserDto;
}

export interface CountryDto {
  code: string; // ISO-3166 alpha-3, e.g. "DEU"
  name: string;
  currency: string; // ISO-4217
  fxToUsd: string; // 1 unit local currency = fxToUsd USD
  employerBurdenPct: string; // e.g. "21.50"
  probationMaxMonths: number;
  minAnnualLeaveDays: number;
  noticePeriodDays: number;
  platformFeeMonthly: string; // USD
}

export interface OrgDto {
  id: string;
  name: string;
  legalName: string;
  countryCode: string; // HQ country
  status: OrgStatus;
  createdAt: string;
  workerCount?: number;
}

export interface QuoteDto {
  id: string;
  orgId: string;
  countryCode: string;
  currency: string;
  grossAnnualSalary: string;
  employerBurden: string;
  platformFeeAnnual: string; // USD
  totalAnnualCost: string; // local currency gross+burden, plus fee converted via fxToUsd
  totalAnnualCostUsd: string;
  createdAt: string;
}

export interface WorkerDto {
  id: string;
  orgId: string;
  countryCode: string;
  firstName: string;
  lastName: string;
  email: string;
  title: string;
  status: WorkerStatus;
  startDate: string; // YYYY-MM-DD
  createdAt: string;
  activeContractId?: string | null;
}

export interface ComplianceDocumentDto {
  id: string;
  workerId: string;
  kind: DocumentKind;
  status: DocumentStatus;
  fileName: string | null;
  expiresOn: string | null; // YYYY-MM-DD
  submittedAt: string | null;
  verifiedAt: string | null;
  rejectedReason: string | null;
}

export interface ContractDto {
  id: string;
  workerId: string;
  orgId: string;
  countryCode: string;
  currency: string;
  annualSalary: string;
  probationMonths: number;
  ptoDays: number;
  noticeDays: number;
  status: ContractStatus;
  startDate: string; // YYYY-MM-DD
  endDate: string | null;
  signedAt: string | null;
  terminatedAt: string | null;
  terminationReason: string | null;
}

export interface PayslipLine {
  kind: 'EARNING' | 'DEDUCTION' | 'EMPLOYER_COST' | 'REIMBURSEMENT';
  label: string;
  amount: string;
}

export interface PayslipDto {
  id: string;
  payrollRunId: string;
  workerId: string;
  workerName?: string;
  currency: string;
  gross: string;
  employerCost: string; // burden on top of gross
  deductions: string;
  reimbursements: string;
  net: string;
  lines: PayslipLine[];
  periodStart?: string;
  periodEnd?: string;
}

export interface PayrollRunDto {
  id: string;
  orgId: string;
  countryCode: string;
  currency: string;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string;
  status: PayrollRunStatus;
  totalGross: string;
  totalEmployerCost: string;
  totalNet: string;
  payslipCount: number;
  rejectedReason: string | null;
  processedAt: string | null;
  createdAt: string;
  payslips?: PayslipDto[];
}

export interface TimeOffRequestDto {
  id: string;
  workerId: string;
  workerName?: string;
  orgId: string;
  type: TimeOffType;
  startDate: string;
  endDate: string;
  days: number;
  status: TimeOffStatus;
  note: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface TimeOffBalanceDto {
  workerId: string;
  ptoDays: number; // from active contract
  usedDays: number; // approved VACATION days this calendar year
  remainingDays: number;
}

export interface ExpenseClaimDto {
  id: string;
  workerId: string;
  workerName?: string;
  orgId: string;
  category: string;
  description: string;
  amount: string;
  currency: string;
  receiptName: string | null;
  status: ExpenseStatus;
  decidedAt: string | null;
  createdAt: string;
}

export interface InvoiceLineDto {
  id: string;
  kind: 'PAYROLL' | 'EMPLOYER_COST' | 'PLATFORM_FEE' | 'EXPENSE';
  description: string;
  amountUsd: string;
}

export interface InvoiceDto {
  id: string;
  orgId: string;
  number: string; // e.g. "INV-2026-0001"
  payrollRunId: string | null;
  periodStart: string;
  periodEnd: string;
  status: InvoiceStatus;
  subtotalUsd: string;
  feesUsd: string;
  totalUsd: string;
  issuedAt: string | null;
  dueDate: string | null;
  paidAt: string | null;
  createdAt: string;
  lines?: InvoiceLineDto[];
}

export interface AuditEventDto {
  id: string;
  orgId: string | null;
  actorUserId: string | null;
  actorName?: string | null;
  action: string; // e.g. "contract.activate"
  entity: string;
  entityId: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface DashboardDto {
  headcount: { total: number; byStatus: Record<string, number>; byCountry: Record<string, number> };
  pendingTimeOff: number;
  pendingExpenses: number;
  payrollRunsAwaitingApproval: number;
  expiringDocuments: number; // within 60 days
  unpaidInvoicesUsd: string;
  nextPayrollPeriodEnd: string | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
