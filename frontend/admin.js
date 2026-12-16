function adminFetch(path, options = {}) {
  const token = localStorage.getItem('railsearch_token');
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${API_BASE}${path}`, { ...options, headers });
}

function refreshAdminWorkspace() {
  if (!currentUser || currentUser.role !== 'ADMIN') return;
  loadAdminSummary();
  switchAdminTab(activeAdminTab || 'trains');
}

async function loadAdminSummary() {
  try {
    const res = await adminFetch('/api/v1/admin/summary');
    if (!res.ok) return;
    const s = await res.json();
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setVal('kpi-trains', Number(s.train_count || 0).toLocaleString());
    setVal('kpi-stations', Number(s.station_count || 0).toLocaleString());
    setVal('kpi-users', Number(s.user_count || 0).toLocaleString());
    setVal('kpi-reload', `${s.snapshot_reload_ms ?? '—'} ms`);
  } catch (e) {
    console.error('Error loading admin summary:', e);
  }
}

function switchAdminTab(tab) {
  activeAdminTab = tab;
  document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
  const tabBtn = document.getElementById(`admin-tab-${tab}`);
  if (tabBtn) tabBtn.classList.add('active');

  ['trains', 'users', 'smtp', 'system'].forEach(v => {
    const el = document.getElementById(`admin-view-${v}`);
    if (el) el.style.display = v === tab ? 'block' : 'none';
  });

  if (tab === 'trains') loadAdminTrains();
  else if (tab === 'users') loadAdminUsers();
  else if (tab === 'smtp') loadSmtpConfig();
  else if (tab === 'system') loadAdminSystemHealth();
}

function setAdminDayFilter(day) {
  adminDayFilter = day;
  adminPage = 1;
  document.querySelectorAll('.day-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.day === day);
  });
  loadAdminTrains();
}

function changeAdminPage(delta) {
  const next = adminPage + delta;
  if (next < 1 || next > adminTotalPages) return;
  adminPage = next;
  loadAdminTrains();
}

function debounceAdminTrainSearch() {
  clearTimeout(adminSearchTimer);
  adminPage = 1;
  adminSearchTimer = setTimeout(loadAdminTrains, 250);
}

async function loadAdminTrains() {
  const searchEl = document.getElementById('admin-train-search');
  const tbody = document.getElementById('admin-trains-tbody');
  if (!tbody) return;
  const search = searchEl ? searchEl.value.trim() : '';
  tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: #94a3b8; padding: 1.5rem;">Loading timetable...</td></tr>';

  try {
    const res = await adminFetch(`/api/v1/admin/trains?search=${encodeURIComponent(search)}&day=${encodeURIComponent(adminDayFilter)}&page=${adminPage}&limit=25`);
    const data = await res.json();
    adminTrainsCache = data.trains || [];
    adminTotalPages = data.total_pages || 1;

    const infoEl = document.getElementById('admin-pagination-info');
    if (infoEl) {
      infoEl.textContent = `Page ${data.page || 1} of ${adminTotalPages} (${data.total || 0} matching trains)`;
    }
    const prevBtn = document.getElementById('admin-prev-btn');
    const nextBtn = document.getElementById('admin-next-btn');
    if (prevBtn) prevBtn.disabled = adminPage <= 1;
    if (nextBtn) nextBtn.disabled = adminPage >= adminTotalPages;

    if (adminTrainsCache.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: #94a3b8; padding: 1.5rem;">No trains match the current filter.</td></tr>';
      return;
    }

    tbody.innerHTML = adminTrainsCache.map(t => `
      <tr>
        <td><span class="train-no-badge">${t.train_no}</span></td>
        <td><strong>${t.train_name}</strong></td>
        <td>
          <div><strong>${t.source}</strong> -&gt; <strong>${t.destination}</strong></div>
          <small style="color: #64748b;">${t.source_name || ''} to ${t.destination_name || ''}</small>
        </td>
        <td><span class="badge" style="background: #f1f5f9; color: #475569;">${t.stops_count} stops</span></td>
        <td><span style="font-family: var(--font-mono); font-size: 0.8rem;">${t.distance_km || 0} km</span></td>
        <td><small style="color: #475569; font-weight: 600;">${(t.running_days || []).join(', ')}</small></td>
        <td>
          <div class="admin-row-actions">
            <button type="button" class="edit-btn-xs" onclick="editAdminTrain('${t.train_no}')">Edit</button>
            <button type="button" class="delete-btn-xs" onclick="deleteAdminTrain('${t.train_no}')">Delete</button>
          </div>
        </td>
      </tr>
    `).join('');

  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" style="color: #dc2626; text-align: center; padding: 1rem;">Failed to load trains: ${err.message}</td></tr>`;
  }
}

