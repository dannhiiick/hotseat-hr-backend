/* ============================================
   ONBOARDING.JS — Логика интерактивного обучения и теста
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  const user = Storage.getUser();

  // ---- Render Nav & Sidebar ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('onboarding.html');

  App.initNavigation();
  updateQuizUI();
});

let currentStep = 1;
let currentQuestion = 1;
const totalQuestions = 5;

const correctAnswers = {
  q1: 'B',
  q2: 'B',
  q3: 'A',
  q4: 'B',
  q5: 'A'
};

function switchStep(stepNum) {
  // Toggle tab contents
  for (let i = 1; i <= 5; i++) {
    const tab = document.getElementById(`step-content-${i}`);
    const btn = document.getElementById(`btn-step-${i}`);
    if (tab) {
      if (i === stepNum) {
        tab.classList.remove('hidden');
      } else {
        tab.classList.add('hidden');
      }
    }
    if (btn) {
      if (i === stepNum) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    }
  }
  currentStep = stepNum;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function navigateQuiz(direction) {
  const nextQ = currentQuestion + direction;
  if (nextQ < 1 || nextQ > totalQuestions) return;

  document.getElementById(`q-card-${currentQuestion}`).classList.add('hidden');
  document.getElementById(`q-card-${nextQ}`).classList.remove('hidden');

  currentQuestion = nextQ;
  updateQuizUI();
}

function updateQuizUI() {
  const progressText = document.getElementById('quiz-progress-text');
  if (progressText) {
    progressText.textContent = `Вопрос ${currentQuestion} из ${totalQuestions}`;
  }

  const prevBtn = document.getElementById('btn-quiz-prev');
  const nextBtn = document.getElementById('btn-quiz-next');
  const submitBtn = document.getElementById('btn-quiz-submit');

  if (prevBtn) prevBtn.disabled = currentQuestion === 1;
  
  if (currentQuestion === totalQuestions) {
    if (nextBtn) nextBtn.classList.add('hidden');
    if (submitBtn) submitBtn.classList.remove('hidden');
  } else {
    if (nextBtn) nextBtn.classList.remove('hidden');
    if (submitBtn) submitBtn.classList.add('hidden');
  }
}

function submitQuiz() {
  let score = 0;
  const answers = {};

  for (let i = 1; i <= totalQuestions; i++) {
    const selected = document.querySelector(`input[name="q${i}"]:checked`);
    if (selected) {
      answers[`q${i}`] = selected.value;
      if (selected.value === correctAnswers[`q${i}`]) {
        score++;
      }
    }
  }

  // Check if all questions are answered
  if (Object.keys(answers).length < totalQuestions) {
    App.showToast('Внимание', 'Пожалуйста, ответьте на все вопросы теста', 'warning');
    return;
  }

  const container = document.getElementById('quiz-container');
  const resultBox = document.getElementById('quiz-result-box');
  const resultTitle = document.getElementById('quiz-result-title');
  const resultDesc = document.getElementById('quiz-result-desc');
  const resultIcon = document.getElementById('quiz-result-icon');

  container.classList.add('hidden');
  resultBox.classList.remove('hidden');

  if (score >= 4) {
    resultIcon.textContent = '';
    resultTitle.textContent = `Тест успешно пройден! (${score} / ${totalQuestions})`;
    resultTitle.style.color = 'var(--success)';
    resultDesc.textContent = 'Отличный результат! Вы продемонстрировали глубокое понимание правил психологической безопасности и принципов конструктивной обратной связи. Вы готовы проводить сессии.';
    document.getElementById('btn-finish-onboarding').classList.remove('hidden');
  } else {
    resultIcon.textContent = '';
    resultTitle.textContent = `Тест не пройден (${score} / ${totalQuestions})`;
    resultTitle.style.color = 'var(--error)';
    resultDesc.textContent = 'К сожалению, вы допустили слишком много ошибок. Процесс «Горячего стула» требует бережного отношения к коллегам и соблюдения этических норм. Попробуйте еще раз.';
    
    // Add retry button
    const finishBtn = document.getElementById('btn-finish-onboarding');
    finishBtn.classList.add('hidden');
    
    let retryBtn = document.getElementById('btn-quiz-retry');
    if (!retryBtn) {
      retryBtn = document.createElement('button');
      retryBtn.id = 'btn-quiz-retry';
      retryBtn.className = 'btn btn--secondary';
      retryBtn.textContent = 'Пройти тест заново';
      retryBtn.onclick = resetQuiz;
      resultBox.appendChild(retryBtn);
    } else {
      retryBtn.classList.remove('hidden');
    }
  }
}

function resetQuiz() {
  currentQuestion = 1;
  
  // Clear radio buttons
  for (let i = 1; i <= totalQuestions; i++) {
    const radios = document.querySelectorAll(`input[name="q${i}"]`);
    radios.forEach(r => r.checked = false);
    
    const card = document.getElementById(`q-card-${i}`);
    if (i === 1) card.classList.remove('hidden');
    else card.classList.add('hidden');
  }

  document.getElementById('quiz-container').classList.remove('hidden');
  document.getElementById('quiz-result-box').classList.add('hidden');
  
  const retryBtn = document.getElementById('btn-quiz-retry');
  if (retryBtn) retryBtn.classList.add('hidden');

  updateQuizUI();
}

async function completeOnboarding() {
  try {
    const btn = document.getElementById('btn-finish-onboarding');
    btn.disabled = true;
    btn.textContent = 'Сохранение...';

    const data = await Storage.completeOnboarding();

    // Update locally stored user state too
    const user = Storage.getUser();
    if (user) {
      user.onboardingCompleted = true;
      Storage.setUser(user);
    }

    App.showToast('Успех', 'Результаты обучения зафиксированы в системе!', 'success');
    switchStep(5);
  } catch (err) {
    App.showToast('Ошибка', err.message, 'error');
    document.getElementById('btn-finish-onboarding').disabled = false;
    document.getElementById('btn-finish-onboarding').textContent = 'Завершить обучение →';
  }
}

// Bind to window for HTML events
window.switchStep = switchStep;
window.navigateQuiz = navigateQuiz;
window.submitQuiz = submitQuiz;
window.completeOnboarding = completeOnboarding;
