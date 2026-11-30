// app.js
// Runs in the browser: sends the question to our own server (never straight to Gemini),
// then shows the points with filter, sort and tick-off.

const form = document.getElementById('ask-form');
const modeSelect = document.getElementById('mode');
const questionInput = document.getElementById('question');
const sendButton = document.getElementById('send');
const formError = document.getElementById('form-error');

const results = document.getElementById('results');
const resultsTitle = document.getElementById('results-title');
const controls = document.getElementById('controls');
const mustOnlyBox = document.getElementById('must-only');
const hideTickedBox = document.getElementById('hide-ticked');
const sortSelect = document.getElementById('sort');
const progress = document.getElementById('progress');
const emptyMessage = document.getElementById('empty');
const pointsList = document.getElementById('points');
const warningBox = document.getElementById('warning');
const warningText = document.getElementById('warning-text');
const followUpButton = document.getElementById('follow-up');
const servedBy = document.getElementById('served-by');
const pointTemplate = document.getElementById('point-template');

const MIN_QUESTION = 3;
const MAX_QUESTION = 200;
const TYPE_LABELS = { tool: 'Tool', material: 'Material', safety: 'Safety gear' };

// Everything the results area needs to draw itself.
const state = {
  mode: 'tools',
  question: '',
  points: [],
  ticked: new Set(),
  filterType: 'all',
  mustOnly: false,
  hideTicked: false,
  sortBy: 'priority',
};

/* ---------- Ticks are saved in the browser so they survive a refresh ---------- */

function storageKey() {
  return `ineed:ticks:${state.mode}:${state.question.toLowerCase()}`;
}

function loadTicks() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey()) || '[]');
    return new Set(Array.isArray(saved) ? saved : []);
  } catch {
    return new Set();
  }
}

function saveTicks() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify([...state.ticked]));
  } catch {
    // Storage can be blocked (private mode). Ticks still work until the page closes.
  }
}

/* ---------- Asking the server ---------- */

function cleanQuestion(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function showError(message) {
  formError.textContent = message;
}

function setLoading(isLoading) {
  sendButton.disabled = isLoading;
  sendButton.textContent = isLoading ? 'Thinking…' : 'Send';
  form.setAttribute('aria-busy', String(isLoading));
}

async function ask(mode, rawQuestion) {
  const question = cleanQuestion(rawQuestion);

  if (question.length < MIN_QUESTION) {
    showError('Type the task, for example "to build a brick wall".');
    questionInput.focus();
    return;
  }
  if (question.length > MAX_QUESTION) {
    showError(`Keep the task under ${MAX_QUESTION} characters.`);
    return;
  }

  showError('');
  setLoading(true);

  try {
    const response = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, question }),
      signal: AbortSignal.timeout(30000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Something went wrong. Please try again.');
    }

    showResults(data);
  } catch (err) {
    if (err.name === 'TimeoutError') {
      showError('That took too long. Please try again.');
    } else if (err instanceof TypeError) {
      showError('Could not reach the server. Check your connection and try again.');
    } else {
      showError(err.message);
    }
  } finally {
    setLoading(false);
  }
}

/* ---------- Showing results ---------- */

