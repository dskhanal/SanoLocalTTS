// Also embedded in the standalone player by the package exporter.
export default function renderQuizAnswers(container, item, onAnswer) {
  const multiple = Array.isArray(item.correct);
  const binary = item.type === 'truth' && item.correct < 2;
  const key = multiple ? item.correct : [item.correct];
  const selected = new Set();
  container.replaceChildren();
  const typeLabel = document.createElement('p');
  typeLabel.textContent = binary ? 'True/False' : multiple ? 'Multi-select · Select all correct answers.' : 'Multi-choice';
  container.append(typeLabel);
  function grade() {
    const correct = selected.size === key.length && key.every(index => selected.has(index));
    for (const button of container.querySelectorAll('button')) button.disabled = true;
    onAnswer(correct ? 'Correct.' : 'Correct answer' + (key.length > 1 ? 's' : '') + ': ' + key.map(index => item.choices[index]).join(' · '));
  }
  const check = document.createElement('button');
  if (multiple) {
    check.textContent = 'Check answers';
    check.className = 'primary';
    check.disabled = true;
    check.onclick = grade;
  }
  const choices = binary ? item.choices.slice(0, 2) : item.choices;
  choices.forEach((choice, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = choice;
    if (multiple) button.setAttribute('aria-pressed', 'false');
    button.onclick = () => {
      if (selected.has(index)) selected.delete(index);
      else selected.add(index);
      if (!multiple) return grade();
      button.setAttribute('aria-pressed', String(selected.has(index)));
      check.disabled = selected.size === 0;
    };
    container.append(button);
  });
  if (multiple) container.append(check);
}
