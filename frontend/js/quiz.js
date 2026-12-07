/**
 * SortIQ Contamination Trap Quiz (#quiz)
 */
(function (global) {
  'use strict';

  const QUESTIONS = [
    {
      q: 'You finished a cheese pizza and only the bottom half of the box has melted grease stains. Best action?',
      options: [
        'Toss the whole box into Blue Dry Recycling',
        'Tear off the clean lid for Dry Recycling & put the greasy base in Wet/Compost',
        'Throw the entire box into E-Waste'
      ],
      answer: 1,
      explain: 'Food oil ruins dry cardboard paper pulping! Splitting clean lid vs greasy base recovers clean fiber while composting food grease.'
    },
    {
      q: 'Why do disposable paper coffee cups usually fail standard paper recycling?',
      options: [
        'They are too lightweight for conveyor belts',
        'They contain a thin polyethylene plastic inner moisture lining',
        'Brown paper cannot mix with white paper'
      ],
      answer: 1,
      explain: 'Only the dry outer cardboard sleeve recycles in standard dry bins; the PE-lined cup goes to Reject unless your city has special polycoat pulping.'
    },
    {
      q: 'Where should a swollen lithium power bank or dead AA battery go?',
      options: [
        'Blue Dry Bin because batteries contain metal',
        'Regular Red/Black household bin wrapped in tissue',
        'Tape terminals & drop in Authorised E-Waste / Hazard Box'
      ],
      answer: 2,
      explain: 'Crushed lithium batteries cause thermal runaway fires inside municipal compactor trucks.'
    },
    {
      q: 'What happens if you toss tangled earphones or USB cables into Blue Dry Recycling?',
      options: [
        'Automated MRF sorting screens jam ("tanglers") and stop the line',
        'They dissolve cleanly into plastic pellets',
        'They turn into compost within 2 weeks'
      ],
      answer: 0,
      explain: 'Cables wrap around spinning star screens at recycling plants; coil and send them to E-Waste for copper recovery.'
    },
    {
      q: 'Should you remove plastic caps or crush empty PET water bottles before tossing?',
      options: [
        'Leave half a bottle of water inside so it weighs down',
        'Empty, quick-rinse, crush, and twist the cap back on',
        'Drop in Wet Compost bin'
      ],
      answer: 1,
      explain: 'Remaining water leaks onto paper/cardboard in mixed dry bins; keeping the cap attached prevents small loose caps from slipping through sorters.'
    }
  ];

  function init() {
    const qEl = document.getElementById('quiz-question');
    const optsEl = document.getElementById('quiz-options');
    const fbEl = document.getElementById('quiz-feedback');
    const nextBtn = document.getElementById('quiz-next-btn');
    const scoreEl = document.getElementById('quiz-score-pill');

    if (!qEl || !optsEl) return null;

    let idx = 0;
    let score = 0;
    let answeredCount = 0;
    let locked = false;

    function updateScore() {
      if (scoreEl) scoreEl.textContent = `Score: ${score} / ${answeredCount}`;
    }

    function render() {
      const item = QUESTIONS[idx % QUESTIONS.length];
      locked = false;
      qEl.textContent = `Q${(idx % QUESTIONS.length) + 1}: ${item.q}`;
      optsEl.textContent = '';
      if (fbEl) fbEl.hidden = true;

      item.options.forEach((optText, optIdx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'quiz-opt';
        btn.textContent = optText;
        btn.addEventListener('click', () => {
          if (locked) return;
          locked = true;
          answeredCount += 1;
          const isCorrect = optIdx === item.answer;
          if (isCorrect) score += 1;
          btn.classList.add(isCorrect ? 'quiz-opt--correct' : 'quiz-opt--wrong');
          const allBtns = optsEl.querySelectorAll('.quiz-opt');
          if (allBtns[item.answer]) allBtns[item.answer].classList.add('quiz-opt--correct');
          if (fbEl) {
            fbEl.className = `feedback-banner ${isCorrect ? 'feedback-banner--success' : 'feedback-banner--error'}`;
            fbEl.textContent = `${isCorrect ? 'Correct! ' : 'Watch out! '}${item.explain}`;
            fbEl.hidden = false;
          }
          updateScore();
        });
        optsEl.appendChild(btn);
      });
      updateScore();
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        idx = (idx + 1) % QUESTIONS.length;
        render();
      });
    }

    render();
    return { render };
  }

  global.SortIQ = global.SortIQ || {};
  global.SortIQ.quiz = { init };
})(window);
