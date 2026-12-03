import renderQuizAnswers from './quiz-answers.js';
const truthChoices = ['True', 'False'];

function validKey(correct, count) {
  const indices = Array.isArray(correct) ? correct : [correct];
  return indices.length > 0 && new Set(indices).size === indices.length &&
    indices.every(index => Number.isInteger(index) && index >= 0 && index < count);
}

export function validQuiz(questions) {
  return Array.isArray(questions) && questions.every(item =>
    item && typeof item.question === 'string' && item.question.trim() &&
    Array.isArray(item.choices) && item.choices.length >= 1 &&
    item.choices.every(answer => typeof answer === 'string' && answer.trim()) &&
    (item.type !== 'truth' || (!Array.isArray(item.correct) && (item.choices.length === 2 || (item.choices.length === 3 && item.choices[2] === 'Not Given')) && truthChoices.every((choice, i) => item.choices[i] === choice))) &&
    validKey(item.correct, item.choices.length));
}

export function setupQuizEditor(current, save) {
  const get = id => document.getElementById(id);
  const list = get('quiz-questions');
  let serial = 0;
  function refreshQuestions() {
    Array.from(list.children).forEach((row, i) => { row.querySelector('legend').textContent = 'Question ' + (i + 1); });
    get('preview-quiz').disabled = !list.children.length;
  }
  function addQuestion(item = { question: '', choices: ['', ''], correct: 0 }) {
    const row = document.createElement('fieldset');
    row.innerHTML = `<legend></legend><label>Question text<textarea required rows="2"></textarea></label>
      <div class="quiz-answer-type" role="group" aria-label="Question type"></div>
      <p>Mark the correct answer or answers.</p><div class="quiz-choice-list"></div>
      <div class="quiz-row-actions"><button type="button" class="secondary">Add answer</button><button type="button" class="subtle">Remove question</button></div>`;
    row.querySelector('textarea').value = item.question;
    let mode = item.type === 'truth' && item.correct < 2 ? 'truth' : Array.isArray(item.correct) ? 'multiple' : 'single';
    const group = 'quiz-correct-' + ++serial;
    const choices = row.querySelector('.quiz-choice-list');
    const types = row.querySelector('.quiz-answer-type');
    const [add, remove] = row.querySelector('.quiz-row-actions').children;
    let customAnswers = [];
    let truthIndex = 0;
    function refreshChoices() {
      Array.from(choices.children).forEach((line, i) => {
        const label = 'Answer ' + (i + 1);
        const [mark, answer, remove] = line.children;
        mark.setAttribute('aria-label', 'Mark ' + label + ' correct');
        answer.placeholder = label;
        answer.setAttribute('aria-label', label);
        remove.setAttribute('aria-label', 'Remove ' + label);
        remove.disabled = choices.children.length === 1;
      });
    }
    function addAnswer(value, checked) {
      const line = document.createElement('div');
      line.className = 'quiz-choice';
      line.innerHTML = '<input><input type="text" required><button class="subtle" type="button">Remove</button>';
      const [mark, answer, remove] = line.children;
      mark.type = mode === 'multiple' ? 'checkbox' : 'radio';
      mark.name = group;
      mark.checked = checked;
      answer.value = value;
      answer.readOnly = mode === 'truth';
      remove.hidden = mode === 'truth';
      remove.onclick = () => { line.remove(); refreshChoices(); };
      choices.append(line);
      refreshChoices();
      return answer;
    }
    (mode === 'truth' ? truthChoices : item.choices).forEach((value, i) => addAnswer(value, Array.isArray(item.correct) ? item.correct.includes(i) : item.correct === i));
    function updateType() {
      row.dataset.type = mode;
      add.hidden = mode === 'truth';
      for (const button of types.children) button.setAttribute('aria-pressed', String(button.value === mode));
    }
    for (const [value, label] of [['single', 'Multi-choice'], ['multiple', 'Multi-select'], ['truth', 'True/False']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.value = value;
      button.textContent = label;
      button.onclick = () => {
        if (mode === value) return;
        const entries = Array.from(choices.children, line => [line.children[1].value, line.children[0].checked]);
        if (mode === 'truth') truthIndex = entries.findIndex(entry => entry[1]);
        else customAnswers = entries;
        mode = value;
        choices.replaceChildren();
        const options = mode === 'truth' ? truthChoices.map((text, i) => [text, i === truthIndex]) :
          customAnswers.length ? customAnswers : [['', true], ['', false]];
        const first = options.findIndex(entry => entry[1]);
        options.forEach(([text, checked], i) => addAnswer(text, mode === 'multiple' ? checked : i === first));
        updateType();
      };
      types.append(button);
    }
    updateType();
    add.onclick = () => addAnswer('', false).focus();
    remove.onclick = () => { row.remove(); refreshQuestions(); };
    list.append(row);
    refreshQuestions();
    return row;
  }
  get('edit-quiz').onclick = () => {
    list.replaceChildren();
    const questions = current().quiz ?? [];
    questions.forEach(addQuestion);
    if (!questions.length) addQuestion();
    get('quiz-editor').showModal();
  };
  get('add-question').onclick = () => addQuestion().querySelector('textarea').focus();
  get('cancel-quiz').onclick = () => get('quiz-editor').close();
  function readQuestions() {
    if (!get('quiz-form').reportValidity()) return;
    const questions = [];
    for (const row of list.children) {
      const prompt = row.querySelector('textarea');
      const choices = [];
      const marked = [];
      for (const answer of row.querySelectorAll('input[type=text]')) {
        const selected = answer.previousElementSibling.checked;
        if (!answer.value.trim() && (selected || answer.required)) {
          answer.setCustomValidity('Enter an answer here.');
          answer.reportValidity();
          answer.setCustomValidity('');
          return;
        }
        if (selected) marked.push(choices.length);
        if (answer.value.trim()) choices.push(answer.value.trim());
      }
      if (!prompt.value.trim()) { prompt.value = ''; prompt.reportValidity(); return; }
      if (!marked.length) {
        const mark = row.querySelector('.quiz-choice input');
        mark.setCustomValidity('Mark at least one correct answer.');
        mark.reportValidity();
        mark.setCustomValidity('');
        return;
      }
      const correct = row.dataset.type === 'multiple' ? marked : marked[0];
      questions.push({ type: row.dataset.type, question: prompt.value.trim(), choices, correct });
    }
    return questions;
  }
  const preview = get('quiz-preview');
  const next = get('quiz-preview-next');
  get('quiz-preview-close').onclick = () => preview.close();
  get('preview-quiz').onclick = () => {
    const questions = readQuestions();
    if (!questions?.length) return;
    function show(index) {
      const item = questions[index];
      get('quiz-preview-progress').textContent = 'Question ' + (index + 1) + ' of ' + questions.length;
      const heading = get('quiz-preview-question');
      heading.textContent = item.question;
      const answers = get('quiz-preview-answers');
      const feedback = get('quiz-preview-feedback');
      feedback.textContent = '';
      next.disabled = true;
      next.textContent = index + 1 === questions.length ? 'Finish preview' : 'Next question';
      next.onclick = () => index + 1 === questions.length ? preview.close() : show(index + 1);
      renderQuizAnswers(answers, item, message => {
        feedback.textContent = message;
        next.disabled = false;
        next.focus();
      });
      heading.focus();
    }
    preview.showModal();
    show(0);
  };
  get('quiz-form').onsubmit = event => {
    event.preventDefault();
    const questions = readQuestions();
    if (!questions) return;
    if (questions.length) current().quiz = questions;
    else delete current().quiz;
    save();
    get('quiz-editor').close();
  };
}