async function rebuildPersistentIndex() {
  const btn = document.getElementById('admin-rebuild-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = 'Rebuilding Snapshot...';
  }

  try {
    const res = await adminFetch('/api/v1/admin/rebuild-index', { method: 'POST' });
    const data = await res.json();
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Rebuild Index Snapshot';
    }

    showToast(`Persistent Index Snapshot rebuilt in ${data.reload_ms} ms.`, 'success', 5000);
    loadAdminSummary();
    if (activeAdminTab === 'system') loadAdminSystemHealth();
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Rebuild Index Snapshot';
    }
    showToast(`Rebuild failed: ${err.message}`, 'error');
  }
}

function debounceAdminUserSearch() {
  clearTimeout(adminUserSearchTimer);
  adminUserSearchTimer = setTimeout(loadAdminUsers, 250);
}

async function loadAdminUsers() {
  const searchEl = document.getElementById('admin-user-search');
  const tbody = document.getElementById('admin-users-tbody');
  if (!tbody) return;
  const search = searchEl ? searchEl.value.trim() : '';
  tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: #94a3b8; padding: 1.5rem;">Loading registered accounts...</td></tr>';

  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/users?search=${encodeURIComponent(search)}`);
    const data = await res.json();
    const users = data.users || [];

    if (users.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: #94a3b8; padding: 1.5rem;">No users found.</td></tr>';
      return;
    }

    tbody.innerHTML = users.map(u => {
      const isPrimaryAdmin = u.email === 'admin@railsearch.in';
      const nextRole = u.role === 'ADMIN' ? 'USER' : 'ADMIN';
      const roleBadge = u.role === 'ADMIN'
        ? '<span class="badge" style="background: #fef3c7; color: #b45309;">ADMIN</span>'
        : '<span class="badge" style="background: #eff6ff; color: #1d4ed8;">USER</span>';
      return `
        <tr>
          <td>#${u.user_id}</td>
          <td><strong>${u.full_name}</strong></td>
          <td>${u.email}</td>
          <td>${u.mobile}</td>
          <td><small style="color: #64748b;">${u.gender} / ${u.dob}</small></td>
          <td>${roleBadge}</td>
          <td>
            ${isPrimaryAdmin
              ? '<small style="color: #94a3b8; font-weight: 600;">Primary Admin</small>'
              : `<div class="admin-row-actions">
                  <button type="button" class="edit-btn-xs" onclick="toggleAdminUserRole(${u.user_id}, '${nextRole}')">${u.role === 'ADMIN' ? 'Set User' : 'Make Admin'}</button>
                  <button type="button" class="delete-btn-xs" onclick="deleteAdminUser(${u.user_id}, '${u.email}')">Remove</button>
                </div>`
            }
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" style="color: #dc2626; text-align: center; padding: 1rem;">Failed to load users: ${err.message}</td></tr>`;
  }
}

