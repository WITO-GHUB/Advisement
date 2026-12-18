import { catalog, choices, courseById } from './catalog.js';

export const emptyState = {
  completed: [], inProgress: [], planned: {}, requirements: [], target: 15, electiveCredit: 0,
};

function satisfiedOptions(choice, credits) {
  return choices[choice].options.filter(option => option.every(id => credits.has(id)));
}

function hasCredit(credits, id) {
  if (!id.startsWith('@')) return credits.has(id);
  const choice = id.slice(1);
  const options = satisfiedOptions(choice, credits);
  if (choice !== 'physical') return options.length > 0;
  const life = satisfiedOptions('life', credits);
  return options.some(option => option[0] !== 'GEOL 110' || life.some(entry => entry[0] !== 'GEOL 110')) ||
    (options.length > 0 && life.length === 0);
}

function electiveUnits(credits) {
  return catalog.courses.filter(course => course.group === 'elective' && credits.has(course.id) &&
    (!course.corequisite || credits.has(course.corequisite))).reduce((total, course) => total + course.units, 0);
}

function eligibleGroup(ids, byId, term) {
  const available = ids.map(id => byId.get(id));
  return available.every(course => course && !course.projectedMissing.length && course.units !== null &&
    (!course.termPlanned || course.termPlanned === term));
}

export function analyze(state) {
  const completed = new Set(state.completed);
  const projected = new Set([...completed, ...state.inProgress]);
  const previouslyPlanned = new Set(projected);
  const courses = catalog.courses.map(course => ({
    ...course,
    completed: completed.has(course.id),
    inProgress: state.inProgress.includes(course.id),
    termPlanned: state.planned[course.id] ?? null,
    missing: course.prerequisites.filter(id => !hasCredit(completed, id)),
    projectedMissing: course.prerequisites.filter(id => !hasCredit(projected, id)),
    planIssues: [],
  }));
  const pending = courses.filter(course => !projected.has(course.id));
  const byId = new Map(pending.map(course => [course.id, course]));
  for (let term = 1; term <= 8; term++) {
    const scheduled = pending.filter(course => course.termPlanned === term);
    const valid = new Set(scheduled.map(course => course.id));
    let changed;
    do {
      changed = false;
      for (const course of scheduled) {
        if (!valid.has(course.id)) continue;
        const gaps = course.prerequisites.filter(id => !hasCredit(previouslyPlanned, id));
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
  const requirements = catalog.requirements.map(area => ({
    ...area,
    done: state.requirements.includes(area.id) || Boolean(area.linked.length && area.linked.every(id => hasCredit(completed, id))),
  }));
  const openChoices = Object.keys(choices).filter(id => !hasCredit(projected, `@${id}`));
  const electiveRemaining = Math.max(0, catalog.electiveUnits - electiveUnits(projected) - state.electiveCredit);
  const groups = pending.filter(course => !course.group || (course.group === 'elective' && electiveRemaining))
    .map(course => ({ ids: [course.id, course.corequisite].filter(id => id && !projected.has(id)), term: course.term }))
    .filter(group => group.ids.length);
  for (const choice of openChoices) {
    let options = choices[choice].options;
    if (choice === 'physical' && hasCredit(projected, '@life') &&
        satisfiedOptions('life', projected).every(option => option[0] === 'GEOL 110')) {
      options = options.filter(option => option[0] !== 'GEOL 110');
    }
    if (choice === 'life' && hasCredit(projected, '@physical')) {
      options = options.filter(option => option[0] !== 'GEOL 110');
    }
    for (const option of options) {
      const ids = option.filter(id => !projected.has(id));
      if (ids.length) groups.push({ ids, term: Math.min(...option.map(id => courseById.get(id).term)), choice });
    }
  }

  const scheduledTerms = pending.map(course => course.termPlanned).filter(Boolean);
  const requiredTerms = groups.filter(group => courseById.get(group.ids[0]).group !== 'elective').map(group => group.term);
  const areaTerms = requirements.filter(area => !area.done && !area.linked.length && area.term != null).map(area => area.term);
  const nextTerm = scheduledTerms.length ? Math.min(...scheduledTerms) : Math.min(8, ...requiredTerms, ...areaTerms);
  groups.sort((a, b) => {
    function priority(group) {
      if (group.ids.some(id => byId.get(id)?.termPlanned === nextTerm)) return 0;
      return group.ids.some(id => byId.get(id)?.group === 'elective') ? 2 : 1;
    }
    return priority(a) - priority(b) || a.term - b.term;
  });
  const selected = new Set();
  const selectedChoices = new Set();
  const suggestedAreas = [];
  let units = 0;
  let electiveBudget = electiveRemaining;

  function addGroup(group) {
    if (selectedChoices.has(group.choice) || !eligibleGroup(group.ids, byId, nextTerm)) return;
    if (group.choice === 'physical' && selectedChoices.has('life') && group.ids.some(id => id === 'GEOL 110' || id === 'GEOL 112') &&
        selected.has('GEOL 110')) return;
    const newIds = group.ids.filter(id => !selected.has(id));
    const cost = newIds.reduce((sum, id) => sum + byId.get(id).units, 0);
    const elective = byId.get(group.ids[0]).group === 'elective';
    if (!cost || units + cost > state.target || (elective && electiveBudget <= 0)) return;
    for (const id of newIds) selected.add(id);
    if (group.choice) selectedChoices.add(group.choice);
    units += cost;
    if (elective) electiveBudget -= cost;
  }

  for (const group of groups.filter(group => group.term <= nextTerm || group.ids.some(id => byId.get(id)?.termPlanned === nextTerm))) addGroup(group);
  for (const area of requirements) {
    if (area.done || area.linked.length || !area.units || area.term > nextTerm || units + area.units > state.target) continue;
    suggestedAreas.push(area.id);
    units += area.units;
  }
  for (const group of groups) addGroup(group);
  return {
    courses, requirements, nextTerm,
    recommendations: [...selected], suggestedAreas, recommendedUnits: units,
    electiveCompleted: electiveUnits(completed) + state.electiveCredit,
    choicesDone: Object.keys(choices).filter(id => hasCredit(completed, `@${id}`)),
    coreDone: courses.filter(course => !course.group && course.completed).length,
    coreTotal: courses.filter(course => !course.group).length,
  };
}
