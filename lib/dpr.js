import { spawn } from 'node:child_process';
import { courseById } from './catalog.js';

const readableError = 'This PDF could not be read. Export a fresh, text-based DPR and try again.';
const earnedGrades = new Set(['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-']);
const reviewGrades = new Set(['CR', 'P', 'S', 'TR', 'T', 'D+', 'D', 'D-']);
const codePattern = /^\s*(?:[✓*]+\s*)?(?:(?:(?:FA|SP|SU|WI|FALL|SPRING|SUMMER|WINTER)\s*['’]?(?:\d{4}|\d{2})|\d{2}(?:FA|SP|SU|WI))\s+)?([A-Z]{2,7})\s*[- ]?\s*(\d{3}[A-Z]{0,2})\b([\s\S]*)$/;
const gradePattern = /(?:^|\s)(\d{1,2}(?:\.\d{1,3})?)\s+(A[+-]?|B[+-]?|C[+-]?|D[+-]?|F|CR|NC|P|S|TR|T|IP|W|WU|I|RP|AU)(?=\s|$)/;
const pendingPattern = /\b(?:IN[ -]PROGRESS|WITHDRAWN|PLANNED|REPEATED|NO CREDIT|NOT EARNED)\b/;

export function parseDprText(text) {
  const matched = new Map();
  const otherCourses = new Set();
  const inProgress = new Map();
  let rows = 0;
  for (const line of text.replaceAll('\u00a0', ' ').replace(/[−–]/g, '-').toUpperCase().split(/\r?\n|\f/)) {
    const row = codePattern.exec(line);
    if (!row) continue;
    const [, subject, number, rest] = row;
    const outcome = gradePattern.exec(rest);
    if (!outcome) continue;
    rows++;
    const [, units, grade] = outcome;
    if (Number(units) <= 0) continue;
    const course = `${subject} ${number}`;
    if (grade === 'IP' && courseById.has(course)) {
      const term = /\b(\d{2}(?:FA|SP|SU|WI))\b/.exec(line)?.[1] ?? null;
      if (!inProgress.has(course)) inProgress.set(course, { course, term });
      continue;
    }
    if (pendingPattern.test(rest)) continue;
    const confirmed = earnedGrades.has(grade);
    if (!confirmed && !reviewGrades.has(grade)) continue;
    if (!courseById.has(course)) {
      otherCourses.add(course);
      continue;
    }
    if (matched.get(course)?.suggested) continue;
    matched.set(course, { course, grade, suggested: confirmed });
  }
  return { matches: [...matched.values()], inProgress: [...inProgress.values()].filter(entry => !matched.get(entry.course)?.suggested), otherCourses: otherCourses.size, rows };
}

export function extractPdf(pdf) {
  return new Promise((resolve, reject) => {
    const child = spawn('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const output = [];
    let size = 0;
    const timeout = setTimeout(() => child.kill('SIGKILL'), 8000);
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) child.kill('SIGKILL');
      else output.push(chunk);
    });
    child.stdin.on('error', () => {});
    child.once('error', error => {
      clearTimeout(timeout);
      reject(Object.assign(new Error(error.code === 'ENOENT' ? 'PDF import requires Poppler pdftotext.' : readableError), { status: 503 }));
    });
    child.once('close', code => {
      clearTimeout(timeout);
      const text = Buffer.concat(output).toString('utf8');
      if (code !== 0 || !text.trim()) reject(Object.assign(new Error(readableError), { status: 422 }));
      else resolve(text);
    });
    child.stdin.end(pdf);
  });
}
