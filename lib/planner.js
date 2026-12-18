import { catalog, courseById } from './catalog.js';

export const emptyState = { completed: [], planned: {}, requirements: [], target: 15 };

export function analyze(state) {
  const completed = new Set(state.completed);
  const previouslyPlanned = new Set(completed);
  const courses = catalog.courses.map(course => {
    const term = state.planned[course.id];
    const missing = course.prerequisites.filter(id => !completed.has(id));
    const corequisite = course.corequisite;
    return { ...course, completed: completed.has(course.id), termPlanned: term ?? null, missing,
      needsCorequisite: corequisite && !completed.has(corequisite), planIssues: [] };
  });
  const pending = courses.filter(course => !course.completed);
  for (let term = 1; term <= 8; term++) {
    const scheduled = pending.filter(course => course.termPlanned === term);
    const concurrent = new Set(scheduled.map(course => course.id));
    const valid = new Set(concurrent);
    let changed;
    do {
      changed = false;
      for (const course of scheduled) {
        if (!valid.has(course.id)) continue;
        const gaps = course.prerequisites.filter(id => !previouslyPlanned.has(id));
        if (course.corequisite && !previouslyPlanned.has(course.corequisite) && !valid.has(course.corequisite)) {
          gaps.push(`${course.corequisite} (same term or earlier)`);
        }
        if (gaps.length) {
          course.planIssues = gaps;
          valid.delete(course.id);
          changed = true;
        }
      }
    } while (changed);
    for (const id of valid) previouslyPlanned.add(id);
  }

  const scheduledTerms = pending.map(course => course.termPlanned).filter(Boolean);
  const nextTerm = scheduledTerms.length ? Math.min(...scheduledTerms) : pending[0]?.term ?? 8;
  const selected = new Set();
  let units = 0;
  const candidates = pending.filter(course => !course.missing.length && (!course.termPlanned || course.termPlanned === nextTerm));
  candidates.sort((a, b) => Number(Boolean(b.termPlanned)) - Number(Boolean(a.termPlanned)) || a.term - b.term);
  for (const course of candidates) {
    if (selected.has(course.id)) continue;
    const group = [course];
    if (course.needsCorequisite) {
      const partner = candidates.find(candidate => candidate.id === course.corequisite);
      if (!partner || !courseById.has(partner.id)) continue;
      if (!selected.has(partner.id)) group.push(partner);
    }
    const cost = group.reduce((sum, entry) => sum + entry.units, 0);
    if (units + cost > state.target) continue;
    units += cost;
    for (const entry of group) selected.add(entry.id);
  }
  return {
    courses,
    nextTerm,
    recommendations: courses.filter(course => selected.has(course.id)).map(course => course.id),
    recommendedUnits: units,
    remainingRequirements: catalog.requirements.filter(area => !state.requirements.includes(area.id)),
  };
}
