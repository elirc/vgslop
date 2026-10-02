import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { getApp, registerOrg, createWorkerUser, createPlatformAdmin, authed } from './helpers.js';

type AuditRow = { action: string; entity: string; entityId: string; orgId: string | null; actorUserId: string | null; actorName: string | null; meta: Record<string, unknown> };

async function approvedTimeOff() {
  const org = await registerOrg();
  const w = await createWorkerUser(org.orgId);
  const filed = await request(getApp())
    .post('/api/timeoff')
    .set(authed(w.token))
    .send({ type: 'SICK', startDate: '2027-01-04', endDate: '2027-01-05' });
  expect(filed.status).toBe(201);
  const approved = await request(getApp()).post(`/api/timeoff/${filed.body.id}/approve`).set(authed(org.token));
  expect(approved.status).toBe(200);
  return { org, w, requestId: filed.body.id as string };
}

describe('audit', () => {
  it('records actions from other endpoints (timeoff approve probe) with actorName', async () => {
    const { org, w, requestId } = await approvedTimeOff();
    const res = await request(getApp()).get('/api/audit').set(authed(org.token));
    expect(res.status).toBe(200);
    const rows = res.body as AuditRow[];

    const approve = rows.find((r) => r.action === 'timeoff.approve' && r.entityId === requestId);
    expect(approve).toBeDefined();
    expect(approve!.entity).toBe('TimeOffRequest');
    expect(approve!.orgId).toBe(org.orgId);
    expect(approve!.actorUserId).toBe(org.user.id);
    expect(approve!.actorName).toBe(org.user.name);
    expect(approve!.meta).toMatchObject({ type: 'SICK', days: 2 });

    const filed = rows.find((r) => r.action === 'timeoff.request' && r.entityId === requestId);
    expect(filed?.actorUserId).toBe(w.user.id);

    // registration event is in the same org too
    expect(rows.some((r) => r.action === 'org.register')).toBe(true);
    // newest first
    const idxApprove = rows.indexOf(approve!);
    const idxFiled = rows.indexOf(filed!);
    expect(idxApprove).toBeLessThan(idxFiled);
  });

  it('supports ?entity= filter', async () => {
    const { org } = await approvedTimeOff();
    const res = await request(getApp()).get('/api/audit?entity=TimeOffRequest').set(authed(org.token));
    expect(res.status).toBe(200);
    const rows = res.body as AuditRow[];
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.entity === 'TimeOffRequest')).toBe(true);
  });

  it('org scoping: client sees own org only; admin sees all or ?orgId=', async () => {
    const { org, requestId } = await approvedTimeOff();
    const other = await registerOrg();

    const otherRes = await request(getApp()).get('/api/audit').set(authed(other.token));
    expect(otherRes.status).toBe(200);
    const otherRows = otherRes.body as AuditRow[];
    expect(otherRows.find((r) => r.entityId === requestId)).toBeUndefined();
    expect(otherRows.every((r) => r.orgId === other.orgId)).toBe(true);

    // client cannot widen scope with ?orgId=
    const sneaky = await request(getApp()).get(`/api/audit?orgId=${org.orgId}`).set(authed(other.token));
    expect((sneaky.body as AuditRow[]).find((r) => r.entityId === requestId)).toBeUndefined();

    const admin = await createPlatformAdmin();
    const scoped = await request(getApp()).get(`/api/audit?orgId=${org.orgId}`).set(authed(admin.token));
    expect(scoped.status).toBe(200);
    const scopedRows = scoped.body as AuditRow[];
    expect(scopedRows.find((r) => r.action === 'timeoff.approve' && r.entityId === requestId)).toBeDefined();
    expect(scopedRows.every((r) => r.orgId === org.orgId)).toBe(true);

    const all = await request(getApp()).get('/api/audit').set(authed(admin.token));
    expect(all.status).toBe(200);
    expect((all.body as AuditRow[]).length).toBeLessThanOrEqual(100);
  });

  it('worker gets 403', async () => {
    const org = await registerOrg();
    const w = await createWorkerUser(org.orgId);
    const res = await request(getApp()).get('/api/audit').set(authed(w.token));
    expect(res.status).toBe(403);
  });
});