async function toggleAdminUserRole(userId, nextRole) {
  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/users/${userId}/role`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: nextRole })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.message || 'Role update failed', 'error');
      return;
    }
    showToast(data.message, 'success');
    loadAdminUsers();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function deleteAdminUser(userId, email) {
  if (!confirm(`Remove user account ${email}?`)) return;
  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/users/${userId}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.message || 'Delete failed', 'error');
      return;
    }
    showToast(data.message, 'info');
    loadAdminUsers();
    loadAdminSummary();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
  }
}

async function loadAdminSystemHealth() {
  const grid = document.getElementById('admin-system-grid');
  if (!grid) return;
  grid.innerHTML = '<div style="color: #64748b;">Loading engine status...</div>';

  try {
    const res = await fetch(`${API_BASE}/api/v1/health`);
    const h = await res.json();
    const db = h.database_and_index || {};
    const workers = h.worker_pids || {};

    grid.innerHTML = `
      <div class="sys-card">
        <h4>Engine E4 & E3 (Gateway & Orchestrator)</h4>
        <div class="sys-kv"><span>Gateway Status</span><strong style="color: #059669;">${h.status}</strong></div>
        <div class="sys-kv"><span>Gateway Process PID</span><strong>${h.gateway_pid}</strong></div>
        <div class="sys-kv"><span>Watchdog Timeout</span><strong>3.0s Ceiling</strong></div>
      </div>
      <div class="sys-card">
        <h4>Engine E1 (Route Worker Pool)</h4>
        ${Object.entries(workers).map(([k, v]) => `
          <div class="sys-kv"><span>${k}</span><strong>PID ${v}</strong></div>
        `).join('') || '<div class="sys-kv"><span>Workers</span><strong>On-Demand Pool</strong></div>'}
        <div class="sys-kv"><span>Graph Algorithms</span><strong>Dijkstra, BFS, DFS</strong></div>
      </div>
      <div class="sys-card">
        <h4>Engine E2 (SQLite WAL & Persistent Index)</h4>
        <div class="sys-kv"><span>Index Status</span><strong style="color: #059669;">${db.status || 'UP'}</strong></div>
        <div class="sys-kv"><span>Binary Snapshot Size</span><strong>${db.index_size_mb || 0} MB</strong></div>
        <div class="sys-kv"><span>Snapshot Reload</span><strong>${db.snapshot_reload_ms || 0} ms (&lt; 50ms NFR)</strong></div>
      </div>
    `;
  } catch (e) {
    grid.innerHTML = `<div style="color: #dc2626;">Error loading health data: ${e.message}</div>`;
  }
}

function openTrainEditorModal(trainNo = null) {
  document.getElementById('train-editor-modal').style.display = 'flex';
  const tbody = document.getElementById('train-stops-tbody');
  tbody.innerHTML = '';

  if (!trainNo) {
    document.getElementById('train-editor-title').textContent = 'Add New Train to Timetable';
    document.getElementById('edit-train-no').value = '';
    document.getElementById('edit-train-no').readOnly = false;
    document.getElementById('edit-train-name').value = '';
    document.querySelectorAll('input[name="edit-days"]').forEach(cb => cb.checked = true);

    addEditorStopRow('SBC', 1, '06:00:00', '06:00:00', 1, 0.0);
    addEditorStopRow('CSMT', 2, '23:30:00', '23:30:00', 1, 1139.0);
  } else {
    document.getElementById('train-editor-title').textContent = `Edit Train ${trainNo}`;
    document.getElementById('edit-train-no').value = trainNo;
    document.getElementById('edit-train-no').readOnly = true;
    loadTrainDetailsForEdit(trainNo);
  }
}

function closeTrainEditorModal() {
  document.getElementById('train-editor-modal').style.display = 'none';
}

async function loadTrainDetailsForEdit(trainNo) {
  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/trains/${encodeURIComponent(trainNo)}`);
    const train = await res.json();
    document.getElementById('edit-train-name').value = train.train_name;

    const running = new Set(train.running_days || []);
    document.querySelectorAll('input[name="edit-days"]').forEach(cb => {
      cb.checked = running.has(cb.value);
    });

    const tbody = document.getElementById('train-stops-tbody');
    tbody.innerHTML = '';
    (train.stops || []).forEach(s => {
      addEditorStopRow(s.station_code, s.stop_seq, s.arrival_time, s.departure_time, s.day_no, s.distance_km);
    });
  } catch (e) {
    showToast(`Failed to load train details: ${e.message}`, 'error');
  }
}

