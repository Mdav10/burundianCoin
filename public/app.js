// ============================================
// BUC FINANCIAL NETWORK — FRONTEND APP
// ============================================

const API = '/api';
let token = localStorage.getItem('buc_token') || null;
let currentUser = JSON.parse(localStorage.getItem('buc_user') || 'null');

function $(sel) { return document.querySelector(sel); }

function showToast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

async function api(path, method = 'GET', body = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(API + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function fmt(n) { return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(s) { return s ? new Date(s).toLocaleString() : '-'; }
function badge(status) {
  const map = { pending: 'warn', approved: 'ok', completed: 'ok', rejected: 'err', failed: 'err', denied: 'err', active: 'ok', suspended: 'warn', closed: 'err' };
  return `<span class="badge ${map[status] || 'info'}">${status}</span>`;
}

// Proof URL with auth token? Since <img> can't send Authorization header, we'll fetch blob.
// Simpler: provide a helper to open proof in a new window with token in query? 
// We'll use fetch -> blob -> objectURL for images in table.

async function fetchProofBlobUrl(id) {
  const res = await fetch(`${API}/float/proof/${id}`, {
    headers: { Authorization: 'Bearer ' + token }
  });
  if (!res.ok) return null;
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

async function renderProofCell(id, has_proof) {
  if (!has_proof) return '-';
  try {
    const url = await fetchProofBlobUrl(id);
    if (!url) return 'No proof';
    return `<a href="${url}" target="_blank"><img src="${url}" class="proof-thumb" /></a>`;
  } catch (e) {
    return 'Proof error';
  }
}

// -------- Auth --------
async function login(username, password) {
  const data = await api('/auth/login', 'POST', { username, password });
  token = data.token;
  currentUser = data.user;
  localStorage.setItem('buc_token', token);
  localStorage.setItem('buc_user', JSON.stringify(currentUser));
  enterApp();
}

function logout() {
  token = null; currentUser = null;
  localStorage.removeItem('buc_token');
  localStorage.removeItem('buc_user');
  $('#main-view').classList.remove('active');
  $('#login-view').classList.add('active');
}

// -------- Navigation --------
function getTabsForRole(role) {
  if (role === 'owner' || role === 'finance_manager') {
    return [
      { id: 'dash', label: 'Dashboard' },
      { id: 'float', label: 'Float Requests' },
      { id: 'rewards', label: 'Reward Requests' },
      { id: 'users', label: 'Users' },
      { id: 'payaccounts', label: 'Payment Accounts' },
      { id: 'fees', label: 'Fees' },
      { id: 'txns', label: 'Transactions' },
      { id: 'settings', label: 'Settings' }
    ];
  }
  if (role === 'agent') {
    return [
      { id: 'dash', label: 'Dashboard' },
      { id: 'buyfloat', label: 'Buy Float' },
      { id: 'txn', label: 'New Transaction' },
      { id: 'myfloat', label: 'My Float' },
      { id: 'mytxns', label: 'Transactions' }
    ];
  }
  if (role === 'customer') {
    return [
      { id: 'dash', label: 'Dashboard' },
      { id: 'send', label: 'Send BUC' },
      { id: 'rewards', label: 'Rewards' },
      { id: 'mytxns', label: 'Transactions' }
    ];
  }
  return [];
}

let activeTab = 'dash';

function renderTabs() {
  const tabs = getTabsForRole(currentUser.role);
  const nav = $('#nav-tabs');
  nav.innerHTML = tabs.map(t =>
    `<button data-tab="${t.id}" class="${t.id === activeTab ? 'active' : ''}">${t.label}</button>`
  ).join('');
  nav.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    activeTab = b.dataset.tab;
    renderTabs();
    renderContent();
  }));
}

function enterApp() {
  $('#login-view').classList.remove('active');
  $('#main-view').classList.add('active');
  $('#brand-user').textContent = `${currentUser.full_name || currentUser.username} (${currentUser.role.replace('_', ' ')})`;
  activeTab = 'dash';
  renderTabs();
  renderContent();
}

async function renderContent() {
  const content = $('#content');
  content.innerHTML = '<div class="card">Loading...</div>';
  try {
    if (currentUser.role === 'owner' || currentUser.role === 'finance_manager') {
      await renderOwnerTab(activeTab);
    } else if (currentUser.role === 'agent') {
      await renderAgentTab(activeTab);
    } else if (currentUser.role === 'customer') {
      await renderCustomerTab(activeTab);
    }
  } catch (e) {
    content.innerHTML = `<div class="card"><b style="color:var(--err)">Error:</b> ${e.message}</div>`;
  }
}

// ============================================
// OWNER / FINANCE MANAGER VIEWS
// ============================================
async function renderOwnerTab(tab) {
  const c = $('#content');
  if (tab === 'dash') {
    const d = await api('/dashboard/owner');
    c.innerHTML = `
      <div class="grid">
        ${d.system_accounts.map(a => `
          <div class="card">
            <h3>${a.account_name}</h3>
            <div class="big gold">${fmt(a.balance)} ${a.currency}</div>
            <div class="small">${a.account_code}</div>
          </div>`).join('')}
      </div>
      <div class="section-title">Pending</div>
      <div class="grid">
        <div class="card"><h3>Float Requests</h3><div class="big">${d.pending.float_requests}</div></div>
        <div class="card"><h3>Reward Requests</h3><div class="big">${d.pending.reward_requests}</div></div>
        ${d.users.map(u => `<div class="card"><h3>${u.role.replace('_',' ')}</h3><div class="big">${u.total}</div></div>`).join('')}
      </div>
      <div class="section-title">Recent Transactions</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Type</th><th>Agent</th><th>Customer</th><th>Amount</th><th>Fee</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>
            ${d.recent_transactions.map(t => `
              <tr>
                <td class="mono">${t.transaction_ref}</td>
                <td>${t.transaction_type}</td>
                <td>${t.agent_name || '-'}</td>
                <td>${t.customer_name || '-'}</td>
                <td>${fmt(t.amount)} ${t.currency}</td>
                <td>${fmt(t.fee_amount)}</td>
                <td>${badge(t.status)}</td>
                <td class="mono">${fmtDate(t.created_at)}</td>
              </tr>`).join('') || '<tr><td colspan="8">No transactions</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === 'float') {
    const list = await api('/float/requests');
    const pending = list.filter(f => f.status === 'pending');
    const others = list.filter(f => f.status !== 'pending');

    // Build proof cell html for each
    async function buildRow(f, showActions) {
      const proofHtml = await renderProofCell(f.id, f.has_proof);
      return `
        <tr>
          <td class="mono">${f.request_ref}</td>
          <td>${f.agent_name} (${f.agent_code})</td>
          <td>${fmt(f.amount_bif)}</td>
          <td>${fmt(f.fee_bif)} (${f.fee_percentage}%)</td>
          <td><b>${fmt(f.float_buc)}</b></td>
          <td class="mono">${f.payment_reference}</td>
          <td>${proofHtml}</td>
          <td class="mono">${fmtDate(f.created_at)}</td>
          <td>${showActions ? `<button class="btn-sm" onclick="approveFloat('${f.id}')">Approve</button><button class="btn-sm reject" onclick="rejectFloat('${f.id}')">Reject</button>` : (f.rejection_reason || '-')}</td>
          ${showActions ? '' : `<td>${badge(f.status)}</td><td class="mono">${fmtDate(f.reviewed_at)}</td>`}
        </tr>`;
    }

    let pendingRows = '';
    for (const f of pending) pendingRows += await buildRow(f, true);
    let otherRows = '';
    for (const f of others) otherRows += await buildRow(f, false);

    c.innerHTML = `
      <div class="section-title">Pending Float Requests (${pending.length})</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Agent</th><th>Amount BIF</th><th>Fee</th><th>Float BUC</th><th>Payment Ref</th><th>Proof</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody>${pendingRows || '<tr><td colspan="9">No pending requests</td></tr>'}</tbody>
        </table>
      </div>
      <div class="section-title">Processed</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Agent</th><th>Amount</th><th>Fee</th><th>Float</th><th>Payment Ref</th><th>Proof</th><th>Created</th><th>Reason</th><th>Status</th><th>Reviewed</th></tr></thead>
          <tbody>${otherRows || '<tr><td colspan="11">None</td></tr>'}</tbody>
        </table>
      </div>
    `;
  } else if (tab === 'rewards') {
    const list = await api('/rewards/requests');
    const pending = list.filter(r => r.status === 'pending');
    const others = list.filter(r => r.status !== 'pending');
    c.innerHTML = `
      <div class="section-title">Reward Requests</div>
      <button class="btn-sm" onclick="scanRewards()">Scan Eligible Customers Now</button>
      <div class="section-title">Pending (${pending.length})</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Customer</th><th>Window</th><th>Tx Count</th><th>Total Fees</th><th>Reward %</th><th>Reward BUC</th><th>Actions</th></tr></thead>
          <tbody>
            ${pending.map(r => `
              <tr>
                <td>${r.customer_name} (${r.customer_code})</td>
                <td class="mono">${r.window_start} → ${r.window_end}</td>
                <td>${r.transaction_count}</td>
                <td>${fmt(r.total_fees_buc)}</td>
                <td>${r.reward_percentage_used}%</td>
                <td><b>${fmt(r.final_reward)}</b></td>
                <td>
                  <button class="btn-sm" onclick="approveReward('${r.id}')">Approve</button>
                  <button class="btn-sm reject" onclick="denyReward('${r.id}')">Deny</button>
                </td>
              </tr>`).join('') || '<tr><td colspan="7">No pending</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="section-title">History</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Customer</th><th>Reward</th><th>Status</th><th>Reason</th><th>Reviewed</th></tr></thead>
          <tbody>
            ${others.map(r => `
              <tr>
                <td>${r.customer_name}</td>
                <td>${fmt(r.final_reward)} BUC</td>
                <td>${badge(r.status)}</td>
                <td>${r.denial_reason || '-'}</td>
                <td class="mono">${fmtDate(r.reviewed_at)}</td>
              </tr>`).join('') || '<tr><td colspan="5">None</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === 'users') {
    c.innerHTML = `
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Create User</h3>
        <label>Role</label>
        <select id="u-role">
          <option value="finance_manager">Finance Manager</option>
          <option value="agent">Agent</option>
          <option value="customer">Customer</option>
        </select>
        <label>Full Name</label><input id="u-name" />
        <label>Username</label><input id="u-username" />
        <label>Phone</label><input id="u-phone" />
        <label>Password</label><input id="u-password" type="password" />
        <label>PIN (4–6 digits)</label><input id="u-pin" />
        <label>Initial Capital BIF (Agents only)</label><input id="u-capital" type="number" value="0" />
        <button onclick="createUser()">Create User</button>
      </div>
      <div class="section-title">Users</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Role</th><th>Name</th><th>Username</th><th>Phone</th><th>Code</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="users-tbody"></tbody>
        </table>
      </div>
    `;
    const users = await api('/users');
    $('#users-tbody').innerHTML = users.map(u => `
      <tr>
        <td>${u.role.replace('_',' ')}</td>
        <td>${u.full_name}</td>
        <td>${u.username || '-'}</td>
        <td>${u.phone || '-'}</td>
        <td class="mono">${u.agent_code || u.customer_code || '-'}</td>
        <td>${badge(u.status)}</td>
        <td>
          ${u.role !== 'owner' ? `
            <button class="btn-sm info" onclick="editUser('${u.id}')">Edit</button>
            <button class="btn-sm reject" onclick="deleteUser('${u.id}')">Delete</button>
          ` : '-'}
        </td>
      </tr>`).join('');
  } else if (tab === 'payaccounts') {
    c.innerHTML = `
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Add Payment Account</h3>
        <label>Type</label>
        <select id="pa-type"><option value="mobile_money">Mobile Money</option><option value="bank">Bank</option></select>
        <label>Account Name</label><input id="pa-name" />
        <label>Account Number</label><input id="pa-number" />
        <label>Provider</label><input id="pa-provider" placeholder="e.g. Lumicash, Ecobank" />
        <button onclick="createPaymentAccount()">Add Account</button>
      </div>
      <div class="section-title">Payment Accounts</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Type</th><th>Name</th><th>Number</th><th>Provider</th><th>Status</th><th>Action</th></tr></thead>
          <tbody id="pa-tbody"></tbody>
        </table>
      </div>
    `;
    const list = await api('/payment-accounts');
    $('#pa-tbody').innerHTML = list.map(a => `
      <tr>
        <td>${a.account_type}</td>
        <td>${a.account_name}</td>
        <td class="mono">${a.account_number}</td>
        <td>${a.provider || '-'}</td>
        <td>${badge(a.status)}</td>
        <td><button class="btn-sm" onclick="togglePaymentAccount('${a.id}','${a.status === 'active' ? 'inactive' : 'active'}')">${a.status === 'active' ? 'Deactivate' : 'Activate'}</button></td>
      </tr>`).join('');
  } else if (tab === 'fees') {
    const fees = await api('/fees/current');
    c.innerHTML = `
      <div class="section-title">Current Fees</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Service</th><th>Fee</th><th>Owner %</th><th>Agent %</th></tr></thead>
          <tbody>
            ${fees.map(f => `
              <tr><td>${f.service_type}</td><td>${fmt(f.fee_amount)}</td><td>${f.owner_percentage}%</td><td>${f.agent_percentage}%</td></tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Update Fee</h3>
        <label>Service</label>
        <select id="fee-service">
          <option value="deposit">Deposit</option>
          <option value="withdraw">Withdraw</option>
          <option value="transfer_agent">Transfer (Agent)</option>
          <option value="transfer_customer">Transfer (Customer)</option>
          <option value="payment">Payment</option>
        </select>
        <label>Fee Amount</label><input id="fee-amount" type="number" />
        <label>Owner %</label><input id="fee-op" type="number" />
        <label>Agent %</label><input id="fee-ap" type="number" />
        <button onclick="createFee()">Save Fee Version</button>
      </div>
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Update Float Purchase Fee (%)</h3>
        <label>Fee Percentage</label><input id="float-fee" type="number" step="0.01" />
        <button onclick="updateFloatFee()">Update Float Fee</button>
      </div>
    `;
  } else if (tab === 'txns') {
    const txns = await api('/statements/all');
    c.innerHTML = `
      <div class="section-title">All Transactions</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Type</th><th>Agent</th><th>Customer</th><th>Amount</th><th>Fee</th><th>Owner</th><th>Agent</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>
            ${txns.map(t => `
              <tr>
                <td class="mono">${t.transaction_ref}</td>
                <td>${t.transaction_type}</td>
                <td>${t.agent_name || '-'}</td>
                <td>${t.customer_name || '-'}</td>
                <td>${fmt(t.amount)} ${t.currency}</td>
                <td>${fmt(t.fee_amount)}</td>
                <td>${fmt(t.owner_share)}</td>
                <td>${fmt(t.agent_share)}</td>
                <td>${badge(t.status)}</td>
                <td class="mono">${fmtDate(t.created_at)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === 'settings') {
    const s = await api('/rewards/settings');
    c.innerHTML = `
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Reward Settings</h3>
        <label>Min Transactions</label><input id="rs-min" type="number" value="${s.min_transactions}" />
        <label>Window Days</label><input id="rs-win" type="number" value="${s.window_days}" />
        <label>Reward %</label><input id="rs-pct" type="number" step="0.01" value="${s.reward_percentage}" />
        <label>Max Reward Cap (BUC)</label><input id="rs-cap" type="number" value="${s.max_reward_cap}" />
        <label>Cooldown Days</label><input id="rs-cool" type="number" value="${s.cooldown_days}" />
        <button onclick="saveRewardSettings()">Save Settings</button>
      </div>
    `;
  }
}

// Actions for owner
window.approveFloat = async (id) => {
  try { await api(`/float/requests/${id}/approve`, 'POST', {}); showToast('Approved'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.rejectFloat = async (id) => {
  const reason = prompt('Rejection reason:');
  if (!reason) return;
  try { await api(`/float/requests/${id}/reject`, 'POST', { rejection_reason: reason }); showToast('Rejected'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.scanRewards = async () => {
  try { const r = await api('/rewards/scan', 'POST', {}); showToast(`Scanned ${r.scanned}, created ${r.created_count}`); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.approveReward = async (id) => {
  try { await api(`/rewards/requests/${id}/approve`, 'POST', {}); showToast('Reward approved'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.denyReward = async (id) => {
  const reason = prompt('Denial reason:');
  if (!reason) return;
  try { await api(`/rewards/requests/${id}/deny`, 'POST', { denial_reason: reason }); showToast('Denied'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.createUser = async () => {
  const body = {
    role: $('#u-role').value,
    full_name: $('#u-name').value,
    username: $('#u-username').value,
    phone: $('#u-phone').value,
    password: $('#u-password').value,
    pin: $('#u-pin').value,
    initial_capital_bif: Number($('#u-capital').value || 0)
  };
  try { await api('/users', 'POST', body); showToast('User created'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.editUser = async (id) => {
  const full_name = prompt('Full name:');
  const phone = prompt('Phone (leave blank to clear):');
  const status = prompt('Status (active / suspended / closed):');
  const new_password = prompt('New password (leave blank to keep):');
  const new_pin = prompt('New PIN (leave blank to keep):');
  const body = {};
  if (full_name) body.full_name = full_name;
  if (phone !== null) body.phone = phone;
  if (status) body.status = status;
  if (new_password) body.new_password = new_password;
  if (new_pin) body.new_pin = new_pin;
  try { await api(`/users/${id}`, 'PATCH', body); showToast('User updated'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.deleteUser = async (id) => {
  if (!confirm('Delete this user? This cannot be undone.')) return;
  try { await api(`/users/${id}`, 'DELETE'); showToast('User deleted'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.createPaymentAccount = async () => {
  const body = {
    account_type: $('#pa-type').value,
    account_name: $('#pa-name').value,
    account_number: $('#pa-number').value,
    provider: $('#pa-provider').value
  };
  try { await api('/payment-accounts', 'POST', body); showToast('Account added'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.togglePaymentAccount = async (id, status) => {
  try { await api(`/payment-accounts/${id}`, 'PATCH', { status }); showToast('Updated'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.createFee = async () => {
  const body = {
    service_type: $('#fee-service').value,
    fee_amount: Number($('#fee-amount').value),
    owner_percentage: Number($('#fee-op').value),
    agent_percentage: Number($('#fee-ap').value)
  };
  try { await api('/fees', 'POST', body); showToast('Fee saved'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.updateFloatFee = async () => {
  const fee_percentage = Number($('#float-fee').value);
  try { await api('/fees/float-purchase', 'POST', { fee_percentage }); showToast('Float fee updated'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.saveRewardSettings = async () => {
  const body = {
    min_transactions: Number($('#rs-min').value),
    window_days: Number($('#rs-win').value),
    reward_percentage: Number($('#rs-pct').value),
    max_reward_cap: Number($('#rs-cap').value),
    cooldown_days: Number($('#rs-cool').value)
  };
  try { await api('/rewards/settings', 'POST', body); showToast('Settings saved'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};

// ============================================
// AGENT VIEWS
// ============================================
async function renderAgentTab(tab) {
  const c = $('#content');
  if (tab === 'dash') {
    const d = await api('/dashboard/agent');
    c.innerHTML = `
      <div class="grid">
        ${d.accounts.map(a => `
          <div class="card">
            <h3>${a.account_name}</h3>
            <div class="big gold">${fmt(a.balance)} ${a.currency}</div>
            <div class="small">${a.account_code}</div>
          </div>`).join('')}
      </div>
      <div class="section-title">Today</div>
      <div class="grid">
        <div class="card"><h3>Transactions</h3><div class="big">${d.today.cnt}</div></div>
        <div class="card"><h3>Fees Collected</h3><div class="big">${fmt(d.today.fees)} BUC</div></div>
        <div class="card"><h3>Commission</h3><div class="big gold">${fmt(d.today.commission)} BUC</div></div>
        <div class="card"><h3>Pending Float</h3><div class="big">${d.pending_float_requests}</div></div>
      </div>
      <div class="section-title">This Month Commission</div>
      <div class="card"><div class="big gold">${fmt(d.this_month.commission)} BUC</div><div class="small">${d.this_month.cnt} transactions</div></div>
      <div class="section-title">Recent Transactions</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Type</th><th>Amount</th><th>Fee</th><th>My Commission</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>
            ${d.recent_transactions.map(t => `
              <tr>
                <td class="mono">${t.transaction_ref}</td>
                <td>${t.transaction_type}</td>
                <td>${fmt(t.amount)} ${t.currency}</td>
                <td>${fmt(t.fee_amount)}</td>
                <td>${fmt(t.agent_share)}</td>
                <td>${badge(t.status)}</td>
                <td class="mono">${fmtDate(t.created_at)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === 'buyfloat') {
    const accounts = await api('/payment-accounts');
    const active = accounts.filter(a => a.status === 'active');
    c.innerHTML = `
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Buy Electronic Float</h3>
        <label>Amount to Send (BIF)</label><input id="bf-amount" type="number" />
        <label>Pay To (Payment Account)</label>
        <select id="bf-account">
          ${active.map(a => `<option value="${a.id}">${a.account_name} - ${a.account_number} (${a.account_type})</option>`).join('')}
        </select>
        <label>Payment Reference (from your bank/MoMo)</label><input id="bf-ref" />
        <label>Payment Proof Photo (required)</label><input id="bf-proof-file" type="file" accept="image/*" />
        <button onclick="submitFloat()">Submit Float Request</button>
      </div>
    `;
  } else if (tab === 'myfloat') {
    const list = await api('/float/requests/my');
    let rows = '';
    for (const f of list) {
      const proofHtml = await renderProofCell(f.id, f.has_proof);
      rows += `
        <tr>
          <td class="mono">${f.request_ref}</td>
          <td>${fmt(f.amount_bif)}</td>
          <td>${fmt(f.fee_bif)}</td>
          <td>${fmt(f.float_buc)}</td>
          <td>${proofHtml}</td>
          <td>${badge(f.status)}</td>
          <td>${f.rejection_reason || '-'}</td>
          <td class="mono">${fmtDate(f.created_at)}</td>
        </tr>`;
    }
    c.innerHTML = `
      <div class="section-title">My Float Requests</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Amount BIF</th><th>Fee</th><th>Float BUC</th><th>Proof</th><th>Status</th><th>Reason</th><th>Created</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="8">No requests</td></tr>'}</tbody>
        </table>
      </div>
    `;
  } else if (tab === 'txn') {
    const customers = await api('/users?role=customer');
    c.innerHTML = `
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Deposit</h3>
        <label>Customer</label>
        <select id="dep-cust">${customers.map(c => `<option value="${c.id}">${c.full_name} (${c.customer_code})</option>`).join('')}</select>
        <label>Amount BIF</label><input id="dep-amount" type="number" />
        <label>Your PIN</label><input id="dep-pin" type="password" />
        <button onclick="doDeposit()">Deposit</button>
      </div>
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Withdraw</h3>
        <label>Customer</label>
        <select id="wdr-cust">${customers.map(c => `<option value="${c.id}">${c.full_name} (${c.customer_code})</option>`).join('')}</select>
        <label>Amount BUC</label><input id="wdr-amount" type="number" />
        <label>Your PIN</label><input id="wdr-pin" type="password" />
        <button onclick="doWithdraw()">Withdraw</button>
      </div>
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Transfer (Agent-assisted)</h3>
        <label>From Customer</label>
        <select id="tr-from">${customers.map(c => `<option value="${c.id}">${c.full_name} (${c.customer_code})</option>`).join('')}</select>
        <label>To Customer</label>
        <select id="tr-to">${customers.map(c => `<option value="${c.id}">${c.full_name} (${c.customer_code})</option>`).join('')}</select>
        <label>Amount BUC</label><input id="tr-amount" type="number" />
        <label>Your PIN</label><input id="tr-pin" type="password" />
        <button onclick="doTransferAgent()">Transfer</button>
      </div>
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Payment</h3>
        <label>Customer</label>
        <select id="pay-cust">${customers.map(c => `<option value="${c.id}">${c.full_name} (${c.customer_code})</option>`).join('')}</select>
        <label>Merchant</label><input id="pay-merchant" />
        <label>Amount BUC</label><input id="pay-amount" type="number" />
        <label>Your PIN</label><input id="pay-pin" type="password" />
        <button onclick="doPayment()">Payment</button>
      </div>
    `;
  } else if (tab === 'mytxns') {
    const txns = await api('/statements/agent/me');
    c.innerHTML = `
      <div class="section-title">My Transactions</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Type</th><th>Amount</th><th>Fee</th><th>Commission</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>
            ${txns.map(t => `
              <tr>
                <td class="mono">${t.transaction_ref}</td>
                <td>${t.transaction_type}</td>
                <td>${fmt(t.amount)} ${t.currency}</td>
                <td>${fmt(t.fee_amount)}</td>
                <td>${fmt(t.agent_share)}</td>
                <td>${badge(t.status)}</td>
                <td class="mono">${fmtDate(t.created_at)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}

// Agent actions
window.submitFloat = async () => {
  try {
    const fileInput = $('#bf-proof-file');
    if (!fileInput.files || !fileInput.files[0]) {
      return showToast('Payment proof photo is required', true);
    }
    const formData = new FormData();
    formData.append('amount_bif', $('#bf-amount').value);
    formData.append('payment_account_id', $('#bf-account').value);
    formData.append('payment_reference', $('#bf-ref').value);
    formData.append('proof', fileInput.files[0]);

    const res = await fetch(API + '/float/requests', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: formData
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to submit float request');
    showToast('Submitted');
    activeTab = 'myfloat';
    renderTabs();
    renderContent();
  } catch (e) { showToast(e.message, true); }
};
window.doDeposit = async () => {
  const body = { customer_id: $('#dep-cust').value, amount_bif: Number($('#dep-amount').value), pin: $('#dep-pin').value };
  try { await api('/txn/deposit', 'POST', body); showToast('Deposit completed'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.doWithdraw = async () => {
  const body = { customer_id: $('#wdr-cust').value, amount_buc: Number($('#wdr-amount').value), pin: $('#wdr-pin').value };
  try { await api('/txn/withdraw', 'POST', body); showToast('Withdraw completed'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.doTransferAgent = async () => {
  const body = {
    from_customer_id: $('#tr-from').value,
    to_customer_id: $('#tr-to').value,
    amount_buc: Number($('#tr-amount').value),
    pin: $('#tr-pin').value
  };
  try { await api('/txn/transfer/agent', 'POST', body); showToast('Transfer completed'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};
window.doPayment = async () => {
  const body = {
    customer_id: $('#pay-cust').value,
    merchant: $('#pay-merchant').value,
    amount_buc: Number($('#pay-amount').value),
    pin: $('#pay-pin').value
  };
  try { await api('/txn/payment', 'POST', body); showToast('Payment completed'); renderContent(); }
  catch (e) { showToast(e.message, true); }
};

// ============================================
// CUSTOMER VIEWS
// ============================================
async function renderCustomerTab(tab) {
  const c = $('#content');
  if (tab === 'dash') {
    const d = await api('/dashboard/customer');
    c.innerHTML = `
      <div class="card">
        <h3>Wallet Balance</h3>
        <div class="big gold">${d.wallet ? fmt(d.wallet.balance) + ' BUC' : '0.00 BUC'}</div>
        <div class="small">${currentUser.customer_code || ''}</div>
      </div>
      <div class="section-title">Recent Transactions</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Type</th><th>Amount</th><th>Fee</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>
            ${d.recent_transactions.map(t => `
              <tr>
                <td class="mono">${t.transaction_ref}</td>
                <td>${t.transaction_type}</td>
                <td>${fmt(t.amount)} ${t.currency}</td>
                <td>${fmt(t.fee_amount)}</td>
                <td>${badge(t.status)}</td>
                <td class="mono">${fmtDate(t.created_at)}</td>
              </tr>`).join('') || '<tr><td colspan="6">No transactions</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === 'send') {
    c.innerHTML = `
      <div class="form">
        <h3 style="margin:0 0 8px;color:var(--gold-2)">Send BUC to Another Customer</h3>
        <label>Recipient Customer ID</label><input id="cs-to" />
        <label>Amount BUC</label><input id="cs-amount" type="number" />
        <label>Your PIN</label><input id="cs-pin" type="password" />
        <button onclick="doCustomerTransfer()">Send</button>
      </div>
    `;
  } else if (tab === 'rewards') {
    const d = await api('/rewards/my-progress');
    const pct = Math.min(100, (d.current_window_count / d.min_transactions) * 100);
    c.innerHTML = `
      <div class="card">
        <h3>Reward Progress (${d.window_days}-day window)</h3>
        <div class="big">${d.current_window_count} / ${d.min_transactions} transactions</div>
        <div class="progress-bar"><div style="width:${pct}%"></div></div>
        <div class="small">Fees paid in window: ${fmt(d.current_window_fees)} BUC · Reward %: ${d.reward_percentage}%</div>
      </div>
      <div class="section-title">Reward History</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Window</th><th>Tx</th><th>Fees</th><th>Reward</th><th>Status</th><th>Reason</th></tr></thead>
          <tbody>
            ${d.history.map(r => `
              <tr>
                <td class="mono">${r.window_start} → ${r.window_end}</td>
                <td>${r.transaction_count}</td>
                <td>${fmt(r.total_fees_buc)}</td>
                <td>${fmt(r.final_reward)}</td>
                <td>${badge(r.status)}</td>
                <td>${r.denial_reason || '-'}</td>
              </tr>`).join('') || '<tr><td colspan="6">No rewards yet</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === 'mytxns') {
    const txns = await api('/statements/customer/' + currentUser.id);
    c.innerHTML = `
      <div class="section-title">My Transactions</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ref</th><th>Type</th><th>Amount</th><th>Fee</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>
            ${txns.map(t => `
              <tr>
                <td class="mono">${t.transaction_ref}</td>
                <td>${t.transaction_type}</td>
                <td>${fmt(t.amount)} ${t.currency}</td>
                <td>${fmt(t.fee_amount)}</td>
                <td>${badge(t.status)}</td>
                <td class="mono">${fmtDate(t.created_at)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}

window.doCustomerTransfer = async () => {
  const body = { to_customer_id: $('#cs-to').value, amount_buc: Number($('#cs-amount').value), pin: $('#cs-pin').value };
  try { await api('/txn/transfer/customer', 'POST', body); showToast('Transfer sent'); activeTab = 'mytxns'; renderTabs(); renderContent(); }
  catch (e) { showToast(e.message, true); }
};

// ============================================
// BOOT
// ============================================
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    await login($('#login-username').value, $('#login-password').value);
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});
$('#logout-btn').addEventListener('click', logout);

if (token && currentUser) {
  enterApp();
} else {
  $('#login-view').classList.add('active');
}
