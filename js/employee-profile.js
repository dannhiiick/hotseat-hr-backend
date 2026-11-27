/* ============================================
   EMPLOYEE-PROFILE.JS — Логика профиля сотрудника
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  const loggedInUser = Storage.getUser();
  const isAdmin = loggedInUser?.role === 'admin';

  // ---- Parse URL Query ----
  const urlParams = new URLSearchParams(window.location.search);
  let userId = urlParams.get('id');

  // If no ID or employee, default to logged-in user's own ID
  if (!userId || (!isAdmin && userId !== loggedInUser.id)) {
    userId = loggedInUser.id;
  }

  // Adjust UI for employee role
  const backBtn = document.getElementById('back-to-employees');
  if (backBtn && !isAdmin) {
    backBtn.style.display = 'none';
  }

  const profileChatLink = document.getElementById('profile-chat-link');
  if (profileChatLink) {
    profileChatLink.href = `chat.html?to=${userId}`;
    if (userId === loggedInUser.id) profileChatLink.href = 'chat.html';
  }

  // ---- Render Nav & Sidebar ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar(`employee-profile.html?id=${userId}`);

  App.initNavigation();

  // ---- Load Profile Data ----
  try {
    // 1. Fetch all company employees to find the target user details
    const employees = await Storage.apiCall('/api/employees');
    let empDetails = employees.find(e => e.id === userId);

    if (!empDetails && userId === loggedInUser.id) {
      empDetails = {
        id: loggedInUser.id,
        name: loggedInUser.name,
        role: isAdmin ? 'Руководитель' : 'Сотрудник',
        email: loggedInUser.email,
        phone: '',
        telegram: ''
      };
    }

    if (!empDetails) {
      App.showToast('Ошибка', 'Сотрудник не найден в базе данных', 'error');
      setTimeout(() => window.location.href = 'dashboard.html', 1500);
      return;
    }

    // 2. Fetch Aggregated Profile
    const profile = await Storage.apiCall(`/api/users/${userId}/profile`);
    
    // 3. Fetch Feedback History
    const feedbackHistory = await Storage.apiCall(`/api/users/${userId}/feedback-history`);

    // ---- Render Basic Details ----
    document.getElementById('profile-title-name').textContent = `Профиль: ${empDetails.name}`;
    document.getElementById('profile-name').textContent = empDetails.name;
    document.getElementById('profile-role').textContent = empDetails.role || empDetails.position || 'Сотрудник';
    document.getElementById('profile-email').textContent = empDetails.email || '—';
    document.getElementById('profile-phone').textContent = empDetails.phone ? `+${empDetails.phone}` : '—';
    document.getElementById('profile-telegram').textContent = empDetails.telegram ? `@${empDetails.telegram}` : '—';
    
    const companyCached = Storage.getCompany();
    document.getElementById('profile-company').textContent = companyCached?.name || 'Компания';
    const communicationsEl = document.getElementById('profile-communications');
    const tasksEl = document.getElementById('profile-tasks');
    if (communicationsEl) communicationsEl.textContent = profile.totalCommunicationsAnalyzed || 0;
    if (tasksEl) tasksEl.textContent = profile.totalTasksDetected || 0;

    // ---- Render Average Score Badge ----
    const avgScore = calculateAverageScore(profile);
    const scoreBadge = document.getElementById('profile-avg-score-badge');
    if (scoreBadge) {
      scoreBadge.textContent = avgScore.toFixed(1);
      scoreBadge.className = 'score-badge ' + getScoreColorClass(avgScore);
    }

    // ---- Render Strengths / Growth tags ----
    renderTags(profile);

    // ---- Render AI Recommendations ----
    generateCoachingAdvice(profile);

    // ---- Render Charts ----
    renderRadarChart(profile);
    renderTrendChart(profile);

    // ---- Render Feedback History ----
    renderFeedbackHistory(feedbackHistory);
    renderCommunicationHistory(profile.communicationHistory || []);

    // ---- Render Tasks ----
    const tasks = await Storage.getTasks().catch(() => []);
    renderEmployeeTasks(tasks, userId, isAdmin);

  } catch (err) {
    console.error('Failed to load profile data:', err);
    App.showToast('Ошибка', 'Не удалось загрузить данные профиля', 'error');
  }

  // ---- Calculations ----
  function calculateAverageScore(profile) {
    if (!profile || !profile.aggregatedScores) return 0.5;
    const keys = Object.keys(profile.aggregatedScores);
    if (keys.length === 0) return 0.5;
    
    let sum = 0;
    let count = 0;
    for (const key of keys) {
      const val = profile.aggregatedScores[key];
      if (val && val.count > 0) {
        sum += val.avg;
        count++;
      }
    }
    return count > 0 ? parseFloat((sum / count).toFixed(2)) : 0.5;
  }

  function getScoreColorClass(score) {
    if (score >= 0.75) return 'score-badge--high';
    if (score >= 0.5) return 'score-badge--medium';
    return 'score-badge--low';
  }

  // ---- Tags rendering ----
  function renderTags(profile) {
    const strengthsContainer = document.getElementById('profile-strengths-tags');
    const growthContainer = document.getElementById('profile-growth-tags');

    if (strengthsContainer) {
      if (profile.strengths && profile.strengths.length > 0) {
        strengthsContainer.innerHTML = profile.strengths.map(s => `
          <span class="tag tag--strength">${s}</span>
        `).join('');
      } else {
        strengthsContainer.innerHTML = '<span style="font-size: var(--fs-xs); color: var(--text-tertiary);">Коллеги пока не выделили явных сторон.</span>';
      }
    }

    if (growthContainer) {
      if (profile.growthAreas && profile.growthAreas.length > 0) {
        growthContainer.innerHTML = profile.growthAreas.map(g => `
          <span class="tag tag--growth">${g}</span>
        `).join('');
      } else {
        growthContainer.innerHTML = '<span style="font-size: var(--fs-xs); color: var(--text-tertiary);">Угрозы или явные зоны роста не зафиксированы.</span>';
      }
    }
  }

  // ---- Rule-based Coaching Tips ----
  function generateCoachingAdvice(profile) {
    const container = document.getElementById('ai-coaching-recommendations');
    if (!container) return;

    if (!profile || !profile.aggregatedScores) {
      container.innerHTML = '<p>Рекомендации будут доступны после участия в сессиях.</p>';
      return;
    }

    // Find the criteria with the lowest average score
    let lowestCriteria = null;
    let lowestVal = 2.0;

    const criteriaNames = {
      communication: 'Коммуникация',
      teamwork: 'Командная работа',
      reliability: 'Надежность',
      quality: 'Качество работы',
      initiative: 'Инициативность',
      leadership: 'Лидерство'
    };

    for (const key of Object.keys(profile.aggregatedScores)) {
      const scoreData = profile.aggregatedScores[key];
      if (scoreData && scoreData.count > 0 && scoreData.avg < lowestVal) {
        lowestVal = scoreData.avg;
        lowestCriteria = key;
      }
    }

    // If lowestVal is still default, then no sessions occurred
    if (lowestVal > 1.1 || !lowestCriteria) {
      container.innerHTML = '<p>Проведите сессию обратной связи с участием этого сотрудника, чтобы ИИ проанализировал его зоны развития и выдал рекомендации.</p>';
      return;
    }

    let adviceHTML = `
      <p style="margin-bottom: var(--space-3);">
        На основе анализа сессий, наиболее приоритетной зоной для развития сотрудника является 
        <strong>${criteriaNames[lowestCriteria]}</strong> (средняя оценка: ${lowestVal.toFixed(2)}).
      </p>
      <ul style="padding-left: var(--space-4); display: flex; flex-direction: column; gap: var(--space-2);">
    `;

    // Tailored bullet points
    if (lowestCriteria === 'communication') {
      adviceHTML += `
        <li>Практикуйте «активное слушание» на созвонах, не перебивайте коллег и суммируйте итоги встреч в чате.</li>
        <li>Старайтесь давать более развернутые и конструктивные ответы, избегайте закрытости и долгих пауз в переписке.</li>
        <li>Обсуждайте спорные архитектурные или технические решения голосом, а не в текстовых спорах.</li>
      `;
    } else if (lowestCriteria === 'teamwork') {
      adviceHTML += `
        <li>Предложите помощь коллеге, который перегружен задачами, даже если это не входит в вашу прямую зону ответственности.</li>
        <li>Консультируйтесь со смежными отделами до финализации решений, чтобы учесть их ограничения.</li>
        <li>Активнее делитесь экспертизой с джуниор-специалистами компании.</li>
      `;
    } else if (lowestCriteria === 'reliability') {
      adviceHTML += `
        <li>Если понимаете, что задача задерживается, предупреждайте команду минимум за 24 часа до дедлайна.</li>
        <li>Фиксируйте все договоренности и задачи письменно в трекере, не полагайтесь только на устную беседу.</li>
        <li>Улучшите пунктуальность на общих созвонах и планированиях.</li>
      `;
    } else if (lowestCriteria === 'quality') {
      adviceHTML += `
        <li>Уделяйте больше внимания самопроверке и тестированию функционала перед передачей в QA.</li>
        <li>Запрашивайте ревью кода или дизайна у старших коллег при реализации сложных модулей.</li>
        <li>Углубляйте техническую экспертизу и следуйте стандартам оформления кода/документации.</li>
      `;
    } else if (lowestCriteria === 'initiative') {
      adviceHTML += `
        <li>Не бойтесь предлагать новые идеи и оптимизации на планированиях, даже если они кажутся рискованными.</li>
        <li>Возьмите на себя роль лидера в проработке нового процесса или рефакторинге старого модуля.</li>
        <li>Будьте проактивны в решении проблем проекта, не ждите прямого указания руководства.</li>
      `;
    } else if (lowestCriteria === 'leadership') {
      adviceHTML += `
        <li>Попробуйте взять наставничество над новым сотрудником или стажером компании.</li>
        <li>Принимайте ответственность за командные неудачи и фасилитируйте совместный поиск решений.</li>
        <li>Обучайте команду лучшим инженерным или организационным практикам.</li>
      `;
    }

    adviceHTML += `
      </ul>
      <p style="margin-top: var(--space-4); font-size: var(--fs-xs); color: var(--text-tertiary); font-style: italic;">
        Рекомендации сформированы автоматически на основе сравнения 6 базовых критериев HR-модели «Горячий стул Казахстан».
      </p>
    `;

    container.innerHTML = adviceHTML;
  }

  // ---- Radar Chart ----
  function renderRadarChart(profile) {
    const canvas = document.getElementById('radar-chart');
    if (!canvas) return;

    const scores = profile.aggregatedScores || {};
    const dataValues = [
      scores.communication?.avg || 0.5,
      scores.teamwork?.avg || 0.5,
      scores.reliability?.avg || 0.5,
      scores.quality?.avg || 0.5,
      scores.initiative?.avg || 0.5,
      scores.leadership?.avg || 0.5
    ];

    new Chart(canvas, {
      type: 'radar',
      data: {
        labels: ['Коммуникация', 'Команда', 'Надежность', 'Качество', 'Инициатива', 'Лидерство'],
        datasets: [{
          label: 'Средний балл',
          data: dataValues,
          backgroundColor: 'rgba(255, 255, 255, 0.1)',
          borderColor: '#ffffff',
          borderWidth: 2,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: '#000000',
          pointHoverBackgroundColor: '#000000',
          pointHoverBorderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          r: {
            angleLines: { color: 'rgba(255, 255, 255, 0.1)' },
            grid: { color: 'rgba(255, 255, 255, 0.1)' },
            pointLabels: { color: '#888', font: { size: 10 } },
            ticks: { display: false },
            suggestedMin: 0.0,
            suggestedMax: 1.0
          }
        }
      }
    });
  }

  // ---- Trend Chart ----
  function renderTrendChart(profile) {
    const canvas = document.getElementById('trend-chart');
    if (!canvas) return;

    const history = profile.history || [];
    if (history.length === 0) {
      canvas.parentElement.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: var(--space-8) 0; font-size: var(--fs-xs);">Недостаточно данных для построения графика тренда</div>';
      return;
    }

    const sortedHistory = [...history].sort((a, b) => new Date(a.date) - new Date(b.date));
    const labels = sortedHistory.map(h => h.sessionName || App.formatDate(h.date));
    
    // Calculate average session score for the line chart
    const dataValues = sortedHistory.map(h => {
      const keys = Object.keys(h.scores);
      let sum = 0;
      let count = 0;
      for (const k of keys) {
        if (h.scores[k] !== null && h.scores[k] !== undefined) {
          sum += h.scores[k];
          count++;
        }
      }
      return count > 0 ? parseFloat((sum / count).toFixed(2)) : 0.5;
    });

    new Chart(canvas, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{
          label: 'Оценка сессии',
          data: dataValues,
          fill: true,
          backgroundColor: 'rgba(255, 255, 255, 0.05)',
          borderColor: '#cccccc',
          tension: 0.3,
          borderWidth: 2,
          pointBackgroundColor: '#ffffff',
          pointRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#888', font: { size: 9 } }
          },
          y: {
            grid: { color: 'rgba(255, 255, 255, 0.05)' },
            ticks: { color: '#888', font: { size: 9 } },
            suggestedMin: 0.0,
            suggestedMax: 1.0
          }
        }
      }
    });
  }

  function escapeHTML(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function renderCommunicationHistory(items) {
    const container = document.getElementById('communication-history-list');
    const badge = document.getElementById('communication-history-count');
    if (!container) return;

    if (badge) badge.textContent = `${items.length} сообщений`;

    if (!items.length) {
      container.innerHTML = `
        <div style="text-align: center; padding: var(--space-8); color: var(--text-muted); font-size: var(--fs-xs);">
          ИИ пока не анализировал рабочую переписку этого сотрудника.
        </div>
      `;
      return;
    }

    const statusMap = {
      approved: { class: 'badge--success', label: 'Доставлено' },
      needs_correction: { class: 'badge--warning', label: 'Корректировка' },
      rejected: { class: 'badge--error', label: 'Остановлено' }
    };

    container.innerHTML = items.map(item => {
      const status = statusMap[item.status] || { class: 'badge--neutral', label: item.status || 'Проверено' };
      const dateStr = App.formatDate(item.date);
      const category = item.analysis?.category || 'рабочая коммуникация';
      const explanation = item.analysis?.explanation || 'Сообщение проверено ИИ.';

      return `
        <div class="feedback-card">
          <div class="feedback-card__header">
            <span>${escapeHTML(item.channel || 'Чат')} &bull; ${dateStr}</span>
            <span class="badge ${status.class}">${status.label}</span>
          </div>
          <p class="feedback-card__text">"${escapeHTML(item.text)}"</p>
          <div style="font-size: 11px; color: var(--text-secondary); margin-top: var(--space-2);">
            <strong>${escapeHTML(category)}</strong>: ${escapeHTML(explanation)}
          </div>
        </div>
      `;
    }).join('');
  }
  // ---- Feedback History List ----
  function renderFeedbackHistory(feedback) {
    const container = document.getElementById('feedback-history-list');
    const badge = document.getElementById('feedback-history-count');
    if (!container) return;

    if (badge) badge.textContent = `${feedback.length} отзывов`;

    if (feedback.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: var(--space-8); color: var(--text-muted); font-size: var(--fs-xs);">
          Сотрудник пока не получил отзывов в завершенных сессиях.
        </div>
      `;
      return;
    }

    container.innerHTML = feedback.map(item => {
      const dateStr = App.formatDate(item.date);
      const isPositive = item.aiAnalysis?.sentiment === 'positive' || item.text.includes('нравится') || item.text.includes('ценю');
      const badgeClass = isPositive ? 'badge--success' : 'badge--warning';
      const badgeLabel = isPositive ? 'Позитивный' : 'Конструктивный';

      return `
        <div class="feedback-card">
          <div class="feedback-card__header">
            <span>Сессия: <strong>${item.sessionName}</strong> &bull; ${dateStr}</span>
            <span class="badge ${badgeClass}">${badgeLabel}</span>
          </div>
          <p class="feedback-card__text">"${item.text}"</p>
          <div style="font-size: 10px; color: var(--text-tertiary); margin-top: var(--space-2); text-align: right;">
            Отправитель: ${item.fromName || 'Коллега'}
          </div>
        </div>
      `;
    }).join('');
  }

  // ---- Tasks rendering ----
  function renderEmployeeTasks(tasks, empId, isAdminUser) {
    const container = document.getElementById('tasks-history-list');
    const badge = document.getElementById('tasks-history-count');
    if (!container) return;

    // Filter tasks assigned to this employee
    const empTasks = tasks.filter(t => t.assignedToUserId === empId);

    if (badge) badge.textContent = `${empTasks.length} задач`;

    if (empTasks.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: var(--space-8); color: var(--text-muted); font-size: var(--fs-xs);">
          Сотруднику пока не назначено задач.
        </div>
      `;
      return;
    }

    const badgeMap = {
      detected: { class: 'badge--warning', label: 'Новая (ИИ)' },
      completed: { class: 'badge--success', label: 'Выполнена' },
      failed: { class: 'badge--error', label: 'Не выполнена' }
    };

    container.innerHTML = empTasks.map(task => {
      const badgeItem = badgeMap[task.status] || { class: 'badge--neutral', label: task.status || 'Обнаружена' };
      const dateStr = App.formatDate(task.createdAt);
      const dueDateStr = task.dueDate ? `Срок: ${App.formatDate(task.dueDate)}` : 'Срок: не указан';
      
      let actionsHTML = '';
      if (isAdminUser) {
        if (task.status === 'detected' || !task.status) {
          actionsHTML = `
            <div class="flex gap-2" style="margin-top: var(--space-2);">
              <button class="btn btn--success btn--sm" onclick="updateProfileTaskStatus('${task.id}', 'completed', '${empId}')">Выполнил</button>
              <button class="btn btn--danger btn--sm" onclick="updateProfileTaskStatus('${task.id}', 'failed', '${empId}')">Не выполнил</button>
            </div>
          `;
        } else {
          actionsHTML = `
            <div class="flex gap-2" style="margin-top: var(--space-2);">
              <button class="btn btn--ghost btn--sm" onclick="updateProfileTaskStatus('${task.id}', 'detected', '${empId}')" style="font-size: 11px; padding: 2px 8px;">Сбросить в ожидание</button>
            </div>
          `;
        }
      }

      return `
        <div class="feedback-card">
          <div class="feedback-card__header flex justify-between items-center">
            <span>Создана: ${dateStr} &bull; ${dueDateStr}</span>
            <span class="badge ${badgeItem.class}">${badgeItem.label}</span>
          </div>
          <p class="feedback-card__text" style="font-weight: var(--fw-semibold);">"${escapeHTML(task.title)}"</p>
          <div style="font-size: 11px; color: var(--text-secondary); margin-top: var(--space-2);">
            Постановщик: ${task.assignedByName || 'Не указан'} &bull; Канал: ${task.channel || 'Чат'}
          </div>
          ${actionsHTML}
        </div>
      `;
    }).join('');
  }

  window.updateProfileTaskStatus = async function(taskId, status, empId) {
    try {
      await Storage.apiCall(`/api/tasks/${taskId}/status`, 'POST', { status });
      App.showToast('Статус обновлен', 'Статус задачи изменен, статистика пересчитана.', 'success');
      setTimeout(() => {
        window.location.reload();
      }, 800);
    } catch (err) {
      App.showToast('Ошибка', 'Не удалось обновить статус задачи', 'error');
    }
  };
});
