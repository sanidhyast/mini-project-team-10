function loadUserSession() {
  const stored = localStorage.getItem('railsearch_user');
  if (stored) {
    try {
      currentUser = JSON.parse(stored);
    } catch (e) {
      localStorage.removeItem('railsearch_user');
      currentUser = null;
    }
  } else {
    currentUser = null;
  }
  updateNavAuthUI();
}

function updateNavAuthUI() {
  const userNav = document.getElementById('auth-user-nav');
  const nameEl = document.getElementById('nav-user-name');
  const roleEl = document.getElementById('nav-user-role');
  const avatarEl = document.getElementById('nav-user-avatar');
  const heroBanner = document.getElementById('hero-banner');
  const adminPageView = document.getElementById('admin-page-view');
  const authSearch = document.getElementById('irctc-auth-search');
  const guestLogin = document.getElementById('irctc-guest-login');
  const resultsContainer = document.getElementById('results-container');
  const statusBanner = document.getElementById('status-banner');
  const togetherDrawer = document.getElementById('together-merge-card');

  if (currentUser) {
    if (userNav) userNav.style.display = 'flex';

    if (nameEl) nameEl.textContent = currentUser.full_name || 'User';
    if (avatarEl) avatarEl.textContent = (currentUser.full_name || 'U').charAt(0).toUpperCase();

    if (currentUser.role === 'ADMIN') {
      if (roleEl) {
        roleEl.textContent = 'Administrator';
        roleEl.style.color = '#b45309';
      }
      if (heroBanner) heroBanner.style.display = 'none';
      if (statusBanner) statusBanner.style.display = 'none';
      if (togetherDrawer) togetherDrawer.style.display = 'none';
      if (resultsContainer) resultsContainer.style.display = 'none';
      if (adminPageView) {
        adminPageView.style.display = 'flex';
        refreshAdminWorkspace();
      }
    } else {
      if (roleEl) {
        roleEl.textContent = 'Passenger';
        roleEl.style.color = '#2563eb';
      }
      if (adminPageView) adminPageView.style.display = 'none';
      if (heroBanner) heroBanner.style.display = 'block';
      if (authSearch) authSearch.style.display = 'block';
      if (guestLogin) guestLogin.style.display = 'none';
    }
  } else {
    if (userNav) userNav.style.display = 'none';
    if (adminPageView) adminPageView.style.display = 'none';
    if (heroBanner) heroBanner.style.display = 'block';
    if (authSearch) authSearch.style.display = 'none';
    if (guestLogin) guestLogin.style.display = 'block';
    if (resultsContainer) resultsContainer.style.display = 'none';
    if (statusBanner) statusBanner.style.display = 'none';
    if (togetherDrawer) togetherDrawer.style.display = 'none';
  }
}

async function handleInlineLogin(e) {
  e.preventDefault();
  const idEl = document.getElementById('inline-login-id');
  const passEl = document.getElementById('inline-login-pass');
  const btn = document.getElementById('inline-login-btn');
  if (!idEl || !passEl) return;

  const identifier = idEl.value.trim();
  const password = passEl.value;

  btn.disabled = true;
  btn.textContent = 'Signing In...';

  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.textContent = 'Sign In';

    if (!res.ok) {
      showToast(data.message || 'Invalid credentials', 'error');
      return;
    }

    currentUser = data.user;
    localStorage.setItem('railsearch_user', JSON.stringify(data.user));
    if (data.token) localStorage.setItem('railsearch_token', data.token);

    updateNavAuthUI();
    if (currentUser.role === 'ADMIN') {
      showToast('Signed in as System Administrator.', 'success');
    } else {
      showToast(`Welcome back, ${currentUser.full_name}. You can now search trains.`, 'success');
    }
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Sign In';
    showToast(`Error: ${err.message}`, 'error');
  }
}

function quickFillAndLoginAdmin() {
  const idEl = document.getElementById('inline-login-id');
  const passEl = document.getElementById('inline-login-pass');
  if (idEl) idEl.value = 'admin';
  if (passEl) passEl.value = 'admin123';
  const btn = document.getElementById('inline-login-btn');
  if (btn) btn.click();
}

function handleLogout() {
  currentUser = null;
  localStorage.removeItem('railsearch_user');
  localStorage.removeItem('railsearch_token');
  updateNavAuthUI();
  showToast('Logged out successfully. Please sign in to search trains.', 'info');
}

let pendingRegEmail = '';

function openRegisterModal() {
  closeLoginModal();
  document.getElementById('register-modal').style.display = 'flex';
  document.getElementById('register-step1-form').style.display = 'block';
  document.getElementById('register-step2-form').style.display = 'none';
  document.getElementById('register-step3-form').style.display = 'none';
  document.getElementById('register-modal-title').textContent = 'Create RailSearch Account';
  document.getElementById('register-step-sub').textContent = 'Enter your details to register';
}

function closeRegisterModal() {
  document.getElementById('register-modal').style.display = 'none';
}

