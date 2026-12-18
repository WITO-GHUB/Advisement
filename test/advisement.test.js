import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { analyze, emptyState } from '../lib/planner.js';
import { parseDprText } from '../lib/dpr.js';
import { createApp } from '../server.js';

const rows = [
  '25FA COMP 110                    3.0 B   SYNTHETIC LECTURE',
  '25FA COMP 110L                   1.0 A   SYNTHETIC LAB',
  '25FA COMP 110                    3.0 B   DUPLICATED',
  '26SP COMP 182                    3.0 IP  SYNTHETIC CURRENT COURSE',
  '26SP COMP 122                    0.0 F   SYNTHETIC FAILED COURSE',
  '26SP MATH 150A                   5.0 CR  SYNTHETIC CREDIT',
  '26SP ENGL 101                    3.0 A   SYNTHETIC OUTSIDE CATALOG',
  'Select from COMP 482, MATH 482',
];

function syntheticPdf() {
  const content = 'BT /F1 9 Tf 50 750 Td 14 TL\n' + rows.map(row => `(${row}) Tj T*\n`).join('') + 'ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) file += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return new Blob([file + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`], { type: 'application/pdf' });
}

test('DPR parsing deduplicates credit and keeps in-progress and review grades separate', () => {
  const result = parseDprText(rows.join('\n'));
  assert.deepEqual(result.matches, [
    { course: 'COMP 110', grade: 'B', suggested: true },
    { course: 'COMP 110L', grade: 'A', suggested: true },
    { course: 'MATH 150A', grade: 'CR', suggested: false },
  ]);
  assert.deepEqual(result.inProgress, [{ course: 'COMP 182', term: '26SP' }]);
  assert.equal(result.otherCourses, 1);
});

test('recommendations bundle corequisites, avoid incomplete prerequisites, and respect the unit target', () => {
  const starter = analyze(emptyState);
  assert.equal(starter.nextTerm, 1);
  assert.deepEqual(starter.recommendations, ['MATH 150A', 'COMP 110', 'COMP 110L']);
  assert.deepEqual(starter.suggestedAreas, ['1A', '3A']);
  assert.equal(starter.recommendedUnits, 15);
  const lowUnits = analyze({ ...emptyState, target: 3 });
  assert.ok(!lowUnits.recommendations.includes('COMP 110'));
  assert.ok(!lowUnits.recommendations.includes('COMP 110L'));
  const current = analyze({ ...emptyState, inProgress: ['COMP 110', 'COMP 110L'] });
  assert.ok(!current.recommendations.some(id => id === 'COMP 110' || id === 'COMP 110L'));
  assert.deepEqual(current.courses.find(course => course.id === 'COMP 122').projectedMissing, []);
});

test('planned prerequisites must precede their dependent course and invalid courses cannot unlock a later term', () => {
  const plan = analyze({ ...emptyState, planned: { 'COMP 110': 1, 'COMP 110L': 1, 'COMP 182': 1, 'COMP 182L': 1, 'COMP 282': 2 } });
  assert.deepEqual(plan.courses.find(course => course.id === 'COMP 110').planIssues, []);
  assert.ok(plan.courses.find(course => course.id === 'COMP 182').planIssues.includes('@intro'));
  assert.ok(plan.courses.find(course => course.id === 'COMP 282').planIssues.includes('COMP 182'));
});

test('GE linkage follows recorded credit and one shared geology option cannot satisfy both science choices', () => {
  const plan = analyze({ ...emptyState, completed: ['MATH 150A', 'GEOL 110', 'GEOL 112'] });
  assert.ok(plan.requirements.find(area => area.id === '2').done);
  assert.ok(plan.choicesDone.includes('life'));
  assert.ok(!plan.choicesDone.includes('physical'));
  const withPhysical = analyze({ ...emptyState, completed: ['GEOL 110', 'GEOL 112', 'GEOL 101', 'GEOL 102'] });
  assert.ok(withPhysical.choicesDone.includes('life') && withPhysical.choicesDone.includes('physical'));
});

test('HTTP upload returns a review without modifying the plan; confirmed credit persists by browser key', async context => {
  const db = new DatabaseSync(':memory:');
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${'a'.repeat(32)}` };
  const form = new FormData();
  form.set('pdf', syntheticPdf(), 'synthetic.pdf');
  const response = await fetch(`${base}/api/dpr`, { method: 'POST', headers, body: form });
  assert.equal(response.status, 200, await response.clone().text());
  const parsed = await response.json();
  assert.equal(parsed.matches.filter(row => row.suggested).length, 2);
  const read = async (token = headers) => (await fetch(`${base}/api/plan`, { headers: token })).json();
  assert.deepEqual((await read()).state.completed, []);
  const state = { ...emptyState, completed: parsed.matches.filter(row => row.suggested).map(row => row.course) };
  const saved = await fetch(`${base}/api/plan`, { method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
  assert.equal(saved.status, 200);
  assert.deepEqual((await read()).state.completed, ['COMP 110', 'COMP 110L']);
  assert.deepEqual((await read({ Authorization: `Bearer ${'b'.repeat(32)}` })).state.completed, []);
  const invalid = new FormData();
  invalid.set('pdf', new Blob(['%PDF-1.4\n']), 'invalid.pdf');
  assert.equal((await fetch(`${base}/api/dpr`, { method: 'POST', headers, body: invalid })).status, 422);
});
