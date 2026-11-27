/* ============================================
   AUTH.JS — Логика авторизации и регистрации через API
   ============================================ */

document.addEventListener('DOMContentLoaded', () => {
  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  const formLogin = document.getElementById('form-login');
  const formRegister = document.getElementById('form-register');
  const authSubtitle = document.getElementById('auth-subtitle');

  // ---- Check URL Params ----
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('register') === 'true') {
    switchToRegister();
  }

  // ---- Tab Switching ----
  tabLogin.addEventListener('click', switchToLogin);
  tabRegister.addEventListener('click', switchToRegister);

  function switchToLogin() {
    tabLogin.classList.add('active');
    tabRegister.classList.remove('active');
    formLogin.classList.remove('hidden');
    formRegister.classList.add('hidden');
    authSubtitle.textContent = 'Войдите в систему для управления сессиями';
  }

  function switchToRegister() {
    tabRegister.classList.add('active');
    tabLogin.classList.remove('active');
    formRegister.classList.remove('hidden');
    formLogin.classList.add('hidden');
    authSubtitle.textContent = 'Создайте аккаунт вашей компании за 1 минуту';
  }

  // ---- Submit Logic ----
  formLogin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const rememberMe = document.getElementById('login-remember').checked;

    const submitBtn = formLogin.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Выполняется вход...';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка входа');

      Storage.setToken(data.token, rememberMe);
      Storage.setUser(data.user, rememberMe);
      if (data.user && data.user.companyId) {
        Storage.setCompany({ id: data.user.companyId }, rememberMe);
      }

      App.showToast('Успешный вход', 'Добро пожаловать в личный кабинет!', 'success');
      setTimeout(() => {
        window.location.href = 'dashboard.html';
      }, 1000);
    } catch (err) {
      App.showToast('Ошибка авторизации', err.message, 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Войти в личный кабинет';
    }
  });

  formRegister.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('reg-name').value.trim();
    const companyName = document.getElementById('reg-company').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;

    const submitBtn = formRegister.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Регистрация компании...';

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, companyName })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка регистрации');

      Storage.setToken(data.token, true);
      Storage.setUser(data.user, true);
      if (data.user && data.user.companyId) {
        Storage.setCompany({ id: data.user.companyId }, true);
      }

      App.showToast('Регистрация успешна', 'Компания и профиль администратора созданы!', 'success');
      setTimeout(() => {
        window.location.href = 'dashboard.html';
      }, 1000);
    } catch (err) {
      App.showToast('Ошибка регистрации', err.message, 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Зарегистрировать компанию';
    }
  });
});
