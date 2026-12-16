async function handleJourneySearch(e) {
  e.preventDefault();
  if (!currentUser) {
    showToast('Please sign in or create an account to search trains.', 'warning');
    openLoginModal();
    return;
  }
  const src = document.getElementById('src-input').value.trim().toUpperCase();
  const dst = document.getElementById('dst-input').value.trim().toUpperCase();
  const date = document.getElementById('date-input').value;

  if (src === dst) {
    showToast('Source and Destination stations must be distinct.', 'error');
    return;
  }

  currentSearch = { source: src, destination: dst, date };

  toggleTogetherDrawer(false);

  showLoading('Searching direct and smart connecting routes (E1 Worker Pool)...');

  try {
    const url = `${API_BASE}/api/v1/search/journey?source=${encodeURIComponent(src)}&destination=${encodeURIComponent(dst)}&date=${encodeURIComponent(date)}`;
    const res = await fetch(url);
    const data = await res.json();
    hideLoading();

    if (res.status === 400) {
      renderValidationError(data.message || 'Validation error');
      return;
    }
    if (res.status === 503) {
      renderServerError(data.message || 'Worker timeout / supervisor recovery');
      return;
    }

    renderJourneyResults(data, src, dst);
  } catch (err) {
    hideLoading();
    renderServerError(`Server or network unreachable: ${err.message}`);
  }
}