async function handleRegisterStep1(e) {
  e.preventDefault();
  const fullName = document.getElementById('reg-fullname').value.trim();
  const mobile = document.getElementById('reg-mobile').value.trim();
  const email = document.getElementById('reg-email').value.trim();
  const dob = document.getElementById('reg-dob').value;
  const gender = document.getElementById('reg-gender').value;

  const btn = document.getElementById('reg-step1-btn');
  btn.disabled = true;
  btn.innerHTML = 'Sending Code...';

  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/register-init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: fullName, mobile, email, dob, gender })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = '<span>Send Verification OTP</span>';

    if (!res.ok) {
      showToast(data.message || 'Registration failed', 'error');
      return;
    }

    pendingRegEmail = email;
    document.getElementById('otp-display-email').textContent = email;

    const simBadge = document.getElementById('otp-simulation-hint');
    if (data.simulated_otp) {
      simBadge.style.display = 'inline-block';
      simBadge.textContent = `Test Code: ${data.simulated_otp}`;
      document.getElementById('reg-otp').value = data.simulated_otp;
      showToast(`Verification code generated: ${data.simulated_otp}`, 'info', 6000);
    } else {
      simBadge.style.display = 'none';
      showToast(data.message || 'Verification code sent to email', 'success');
    }

    document.getElementById('register-step1-form').style.display = 'none';
    document.getElementById('register-step2-form').style.display = 'block';
    document.getElementById('register-modal-title').textContent = 'Verify Your Email';
    document.getElementById('register-step-sub').textContent = 'Step 2 of 3: Enter the 6-digit verification code';
    document.getElementById('reg-otp').focus();

  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = '<span>Send Verification OTP</span>';
    showToast(`Error: ${err.message}`, 'error');
  }
}

function backToRegisterStep1() {
  document.getElementById('register-step2-form').style.display = 'none';
  document.getElementById('register-step1-form').style.display = 'block';
  document.getElementById('register-modal-title').textContent = 'Create RailSearch Account';
  document.getElementById('register-step-sub').textContent = 'Enter your details to register';
}

async function handleRegisterStep2(e) {
  e.preventDefault();
  const otp = document.getElementById('reg-otp').value.trim();
  const btn = document.getElementById('reg-step2-btn');
  btn.disabled = true;
  btn.innerHTML = 'Verifying...';

  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: pendingRegEmail, otp })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = '<span>Verify OTP</span>';

    if (!res.ok) {
      showToast(data.message || 'OTP verification failed', 'error');
      return;
    }

    showToast('Email verified. Set an account password to finish registration.', 'success');

    document.getElementById('register-step2-form').style.display = 'none';
    document.getElementById('register-step3-form').style.display = 'block';
    document.getElementById('register-modal-title').textContent = 'Set Your Password';
    document.getElementById('register-step-sub').textContent = 'Step 3 of 3: Choose a secure password';
    document.getElementById('reg-password').focus();

  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = '<span>Verify OTP</span>';
    showToast(`Error: ${err.message}`, 'error');
  }
}

async function resendOtp() {
  if (!pendingRegEmail) return;
  showToast('Resending OTP code...', 'info');
  const eventFake = { preventDefault: () => {} };
  handleRegisterStep1(eventFake);
}

async function handleRegisterStep3(e) {
  e.preventDefault();
  const password = document.getElementById('reg-password').value;
  const confirmPassword = document.getElementById('reg-confirm-password').value;

  if (password !== confirmPassword) {
    showToast('Passwords do not match.', 'error');
    return;
  }
  if (password.length < 6) {
    showToast('Password must be at least 6 characters.', 'error');
    return;
  }

  const btn = document.getElementById('reg-step3-btn');
  btn.disabled = true;
  btn.innerHTML = 'Creating Account...';

  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/complete-registration`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: pendingRegEmail, password, confirm_password: confirmPassword })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = '<span>Complete Registration & Sign In</span>';

    if (!res.ok) {
      showToast(data.message || 'Failed to complete registration', 'error');
      return;
    }

    closeRegisterModal();
    showToast('Account created successfully! Please sign in.', 'success', 5000);

    openLoginModal();
    document.getElementById('login-id').value = pendingRegEmail;
    document.getElementById('login-pass').focus();

  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = '<span>Complete Registration & Sign In</span>';
    showToast(`Error: ${err.message}`, 'error');
  }
}

function openLoginModal() {
  closeRegisterModal();
  document.getElementById('login-modal').style.display = 'flex';
  document.getElementById('login-id').focus();
}

function closeLoginModal() {
  document.getElementById('login-modal').style.display = 'none';
}

function switchToRegister() {
  closeLoginModal();
  openRegisterModal();
}

function fillAdminCredentials() {
  document.getElementById('login-id').value = 'admin';
  document.getElementById('login-pass').value = 'admin123';
}

async function handleLogin(e) {
  e.preventDefault();
  const identifier = document.getElementById('login-id').value.trim();
  const password = document.getElementById('login-pass').value;

  const btn = document.getElementById('login-submit-btn');
  btn.disabled = true;
  btn.innerHTML = 'Signing In...';

  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = '<span>Sign In</span>';

    if (!res.ok) {
      showToast(data.message || 'Invalid credentials', 'error');
      return;
    }

    currentUser = data.user;
    localStorage.setItem('railsearch_user', JSON.stringify(data.user));
    if (data.token) localStorage.setItem('railsearch_token', data.token);

    closeLoginModal();
    updateNavAuthUI();
    showToast(`Welcome back, ${currentUser.full_name}!`, 'success');

    if (currentUser.role === 'ADMIN') {
      showToast('Admin Portal unlocked. Click "Timetable Manager" to manage trains.', 'info', 5000);
    }

  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = '<span>Sign In</span>';
    showToast(`Error: ${err.message}`, 'error');
  }
}
