const API_BASE = window.location.origin;

let currentUser = null;
let currentSearch = { source: '', destination: '', date: '' };
let adminTrainsCache = [];
let debounceTimer = null;
let adminSearchTimer = null;
let adminUserSearchTimer = null;
let adminPage = 1;
let adminTotalPages = 1;
let adminDayFilter = 'ALL';
let activeAdminTab = 'trains';
let showcaseIndex = 0;
let showcaseTimer = null;

document.addEventListener('DOMContentLoaded', () => {
  const dateInput = document.getElementById('date-input');
  if (dateInput) {
    const today = new Date();
    dateInput.value = today.toISOString().split('T')[0];
    dateInput.min = today.toISOString().split('T')[0];
  }

  loadUserSession();

  setupAutocomplete('src-input', 'src-suggestions');
  setupAutocomplete('dst-input', 'dst-suggestions');

  startShowcaseAuto();
});

function goToShowcase(index) {
  const track = document.getElementById('showcase-track');
  const dots = document.querySelectorAll('.showcase-dot');
  if (!track || dots.length === 0) return;

  const total = dots.length;
  showcaseIndex = ((index % total) + total) % total;
  track.style.transform = `translateX(-${showcaseIndex * 100}%)`;

  dots.forEach((dot, i) => {
    dot.classList.toggle('active', i === showcaseIndex);
  });
}

function moveShowcase(delta) {
  goToShowcase(showcaseIndex + delta);
  startShowcaseAuto();
}

function startShowcaseAuto() {
  clearInterval(showcaseTimer);
  showcaseTimer = setInterval(() => {
    goToShowcase(showcaseIndex + 1);
  }, 4500);
}

function pauseShowcase() {
  clearInterval(showcaseTimer);
}

function resumeShowcase() {
  startShowcaseAuto();
}

function showLoading(msg) {
  document.getElementById('loading-state').style.display = 'block';
  document.getElementById('loading-text').textContent = msg;
  document.getElementById('status-banner').style.display = 'none';
  document.getElementById('results-container').innerHTML = '';
}

function hideLoading() {
  document.getElementById('loading-state').style.display = 'none';
}

function renderValidationError(msg) {
  const container = document.getElementById('results-container');
  container.style.display = 'block';
  const banner = document.getElementById('status-banner');
  banner.style.display = 'flex';
  document.getElementById('banner-mode-badge').className = 'mode-badge error';
  document.getElementById('banner-mode-badge').textContent = '400 VALIDATION ERROR';
  document.getElementById('banner-text').textContent = msg;

  container.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon-box" style="background: #fef2f2;">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      </div>
      <h3>Validation Error</h3>
      <p style="color: #dc2626; font-weight: 600;">${msg}</p>
    </div>
  `;
}

function renderServerError(msg) {
  const container = document.getElementById('results-container');
  container.style.display = 'block';
  container.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon-box" style="background: #fef2f2;">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
      </div>
      <h3>Search Error</h3>
      <p style="color: #64748b;">${msg}</p>
    </div>
  `;
}

function renderEmptyState(code, msg) {
  const container = document.getElementById('results-container');
  container.style.display = 'block';
  container.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon-box">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      </div>
      <h3>${code}</h3>
      <p>${msg}</p>
    </div>
  `;
}

function showToast(msg, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast-item ${type}`;

  const icon = type === 'success' ? 'OK' : type === 'error' ? '&times;' : 'i';
  toast.innerHTML = `
    <div style="display: flex; align-items: center; gap: 0.6rem;">
      <span style="font-weight: 800;">${icon}</span>
      <span>${msg}</span>
    </div>
    <button type="button" style="background: none; border: none; cursor: pointer; color: #94a3b8;" onclick="this.parentElement.remove()">&times;</button>
  `;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, duration);
}