function showResults(data) {
  state.mode = data.mode;
  state.question = data.question;
  state.points = Array.isArray(data.points) ? data.points : [];
  state.ticked = loadTicks();

  // New question: reset the filters.
  state.filterType = 'all';
  state.mustOnly = false;
  state.hideTicked = false;
  state.sortBy = 'priority';
  document.querySelector('input[name="type"][value="all"]').checked = true;
  mustOnlyBox.checked = false;
  hideTickedBox.checked = false;
  sortSelect.value = 'priority';

  // Keep the sentence at the top in sync with what was answered.
  modeSelect.value = data.mode;
  questionInput.value = data.question;
  resultsTitle.textContent = `I need ${data.mode} ${data.question}`;

  const isTools = data.mode === 'tools';
  controls.hidden = !isTools || state.points.length === 0;
  pointsList.classList.toggle('steps', !isTools);

  warningBox.hidden = !data.warning;
  warningText.textContent = data.warning || '';

  if (data.followUp) {
    followUpButton.hidden = false;
    followUpButton.textContent = `Next: I need ${data.mode} ${data.followUp} →`;
    followUpButton.dataset.question = data.followUp;
    followUpButton.dataset.mode = data.mode;
  } else {
    followUpButton.hidden = true;
  }

  servedBy.textContent = data.server ? `Answered by ${data.server}` : '';

  results.hidden = false;
  renderPoints();
  resultsTitle.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Applies the filter and sort, then draws the list.
function visiblePoints() {
  let list = state.points.map((point, index) => ({ ...point, index }));

  if (state.mode === 'tools') {
    if (state.filterType !== 'all') list = list.filter((p) => p.type === state.filterType);
    if (state.mustOnly) list = list.filter((p) => p.priority === 'must-have');
    if (state.sortBy === 'name') {
      list.sort((a, b) => a.title.localeCompare(b.title));
    } else {
      // must-haves first, otherwise keep the AI's order
      list.sort((a, b) => (a.priority === b.priority ? a.index - b.index : a.priority === 'must-have' ? -1 : 1));
    }
  }

  if (state.hideTicked) list = list.filter((p) => !state.ticked.has(p.index));
  return list;
}

function renderPoints() {
  const list = visiblePoints();
  pointsList.replaceChildren(...list.map(buildPoint));

  if (state.points.length === 0) {
    emptyMessage.textContent = 'No list for that one. Try a building or repair task, like "to fix a leaking tap".';
  } else if (list.length === 0) {
    emptyMessage.textContent = 'Nothing matches these filters.';
  }
  emptyMessage.hidden = list.length > 0;

  updateProgress();
}

function buildPoint(point) {
  const item = pointTemplate.content.firstElementChild.cloneNode(true);
  const checkbox = item.querySelector('input');
  const isDone = state.ticked.has(point.index);

  // textContent (never innerHTML) so AI text can't inject HTML into the page
  item.querySelector('.point-title').textContent = point.title;
  item.querySelector('.point-detail').textContent = point.detail;
  item.classList.toggle('done', isDone);

  checkbox.checked = isDone;
  checkbox.setAttribute('aria-label', `${state.mode === 'tools' ? 'Have it' : 'Done'}: ${point.title}`);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) state.ticked.add(point.index);
    else state.ticked.delete(point.index);
    saveTicks();
    renderPoints();
  });

  if (state.mode === 'tools') {
    const tags = item.querySelector('.point-tags');
    tags.append(
      makeTag(TYPE_LABELS[point.type] || 'Tool', point.type === 'safety' ? 'tag-safety' : ''),
      makeTag(point.priority === 'must-have' ? 'Must-have' : 'Nice to have', point.priority === 'must-have' ? 'tag-must' : ''),
    );
  }

  return item;
}

function makeTag(text, extraClass) {
  const tag = document.createElement('span');
  tag.className = `tag ${extraClass}`.trim();
  tag.textContent = text;
  return tag;
}

function updateProgress() {
  const total = state.points.length;
  if (total === 0) {
    progress.textContent = '';
    return;
  }
  const ticked = state.points.filter((_, i) => state.ticked.has(i)).length;
  progress.textContent = state.mode === 'tools'
    ? `${total - ticked} of ${total} still needed. Tick what you already have.`
    : `${ticked} of ${total} steps done.`;
}

/* ---------- Events ---------- */

form.addEventListener('submit', (event) => {
  event.preventDefault();
  ask(modeSelect.value, questionInput.value);
});

questionInput.addEventListener('input', () => showError(''));

document.querySelectorAll('.example').forEach((button) => {
  button.addEventListener('click', () => {
    questionInput.value = button.textContent;
    ask(modeSelect.value, button.textContent);
  });
});

followUpButton.addEventListener('click', () => {
  const { mode, question } = followUpButton.dataset;
  modeSelect.value = mode;
  questionInput.value = question;
  ask(mode, question);
});

controls.addEventListener('change', (event) => {
  const target = event.target;
  if (target.name === 'type') state.filterType = target.value;
  if (target === mustOnlyBox) state.mustOnly = target.checked;
  if (target === hideTickedBox) state.hideTicked = target.checked;
  if (target === sortSelect) state.sortBy = target.value;
  renderPoints();
});
