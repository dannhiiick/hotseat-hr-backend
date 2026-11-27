/* ============================================
   DASHBOARD.JS — Логика панели управления (Admin)
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  const user = Storage.getUser();
  if (user && user.role === 'employee') {
    // Employees are redirected to their profile
    window.location.href = `employee-profile.html?id=${user.id}`;
    return;
  }

  // ---- Render UI Structure ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('dashboard.html');

  App.initNavigation();

  try {
    // ---- Load Data (Async) ----
    const sessions = await Storage.getSessions();
    const numbers = await Storage.getNumbers();
    const analytics = await Storage.getTeamAnalytics().catch(() => null);

    // ---- Render Stats ----
    const statSessions = document.getElementById('stat-sessions');
    const statNumbers = document.getElementById('stat-numbers');
    const statActiveNum = document.getElementById('stat-active-num');
    const statIncidents = document.getElementById('stat-incidents');
    const statCommunications = document.getElementById('stat-communications');
    const statTasks = document.getElementById('stat-tasks');

    if (statSessions) statSessions.textContent = sessions.length;
    if (statNumbers) statNumbers.textContent = numbers.length;

    const activeNumCount = numbers.filter(n => n.status === 'active').length;
    if (statActiveNum) statActiveNum.textContent = `${activeNumCount} активных`;

    // Calculate total incidents
    const totalIncidents = analytics?.totalIncidents ?? sessions.reduce((acc, s) => acc + (s.incidents || []).length, 0);
    if (statIncidents) statIncidents.textContent = totalIncidents;

    if (statCommunications) statCommunications.textContent = analytics?.totalCommunications ?? 0;
    if (statTasks) statTasks.textContent = (analytics?.totalTasks ?? 0) + ' задач учтено';

    // ---- Onboarding Banner Check ----
    const me = await Storage.apiCall('/api/auth/me').catch(() => null);
    if (me && !me.onboardingCompleted) {
      const banner = document.getElementById('onboarding-banner');
      if (banner) banner.classList.remove('hidden');
    }

    // ---- Load and Render Tasks ----
    const tasks = await Storage.getTasks().catch(() => []);
    renderDashboardTasks(tasks);

    // ---- Render Sessions List ----
    const countBadge = document.getElementById('sessions-count');
    if (countBadge) countBadge.textContent = `${sessions.length} всего`;

    const sessionsList = document.getElementById('sessions-list');
    if (sessionsList) {
      if (sessions.length === 0) {
        sessionsList.innerHTML = `
          <div class="empty-state">
            <div class="empty-state__icon">DS</div>
            <div class="empty-state__title">Нет сессий</div>
            <div class="empty-state__text">Вы еще не провели ни одной сессии обратной связи.</div>
            <a href="session.html" class="btn btn--primary btn--sm">Начать сессию</a>
          </div>
        `;
      } else {
        // Sort: Completed and In-Progress first, newest first
        const sorted = [...sessions].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        sessionsList.innerHTML = sorted.map(s => {
          const dateStr = App.formatDate(s.date);
          const participantCount = s.participants?.length || 0;
          const incidentCount = s.incidents?.length || 0;
          const statusBadge = App.renderStatusBadge(s.status);

          const targetUrl = s.status === 'completed' ? `report.html?id=${s.id}` : `session.html?id=${s.id}`;

          return `
            <div class="session-item" style="cursor: pointer;" onclick="window.location.href='${targetUrl}'">
              <div class="session-item__info">
                <div class="session-item__title">${s.name}</div>
                <div class="session-item__meta">
                  <span>Дата: ${dateStr}</span> &bull; 
                  <span>Участников: ${participantCount}</span> &bull; 
                  <span>Нарушений: ${incidentCount}</span>
                </div>
              </div>
              <div>
                ${statusBadge}
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // ---- Render Numbers List ----
    const numbersList = document.getElementById('numbers-list');
    if (numbersList) {
      if (numbers.length === 0) {
        numbersList.innerHTML = `
          <div class="empty-state">
            <div class="empty-state__icon">NM</div>
            <div class="empty-state__title">Нет номеров</div>
            <div class="empty-state__text">Вы еще не добавили ни одного номера для мессенджеров.</div>
            <a href="numbers.html" class="btn btn--secondary btn--sm">Управлять</a>
          </div>
        `;
      } else {
        numbersList.innerHTML = numbers.map(n => {
          const messengerBadges = n.messengers.map(m => `
            <span class="messenger-icon-badge messenger-icon-badge--${m}">${m.slice(0, 2)}</span>
          `).join('');

          const statusLabel = n.status === 'active' 
            ? '<span style="color: var(--success); font-size: var(--fs-xs);">● Активен</span>'
            : '<span style="color: var(--warning); font-size: var(--fs-xs);">○ Ожидание</span>';

          return `
            <div class="number-item">
              <div class="number-item__info">
                <div style="font-size: var(--fs-xl);">NM</div>
                <div>
                  <div class="number-item__phone">${n.phone}</div>
                  <div class="number-item__label">${n.label || 'Рабочий'}</div>
                </div>
              </div>
              <div class="flex items-center gap-3">
                <div class="messenger-icons">
                  ${messengerBadges}
                </div>
                <div>
                  ${statusLabel}
                </div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

  } catch (err) {
    console.error('Failed to load dashboard data:', err);
    App.showToast('Ошибка', 'Не удалось загрузить данные дашборда', 'error');
  }

  // ---- Load Company and Employees ----
  loadCompanyProfile();
  loadEmployees();
});

// ---- Company Profiles Management ----
let companiesList = [];
let activeCompanyId = null;
let currentEditingId = null;

async function loadCompanyProfile() {
  try {
    const data = await Storage.apiCall('/api/company');
    companiesList = data.companies || [];
    activeCompanyId = data.activeCompanyId || '';
    
    renderCompanySelect();
    
    if (activeCompanyId && companiesList.length > 0) {
      const active = companiesList.find(c => c.id === activeCompanyId);
      if (active) {
        currentEditingId = active.id;
        Storage.setCompany(active);
        document.getElementById('company-select').value = active.id;
        document.getElementById('company-name').value = active.name || '';
        document.getElementById('company-industry').value = active.industry || '';
        document.getElementById('company-description').value = active.description || '';
        document.getElementById('company-values').value = active.values || '';
        document.getElementById('delete-company-btn').style.display = 'none'; // companies are single per role now
        return;
      }
    }
    
    createNewCompanyProfile();
  } catch (err) {
    console.error('Failed to load company profile:', err);
    App.showToast('Ошибка', 'Не удалось загрузить профиль компании', 'error');
  }
}

function renderCompanySelect() {
  const select = document.getElementById('company-select');
  if (!select) return;
  
  let html = companiesList.map(c => `
    <option value="${c.id}">${c.name || 'Без названия'}</option>
  `).join('');
  
  select.innerHTML = html;
  
  if (currentEditingId) {
    select.value = currentEditingId;
  }
}

async function onCompanySelectChange() {
  // Legacy handler: single company bound to token now
}

function createNewCompanyProfile() {
  currentEditingId = null;
  document.getElementById('company-name').value = '';
  document.getElementById('company-industry').value = '';
  document.getElementById('company-description').value = '';
  document.getElementById('company-values').value = '';
  document.getElementById('delete-company-btn').style.display = 'none';
}

async function saveCompanyProfile() {
  const name = document.getElementById('company-name').value.trim();
  const industry = document.getElementById('company-industry').value.trim();
  const description = document.getElementById('company-description').value.trim();
  const values = document.getElementById('company-values').value.trim();
  
  if (!name) {
    App.showToast('Ошибка', 'Название компании обязательно', 'error');
    return;
  }
  
  const statusDiv = document.getElementById('company-status');
  if (statusDiv) statusDiv.textContent = 'Сохранение...';
  
  try {
    const payload = { name, industry, description, values };
    
    const data = await Storage.apiCall('/api/company', 'POST', payload);
    if (data.success) {
      companiesList = data.companies || [];
      activeCompanyId = data.activeCompanyId || '';
      currentEditingId = data.company.id;
      
      Storage.setCompany(data.company);
      renderCompanySelect();
      
      if (statusDiv) statusDiv.textContent = 'Сохранено успешно';
      App.showToast('Сохранено', 'Профиль компании успешно сохранен!', 'success');
      
      setTimeout(() => {
        if (statusDiv) statusDiv.textContent = '';
      }, 3000);
    }
  } catch (err) {
    console.error('Failed to save company profile:', err);
    if (statusDiv) statusDiv.textContent = 'Ошибка сохранения';
    App.showToast('Ошибка', 'Не удалось сохранить профиль компании', 'error');
  }
}

async function deleteCurrentCompanyProfile() {
  // Legacy handler
}

// Bind to window for HTML inline event listeners
window.loadCompanyProfile = loadCompanyProfile;
window.onCompanySelectChange = onCompanySelectChange;
window.createNewCompanyProfile = createNewCompanyProfile;
window.saveCompanyProfile = saveCompanyProfile;
window.deleteCurrentCompanyProfile = deleteCurrentCompanyProfile;

// ---- Employee Management ----
let employeesList = [];

async function loadEmployees() {
  try {
    employeesList = await Storage.apiCall('/api/employees');
    renderEmployeesList();
  } catch (err) {
    console.error('Failed to load employees:', err);
  }
}

function renderEmployeesList() {
  const container = document.getElementById('employees-list');
  const countBadge = document.getElementById('employees-count');
  if (!container) return;
  
  if (countBadge) countBadge.textContent = `${employeesList.length} сотрудников`;

  if (employeesList.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: var(--space-6); color: var(--text-muted); font-size: var(--fs-sm);">
        Нет добавленных сотрудников. Заполните форму выше, чтобы начать.
      </div>
    `;
    return;
  }

  container.innerHTML = employeesList.map(emp => {
    const messengerBadges = [];
    if (emp.phone) messengerBadges.push(`<span class="messenger-icon-badge messenger-icon-badge--whatsapp" style="font-size: 10px;">WA</span>`);
    if (emp.telegram) messengerBadges.push(`<span class="messenger-icon-badge messenger-icon-badge--telegram" style="font-size: 10px;">TG</span>`);

    return `
      <div class="number-item" style="padding: var(--space-3) var(--space-4);">
        <div class="number-item__info">
          <div class="avatar avatar--sm" style="cursor: pointer;" onclick="window.location.href='employee-profile.html?id=${emp.id}'">${App.getInitials(emp.name)}</div>
          <div style="cursor: pointer;" onclick="window.location.href='employee-profile.html?id=${emp.id}'">
            <div style="font-weight: var(--fw-semibold); font-size: var(--fs-sm);">${emp.name}</div>
            <div style="font-size: 11px; color: var(--text-tertiary);">${emp.role}${emp.email ? ' • ' + emp.email : ''}</div>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <div class="flex gap-1">${messengerBadges.join('')}</div>
          <button class="btn btn--ghost btn--sm" onclick="deleteEmployee('${emp.id}')" style="color: var(--error); padding: 2px 8px; font-size: 11px;">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

async function deleteEmployee(id) {
  if (!confirm('Удалить этого сотрудника? Все его оценки будут также удалены.')) return;
  try {
    await Storage.apiCall(`/api/employees/${id}`, 'DELETE');
    App.showToast('Удалено', 'Сотрудник удален из базы', 'success');
    loadEmployees();
  } catch (err) {
    App.showToast('Ошибка', 'Не удалось удалить сотрудника', 'error');
  }
}

// Form submit handler
document.addEventListener('DOMContentLoaded', () => {
  const empForm = document.getElementById('form-add-employee');
  if (empForm) {
    empForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('emp-name').value.trim();
      const role = document.getElementById('emp-role').value.trim();
      const phone = document.getElementById('emp-phone').value.trim();
      const telegram = document.getElementById('emp-telegram').value.trim();
      const email = document.getElementById('emp-email').value.trim();

      if (!name || !role) {
        App.showToast('Ошибка', 'Имя и должность обязательны', 'error');
        return;
      }

      try {
        await Storage.apiCall('/api/employees', 'POST', { name, role, phone, telegram, email });
        App.showToast('Сотрудник добавлен', `${name} добавлен в базу компании`, 'success');
        empForm.reset();
        loadEmployees();
      } catch (err) {
        App.showToast('Ошибка', 'Не удалось сохранить сотрудника', 'error');
      }
    });
  }
});

function renderDashboardTasks(tasks) {
  const container = document.getElementById('dashboard-tasks-list');
  const countBadge = document.getElementById('dashboard-tasks-count');
  if (!container) return;

  if (countBadge) countBadge.textContent = `${tasks.length} всего`;

  if (tasks.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: var(--space-6); color: var(--text-muted); font-size: var(--fs-sm);">
        Задачи из переписок пока не обнаружены.
      </div>
    `;
    return;
  }

  const badgeMap = {
    detected: { class: 'badge--warning', label: 'Новая (ИИ)' },
    completed: { class: 'badge--success', label: 'Выполнена' },
    failed: { class: 'badge--error', label: 'Не выполнена' }
  };

  container.innerHTML = tasks.map(task => {
    const badge = badgeMap[task.status] || { class: 'badge--neutral', label: task.status || 'Обнаружена' };
    const dateStr = App.formatDate(task.createdAt);
    const dueDateStr = task.dueDate ? `Срок: ${App.formatDate(task.dueDate)}` : 'Срок: не указан';
    
    let actionsHTML = '';
    if (task.status === 'detected' || !task.status) {
      actionsHTML = `
        <div class="flex gap-2" style="margin-top: var(--space-2);">
          <button class="btn btn--success btn--sm" onclick="updateDashboardTaskStatus('${task.id}', 'completed')">Выполнил</button>
          <button class="btn btn--danger btn--sm" onclick="updateDashboardTaskStatus('${task.id}', 'failed')">Не выполнил</button>
        </div>
      `;
    } else {
      actionsHTML = `
        <div class="flex gap-2" style="margin-top: var(--space-2);">
          <button class="btn btn--ghost btn--sm" onclick="updateDashboardTaskStatus('${task.id}', 'detected')" style="font-size: 11px; padding: 2px 8px;">Сбросить в ожидание</button>
        </div>
      `;
    }

    return `
      <div class="number-item" style="padding: var(--space-4); flex-direction: column; align-items: flex-start; gap: var(--space-2);">
        <div class="flex justify-between items-center w-full">
          <div style="font-weight: var(--fw-semibold); font-size: var(--fs-md);">${task.title}</div>
          <span class="badge ${badge.class}">${badge.label}</span>
        </div>
        <div style="font-size: var(--fs-xs); color: var(--text-secondary); line-height: 1.4;">
          Исполнитель: <strong>${task.assignedToName || 'Не назначен'}</strong> &bull; Постановщик: ${task.assignedByName || 'Не указан'}
        </div>
        <div style="font-size: var(--fs-xs); color: var(--text-tertiary); display: flex; gap: var(--space-4);">
          <span>Создана: ${dateStr}</span>
          <span>${dueDateStr}</span>
          <span>Канал: ${task.channel || 'Чат'}</span>
        </div>
        ${actionsHTML}
      </div>
    `;
  }).join('');
}

async function updateDashboardTaskStatus(taskId, status) {
  try {
    await Storage.apiCall(`/api/tasks/${taskId}/status`, 'POST', { status });
    App.showToast('Статус обновлен', 'Статус задачи изменен, статистика пересчитана.', 'success');
    
    // Refresh task list
    const tasks = await Storage.getTasks().catch(() => []);
    renderDashboardTasks(tasks);
    
    // Also update task count in stats card if exists
    const analytics = await Storage.getTeamAnalytics().catch(() => null);
    const statTasks = document.getElementById('stat-tasks');
    if (statTasks && analytics) {
      statTasks.textContent = (analytics.totalTasks ?? 0) + ' задач учтено';
    }
  } catch (err) {
    App.showToast('Ошибка', 'Не удалось обновить статус задачи', 'error');
  }
}

window.updateDashboardTaskStatus = updateDashboardTaskStatus;
window.loadEmployees = loadEmployees;
window.deleteEmployee = deleteEmployee;
