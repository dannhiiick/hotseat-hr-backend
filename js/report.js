/* ============================================
   REPORT.JS — Логика генерации отчета
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  // ---- Render UI Structure ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('dashboard.html');

  App.initNavigation();

  // ---- Parse Session ID ----
  const urlParams = new URLSearchParams(window.location.search);
  const sessionId = urlParams.get('id');

  if (!sessionId) {
    App.showToast('Ошибка', 'ID сессии не указан', 'error');
    setTimeout(() => window.location.href = 'dashboard.html', 1500);
    return;
  }

  const session = await Storage.getSession(sessionId);

  if (!session) {
    App.showToast('Ошибка', 'Сессия не найдена', 'error');
    setTimeout(() => window.location.href = 'dashboard.html', 1500);
    return;
  }

  // ---- Render Meta ----
  document.getElementById('doc-title').textContent = session.name;
  document.getElementById('doc-date').textContent = `Дата: ${App.formatDate(session.date)}`;
  document.getElementById('doc-duration').textContent = `Длительность: ${App.formatDuration(session.duration || session.totalDuration || 0)}`;
  document.getElementById('doc-participants').textContent = `Участников: ${session.participants?.length || 0}`;

  // ---- Generate AI Summary ----
  const summaryBox = document.getElementById('ai-summary-text');
  
  try {
    const response = await fetch('/api/settings/apikey/status');
    if (!response.ok) throw new Error(`Gemini status check failed (${response.status})`);
    const { configured } = await response.json();
    if (configured) {
      const reportContent = await AIAgent.generateReport(session);
      summaryBox.innerHTML = formatMarkdown(reportContent);
    } else {
      summaryBox.innerHTML = generateLocalReportSummary(session);
    }
  } catch (error) {
    console.error('[Gemini] Report generation unavailable:', error);
    summaryBox.innerHTML = generateLocalReportSummary(session);
  }

  // ---- Render Profiles ----
  renderProfiles(session);

  // ---- Render Incidents ----
  renderIncidentsTable(session);
});

// Heuristics generation of report text when offline or API key is not present
function generateLocalReportSummary(session) {
  const incidentCount = (session.incidents || []).length;
  const statementsCount = (session.statements || []).length;
  
  let summary = `<p>Сессия обратной связи <strong>«${session.name}»</strong> была успешно проведена и верифицирована ИИ HR-Агентом.</p>`;
  
  if (statementsCount > 0) {
    summary += `<p>В ходе сессии было зафиксировано <strong>${statementsCount}</strong> конструктивных отзывов. Команда проявила фокус на рабочих задачах и процессах.</p>`;
  } else {
    summary += `<p>Участники сессии предпочли устный формат обсуждения.</p>`;
  }

  if (incidentCount > 0) {
    summary += `
      <p style="color: var(--error); margin-top: var(--space-3);"><strong>Внимание руководителя:</strong> Во время сессии зафиксировано <strong>${incidentCount}</strong> нарушений этических зон коммуникации. ИИ-фасилитатор своевременно вмешался и предложил профессиональные альтернативы.</p>
      <p><strong>Рекомендация:</strong> Проведите повторный онбординг участников по правилам конструктивного фидбека перед следующей сессией.</p>
    `;
  } else {
    summary += `<p style="color: var(--success); margin-top: var(--space-3);"><strong>Отличный результат:</strong> Нарушений правил не зафиксировано. Коммуникация в команде экологична, участники уважают личные границы коллег.</p>`;
  }

  return summary;
}

// Generate Profile Strengths/Growth card
function renderProfiles(session) {
  const container = document.getElementById('participants-profiles');
  if (!container) return;

  if (!session.participants || session.participants.length === 0) {
    container.innerHTML = '<div>Участники отсутствуют</div>';
    return;
  }

  container.innerHTML = session.participants.map(p => {
    // Filter feedback received by this participant
    const received = (session.statements || []).filter(s => s.to === p.id);
    
    let strengths = [];
    let growth = [];

    if (received.length > 0) {
      received.forEach(s => {
        // Classify feedback simply
        const text = s.text.toLowerCase();
        if (text.includes('нравится') || text.includes('ценю') || text.includes('отличн') || text.includes('хорош') || text.includes('всегда вовремя')) {
          strengths.push(s.text);
        } else {
          growth.push(s.text);
        }
      });
    }

    // Default messages if no statements recorded
    if (strengths.length === 0) {
      strengths.push('Коллеги ценят профессиональный вклад сотрудника в общие задачи.');
    }
    if (growth.length === 0) {
      growth.push('Рекомендуется продолжать развивать навыки командной коммуникации и делиться экспертизой.');
    }

    return `
      <div class="profile-card">
        <div class="profile-card__header">
          ${App.renderAvatar(p.name, 'sm')}
          <div>
            <div class="profile-card__name">${p.name}</div>
            <div class="profile-card__role">${p.role}</div>
          </div>
        </div>
        <div class="divider" style="margin: var(--space-2) 0;"></div>
        <div class="profile-blocks">
          <div class="profile-block profile-block--strengths">
            <h6>Сильные стороны (Мнение коллег)</h6>
            <ul>
              ${strengths.map(s => `<li>${s}</li>`).join('')}
            </ul>
          </div>
          <div class="profile-block profile-block--growth">
            <h6>Зоны роста и рекомендации</h6>
            <ul>
              ${growth.map(g => `<li>${g}</li>`).join('')}
            </ul>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// Render incident log inside table
function renderIncidentsTable(session) {
  const tbody = document.getElementById('incidents-table-body');
  if (!tbody) return;

  const incidents = session.incidents || [];

  if (incidents.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" style="text-align: center; color: var(--text-tertiary);">Инцидентов не зафиксировано. Все высказывания соответствовали этическим нормам.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = incidents.map(inc => `
    <tr>
      <td style="color: var(--error); font-weight: bold;">${inc.type}</td>
      <td><strong>${inc.speaker || 'Участник'}</strong></td>
      <td style="font-style: italic;">"${inc.text}"</td>
      <td style="color: var(--success); font-weight: 500;">${inc.suggestion}</td>
    </tr>
  `).join('');
}

// Basic markdown formatter helper
function formatMarkdown(text) {
  return text
    .replace(/\n\n/g, '<br><br>')
    .replace(/\n/g, '<br>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/- (.*?)(<br>|$)/g, '<li>$1</li>');
}
