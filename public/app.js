const view = document.querySelector('#view');
const message = document.querySelector('#message');
const tabs = new Set(['overview', 'roadmap', 'courses', 'ge', 'import']);
const keyName = 'csun-advisement-plan-key';
let key;
let catalog;
let plan;
let importResult;
let busy = false;
let filter = { query: '', status: 'all' };

function el(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'class') element.className = value;
    else if (name in element && typeof value !== 'object') element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined));
  return element;
}

const heading = (title, description) => el('header', { class: 'page-heading' }, el('h1', {}, title), el('p', {}, description));
const link = (href, label, kind = 'secondary') => el('a', { href, class: `button ${kind}` }, label);
const label = (text, type) => el('span', { class: `pill ${type}` }, text);
const units = value => value == null ? 'Check catalog' : `${value} ${value === 1 ? 'unit' : 'units'}`;
const requirementName = id => id.startsWith('@') ? catalog.choices[id.slice(1)].title : id;
const active = () => tabs.has(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
const course = id => plan.analysis.courses.find(entry => entry.id === id);

function status(text, isError = false) {
  message.textContent = text;
  message.classList.toggle('error', isError);
}

async function api(path, options = {}) {
  const response = await fetch(`/api/${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${key}`, ...options.headers },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function save(update, success = 'Plan saved.') {
  if (busy) return false;
  const next = structuredClone(plan.state);
  update(next);
  busy = true;
  view.setAttribute('aria-busy', 'true');
  try {
    plan = await api('plan', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
    status(success);
    return true;
  } catch (error) {
    status(error.message, true);
    return false;
  } finally {
    busy = false;
    view.removeAttribute('aria-busy');
    render();
  }
}

function stat(title, value, context) {
  return el('article', { class: 'stat' }, el('h2', {}, title), el('strong', {}, value), el('p', {}, context));
}

function overview() {
  const { analysis, state } = plan;
  const geDone = analysis.requirements.filter(area => area.done).length;
  const suggestions = analysis.recommendations.map(id => {
    const item = course(id);
    return el('li', {},
      el('div', {}, el('strong', {}, id), el('span', { class: 'course-title' }, item.title)),
      el('span', { class: 'muted' }, units(item.units)));
  });
  for (const id of analysis.suggestedAreas) {
    const area = analysis.requirements.find(entry => entry.id === id);
    suggestions.push(el('li', {}, el('div', {}, el('strong', {}, `GE ${id}`),
      el('span', { class: 'course-title' }, area.title)), el('span', { class: 'muted' }, units(area.units))));
  }
  const target = el('input', { id: 'target', type: 'number', min: 1, max: 21, value: state.target, required: true });
  return [
    el('div', { class: 'hero' },
      el('div', { class: 'hero-copy' }, el('p', { class: 'eyebrow' }, 'CALIFORNIA STATE UNIVERSITY, NORTHRIDGE'),
        el('h1', {}, 'Computer Science BS'),
        el('p', {}, 'Build your semester plan, check prerequisites, and track your path to graduation.'),
        link('#import', 'Import your DPR', 'light'), link('#roadmap', 'View roadmap', 'ghost')),
      el('div', { class: 'hero-units' }, el('strong', {}, catalog.degreeUnits), el('span', {}, 'degree units'))),
    el('section', { class: 'stats', 'aria-label': 'Degree progress' },
      stat('Major core', `${analysis.coreDone} / ${analysis.coreTotal}`, `${analysis.choicesDone.length} of 4 course choice requirements met`),
      stat('General education', `${geDone} / ${analysis.requirements.length}`, 'GE and campus requirements tracked'),
      stat('Senior electives', `${analysis.electiveCompleted} / ${catalog.electiveUnits}`, 'Approved elective units recorded')),
    el('section', { class: 'panel' },
      el('div', { class: 'panel-head' }, el('div', {}, el('h2', {}, 'Next semester'),
        el('p', {}, `Roadmap term ${analysis.nextTerm} · ${units(analysis.recommendedUnits)} suggested`)),
      el('form', { class: 'target', onsubmit: event => {
        event.preventDefault();
        save(state => { state.target = target.valueAsNumber; });
      } }, el('label', { htmlFor: 'target' }, 'Unit target'), target, el('button', { class: 'button secondary', type: 'submit' }, 'Update'))),
      state.inProgress.length ? el('p', { class: 'callout' }, 'Suggestions assume your marked in-progress courses are completed successfully.') : null,
      suggestions.length ? el('ul', { class: 'suggestions' }, suggestions) : el('p', { class: 'empty' }, 'No eligible suggestions fit this unit target. Check your courses and prerequisite status.'),
      el('div', { class: 'panel-actions' },
        el('button', { class: 'button primary', disabled: !analysis.recommendations.length, onclick: () => save(state => {
          for (const id of analysis.recommendations) state.planned[id] = analysis.nextTerm;
        }, `Suggested courses saved to term ${analysis.nextTerm}.`) }, 'Add courses to term'),
        link('#ge', 'Review GE areas'))),
    el('p', { class: 'notice' }, catalog.notice),
  ];
}

function roadmap() {
  const analysis = plan.analysis;
  return [
    heading('Degree roadmap', 'The CSUN eight-semester sequence and your planned courses. Edit a course to move it between terms.'),
    el('p', { class: 'notice' }, 'One course taken for the degree must carry an Ethnic Studies designation.'),
    el('div', { class: 'term-grid' }, catalog.semesterUnits.map((total, index) => {
      const term = index + 1;
      const core = analysis.courses.filter(entry => !entry.group && entry.term === term);
      const choiceIds = ({ 1: ['intro'], 3: ['life'], 4: ['physical'], 7: ['algorithms'] })[term] ?? [];
      const areas = analysis.requirements.filter(area => area.term === term && !area.linked.length);
      const planned = analysis.courses.filter(entry => entry.termPlanned === term);
      const plannedUnits = planned.reduce((sum, entry) => sum + (entry.units ?? 0), 0);
      return el('section', { class: 'panel term' },
        el('div', { class: 'term-head' }, el('div', {}, el('span', { class: 'muted' }, `YEAR ${Math.ceil(term / 2)}`),
          el('h2', {}, `Semester ${term}`)), label(`${total} roadmap units`, 'neutral')),
        el('ul', { class: 'roadmap-list' }, [
          ...core.map(entry => el('li', {}, el('a', { href: '#courses', onclick: () => { filter = { query: entry.id, status: 'all' }; } }, entry.id),
            el('span', {}, entry.title), entry.completed ? label('Complete', 'good') : null)),
          ...choiceIds.map(id => el('li', {}, el('strong', {}, catalog.choices[id].title),
            analysis.choicesDone.includes(id) ? label('Complete', 'good') : el('small', {}, catalog.choices[id].options.map(option => option.join(' + ')).join(' or ')))),
          ...areas.map(area => el('li', {}, el('a', { href: '#ge' }, area.title), area.done ? label('Complete', 'good') : null)),
          catalog.electiveRoadmap[term] ? el('li', {}, el('strong', {}, 'CS senior electives'), el('span', {}, units(catalog.electiveRoadmap[term]))) : null,
        ]),
        el('div', { class: 'term-plan' }, el('h3', {}, `Your plan · ${units(plannedUnits)}${planned.some(entry => entry.units === null) ? ' + unverified units' : ''}`),
          planned.length ? el('ul', {}, planned.map(entry => el('li', {}, entry.id,
            entry.planIssues.length ? el('small', { class: 'issue' }, ` Needs ${entry.planIssues.map(requirementName).join(', ')}`) : null))) : el('p', { class: 'muted' }, 'No courses added.')));
    })),
  ];
}

function courseCard(entry) {
  const kind = entry.completed ? ['Complete', 'good'] : entry.inProgress ? ['In progress', 'neutral'] :
    entry.missing.length ? ['Prerequisites needed', 'warn'] : ['Eligible in planner', 'good'];
  const progression = el('select', {
    'aria-label': `Status for ${entry.id}`,
    onchange: event => save(state => {
      state.completed = state.completed.filter(id => id !== entry.id);
      state.inProgress = state.inProgress.filter(id => id !== entry.id);
      if (event.target.value === 'complete') state.completed.push(entry.id);
      if (event.target.value === 'current') state.inProgress.push(entry.id);
    }),
  }, el('option', { value: '', selected: !entry.completed && !entry.inProgress }, 'Not completed'),
  el('option', { value: 'current', selected: entry.inProgress }, 'In progress'),
  el('option', { value: 'complete', selected: entry.completed }, 'Completed'));
  const term = el('select', {
    'aria-label': `Plan term for ${entry.id}`, disabled: entry.completed || entry.inProgress,
    onchange: event => save(state => {
      if (event.target.value) state.planned[entry.id] = Number(event.target.value);
      else delete state.planned[entry.id];
    }),
  }, el('option', { value: '' }, 'Choose term'), Array.from({ length: 8 }, (_, index) =>
    el('option', { value: index + 1, selected: entry.termPlanned === index + 1 }, `Semester ${index + 1}`)));
  return el('article', { class: 'panel course-card' },
    el('div', { class: 'course-header' }, el('div', {}, el('h2', {}, entry.id), el('p', {}, entry.title)), label(...kind)),
    el('p', { class: 'muted' }, `${units(entry.units)} · ${entry.group === 'elective' ? 'Senior elective example' : `Roadmap term ${entry.term}`}`),
    entry.prerequisites.length ? el('p', {}, 'Prerequisites ', entry.prerequisites.map(id =>
      el('span', { class: `prereq ${entry.missing.includes(id) ? 'warn' : 'good'}` },
        `${requirementName(id)} · ${entry.missing.includes(id) ? 'needed' : 'met'}`))) :
      el('p', { class: 'muted' }, 'Check catalog for entry or placement requirements.'),
    entry.corequisite ? el('p', { class: 'muted' }, `Corequisite ${entry.corequisite}`) : null,
    entry.planIssues.length ? el('p', { class: 'issue' }, `Planned term needs ${entry.planIssues.map(requirementName).join(', ')}.`) : null,
    el('div', { class: 'course-actions' }, progression, term));
}

function courses() {
  const list = el('div', { class: 'course-grid', id: 'course-results' });
  function results() {
    const query = filter.query.trim().toLowerCase();
    const matched = plan.analysis.courses.filter(entry => {
      const status = entry.completed ? 'complete' : entry.inProgress ? 'current' : entry.missing.length ? 'blocked' : 'eligible';
      return (filter.status === 'all' || filter.status === status) && `${entry.id} ${entry.title}`.toLowerCase().includes(query);
    });
    list.replaceChildren(...(matched.length ? matched.map(courseCard) : [el('p', { class: 'empty' }, 'No courses match.')]));
  }
  const search = el('input', { type: 'search', placeholder: 'Search for a course', value: filter.query,
    'aria-label': 'Search courses', oninput: event => { filter.query = event.target.value; results(); } });
  const states = { all: 'All courses', complete: 'Completed', current: 'In progress', eligible: 'Eligible in planner', blocked: 'Prerequisites needed' };
  const select = el('select', { 'aria-label': 'Filter by status', onchange: event => { filter.status = event.target.value; results(); } },
    Object.entries(states).map(([value, name]) => el('option', { value, selected: filter.status === value }, name)));
  results();
  return [
    heading('Courses & prerequisites', 'Record completions, review prerequisites, and schedule courses by semester.'),
    el('div', { class: 'filters' }, search, select), list,
    el('p', { class: 'notice' }, catalog.notice),
  ];
}

function ge() {
  const credit = el('input', { type: 'number', min: 0, max: catalog.electiveUnits, required: true, value: plan.state.electiveCredit });
  return [
    heading('General education', 'Track GE and campus requirements from the 2026 roadmap. Confirm electives, substitutes, and waivers against your own DPR.'),
    el('section', { class: 'panel ge-panel' }, plan.analysis.requirements.map(area => {
      const manual = plan.state.requirements.includes(area.id);
      const automatic = area.done && !manual;
      const checkbox = el('input', { type: 'checkbox', checked: area.done, disabled: automatic, onchange: event => save(state => {
        state.requirements = state.requirements.filter(id => id !== area.id);
        if (event.target.checked) state.requirements.push(area.id);
      }) });
      return el('label', { class: 'ge-row' }, checkbox, el('span', { class: 'ge-code' }, area.id),
        el('span', {}, el('strong', {}, area.title), area.linked.length ? el('small', {}, area.linked.map(requirementName).join(', ')) : null),
        automatic ? label('Met by course', 'good') : area.units ? el('span', { class: 'muted' }, units(area.units)) : null);
    })),
    el('section', { class: 'panel' },
      el('h2', {}, 'Other approved CS electives'),
      el('p', { class: 'muted' }, 'Enter approved senior elective units from courses outside this app’s course list.'),
      el('form', { class: 'target', onsubmit: event => {
        event.preventDefault();
        save(state => { state.electiveCredit = credit.valueAsNumber; });
      } }, el('label', {}, 'Additional units ', credit), el('button', { class: 'button secondary' }, 'Save units'))),
  ];
}

function importPage() {
  const input = el('input', { type: 'file', name: 'pdf', accept: '.pdf,application/pdf', required: true, 'aria-label': 'DPR PDF file' });
  const button = el('button', { type: 'submit', class: 'button primary' }, 'Read PDF');
  const form = el('form', { class: 'import-form', onsubmit: async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    button.disabled = true;
    status('Reading DPR…');
    importResult = null;
    try {
      importResult = await api('dpr', { method: 'POST', body: new FormData(event.target) });
      status('Review the detected courses below.');
    } catch (error) {
      status(error.message, true);
    } finally {
      busy = false;
      render();
    }
  } }, input, button);
  const checked = [];
  function review(id, detail, suggested, field) {
    const checkbox = el('input', { type: 'checkbox', checked: suggested });
    checked.push({ checkbox, id, field });
    return el('label', { class: 'ge-row' }, checkbox, el('strong', {}, id), el('span', {}, course(id).title), el('small', {}, detail));
  }

  return [
    heading('Import your DPR', 'Upload a text-based CSUN Degree Progress Report to update your plan.'),
    el('section', { class: 'panel upload' }, el('h2', {}, 'Degree Progress Report'),
      el('p', {}, 'PDF up to 5 MB. The server extracts course rows in memory. You decide which courses to save.'),
      form, el('p', { class: 'muted' }, 'For a scanned or unsupported report, record completions on the Courses page.')),
    importResult ? el('section', { class: 'panel' }, el('h2', {}, 'Review detected courses'),
      el('p', {}, `${importResult.matches.length} graded courses match this planner. ${importResult.otherCourses} credit-bearing course codes are outside its list.`),
      ...importResult.matches.map(entry => review(entry.course, `Grade ${entry.grade}`, entry.suggested, 'completed')),
      importResult.inProgress.length ? el('h3', {}, 'Reported as in progress') : null,
      importResult.inProgress.length ? el('p', { class: 'muted' }, 'Select only your current classes. Future classes may also appear as IP in the DPR.') : null,
      ...importResult.inProgress.map(entry => review(entry.course, entry.term ? `IP · ${entry.term}` : 'IP', false, 'inProgress')),
      checked.length ? el('button', { class: 'button primary', onclick: async () => {
        const selected = checked.filter(entry => entry.checkbox.checked);
        if (!selected.length) return status('Select at least one course to import.', true);
        if (await save(state => {
          for (const { field, id } of selected) state[field].push(id);
        }, 'Selected courses imported.')) {
          importResult = null;
          location.hash = '#overview';
          render();
        }
      } }, 'Apply selected courses') : null,
    ) : null,
  ];
}

function render() {
  if (!plan) return;
  const tab = active();
  for (const anchor of document.querySelectorAll('nav a')) {
    if (anchor.hash === `#${tab}`) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
  }
  view.replaceChildren(...({ overview, roadmap, courses, ge, import: importPage }[tab]()));
}

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

try {
  key = localStorage.getItem(keyName);
  if (!/^[\da-f]{32}$/.test(key ?? '')) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(keyName, key);
  }
  [catalog, plan] = await Promise.all([api('catalog'), api('plan')]);
  document.querySelector('#catalog-year').textContent = `${catalog.year} catalog`;
  render();
} catch (error) {
  view.replaceChildren(el('p', { class: 'empty' }, 'Your plan could not be loaded. Refresh to try again.'));
  status(error.message, true);
}