function renderJourneyResults(response, src, dst) {
  const container = document.getElementById('results-container');
  const banner = document.getElementById('status-banner');
  const modeBadge = document.getElementById('banner-mode-badge');
  const bannerText = document.getElementById('banner-text');
  const bannerLatency = document.getElementById('banner-latency');

  container.style.display = 'block';
  banner.style.display = 'flex';
  bannerLatency.textContent = `${response.response_time_ms || 0} ms`;

  const results = response.data || [];
  const mode = response.mode || 'DIRECT';

  const coTravelerBannerHTML = `
    <div class="travel-together-invitation-card" id="together-invite-banner">
      <div class="invite-content">
        <div class="invite-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </div>
        <div class="invite-text">
          <h4>Traveling with friends boarding from different stations?</h4>
          <p>Find shared trains heading to <strong>${dst}</strong> and coordinate where you can meet on board.</p>
        </div>
      </div>
      <button type="button" class="accent-btn" onclick="openTravelTogetherDrawer()">
        <span>+ Add Co-Travelers</span>
      </button>
    </div>
  `;

  if (mode === 'DIRECT') {
    modeBadge.className = 'mode-badge direct';
    modeBadge.textContent = 'DIRECT EXPRESS';
    bannerText.textContent = `Found ${results.length} direct train(s) from ${src} to ${dst}`;

    if (results.length === 0) {
      renderEmptyState('NO_DIRECT', 'No direct trains found.');
      return;
    }

    const cardsHTML = results.map(train => `
      <div class="result-card">
        <div class="card-top">
          <div class="train-title-group">
            <span class="train-no-badge">${train.train_no}</span>
            <span class="train-name">${train.train_name}</span>
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            ${train.distance_formatted ? `
            <div class="distance-badge" title="Track Distance">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2a8 8 0 0 0-8 8c0 5.25 8 12 8 12s8-6.75 8-12a8 8 0 0 0-8-8z"/><circle cx="12" cy="10" r="3"/></svg>
              ${train.distance_formatted}
            </div>` : ''}
            <div class="duration-badge">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              ${train.duration_formatted}
            </div>
          </div>
        </div>

        <div class="journey-schedule">
          <div class="station-stop">
            <span class="time-stamp">${train.departure_time}</span>
            <span class="station-name-text">${train.source_name}</span>
            <span class="station-code-text">${train.source}</span>
          </div>

          <div class="route-indicator">
            <span class="route-stops-info">${train.stops_count} intermediate stops</span>
            <div class="route-line"></div>
            <span class="route-stops-info">Day ${train.departure_day_no} -&gt; Day ${train.arrival_day_no}</span>
          </div>

          <div class="station-stop destination">
            <span class="time-stamp">${train.arrival_time}</span>
            <span class="station-name-text">${train.destination_name}</span>
            <span class="station-code-text">${train.destination}</span>
          </div>
        </div>

        <div class="card-footer-action">
          <button type="button" class="accent-btn-sm" onclick="openTravelTogetherDrawer()">
            Coordinate Group Trip on this Corridor
          </button>
        </div>
      </div>
    `).join('');

    container.innerHTML = coTravelerBannerHTML + cardsHTML;

  } else if (mode === 'CONNECTING') {
    modeBadge.className = 'mode-badge connecting';
    modeBadge.textContent = 'CONNECTING (DEPTH 2)';
    bannerText.textContent = `No direct trains. Routed via connecting hub ranked by MINIMUM DISTANCE (Transfer Buffer &ge; 30m enforced). Found ${results.length} journey(s).`;

    if (results.length === 0) {
      renderEmptyState('NO_ROUTE', `No feasible 2-leg connecting journey found between ${src} and ${dst} with &ge; 30 min buffer.`);
      return;
    }

    const cardsHTML = results.map(j => `
      <div class="result-card">
        <div class="card-top">
          <div class="train-title-group">
            <span class="badge team-badge">Rank #${j.rank}</span>
            <span class="train-name">Via ${j.transfer_station_name} (${j.transfer_station})</span>
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            <div class="distance-badge" title="Total Journey Distance">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2a8 8 0 0 0-8 8c0 5.25 8 12 8 12s8-6.75 8-12a8 8 0 0 0-8-8z"/><circle cx="12" cy="10" r="3"/></svg>
              ${j.total_distance_formatted || ''}
            </div>
            <div class="duration-badge">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              Total: ${j.total_duration_formatted}
            </div>
          </div>
        </div>

        <div class="connecting-timeline">

          <div class="leg-card">
            <div class="leg-header">
              <span>LEG 1 &middot; Train ${j.leg1.train_no} (${j.leg1.train_name}) &middot; ${j.leg1.distance_formatted || ''}</span>
              <span>Duration: ${j.leg1.duration_formatted}</span>
            </div>
            <div class="leg-body">
              <div>
                <strong>${j.leg1.departure_time}</strong> ${j.leg1.source_name} (${j.leg1.source})
              </div>
              <div>&rarr;</div>
              <div>
                <strong>${j.leg1.arrival_time}</strong> ${j.leg1.destination_name} (${j.leg1.destination})
              </div>
            </div>
          </div>

          <div class="transfer-hub-divider">
            <div class="layover-badge">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              <span>Layover at ${j.transfer_station}: <strong>${j.waiting_formatted}</strong></span>
              <span class="buffer-compliance-tag">Buffer Valid (&ge; 30m)</span>
            </div>
          </div>

          <div class="leg-card">
            <div class="leg-header">
              <span>LEG 2 &middot; Train ${j.leg2.train_no} (${j.leg2.train_name}) &middot; ${j.leg2.distance_formatted || ''}</span>
              <span>Duration: ${j.leg2.duration_formatted}</span>
            </div>
            <div class="leg-body">
              <div>
                <strong>${j.leg2.departure_time}</strong> ${j.leg2.source_name} (${j.leg2.source})
              </div>
              <div>&rarr;</div>
              <div>
                <strong>${j.leg2.arrival_time}</strong> ${j.leg2.destination_name} (${j.leg2.destination})
              </div>
            </div>
          </div>
        </div>
      </div>
    `).join('');

    container.innerHTML = coTravelerBannerHTML + cardsHTML;

  } else if (response.status === 'NO_ROUTE') {
    modeBadge.className = 'mode-badge error';
    modeBadge.textContent = 'NO_ROUTE';
    bannerText.textContent = `No direct or connecting routes found between ${src} and ${dst}.`;
    renderEmptyState('NO_ROUTE', `No route exists between station ${src} and ${dst} within depth-2 BFS with &ge; 30m transfer buffer.`);
  }
}

