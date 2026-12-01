import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { addUser, seedRequirements } from './setup/requirements';
import { REQUIREMENTS_EDITOR_AUDIT } from '../src/requirements/srs-editor';

// Requirements traceability Stage 3 (2026-11-25): the SRS editor - sections,
// text and requirement blocks with auto IDs, coverage, 409 conflicts,
// coalesced history, comments, send for review / sign-off / lock / unlock.
describe('Requirements Stage 3 - SRS editor (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  let srsId: number;
  let ba: FixtureUser;
  let baOff: FixtureUser;
  let pm2: FixtureUser;

  const auth = (u: FixtureUser) => ({ Authorization: `Bearer ${tokenFor(u)}` });
  const http = () => request(app.getHttpServer());
  const get = (u: FixtureUser, url: string) => http().get(url).set(auth(u));
  const post = (u: FixtureUser, url: string, body: any = {}) => http().post(url).set(auth(u)).send(body);
  const patch = (u: FixtureUser, url: string, body: any) => http().patch(url).set(auth(u)).send(body);
  const put = (u: FixtureUser, url: string, body: any) => http().put(url).set(auth(u)).send(body);
  const del = (u: FixtureUser, url: string) => http().delete(url).set(auth(u));
  const editor = async (u: FixtureUser = f.users.pm) => (await get(u, `/requirements/srs/${srsId}/editor`).expect(200)).body;
  const section = (e: any, number: string) => e.sections.find((s: any) => s.number === number);
  const reqBlock = (e: any, code: string) => e.blocks.find((b: any) => b.requirement?.code === code);
  const historyRows = async (type: string, id: number) => ds.query(`SELECT action, "userId", before, after FROM srs_edit_history WHERE "entityType" = $1 AND "entityId" = $2 ORDER BY id`, [type, id]);
  const backToReview = () => ds.query(`UPDATE srs_documents SET status = 'in_review', "signedOffByUserId" = NULL, "signedOffAt" = NULL WHERE id = $1`, [srsId]);

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE team_settings, audit_logs RESTART IDENTITY CASCADE`);
    srsId = await seedRequirements(ds, f);
    ba = await addUser(ds, f, 'ba', 'ba', [f.projects.pLms]);
    baOff = await addUser(ds, f, 'baOff', 'ba', [f.projects.pB]);
    pm2 = await addUser(ds, f, 'pm2', 'program_manager', [f.projects.pLms]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('with the switch OFF the editor does not exist', async () => {
    await get(f.users.pm, `/requirements/srs/${srsId}/editor`).expect(404);
    await put(f.users.pm, '/requirements/settings', { requirementsTree: true }).expect(200);
  });

  it('shows the seeded outline with requirement blocks, coverage and per-role rights', async () => {
    const e = await editor();
    expect(e.srs).toMatchObject({ id: srsId, status: 'in_review', locked: false, reviewers: [{ id: f.users.pm.id, name: 'Name pm' }] });
    expect(e.sections.map((s: any) => [s.number, s.title, s.prefix, s.coverage.total])).toEqual([
      ['4.1', 'Formal lien', 'LN', 12],
      ['4.2', 'Historical unregistered lien', 'HL', 5],
      ['5.1', 'Litigation', 'LT', 5],
      ['5.2', 'Court collateral', 'CC', 6],
      ['6', 'Common: field flag, locks, map, documents, audit', 'CM', 8],
      ['3, 9', 'Security and access', 'NFR', 4],
    ]);
    expect(e.blocks).toHaveLength(40);
    const ln01 = reqBlock(e, 'LN-01').requirement;
    expect(ln01.coverage).toMatchObject({ state: 'not_tested', stories: 1 });
    expect(ln01.stories.map((s: any) => s.code)).toEqual(['US-01']);
    expect(e.permissions).toMatchObject({ canEdit: true, canComment: true, canSubmit: false, canSignOff: true, canUnlock: false, isReviewer: true });
    expect((await editor(ba)).permissions).toMatchObject({ canEdit: true, canComment: true, canSignOff: false, canCreateStory: true });
    expect((await editor(f.users.qaB)).permissions).toMatchObject({ canEdit: false, canComment: true, canSignOff: false, canCreateStory: false });
    expect((await editor(f.users.exec)).permissions).toMatchObject({ canEdit: false, canComment: false });
    await get(f.users.devA, `/requirements/srs/${srsId}/editor`).expect(403);
    await get(baOff, `/requirements/srs/${srsId}/editor`).expect(404);
  });

  it('text blocks: create, autosave with version, 409 with the current copy, history one row per person per 10 minutes', async () => {
    const e = await editor();
    const s41 = section(e, '4.1');
    const created = (await post(ba, `/requirements/sections/${s41.id}/blocks`, { kind: 'text', html: '<p>Intro<script>x</script></p>' }).expect(201)).body;
    expect(created).toMatchObject({ kind: 'text', html: '<p>Intro</p>', version: 1 });
    // First in the section (no afterBlockId).
    expect((await editor()).blocks.filter((b: any) => b.sectionId === s41.id)[0].id).toBe(created.id);

    const v2 = (await patch(ba, `/requirements/blocks/${created.id}`, { version: 1, html: '<p>Intro v2</p>' }).expect(200)).body;
    expect(v2.version).toBe(2);
    await patch(ba, `/requirements/blocks/${created.id}`, { version: 2, html: '<p>Intro v3</p>' }).expect(200);
    // Same person within 10 minutes: one 'updated' row.
    expect((await historyRows('block', created.id)).map((h: any) => h.action)).toEqual(['created', 'updated']);
    // Someone else, from an old version: 409 with what is there now.
    const stale = await patch(f.users.pm, `/requirements/blocks/${created.id}`, { version: 1, html: '<p>Mine</p>' }).expect(409);
    expect(stale.body).toMatchObject({ conflict: true, current: { id: created.id, html: '<p>Intro v3</p>', version: 3, updatedBy: 'Name ba' } });
    // "Keep mine" = save again on top of the current version.
    await patch(f.users.pm, `/requirements/blocks/${created.id}`, { version: 3, html: '<p>Mine</p>' }).expect(200);
    const rows = await historyRows('block', created.id);
    expect(rows.map((h: any) => [h.action, h.userId])).toEqual([
      ['created', ba.id],
      ['updated', ba.id],
      ['updated', f.users.pm.id],
    ]);
    // The history list shows the real result of each run of edits.
    const list = (await get(f.users.qaB, `/requirements/srs/${srsId}/history?type=block&entityId=${created.id}`).expect(200)).body;
    expect(list.map((h: any) => [h.action, h.user, h.before?.html ?? null, h.after?.html ?? null])).toEqual([
      ['updated', 'Name pm', '<p>Intro v3</p>', '<p>Mine</p>'],
      ['updated', 'Name ba', '<p>Intro</p>', '<p>Intro v3</p>'],
      ['created', 'Name ba', null, '<p>Intro</p>'],
    ]);
    await del(ba, `/requirements/blocks/${created.id}`).expect(200);
    expect((await editor()).blocks.some((b: any) => b.id === created.id)).toBe(false);
  });

  it('requirement blocks: auto ID from the section prefix, never reused; text + priority required; QA cannot edit', async () => {
    const e = await editor();
    const s41 = section(e, '4.1');
    const after = reqBlock(e, 'LN-12').id;
    await post(ba, `/requirements/sections/${s41.id}/blocks`, { kind: 'requirement', text: ' ', priority: 'high' }).expect(400);
    await post(ba, `/requirements/sections/${s41.id}/blocks`, { kind: 'requirement', text: 'Something' }).expect(400);
    await post(f.users.qaB, `/requirements/sections/${s41.id}/blocks`, { kind: 'requirement', text: 'Something', priority: 'low' }).expect(403);
    const ln13 = (await post(ba, `/requirements/sections/${s41.id}/blocks`, { kind: 'requirement', text: 'Lien expiry is warned 30 days ahead', priority: 'medium', afterBlockId: after }).expect(201)).body;
    expect(ln13.requirement).toMatchObject({ code: 'LN-13', priority: 'medium', coverage: { state: 'gap' } });
    const now = await editor();
    const order = now.blocks.filter((b: any) => b.sectionId === s41.id).map((b: any) => b.requirement?.code);
    expect(order.slice(-2)).toEqual(['LN-12', 'LN-13']);
    expect(now.sections[0].coverage).toMatchObject({ total: 13 });
    // Edit text + priority with the requirement's version.
    const saved = (await patch(ba, `/requirements/srs-requirements/${ln13.requirement.id}`, { version: 1, text: 'Lien expiry is warned 60 days ahead', priority: 'high' }).expect(200)).body;
    expect(saved).toMatchObject({ version: 2, text: 'Lien expiry is warned 60 days ahead', priority: 'high' });
    await patch(f.users.pm, `/requirements/srs-requirements/${ln13.requirement.id}`, { version: 1, text: 'x' }).expect(409);
    // Delete (no story linked), then the next one is LN-14.
    await del(ba, `/requirements/blocks/${ln13.id}`).expect(200);
    const ln14 = (await post(ba, `/requirements/sections/${s41.id}/blocks`, { kind: 'requirement', text: 'Second try', priority: 'low' }).expect(201)).body;
    expect(ln14.requirement.code).toBe('LN-14');
    // The tree's requirement picker sees it too.
    const picker = (await get(f.users.pm, `/requirements/srs/${srsId}/requirements`).expect(200)).body.map((r: any) => r.code);
    expect(picker).toContain('LN-14');
    expect(picker).not.toContain('LN-13');
    const audits = await ds.query(`SELECT action, details FROM audit_logs WHERE action IN ($1, $2) ORDER BY id`, [REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_CREATED, REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_DELETED]);
    expect(audits.map((a: any) => [a.action, JSON.parse(a.details).code])).toEqual([
      [REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_CREATED, 'LN-13'],
      [REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_DELETED, 'LN-13'],
      [REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_CREATED, 'LN-14'],
    ]);
  });

  it('a requirement linked to stories cannot be deleted', async () => {
    const res = await del(ba, `/requirements/blocks/${reqBlock(await editor(), 'LN-01').id}`).expect(409);
    expect(res.body.message).toMatch(/LN-01 is linked to US-01/);
  });

  it('"Create story from this requirement" (Stage 2 endpoint) shows up in coverage', async () => {
    const e = await editor();
    const ln14 = reqBlock(e, 'LN-14').requirement;
    const epic = e.epics.find((x: any) => x.code === 'E1');
    await post(ba, `/requirements/epics/${epic.id}/stories`, { title: 'Second try story', requirementIds: [ln14.id] }).expect(201);
    expect(reqBlock(await editor(), 'LN-14').requirement.coverage).toMatchObject({ state: 'not_tested', stories: 1 });
  });

  it('moving a requirement to another section keeps its ID and records the move', async () => {
    const e = await editor();
    const block = reqBlock(e, 'LN-14');
    const s42 = section(e, '4.2');
    await post(ba, `/requirements/blocks/${block.id}/move`, { sectionId: s42.id, afterBlockId: reqBlock(e, 'HL-01').id }).expect(201);
    const now = await editor();
    expect(now.blocks.filter((b: any) => b.sectionId === s42.id).map((b: any) => b.requirement.code)).toEqual(['HL-01', 'LN-14', 'HL-02', 'HL-03', 'HL-04', 'HL-05']);
    expect((await ds.query(`SELECT "sectionId" FROM srs_requirements WHERE code = 'LN-14'`))[0].sectionId).toBe(s42.id);
    expect((await historyRows('requirement', block.requirement.id)).map((h: any) => h.action)).toEqual(['created', 'moved']);
    // Back to where it was.
    await post(ba, `/requirements/blocks/${block.id}/move`, { sectionId: section(e, '4.1').id, afterBlockId: reqBlock(e, 'LN-12').id }).expect(201);
  });

  it('sections: add, rename with version, subsection outline, delete only when empty', async () => {
    const created = (await post(ba, `/requirements/srs/${srsId}/sections`, { number: '7', title: 'Master lists', prefix: 'ms' }).expect(201)).body;
    await post(ba, `/requirements/srs/${srsId}/sections`, { number: '8', title: 'Bad', prefix: 'M-S' }).expect(400);
    let e = await editor();
    expect(e.sections.map((s: any) => s.number).slice(-1)).toEqual(['7']);
    expect(section(e, '7')).toMatchObject({ prefix: 'MS', version: 1 });
    const sub = (await post(ba, `/requirements/srs/${srsId}/sections`, { number: '7.1', title: 'Lien types', parentId: created.id }).expect(201)).body;
    await post(ba, `/requirements/srs/${srsId}/sections`, { number: '7.1.1', title: 'Too deep', parentId: sub.id }).expect(400);
    await patch(ba, `/requirements/sections/${created.id}`, { version: 1, title: 'Master lists (defaults)' }).expect(200);
    await patch(f.users.pm, `/requirements/sections/${created.id}`, { version: 1, title: 'Old' }).expect(409);
    // A requirement needs a prefix on its section.
    await post(ba, `/requirements/sections/${sub.id}/blocks`, { kind: 'requirement', text: 'x', priority: 'low' }).expect(400);
    // Move 7 (with 7.1) to the top.
    e = await editor();
    const others = e.sections.filter((s: any) => s.id !== created.id && s.id !== sub.id).map((s: any) => ({ id: s.id, parentId: null }));
    await put(ba, `/requirements/srs/${srsId}/outline`, { sections: [{ id: created.id, parentId: null }, { id: sub.id, parentId: created.id }, ...others] }).expect(200);
    await put(ba, `/requirements/srs/${srsId}/outline`, { sections: [{ id: sub.id, parentId: created.id }, { id: created.id, parentId: null }, ...others] }).expect(400);
    e = await editor();
    expect(e.sections.slice(0, 3).map((s: any) => [s.number, s.parentId])).toEqual([
      ['7', null],
      ['7.1', created.id],
      ['4.1', null],
    ]);
    // A section with content or subsections stays.
    await del(ba, `/requirements/sections/${section(e, '4.1').id}`).expect(409);
    await del(ba, `/requirements/sections/${created.id}`).expect(409);
    await del(ba, `/requirements/sections/${sub.id}`).expect(200);
    await del(ba, `/requirements/sections/${created.id}`).expect(200);
    expect((await editor()).sections).toHaveLength(6);
  });

  it('comments: QA and BA comment, Executive cannot; only threads resolve; sign-off waits for open threads', async () => {
    const e = await editor();
    const ln02 = reqBlock(e, 'LN-02').requirement;
    await post(f.users.exec, `/requirements/srs/${srsId}/comments`, { body: 'Hi' }).expect(403);
    await post(f.users.qaB, `/requirements/srs/${srsId}/comments`, { body: '   ' }).expect(400);
    const thread = (await post(f.users.qaB, `/requirements/srs/${srsId}/comments`, { body: 'How is ownership verified?', requirementId: ln02.id }).expect(201)).body;
    const reply = (await post(ba, `/requirements/srs/${srsId}/comments`, { body: 'Against the title deed register', parentId: thread.id }).expect(201)).body;
    await put(ba, `/requirements/comments/${reply.id}/resolved`, { resolved: true }).expect(400);
    const now = await editor(f.users.exec);
    expect(now.openThreads).toBe(1);
    expect(now.comments[0]).toMatchObject({ requirementId: ln02.id, author: 'Name qaB', resolved: false, replies: [{ author: 'Name ba', body: 'Against the title deed register' }] });

    await post(ba, `/requirements/srs/${srsId}/sign-off`).expect(403);
    const blocked = await post(f.users.pm, `/requirements/srs/${srsId}/sign-off`).expect(409);
    expect(blocked.body.message).toMatch(/1 comment thread is still open/);
    await put(f.users.qaB, `/requirements/comments/${thread.id}/resolved`, { resolved: true }).expect(200);
    expect((await editor()).comments[0]).toMatchObject({ resolved: true, resolvedBy: 'Name qaB' });
  });

  it('sign-off locks the text; comments still work; unlock = PM/Admin with a reason, back to Draft', async () => {
    // A PM who is not the named reviewer can sign off too.
    await post(pm2, `/requirements/srs/${srsId}/sign-off`).expect(201);
    const e = await editor(ba);
    expect(e.srs).toMatchObject({ status: 'signed_off', locked: true, signedOffBy: 'Name pm2' });
    expect(e.permissions).toMatchObject({ canEdit: false, canSubmit: false });
    expect((await editor(f.users.pm)).permissions.canUnlock).toBe(true);

    const s41 = section(e, '4.1');
    const ln01 = reqBlock(e, 'LN-01');
    const locked = await post(ba, `/requirements/sections/${s41.id}/blocks`, { kind: 'text', html: '<p>x</p>' }).expect(409);
    expect(locked.body.message).toMatch(/signed off and locked/);
    await patch(ba, `/requirements/srs-requirements/${ln01.requirement.id}`, { version: ln01.requirement.version, text: 'Changed' }).expect(409);
    await patch(f.users.admin, `/requirements/sections/${s41.id}`, { version: s41.version, title: 'Changed' }).expect(409);
    await del(f.users.admin, `/requirements/blocks/${ln01.id}`).expect(409);
    await post(f.users.admin, `/requirements/srs/${srsId}/sections`, { number: '9', title: 'x' }).expect(409);
    await put(ba, `/requirements/srs/${srsId}/outline`, { sections: e.sections.map((s: any) => ({ id: s.id, parentId: null })) }).expect(409);
    await post(f.users.qaB, `/requirements/srs/${srsId}/comments`, { body: 'Signed copy looks right' }).expect(201);

    await post(ba, `/requirements/srs/${srsId}/unlock`, { reason: 'Client asked for a change' }).expect(403);
    await post(f.users.qaB, `/requirements/srs/${srsId}/unlock`, { reason: 'Client asked for a change' }).expect(403);
    await post(f.users.pm, `/requirements/srs/${srsId}/unlock`, { reason: 'too short' }).expect(400);
    await post(f.users.pm, `/requirements/srs/${srsId}/unlock`, { reason: 'Client asked to change LN-06 wording' }).expect(201);
    const after = await editor(ba);
    expect(after.srs).toMatchObject({ status: 'draft', locked: false, signedOffBy: null });
    expect(after.permissions).toMatchObject({ canEdit: true, canSubmit: true });
    const audits = await ds.query(`SELECT action, "userId", details FROM audit_logs WHERE action IN ($1, $2) ORDER BY id`, [REQUIREMENTS_EDITOR_AUDIT.SRS_SIGNED_OFF, REQUIREMENTS_EDITOR_AUDIT.SRS_UNLOCKED]);
    expect(audits.map((a: any) => [a.action, a.userId, JSON.parse(a.details).reason ?? null])).toEqual([
      [REQUIREMENTS_EDITOR_AUDIT.SRS_SIGNED_OFF, pm2.id, null],
      [REQUIREMENTS_EDITOR_AUDIT.SRS_UNLOCKED, f.users.pm.id, 'Client asked to change LN-06 wording'],
    ]);
    const unlockRow = (await get(f.users.pm, `/requirements/srs/${srsId}/history?type=srs`).expect(200)).body.find((h: any) => h.action === 'unlocked');
    expect(unlockRow).toMatchObject({ user: 'Name pm', reason: 'Client asked to change LN-06 wording', before: { status: 'signed_off' }, after: { status: 'draft' } });

    // Send for review again (BA); only from Draft.
    await post(f.users.qaB, `/requirements/srs/${srsId}/submit`).expect(403);
    await post(ba, `/requirements/srs/${srsId}/submit`).expect(201);
    await post(ba, `/requirements/srs/${srsId}/submit`).expect(409);
    expect((await editor()).srs).toMatchObject({ status: 'in_review', submittedBy: 'Name ba' });
  });

  it('once the client has signed off, the SRS stays locked: no unlock', async () => {
    await ds.query(
      `UPDATE srs_documents SET status = 'client_signed_off', "clientName" = 'Client', "clientSignedOn" = '2026-11-25', "clientFileKey" = 'k', "clientFileName" = 'signed.pdf',
              "clientFileMime" = 'application/pdf', "clientFileSize" = 10, "clientSignedByUserId" = $2, "clientSignedAt" = now() WHERE id = $1`,
      [srsId, f.users.pm.id],
    );
    const e = await editor();
    expect(e.permissions).toMatchObject({ canEdit: false, canUnlock: false, unlockNeedsNewVersion: true });
    const res = await post(f.users.pm, `/requirements/srs/${srsId}/unlock`, { reason: 'Client asked for a change' }).expect(409);
    expect(res.body.message).toMatch(/client has signed off/);
    const edit = await post(ba, `/requirements/sections/${section(e, '4.1').id}/blocks`, { kind: 'text', html: '<p>x</p>' }).expect(409);
    expect(edit.body.message).toMatch(/new version/);
    await backToReview();
  });

  it('edit history is readable by viewers, newest first, with the seeded row last', async () => {
    const all = (await get(f.users.exec, `/requirements/srs/${srsId}/history`).expect(200)).body;
    expect(all[all.length - 1]).toMatchObject({ entityType: 'srs', action: 'seeded', user: 'Set up' });
    await get(f.users.pm, `/requirements/srs/${srsId}/history?type=nonsense`).expect(400);
    await get(f.users.devA, `/requirements/srs/${srsId}/history`).expect(403);
    // Append-only.
    await expect(ds.query(`DELETE FROM srs_edit_history`)).rejects.toThrow(/append-only/);
  });
});
