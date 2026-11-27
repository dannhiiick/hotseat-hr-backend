/* ============================================
   CHAT.JS — Внутренний чат с AI-анализом
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  if (!App.requireAuth()) return;

  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('chat.html');

  App.initNavigation();

  const currentUser = Storage.getUser();
  const conversationListEl = document.getElementById('conversation-list');
  const conversationsCountEl = document.getElementById('chat-conversations-count');
  const searchInput = document.getElementById('conversation-search');
  const refreshBtn = document.getElementById('chat-refresh-btn');
  const messagesListEl = document.getElementById('messages-list');
  const activeTitleEl = document.getElementById('active-chat-title');
  const activeSubtitleEl = document.getElementById('active-chat-subtitle');
  const activeAvatarEl = document.getElementById('active-chat-avatar');
  const activeStatusEl = document.getElementById('active-chat-status');
  const analysisPanelEl = document.getElementById('analysis-panel');
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-message-input');
  const sendBtn = document.getElementById('chat-send-btn');
  const composerHint = document.getElementById('chat-composer-hint');

  let conversations = [];
  let activeConversation = null;
  let messages = [];
  let pollingTimer = null;

  function escapeHTML(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTime(dateStr) {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  function getStatusBadge(status) {
    const map = {
      approved: { class: 'badge--success', label: 'Доставлено' },
      needs_correction: { class: 'badge--warning', label: 'С корректировкой' },
      rejected: { class: 'badge--error', label: 'Остановлено ИИ' }
    };
    const item = map[status] || { class: 'badge--neutral', label: status || 'Проверено' };
    return `<span class="badge ${item.class}">${item.label}</span>`;
  }

  function getVerdictBadge(analysis) {
    if (!analysis?.verdict) return '<span class="badge badge--neutral">Без анализа</span>';
    return App.renderVerdictBadge(analysis.verdict);
  }

  function conversationPreview(conversation) {
    const last = conversation.lastMessage;
    if (!last) return 'Нет сообщений';
    if (last.status === 'rejected') return 'Сообщение остановлено ИИ';
    return last.text || 'Сообщение';
  }

  function renderConversations() {
    if (!conversationListEl) return;

    const query = (searchInput?.value || '').trim().toLowerCase();
    const filtered = conversations.filter(item => item.title.toLowerCase().includes(query));

    if (conversationsCountEl) conversationsCountEl.textContent = String(filtered.length);

    if (filtered.length === 0) {
      conversationListEl.innerHTML = `
        <div class="chat-empty-state" style="padding: var(--space-6) 0;">
          <div class="chat-empty-text">Диалоги не найдены</div>
        </div>
      `;
      return;
    }

    conversationListEl.innerHTML = filtered.map(conversation => {
      const isActive = activeConversation?.id === conversation.id;
      const initials = conversation.type === 'group' ? 'КО' : App.getInitials(conversation.title);
      const preview = conversationPreview(conversation);
      const warningBadge = conversation.rejectedCount > 0
        ? `<span class="badge badge--error">${conversation.rejectedCount}</span>`
        : conversation.needsCorrectionCount > 0
          ? `<span class="badge badge--warning">${conversation.needsCorrectionCount}</span>`
          : '';

      return `
        <button class="chat-conversation-item ${isActive ? 'active' : ''}" data-conversation-id="${escapeHTML(conversation.id)}">
          <div class="avatar avatar--sm">${escapeHTML(initials)}</div>
          <div class="chat-conversation-main">
            <div class="chat-conversation-title truncate">${escapeHTML(conversation.title)}</div>
            <div class="chat-conversation-preview truncate">${escapeHTML(preview)}</div>
          </div>
          <div class="chat-conversation-meta">
            <span>${conversation.lastMessage ? formatTime(conversation.lastMessage.createdAt) : ''}</span>
            ${warningBadge}
          </div>
        </button>
      `;
    }).join('');
  }

  function renderActiveHeader() {
    if (!activeConversation) {
      activeTitleEl.textContent = 'Выберите диалог';
      activeSubtitleEl.textContent = 'История сообщений появится здесь';
      activeAvatarEl.textContent = 'ЧТ';
      activeStatusEl.innerHTML = '';
      sendBtn.disabled = true;
      return;
    }

    activeTitleEl.textContent = activeConversation.title;
    activeAvatarEl.textContent = activeConversation.type === 'group' ? 'КО' : App.getInitials(activeConversation.title);
    activeSubtitleEl.textContent = activeConversation.type === 'group'
      ? `${activeConversation.participants?.length || 0} участников`
      : activeConversation.participants?.[0]?.position || 'Личный диалог';

    activeStatusEl.innerHTML = `
      <span class="badge badge--neutral">${activeConversation.totalMessages || 0} сообщений</span>
      ${activeConversation.needsCorrectionCount ? `<span class="badge badge--warning">${activeConversation.needsCorrectionCount} корректировок</span>` : ''}
      ${activeConversation.rejectedCount ? `<span class="badge badge--error">${activeConversation.rejectedCount} стопов</span>` : ''}
    `;
    sendBtn.disabled = false;
  }

  function renderMessages() {
    if (!messagesListEl) return;

    if (!activeConversation) {
      messagesListEl.innerHTML = `
        <div class="chat-empty-state">
          <div class="chat-empty-title">Диалог не выбран</div>
          <div class="chat-empty-text">Выберите общий чат команды или личный диалог.</div>
        </div>
      `;
      return;
    }

    if (messages.length === 0) {
      messagesListEl.innerHTML = `
        <div class="chat-empty-state">
          <div class="chat-empty-title">Пока пусто</div>
          <div class="chat-empty-text">Напишите первое сообщение в этот диалог.</div>
        </div>
      `;
      return;
    }

    messagesListEl.innerHTML = messages.map(message => {
      const isOwn = message.fromUserId === currentUser?.id;
      const blocked = message.status === 'rejected';
      const showAnalysis = blocked || message.status === 'needs_correction';
      const author = isOwn ? 'Вы' : (message.fromName || 'Сотрудник');
      const explanation = message.analysis?.explanation || '';
      const suggestion = message.analysis?.suggestion || '';

      return `
        <div class="chat-message-row ${isOwn ? 'is-own' : ''} ${blocked ? 'is-system-blocked' : ''}" data-message-id="${escapeHTML(message.id)}">
          <div class="avatar avatar--sm">${escapeHTML(App.getInitials(author))}</div>
          <div class="chat-message-bubble">
            <div class="chat-message-head">
              <span class="chat-message-author">${escapeHTML(author)}</span>
              <span>${formatTime(message.createdAt)}</span>
            </div>
            <div class="chat-message-text">${escapeHTML(message.text)}</div>
            <div class="chat-message-head" style="margin-top: var(--space-2); margin-bottom: 0;">
              ${getStatusBadge(message.status)}
              ${getVerdictBadge(message.analysis)}
            </div>
            ${showAnalysis ? `
              <div class="chat-message-analysis">
                ${escapeHTML(explanation)}
                ${suggestion ? `<div style="margin-top: 4px; color: var(--success);">${escapeHTML(suggestion)}</div>` : ''}
              </div>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    messagesListEl.scrollTop = messagesListEl.scrollHeight;
  }

  function renderAnalysisPanel(message) {
    if (!analysisPanelEl || !message?.analysis) return;

    const analysis = message.analysis;
    analysisPanelEl.classList.remove('hidden');
    analysisPanelEl.innerHTML = `
      <div class="chat-analysis-title">
        <span>Анализ ИИ</span>
        <span>${getStatusBadge(message.status)} ${getVerdictBadge(analysis)}</span>
      </div>
      <div class="chat-analysis-text">${escapeHTML(analysis.explanation || 'Сообщение проверено.')}</div>
      ${analysis.suggestion ? `<div class="chat-analysis-suggestion">${escapeHTML(analysis.suggestion)}</div>` : ''}
    `;
  }

  async function loadConversations(keepActive = true) {
    conversations = await Storage.getChatConversations();

    const urlParams = new URLSearchParams(window.location.search);
    const targetUserId = urlParams.get('to');
    let nextActive = keepActive && activeConversation
      ? conversations.find(item => item.id === activeConversation.id)
      : null;

    if (!nextActive && targetUserId) {
      nextActive = conversations.find(item => item.type === 'direct' && item.participants?.[0]?.id === targetUserId);
    }

    if (!nextActive) {
      nextActive = conversations.find(item => item.type === 'group') || conversations[0] || null;
    }

    activeConversation = nextActive;
    renderConversations();
    renderActiveHeader();
  }

  async function loadMessages() {
    if (!activeConversation) {
      messages = [];
      renderMessages();
      return;
    }

    messages = await Storage.getChatMessages(activeConversation.id);
    renderMessages();
  }

  async function refreshAll(keepActive = true) {
    try {
      await loadConversations(keepActive);
      await loadMessages();
    } catch (err) {
      console.error('Failed to refresh chat:', err);
      App.showToast('Ошибка', 'Не удалось загрузить чат', 'error');
    }
  }

  conversationListEl.addEventListener('click', async (event) => {
    const item = event.target.closest('.chat-conversation-item');
    if (!item) return;

    const conversationId = item.dataset.conversationId;
    activeConversation = conversations.find(conversation => conversation.id === conversationId) || null;
    analysisPanelEl.classList.add('hidden');
    renderConversations();
    renderActiveHeader();
    await loadMessages();
  });

  messagesListEl.addEventListener('click', (event) => {
    const row = event.target.closest('.chat-message-row');
    if (!row) return;
    const message = messages.find(item => item.id === row.dataset.messageId);
    if (message) renderAnalysisPanel(message);
  });

  searchInput.addEventListener('input', renderConversations);

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true;
    try {
      await refreshAll(true);
    } finally {
      refreshBtn.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!activeConversation) return;

    const text = input.value.trim();
    if (!text) return;

    sendBtn.disabled = true;
    sendBtn.textContent = 'Анализ...';
    composerHint.textContent = 'ИИ проверяет сообщение...';

    try {
      const payload = activeConversation.type === 'group'
        ? { conversationType: 'group', text }
        : { conversationType: 'direct', toUserId: activeConversation.participants?.[0]?.id, text };

      const sent = await Storage.sendChatMessage(payload);
      input.value = '';
      renderAnalysisPanel(sent);

      if (sent.status === 'rejected') {
        App.showToast('Сообщение остановлено', sent.analysis?.explanation || 'ИИ обнаружил нарушение правил', 'error', 6500);
        composerHint.textContent = 'Сообщение сохранено как инцидент и не показано другим сотрудникам.';
      } else if (sent.status === 'needs_correction') {
        App.showToast('Нужна корректировка', sent.analysis?.explanation || 'ИИ рекомендует уточнить формулировку', 'warning', 6000);
        composerHint.textContent = 'Сообщение доставлено с пометкой о корректировке.';
      } else {
        App.showToast('Отправлено', 'Сообщение проверено и доставлено.', 'success');
        composerHint.textContent = 'ИИ проверит сообщение перед доставкой.';
      }

      await refreshAll(true);
    } catch (err) {
      App.showToast('Ошибка отправки', err.message || 'Не удалось отправить сообщение', 'error');
      composerHint.textContent = 'Попробуйте отправить сообщение еще раз.';
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Отправить';
    }
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      form.requestSubmit();
    }
  });

  await refreshAll(false);

  pollingTimer = setInterval(() => {
    refreshAll(true).catch(() => {});
  }, 5000);

  window.addEventListener('beforeunload', () => {
    if (pollingTimer) clearInterval(pollingTimer);
  });
});