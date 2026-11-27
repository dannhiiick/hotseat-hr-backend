/* ============================================
   STORAGE.JS — Работа с JWT и API бэкенда
   ============================================ */

const Storage = {
  // ---- Keys ----
  KEYS: {
    USER: 'hs_user',
    TOKEN: 'hs_token',
    COMPANY: 'hs_company',
    SETTINGS: 'hs_settings',
    API_KEY: 'hs_api_key',
  },

  // ---- Token & User Cache ----
  getToken() {
    return localStorage.getItem(this.KEYS.TOKEN) || sessionStorage.getItem(this.KEYS.TOKEN);
  },

  setToken(token, remember = true) {
    if (token) {
      if (remember) {
        localStorage.setItem(this.KEYS.TOKEN, token);
        sessionStorage.removeItem(this.KEYS.TOKEN);
      } else {
        sessionStorage.setItem(this.KEYS.TOKEN, token);
        localStorage.removeItem(this.KEYS.TOKEN);
      }
    } else {
      localStorage.removeItem(this.KEYS.TOKEN);
      sessionStorage.removeItem(this.KEYS.TOKEN);
    }
  },

  getUser() {
    try {
      const data = localStorage.getItem(this.KEYS.USER) || sessionStorage.getItem(this.KEYS.USER);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },

  setUser(user, remember = true) {
    try {
      if (remember) {
        localStorage.setItem(this.KEYS.USER, JSON.stringify(user));
        sessionStorage.removeItem(this.KEYS.USER);
      } else {
        sessionStorage.setItem(this.KEYS.USER, JSON.stringify(user));
        localStorage.removeItem(this.KEYS.USER);
      }
      return true;
    } catch {
      return false;
    }
  },

  isAuthenticated() {
    return !!this.getToken() && !!this.getUser();
  },

  logout() {
    localStorage.removeItem(this.KEYS.TOKEN);
    localStorage.removeItem(this.KEYS.USER);
    localStorage.removeItem(this.KEYS.COMPANY);
    sessionStorage.removeItem(this.KEYS.TOKEN);
    sessionStorage.removeItem(this.KEYS.USER);
    sessionStorage.removeItem(this.KEYS.COMPANY);
  },

  remove(key) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  },

  seedDemoData() {
    // Demo seeding was used by the local-only prototype. The backend is now the source of truth.
    return false;
  },

  // ---- API Headers ----
  getHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  },

  // ---- API Call Helper ----
  async apiCall(url, method = 'GET', body = null) {
    const config = {
      method,
      headers: this.getHeaders()
    };
    if (body) {
      config.body = JSON.stringify(body);
    }

    try {
      const res = await fetch(url, config);
      if (res.status === 401 || res.status === 403) {
        this.logout();
        if (!window.location.pathname.endsWith('auth.html')) {
          window.location.href = 'auth.html';
        }
        throw new Error('Сессия истекла. Пожалуйста, авторизуйтесь снова.');
      }
      
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP Error ${res.status}`);
      }
      return data;
    } catch (err) {
      console.error(`API Call failed (${method} ${url}):`, err.message);
      throw err;
    }
  },

  // ---- Sessions (Async API) ----
  async getSessions() {
    return this.apiCall('/api/sessions');
  },

  async getSession(id) {
    return this.apiCall(`/api/sessions/${id}`);
  },

  async saveSession(session) {
    return this.apiCall('/api/sessions', 'POST', session);
  },

  // ---- Phone Numbers (Async API) ----
  async getNumbers() {
    return this.apiCall('/api/numbers');
  },

  async saveNumber(number) {
    return this.apiCall('/api/numbers', 'POST', number);
  },

  async deleteNumber(id) {
    return this.apiCall(`/api/numbers/${id}`, 'DELETE');
  },

  async getCommunications(limit = 100) {
    return this.apiCall(`/api/communications?limit=${limit}`);
  },

  async getTasks() {
    return this.apiCall('/api/tasks');
  },

  async getChatParticipants() {
    return this.apiCall('/api/chat/participants');
  },

  async getChatConversations() {
    return this.apiCall('/api/chat/conversations');
  },

  async getChatMessages(conversationId, limit = 120) {
    return this.apiCall(`/api/chat/messages?conversationId=${encodeURIComponent(conversationId)}&limit=${limit}`);
  },

  async sendChatMessage(payload) {
    return this.apiCall('/api/chat/messages', 'POST', payload);
  },

  async getTeamAnalytics() {
    return this.apiCall('/api/analytics/team');
  },

  async completeOnboarding() {
    return this.apiCall('/api/users/complete-onboarding', 'POST');
  },

  // ---- Company Cache ----
  getCompany() {
    try {
      const data = localStorage.getItem(this.KEYS.COMPANY) || sessionStorage.getItem(this.KEYS.COMPANY);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },

  setCompany(company, remember = true) {
    try {
      if (remember) {
        localStorage.setItem(this.KEYS.COMPANY, JSON.stringify(company));
        sessionStorage.removeItem(this.KEYS.COMPANY);
      } else {
        sessionStorage.setItem(this.KEYS.COMPANY, JSON.stringify(company));
        localStorage.removeItem(this.KEYS.COMPANY);
      }
      return true;
    } catch {
      return false;
    }
  },

  // ---- Local Settings (Simple sync) ----
  getSettings() {
    try {
      const data = localStorage.getItem(this.KEYS.SETTINGS);
      return data ? JSON.parse(data) : {
        language: 'ru',
        timerDuration: 120,
        maxParticipants: 15,
        notifications: true,
        autoSave: true,
      };
    } catch {
      return { language: 'ru', timerDuration: 120 };
    }
  },

  updateSettings(partial) {
    const settings = this.getSettings();
    const updated = { ...settings, ...partial };
    localStorage.setItem(this.KEYS.SETTINGS, JSON.stringify(updated));
    return updated;
  },

  // ---- API Key ----
  getApiKey() {
    return localStorage.getItem(this.KEYS.API_KEY);
  },

  setApiKey(key) {
    if (key) {
      localStorage.setItem(this.KEYS.API_KEY, key);
    } else {
      localStorage.removeItem(this.KEYS.API_KEY);
    }
  },

  // ---- Utilities ----
  generateId() {
    return 'hs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }
};
