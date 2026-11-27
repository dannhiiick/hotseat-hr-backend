/* ============================================
   TEAM-ANALYTICS.JS — Логика командной аналитики
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  const loggedInUser = Storage.getUser();
  if (loggedInUser?.role !== 'admin') {
    // Only admins have access to team analytics
    window.location.href = 'dashboard.html';
    return;
  }

  // ---- Render Nav & Sidebar ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('team-analytics.html');

  App.initNavigation();

  let currentAnalytics = null;
  let employeesList = [];
  let profilesMap = {};
  let tasksList = [];
  let selectedRadarChart = null;
  let selectedTrendChart = null;

  try {
    // ---- Fetch Analytics ----
    const [analytics, employees, tasks] = await Promise.all([
      Storage.getTeamAnalytics(),
      Storage.apiCall('/api/employees'),
      Storage.getTasks().catch(() => [])
    ]);

    currentAnalytics = analytics || {};
    employeesList = Array.isArray(employees) ? employees : [];
    tasksList = Array.isArray(tasks) ? tasks : [];
    profilesMap = await loadProfilesForEmployees(employeesList);

    // ---- Render Employee Selector ----
    const selector = document.getElementById('employee-selector');
    if (selector) {
      selector.innerHTML = '<option value="">Выберите сотрудника...</option>';
      employeesList.forEach(emp => {
        const opt = document.createElement('option');
        opt.value = emp.id;
        opt.textContent = `${emp.name} (${emp.role || emp.position || 'Сотрудник'})`;
        selector.appendChild(opt);
      });
      selector.addEventListener('change', (e) => {
        selectEmployeeAnalytics(e.target.value);
      });
    }

    // ---- Render Summary Statistics ----
    document.getElementById('team-sessions-count').textContent = analytics.totalSessions;
    document.getElementById('team-employees-count').textContent = analytics.totalEmployees;
    const commCountEl = document.getElementById('team-communications-count');
    const tasksCountEl = document.getElementById('team-tasks-count');
    if (commCountEl) commCountEl.textContent = analytics.totalCommunications || 0;
    if (tasksCountEl) tasksCountEl.textContent = analytics.totalTasks || 0;

    // Density calculation: active links / (N * (N-1))
    const densityVal = calculateDensity(employeesList, analytics.heatmap || {});
    document.getElementById('team-density').textContent = `${densityVal.toFixed(0)}%`;

    // Communication Index: average of communication scores
    const commIndex = analytics.averageScores?.communication || 0.5;
    document.getElementById('team-comm-index').textContent = (commIndex * 10).toFixed(1);

    // ---- Render Strengths / Growth Patterns ----
    renderPatterns(analytics);

    // ---- Render Radar Chart ----
    renderTeamRadarChart(analytics.averageScores);

    // ---- Render Recent AI Signals ----
    renderRecentSignals(analytics);

    // ---- Render Per Employee Statistics ----
    renderPeopleStats(employeesList, profilesMap, tasksList);

    // ---- Render Heatmap Table ----
    renderHeatmapTable(employeesList, analytics.heatmap || {});

    const selectedFromUrl = new URLSearchParams(window.location.search).get('id');
    if (selectedFromUrl && employeesList.some(emp => emp.id === selectedFromUrl)) {
      if (selector) selector.value = selectedFromUrl;
      selectEmployeeAnalytics(selectedFromUrl);
    }

  } catch (err) {
    console.error('Failed to load team analytics:', err);
    App.showToast('Ошибка', 'Не удалось загрузить данные командной аналитики', 'error');
  }

  function escapeHTML(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function statusBadge(status) {
    const map = {
      approved: { class: 'badge--success', label: 'Доставлено' },
      needs_correction: { class: 'badge--warning', label: 'Корректировка' },
      rejected: { class: 'badge--error', label: 'Остановлено' }
    };
    const item = map[status] || { class: 'badge--neutral', label: status || 'Проверено' };
    return `<span class="badge ${item.class}">${item.label}</span>`;
  }

  async function loadProfilesForEmployees(employees) {
    const entries = await Promise.all(employees.map(async (emp) => {
      try {
        const profile = await Storage.apiCall(`/api/users/${emp.id}/profile`);
        return [emp.id, profile];
      } catch (err) {
        console.warn(`Could not load analytics profile for employee ${emp.id}`);
        return [emp.id, createEmptyProfile(emp.id)];
      }
    }));
    return Object.fromEntries(entries);
  }

  function createEmptyProfile(userId) {
    const scores = Object.fromEntries(criteriaKeys().map(key => [key, { avg: 0.5, trend: 'stable', count: 0 }]));
    return {
      userId,
      aggregatedScores: scores,
      strengths: [],
      growthAreas: [],
      totalFeedbackReceived: 0,
      totalSessionsParticipated: 0,
      totalCommunicationsAnalyzed: 0,
      totalTasksDetected: 0,
      completedTasksCount: 0,
      failedTasksCount: 0,
      pendingTasksCount: 0,
      history: [],
      communicationHistory: []
    };
  }

  function criteriaKeys() {
    return ['communication', 'teamwork', 'reliability', 'quality', 'initiative', 'leadership'];
  }

  function criteriaLabels() {
    return {
      communication: 'Коммуникация',
      teamwork: 'Командная работа',
      reliability: 'Надежность',
      quality: 'Качество работы',
      initiative: 'Инициативность',
      leadership: 'Лидерство'
    };
  }

  function calculateAverageScore(profile) {
    const scores = profile?.aggregatedScores || {};
    const values = Object.values(scores).filter(item => item && item.count > 0);
    if (!values.length) return 0.5;
    const sum = values.reduce((acc, item) => acc + Number(item.avg || 0), 0);
    return parseFloat((sum / values.length).toFixed(2));
  }

  function countScoreSignals(profile) {
    return Object.values(profile?.aggregatedScores || {}).reduce((sum, item) => sum + Number(item?.count || 0), 0);
  }

  function getScoreColorClass(score) {
    if (score >= 0.75) return 'score-badge--high';
    if (score >= 0.5) return 'score-badge--medium';
    return 'score-badge--low';
  }

  function getLowestCriteria(profile) {
    const scores = profile?.aggregatedScores || {};
    const entries = Object.entries(scores).filter(([, item]) => item && item.count > 0);
    if (!entries.length) return null;
    entries.sort((a, b) => Number(a[1].avg || 0) - Number(b[1].avg || 0));
    return { key: entries[0][0], ...entries[0][1] };
  }

  function getTaskSummary(tasks) {
    return tasks.reduce((acc, task) => {
      const status = task.status || 'detected';
      acc.total += 1;
      if (status === 'completed') acc.completed += 1;
      else if (status === 'failed') acc.failed += 1;
      else acc.pending += 1;
      return acc;
    }, { total: 0, completed: 0, pending: 0, failed: 0 });
  }

  function getRelationshipStats(employeeId, heatmap = {}) {
    let incoming = 0;
    let outgoing = 0;
    let activePartners = 0;

    for (const other of employeesList) {
      if (other.id === employeeId) continue;
      const outCount = Number(heatmap[`${employeeId}_${other.id}`] || 0);
      const inCount = Number(heatmap[`${other.id}_${employeeId}`] || 0);
      outgoing += outCount;
      incoming += inCount;
      if (outCount > 0 || inCount > 0) activePartners += 1;
    }

    return { incoming, outgoing, activePartners };
  }

  function buildRecommendations(employee, profile, employeeTasks, analytics) {
    const labels = criteriaLabels();
    const tips = {
      communication: 'договориться о коротких итогах после встреч и фиксировать решения в чате',
      teamwork: 'чаще подключать смежных коллег до финального решения и просить обратную связь по совместной работе',
      reliability: 'пересобрать договоренности по срокам и заранее предупреждать команду о рисках',
      quality: 'добавить самопроверку результата перед передачей задачи и чаще просить ревью',
      initiative: 'выделить одну область, где сотрудник может сам предложить улучшение процесса',
      leadership: 'дать небольшую зону наставничества или фасилитации командного обсуждения'
    };
    const taskSummary = getTaskSummary(employeeTasks);
    const relationshipStats = getRelationshipStats(employee.id, analytics?.heatmap || {});
    const lowest = getLowestCriteria(profile);
    const recommendations = [];

    if (countScoreSignals(profile) === 0 && taskSummary.total === 0 && !relationshipStats.incoming && !relationshipStats.outgoing) {
      recommendations.push('Провести первую сессию обратной связи или разобрать рабочий кейс, чтобы собрать базовые сигналы для оценки.');
    }

    if (taskSummary.failed > 0) {
      recommendations.push(`Разобрать ${taskSummary.failed} невыполн. задач(и): уточнить причины срыва, сроки и следующий контрольный шаг.`);
    }

    if (taskSummary.pending >= 3) {
      recommendations.push(`Сузить фокус: у сотрудника ${taskSummary.pending} задач(и) в ожидании, стоит назначить приоритеты и ближайшие дедлайны.`);
    }

    if (lowest && lowest.avg < 0.7) {
      recommendations.push(`Сфокусироваться на зоне «${labels[lowest.key]}»: ${tips[lowest.key]}.`);
    }

    if (profile?.growthAreas?.length) {
      recommendations.push(`Отработать повторяющуюся зону роста: «${profile.growthAreas[0]}». Зафиксировать одно наблюдаемое поведение на ближайшую неделю.`);
    }

    if (relationshipStats.incoming === 0 && employeesList.length > 1) {
      recommendations.push('Запросить обратную связь от 2-3 коллег, чтобы у руководителя появилась более полная картина по сотруднику.');
    } else if (relationshipStats.activePartners <= 1 && employeesList.length > 3) {
      recommendations.push('Расширить рабочие связки: сейчас мало пересечений с командой, стоит подключить сотрудника к совместной задаче.');
    }

    if (profile?.strengths?.length) {
      recommendations.push(`Использовать сильную сторону «${profile.strengths[0]}»: поручить задачу, где это качество даст заметный командный эффект.`);
    }

    if (!recommendations.length) {
      recommendations.push('Сохранить текущий ритм: данные выглядят устойчиво, следующий шаг — точечно усиливать обратную связь после ключевых задач.');
    }

    return recommendations.slice(0, 4);
  }

  function renderPeopleStats(employees, profiles, tasks) {
    const container = document.getElementById('people-stats-grid');
    const countBadge = document.getElementById('people-stats-count');
    if (!container) return;

    if (countBadge) countBadge.textContent = `${employees.length} сотрудников`;

    if (!employees.length) {
      container.innerHTML = '<div style="text-align: center; padding: var(--space-8); color: var(--text-muted); font-size: var(--fs-xs);">Добавьте сотрудников, чтобы увидеть персональную статистику.</div>';
      return;
    }

    container.innerHTML = employees.map(emp => {
      const profile = profiles[emp.id] || createEmptyProfile(emp.id);
      const employeeTasks = tasks.filter(task => task.assignedToUserId === emp.id);
      const taskSummary = getTaskSummary(employeeTasks);
      const avgScore = calculateAverageScore(profile);
      const lowest = getLowestCriteria(profile);
      const recommendation = buildRecommendations(emp, profile, employeeTasks, currentAnalytics)[0];
      const scoreClass = getScoreColorClass(avgScore);
      const lowestLabel = lowest ? criteriaLabels()[lowest.key] : 'Данных мало';

      return `
        <button type="button" class="people-stat-card" data-employee-id="${escapeHTML(emp.id)}">
          <div class="people-stat-card__header">
            ${App.renderAvatar(emp.name, 'sm')}
            <div class="truncate" style="flex: 1; text-align: left;">
              <div class="people-stat-card__name truncate">${escapeHTML(emp.name)}</div>
              <div class="people-stat-card__role truncate">${escapeHTML(emp.role || emp.position || 'Сотрудник')}</div>
            </div>
            <span class="score-badge ${scoreClass}" style="width: 42px; height: 42px; font-size: var(--fs-xs); margin: 0;">${avgScore.toFixed(1)}</span>
          </div>
          <div class="people-stat-card__metrics">
            <span>Сессии: <strong>${profile.totalSessionsParticipated || 0}</strong></span>
            <span>Отзывы: <strong>${profile.totalFeedbackReceived || 0}</strong></span>
            <span>Комм.: <strong>${profile.totalCommunicationsAnalyzed || 0}</strong></span>
            <span>Задачи: <strong>${taskSummary.total}</strong></span>
          </div>
          <div class="people-stat-card__focus">
            <span class="badge ${taskSummary.failed > 0 ? 'badge--error' : lowest && lowest.avg < 0.6 ? 'badge--warning' : 'badge--neutral'}">${escapeHTML(lowestLabel)}</span>
          </div>
          <p class="people-stat-card__recommendation">${escapeHTML(recommendation)}</p>
        </button>
      `;
    }).join('');

    container.querySelectorAll('[data-employee-id]').forEach(card => {
      card.addEventListener('click', () => {
        const employeeId = card.getAttribute('data-employee-id');
        const selector = document.getElementById('employee-selector');
        if (selector) selector.value = employeeId;
        selectEmployeeAnalytics(employeeId);
      });
    });
  }

  async function selectEmployeeAnalytics(employeeId) {
    const panel = document.getElementById('selected-employee-analytics');
    const empty = document.getElementById('employee-analytics-empty');
    if (!panel || !empty) return;

    if (!employeeId) {
      panel.style.display = 'none';
      empty.style.display = 'block';
      const url = new URL(window.location.href);
      url.searchParams.delete('id');
      window.history.replaceState(null, '', url.toString());
      return;
    }

    const employee = employeesList.find(emp => emp.id === employeeId);
    if (!employee) return;

    empty.style.display = 'none';
    panel.style.display = 'block';

    const profile = profilesMap[employeeId] || createEmptyProfile(employeeId);
    const employeeTasks = tasksList.filter(task => task.assignedToUserId === employeeId);
    const signalsContainer = document.getElementById('selected-employee-signals');
    if (signalsContainer) signalsContainer.innerHTML = '<div class="skeleton" style="height: 80px;"></div>';

    let feedbackHistory = [];
    try {
      feedbackHistory = await Storage.apiCall(`/api/users/${employeeId}/feedback-history`);
    } catch (err) {
      console.warn(`Could not load feedback history for employee ${employeeId}`);
    }

    renderSelectedEmployeeAnalytics(employee, profile, employeeTasks, feedbackHistory);

    const url = new URL(window.location.href);
    url.searchParams.set('id', employeeId);
    window.history.replaceState(null, '', url.toString());
  }

  function renderSelectedEmployeeAnalytics(employee, profile, employeeTasks, feedbackHistory) {
    const avatar = document.getElementById('selected-employee-avatar');
    const name = document.getElementById('selected-employee-name');
    const role = document.getElementById('selected-employee-role');
    const score = document.getElementById('selected-employee-score');
    const profileLink = document.getElementById('selected-employee-profile-link');
    const metrics = document.getElementById('selected-employee-metrics');
    const confidence = document.getElementById('selected-employee-confidence');

    const avgScore = calculateAverageScore(profile);
    const taskSummary = getTaskSummary(employeeTasks);
    const relationshipStats = getRelationshipStats(employee.id, currentAnalytics?.heatmap || {});
    const signalCount = countScoreSignals(profile) + Number(profile.totalCommunicationsAnalyzed || 0) + Number(profile.totalFeedbackReceived || 0) + taskSummary.total;

    if (avatar) avatar.innerHTML = App.renderAvatar(employee.name, 'lg');
    if (name) name.textContent = employee.name;
    if (role) role.textContent = employee.role || employee.position || 'Сотрудник';
    if (score) {
      score.textContent = avgScore.toFixed(1);
      score.className = `score-badge ${getScoreColorClass(avgScore)}`;
      score.style.margin = '0';
    }
    if (profileLink) profileLink.href = `employee-profile.html?id=${employee.id}`;
    if (confidence) confidence.textContent = `${signalCount} сигналов`;

    if (metrics) {
      metrics.innerHTML = [
        ['Сессий', profile.totalSessionsParticipated || 0],
        ['Отзывов', profile.totalFeedbackReceived || 0],
        ['Коммуникаций', profile.totalCommunicationsAnalyzed || 0],
        ['Задач', taskSummary.total],
        ['Выполнено', taskSummary.completed],
        ['В ожидании', taskSummary.pending],
        ['Провалено', taskSummary.failed],
        ['Связей', relationshipStats.activePartners]
      ].map(([label, value]) => `
        <div class="employee-detail-metric">
          <div class="employee-detail-metric__label">${label}</div>
          <div class="employee-detail-metric__value">${value}</div>
        </div>
      `).join('');
    }

    renderTagList('selected-employee-strengths', profile.strengths, 'tag--strength', 'Сильные стороны пока не выделены.');
    renderTagList('selected-employee-growth', profile.growthAreas, 'tag--growth', 'Явные зоны роста пока не зафиксированы.');
    renderRecommendations(employee, profile, employeeTasks);
    renderSelectedEmployeeTasks(employeeTasks);
    renderSelectedEmployeeSignals(profile, feedbackHistory);
    renderEmployeeRadarChart(profile);
    renderEmployeeTrendChart(profile);
  }

  function renderTagList(elementId, items, tagClass, emptyText) {
    const container = document.getElementById(elementId);
    if (!container) return;
    if (items && items.length) {
      container.innerHTML = items.map(item => `<span class="tag ${tagClass}">${escapeHTML(item)}</span>`).join('');
    } else {
      container.innerHTML = `<span style="font-size: var(--fs-xs); color: var(--text-tertiary);">${emptyText}</span>`;
    }
  }

  function renderRecommendations(employee, profile, employeeTasks) {
    const container = document.getElementById('selected-employee-recommendations');
    if (!container) return;
    const recommendations = buildRecommendations(employee, profile, employeeTasks, currentAnalytics);
    container.innerHTML = recommendations.map((item, index) => `
      <div class="employee-recommendation-item">
        <span class="employee-recommendation-item__index">${index + 1}</span>
        <span>${escapeHTML(item)}</span>
      </div>
    `).join('');
  }

  function taskStatusBadge(status) {
    const map = {
      detected: { class: 'badge--warning', label: 'Новая' },
      completed: { class: 'badge--success', label: 'Выполнена' },
      failed: { class: 'badge--error', label: 'Не выполнена' }
    };
    const item = map[status || 'detected'] || { class: 'badge--neutral', label: status || 'Задача' };
    return `<span class="badge ${item.class}">${item.label}</span>`;
  }

  function renderSelectedEmployeeTasks(employeeTasks) {
    const container = document.getElementById('selected-employee-tasks');
    const count = document.getElementById('selected-employee-tasks-count');
    if (!container) return;
    if (count) count.textContent = `${employeeTasks.length}`;

    if (!employeeTasks.length) {
      container.innerHTML = '<div style="text-align: center; padding: var(--space-6); color: var(--text-muted); font-size: var(--fs-xs);">По сотруднику пока нет задач из переписки.</div>';
      return;
    }

    container.innerHTML = employeeTasks.slice(0, 5).map(task => `
      <div class="feedback-card">
        <div class="feedback-card__header">
          <span>${escapeHTML(task.dueDate ? `Срок: ${App.formatDate(task.dueDate)}` : 'Срок не указан')}</span>
          ${taskStatusBadge(task.status)}
        </div>
        <p class="feedback-card__text">"${escapeHTML(task.title || task.text || '')}"</p>
        <div style="font-size: 11px; color: var(--text-secondary); margin-top: var(--space-2);">
          Постановщик: ${escapeHTML(task.assignedByName || 'не указан')} &bull; канал: ${escapeHTML(task.channel || 'Чат')}
        </div>
      </div>
    `).join('');
  }

  function renderSelectedEmployeeSignals(profile, feedbackHistory) {
    const container = document.getElementById('selected-employee-signals');
    const count = document.getElementById('selected-employee-signals-count');
    if (!container) return;

    const communications = (profile.communicationHistory || []).map(item => ({
      type: 'communication',
      date: item.date,
      title: item.channel || 'Чат',
      text: item.text || '',
      meta: item.analysis?.category || 'рабочая коммуникация',
      status: item.status
    }));
    const feedback = (feedbackHistory || []).map(item => ({
      type: 'feedback',
      date: item.date,
      title: item.sessionName || 'Сессия',
      text: item.text || '',
      meta: `отправитель: ${item.fromName || 'коллега'}`,
      status: item.aiAnalysis?.sentiment === 'positive' ? 'approved' : 'needs_correction'
    }));
    const signals = [...communications, ...feedback]
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
      .slice(0, 6);

    if (count) count.textContent = `${signals.length}`;

    if (!signals.length) {
      container.innerHTML = '<div style="text-align: center; padding: var(--space-6); color: var(--text-muted); font-size: var(--fs-xs);">Пока нет коммуникаций или отзывов по сотруднику.</div>';
      return;
    }

    container.innerHTML = signals.map(item => `
      <div class="feedback-card">
        <div class="feedback-card__header">
          <span>${escapeHTML(item.title)} &bull; ${escapeHTML(item.date ? App.formatDate(item.date) : 'дата не указана')}</span>
          ${statusBadge(item.status)}
        </div>
        <p class="feedback-card__text">"${escapeHTML(item.text)}"</p>
        <div style="font-size: 11px; color: var(--text-secondary); margin-top: var(--space-2);">
          ${escapeHTML(item.type === 'feedback' ? 'Отзыв с сессии' : item.meta)}
        </div>
      </div>
    `).join('');
  }

  function resetChartFallback(canvas) {
    if (!canvas?.parentElement) return;
    canvas.style.display = 'block';
    const fallback = canvas.parentElement.querySelector('.chart-fallback');
    if (fallback) fallback.remove();
  }

  function showChartFallback(canvas, text) {
    if (!canvas?.parentElement) return;
    canvas.style.display = 'none';
    const fallback = document.createElement('div');
    fallback.className = 'chart-fallback';
    fallback.textContent = text;
    canvas.parentElement.appendChild(fallback);
  }

  function renderEmployeeRadarChart(profile) {
    const canvas = document.getElementById('selected-employee-radar-chart');
    if (!canvas) return;
    resetChartFallback(canvas);
    if (typeof Chart === 'undefined') {
      showChartFallback(canvas, 'График недоступен: Chart.js не загрузился.');
      return;
    }
    if (selectedRadarChart) selectedRadarChart.destroy();

    const scores = profile.aggregatedScores || {};
    const dataValues = criteriaKeys().map(key => scores[key]?.avg ?? 0.5);

    selectedRadarChart = new Chart(canvas, {
      type: 'radar',
      data: {
        labels: ['Коммуникация', 'Команда', 'Надежность', 'Качество', 'Инициатива', 'Лидерство'],
        datasets: [{
          label: 'Сотрудник',
          data: dataValues,
          backgroundColor: 'rgba(96, 165, 250, 0.12)',
          borderColor: '#60a5fa',
          borderWidth: 2,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: '#60a5fa'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          r: {
            angleLines: { color: 'rgba(255, 255, 255, 0.1)' },
            grid: { color: 'rgba(255, 255, 255, 0.1)' },
            pointLabels: { color: '#888', font: { size: 10 } },
            ticks: { display: false },
            suggestedMin: 0,
            suggestedMax: 1
          }
        }
      }
    });
  }

  function renderEmployeeTrendChart(profile) {
    const canvas = document.getElementById('selected-employee-trend-chart');
    if (!canvas) return;
    resetChartFallback(canvas);
    if (typeof Chart === 'undefined') {
      showChartFallback(canvas, 'График недоступен: Chart.js не загрузился.');
      return;
    }
    if (selectedTrendChart) selectedTrendChart.destroy();

    const history = [...(profile.history || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
    if (!history.length) {
      showChartFallback(canvas, 'Недостаточно данных для динамики оценок.');
      return;
    }

    selectedTrendChart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: history.map(item => item.sessionName || App.formatDate(item.date)),
        datasets: [{
          label: 'Средний балл',
          data: history.map(item => {
            const values = Object.values(item.scores || {}).filter(value => value !== null && value !== undefined);
            if (!values.length) return 0.5;
            return parseFloat((values.reduce((sum, value) => sum + Number(value), 0) / values.length).toFixed(2));
          }),
          fill: true,
          backgroundColor: 'rgba(255, 255, 255, 0.05)',
          borderColor: '#ffffff',
          tension: 0.3,
          borderWidth: 2,
          pointBackgroundColor: '#ffffff',
          pointRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#888', font: { size: 9 } } },
          y: { grid: { color: 'rgba(255, 255, 255, 0.05)' }, ticks: { color: '#888', font: { size: 9 } }, suggestedMin: 0, suggestedMax: 1 }
        }
      }
    });
  }
  function renderRecentSignals(analytics) {
    const communications = analytics.recentCommunications || [];
    const tasks = analytics.recentTasks || [];
    const commContainer = document.getElementById('recent-communications-list');
    const taskContainer = document.getElementById('recent-tasks-list');
    const commCount = document.getElementById('recent-communications-count');
    const taskCount = document.getElementById('recent-tasks-count');

    if (commCount) commCount.textContent = String(communications.length);
    if (taskCount) taskCount.textContent = String(tasks.length);

    if (commContainer) {
      if (!communications.length) {
        commContainer.innerHTML = '<div style="text-align: center; padding: var(--space-6); color: var(--text-muted); font-size: var(--fs-xs);">Пока нет проанализированных сообщений.</div>';
      } else {
        commContainer.innerHTML = communications.map(item => `
          <div class="feedback-card">
            <div class="feedback-card__header">
              <span>${escapeHTML(item.channel || 'Чат')} &bull; ${escapeHTML(item.fromName || 'Сотрудник')}</span>
              ${statusBadge(item.status)}
            </div>
            <p class="feedback-card__text">"${escapeHTML(item.text || '')}"</p>
            <div style="font-size: 11px; color: var(--text-secondary); margin-top: var(--space-2);">
              ${escapeHTML(item.analysis?.category || 'рабочая коммуникация')}
            </div>
          </div>
        `).join('');
      }
    }

    if (taskContainer) {
      if (!tasks.length) {
        taskContainer.innerHTML = '<div style="text-align: center; padding: var(--space-6); color: var(--text-muted); font-size: var(--fs-xs);">Задачи из переписки пока не обнаружены.</div>';
      } else {
        taskContainer.innerHTML = tasks.map(task => `
          <div class="feedback-card">
            <div class="feedback-card__header">
              <span>${escapeHTML(task.assignedToName || 'Ответственный не распознан')}</span>
              <span class="badge badge--info">${escapeHTML(task.dueDate || 'срок не указан')}</span>
            </div>
            <p class="feedback-card__text">"${escapeHTML(task.title || task.text || '')}"</p>
            <div style="font-size: 11px; color: var(--text-secondary); margin-top: var(--space-2);">
              Источник: ${escapeHTML(task.channel || 'Чат')} &bull; постановщик: ${escapeHTML(task.assignedByName || 'не определен')}
            </div>
          </div>
        `).join('');
      }
    }
  }
  // ---- Density Helper ----
  function calculateDensity(employees, heatmap) {
    const N = employees.length;
    if (N <= 1) return 0;

    const totalPossibleLinks = N * (N - 1);
    let activeLinks = 0;

    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        const key = `${employees[i].id}_${employees[j].id}`;
        if (heatmap[key] && heatmap[key] > 0) {
          activeLinks++;
        }
      }
    }

    return (activeLinks / totalPossibleLinks) * 100;
  }

  // ---- Patterns rendering ----
  function renderPatterns(analytics) {
    const strengthsContainer = document.getElementById('team-strengths-tags');
    const growthContainer = document.getElementById('team-growth-tags');

    if (strengthsContainer) {
      if (analytics.topStrengths && analytics.topStrengths.length > 0) {
        strengthsContainer.innerHTML = analytics.topStrengths.map(s => `
          <span class="tag tag--strength">${escapeHTML(s)}</span>
        `).join('');
      } else {
        strengthsContainer.innerHTML = '<span style="font-size: var(--fs-xs); color: var(--text-tertiary);">Недостаточно данных. Проведите сессии.</span>';
      }
    }

    if (growthContainer) {
      if (analytics.topGrowthAreas && analytics.topGrowthAreas.length > 0) {
        growthContainer.innerHTML = analytics.topGrowthAreas.map(g => `
          <span class="tag tag--growth">${escapeHTML(g)}</span>
        `).join('');
      } else {
        growthContainer.innerHTML = '<span style="font-size: var(--fs-xs); color: var(--text-tertiary);">Недостаточно данных. Проведите сессии.</span>';
      }
    }
  }

  // ---- Team Radar Chart ----
  function renderTeamRadarChart(scores) {
    const canvas = document.getElementById('team-radar-chart');
    if (!canvas) return;
    if (typeof Chart === 'undefined') {
      showChartFallback(canvas, 'График недоступен: Chart.js не загрузился.');
      return;
    }

    const dataValues = [
      scores?.communication || 0.5,
      scores?.teamwork || 0.5,
      scores?.reliability || 0.5,
      scores?.quality || 0.5,
      scores?.initiative || 0.5,
      scores?.leadership || 0.5
    ];

    new Chart(canvas, {
      type: 'radar',
      data: {
        labels: ['Коммуникация', 'Команда', 'Надежность', 'Качество', 'Инициатива', 'Лидерство'],
        datasets: [{
          label: 'Средний балл команды',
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

  // ---- Heatmap Table Generation ----
  function renderHeatmapTable(employees, heatmap) {
    const table = document.getElementById('team-heatmap-table');
    if (!table) return;

    if (employees.length === 0) {
      table.innerHTML = '<tr><td style="color: var(--text-muted);">Добавьте сотрудников в базу для построения тепловой карты.</td></tr>';
      return;
    }

    // 1. Build Header Row (Receivers B)
    let headerHTML = '<tr><th>От кого \\ Кому</th>';
    for (const emp of employees) {
      const initials = App.getInitials(emp.name);
      headerHTML += `<th title="${emp.name} (${emp.role})" style="cursor: pointer; color: var(--accent);" onclick="window.location.href='employee-profile.html?id=${emp.id}'">${initials}</th>`;
    }
    headerHTML += '</tr>';

    // 2. Build Rows (Senders A)
    let rowsHTML = '';
    for (const sender of employees) {
      rowsHTML += `<tr><td style="text-align: left; font-weight: bold; background: var(--bg-hover); cursor: pointer; color: var(--accent);" title="Посмотреть профиль ${sender.name}" onclick="window.location.href='employee-profile.html?id=${sender.id}'">${sender.name}</td>`;
      
      for (const receiver of employees) {
        if (sender.id === receiver.id) {
          // Self cell (diagonal)
          rowsHTML += `<td style="background: rgba(255,255,255,0.02); color: var(--text-muted); font-size: 10px;">—</td>`;
          continue;
        }

        const key = `${sender.id}_${receiver.id}`;
        const count = heatmap[key] || 0;
        
        let cellClass = 'heatmap-cell--empty';
        if (count >= 4) cellClass = 'heatmap-cell--high';
        else if (count >= 2) cellClass = 'heatmap-cell--medium';
        else if (count === 1) cellClass = 'heatmap-cell--low';

        rowsHTML += `
          <td class="heatmap-cell ${cellClass}" title="Фидбек от ${sender.name} к ${receiver.name}: ${count} раз(а)">
            ${count > 0 ? count : ''}
          </td>
        `;
      }
      rowsHTML += '</tr>';
    }

    table.innerHTML = headerHTML + rowsHTML;
  }
});
