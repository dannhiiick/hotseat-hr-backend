/* ============================================
   APP.JS — Общая логика приложения
   ============================================ */

const App = {
  // ---- Init ----
  init() {
    this.initNavigation();
    this.initToasts();
    this.initModals();
    this.initAnimations();
    Storage.seedDemoData();
    localStorage.removeItem('hs_api_key');
  },

  // ---- Navigation ----
  initNavigation() {
    // Mobile menu toggle
    const toggle = document.querySelector('.nav__mobile-toggle');
    const links = document.querySelector('.nav__links');
    if (toggle && links) {
      toggle.addEventListener('click', () => {
        links.classList.toggle('nav__links--open');
        toggle.setAttribute('aria-expanded', links.classList.contains('nav__links--open'));
      });
    }

    // Active link highlight
    const currentPage = window.location.pathname.split('/').pop() || 'index.html';
    document.querySelectorAll('.nav__link, .sidebar__link').forEach(link => {
      const href = link.getAttribute('href');
      if (href === currentPage) {
        link.classList.add('nav__link--active', 'sidebar__link--active');
      }
    });
  },

  // ---- Toast Notifications ----
  initToasts() {
    if (!document.querySelector('.toast-container')) {
      const container = document.createElement('div');
      container.className = 'toast-container';
      container.id = 'toast-container';
      document.body.appendChild(container);
    }
  },

  showToast(title, text, type = 'info', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;

    toast.innerHTML = `
      <div class="toast__message">
        <div class="toast__title">${title}</div>
        <div class="toast__text">${text}</div>
      </div>
      <button class="toast__close" onclick="this.closest('.toast').remove()">x</button>
    `;

    container.appendChild(toast);

    if (duration > 0) {
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(100%)';
        toast.style.transition = 'all 300ms ease';
        setTimeout(() => toast.remove(), 300);
      }, duration);
    }

    return toast;
  },

  // ---- Modals ----
  initModals() {
    document.addEventListener('click', (e) => {
      // Close modal on overlay click
      if (e.target.classList.contains('modal-overlay')) {
        this.closeModal(e.target.id);
      }
      // Close modal button
      if (e.target.closest('.modal__close')) {
        const overlay = e.target.closest('.modal-overlay');
        if (overlay) this.closeModal(overlay.id);
      }
    });

    // Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.active').forEach(m => {
          this.closeModal(m.id);
        });
      }
    });
  },

  openModal(id) {
    const modal = document.getElementById(id);
    if (modal) {
      modal.classList.add('active');
      document.body.classList.add('no-scroll');
    }
  },

  closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) {
      modal.classList.remove('active');
      document.body.classList.remove('no-scroll');
    }
  },

  // ---- Animations (Intersection Observer) ----
  initAnimations() {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('animate-fade-up');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });

    document.querySelectorAll('[data-animate]').forEach(el => {
      observer.observe(el);
    });
  },

  // ---- Utility: Format date ----
  formatDate(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  },

  formatTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  },

  formatDuration(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h} ч ${m} мин`;
    return `${m} мин`;
  },

  // ---- Utility: Get initials ----
  getInitials(name) {
    if (!name) return '?';
    return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
  },

  // ---- Utility: Render avatar ----
  renderAvatar(name, size = '') {
    const sizeClass = size ? `avatar--${size}` : '';
    return `<div class="avatar ${sizeClass}">${this.getInitials(name)}</div>`;
  },

  // ---- Utility: Status badge ----
  renderStatusBadge(status) {
    const map = {
      active: { class: 'badge--success', label: 'Активен', dot: 'badge-dot--success' },
      pending: { class: 'badge--warning', label: 'Ожидание', dot: 'badge-dot--warning' },
      error: { class: 'badge--error', label: 'Ошибка', dot: 'badge-dot--error' },
      completed: { class: 'badge--info', label: 'Завершена', dot: 'badge-dot--info' },
      in_progress: { class: 'badge--success', label: 'В процессе', dot: 'badge-dot--success' },
    };
    const s = map[status] || { class: 'badge--neutral', label: status, dot: '' };
    return `<span class="badge ${s.class}"><span class="badge-dot ${s.dot} ${status === 'active' ? 'badge-dot--pulse' : ''}"></span>${s.label}</span>`;
  },

  // ---- Verdict badge ----
  renderVerdictBadge(verdict) {
    const map = {
      'допустимо': { class: 'badge--success', icon: 'OK' },
      'требует_корректировки': { class: 'badge--warning', icon: '!' },
      'нарушение': { class: 'badge--error', icon: 'x' },
    };
    const v = map[verdict] || { class: 'badge--neutral', icon: '?' };
    return `<span class="badge ${v.class}">${v.icon} ${verdict}</span>`;
  },

  // ---- Auth guard ----
  requireAuth() {
    if (!Storage.isAuthenticated()) {
      window.location.href = 'auth.html';
      return false;
    }
    return true;
  },

  // ---- Navigation rendering for app pages ----
  renderAppNav() {
    const user = Storage.getUser();
    const isAdmin = user?.role === 'admin';
    const links = isAdmin ? `
      <li><a href="dashboard.html" class="nav__link">Дашборд</a></li>
      <li><a href="onboarding.html" class="nav__link">Обучение</a></li>
      <li><a href="numbers.html" class="nav__link">Номера</a></li>
      <li><a href="employees.html" class="nav__link">Сотрудники</a></li>
      <li><a href="chat.html" class="nav__link">Чат</a></li>
      <li><a href="team-analytics.html" class="nav__link">Аналитика</a></li>
    ` : `
      <li><a href="employee-profile.html?id=${user?.id}" class="nav__link">Мой профиль</a></li>
      <li><a href="chat.html" class="nav__link">Чат</a></li>
    `;

    return `
    <nav class="nav">
      <div class="nav__inner">
        <a href="dashboard.html" class="nav__logo">
          <div class="nav__logo-icon">ГС</div>
          <span>Горячий стул</span>
        </a>
        <ul class="nav__links">
          ${links}
        </ul>
        <div class="nav__actions">
          <span style="font-size: var(--fs-sm); color: var(--text-secondary);">${user?.name || 'Пользователь'} (${isAdmin ? 'Руководитель' : 'Сотрудник'})</span>
          <div class="avatar avatar--sm" style="cursor: pointer;" onclick="Storage.logout(); window.location.href='index.html';">${App.getInitials(user?.name || 'П')}</div>
        </div>
        <button class="nav__mobile-toggle" aria-label="Меню">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 12h18M3 6h18M3 18h18"/>
          </svg>
        </button>
      </div>
    </nav>`;
  },

  renderSidebar(activePage) {
    const user = Storage.getUser();
    const isAdmin = user?.role === 'admin';
    
    // Set up placeholder for sessions if admin
    setTimeout(async () => {
      if (!isAdmin) return;
      const sessionsContainer = document.getElementById('sidebar-sessions-list');
      if (!sessionsContainer) return;
      try {
        const sessions = await Storage.getSessions();
        const completed = sessions.filter(s => s.status === 'completed').slice(0, 5);
        if (completed.length > 0) {
          sessionsContainer.innerHTML = completed.map(s => `
            <a href="report.html?id=${s.id}" class="sidebar__link">
              <span class="sidebar__icon">RP</span>
              <span class="truncate">${s.name}</span>
            </a>
          `).join('');
        } else {
          sessionsContainer.innerHTML = '<div style="padding: var(--space-3); color: var(--text-muted); font-size: var(--fs-sm);">Нет сессий</div>';
        }
      } catch (err) {
        sessionsContainer.innerHTML = '<div style="padding: var(--space-3); color: var(--text-muted); font-size: var(--fs-sm);">Ошибка загрузки</div>';
      }
    }, 0);

    const pages = isAdmin ? [
      { href: 'dashboard.html', icon: 'DB', label: 'Дашборд' },
      { href: 'onboarding.html', icon: 'ED', label: 'Обучение' },
      { href: 'numbers.html', icon: 'NM', label: 'Номера' },
      { href: 'employees.html', icon: 'EP', label: 'Сотрудники' },
      { href: 'chat.html', icon: 'CH', label: 'Чат' },
      { href: 'team-analytics.html', icon: 'TA', label: 'Аналитика' },
    ] : [
      { href: `employee-profile.html?id=${user?.id}`, icon: 'PR', label: 'Мой профиль' },
      { href: 'chat.html', icon: 'CH', label: 'Чат' }
    ];

    return `
    <aside class="sidebar">
      <div class="sidebar__section">
        <div class="sidebar__title">Навигация</div>
        ${pages.map(p => {
          const isActive = activePage === p.href || (p.href.startsWith('employee-profile.html') && activePage.startsWith('employee-profile.html'));
          return `
            <a href="${p.href}" class="sidebar__link ${isActive ? 'sidebar__link--active' : ''}">
              <span class="sidebar__icon">${p.icon}</span>
              ${p.label}
            </a>
          `;
        }).join('')}
      </div>
      ${isAdmin ? `
      <div class="sidebar__section">
        <div class="sidebar__title">Последние сессии</div>
        <div id="sidebar-sessions-list">
          <div style="padding: var(--space-3); color: var(--text-muted); font-size: var(--fs-sm);">Загрузка...</div>
        </div>
      </div>
      ` : ''}
      <div class="sidebar__section">
        <div class="sidebar__title">Настройки</div>
        <a href="#" class="sidebar__link" onclick="App.openApiKeyModal(); return false;">
          <span class="sidebar__icon">AI</span>
          Gemini API
        </a>
      </div>
    </aside>`;
  },

  // ---- API Key Modal ----
  openApiKeyModal() {
    const existing = document.getElementById('api-key-modal');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'api-key-modal';
    overlay.className = 'modal-overlay active';
    overlay.innerHTML = `
      <div class="modal">
        <div class="modal__header">
          <h3 class="modal__title">Gemini API</h3>
          <button class="modal__close">x</button>
        </div>
        <p style="font-size: var(--fs-sm); color: var(--text-tertiary); margin-bottom: var(--space-4);">
          Ключ Gemini настраивается администратором в Render: сервис hotseat-hr → Environment → GEMINI_API_KEY.
          Не вставляйте секретный ключ в браузер. Без ключа остаётся локальный эвристический анализ.
        </p>
        <p id="gemini-api-status" class="form-hint">Проверяем подключение…</p>
        <div class="modal__footer">
          <button class="btn btn--primary" onclick="App.closeModal('api-key-modal')">Понятно</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const status = document.getElementById('gemini-api-status');
    fetch('/api/settings/apikey/status')
      .then(response => {
        if (!response.ok) throw new Error(`Status check failed (${response.status})`);
        return response.json();
      })
      .then(data => {
        if (!status) return;
        status.textContent = data.configured
          ? `Подключён: ${data.provider} (${data.model}).`
          : 'Ключ не настроен. Работает локальный резервный анализ.';
      })
      .catch(error => {
        if (!status) return;
        status.textContent = 'Не удалось проверить статус Gemini API.';
        console.error('[Gemini] Status check failed:', error);
      });
  },
};

// Init on DOM ready
document.addEventListener('DOMContentLoaded', () => App.init());
