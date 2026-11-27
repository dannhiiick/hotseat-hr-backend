/* ============================================
   EMPLOYEES.JS — Логика списка сотрудников
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  // ---- Render UI Structure ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('employees.html');

  App.initNavigation();

  // ---- State ----
  let employeesList = [];
  let profilesMap = {}; // userId -> profile data

  const gridContainer = document.getElementById('employees-grid-container');
  const countBadge = document.getElementById('employees-count-badge');
  const searchInput = document.getElementById('employee-search');
  const addForm = document.getElementById('employees-modal-form');

  // Load employees and profiles
  async function loadEmployeesData() {
    if (gridContainer) gridContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: var(--space-8);">Загрузка сотрудников...</div>';
    
    try {
      employeesList = await Storage.apiCall('/api/employees');
      
      // Fetch profiles in parallel to get scores and strengths
      const profilePromises = employeesList.map(async emp => {
        try {
          const profile = await Storage.apiCall(`/api/users/${emp.id}/profile`);
          profilesMap[emp.id] = profile;
        } catch (err) {
          console.warn(`Could not load profile for employee ${emp.id}`);
        }
      });
      
      await Promise.all(profilePromises);
      renderGrid();
    } catch (err) {
      console.error('Failed to load employees data:', err);
      if (gridContainer) gridContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--error); padding: var(--space-8);">Ошибка при загрузке данных сотрудников</div>';
    }
  }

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

  function renderGrid(filterText = '') {
    if (!gridContainer) return;
    const lowerFilter = filterText.toLowerCase();

    const filtered = employeesList.filter(emp => 
      emp.name.toLowerCase().includes(lowerFilter) || 
      emp.role.toLowerCase().includes(lowerFilter)
    );

    if (countBadge) countBadge.textContent = `${filtered.length} сотрудников`;

    if (filtered.length === 0) {
      gridContainer.innerHTML = `
        <div style="grid-column: 1/-1; text-align: center; padding: var(--space-8); color: var(--text-muted);">
          Сотрудники не найдены
        </div>
      `;
      return;
    }

    gridContainer.innerHTML = filtered.map(emp => {
      const profile = profilesMap[emp.id];
      const avgScore = profile ? calculateAverageScore(profile) : 0.5;
      const scoreClass = getScoreColorClass(avgScore);
      const totalSessions = profile ? profile.totalSessionsParticipated : 0;
      const totalFeedback = profile ? profile.totalFeedbackReceived : 0;

      const strengthsTags = profile && profile.strengths && profile.strengths.length > 0
        ? profile.strengths.map(s => `<span class="tag tag--strength truncate" style="max-width: 110px;">${s}</span>`).join('')
        : '<span style="color: var(--text-muted); font-size: 11px;">Нет данных</span>';

      return `
        <div class="employee-card" onclick="window.location.href='employee-profile.html?id=${emp.id}'">
          <div class="employee-card__header">
            ${App.renderAvatar(emp.name, 'md')}
            <div class="truncate" style="flex: 1;">
              <div class="employee-card__name truncate">${emp.name}</div>
              <div class="employee-card__role truncate">${emp.role}</div>
            </div>
            <div class="score-badge ${scoreClass}" style="width: 38px; height: 38px; font-size: var(--fs-xs); margin: 0;">
              ${avgScore.toFixed(1)}
            </div>
          </div>
          
          <div style="margin-bottom: var(--space-4);">
            <div style="font-size: 10px; color: var(--text-tertiary); text-transform: uppercase; margin-bottom: var(--space-2); font-weight: bold;">Сильные стороны</div>
            <div class="tags-list">
              ${strengthsTags}
            </div>
          </div>

          <div class="employee-card__stats">
            <div>
              <div style="color: var(--text-tertiary);">Сессий</div>
              <div class="employee-card__stat-val">${totalSessions}</div>
            </div>
            <div>
              <div style="color: var(--text-tertiary);">Отзывов</div>
              <div class="employee-card__stat-val">${totalFeedback}</div>
            </div>
          </div>
          <button class="btn btn--secondary btn--sm w-full" style="margin-top: var(--space-3);" onclick="event.stopPropagation(); window.location.href='chat.html?to=${emp.id}'">Написать</button>
        </div>
      `;
    }).join('');
  }

  // Search input listener
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      renderGrid(e.target.value);
    });
  }

  // Add employee form submit handler
  if (addForm) {
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const name = document.getElementById('emp-modal-name').value.trim();
      const role = document.getElementById('emp-modal-role').value.trim();
      const phone = document.getElementById('emp-modal-phone').value.trim();
      const telegram = document.getElementById('emp-modal-telegram').value.trim();
      const email = document.getElementById('emp-modal-email').value.trim();

      if (!name || !role) {
        App.showToast('Ошибка', 'Имя и должность обязательны', 'error');
        return;
      }

      const submitBtn = addForm.querySelector('button[type="submit"]') || document.querySelector('button[form="employees-modal-form"]');
      if (submitBtn) submitBtn.disabled = true;

      try {
        await Storage.apiCall('/api/employees', 'POST', { name, role, phone, telegram, email });
        App.showToast('Успешно', `Сотрудник ${name} добавлен в базу!`, 'success');
        addForm.reset();
        App.closeModal('modal-add-employee');
        await loadEmployeesData();
      } catch (err) {
        App.showToast('Ошибка', err.message || 'Не удалось сохранить сотрудника', 'error');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  await loadEmployeesData();
});