function addEditorStopRow(station = '', seq = null, arr = '00:00:00', dep = '00:00:00', day = 1, dist = 0.0) {
  const tbody = document.getElementById('train-stops-tbody');
  const count = tbody.children.length;
  const currentSeq = seq || (count + 1);

  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><strong>${currentSeq}</strong><input type="hidden" class="stop-seq-input" value="${currentSeq}"></td>
    <td><input type="text" class="stop-station-input" value="${station}" placeholder="STATION" style="text-transform: uppercase;" required></td>
    <td><input type="text" class="stop-arr-input" value="${arr}" placeholder="HH:MM:SS" required></td>
    <td><input type="text" class="stop-dep-input" value="${dep}" placeholder="HH:MM:SS" required></td>
    <td><input type="number" class="stop-day-input" value="${day}" min="1" max="5" style="width: 50px;"></td>
    <td><input type="number" step="0.1" class="stop-dist-input" value="${dist}" style="width: 70px;"></td>
    <td><button type="button" class="delete-btn-xs" onclick="removeEditorStopRow(this)">&times;</button></td>
  `;
  tbody.appendChild(tr);
}

function removeEditorStopRow(btn) {
  const tbody = document.getElementById('train-stops-tbody');
  if (tbody.children.length <= 2) {
    showToast('A train must have at least 2 stops (origin and destination).', 'warning');
    return;
  }
  btn.closest('tr').remove();
  Array.from(tbody.children).forEach((row, idx) => {
    row.querySelector('strong').textContent = idx + 1;
    row.querySelector('.stop-seq-input').value = idx + 1;
  });
}

async function handleSaveTrain(e) {
  e.preventDefault();
  const trainNo = document.getElementById('edit-train-no').value.trim();
  const trainName = document.getElementById('edit-train-name').value.trim();

  const days = [];
  document.querySelectorAll('input[name="edit-days"]:checked').forEach(cb => days.push(cb.value));

  const stops = [];
  const rows = document.querySelectorAll('#train-stops-tbody tr');
  rows.forEach((r, idx) => {
    stops.push({
      station_code: r.querySelector('.stop-station-input').value.trim().toUpperCase(),
      stop_seq: idx + 1,
      arrival_time: r.querySelector('.stop-arr-input').value.trim(),
      departure_time: r.querySelector('.stop-dep-input').value.trim(),
      day_no: parseInt(r.querySelector('.stop-day-input').value) || 1,
      distance_km: parseFloat(r.querySelector('.stop-dist-input').value) || 0.0
    });
  });

  const btn = document.getElementById('save-train-btn');
  btn.disabled = true;
  btn.innerHTML = 'Saving Train...';

  try {
    const isNew = !document.getElementById('edit-train-no').readOnly;
    const method = isNew ? 'POST' : 'PUT';
    const url = isNew ? `${API_BASE}/api/v1/admin/trains` : `${API_BASE}/api/v1/admin/trains/${encodeURIComponent(trainNo)}`;

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ train_no: trainNo, train_name: trainName, running_days: days, stops })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = 'Save Train to Database & Index';

    if (!res.ok) {
      showToast(data.message || 'Failed to save train', 'error');
      return;
    }

    closeTrainEditorModal();
    showToast(`Train ${trainNo} saved & index updated successfully.`, 'success');
    loadAdminTrains();
    loadAdminSummary();

  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = 'Save Train to Database & Index';
    showToast(`Error saving train: ${err.message}`, 'error');
  }
}

function editAdminTrain(trainNo) {
  openTrainEditorModal(trainNo);
}

async function deleteAdminTrain(trainNo) {
  if (!confirm(`Are you sure you want to delete Train ${trainNo} from the timetable and index?`)) return;

  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/trains/${encodeURIComponent(trainNo)}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok) {
      showToast(`Train ${trainNo} deleted successfully.`, 'info');
      loadAdminTrains();
      loadAdminSummary();
    } else {
      showToast(data.detail || 'Delete failed', 'error');
    }
  } catch (e) {
    showToast(`Error deleting train: ${e.message}`, 'error');
  }
}

async function loadSmtpConfig() {
  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/smtp-config`);
    const cfg = await res.json();
    document.getElementById('smtp-email').value = cfg.smtp_user || '';
    document.getElementById('smtp-app-password').value = cfg.smtp_password || '';
    document.getElementById('smtp-host').value = cfg.smtp_host || 'smtp.gmail.com';
    document.getElementById('smtp-port').value = cfg.smtp_port || 587;

    const badge = document.getElementById('smtp-status-badge');
    if (badge) {
      if (cfg.smtp_user && cfg.has_password) {
        badge.textContent = 'Live SMTP Active';
        badge.className = 'smtp-badge ok';
      } else {
        badge.textContent = 'Local Mode';
        badge.className = 'smtp-badge warn';
      }
    }
  } catch (e) {
    console.error('Error fetching SMTP config:', e);
  }
}

function toggleSmtpPassVis() {
  const input = document.getElementById('smtp-app-password');
  const btn = document.querySelector('.toggle-vis-btn');
  if (!input || !btn) return;
  if (input.type === 'password') {
    input.type = 'text';
    btn.textContent = 'Hide';
  } else {
    input.type = 'password';
    btn.textContent = 'Show';
  }
}

async function handleSaveSmtp(e) {
  e.preventDefault();
  const smtpUser = document.getElementById('smtp-email').value.trim();
  const smtpPassword = document.getElementById('smtp-app-password').value.trim();
  const smtpHost = document.getElementById('smtp-host').value.trim();
  const smtpPort = parseInt(document.getElementById('smtp-port').value) || 587;

  const btn = document.getElementById('save-smtp-btn');
  btn.disabled = true;
  btn.innerHTML = 'Saving Credentials...';

  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/smtp-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        smtp_user: smtpUser,
        smtp_password: smtpPassword,
        smtp_host: smtpHost,
        smtp_port: smtpPort
      })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = 'Save & Update SMTP Credentials';

    showToast('Gmail SMTP credentials updated successfully.', 'success');
    loadSmtpConfig();
  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = 'Save & Update SMTP Credentials';
    showToast(`Failed to save SMTP: ${err.message}`, 'error');
  }
}

async function handleSendTestSmtp() {
  const recipientEl = document.getElementById('smtp-test-recipient');
  const btn = document.getElementById('send-smtp-test-btn');
  const recipient = recipientEl ? recipientEl.value.trim() : '';
  if (!recipient || !recipient.includes('@')) {
    showToast('Please enter a valid recipient email address.', 'warning');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Sending Test Email...';
  try {
    const res = await fetch(`${API_BASE}/api/v1/admin/smtp-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient_email: recipient })
    });
    const data = await res.json();
    btn.disabled = false;
    btn.textContent = 'Send Test OTP Email';
    if (!res.ok) {
      showToast(data.message || 'SMTP test failed', 'error');
      return;
    }
    showToast(data.message || `Test OTP email sent to ${recipient}.`, 'success');
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Send Test OTP Email';
    showToast(`Test failed: ${err.message}`, 'error');
  }
}
