/* ============================================
   SESSION.JS — Логика ведения сессии (Бэкенд-интегрированная)
   ============================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // ---- Require Auth ----
  if (!App.requireAuth()) return;

  // ---- Render UI Structure ----
  const navContainer = document.getElementById('nav-container');
  const sidebarContainer = document.getElementById('sidebar-container');

  if (navContainer) navContainer.innerHTML = App.renderAppNav();
  if (sidebarContainer) sidebarContainer.innerHTML = App.renderSidebar('session.html');

  App.initNavigation();

  // ---- State ----
  let sessionState = {
    id: null,
    name: '',
    status: 'setup',
    timerDuration: 120, // default 2 mins
    participants: [],
    currentSeatIndex: 0,
    statements: [],
    incidents: [],
    totalDuration: 0,
  };

  // Timers
  let totalTimeInterval = null;
  let speakerTimeInterval = null;
  let speakerTimeRemaining = 0;

  // Last validation result holder
  let lastValidationResult = null;

  // ---- Setup View Elements ----
  const setupView = document.getElementById('setup-view');
  const activeView = document.getElementById('active-view');
  const formAddParticipant = document.getElementById('form-add-participant');
  const btnStartSession = document.getElementById('btn-start-session');
  const participantsList = document.getElementById('participants-list');
  const countBadge = document.getElementById('participants-count');

  // Load participants from company employees database automatically
  async function loadEmployeesForSetup() {
    try {
      const employees = await Storage.apiCall('/api/employees');
      sessionState.participants = employees.map(e => ({
        id: e.id,
        name: e.name,
        role: e.position || e.role || 'Сотрудник'
      }));
      renderParticipantsSetup();
    } catch (err) {
      console.warn("Failed to load employees for session setup", err);
    }
  }

  await loadEmployeesForSetup();

  // Add Participant Manually
  if (formAddParticipant) {
    formAddParticipant.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('part-name');
      const roleInput = document.getElementById('part-role');
      
      const newPart = {
        id: 'p_' + Date.now(),
        name: nameInput.value.trim(),
        role: roleInput.value.trim() || 'Сотрудник',
      };

      sessionState.participants.push(newPart);
      nameInput.value = '';
      roleInput.value = '';

      renderParticipantsSetup();
      App.showToast('Добавлен', `${newPart.name} присоединён к сессии`, 'success');
    });
  }

  function renderParticipantsSetup() {
    if (!participantsList) return;
    countBadge.textContent = `${sessionState.participants.length} участников`;

    if (sessionState.participants.length === 0) {
      participantsList.innerHTML = '<div style="font-size: var(--fs-xs); color: var(--text-muted); text-align: center; padding: var(--space-4);">Список участников пуст</div>';
      return;
    }

    participantsList.innerHTML = sessionState.participants.map(p => `
      <div class="part-item">
        <div class="part-item__info">
          <span class="part-item__name">${p.name}</span>
          <span class="part-item__role">${p.role}</span>
        </div>
        <button class="btn btn--ghost btn--sm" onclick="removeParticipantSetup('${p.id}')" style="color: var(--error); padding: 0 var(--space-2);">x</button>
      </div>
    `).join('');
  }

  window.removeParticipantSetup = function(id) {
    sessionState.participants = sessionState.participants.filter(p => p.id !== id);
    renderParticipantsSetup();
  };

  // Start Session
  if (btnStartSession) {
    btnStartSession.addEventListener('click', async () => {
      if (sessionState.participants.length < 2) {
        App.showToast('Ошибка', 'Для проведения сессии нужно минимум 2 участника', 'warning');
        return;
      }

      const nameInput = document.getElementById('session-name');
      const timerInput = document.getElementById('session-timer');

      sessionState.name = nameInput.value.trim() || 'Ретроспектива';
      sessionState.timerDuration = parseInt(timerInput.value, 10) || 120;
      sessionState.status = 'in_progress';
      sessionState.id = Storage.generateId();

      // Save initial session state to server
      try {
        await Storage.saveSession(sessionState);
      } catch (err) {
        App.showToast('Предупреждение', 'Не удалось синхронизировать сессию с сервером', 'warning');
      }

      // Show Active UI
      setupView.classList.add('hidden');
      activeView.classList.remove('hidden');

      // Initialize
      initActiveSession();
    });
  }

  // ---- Active Session Logic ----
  const activeTitle = document.getElementById('active-session-title');
  const hotseatAvatar = document.getElementById('hotseat-avatar');
  const hotseatName = document.getElementById('hotseat-name');
  const hotseatRole = document.getElementById('hotseat-role');
  const totalTimerLabel = document.getElementById('session-total-time');
  const speakerTimerLabel = document.getElementById('speaker-timer');
  const speakerProgress = document.getElementById('speaker-progress');
  const selectSpeaker = document.getElementById('select-speaker');
  const speakerIndicator = document.getElementById('speaker-indicator');
  const queueList = document.getElementById('queue-list');
  
  // Statement controls
  const feedbackText = document.getElementById('feedback-text');
  const btnCheckAi = document.getElementById('btn-check-ai');
  const btnSendStatement = document.getElementById('btn-send-statement');
  const aiAlertBox = document.getElementById('ai-alert-box');

  const btnNextSeat = document.getElementById('btn-next-seat');
  const btnFinishSession = document.getElementById('btn-finish-session');
  const btnTipSpeaker = document.getElementById('btn-tip-speaker');

  feedbackText.addEventListener('input', () => {
    lastValidationResult = null;
    btnSendStatement.disabled = true;
    aiAlertBox.classList.add('hidden');
  });

  function initActiveSession() {
    activeTitle.textContent = sessionState.name;

    // Start Total Timer
    let totalSeconds = 0;
    totalTimeInterval = setInterval(() => {
      totalSeconds++;
      sessionState.totalDuration = totalSeconds;
      totalTimerLabel.textContent = App.formatTime(totalSeconds);
    }, 1000);

    // Set Seat
    sessionState.currentSeatIndex = 0;
    updateSeatPosition();
  }

  function updateSeatPosition() {
    const currentSeatPart = sessionState.participants[sessionState.currentSeatIndex];
    if (!currentSeatPart) return;

    // Update seating UI
    hotseatAvatar.textContent = App.getInitials(currentSeatPart.name);
    hotseatName.textContent = currentSeatPart.name;
    hotseatRole.textContent = currentSeatPart.role;

    // Build Queue list
    renderQueue();

    // Reset Speaker select (everyone except seat person)
    selectSpeaker.innerHTML = '<option value="">-- Выберите говорящего --</option>' + 
      sessionState.participants
        .filter(p => p.id !== currentSeatPart.id)
        .map(p => `<option value="${p.id}">${p.name} (${p.role})</option>`)
        .join('');

    // Speaker indicator
    speakerIndicator.textContent = 'Ожидание выбора спикера';
    speakerIndicator.className = 'badge badge--neutral';

    // Clear feedback input
    feedbackText.value = '';
    aiAlertBox.classList.add('hidden');
    btnSendStatement.disabled = true;
    lastValidationResult = null;

    // Reset speaker timer
    resetSpeakerTimer();
  }

  function renderQueue() {
    if (!queueList) return;

    queueList.innerHTML = sessionState.participants.map((p, index) => {
      let stateClass = '';
      if (index === sessionState.currentSeatIndex) {
        stateClass = 'queue-item--active';
      } else if (index < sessionState.currentSeatIndex) {
        stateClass = 'queue-item--done';
      }

      return `
        <div class="queue-item ${stateClass}">
          <span class="queue-item__num">${index + 1}</span>
          ${App.renderAvatar(p.name, 'sm')}
          <span class="queue-item__name truncate">${p.name}</span>
          ${index === sessionState.currentSeatIndex ? '<span class="badge badge--warning btn--sm">Стул</span>' : ''}
        </div>
      `;
    }).join('');
  }

  // Timer handling
  function resetSpeakerTimer() {
    clearInterval(speakerTimeInterval);
    speakerTimeRemaining = sessionState.timerDuration;
    updateSpeakerTimerUI();

    speakerTimeInterval = setInterval(() => {
      if (speakerTimeRemaining > 0) {
        speakerTimeRemaining--;
        updateSpeakerTimerUI();
      } else {
        clearInterval(speakerTimeInterval);
        App.showToast('Время вышло', 'Время спикера истекло. Пожалуйста, завершите мысль.', 'warning');
      }
    }, 1000);
  }

  function updateSpeakerTimerUI() {
    speakerTimerLabel.textContent = App.formatTime(speakerTimeRemaining);
    const percentage = (speakerTimeRemaining / sessionState.timerDuration) * 100;
    speakerProgress.style.width = `${percentage}%`;

    // Visual warning when time is low
    if (percentage < 20) {
      speakerProgress.className = 'progress__bar progress__bar--error';
    } else if (percentage < 50) {
      speakerProgress.className = 'progress__bar progress__bar--warning';
    } else {
      speakerProgress.className = 'progress__bar';
    }
  }

  // Speaker Select change event
  if (selectSpeaker) {
    selectSpeaker.addEventListener('change', () => {
      const selectedId = selectSpeaker.value;
      if (selectedId) {
        const p = sessionState.participants.find(part => part.id === selectedId);
        speakerIndicator.textContent = `Говорит: ${p.name}`;
        speakerIndicator.className = 'badge badge--info';
        resetSpeakerTimer();
      } else {
        speakerIndicator.textContent = 'Выберите спикера';
        speakerIndicator.className = 'badge badge--neutral';
        clearInterval(speakerTimeInterval);
      }
    });
  }

  // Voice Input Setup
  const btnVoiceInput = document.getElementById('btn-voice-input');
  if (btnVoiceInput) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.lang = 'ru-RU';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      let isRecording = false;

      recognition.onstart = () => {
        isRecording = true;
        btnVoiceInput.innerHTML = 'ЗАПИСЬ';
        btnVoiceInput.classList.add('btn--danger');
        btnVoiceInput.classList.remove('btn--secondary');
        App.showToast('Запись', 'Говорите в микрофон...', 'info', 2000);
      };

      recognition.onerror = (event) => {
        console.error('Speech recognition error', event.error);
        App.showToast('Ошибка микрофона', `Не удалось записать: ${event.error}`, 'error');
        stopRecording();
      };

      recognition.onend = () => {
        stopRecording();
      };

      recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        if (transcript) {
          const val = feedbackText.value.trim();
          feedbackText.value = val ? val + ' ' + transcript : transcript;
          feedbackText.dispatchEvent(new Event('input', { bubbles: true }));
          App.showToast('Голос распознан', 'Текст добавлен в поле ввода', 'success');
        }
      };

      function stopRecording() {
        isRecording = false;
        btnVoiceInput.innerHTML = 'ГОЛОС';
        btnVoiceInput.classList.remove('btn--danger');
        btnVoiceInput.classList.add('btn--secondary');
      }

      btnVoiceInput.addEventListener('click', () => {
        if (isRecording) {
          recognition.stop();
        } else {
          try {
            recognition.start();
          } catch (e) {
            console.error('Failed to start speech recognition', e);
          }
        }
      });
    } else {
      btnVoiceInput.style.display = 'none'; // Speech recognition not supported in this browser
    }
  }

  // Real-time Check
  if (btnCheckAi) {
    btnCheckAi.addEventListener('click', async () => {
      const speakerId = selectSpeaker.value;
      const text = feedbackText.value.trim();

      if (!speakerId) {
        App.showToast('Ошибка', 'Сначала выберите, кто даёт обратную связь', 'warning');
        return;
      }
      if (!text) {
        App.showToast('Ошибка', 'Введите текст высказывания', 'warning');
        return;
      }

      btnCheckAi.disabled = true;
      btnCheckAi.textContent = 'Анализ...';
      aiAlertBox.classList.add('hidden');

      const currentSeatPart = sessionState.participants[sessionState.currentSeatIndex];

      // Call AI Agent module
      const analysis = await AIAgent.analyzeStatement(text, {
        from: sessionState.participants.find(p => p.id === speakerId)?.name,
        to: currentSeatPart.name
      });

      lastValidationResult = analysis;
      btnCheckAi.disabled = false;
      btnCheckAi.textContent = 'Проверить ИИ';

      renderAIValidationAlert(analysis);
    });
  }

  function renderAIValidationAlert(analysis) {
    if (!aiAlertBox) return;

    aiAlertBox.className = '';
    aiAlertBox.classList.remove('hidden');

    let alertClass = 'ai-alert--success';
    let title = 'Допустимо';
    let btnEnable = true;

    if (analysis.verdict === 'требует_корректировки') {
      alertClass = 'ai-alert--warning';
      title = 'Рекомендация к корректировке';
      btnEnable = true; // Still allow sending, but with warning
    } else if (analysis.verdict === 'нарушение') {
      alertClass = 'ai-alert--error';
      title = 'Нарушение правил!';
      btnEnable = false; // Block sending
    }

    aiAlertBox.classList.add('ai-alert', alertClass);

    let html = `
      <div class="ai-alert__title">${title} (${analysis.category})</div>
      <div class="ai-alert__desc">${analysis.explanation || 'Высказывание соответствует нормам рабочего фидбека.'}</div>
    `;

    if (analysis.suggestion) {
      html += `
        <div class="ai-alert__suggestion">
          <span style="font-size: 10px; font-weight: bold; color: var(--success); text-transform: uppercase;">ИИ-Альтернатива:</span>
          <p style="font-size: var(--fs-sm); font-style: italic; margin-top: 4px; color: var(--text-primary); cursor: pointer;" onclick="applyAiSuggestion()">${analysis.suggestion} <span style="font-size:10px; color: var(--text-tertiary);">(кликните, чтобы применить)</span></p>
        </div>
      `;
    }

    aiAlertBox.innerHTML = html;
    btnSendStatement.disabled = !btnEnable;

    if (analysis.verdict === 'нарушение') {
      // Record incident immediately into session state log
      const speakerName = sessionState.participants.find(p => p.id === selectSpeaker.value)?.name || 'Спикер';
      const incident = {
        type: analysis.violationType || 'Общее нарушение',
        text: textSanitize(feedbackText.value),
        speaker: speakerName,
        suggestion: analysis.suggestion || 'Избегать перехода на личности',
      };
      
      sessionState.incidents.push(incident);
      renderIncidents();
      App.showToast('Инцидент зафиксирован', 'Высказывание нарушает этику. Заблокировано.', 'error');
      
      // Sync real-time state with server
      Storage.saveSession(sessionState).catch(() => {});
    }
  }

  // Helper to click suggestion and inject it to text area
  window.applyAiSuggestion = function() {
    if (lastValidationResult && lastValidationResult.suggestion) {
      feedbackText.value = lastValidationResult.suggestion;
      // Re-trigger visual alert as success
      lastValidationResult.verdict = 'допустимо';
      lastValidationResult.explanation = 'Вы применили ИИ-рекомендацию. Отличная формулировка!';
      lastValidationResult.suggestion = null;
      renderAIValidationAlert(lastValidationResult);
    }
  };

  function textSanitize(text) {
    return text.replace(/[\n\r]+/g, ' ').trim();
  }

  // Render Incidents log in sidebar
  const incidentLog = document.getElementById('incident-log');
  function renderIncidents() {
    if (!incidentLog) return;

    if (sessionState.incidents.length === 0) {
      incidentLog.innerHTML = '<div style="font-size: var(--fs-xs); color: var(--text-muted); text-align: center; padding: var(--space-6) 0;">Инцидентов не зафиксировано</div>';
      return;
    }

    incidentLog.innerHTML = sessionState.incidents.map(inc => `
      <div class="incident-item">
        <div class="incident-item__type">${inc.type}</div>
        <div class="incident-item__text">"${inc.text}"</div>
        <div class="incident-item__correction">Спикер: <strong>${inc.speaker}</strong></div>
      </div>
    `).join('');
  }

  // Send Statement Button click
  if (btnSendStatement) {
    btnSendStatement.addEventListener('click', async () => {
      const speakerId = selectSpeaker.value;
      const text = feedbackText.value.trim();
      const currentSeatPart = sessionState.participants[sessionState.currentSeatIndex];

      if (!speakerId || !text || !lastValidationResult) return;

      const statement = {
        id: 's_' + Date.now(),
        from: speakerId,
        fromUserId: speakerId,
        to: currentSeatPart.id,
        toUserId: currentSeatPart.id,
        text: text,
        status: 'approved',
        aiAnalysis: {
          verdict: lastValidationResult.verdict,
          category: lastValidationResult.category,
          score: lastValidationResult.score,
          scores: lastValidationResult.scores,
          strengths: lastValidationResult.strengths,
          growthAreas: lastValidationResult.growthAreas,
          sentiment: lastValidationResult.sentiment
        }
      };

      sessionState.statements.push(statement);
      
      // Save session in real-time to server
      try {
        await Storage.saveSession(sessionState);
        App.showToast('Записано', 'Отзыв добавлен в сессию', 'success');
      } catch (err) {
        App.showToast('Ошибка', 'Не удалось сохранить отзыв на сервере', 'error');
      }

      // Clear input & reset alert
      feedbackText.value = '';
      selectSpeaker.value = '';
      speakerIndicator.textContent = 'Выберите спикера';
      speakerIndicator.className = 'badge badge--neutral';
      aiAlertBox.classList.add('hidden');
      btnSendStatement.disabled = true;
      lastValidationResult = null;
      clearInterval(speakerTimeInterval);
      speakerTimerLabel.textContent = '00:00';
      speakerProgress.style.width = '0%';
    });
  }

  // Next Seat (Turn change)
  if (btnNextSeat) {
    btnNextSeat.addEventListener('click', async () => {
      if (sessionState.currentSeatIndex < sessionState.participants.length - 1) {
        sessionState.currentSeatIndex++;
        updateSeatPosition();
        
        // Sync turn change with server
        try {
          await Storage.saveSession(sessionState);
        } catch (err) {}
        
        App.showToast('Следующий раунд', `На горячий стул садится ${sessionState.participants[sessionState.currentSeatIndex].name}`, 'info');
      } else {
        App.showToast('Сессия завершена', 'Все участники прошли «Горячий Стул»', 'success');
      }
    });
  }

  // Finish Session
  if (btnFinishSession) {
    btnFinishSession.addEventListener('click', async () => {
      if (confirm('Вы уверены, что хотите завершить сессию? ИИ сформирует итоговый отчёт и обновит профили сотрудников.')) {
        clearInterval(totalTimeInterval);
        clearInterval(speakerTimeInterval);

        sessionState.status = 'completed';
        sessionState.date = new Date().toISOString().split('T')[0];

        try {
          // Send complete request to server which recurrently recalculates employee profiles
          await Storage.saveSession(sessionState);
          const completedData = await Storage.apiCall(`/api/sessions/${sessionState.id}/complete`, 'POST');
          
          App.showToast('Сохранение', 'ИИ генерирует итоговый отчёт...', 'success');
          setTimeout(() => {
            window.location.href = `report.html?id=${sessionState.id}`;
          }, 1500);
        } catch (err) {
          console.error(err);
          App.showToast('Ошибка', 'Не удалось корректно завершить сессию на сервере', 'error');
        }
      }
    });
  }

  // Open tips modal
  if (btnTipSpeaker) {
    btnTipSpeaker.addEventListener('click', () => {
      const tips = AIAgent.getTips();
      const tipListSpeaker = document.getElementById('tip-list-speaker');
      const tipListReceiver = document.getElementById('tip-list-receiver');

      if (tipListSpeaker && tipListReceiver) {
        tipListSpeaker.innerHTML = tips.forSpeaker.map(t => `<li>${t}</li>`).join('');
        tipListReceiver.innerHTML = tips.forReceiver.map(t => `<li>${t}</li>`).join('');
      }

      App.openModal('modal-tip');
    });
  }
});