function openTravelTogetherDrawer() {
  const drawer = document.getElementById('together-merge-card');
  const lockedDst = document.getElementById('together-locked-dst');
  const lockedDate = document.getElementById('together-locked-date');

  const dst = currentSearch.destination || document.getElementById('dst-input').value.trim().toUpperCase() || 'CSMT';
  const dt = currentSearch.date || document.getElementById('date-input').value;
  const src = currentSearch.source || document.getElementById('src-input').value.trim().toUpperCase() || 'SBC';

  lockedDst.textContent = dst;
  lockedDate.textContent = dt;

  const container = document.getElementById('origins-container');
  container.innerHTML = '';
  addOriginInput(src, 'You (Primary Origin)');
  addOriginInput(src === 'UBL' ? 'DVG' : 'UBL', 'Friend 1');

  drawer.style.display = 'block';
  drawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function toggleTogetherDrawer(show) {
  const drawer = document.getElementById('together-merge-card');
  if (drawer) drawer.style.display = show ? 'block' : 'none';
}

function addOriginInput(initialValue = '', label = '') {
  const container = document.getElementById('origins-container');
  const count = container.children.length;
  const row = document.createElement('div');
  row.className = 'origin-input-row';

  row.innerHTML = `
    <span class="origin-index">${count + 1}</span>
    <div class="autocomplete-wrapper" style="flex: 1;">
      <input type="text" class="together-origin-input" placeholder="e.g. ${count === 0 ? 'SBC' : 'UBL'}" autocomplete="off" value="${initialValue}" required>
      <div class="suggestions-list"></div>
    </div>
    ${count >= 2 ? `
    <button type="button" class="origin-remove-btn" title="Remove Station" onclick="removeOriginInput(this)">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
    </button>` : `<div style="width: 26px;"></div>`}
  `;

  container.appendChild(row);
  const input = row.querySelector('.together-origin-input');
  const list = row.querySelector('.suggestions-list');
  setupAutocompleteElement(input, list);
}

function removeOriginInput(btn) {
  const container = document.getElementById('origins-container');
  if (container.children.length <= 2) {
    showToast('At least 2 boarding origin stations are required for Travel Together.', 'warning');
    return;
  }
  btn.closest('.origin-input-row').remove();
  Array.from(container.children).forEach((row, idx) => {
    row.querySelector('.origin-index').textContent = idx + 1;
  });
}

async function executeTogetherSearch() {
  if (!currentUser) {
    showToast('Please sign in or create an account to use Travel Together.', 'warning');
    openLoginModal();
    return;
  }
  const originInputs = document.querySelectorAll('.together-origin-input');
  const origins = Array.from(originInputs).map(i => i.value.trim().toUpperCase()).filter(Boolean);
  const dst = document.getElementById('together-locked-dst').textContent.trim();
  const date = document.getElementById('together-locked-date').textContent.trim();

  if (origins.length < 2) {
    showToast('Please specify at least 2 distinct origin stations.', 'error');
    return;
  }
  const uniqueOrigins = new Set(origins);
  if (uniqueOrigins.size !== origins.length) {
    showToast('Origin stations must be distinct from each other.', 'error');
    return;
  }
  if (origins.includes(dst)) {
    showToast(`Destination station ${dst} cannot be one of the origins.`, 'error');
    return;
  }

  showLoading('Finding common trains and optimal meeting station (Algorithm B)...');

  try {
    const res = await fetch(`${API_BASE}/api/v1/search/travel-together`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origins, destination: dst, date })
    });
    const data = await res.json();
    hideLoading();

    renderTravelTogetherResults(data, origins, dst);
  } catch (err) {
    hideLoading();
    renderServerError(`Error searching group trains: ${err.message}`);
  }
}

function renderTravelTogetherResults(response, origins, dst) {
  const container = document.getElementById('results-container');
  const banner = document.getElementById('status-banner');
  const modeBadge = document.getElementById('banner-mode-badge');
  const bannerText = document.getElementById('banner-text');
  const bannerLatency = document.getElementById('banner-latency');

  container.style.display = 'block';
  banner.style.display = 'flex';
  modeBadge.className = 'mode-badge together';
  modeBadge.textContent = 'TRAVEL TOGETHER (ALGORITHM B)';
  bannerLatency.textContent = `${response.response_time_ms || 0} ms`;

  const results = response.data || [];
  if (response.status === 'NO_COMMON' || results.length === 0) {
    bannerText.textContent = `No common trains found connecting origins [${origins.join(', ')}] to ${dst}.`;
    renderEmptyState('NO_COMMON', `None of the available trains stop at all origin stations [${origins.join(', ')}] and destination ${dst} on this date.`);
    return;
  }

  bannerText.textContent = `Found ${results.length} shared train(s) connecting all origins [${origins.join(', ')}] to ${dst}`;

  container.innerHTML = results.map(t => `
    <div class="result-card">
      <div class="card-top">
        <div class="train-title-group">
          <span class="train-no-badge">${t.train_no}</span>
          <span class="train-name">${t.train_name}</span>
        </div>
        <div class="duration-badge">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          Combined Trip: ${t.together_duration_formatted}
        </div>
      </div>

      <div class="joining-highlight-box">
        <div>
          <span class="joining-station-title">Optimal Joining Station & Time</span>
          <div class="joining-station-val">${t.joining_station_name} (${t.joining_station})</div>
        </div>
        <div style="text-align: right;">
          <span style="font-size: 0.75rem; color: #86198f; font-weight: 700;">Departure After Joining</span>
          <div style="font-size: 1.15rem; font-weight: 800; color: #701a75;">${t.joining_time}</div>
        </div>
      </div>

      <table class="boardings-table">
        <thead>
          <tr>
            <th>Passenger Origin</th>
            <th>Station Name</th>
            <th>Boarding Dep Time</th>
            <th>Arrival at ${dst}</th>
            <th>Role</th>
          </tr>
        </thead>
        <tbody>
          ${(t.boardings || []).map(b => `
            <tr style="${b.is_joining_station ? 'background: #fdf4ff; font-weight: 600;' : ''}">
              <td><span class="station-code-text" style="font-weight: 700;">${b.station_code}</span></td>
              <td>${b.station_name}</td>
              <td>${b.departure_time}</td>
              <td>${t.destination_arrival_time}</td>
              <td>
                ${b.is_joining_station ? '<span class="badge" style="background: #f0abfc; color: #701a75;">Group Joins Here</span>' : '<span style="color: #64748b;">Early Boarder</span>'}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `).join('');
}

function setupAutocomplete(inputId, listId) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  if (!input || !list) return;
  setupAutocompleteElement(input, list);
}

function setupAutocompleteElement(inputEl, listEl) {
  inputEl.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const val = inputEl.value.trim();
    if (val.length < 1) {
      listEl.innerHTML = '';
      listEl.classList.remove('open');
      return;
    }
    debounceTimer = setTimeout(() => fetchStationSuggestions(val, listEl, inputEl), 150);
  });

  inputEl.addEventListener('focus', () => {
    if (inputEl.value.trim().length >= 1) {
      listEl.classList.add('open');
    }
  });

  document.addEventListener('click', (e) => {
    if (!inputEl.contains(e.target) && !listEl.contains(e.target)) {
      listEl.classList.remove('open');
    }
  });
}

async function fetchStationSuggestions(query, listEl, inputEl) {
  try {
    const res = await fetch(`${API_BASE}/api/v1/stations?query=${encodeURIComponent(query)}`);
    const stations = await res.json();
    if (!stations || stations.length === 0) {
      listEl.innerHTML = '<div style="padding: 0.75rem; color: #94a3b8; font-size: 0.8125rem;">No matching stations</div>';
      listEl.classList.add('open');
      return;
    }

    listEl.innerHTML = stations.slice(0, 10).map(s => `
      <div class="suggestion-item" data-code="${s.station_code}">
        <div>
          <span class="suggestion-code">${s.station_code}</span> —
          <span class="suggestion-name">${s.station_name}</span>
        </div>
        <span class="suggestion-city">${s.city || ''}</span>
      </div>
    `).join('');

    listEl.classList.add('open');
    listEl.querySelectorAll('.suggestion-item').forEach(item => {
      item.addEventListener('click', () => {
        inputEl.value = item.dataset.code;
        listEl.classList.remove('open');
      });
    });
  } catch (e) {
    console.error('Autocomplete fetch error:', e);
  }
}

function swapStations() {
  const src = document.getElementById('src-input');
  const dst = document.getElementById('dst-input');
  const tmp = src.value;
  src.value = dst.value;
  dst.value = tmp;
}

function applyPreset(src, dst) {
  if (!currentUser) {
    showToast('Please sign in or create an account to search trains.', 'warning');
    openLoginModal();
    return;
  }
  document.getElementById('src-input').value = src;
  document.getElementById('dst-input').value = dst;
  document.getElementById('journey-submit-btn').click();
}

function resetToHome() {
  const banner = document.getElementById('status-banner');
  if (banner) banner.style.display = 'none';
  const together = document.getElementById('together-merge-card');
  if (together) together.style.display = 'none';
  const container = document.getElementById('results-container');
  if (container) {
    container.innerHTML = '';
    container.style.display = 'none';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
