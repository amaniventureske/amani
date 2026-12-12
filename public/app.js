import { startRealtimeMessages } from '/realtime.js';

// Amani MotoSpares Unified Platform - Frontend Application
// Authenticated, Role-Based, Supabase-backed, Zero Firebase.

const NAV_SECTIONS = [
  {
    section: 'OVERVIEW',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', roles: ['administrator', 'inventory_manager'] },
      { id: 'reports', label: 'Reports & Analytics', icon: 'pie-chart', roles: ['administrator', 'inventory_manager'] }
    ]
  },
  {
    section: 'POINT OF SALE',
    items: [
      { id: 'pos-dashboard', label: 'POS Dashboard', icon: 'store', roles: ['administrator'] },
      { id: 'pos-new-sale', label: 'New Sale', icon: 'shopping-cart', roles: ['administrator', 'retail_cashier'] },
      { id: 'pos-sales-history', label: 'Sales History', icon: 'receipt', roles: ['administrator', 'retail_cashier'] },
      { id: 'pos-receipts', label: 'Receipts', icon: 'printer', roles: ['administrator', 'retail_cashier'] },
      { id: 'pos-returns', label: 'Returns', icon: 'rotate-ccw', roles: ['administrator', 'retail_cashier'] },
      { id: 'pos-cash', label: 'Cash Management', icon: 'wallet', roles: ['administrator', 'retail_cashier'] }
    ]
  },
  {
    section: 'WHOLESALE',
    items: [
      { id: 'ws-dashboard', label: 'Wholesale Dashboard', icon: 'truck', roles: ['administrator', 'wholesale_staff'] },
      { id: 'ws-shop-stock', label: 'Shop Stock', icon: 'warehouse', roles: ['wholesale_staff'] },
      { id: 'ws-request-stock', label: 'Request General Stock', icon: 'clipboard-plus', roles: ['wholesale_staff'] },
      { id: 'ws-my-requests', label: 'My Stock Requests', icon: 'clipboard-check', roles: ['wholesale_staff'] },
      { id: 'ws-car-stock', label: 'My Vehicle Inventory', icon: 'map-pin', roles: ['wholesale_staff'] },
      { id: 'ws-customer-orders', label: 'Customer Orders', icon: 'shopping-bag', roles: ['wholesale_staff'] },
      { id: 'ws-new-sale', label: 'Direct Vehicle Sale', icon: 'package-plus', roles: ['administrator', 'wholesale_staff'] },
      { id: 'ws-orders', label: 'Order History', icon: 'file-text', roles: ['administrator', 'wholesale_staff'] },
      { id: 'ws-returns', label: 'Returns', icon: 'rotate-ccw', roles: ['wholesale_staff'] },
      { id: 'ws-customers', label: 'Customers', icon: 'users', roles: ['administrator', 'wholesale_staff'] },
      { id: 'admin-stock-requests', label: 'General Stock Requests', icon: 'clipboard-check', roles: ['administrator'] },
      { id: 'admin-stock-issuance', label: 'Stock Issuance', icon: 'package-check', roles: ['administrator'] },
      { id: 'admin-ws-orders', label: 'Customer Order Fulfilment', icon: 'shopping-bag', roles: ['administrator'] },
      { id: 'admin-returns-reversals', label: 'Returns & Reversals', icon: 'shield-alert', roles: ['administrator'] },
      { id: 'ws-car-stock', label: 'Vehicle Inventory', icon: 'map-pin', roles: ['administrator'] },
      { id: 'admin-ws-reconciliation', label: 'Wholesale Reconciliation', icon: 'bar-chart-3', roles: ['administrator'] },
      { id: 'ws-settlements', label: 'Settlements', icon: 'scale', roles: ['administrator'] },
      { id: 'ws-commissions', label: 'Commissions', icon: 'coins', roles: ['administrator'] },
      { id: 'ws-credit', label: 'Credit Management', icon: 'credit-card', roles: ['administrator'] }
    ]
  },
  {
    section: 'INVENTORY',
    items: [
      { id: 'inv-catalogue', label: 'Product Catalogue', icon: 'boxes', roles: ['administrator', 'inventory_manager'] },
      { id: 'inv-levels', label: 'Stock Levels', icon: 'layers', roles: ['administrator', 'inventory_manager'] },
      { id: 'inv-transfers', label: 'Stock Transfers', icon: 'arrow-left-right', roles: ['administrator', 'inventory_manager'] },
      { id: 'inv-movements', label: 'Stock Movements', icon: 'history', roles: ['administrator', 'inventory_manager'] },
      { id: 'inv-adjustments', label: 'Stock Adjustments', icon: 'sliders-horizontal', roles: ['administrator', 'inventory_manager'] },
      { id: 'inv-categories', label: 'Categories', icon: 'tags', roles: ['administrator', 'inventory_manager'] }
    ]
  },
  {
    section: 'SUPPLY MANAGEMENT',
    items: [
      { id: 'sup-suppliers', label: 'Suppliers', icon: 'factory', roles: ['administrator', 'inventory_manager'] },
      { id: 'sup-purchases', label: 'Purchases', icon: 'clipboard-list', roles: ['administrator', 'inventory_manager'] },
      { id: 'sup-receiving', label: 'Stock Receiving', icon: 'package-check', roles: ['administrator', 'inventory_manager'] }
    ]
  },
  {
    section: 'COMMUNICATION',
    items: [
      { id: 'messages', label: 'Amani Messages', icon: 'message-square', roles: ['administrator', 'wholesale_staff', 'retail_cashier', 'inventory_manager'] }
    ]
  },
  {
    section: 'SYSTEM',
    items: [
      { id: 'sys-staff', label: 'Staff Management', icon: 'user-cog', roles: ['administrator'] },
      { id: 'sys-audit', label: 'Audit Logs', icon: 'shield-alert', roles: ['administrator'] },
      { id: 'sys-settings', label: 'Settings', icon: 'settings', roles: ['administrator'] }
    ]
  }
];

const ROLE_LABELS = {
  administrator: 'Administrator',
  wholesale_staff: 'Wholesale Staff',
  retail_cashier: 'Retail Cashier',
  inventory_manager: 'Inventory Manager'
};

const state = {
  user: null,
  accessToken: null,
  realtime: null,
  stopRealtime: null,
  unreadMessages: 0,
  activeConvId: null,
  page: 'dashboard',
  loading: false,
  categories: [],
  products: [],
  locations: [],
  balances: [],
  customers: [],
  suppliers: [],
  settings: {},
  posCart: [],
  posSearch: '',
  posPriceMode: 'retail',
  wsCart: [],
  wsSearch: '',
  wsSelectedVehicleId: '',
  receivingItems: [],
  loadItems: [],
  transferItems: []
};

const VAT_RATE = 0.16;
const kes = (v) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const costIncl = (ex) => Math.round(Number(ex || 0) * (1 + VAT_RATE) * 100) / 100;

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    signal: AbortSignal.timeout(20000),
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    state.user = null;
    showAuthShell();
    throw new Error('Session expired. Please sign in again.');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg, type = 'success') {
  const el = document.getElementById('toast-banner');
  const iconName = type === 'error' ? 'alert-circle' : type === 'warning' ? 'alert-triangle' : 'check-circle-2';
  el.className = `toast-banner ${type}`;
  el.innerHTML = `<i data-lucide="${iconName}"></i><span>${esc(msg)}</span>`;
  el.classList.remove('hidden');
  refreshIcons();
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 4500);
}

function getShopLocation() {
  return state.locations.find(l => l.is_default_shop) || state.locations.find(l => l.location_type === 'shop');
}

function getVehicleLocations() {
  return state.locations.filter(l => l.location_type === 'vehicle');
}

function getStockAt(productId, locationId) {
  const bal = state.balances.find(b => b.product_id === productId && b.location_id === locationId);
  return bal ? Number(bal.quantity) : 0;
}

function getVehiclePrice(product, locationId) {
  const bal = state.balances.find(b => b.product_id === product.id && b.location_id === locationId);
  return (bal && bal.vehicle_selling_price != null) ? Number(bal.vehicle_selling_price) : Number(product.wholesale_price);
}

function getAllowedNavSections() {
  const role = state.user?.role || 'administrator';
  return NAV_SECTIONS
    .map(sec => ({
      section: sec.section,
      items: sec.items.filter(it => it.roles.includes(role))
    }))
    .filter(sec => sec.items.length > 0);
}

function getDefaultPageForRole(role) {
  if (role === 'wholesale_staff') return 'ws-dashboard';
  if (role === 'retail_cashier') return 'pos-new-sale';
  if (role === 'inventory_manager') return 'inv-levels';
  return 'dashboard';
}

function renderSidebar() {
  const nav = document.getElementById('sidebar-nav');
  const sections = getAllowedNavSections();
  nav.innerHTML = sections.map(sec => `
    <div class="nav-section-label">${sec.section}</div>
    ${sec.items.map(item => `
      <button class="nav-item ${state.page === item.id ? 'active' : ''}" data-page="${item.id}" title="${item.label}">
        <i data-lucide="${item.icon}"></i>
        <span class="nav-label">${item.label}</span>
        ${item.id === 'messages' && state.unreadMessages > 0 ? `<span class="nav-badge">${state.unreadMessages}</span>` : ''}
      </button>
    `).join('')}
  `).join('');

  nav.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => navigate(btn.dataset.page));
  });

  const userCard = document.getElementById('sidebar-user-card');
  if (state.user) {
    userCard.innerHTML = `
      <div class="user-card-info">
        <div class="user-card-name">${esc(state.user.full_name)}</div>
        <div class="user-card-role">${esc(ROLE_LABELS[state.user.role] || state.user.role)}</div>
      </div>
      <button class="btn-ghost-light" id="btn-logout" title="Sign out">
        <i data-lucide="log-out"></i>
      </button>
    `;
    document.getElementById('btn-logout').onclick = logout;
  }
  refreshIcons();
}

function findNavMeta(pageId) {
  for (const sec of getAllowedNavSections()) {
    const item = sec.items.find(i => i.id === pageId);
    if (item) return { section: sec.section, item };
  }
  return { section: 'OVERVIEW', item: { label: 'Dashboard' } };
}

async function refreshBootstrap() {
  const data = await api('/api/bootstrap');
  state.categories = data.categories || [];
  state.products = data.products || [];
  state.locations = data.locations || [];
  state.balances = data.balances || [];
  state.customers = data.customers || [];
  state.suppliers = data.suppliers || [];
  state.settings = data.settings || {};
  state.unreadMessages = Number(data.unread_messages || 0);
  if (!state.wsSelectedVehicleId) {
    const firstVeh = getVehicleLocations()[0];
    if (firstVeh) state.wsSelectedVehicleId = firstVeh.id;
  }
}

async function navigate(pageId) {
  const allowedIds = getAllowedNavSections().flatMap(s => s.items.map(i => i.id));
  if (!allowedIds.includes(pageId)) {
    pageId = getDefaultPageForRole(state.user?.role);
  }
  state.page = pageId;
  document.getElementById('sidebar').classList.remove('mobile-open');
  document.getElementById('sidebar-backdrop').classList.remove('visible');
  renderSidebar();
  const meta = findNavMeta(pageId);
  document.getElementById('page-eyebrow').textContent = meta.section;
  document.getElementById('page-title').textContent = meta.item.label;
  document.getElementById('topbar-actions').innerHTML = '';
  await renderCurrentPage();
  refreshIcons();
}

function openModal({ title, bodyHtml, footHtml = '', wide = false }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-overlay" id="modal-overlay">
      <div class="modal ${wide ? 'wide' : ''}">
        <div class="modal-head">
          <h3>${title}</h3>
          <button class="btn btn-sm" id="modal-close-btn"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ''}
      </div>
    </div>
  `;
  document.getElementById('modal-close-btn').onclick = closeModal;
  document.getElementById('modal-overlay').onclick = (e) => {
    if (e.target.id === 'modal-overlay') closeModal();
  };
}

function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
}

function printThermalReceipt({ title, receiptNo, dateStr, metaRows, items, total, payments }) {
  const biz = state.settings.business || { legal_name: 'AMANI VENTURES', phone: '0748201687', email: 'amaniventureske@gmail.com' };
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(receiptNo)}</title>
  <style>
    @page { size: 80mm auto; margin: 0; }
    body { width: 80mm; margin: 0; padding: 4mm; font-family: 'Courier New', monospace; font-size: 12px; color: #000; }
    .center { text-align: center; } .div { border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; } td { padding: 2px 0; vertical-align: top; }
    .r { text-align: right; } .tot { font-weight: 700; font-size: 14px; border-top: 1px dashed #000; padding-top: 6px; }
  </style></head><body>
  <div class="center"><strong>${esc(biz.legal_name)}</strong><br>${esc(title)}<br>Tel: ${esc(biz.phone)}</div>
  <div class="div"></div>
  <table>
    <tr><td>Receipt:</td><td class="r">${esc(receiptNo)}</td></tr>
    <tr><td>Date:</td><td class="r">${esc(dateStr)}</td></tr>
    ${metaRows.map(([k, v]) => `<tr><td>${esc(k)}:</td><td class="r">${esc(v)}</td></tr>`).join('')}
  </table>
  <div class="div"></div>
  <table>
    <tr><td><strong>Qty</strong></td><td><strong>Item</strong></td><td class="r"><strong>KES</strong></td></tr>
    ${items.map(i => `<tr><td>${i.quantity}</td><td>${esc(i.product_name)}</td><td class="r">${Number(i.line_total).toLocaleString()}</td></tr>`).join('')}
  </table>
  <div class="div"></div>
  <table>
    ${payments.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${Number(v).toLocaleString()}</td></tr>`).join('')}
    <tr class="tot"><td>TOTAL</td><td class="r">${Number(total).toLocaleString()}</td></tr>
  </table>
  <div class="center" style="margin-top:10px;">Thank you for your business.</div>
  </body></html>`;

  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const d = iframe.contentWindow.document;
  d.open(); d.write(html); d.close();
  setTimeout(() => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => iframe.remove(), 4000);
  }, 250);
}

// ============================================================================
// PAGE ROUTER & RENDERERS
// ============================================================================
async function renderCurrentPage() {
  const el = document.getElementById('page-content');
  el.innerHTML = `<div class="loading-state"><i data-lucide="loader-2"></i> Loading data...</div>`;
  try {
    await refreshBootstrap();
    switch (state.page) {
      case 'dashboard': return await renderOverviewDashboard(el);
      case 'reports': return await renderReportsPage(el);
      case 'pos-dashboard': return await renderPosDashboard(el);
      case 'pos-new-sale': return await renderPosNewSale(el);
      case 'pos-sales-history': return await renderPosSalesHistory(el);
      case 'pos-receipts': return await renderPosReceipts(el);
      case 'pos-returns': return await renderReturnsPage(el, 'retail');
      case 'pos-cash': return await renderCashManagement(el);
      case 'ws-dashboard': return await renderWholesaleDashboard(el);
      case 'ws-new-sale': return await renderWholesaleNewSale(el);
      case 'ws-shop-stock': return await renderWsShopStock(el);
      case 'ws-request-stock': return await renderWsRequestStock(el);
      case 'ws-my-requests': return await renderWsMyRequests(el);
      case 'ws-customer-orders': return await renderWsCustomerOrders(el);
      case 'ws-returns': return await renderWsReturns(el);
      case 'admin-stock-requests': return await renderAdminStockRequests(el);
      case 'admin-stock-issuance': return await renderAdminStockIssuance(el);
      case 'admin-ws-orders': return await renderAdminWholesaleOrders(el);
      case 'admin-returns-reversals': return await renderAdminReturnsReversals(el);
      case 'admin-ws-reconciliation': return await renderAdminWsReconciliation(el);
      case 'ws-orders': return await renderWholesaleOrders(el);
      case 'ws-car-stock': return await renderCarRouteStock(el);
      case 'ws-customers': return await renderCustomersPage(el, 'wholesale');
      case 'ws-settlements': return await renderSettlementsPage(el);
      case 'ws-commissions': return await renderCommissionsPage(el);
      case 'ws-credit': return await renderCreditManagementPage(el);
      case 'inv-catalogue': return await renderProductCatalogue(el);
      case 'inv-levels': return await renderStockLevels(el);
      case 'inv-transfers': return await renderStockTransfers(el);
      case 'inv-movements': return await renderStockMovements(el);
      case 'inv-adjustments': return await renderStockAdjustments(el);
      case 'inv-categories': return await renderCategoriesPage(el);
      case 'sup-suppliers': return await renderSuppliersPage(el);
      case 'sup-purchases': return await renderPurchasesPage(el);
      case 'sup-receiving': return await renderStockReceivingPage(el);
      case 'messages': return await renderMessagesPage(el);
      case 'sys-staff': return await renderStaffManagementPage(el);
      case 'sys-audit': return await renderAuditLogsPage(el);
      case 'sys-settings': return await renderSettingsPage(el);
    }
  } catch (err) {
    el.innerHTML = `<div class="card"><div class="text-danger"><i data-lucide="alert-triangle"></i> ${esc(err.message)}</div></div>`;
  }
}

// ---- 1. OVERVIEW: Dashboard & Reports ----
async function renderOverviewDashboard(el) {
  const report = await api('/api/reports');
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-primary btn-sm" id="qa-pos"><i data-lucide="shopping-cart"></i> New POS Sale</button>
    <button class="btn btn-gold btn-sm" id="qa-ws"><i data-lucide="package-plus"></i> New Wholesale Sale</button>
  `;
  document.getElementById('qa-pos').onclick = () => navigate('pos-new-sale');
  document.getElementById('qa-ws').onclick = () => navigate('ws-new-sale');

  const shop = getShopLocation();
  const lowStock = state.products.filter(p => {
    const qty = shop ? getStockAt(p.id, shop.id) : 0;
    return qty <= p.min_stock;
  });

  const isAdmin = state.user?.role === 'administrator';
  el.innerHTML = `
    <div class="metrics-grid">
      ${isAdmin ? `
        <div class="metric accent"><div class="metric-label">Total Revenue</div><div class="metric-value">${kes(report.revenue.total)}</div><div class="metric-sub">POS ${kes(report.revenue.retail)} · Wholesale ${kes(report.revenue.wholesale)}</div></div>
        <div class="metric"><div class="metric-label">Net Profit</div><div class="metric-value">${kes(report.profit.net)}</div><div class="metric-sub">Gross ${kes(report.profit.total_gross)} − Exp ${kes(report.profit.expenses)}</div></div>
        <div class="metric"><div class="metric-label">Cash Drawer & Mobile</div><div class="metric-value">${kes(report.balances.cash_drawer + report.balances.mobile_money)}</div><div class="metric-sub">Cash ${kes(report.balances.cash_drawer)} · Mobile ${kes(report.balances.mobile_money)}</div></div>
      ` : `
        <div class="metric accent"><div class="metric-label">Total Products</div><div class="metric-value">${report.inventory.total_products}</div><div class="metric-sub">Central catalogue</div></div>
        <div class="metric"><div class="metric-label">Low Stock Alerts</div><div class="metric-value">${report.inventory.low_stock_count}</div><div class="metric-sub">${report.inventory.out_of_stock_count} out of stock</div></div>
        <div class="metric"><div class="metric-label">Supplier Balances</div><div class="metric-value">${kes(report.balances?.supplier_balance_owed || 0)}</div><div class="metric-sub">Payables</div></div>
      `}
      <div class="metric"><div class="metric-label">Inventory Valuation</div><div class="metric-value">${kes(report.inventory.shop_stock_value + report.inventory.vehicle_stock_value)}</div><div class="metric-sub">Shop ${kes(report.inventory.shop_stock_value)} · Vehicles ${kes(report.inventory.vehicle_stock_value)}</div></div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><span class="card-title">${isAdmin ? 'Receivables & Payables' : 'Inventory Summary'}</span></div>
        <table>
          ${isAdmin ? `
            <tr><td>Customer Credit Owed</td><td class="text-danger"><strong>${kes(report.balances.customer_credit_owed)}</strong></td></tr>
            <tr><td>Supplier Balances Owed</td><td class="text-danger"><strong>${kes(report.balances.supplier_balance_owed)}</strong></td></tr>
            <tr><td>Salesman Commissions Due</td><td><strong>${kes(report.balances.commission_balance_due)}</strong></td></tr>
          ` : `
            <tr><td>Shop Stock Value</td><td><strong>${kes(report.inventory.shop_stock_value)}</strong></td></tr>
            <tr><td>Vehicle Stock Value</td><td><strong>${kes(report.inventory.vehicle_stock_value)}</strong></td></tr>
            <tr><td>Supplier Balances Owed</td><td class="text-danger"><strong>${kes(report.balances?.supplier_balance_owed || 0)}</strong></td></tr>
          `}
          <tr><td>Active Vehicles / Routes</td><td><strong>${getVehicleLocations().length}</strong></td></tr>
        </table>
      </div>
      <div class="card">
        <div class="card-header">
          <span class="card-title">Low & Out-of-Stock Alerts (${lowStock.length})</span>
          <button class="btn btn-sm" id="btn-go-levels">View Stock Levels</button>
        </div>
        ${lowStock.length === 0 ? `<div class="empty-box">No stock alerts. ${state.products.length === 0 ? 'Add products in Product Catalogue to begin.' : 'All products are above minimum stock.'}</div>` : `
          <div class="table-wrap"><table><thead><tr><th>Part</th><th>Shop Qty</th><th>Min</th></tr></thead><tbody>
            ${lowStock.slice(0, 6).map(p => {
              const qty = shop ? getStockAt(p.id, shop.id) : 0;
              return `<tr><td>${esc(p.name)}</td><td><span class="badge ${qty <= 0 ? 'badge-danger' : 'badge-warning'}">${qty}</span></td><td>${p.min_stock}</td></tr>`;
            }).join('')}
          </tbody></table></div>
        `}
      </div>
    </div>
  `;
  document.getElementById('btn-go-levels').onclick = () => navigate('inv-levels');
}

async function renderReportsPage(el) {
  const from = state.reportFrom || '';
  const to = state.reportTo || '';
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const report = await api(`/api/reports?${q.toString()}`);

  el.innerHTML = `
    <div class="card">
      <div class="flex">
        <div style="flex:1;min-width:160px;"><label>From Date</label><input type="date" id="rep-from" value="${esc(from)}"></div>
        <div style="flex:1;min-width:160px;"><label>To Date</label><input type="date" id="rep-to" value="${esc(to)}"></div>
        <button class="btn btn-primary" style="margin-top:18px;" id="rep-apply">Apply Filter</button>
        <button class="btn" style="margin-top:18px;" id="rep-clear">All Time</button>
      </div>
    </div>
    <div class="metrics-grid">
      ${report.profit ? `
        <div class="metric accent"><div class="metric-label">Total Revenue</div><div class="metric-value">${kes(report.revenue.total)}</div><div class="metric-sub">${report.counts.retail_sales} POS · ${report.counts.wholesale_sales} Wholesale</div></div>
        <div class="metric"><div class="metric-label">Total Gross Profit</div><div class="metric-value">${kes(report.profit.total_gross)}</div><div class="metric-sub">POS ${kes(report.profit.retail_gross)} · WS ${kes(report.profit.wholesale_gross)}</div></div>
        <div class="metric"><div class="metric-label">Expenses & Commissions</div><div class="metric-value">${kes(report.profit.expenses + report.profit.commissions)}</div><div class="metric-sub">Exp ${kes(report.profit.expenses)} · Comm ${kes(report.profit.commissions)}</div></div>
        <div class="metric"><div class="metric-label">Net Profit</div><div class="metric-value ${report.profit.net >= 0 ? 'text-success' : 'text-danger'}">${kes(report.profit.net)}</div></div>
      ` : `
        <div class="metric accent"><div class="metric-label">Total Products</div><div class="metric-value">${report.inventory.total_products}</div></div>
        <div class="metric"><div class="metric-label">Shop Stock Value</div><div class="metric-value">${kes(report.inventory.shop_stock_value)}</div></div>
        <div class="metric"><div class="metric-label">Vehicle Stock Value</div><div class="metric-value">${kes(report.inventory.vehicle_stock_value)}</div></div>
        <div class="metric"><div class="metric-label">Low / Out of Stock</div><div class="metric-value">${report.inventory.low_stock_count} / ${report.inventory.out_of_stock_count}</div></div>
      `}
    </div>
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><span class="card-title">Fast Moving Products</span></div>
        ${report.fast_moving.length === 0 ? '<div class="empty-box">No product sales recorded yet.</div>' : `
          <table><thead><tr><th>Part</th><th>Sold Qty</th><th>Shop Stock</th></tr></thead><tbody>
          ${report.fast_moving.map(p => `<tr><td>${esc(p.name)}</td><td><strong>${p.sold_qty}</strong></td><td>${p.shop_stock}</td></tr>`).join('')}
          </tbody></table>
        `}
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Payment Channels Breakdown</span></div>
        <table>
          <thead><tr><th>Channel</th><th>Cash</th><th>Mobile Money</th><th>Credit</th></tr></thead>
          <tbody>
            <tr><td><strong>Retail POS</strong></td><td>${kes(report.payments.retail.cash)}</td><td>${kes(report.payments.retail.mobile_money)}</td><td>${kes(report.payments.retail.credit)}</td></tr>
            <tr><td><strong>Wholesale</strong></td><td>${kes(report.payments.wholesale.cash)}</td><td>${kes(report.payments.wholesale.mobile_money)}</td><td>${kes(report.payments.wholesale.credit)}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
  document.getElementById('rep-apply').onclick = () => {
    state.reportFrom = document.getElementById('rep-from').value;
    state.reportTo = document.getElementById('rep-to').value;
    renderCurrentPage();
  };
  document.getElementById('rep-clear').onclick = () => {
    state.reportFrom = ''; state.reportTo = ''; renderCurrentPage();
  };
}

// ---- 2. POINT OF SALE ----
async function renderPosDashboard(el) {
  const [sales, cashBal, returns] = await Promise.all([
    api('/api/pos/sales'),
    api('/api/cash-balances'),
    api('/api/returns?channel=retail')
  ]);
  const today = new Date().toISOString().split('T')[0];
  const todaySales = sales.filter(s => s.sale_date === today && s.status !== 'revoked');
  const todayRev = todaySales.reduce((s, r) => s + Number(r.net_total), 0);
  const pendingReturns = returns.filter(r => r.status === 'pending').length;

  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-gold btn-sm" id="pos-go-sale"><i data-lucide="plus"></i> New Retail Sale</button>`;
  document.getElementById('pos-go-sale').onclick = () => navigate('pos-new-sale');

  el.innerHTML = `
    <div class="metrics-grid">
      <div class="metric accent"><div class="metric-label">Today's POS Revenue</div><div class="metric-value">${kes(todayRev)}</div><div class="metric-sub">${todaySales.length} receipts today</div></div>
      <div class="metric"><div class="metric-label">Shop Cash Drawer</div><div class="metric-value">${kes(cashBal.cash)}</div></div>
      <div class="metric"><div class="metric-label">Shop Mobile Money</div><div class="metric-value">${kes(cashBal.mobile_money)}</div></div>
      <div class="metric"><div class="metric-label">Pending POS Returns</div><div class="metric-value">${pendingReturns}</div></div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">Recent Retail Counter Sales</span></div>
      ${sales.length === 0 ? '<div class="empty-box">No POS sales recorded yet.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Mode</th><th>Net Total</th><th>Status</th></tr></thead><tbody>
        ${sales.slice(0, 12).map(s => `<tr><td><strong>${esc(s.receipt_no)}</strong></td><td>${esc(s.sale_date)}</td><td>${esc(s.customer_name)}</td><td><span class="badge badge-neutral">${esc(s.price_mode)}</span></td><td><strong>${kes(s.net_total)}</strong></td><td><span class="badge ${s.status === 'complete' ? 'badge-success' : 'badge-warning'}">${esc(s.status)}</span></td></tr>`).join('')}
        </tbody></table></div>
      `}
    </div>
  `;
}

async function renderPosNewSale(el) {
  const shop = getShopLocation();
  if (!shop) { el.innerHTML = '<div class="card">Shop Counter location missing.</div>'; return; }

  const filtered = state.products.filter(p => {
    const q = state.posSearch.toLowerCase().trim();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.part_number.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q);
  });

  const cartTotal = state.posCart.reduce((s, c) => s + c.unit_price * c.quantity, 0);

  document.getElementById('topbar-actions').innerHTML = `
    <div class="flex">
      <button class="btn btn-sm ${state.posPriceMode === 'retail' ? 'btn-primary' : ''}" id="mode-retail">Retail Pricing</button>
      <button class="btn btn-sm ${state.posPriceMode === 'wholesale' ? 'btn-gold' : ''}" id="mode-wholesale">Counter Wholesale Pricing</button>
    </div>
  `;
  document.getElementById('mode-retail').onclick = () => { state.posPriceMode = 'retail'; state.posCart.forEach(c => c.unit_price = Number(c.product.retail_price)); renderPosNewSale(el); };
  document.getElementById('mode-wholesale').onclick = () => { state.posPriceMode = 'wholesale'; state.posCart.forEach(c => c.unit_price = Number(c.product.wholesale_price)); renderPosNewSale(el); };

  el.innerHTML = `
    <div class="checkout-layout">
      <div>
        <div class="card" style="padding:12px;">
          <input id="pos-search-input" placeholder="Search central catalogue by name, code, part #, or brand..." value="${esc(state.posSearch)}" />
        </div>
        <div class="catalog-grid">
          ${filtered.length === 0 ? `<div class="card empty-box" style="grid-column:1/-1;">${state.products.length === 0 ? 'Product catalogue is empty. Add products first.' : 'No matching products found.'}</div>` : filtered.slice(0, 60).map(p => {
            const qty = getStockAt(p.id, shop.id);
            const price = state.posPriceMode === 'wholesale' ? p.wholesale_price : p.retail_price;
            return `
              <div class="product-tile ${qty <= 0 ? 'disabled' : ''}" data-pid="${p.id}">
                <div class="p-name">${esc(p.name)}</div>
                <div class="p-meta">${esc(p.part_number)} · ${esc(p.brand || 'Generic')}</div>
                <div class="p-price">${kes(price)}</div>
                <div class="p-stock">Shop Stock: <strong>${qty}</strong> ${qty <= p.min_stock ? '<span class="badge badge-warning">Low</span>' : ''}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="cart-box">
        <div class="cart-box-header">
          <span><i data-lucide="shopping-cart"></i> POS Counter Cart (${state.posCart.length})</span>
          ${state.posCart.length ? `<button class="btn btn-sm btn-danger" id="pos-clear-cart">Clear</button>` : ''}
        </div>
        <div class="cart-list">
          ${state.posCart.length === 0 ? '<div class="empty-box">Select products to add to counter sale.</div>' : state.posCart.map((item, idx) => `
            <div class="cart-line">
              <div class="flex-between">
                <strong>${esc(item.product.name)}</strong>
                <button class="btn btn-sm btn-danger" data-rm="${idx}"><i data-lucide="trash-2"></i></button>
              </div>
              <div class="flex mt-1">
                <button class="btn btn-sm" data-dec="${idx}">-</button>
                <strong>${item.quantity}</strong>
                <button class="btn btn-sm" data-inc="${idx}">+</button>
                <input type="number" step="0.01" style="width:105px;margin-left:auto;" value="${item.unit_price}" data-price="${idx}" />
              </div>
              <div class="text-muted mt-1" style="font-size:12px;">Subtotal: <strong>${kes(item.unit_price * item.quantity)}</strong></div>
            </div>
          `).join('')}
        </div>
        <div class="cart-box-footer">
          <div class="flex-between mb-2">
            <span>Total Due</span>
            <strong style="font-size:20px;color:var(--forest);">${kes(cartTotal)}</strong>
          </div>
          <button class="btn btn-gold w-100" id="pos-checkout-btn" ${state.posCart.length === 0 ? 'disabled' : ''}>
            <i data-lucide="check-circle-2"></i> Complete POS Checkout
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('pos-search-input').oninput = (e) => {
    state.posSearch = e.target.value;
    renderPosNewSale(el);
    const inp = document.getElementById('pos-search-input');
    inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
  };

  el.querySelectorAll('.product-tile:not(.disabled)').forEach(tile => {
    tile.onclick = () => {
      const p = state.products.find(x => x.id === tile.dataset.pid);
      if (!p) return;
      const avail = getStockAt(p.id, shop.id);
      const existing = state.posCart.find(c => c.product.id === p.id);
      if (existing) {
        if (existing.quantity >= avail) return toast('Not enough shop stock', 'warning');
        existing.quantity++;
      } else {
        const price = state.posPriceMode === 'wholesale' ? Number(p.wholesale_price) : Number(p.retail_price);
        state.posCart.push({ product: p, quantity: 1, unit_price: price });
      }
      renderPosNewSale(el);
    };
  });

  if (document.getElementById('pos-clear-cart')) {
    document.getElementById('pos-clear-cart').onclick = () => { state.posCart = []; renderPosNewSale(el); };
  }
  el.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { state.posCart.splice(+b.dataset.rm, 1); renderPosNewSale(el); });
  el.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => {
    const it = state.posCart[+b.dataset.dec];
    if (it.quantity <= 1) state.posCart.splice(+b.dataset.dec, 1); else it.quantity--;
    renderPosNewSale(el);
  });
  el.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => {
    const it = state.posCart[+b.dataset.inc];
    const avail = getStockAt(it.product.id, shop.id);
    if (it.quantity >= avail) return toast('Shop stock limit reached', 'warning');
    it.quantity++;
    renderPosNewSale(el);
  });
  el.querySelectorAll('[data-price]').forEach(inp => inp.onchange = () => {
    const it = state.posCart[+inp.dataset.price];
    const v = parseFloat(inp.value);
    if (!(v > 0)) return toast('Price must be greater than zero', 'error');
    it.unit_price = v;
    renderPosNewSale(el);
  });

  document.getElementById('pos-checkout-btn').onclick = () => openPosCheckoutModal(cartTotal, el);
}

function openPosCheckoutModal(total, pageEl) {
  openModal({
    title: 'POS Retail Checkout',
    bodyHtml: `
      <div class="metric accent mb-2"><div class="metric-label">Total Payable</div><div class="metric-value">${kes(total)}</div></div>
      <div class="form-row">
        <label>Customer (required for Credit)</label>
        <select id="chk-pos-cust">
          <option value="">Walk-in Customer</option>
          ${state.customers.map(c => `<option value="${c.id}">${esc(c.name)} (${esc(c.phone || 'no phone')})</option>`).join('')}
        </select>
      </div>
      <div class="grid-3">
        <div class="form-row"><label>Cash (KES)</label><input type="number" id="chk-pos-cash" min="0" step="0.01" value="${total}"></div>
        <div class="form-row"><label>Mobile Money (KES)</label><input type="number" id="chk-pos-mobile" min="0" step="0.01" value="0"></div>
        <div class="form-row"><label>Credit (KES)</label><input type="number" id="chk-pos-credit" min="0" step="0.01" value="0"></div>
      </div>
      <div id="chk-pos-msg" class="text-muted" style="font-size:12px;"></div>
    `,
    footHtml: `
      <button class="btn" id="chk-pos-cancel">Cancel</button>
      <button class="btn btn-gold" id="chk-pos-submit">Confirm & Print Receipt</button>
    `
  });
  document.getElementById('chk-pos-cancel').onclick = closeModal;
  document.getElementById('chk-pos-submit').onclick = async (e) => {
    const btn = e.currentTarget;
    const cash = parseFloat(document.getElementById('chk-pos-cash').value) || 0;
    const mobile = parseFloat(document.getElementById('chk-pos-mobile').value) || 0;
    const credit = parseFloat(document.getElementById('chk-pos-credit').value) || 0;
    const custId = document.getElementById('chk-pos-cust').value || null;
    const cust = state.customers.find(c => c.id === custId);

    if (Math.abs((cash + mobile + credit) - total) > 0.01) {
      document.getElementById('chk-pos-msg').innerHTML = `<span class="text-danger">Payment split (${kes(cash + mobile + credit)}) must equal ${kes(total)}</span>`;
      return;
    }
    if (credit > 0 && !custId) {
      document.getElementById('chk-pos-msg').innerHTML = `<span class="text-danger">Select a customer for credit sales.</span>`;
      return;
    }

    btn.disabled = true;
    try {
      const res = await api('/api/pos/sales', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          price_mode: state.posPriceMode,
          customer_id: custId,
          customer_name: cust ? cust.name : 'Walk-in',
          cash_amount: cash,
          mobile_amount: mobile,
          credit_amount: credit,
          items: state.posCart.map(c => ({ product_id: c.product.id, quantity: c.quantity, unit_price: c.unit_price }))
        })
      });
      const sale = res.sale;
      const printedItems = state.posCart.map(c => ({
        product_name: c.product.name,
        quantity: c.quantity,
        line_total: c.unit_price * c.quantity
      }));
      state.posCart = [];
      closeModal();
      toast(`POS Sale ${sale.receipt_no} completed!`);
      printThermalReceipt({
        title: 'Retail POS Receipt',
        receiptNo: sale.receipt_no,
        dateStr: sale.sale_date,
        metaRows: [['Customer', sale.customer_name]],
        items: printedItems,
        total: sale.total,
        payments: [['Cash', cash], ['Mobile Money', mobile], ['Credit', credit]].filter(p => p[1] > 0)
      });
      await renderCurrentPage();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  };
}

async function renderPosSalesHistory(el) {
  const sales = await api('/api/pos/sales');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">POS Sales History (${sales.length})</span></div>
      ${sales.length === 0 ? '<div class="empty-box">No retail sales recorded yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Items</th><th>Cash</th><th>Mobile</th><th>Credit</th><th>Net Total</th><th>Actions</th></tr></thead>
          <tbody>
            ${sales.map(s => `
              <tr>
                <td><strong>${esc(s.receipt_no)}</strong></td>
                <td>${esc(s.sale_date)}</td>
                <td>${esc(s.customer_name)}</td>
                <td>${(s.items || []).map(i => `${i.quantity}× ${esc(i.product_name)}`).join(', ')}</td>
                <td>${kes(s.cash_amount)}</td>
                <td>${kes(s.mobile_amount)}</td>
                <td>${kes(s.credit_amount)}</td>
                <td><strong>${kes(s.net_total)}</strong></td>
                <td><button class="btn btn-sm" data-print="${s.id}"><i data-lucide="printer"></i></button></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
  el.querySelectorAll('[data-print]').forEach(btn => {
    btn.onclick = () => {
      const s = sales.find(x => x.id === btn.dataset.print);
      if (!s) return;
      printThermalReceipt({
        title: 'Retail POS Receipt',
        receiptNo: s.receipt_no,
        dateStr: s.sale_date,
        metaRows: [['Customer', s.customer_name]],
        items: s.items || [],
        total: s.total,
        payments: [['Cash', s.cash_amount], ['Mobile Money', s.mobile_amount], ['Credit', s.credit_amount]].filter(p => Number(p[1]) > 0)
      });
    };
  });
}

async function renderPosReceipts(el) {
  return renderPosSalesHistory(el);
}

async function renderReturnsPage(el, channel) {
  const [returns, sales] = await Promise.all([
    api(`/api/returns?channel=${channel}`),
    api(channel === 'retail' ? '/api/pos/sales' : '/api/wholesale/sales')
  ]);

  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="btn-new-ret"><i data-lucide="plus"></i> New ${channel === 'retail' ? 'POS' : 'Wholesale'} Return</button>`;
  document.getElementById('btn-new-ret').onclick = () => {
    openModal({
      title: `Submit ${channel === 'retail' ? 'POS' : 'Wholesale'} Return`,
      bodyHtml: `
        <div class="form-row"><label>Select Receipt</label>
          <select id="ret-sale-sel">
            <option value="">-- Choose receipt --</option>
            ${sales.map(s => `<option value="${s.id}">${esc(s.receipt_no)} · ${esc(s.sale_date)} · ${esc(s.customer_name)} · ${kes(s.total)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row"><label>Select Line Item</label><select id="ret-item-sel"><option value="">Choose receipt first</option></select></div>
        <div class="form-row"><label>Quantity to Return</label><input type="number" id="ret-qty" min="1" value="1"></div>
        <div class="form-row"><label>Reason</label><textarea id="ret-reason" rows="2" placeholder="Reason for return..."></textarea></div>
      `,
      footHtml: `<button class="btn" id="ret-cancel">Cancel</button><button class="btn btn-primary" id="ret-save">Submit Return</button>`
    });
    document.getElementById('ret-cancel').onclick = closeModal;
    document.getElementById('ret-sale-sel').onchange = (e) => {
      const s = sales.find(x => x.id === e.target.value);
      const itemSel = document.getElementById('ret-item-sel');
      if (!s) { itemSel.innerHTML = '<option value="">Choose receipt first</option>'; return; }
      itemSel.innerHTML = (s.items || []).map(i => {
        const rem = Number(i.quantity) - Number(i.returned_qty || 0);
        return `<option value="${i.id}" ${rem <= 0 ? 'disabled' : ''}>${esc(i.product_name)} (Returnable: ${rem} @ ${kes(i.unit_price)})</option>`;
      }).join('');
    };
    document.getElementById('ret-save').onclick = async () => {
      try {
        const saleId = document.getElementById('ret-sale-sel').value;
        const saleItemId = document.getElementById('ret-item-sel').value;
        const qty = parseInt(document.getElementById('ret-qty').value, 10);
        const reason = document.getElementById('ret-reason').value.trim();
        await api('/api/returns', {
          method: 'POST',
          body: JSON.stringify({
            channel,
            retail_sale_id: channel === 'retail' ? saleId : null,
            wholesale_sale_id: channel === 'wholesale' ? saleId : null,
            sale_item_id: saleItemId,
            quantity: qty,
            reason,
            idempotency_key: crypto.randomUUID()
          })
        });
        closeModal();
        toast('Return submitted for approval');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">${channel === 'retail' ? 'POS' : 'Wholesale'} Returns (${returns.length})</span></div>
      ${returns.length === 0 ? '<div class="empty-box">No returns recorded yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Qty</th><th>Unit Price</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${returns.map(r => `
              <tr>
                <td>${esc(r.return_date)}</td>
                <td>${r.quantity}</td>
                <td>${kes(r.unit_price)}</td>
                <td>${esc(r.reason)}</td>
                <td><span class="badge ${r.status === 'approved' ? 'badge-success' : r.status === 'rejected' ? 'badge-danger' : 'badge-warning'}">${esc(r.status)}</span></td>
                <td>${r.status === 'pending' ? `
                  <button class="btn btn-sm btn-success" data-decide="${r.id}" data-val="approved">Approve & Refund</button>
                  <button class="btn btn-sm btn-danger" data-decide="${r.id}" data-val="rejected">Reject</button>
                ` : '<span class="text-muted">Resolved</span>'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
  el.querySelectorAll('[data-decide]').forEach(btn => {
    btn.onclick = async () => {
      try {
        await api(`/api/returns/${btn.dataset.decide}/decide`, {
          method: 'POST',
          body: JSON.stringify({ decision: btn.dataset.val })
        });
        toast(`Return ${btn.dataset.val}`);
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderCashManagement(el) {
  const [balances, events, expenses] = await Promise.all([
    api('/api/cash-balances'),
    api('/api/cash-events'),
    api('/api/expenses?scope=shop')
  ]);

  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-primary btn-sm" id="btn-add-exp"><i class="fa-solid fa-minus"></i> Record Shop Expense</button>
    <button class="btn btn-gold btn-sm" id="btn-add-cash"><i data-lucide="plus"></i> Cash Adjustment</button>
  `;

  document.getElementById('btn-add-exp').onclick = () => {
    openModal({
      title: 'Record Shop Expense',
      bodyHtml: `
        <div class="form-row"><label>Description</label><input id="exp-desc" placeholder="e.g. Electricity, Rent, Transport"></div>
        <div class="grid-2">
          <div class="form-row"><label>Category</label><input id="exp-cat" placeholder="Utilities" value="general"></div>
          <div class="form-row"><label>Amount (KES)</label><input type="number" id="exp-amt" min="1" step="0.01"></div>
        </div>
        <div class="form-row"><label>Payment Account</label><select id="exp-acc"><option value="cash">Cash Drawer</option><option value="mobile_money">Mobile Money</option></select></div>
      `,
      footHtml: `<button class="btn" id="exp-c">Cancel</button><button class="btn btn-primary" id="exp-s">Save Expense</button>`
    });
    document.getElementById('exp-c').onclick = closeModal;
    document.getElementById('exp-s').onclick = async () => {
      try {
        await api('/api/expenses', {
          method: 'POST',
          body: JSON.stringify({
            scope: 'shop',
            description: document.getElementById('exp-desc').value,
            category: document.getElementById('exp-cat').value,
            amount: parseFloat(document.getElementById('exp-amt').value),
            payment_method: document.getElementById('exp-acc').value,
            idempotency_key: crypto.randomUUID()
          })
        });
        closeModal(); toast('Expense recorded'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  document.getElementById('btn-add-cash').onclick = () => {
    openModal({
      title: 'Cash / Mobile Money Adjustment',
      bodyHtml: `
        <div class="grid-2">
          <div class="form-row"><label>Account</label><select id="ce-acc"><option value="cash">Cash Drawer</option><option value="mobile_money">Mobile Money</option></select></div>
          <div class="form-row"><label>Direction</label><select id="ce-dir"><option value="in">Cash In (+)</option><option value="out">Cash Out (-)</option></select></div>
        </div>
        <div class="form-row"><label>Amount (KES)</label><input type="number" id="ce-amt" min="1" step="0.01"></div>
        <div class="form-row"><label>Notes</label><input id="ce-notes" placeholder="Opening float / bank deposit..."></div>
      `,
      footHtml: `<button class="btn" id="ce-c">Cancel</button><button class="btn btn-primary" id="ce-s">Record</button>`
    });
    document.getElementById('ce-c').onclick = closeModal;
    document.getElementById('ce-s').onclick = async () => {
      try {
        const shop = getShopLocation();
        await api('/api/cash-events', {
          method: 'POST',
          body: JSON.stringify({
            scope: 'shop',
            location_id: shop?.id,
            account: document.getElementById('ce-acc').value,
            direction: document.getElementById('ce-dir').value,
            event_type: 'manual_adjustment',
            amount: parseFloat(document.getElementById('ce-amt').value),
            notes: document.getElementById('ce-notes').value,
            idempotency_key: crypto.randomUUID()
          })
        });
        closeModal(); toast('Cash event recorded'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  el.innerHTML = `
    <div class="metrics-grid">
      <div class="metric accent"><div class="metric-label">Cash Drawer Balance</div><div class="metric-value">${kes(balances.cash)}</div></div>
      <div class="metric"><div class="metric-label">Mobile Money Balance</div><div class="metric-value">${kes(balances.mobile_money)}</div></div>
      <div class="metric"><div class="metric-label">Shop Expenses Recorded</div><div class="metric-value">${kes(expenses.reduce((s, e) => s + Number(e.amount), 0))}</div></div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">Cash & Mobile Money Ledger</span></div>
      ${events.length === 0 ? '<div class="empty-box">No cash events yet.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Account</th><th>Direction</th><th>Amount</th><th>Notes</th></tr></thead><tbody>
        ${events.slice(0, 50).map(ev => `
          <tr>
            <td>${esc(ev.event_date)}</td>
            <td>${esc(ev.event_type)}</td>
            <td>${esc(ev.account)}</td>
            <td><span class="badge ${ev.direction === 'in' ? 'badge-success' : 'badge-danger'}">${ev.direction.toUpperCase()}</span></td>
            <td><strong>${kes(ev.amount)}</strong></td>
            <td>${esc(ev.notes)}</td>
          </tr>
        `).join('')}
        </tbody></table></div>
      `}
    </div>
  `;
}

// ---- 3. WHOLESALE ----
async function renderWholesaleDashboard(el) {
  const isAdmin = state.user?.role === 'administrator';
  const [sales, commissions, settlements] = await Promise.all([
    api('/api/wholesale/sales'),
    isAdmin ? api('/api/wholesale/commissions') : Promise.resolve([]),
    api('/api/wholesale/settlements')
  ]);
  const vehicles = getVehicleLocations();
  const totalOutUnits = state.balances.filter(b => vehicles.some(v => v.id === b.location_id)).reduce((s, b) => s + Number(b.quantity), 0);
  const totalSalesRev = sales.reduce((s, x) => s + Number(x.total), 0);
  const unsettledRev = sales.filter(s => !s.settled).reduce((s, x) => s + Number(x.total), 0);
  const commDue = commissions.reduce((s, c) => s + Number(c.balance_due), 0);

  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-gold btn-sm" id="ws-go-sale"><i data-lucide="plus"></i> New Wholesale Sale</button>`;
  document.getElementById('ws-go-sale').onclick = () => navigate('ws-new-sale');

  el.innerHTML = `
    <div class="metrics-grid">
      <div class="metric accent"><div class="metric-label">Assigned Vehicles / Routes</div><div class="metric-value">${vehicles.length}</div><div class="metric-sub">${totalOutUnits} units currently loaded</div></div>
      <div class="metric"><div class="metric-label">${isAdmin ? 'Unsettled Route Revenue' : 'Total Sales Volume'}</div><div class="metric-value">${kes(isAdmin ? unsettledRev : totalSalesRev)}</div></div>
      <div class="metric"><div class="metric-label">Completed Orders</div><div class="metric-value">${sales.length}</div></div>
      ${isAdmin
        ? `<div class="metric"><div class="metric-label">Commissions Balance Due</div><div class="metric-value">${kes(commDue)}</div></div>`
        : `<div class="metric"><div class="metric-label">Open Unsettled Revenue</div><div class="metric-value">${kes(unsettledRev)}</div></div>`
      }
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">Vehicle / Route Fleet</span><button class="btn btn-sm" id="ws-go-stock">Manage Car Stock</button></div>
      ${vehicles.length === 0 ? '<div class="empty-box">No wholesale vehicles registered yet. Add one in Car/Route Stock.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Vehicle</th><th>Salesman</th><th>Phone</th><th>Units Loaded</th><th>Status</th></tr></thead><tbody>
        ${vehicles.map(v => {
          const units = state.balances.filter(b => b.location_id === v.id).reduce((s, b) => s + Number(b.quantity), 0);
          return `<tr><td><strong>${esc(v.name)}</strong></td><td>${esc(v.salesman_name)}</td><td>${esc(v.phone || '-')}</td><td><strong>${units}</strong></td><td><span class="badge badge-success">${esc(v.status)}</span></td></tr>`;
        }).join('')}
        </tbody></table></div>
      `}
    </div>
  `;
  document.getElementById('ws-go-stock').onclick = () => navigate('ws-car-stock');
}

async function renderWholesaleNewSale(el) {
  const vehicles = getVehicleLocations();
  if (vehicles.length === 0) {
    el.innerHTML = `<div class="card empty-box">No wholesale vehicles registered yet. Go to <strong>Car/Route Stock</strong> to register a vehicle and load stock from the shop.</div>`;
    return;
  }
  const vehId = state.wsSelectedVehicleId || vehicles[0].id;
  state.wsSelectedVehicleId = vehId;

  const vehProducts = state.products.filter(p => {
    const qty = getStockAt(p.id, vehId);
    if (qty <= 0) return false;
    const q = state.wsSearch.toLowerCase().trim();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || p.part_number.toLowerCase().includes(q);
  });

  const cartTotal = state.wsCart.reduce((s, c) => s + c.unit_price * c.quantity, 0);

  el.innerHTML = `
    <div class="card" style="padding:12px;">
      <div class="grid-2">
        <div>
          <label>Select Vehicle / Route (deducts from this vehicle)</label>
          <select id="ws-veh-sel">
            ${vehicles.map(v => `<option value="${v.id}" ${v.id === vehId ? 'selected' : ''}>${esc(v.name)} — ${esc(v.salesman_name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label>Search Vehicle Stock</label>
          <input id="ws-search-inp" placeholder="Search items on selected vehicle..." value="${esc(state.wsSearch)}" />
        </div>
      </div>
    </div>

    <div class="checkout-layout">
      <div class="catalog-grid">
        ${vehProducts.length === 0 ? '<div class="card empty-box" style="grid-column:1/-1;">No stock loaded on this vehicle. Load stock from the shop in Car/Route Stock.</div>' : vehProducts.map(p => {
          const qty = getStockAt(p.id, vehId);
          const price = getVehiclePrice(p, vehId);
          return `
            <div class="product-tile" data-wpid="${p.id}">
              <div class="p-name">${esc(p.name)}</div>
              <div class="p-meta">${esc(p.part_number)} · ${esc(p.brand || 'Generic')}</div>
              <div class="p-price">${kes(price)}</div>
              <div class="p-stock">On Vehicle: <strong>${qty}</strong></div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="cart-box wholesale">
        <div class="cart-box-header">
          <span><i data-lucide="package-plus"></i> Wholesale Order (${state.wsCart.length})</span>
          ${state.wsCart.length ? `<button class="btn btn-sm btn-danger" id="ws-clear-cart">Clear</button>` : ''}
        </div>
        <div class="cart-list">
          ${state.wsCart.length === 0 ? '<div class="empty-box">Tap vehicle items to build wholesale order.</div>' : state.wsCart.map((item, idx) => `
            <div class="cart-line">
              <div class="flex-between">
                <strong>${esc(item.product.name)}</strong>
                <button class="btn btn-sm btn-danger" data-wrm="${idx}"><i data-lucide="trash-2"></i></button>
              </div>
              <div class="flex mt-1">
                <button class="btn btn-sm" data-wdec="${idx}">-</button>
                <strong>${item.quantity}</strong>
                <button class="btn btn-sm" data-winc="${idx}">+</button>
                <input type="number" step="0.01" style="width:105px;margin-left:auto;" value="${item.unit_price}" data-wprice="${idx}" />
              </div>
              <div class="text-muted mt-1" style="font-size:11.5px;">Min wholesale: ${kes(item.min_price)} · Line: <strong>${kes(item.unit_price * item.quantity)}</strong></div>
            </div>
          `).join('')}
        </div>
        <div class="cart-box-footer">
          <div class="flex-between mb-2">
            <span>Wholesale Total</span>
            <strong style="font-size:20px;color:var(--forest);">${kes(cartTotal)}</strong>
          </div>
          <button class="btn btn-gold w-100" id="ws-checkout-btn" ${state.wsCart.length === 0 ? 'disabled' : ''}>
            <i data-lucide="check-circle-2"></i> Complete Wholesale Checkout
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('ws-veh-sel').onchange = (e) => {
    state.wsSelectedVehicleId = e.target.value;
    state.wsCart = [];
    renderWholesaleNewSale(el);
  };
  document.getElementById('ws-search-inp').oninput = (e) => {
    state.wsSearch = e.target.value;
    renderWholesaleNewSale(el);
    const inp = document.getElementById('ws-search-inp');
    inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
  };

  el.querySelectorAll('[data-wpid]').forEach(tile => {
    tile.onclick = () => {
      const p = state.products.find(x => x.id === tile.dataset.wpid);
      if (!p) return;
      const avail = getStockAt(p.id, vehId);
      const minPrice = getVehiclePrice(p, vehId);
      const existing = state.wsCart.find(c => c.product.id === p.id);
      if (existing) {
        if (existing.quantity >= avail) return toast('Not enough stock on this vehicle', 'warning');
        existing.quantity++;
      } else {
        state.wsCart.push({ product: p, quantity: 1, unit_price: minPrice, min_price: minPrice });
      }
      renderWholesaleNewSale(el);
    };
  });

  if (document.getElementById('ws-clear-cart')) {
    document.getElementById('ws-clear-cart').onclick = () => { state.wsCart = []; renderWholesaleNewSale(el); };
  }
  el.querySelectorAll('[data-wrm]').forEach(b => b.onclick = () => { state.wsCart.splice(+b.dataset.wrm, 1); renderWholesaleNewSale(el); });
  el.querySelectorAll('[data-wdec]').forEach(b => b.onclick = () => {
    const it = state.wsCart[+b.dataset.wdec];
    if (it.quantity <= 1) state.wsCart.splice(+b.dataset.wdec, 1); else it.quantity--;
    renderWholesaleNewSale(el);
  });
  el.querySelectorAll('[data-winc]').forEach(b => b.onclick = () => {
    const it = state.wsCart[+b.dataset.winc];
    const avail = getStockAt(it.product.id, vehId);
    if (it.quantity >= avail) return toast('Vehicle stock limit reached', 'warning');
    it.quantity++;
    renderWholesaleNewSale(el);
  });
  el.querySelectorAll('[data-wprice]').forEach(inp => inp.onchange = () => {
    const it = state.wsCart[+inp.dataset.wprice];
    const v = parseFloat(inp.value);
    if (!(v > 0) || v < it.min_price) {
      toast(`Wholesale price cannot be below ${kes(it.min_price)}`, 'error');
      return renderWholesaleNewSale(el);
    }
    it.unit_price = v;
    renderWholesaleNewSale(el);
  });

  document.getElementById('ws-checkout-btn').onclick = () => openWholesaleCheckoutModal(vehId, cartTotal);
}

function openWholesaleCheckoutModal(vehId, total) {
  const vehicle = state.locations.find(l => l.id === vehId);
  openModal({
    title: `Wholesale Checkout — ${esc(vehicle?.name || '')}`,
    bodyHtml: `
      <div class="metric accent mb-2"><div class="metric-label">Order Total</div><div class="metric-value">${kes(total)}</div></div>
      <div class="form-row">
        <label>Business / Route Customer (required for Credit)</label>
        <select id="wchk-cust">
          <option value="">Walk-in Business</option>
          ${state.customers.map(c => `<option value="${c.id}">${esc(c.name)} (${esc(c.phone || 'no phone')})</option>`).join('')}
        </select>
      </div>
      <div class="grid-3">
        <div class="form-row"><label>Cash (KES)</label><input type="number" id="wchk-cash" min="0" step="0.01" value="${total}"></div>
        <div class="form-row"><label>Mobile Money (KES)</label><input type="number" id="wchk-mob" min="0" step="0.01" value="0"></div>
        <div class="form-row"><label>Credit (KES)</label><input type="number" id="wchk-cred" min="0" step="0.01" value="0"></div>
      </div>
      <div id="wchk-msg" style="font-size:12px;"></div>
    `,
    footHtml: `<button class="btn" id="wchk-c">Cancel</button><button class="btn btn-gold" id="wchk-s">Complete Wholesale Order</button>`
  });
  document.getElementById('wchk-c').onclick = closeModal;
  document.getElementById('wchk-s').onclick = async (e) => {
    const btn = e.currentTarget;
    const cash = parseFloat(document.getElementById('wchk-cash').value) || 0;
    const mobile = parseFloat(document.getElementById('wchk-mob').value) || 0;
    const credit = parseFloat(document.getElementById('wchk-cred').value) || 0;
    const custId = document.getElementById('wchk-cust').value || null;
    const cust = state.customers.find(c => c.id === custId);
    if (Math.abs((cash + mobile + credit) - total) > 0.01) {
      document.getElementById('wchk-msg').innerHTML = `<span class="text-danger">Payment split must equal ${kes(total)}</span>`;
      return;
    }
    if (credit > 0 && !custId) {
      document.getElementById('wchk-msg').innerHTML = `<span class="text-danger">Select a customer for credit.</span>`;
      return;
    }
    btn.disabled = true;
    try {
      const res = await api('/api/wholesale/sales', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          vehicle_location_id: vehId,
          customer_id: custId,
          customer_name: cust ? cust.name : 'Walk-in',
          cash_amount: cash,
          mobile_amount: mobile,
          credit_amount: credit,
          items: state.wsCart.map(c => ({ product_id: c.product.id, quantity: c.quantity, unit_price: c.unit_price }))
        })
      });
      const sale = res.sale;
      const printedItems = state.wsCart.map(c => ({
        product_name: c.product.name,
        quantity: c.quantity,
        line_total: c.unit_price * c.quantity
      }));
      state.wsCart = [];
      closeModal();
      toast(`Wholesale Order ${sale.receipt_no} completed!`);
      printThermalReceipt({
        title: 'Wholesale Receipt',
        receiptNo: sale.receipt_no,
        dateStr: sale.sale_date,
        metaRows: [['Vehicle', vehicle?.name || ''], ['Salesman', vehicle?.salesman_name || ''], ['Customer', sale.customer_name]],
        items: printedItems,
        total: sale.total,
        payments: [['Cash', cash], ['Mobile Money', mobile], ['Credit', credit]].filter(p => p[1] > 0)
      });
      await renderCurrentPage();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  };
}

async function renderWholesaleOrders(el) {
  const sales = await api('/api/wholesale/sales');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Wholesale Orders (${sales.length})</span></div>
      ${sales.length === 0 ? '<div class="empty-box">No wholesale orders yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Receipt</th><th>Date</th><th>Salesman</th><th>Customer</th><th>Items</th><th>Total</th>${state.user?.role === 'administrator' ? '<th>Profit</th><th>Comm (30%)</th>' : '<th>Payment</th>'}<th>Settled</th></tr></thead>
          <tbody>
            ${sales.map(s => `
              <tr>
                <td><strong>${esc(s.receipt_no)}</strong></td>
                <td>${esc(s.sale_date)}</td>
                <td>${esc(s.salesman_name)}</td>
                <td>${esc(s.customer_name)}</td>
                <td>${(s.items || []).map(i => `${i.quantity}× ${esc(i.product_name)}`).join(', ')}</td>
                <td><strong>${kes(s.total)}</strong></td>
                ${state.user?.role === 'administrator'
                  ? `<td class="${Number(s.profit) >= 0 ? 'text-success' : 'text-danger'}">${kes(s.profit)}</td><td>${kes(s.commission)}</td>`
                  : `<td>Cash ${kes(s.cash_amount)} · Mob ${kes(s.mobile_amount)} · Cr ${kes(s.credit_amount)}</td>`
                }
                <td>
                  <span class="badge ${s.status === 'revoked' ? 'badge-danger' : s.settled ? 'badge-success' : 'badge-warning'}">${s.status === 'revoked' ? 'Voided' : s.settled ? 'Settled' : 'Open'}</span>
                  ${s.status !== 'revoked' ? `<button class="btn btn-sm" data-void-sale="${s.id}" data-void-rcp="${esc(s.receipt_no)}" style="margin-left:6px;">Request Void</button>` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
  el.querySelectorAll('[data-void-sale]').forEach(btn => {
    btn.onclick = () => {
      openModal({
        title: `Request Void for ${btn.dataset.voidRcp}`,
        bodyHtml: `
          <div class="form-row"><label>Reason for Voiding</label><input id="vr-reason" placeholder="e.g. Duplicate entry or cancelled dispatch" /></div>
          <div class="form-row"><label>Supporting Notes</label><textarea id="vr-notes" rows="3"></textarea></div>
        `,
        footHtml: `<button class="btn" id="vr-c">Cancel</button><button class="btn btn-danger" id="vr-s">Submit Void Request</button>`
      });
      document.getElementById('vr-c').onclick = closeModal;
      document.getElementById('vr-s').onclick = async () => {
        try {
          await api('/api/wholesale/void-requests', {
            method: 'POST',
            body: JSON.stringify({
              wholesale_sale_id: btn.dataset.voidSale,
              reason: document.getElementById('vr-reason').value,
              notes: document.getElementById('vr-notes').value
            })
          });
          closeModal();
          toast('Void request submitted for administrator approval');
        } catch (err) { toast(err.message, 'error'); }
      };
    };
  });
}

async function renderCarRouteStock(el) {
  const isAdmin = state.user?.role === 'administrator';
  const vehicles = getVehicleLocations();
  const shop = getShopLocation();

  if (isAdmin) {
    document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="btn-add-veh"><i data-lucide="plus"></i> Register Vehicle / Route</button>`;
  } else {
    document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-gold btn-sm" id="btn-req-more"><i data-lucide="clipboard-plus"></i> Request Stock</button>`;
    document.getElementById('btn-req-more').onclick = () => navigate('ws-request-stock');
  }
  const addVehBtn = document.getElementById('btn-add-veh');
  if (addVehBtn) addVehBtn.onclick = () => {
    openModal({
      title: 'Register Vehicle / Route',
      bodyHtml: `
        <div class="form-row"><label>Vehicle Name / Plate</label><input id="veh-name" placeholder="e.g. Car 1 - KCB 123A"></div>
        <div class="form-row"><label>Salesman Name</label><input id="veh-salesman" placeholder="e.g. John Kamau"></div>
        <div class="form-row"><label>Phone Number</label><input id="veh-phone" placeholder="0701234567"></div>
      `,
      footHtml: `<button class="btn" id="veh-c">Cancel</button><button class="btn btn-primary" id="veh-s">Register</button>`
    });
    document.getElementById('veh-c').onclick = closeModal;
    document.getElementById('veh-s').onclick = async () => {
      try {
        const created = await api('/api/locations', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('veh-name').value,
            salesman_name: document.getElementById('veh-salesman').value,
            phone: document.getElementById('veh-phone').value
          })
        });
        state.wsSelectedVehicleId = created.id;
        closeModal(); toast('Vehicle registered'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  if (vehicles.length === 0) {
    el.innerHTML = '<div class="card empty-box">No vehicles registered yet. Click "Register Vehicle / Route" above.</div>';
    return;
  }

  const vehId = state.wsSelectedVehicleId || vehicles[0].id;
  state.wsSelectedVehicleId = vehId;
  const currentOnVehicle = state.products.filter(p => getStockAt(p.id, vehId) > 0);
  const availableInShop = state.products.filter(p => shop && getStockAt(p.id, shop.id) > 0);

  el.innerHTML = `
    <div class="card">
      <div class="flex-between">
        <div style="flex:1;max-width:420px;">
          <label>Select Vehicle / Route</label>
          <select id="cs-veh-sel">
            ${vehicles.map(v => `<option value="${v.id}" ${v.id === vehId ? 'selected' : ''}>${esc(v.name)} (${esc(v.salesman_name)})</option>`).join('')}
          </select>
        </div>
        ${isAdmin ? `<button class="btn btn-gold" id="cs-load-btn"><i data-lucide="truck"></i> Load Stock from Shop</button>` : `<button class="btn btn-primary" id="cs-req-btn"><i data-lucide="clipboard-plus"></i> Request Stock from Shop</button>`}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Stock Currently on Vehicle (${currentOnVehicle.length} SKUs)</span></div>
      ${currentOnVehicle.length === 0 ? '<div class="empty-box">This vehicle has no stock loaded. Click "Load Stock from Shop" above.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Product</th><th>Code</th><th>On Vehicle</th><th>Sell Price (KES)</th><th>Actions</th></tr></thead><tbody>
          ${currentOnVehicle.map(p => {
            const qty = getStockAt(p.id, vehId);
            const price = getVehiclePrice(p, vehId);
            return `
              <tr>
                <td><strong>${esc(p.name)}</strong></td>
                <td>${esc(p.code)}</td>
                <td><strong>${qty}</strong></td>
                <td>${isAdmin ? `<input type="number" step="0.01" style="width:110px;" value="${price}" data-vprice="${p.id}" />` : `<strong>${kes(price)}</strong>`}</td>
                <td>
                  ${isAdmin ? `
                    <button class="btn btn-sm btn-primary" data-save-vp="${p.id}">Save Price</button>
                    <button class="btn btn-sm" data-unload="${p.id}" data-max="${qty}">Unload to Shop</button>
                  ` : `<button class="btn btn-sm" data-req-ret="${p.id}">Return to Shop</button>`}
                </td>
              </tr>
            `;
          }).join('')}
        </tbody></table></div>
      `}
    </div>
  `;

  document.getElementById('cs-veh-sel').onchange = (e) => { state.wsSelectedVehicleId = e.target.value; renderCarRouteStock(el); };

  if (document.getElementById('cs-req-btn')) document.getElementById('cs-req-btn').onclick = () => navigate('ws-request-stock');
  el.querySelectorAll('[data-req-ret]').forEach(b => b.onclick = () => navigate('ws-returns'));
  const csLoadBtn = document.getElementById('cs-load-btn');
  if (csLoadBtn) csLoadBtn.onclick = () => {
    if (availableInShop.length === 0) return toast('No stock available in Shop Counter to load', 'warning');
    openModal({
      title: 'Load Stock from Shop to Vehicle',
      bodyHtml: `
        <div class="form-row"><label>Product (from Shop Counter)</label>
          <select id="ld-prod">
            ${availableInShop.map(p => `<option value="${p.id}">${esc(p.name)} (Shop: ${getStockAt(p.id, shop.id)} · Wholesale: ${kes(p.wholesale_price)})</option>`).join('')}
          </select>
        </div>
        <div class="grid-2">
          <div class="form-row"><label>Quantity to Load</label><input type="number" id="ld-qty" min="1" value="1"></div>
          <div class="form-row"><label>Vehicle Selling Price (KES)</label><input type="number" id="ld-price" step="0.01" value="${availableInShop[0].wholesale_price}"></div>
        </div>
      `,
      footHtml: `<button class="btn" id="ld-c">Cancel</button><button class="btn btn-gold" id="ld-s">Transfer to Vehicle</button>`
    });
    document.getElementById('ld-prod').onchange = (e) => {
      const p = state.products.find(x => x.id === e.target.value);
      if (p) document.getElementById('ld-price').value = p.wholesale_price;
    };
    document.getElementById('ld-c').onclick = closeModal;
    document.getElementById('ld-s').onclick = async () => {
      try {
        await api('/api/wholesale/load', {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            vehicle_location_id: vehId,
            items: [{
              product_id: document.getElementById('ld-prod').value,
              quantity: parseInt(document.getElementById('ld-qty').value, 10),
              selling_price: parseFloat(document.getElementById('ld-price').value)
            }]
          })
        });
        closeModal(); toast('Stock transferred to vehicle'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  el.querySelectorAll('[data-save-vp]').forEach(btn => {
    btn.onclick = async () => {
      const pid = btn.dataset.saveVp;
      const inp = el.querySelector(`[data-vprice="${pid}"]`);
      try {
        await api('/api/wholesale/vehicle-price', {
          method: 'PATCH',
          body: JSON.stringify({ vehicle_location_id: vehId, product_id: pid, selling_price: parseFloat(inp.value) })
        });
        toast('Vehicle selling price updated');
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  el.querySelectorAll('[data-unload]').forEach(btn => {
    btn.onclick = async () => {
      const pid = btn.dataset.unload;
      const max = parseInt(btn.dataset.max, 10);
      const qtyStr = prompt(`How many units to return from vehicle back to Shop Counter? (Max ${max})`, String(max));
      if (!qtyStr) return;
      const qty = parseInt(qtyStr, 10);
      if (!(qty > 0) || qty > max) return toast('Invalid unload quantity', 'error');
      try {
        await api('/api/wholesale/unload', {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            vehicle_location_id: vehId,
            items: [{ product_id: pid, quantity: qty }]
          })
        });
        toast('Stock returned to Shop Counter'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderSettlementsPage(el) {
  const vehicles = getVehicleLocations();
  const [settlements, sales, expenses] = await Promise.all([
    api('/api/wholesale/settlements'),
    api('/api/wholesale/sales'),
    api('/api/expenses?scope=wholesale_trip')
  ]);

  const vehId = state.wsSelectedVehicleId || (vehicles[0]?.id || '');
  const unsettledSales = sales.filter(s => s.location_id === vehId && !s.settled);
  const unsettledExp = expenses.filter(e => e.location_id === vehId && !e.settled);

  const rev = unsettledSales.reduce((s, x) => s + Number(x.total), 0);
  const cost = unsettledSales.reduce((s, x) => s + Number(x.cost), 0);
  const cash = unsettledSales.reduce((s, x) => s + Number(x.cash_amount), 0);
  const mob = unsettledSales.reduce((s, x) => s + Number(x.mobile_amount), 0);
  const cred = unsettledSales.reduce((s, x) => s + Number(x.credit_amount), 0);
  const expTotal = unsettledExp.reduce((s, x) => s + Number(x.amount), 0);
  const expectedCash = cash - expTotal;

  el.innerHTML = `
    <div class="card">
      <div class="flex-between">
        <div style="flex:1;max-width:400px;">
          <label>Select Vehicle to Settle</label>
          <select id="st-veh-sel">
            ${vehicles.map(v => `<option value="${v.id}" ${v.id === vehId ? 'selected' : ''}>${esc(v.name)} (${esc(v.salesman_name)})</option>`).join('')}
          </select>
        </div>
        <button class="btn btn-primary" id="st-add-exp" ${!vehId ? 'disabled' : ''}><i data-lucide="plus"></i> Add Trip Expense</button>
      </div>
    </div>

    ${vehId ? `
      <div class="metrics-grid">
        <div class="metric"><div class="metric-label">Unsettled Revenue</div><div class="metric-value">${kes(rev)}</div><div class="metric-sub">${unsettledSales.length} orders</div></div>
        <div class="metric"><div class="metric-label">Gross Profit</div><div class="metric-value">${kes(rev - cost)}</div></div>
        <div class="metric"><div class="metric-label">Trip Expenses</div><div class="metric-value text-danger">${kes(expTotal)}</div><div class="metric-sub">30% deducted from commission</div></div>
        <div class="metric accent"><div class="metric-label">Expected Cash Handover</div><div class="metric-value">${kes(expectedCash)}</div><div class="metric-sub">Cash ${kes(cash)} · Mobile ${kes(mob)} · Credit ${kes(cred)}</div></div>
      </div>

      <div class="card">
        <div class="flex">
          <div style="flex:1;max-width:280px;"><label>Cash Actually Received (KES)</label><input type="number" id="st-received" min="0" step="0.01" value="${Math.max(0, expectedCash)}"></div>
          <button class="btn btn-gold" style="margin-top:18px;" id="st-complete-btn">Complete Settlement</button>
        </div>
      </div>
    ` : ''}

    <div class="card">
      <div class="card-header"><span class="card-title">Settlement History (${settlements.length})</span></div>
      ${settlements.length === 0 ? '<div class="empty-box">No settlements recorded yet.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Receipt</th><th>Salesman</th><th>Revenue</th><th>Expenses</th><th>Net Profit</th><th>Expected Cash</th><th>Received</th><th>Shortfall</th></tr></thead><tbody>
        ${settlements.map(s => `
          <tr>
            <td><strong>${esc(s.receipt_no)}</strong></td>
            <td>${esc(s.salesman_name)}</td>
            <td>${kes(s.revenue)}</td>
            <td>${kes(s.expenses_total)}</td>
            <td>${kes(s.net_profit)}</td>
            <td>${kes(s.expected_cash)}</td>
            <td>${kes(s.amount_received)}</td>
            <td class="${Number(s.shortfall) > 0 ? 'text-danger' : 'text-success'}">${kes(s.shortfall)}</td>
          </tr>
        `).join('')}
        </tbody></table></div>
      `}
    </div>
  `;

  if (document.getElementById('st-veh-sel')) {
    document.getElementById('st-veh-sel').onchange = (e) => { state.wsSelectedVehicleId = e.target.value; renderSettlementsPage(el); };
  }
  if (document.getElementById('st-add-exp')) {
    document.getElementById('st-add-exp').onclick = () => {
      openModal({
        title: 'Add Route Trip Expense',
        bodyHtml: `
          <div class="form-row"><label>Category</label><select id="texp-cat"><option value="fuel">Fuel</option><option value="food">Food</option><option value="parking">Parking</option><option value="transport">Transport</option><option value="other">Other</option></select></div>
          <div class="form-row"><label>Amount (KES)</label><input type="number" id="texp-amt" min="1" step="0.01"></div>
          <div class="form-row"><label>Notes</label><input id="texp-desc" placeholder="Expense description"></div>
        `,
        footHtml: `<button class="btn" id="texp-c">Cancel</button><button class="btn btn-primary" id="texp-s">Save Expense</button>`
      });
      document.getElementById('texp-c').onclick = closeModal;
      document.getElementById('texp-s').onclick = async () => {
        try {
          await api('/api/expenses', {
            method: 'POST',
            body: JSON.stringify({
              scope: 'wholesale_trip',
              location_id: vehId,
              category: document.getElementById('texp-cat').value,
              description: document.getElementById('texp-desc').value || document.getElementById('texp-cat').value,
              amount: parseFloat(document.getElementById('texp-amt').value),
              idempotency_key: crypto.randomUUID()
            })
          });
          closeModal(); toast('Trip expense added'); await renderCurrentPage();
        } catch (err) { toast(err.message, 'error'); }
      };
    };
  }
  if (document.getElementById('st-complete-btn')) {
    document.getElementById('st-complete-btn').onclick = async () => {
      try {
        const amt = parseFloat(document.getElementById('st-received').value) || 0;
        const res = await api('/api/wholesale/settlements', {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            vehicle_location_id: vehId,
            amount_received: amt
          })
        });
        toast(`Settlement ${res.settlement.receipt_no} completed!`);
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

async function renderCommissionsPage(el) {
  const commissions = await api('/api/wholesale/commissions');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Salesman Commissions (30% of Profit − 30% of Trip Expenses)</span></div>
      ${commissions.length === 0 ? '<div class="empty-box">No commission records yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Salesman</th><th>Total Sales</th><th>Earned</th><th>Exp Deduction</th><th>Paid</th><th>Debt Owed</th><th>Balance Due</th><th>Actions</th></tr></thead>
          <tbody>
            ${commissions.map(c => {
              const debtOwed = Number(c.debt_owed) - Number(c.debt_paid);
              return `
                <tr>
                  <td><strong>${esc(c.salesman_name)}</strong></td>
                  <td>${kes(c.total_sales)}</td>
                  <td>${kes(c.earned_commission)}</td>
                  <td class="text-danger">-${kes(c.expense_deduction)}</td>
                  <td>${kes(c.payments_made)}</td>
                  <td class="${debtOwed > 0 ? 'text-danger' : ''}">${kes(debtOwed)}</td>
                  <td><strong>${kes(c.balance_due)}</strong></td>
                  <td>
                    <button class="btn btn-sm btn-success" data-cpay="${c.id}">Pay</button>
                    ${debtOwed > 0 ? `<button class="btn btn-sm btn-gold" data-cdebt="${c.id}">Deduct Debt</button>` : ''}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
  el.querySelectorAll('[data-cpay]').forEach(b => b.onclick = async () => {
    const amt = parseFloat(prompt('Enter commission payout amount (KES):', '0'));
    if (!(amt > 0)) return;
    try {
      await api(`/api/wholesale/commissions/${b.dataset.cpay}/pay`, { method: 'POST', body: JSON.stringify({ amount: amt, idempotency_key: crypto.randomUUID() }) });
      toast('Commission payout recorded'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });
  el.querySelectorAll('[data-cdebt]').forEach(b => b.onclick = async () => {
    const amt = parseFloat(prompt('Enter debt amount to deduct from commission (KES):', '0'));
    if (!(amt > 0)) return;
    try {
      await api(`/api/wholesale/commissions/${b.dataset.cdebt}/deduct-debt`, { method: 'POST', body: JSON.stringify({ amount: amt }) });
      toast('Debt deducted from commission'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function renderCustomersPage(el) {
  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="btn-add-cust"><i class="fa-solid fa-user-plus"></i> Add Customer</button>`;
  document.getElementById('btn-add-cust').onclick = () => {
    openModal({
      title: 'Add Customer',
      bodyHtml: `
        <div class="form-row"><label>Full Name / Business</label><input id="cu-name"></div>
        <div class="grid-2">
          <div class="form-row"><label>Phone</label><input id="cu-phone"></div>
          <div class="form-row"><label>ID / Registration</label><input id="cu-id"></div>
        </div>
        <div class="form-row"><label>Customer Type</label><select id="cu-type"><option value="retail">Retail</option><option value="wholesale">Wholesale</option><option value="both">Both</option></select></div>
      `,
      footHtml: `<button class="btn" id="cu-c">Cancel</button><button class="btn btn-primary" id="cu-s">Save Customer</button>`
    });
    document.getElementById('cu-c').onclick = closeModal;
    document.getElementById('cu-s').onclick = async () => {
      try {
        await api('/api/customers', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('cu-name').value,
            phone: document.getElementById('cu-phone').value,
            id_number: document.getElementById('cu-id').value,
            customer_type: document.getElementById('cu-type').value
          })
        });
        closeModal(); toast('Customer added'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Shared Customer Directory (${state.customers.length})</span></div>
      ${state.customers.length === 0 ? '<div class="empty-box">No customers added yet.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Type</th><th>Credit Balance</th><th>Total Paid</th><th>Actions</th></tr></thead><tbody>
        ${state.customers.map(c => `
          <tr>
            <td><strong>${esc(c.name)}</strong></td>
            <td>${esc(c.phone || '-')}</td>
            <td><span class="badge badge-neutral">${esc(c.customer_type)}</span></td>
            <td class="${Number(c.credit_balance) > 0 ? 'text-danger' : ''}"><strong>${kes(c.credit_balance)}</strong></td>
            <td>${kes(c.total_paid)}</td>
            <td>
              ${Number(c.credit_balance) > 0 ? `<button class="btn btn-sm btn-success" data-paycust="${c.id}">Record Payment</button>` : ''}
              <button class="btn btn-sm" data-ledger="${c.id}">Ledger</button>
            </td>
          </tr>
        `).join('')}
        </tbody></table></div>
      `}
    </div>
  `;

  el.querySelectorAll('[data-paycust]').forEach(b => b.onclick = async () => {
    const cust = state.customers.find(x => x.id === b.dataset.paycust);
    const amt = parseFloat(prompt(`Record debt payment for ${cust.name} (Owes ${kes(cust.credit_balance)}):`, cust.credit_balance));
    if (!(amt > 0)) return;
    try {
      await api(`/api/customers/${cust.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: amt, method: 'cash', idempotency_key: crypto.randomUUID() })
      });
      toast('Customer payment recorded'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });

  el.querySelectorAll('[data-ledger]').forEach(b => b.onclick = async () => {
    const cust = state.customers.find(x => x.id === b.dataset.ledger);
    const entries = await api(`/api/customers/${cust.id}/ledger`);
    openModal({
      title: `Customer Ledger — ${esc(cust.name)}`,
      wide: true,
      bodyHtml: entries.length === 0 ? '<div class="empty-box">No ledger entries yet.</div>' : `
        <table><thead><tr><th>Date</th><th>Channel</th><th>Type</th><th>Debit</th><th>Credit</th><th>Balance</th><th>Notes</th></tr></thead><tbody>
        ${entries.map(e => `<tr><td>${esc(e.created_at.slice(0, 10))}</td><td>${esc(e.channel)}</td><td>${esc(e.entry_type)}</td><td>${kes(e.debit_amount)}</td><td>${kes(e.credit_amount)}</td><td><strong>${kes(e.running_balance)}</strong></td><td>${esc(e.notes)}</td></tr>`).join('')}
        </tbody></table>
      `
    });
  });
}

async function renderCreditManagementPage(el) {
  const owing = state.customers.filter(c => Number(c.credit_balance) > 0);
  const totalOwed = owing.reduce((s, c) => s + Number(c.credit_balance), 0);
  el.innerHTML = `
    <div class="metrics-grid">
      <div class="metric accent"><div class="metric-label">Total Outstanding Credit</div><div class="metric-value text-danger">${kes(totalOwed)}</div></div>
      <div class="metric"><div class="metric-label">Accounts with Balance</div><div class="metric-value">${owing.length}</div></div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">Outstanding Credit Balances</span></div>
      ${owing.length === 0 ? '<div class="empty-box">No outstanding customer credit balances.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Type</th><th>Balance Owing</th><th>Action</th></tr></thead><tbody>
        ${owing.map(c => `
          <tr>
            <td><strong>${esc(c.name)}</strong></td>
            <td>${esc(c.phone || '-')}</td>
            <td>${esc(c.customer_type)}</td>
            <td class="text-danger"><strong>${kes(c.credit_balance)}</strong></td>
            <td><button class="btn btn-sm btn-success" data-cp="${c.id}">Record Payment</button></td>
          </tr>
        `).join('')}
        </tbody></table></div>
      `}
    </div>
  `;
  el.querySelectorAll('[data-cp]').forEach(b => b.onclick = async () => {
    const cust = state.customers.find(x => x.id === b.dataset.cp);
    const amt = parseFloat(prompt(`Payment amount for ${cust.name} (Owes ${kes(cust.credit_balance)}):`, cust.credit_balance));
    if (!(amt > 0)) return;
    try {
      await api(`/api/customers/${cust.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: amt, method: 'cash', channel: 'wholesale', idempotency_key: crypto.randomUUID() })
      });
      toast('Credit payment recorded'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// ---- 4. INVENTORY ----
async function renderProductCatalogue(el) {
  const shop = getShopLocation();
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-sm" id="btn-bulk-prod"><i class="fa-solid fa-file-csv"></i> Bulk CSV Import</button>
    <button class="btn btn-primary btn-sm" id="btn-add-prod"><i data-lucide="plus"></i> Add Product</button>
  `;
  document.getElementById('btn-add-prod').onclick = () => openProductModal(null);
  document.getElementById('btn-bulk-prod').onclick = () => {
    openModal({
      title: 'Bulk Import Products (CSV)',
      bodyHtml: `<p class="text-muted mb-1" style="font-size:12px;">Format: <code>Name,Brand,CostInclTax,WholesalePrice,RetailPrice,InitialShopStock</code></p><textarea id="bulk-csv-inp" rows="8" placeholder="Brake Pad,Honda,580,700,900,20"></textarea>`,
      footHtml: `<button class="btn" id="blk-c">Cancel</button><button class="btn btn-primary" id="blk-s">Import</button>`
    });
    document.getElementById('blk-c').onclick = closeModal;
    document.getElementById('blk-s').onclick = async () => {
      try {
        const res = await api('/api/products/bulk', { method: 'POST', body: JSON.stringify({ csv: document.getElementById('bulk-csv-inp').value }) });
        closeModal(); toast(`Imported ${res.added} products (skipped ${res.skipped})`); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  const catMap = new Map(state.categories.map(c => [c.id, c.name]));

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Central Product Catalogue (${state.products.length})</span></div>
      ${state.products.length === 0 ? '<div class="empty-box">Inventory is empty. Add your first product or import via CSV.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Part #</th><th>Code</th><th>Name</th><th>Category</th><th>Brand</th><th>Cost (incl. VAT)</th><th>Wholesale</th><th>Retail</th><th>Shop Qty</th><th>Action</th></tr></thead>
          <tbody>
            ${state.products.map(p => `
              <tr>
                <td><strong>${esc(p.part_number)}</strong></td>
                <td>${esc(p.code)}</td>
                <td><strong>${esc(p.name)}</strong></td>
                <td>${esc(catMap.get(p.category_id) || '-')}</td>
                <td>${esc(p.brand || '-')}</td>
                <td>${kes(costIncl(p.cost_ex_tax))}</td>
                <td>${kes(p.wholesale_price)}</td>
                <td>${kes(p.retail_price)}</td>
                <td><strong>${shop ? getStockAt(p.id, shop.id) : 0}</strong></td>
                <td><button class="btn btn-sm" data-ep="${p.id}">Edit</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
  el.querySelectorAll('[data-ep]').forEach(b => b.onclick = () => {
    const p = state.products.find(x => x.id === b.dataset.ep);
    if (p) openProductModal(p);
  });
}

function openProductModal(product) {
  openModal({
    title: product ? `Edit ${esc(product.name)}` : 'Add New Product',
    bodyHtml: `
      <div class="form-row"><label>Product Name</label><input id="mp-name" value="${esc(product?.name || '')}"></div>
      <div class="grid-2">
        <div class="form-row"><label>Category</label>
          <select id="mp-cat"><option value="">None</option>${state.categories.map(c => `<option value="${c.id}" ${product?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        </div>
        <div class="form-row"><label>Brand</label><input id="mp-brand" value="${esc(product?.brand || '')}"></div>
      </div>
      <div class="grid-3">
        <div class="form-row"><label>Cost (excl. 16% VAT)</label><input type="number" id="mp-cost" step="0.01" value="${product?.cost_ex_tax ?? ''}"></div>
        <div class="form-row"><label>Wholesale Price</label><input type="number" id="mp-ws" step="0.01" value="${product?.wholesale_price ?? ''}"></div>
        <div class="form-row"><label>Retail Price</label><input type="number" id="mp-ret" step="0.01" value="${product?.retail_price ?? ''}"></div>
      </div>
      <div class="grid-2">
        <div class="form-row"><label>Minimum Stock Alert</label><input type="number" id="mp-min" value="${product?.min_stock ?? 5}"></div>
        ${!product ? `<div class="form-row"><label>Opening Shop Stock</label><input type="number" id="mp-init" value="0" min="0"></div>` : ''}
      </div>
    `,
    footHtml: `<button class="btn" id="mp-c">Cancel</button><button class="btn btn-primary" id="mp-s">${product ? 'Save Changes' : 'Create Product'}</button>`
  });
  document.getElementById('mp-c').onclick = closeModal;
  document.getElementById('mp-s').onclick = async () => {
    try {
      const payload = {
        name: document.getElementById('mp-name').value,
        category_id: document.getElementById('mp-cat').value || null,
        brand: document.getElementById('mp-brand').value,
        cost_ex_tax: parseFloat(document.getElementById('mp-cost').value),
        wholesale_price: parseFloat(document.getElementById('mp-ws').value),
        retail_price: parseFloat(document.getElementById('mp-ret').value),
        min_stock: parseInt(document.getElementById('mp-min').value, 10) || 0
      };
      if (!product) payload.initial_shop_stock = parseInt(document.getElementById('mp-init').value, 10) || 0;
      if (product) await api(`/api/products/${product.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/api/products', { method: 'POST', body: JSON.stringify(payload) });
      closeModal(); toast(product ? 'Product updated' : 'Product created'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  };
}

async function renderStockLevels(el) {
  const locs = state.locations;
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Stock Levels by Location</span></div>
      ${state.products.length === 0 ? '<div class="empty-box">No products in catalogue yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Part #</th><th>Product</th>${locs.map(l => `<th>${esc(l.name)}</th>`).join('')}<th>Total</th></tr></thead>
          <tbody>
            ${state.products.map(p => {
              let tot = 0;
              const cols = locs.map(l => {
                const q = getStockAt(p.id, l.id);
                tot += q;
                return `<td>${q}</td>`;
              }).join('');
              return `<tr><td>${esc(p.part_number)}</td><td><strong>${esc(p.name)}</strong></td>${cols}<td><strong>${tot}</strong></td></tr>`;
            }).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
}

async function renderStockMovements(el) {
  const movements = await api('/api/inventory/movements');
  const pMap = new Map(state.products.map(p => [p.id, p.name]));
  const lMap = new Map(state.locations.map(l => [l.id, l.name]));
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Auditable Stock Movements (${movements.length})</span></div>
      ${movements.length === 0 ? '<div class="empty-box">No stock movements recorded yet.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Product</th><th>From</th><th>To</th><th>Qty</th><th>Reason</th></tr></thead><tbody>
        ${movements.map(m => `
          <tr>
            <td>${esc(m.created_at.slice(0, 16).replace('T', ' '))}</td>
            <td><span class="badge badge-neutral">${esc(m.movement_type)}</span></td>
            <td><strong>${esc(pMap.get(m.product_id) || m.product_id)}</strong></td>
            <td>${esc(lMap.get(m.from_location_id) || '-')}</td>
            <td>${esc(lMap.get(m.to_location_id) || '-')}</td>
            <td><strong>${m.quantity}</strong></td>
            <td>${esc(m.reason)}</td>
          </tr>
        `).join('')}
        </tbody></table></div>
      `}
    </div>
  `;
}

async function renderStockAdjustments(el) {
  el.innerHTML = `
    <div class="card" style="max-width:640px;">
      <div class="card-header"><span class="card-title">Record Stock Adjustment</span></div>
      ${state.products.length === 0 ? '<div class="empty-box">Add products to the catalogue first.</div>' : `
        <div class="form-row"><label>Product</label><select id="adj-prod">${state.products.map(p => `<option value="${p.id}">${esc(p.part_number)} — ${esc(p.name)}</option>`).join('')}</select></div>
        <div class="form-row"><label>Location</label><select id="adj-loc">${state.locations.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
        <div class="grid-2">
          <div class="form-row"><label>Quantity Change (+ add / - deduct)</label><input type="number" id="adj-delta" value="0"></div>
          <div class="form-row"><label>Reason</label><input id="adj-reason" placeholder="Count correction / Damaged / Write-off"></div>
        </div>
        <button class="btn btn-primary" id="adj-submit">Apply Atomic Adjustment</button>
      `}
    </div>
  `;
  if (document.getElementById('adj-submit')) {
    document.getElementById('adj-submit').onclick = async () => {
      try {
        await api('/api/inventory/adjust', {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            product_id: document.getElementById('adj-prod').value,
            location_id: document.getElementById('adj-loc').value,
            delta: parseInt(document.getElementById('adj-delta').value, 10),
            reason: document.getElementById('adj-reason').value
          })
        });
        toast('Stock adjusted'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

async function renderCategoriesPage(el) {
  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="btn-add-cat"><i data-lucide="plus"></i> Add Category</button>`;
  document.getElementById('btn-add-cat').onclick = async () => {
    const name = prompt('Category name:');
    if (!name?.trim()) return;
    try {
      await api('/api/categories', { method: 'POST', body: JSON.stringify({ name }) });
      toast('Category added'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  };

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Product Categories (${state.categories.length})</span></div>
      ${state.categories.length === 0 ? '<div class="empty-box">No categories created yet.</div>' : `
        <table><thead><tr><th>Name</th><th>Action</th></tr></thead><tbody>
        ${state.categories.map(c => `<tr><td><strong>${esc(c.name)}</strong></td><td><button class="btn btn-sm btn-danger" data-dc="${c.id}">Delete</button></td></tr>`).join('')}
        </tbody></table>
      `}
    </div>
  `;
  el.querySelectorAll('[data-dc]').forEach(b => b.onclick = async () => {
    try { await api(`/api/categories/${b.dataset.dc}`, { method: 'DELETE' }); toast('Category removed'); await renderCurrentPage(); }
    catch (err) { toast(err.message, 'error'); }
  });
}

// ---- 5. SUPPLY MANAGEMENT ----
async function renderSuppliersPage(el) {
  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="btn-add-sup"><i data-lucide="plus"></i> Add Supplier</button>`;
  document.getElementById('btn-add-sup').onclick = () => {
    openModal({
      title: 'Add Supplier',
      bodyHtml: `
        <div class="form-row"><label>Supplier Name</label><input id="su-name"></div>
        <div class="form-row"><label>Contact</label><input id="su-contact"></div>
        <div class="form-row"><label>Opening Balance Owed (KES)</label><input type="number" id="su-bal" min="0" step="0.01" value="0"></div>
      `,
      footHtml: `<button class="btn" id="su-c">Cancel</button><button class="btn btn-primary" id="su-s">Save Supplier</button>`
    });
    document.getElementById('su-c').onclick = closeModal;
    document.getElementById('su-s').onclick = async () => {
      try {
        await api('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('su-name').value,
            contact: document.getElementById('su-contact').value,
            balance_owed: parseFloat(document.getElementById('su-bal').value) || 0
          })
        });
        closeModal(); toast('Supplier saved'); await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Suppliers (${state.suppliers.length})</span></div>
      ${state.suppliers.length === 0 ? '<div class="empty-box">No suppliers registered yet.</div>' : `
        <table><thead><tr><th>Supplier</th><th>Contact</th><th>Balance Owed</th><th>Action</th></tr></thead><tbody>
        ${state.suppliers.map(s => `
          <tr>
            <td><strong>${esc(s.name)}</strong></td>
            <td>${esc(s.contact || '-')}</td>
            <td class="${Number(s.balance_owed) > 0 ? 'text-danger' : ''}"><strong>${kes(s.balance_owed)}</strong></td>
            <td>${Number(s.balance_owed) > 0 ? `<button class="btn btn-sm btn-success" data-psup="${s.id}">Pay Supplier</button>` : '-'}</td>
          </tr>
        `).join('')}
        </tbody></table>
      `}
    </div>
  `;
  el.querySelectorAll('[data-psup]').forEach(b => b.onclick = async () => {
    const sup = state.suppliers.find(x => x.id === b.dataset.psup);
    const amt = parseFloat(prompt(`Payment to ${sup.name} (Owed ${kes(sup.balance_owed)}):`, sup.balance_owed));
    if (!(amt > 0)) return;
    try {
      await api(`/api/suppliers/${sup.id}/payment`, { method: 'POST', body: JSON.stringify({ amount: amt, method: 'cash', idempotency_key: crypto.randomUUID() }) });
      toast('Supplier payment recorded'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function renderPurchasesPage(el) {
  const purchases = await api('/api/purchases');
  const sMap = new Map(state.suppliers.map(s => [s.id, s.name]));
  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-gold btn-sm" id="btn-go-rec"><i class="fa-solid fa-truck-ramp-box"></i> Receive New Purchase</button>`;
  document.getElementById('btn-go-rec').onclick = () => navigate('sup-receiving');

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Purchase Orders (${purchases.length})</span></div>
      ${purchases.length === 0 ? '<div class="empty-box">No purchases recorded yet.</div>' : `
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Supplier</th><th>Invoice #</th><th>Total (incl. VAT)</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead><tbody>
        ${purchases.map(p => `
          <tr>
            <td>${esc(p.purchase_date)}</td>
            <td><strong>${esc(sMap.get(p.supplier_id) || '-')}</strong></td>
            <td>${esc(p.receipt_no || '-')}</td>
            <td>${kes(p.total_incl_tax)}</td>
            <td>${kes(p.amount_paid)}</td>
            <td class="${Number(p.balance_owed) > 0 ? 'text-danger' : ''}">${kes(p.balance_owed)}</td>
            <td><span class="badge ${p.status === 'paid' ? 'badge-success' : 'badge-warning'}">${esc(p.status)}</span></td>
          </tr>
        `).join('')}
        </tbody></table></div>
      `}
    </div>
  `;
}

async function renderStockReceivingPage(el) {
  if (state.suppliers.length === 0 || state.products.length === 0) {
    el.innerHTML = `<div class="card empty-box">Add at least one <strong>Supplier</strong> and one <strong>Product</strong> before receiving stock.</div>`;
    return;
  }

  const totalEx = state.receivingItems.reduce((s, i) => s + i.quantity * i.unit_cost_ex_tax, 0);
  const totalIncl = costIncl(totalEx);

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Receive Stock into Shop Counter</span></div>
      <div class="grid-3">
        <div class="form-row"><label>Supplier</label><select id="rec-sup">${state.suppliers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
        <div class="form-row"><label>Invoice / Receipt #</label><input id="rec-inv" placeholder="INV-001"></div>
        <div class="form-row"><label>Payment Method</label><select id="rec-meth"><option value="cash">Cash</option><option value="mobile_money">Mobile Money</option></select></div>
      </div>

      <div class="grid-4 mt-1" style="align-items:end;">
        <div class="form-row" style="margin-bottom:0;"><label>Product</label><select id="rec-prod">${state.products.map(p => `<option value="${p.id}">${esc(p.part_number)} — ${esc(p.name)}</option>`).join('')}</select></div>
        <div class="form-row" style="margin-bottom:0;"><label>Quantity</label><input type="number" id="rec-qty" min="1" value="1"></div>
        <div class="form-row" style="margin-bottom:0;"><label>Unit Cost (excl. 16% VAT)</label><input type="number" id="rec-cost" step="0.01" value="${state.products[0].cost_ex_tax}"></div>
        <button class="btn btn-primary" id="rec-add-line">+ Add Item</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Items to Receive (${state.receivingItems.length})</span></div>
      ${state.receivingItems.length === 0 ? '<div class="empty-box">Add items above to receive them into inventory.</div>' : `
        <table><thead><tr><th>Product</th><th>Qty</th><th>Cost (excl. VAT)</th><th>Cost (incl. VAT)</th><th>Line Total</th><th></th></tr></thead><tbody>
        ${state.receivingItems.map((it, idx) => `
          <tr>
            <td><strong>${esc(it.name)}</strong></td>
            <td>${it.quantity}</td>
            <td>${kes(it.unit_cost_ex_tax)}</td>
            <td>${kes(costIncl(it.unit_cost_ex_tax))}</td>
            <td>${kes(costIncl(it.unit_cost_ex_tax) * it.quantity)}</td>
            <td><button class="btn btn-sm btn-danger" data-rrm="${idx}">Remove</button></td>
          </tr>
        `).join('')}
        </tbody></table>
      `}
      <div class="flex-between mt-2">
        <div>
          <label>Amount Paid Now (KES)</label>
          <input type="number" id="rec-paid" min="0" step="0.01" value="0" style="width:200px;">
        </div>
        <div style="text-align:right;">
          <div class="text-muted">Total (incl. 16% VAT): <strong>${kes(totalIncl)}</strong></div>
          <button class="btn btn-gold mt-1" id="rec-commit" ${state.receivingItems.length === 0 ? 'disabled' : ''}>Receive Stock & Record Purchase</button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('rec-prod').onchange = (e) => {
    const p = state.products.find(x => x.id === e.target.value);
    if (p) document.getElementById('rec-cost').value = p.cost_ex_tax;
  };
  document.getElementById('rec-add-line').onclick = () => {
    const pid = document.getElementById('rec-prod').value;
    const p = state.products.find(x => x.id === pid);
    const qty = parseInt(document.getElementById('rec-qty').value, 10);
    const cost = parseFloat(document.getElementById('rec-cost').value);
    if (!p || !(qty > 0) || !(cost > 0)) return toast('Enter valid quantity and cost', 'error');
    state.receivingItems.push({ product_id: pid, name: p.name, quantity: qty, unit_cost_ex_tax: cost });
    renderStockReceivingPage(el);
  };
  el.querySelectorAll('[data-rrm]').forEach(b => b.onclick = () => {
    state.receivingItems.splice(+b.dataset.rrm, 1);
    renderStockReceivingPage(el);
  });
  document.getElementById('rec-commit').onclick = async () => {
    try {
      await api('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          supplier_id: document.getElementById('rec-sup').value,
          receipt_no: document.getElementById('rec-inv').value,
          payment_method: document.getElementById('rec-meth').value,
          amount_paid: parseFloat(document.getElementById('rec-paid').value) || 0,
          items: state.receivingItems.map(i => ({ product_id: i.product_id, quantity: i.quantity, unit_cost_ex_tax: i.unit_cost_ex_tax }))
        })
      });
      state.receivingItems = [];
      toast('Purchase received and shop inventory updated!');
      await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  };
}

// ---- 6. SYSTEM SETTINGS ----
async function renderSettingsPage(el) {
  const biz = state.settings.business || {};
  el.innerHTML = `
    <div class="card" style="max-width:680px;">
      <div class="card-header"><span class="card-title">Business & Tax Configuration</span></div>
      <div class="grid-2">
        <div class="form-row"><label>Platform Name</label><input id="set-name" value="${esc(biz.name || 'Amani MotoSpares')}"></div>
        <div class="form-row"><label>Receipt Legal Name</label><input id="set-legal" value="${esc(biz.legal_name || 'AMANI VENTURES')}"></div>
        <div class="form-row"><label>Business Phone</label><input id="set-phone" value="${esc(biz.phone || '0748201687')}"></div>
        <div class="form-row"><label>Business Email</label><input id="set-email" value="${esc(biz.email || 'amaniventureske@gmail.com')}"></div>
      </div>
      <button class="btn btn-primary" id="set-save">Save Settings</button>
    </div>
    <div class="card" style="max-width:680px;">
      <div class="card-header"><span class="card-title">Database & Security Architecture</span></div>
      <p class="text-muted">Connected to Supabase PostgreSQL via server-side API. No login screen is required for counter/operations access, and service-role credentials remain strictly in server <code>.env</code>.</p>
    </div>
  `;
  document.getElementById('set-save').onclick = async () => {
    try {
      await api('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          key: 'business',
          value: {
            ...biz,
            name: document.getElementById('set-name').value,
            legal_name: document.getElementById('set-legal').value,
            phone: document.getElementById('set-phone').value,
            email: document.getElementById('set-email').value
          }
        })
      });
      toast('Settings saved'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  };
}

// ---- 7. INVENTORY TRANSFERS ----
async function renderStockTransfers(el) {
  const locs = state.locations;
  const shop = getShopLocation();
  const movements = await api('/api/inventory/movements');
  const transfers = movements.filter(m => ['location_transfer', 'vehicle_load', 'vehicle_unload'].includes(m.movement_type));

  const fromId = document.getElementById('tr-from')?.value || shop?.id || locs[0]?.id || '';
  const availableProducts = state.products.filter(p => getStockAt(p.id, fromId) > 0);

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">New Stock Transfer Between Locations</span></div>
      <div class="grid-4">
        <div class="form-row">
          <label>Source Location</label>
          <select id="tr-from">
            ${locs.map(l => `<option value="${l.id}" ${l.id === fromId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label>Destination Location</label>
          <select id="tr-to">
            ${locs.filter(l => l.id !== fromId).map(l => `<option value="${l.id}">${esc(l.name)}${l.salesman_name ? ' — ' + esc(l.salesman_name) : ''}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label>Responsible Employee</label>
          <input id="tr-emp" value="${esc(state.user?.full_name || '')}" placeholder="Employee name" />
        </div>
        <div class="form-row">
          <label>Transfer Date</label>
          <input type="date" id="tr-date" value="${new Date().toISOString().split('T')[0]}" />
        </div>
      </div>
      <div class="form-row">
        <label>Notes / Reason</label>
        <input id="tr-reason" placeholder="e.g. Route dispatch or branch restock" />
      </div>
      <div class="flex mt-1">
        <select id="tr-prod" style="flex:2;min-width:220px;">
          ${availableProducts.length === 0 ? '<option value="">No stock at source location</option>' : availableProducts.map(p => `<option value="${p.id}">${esc(p.name)} (Avail: ${getStockAt(p.id, fromId)})</option>`).join('')}
        </select>
        <input type="number" id="tr-qty" min="1" value="1" style="width:110px;" placeholder="Qty" />
        <button class="btn btn-sm btn-primary" id="tr-add-line" ${availableProducts.length === 0 ? 'disabled' : ''}>+ Add Item</button>
      </div>
      ${state.transferItems.length > 0 ? `
        <table class="mt-2"><thead><tr><th>Product</th><th>Qty</th><th></th></tr></thead><tbody>
        ${state.transferItems.map((it, idx) => `
          <tr><td>${esc(it.name)}</td><td><strong>${it.quantity}</strong></td><td><button class="btn btn-sm btn-danger" data-trm="${idx}">Remove</button></td></tr>
        `).join('')}
        </tbody></table>
        <button class="btn btn-gold mt-2" id="tr-commit">Execute Atomic Stock Transfer</button>
      ` : ''}
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Transfer History (${transfers.length})</span></div>
      ${transfers.length === 0 ? '<div class="empty-box">No stock transfers recorded yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Product</th><th>From</th><th>To</th><th>Qty</th><th>Responsible</th><th>Reason</th></tr></thead>
          <tbody>
            ${transfers.slice(0, 60).map(m => {
              const p = state.products.find(x => x.id === m.product_id);
              const from = locs.find(x => x.id === m.from_location_id);
              const to = locs.find(x => x.id === m.to_location_id);
              return `<tr>
                <td>${esc(m.transfer_date || String(m.created_at).slice(0, 10))}</td>
                <td><strong>${esc(p?.name || m.product_id)}</strong></td>
                <td>${esc(from?.name || '-')}</td>
                <td>${esc(to?.name || '-')}</td>
                <td><strong>${m.quantity}</strong></td>
                <td>${esc(m.responsible_employee || '-')}</td>
                <td>${esc(m.reason || '-')}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;

  document.getElementById('tr-from').onchange = () => {
    state.transferItems = [];
    renderStockTransfers(el);
  };
  document.getElementById('tr-add-line').onclick = () => {
    const pid = document.getElementById('tr-prod').value;
    const p = state.products.find(x => x.id === pid);
    const qty = parseInt(document.getElementById('tr-qty').value, 10);
    if (!p || !(qty > 0)) return toast('Enter valid quantity', 'error');
    const avail = getStockAt(pid, fromId);
    if (qty > avail) return toast(`Only ${avail} available at source`, 'error');
    state.transferItems.push({ product_id: pid, name: p.name, quantity: qty });
    renderStockTransfers(el);
  };
  el.querySelectorAll('[data-trm]').forEach(b => b.onclick = () => {
    state.transferItems.splice(+b.dataset.trm, 1);
    renderStockTransfers(el);
  });
  const commitBtn = document.getElementById('tr-commit');
  if (commitBtn) {
    commitBtn.onclick = async () => {
      try {
        await api('/api/inventory/transfer', {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            from_location_id: document.getElementById('tr-from').value,
            to_location_id: document.getElementById('tr-to').value,
            responsible_employee: document.getElementById('tr-emp').value,
            transfer_date: document.getElementById('tr-date').value,
            reason: document.getElementById('tr-reason').value,
            items: state.transferItems.map(i => ({ product_id: i.product_id, quantity: i.quantity }))
          })
        });
        state.transferItems = [];
        toast('Stock transfer completed atomically');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

// ---- 8. AMANI MESSAGES (Internal Staff Messaging) ----
async function renderMessagesPage(el) {
  const isAdmin = state.user?.role === 'administrator';
  const filters = renderMessagesPage._filters || { category: '', status: '', employee_id: '', search: '' };
  renderMessagesPage._filters = filters;

  const qs = new URLSearchParams();
  if (filters.category) qs.set('category', filters.category);
  if (filters.status) qs.set('status', filters.status);
  if (filters.employee_id) qs.set('employee_id', filters.employee_id);
  if (filters.search) qs.set('search', filters.search);

  const [convs, staffList] = await Promise.all([
    api(`/api/messages/conversations?${qs.toString()}`),
    isAdmin ? api('/api/staff') : Promise.resolve([])
  ]);

  if (!state.activeConvId && convs.length > 0) {
    state.activeConvId = convs[0].id;
  } else if (state.activeConvId && !convs.some(c => c.id === state.activeConvId)) {
    state.activeConvId = convs[0]?.id || null;
  }

  let activeThread = null;
  if (state.activeConvId) {
    activeThread = await api(`/api/messages/conversations/${state.activeConvId}`);
    const unreadData = await api('/api/messages/unread-count');
    state.unreadMessages = unreadData.unread || 0;
    renderSidebar();
  }

  if (!isAdmin) {
    document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="msg-new-btn"><i data-lucide="plus"></i> New Message to Admin</button>`;
    document.getElementById('msg-new-btn').onclick = () => {
      openModal({
        title: 'New Conversation with Administrator',
        bodyHtml: `
          <div class="form-row">
            <label>Category</label>
            <select id="new-msg-cat">
              <option value="Stock Issue">Stock Issue</option>
              <option value="Customer Issue">Customer Issue</option>
              <option value="Payment Issue">Payment Issue</option>
              <option value="Technical Support">Technical Support</option>
              <option value="General">General</option>
            </select>
          </div>
          <div class="form-row"><label>Subject</label><input id="new-msg-sub" placeholder="Brief summary of the issue" /></div>
          <div class="form-row"><label>Message</label><textarea id="new-msg-body" rows="4" placeholder="Write your message to the administrator..."></textarea></div>
        `,
        footHtml: `<button class="btn" id="nm-cancel">Cancel</button><button class="btn btn-primary" id="nm-send">Send Message</button>`
      });
      document.getElementById('nm-cancel').onclick = closeModal;
      document.getElementById('nm-send').onclick = async () => {
        try {
          const res = await api('/api/messages/conversations', {
            method: 'POST',
            body: JSON.stringify({
              category: document.getElementById('new-msg-cat').value,
              subject: document.getElementById('new-msg-sub').value,
              body: document.getElementById('new-msg-body').value
            })
          });
          state.activeConvId = res.conversation.id;
          closeModal();
          toast('Message sent to administrator');
          await renderMessagesPage(el);
        } catch (err) { toast(err.message, 'error'); }
      };
    };
  }

  const statusBadge = (s) => s === 'Resolved' ? 'badge-success' : s === 'In Progress' ? 'badge-warning' : 'badge-neutral';

  el.innerHTML = `
    <div class="messages-layout">
      <div class="conv-pane">
        <div class="conv-pane-head">
          <input id="msg-search" placeholder="Search conversations..." value="${esc(filters.search)}" />
          <div class="flex">
            <select id="msg-cat-f" style="flex:1;">
              <option value="">All Categories</option>
              <option value="Stock Issue" ${filters.category === 'Stock Issue' ? 'selected' : ''}>Stock Issue</option>
              <option value="Customer Issue" ${filters.category === 'Customer Issue' ? 'selected' : ''}>Customer Issue</option>
              <option value="Payment Issue" ${filters.category === 'Payment Issue' ? 'selected' : ''}>Payment Issue</option>
              <option value="Technical Support" ${filters.category === 'Technical Support' ? 'selected' : ''}>Technical Support</option>
              <option value="General" ${filters.category === 'General' ? 'selected' : ''}>General</option>
            </select>
            <select id="msg-stat-f" style="flex:1;">
              <option value="">All Statuses</option>
              <option value="Open" ${filters.status === 'Open' ? 'selected' : ''}>Open</option>
              <option value="In Progress" ${filters.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
              <option value="Resolved" ${filters.status === 'Resolved' ? 'selected' : ''}>Resolved</option>
            </select>
          </div>
          ${isAdmin ? `
            <select id="msg-emp-f">
              <option value="">All Employees</option>
              ${staffList.filter(s => s.role !== 'administrator').map(s => `<option value="${s.id}" ${filters.employee_id === s.id ? 'selected' : ''}>${esc(s.full_name)} (${esc(ROLE_LABELS[s.role] || s.role)})</option>`).join('')}
            </select>
          ` : ''}
        </div>
        <div class="conv-list">
          ${convs.length === 0 ? '<div class="empty-box">No conversations found.</div>' : convs.map(c => {
            const unread = isAdmin ? c.unread_by_admin : c.unread_by_employee;
            return `
              <div class="conv-item ${c.id === state.activeConvId ? 'active' : ''}" data-conv="${c.id}">
                <div class="conv-item-top">
                  <span class="conv-subject">${esc(c.subject)}</span>
                  ${unread > 0 ? `<span class="badge badge-warning">${unread} new</span>` : ''}
                </div>
                <div class="conv-preview">${esc(c.last_message_preview)}</div>
                <div class="conv-meta">
                  <span class="badge ${statusBadge(c.status)}">${esc(c.status)}</span>
                  <span>${esc(c.category)}</span>
                  ${isAdmin ? `<span>· ${esc(c.employee_name)} (${esc(c.employee_department)})</span>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="chat-pane">
        ${!activeThread ? '<div class="empty-box" style="margin:auto;">Select a conversation or start a new message.</div>' : `
          <div class="chat-head">
            <div>
              <strong>${esc(activeThread.conversation.subject)}</strong>
              <div class="text-muted" style="font-size:12px;">
                ${esc(activeThread.conversation.category)}
                ${isAdmin ? ` · ${esc(convs.find(x => x.id === activeThread.conversation.id)?.employee_name || '')} (${esc(ROLE_LABELS[convs.find(x => x.id === activeThread.conversation.id)?.employee_role] || '')})` : ''}
              </div>
            </div>
            <div class="flex">
              ${isAdmin ? `
                <select id="conv-status-sel" style="width:140px;">
                  <option value="Open" ${activeThread.conversation.status === 'Open' ? 'selected' : ''}>Open</option>
                  <option value="In Progress" ${activeThread.conversation.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
                  <option value="Resolved" ${activeThread.conversation.status === 'Resolved' ? 'selected' : ''}>Resolved</option>
                </select>
              ` : `<span class="badge ${statusBadge(activeThread.conversation.status)}">${esc(activeThread.conversation.status)}</span>`}
            </div>
          </div>
          <div class="chat-messages" id="chat-scroll">
            ${activeThread.messages.map(m => {
              const mine = m.sender_id === state.user?.id;
              return `
                <div class="msg-bubble ${mine ? 'mine' : ''}">
                  <div class="msg-meta">
                    <span><strong>${esc(m.sender_name || (m.sender_role === 'administrator' ? 'Administrator' : 'Staff'))}</strong></span>
                    <span>${new Date(m.created_at).toLocaleString()}</span>
                  </div>
                  <div>${esc(m.body)}</div>
                </div>
              `;
            }).join('')}
          </div>
          <div class="chat-composer">
            <textarea id="msg-reply-input" placeholder="Write a message..." rows="2"></textarea>
            <button class="btn btn-primary" id="msg-send-btn"><i data-lucide="send"></i> Send</button>
          </div>
        `}
      </div>
    </div>
  `;

  const chatScroll = document.getElementById('chat-scroll');
  if (chatScroll) chatScroll.scrollTop = chatScroll.scrollHeight;

  document.getElementById('msg-search').oninput = (e) => {
    filters.search = e.target.value;
    clearTimeout(renderMessagesPage._t);
    renderMessagesPage._t = setTimeout(() => renderMessagesPage(el), 250);
  };
  document.getElementById('msg-cat-f').onchange = (e) => { filters.category = e.target.value; renderMessagesPage(el); };
  document.getElementById('msg-stat-f').onchange = (e) => { filters.status = e.target.value; renderMessagesPage(el); };
  const empF = document.getElementById('msg-emp-f');
  if (empF) empF.onchange = (e) => { filters.employee_id = e.target.value; renderMessagesPage(el); };

  el.querySelectorAll('[data-conv]').forEach(item => {
    item.onclick = () => {
      state.activeConvId = item.dataset.conv;
      renderMessagesPage(el);
    };
  });

  const statusSel = document.getElementById('conv-status-sel');
  if (statusSel) {
    statusSel.onchange = async (e) => {
      try {
        await api(`/api/messages/conversations/${state.activeConvId}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: e.target.value })
        });
        toast(`Status updated to ${e.target.value}`);
        renderMessagesPage(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  const sendBtn = document.getElementById('msg-send-btn');
  if (sendBtn) {
    const sendFn = async () => {
      const inp = document.getElementById('msg-reply-input');
      const body = inp.value.trim();
      if (!body) return;
      sendBtn.disabled = true;
      try {
        await api(`/api/messages/conversations/${state.activeConvId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ body })
        });
        inp.value = '';
        await renderMessagesPage(el);
      } catch (err) {
        toast(err.message, 'error');
        sendBtn.disabled = false;
      }
    };
    sendBtn.onclick = sendFn;
    document.getElementById('msg-reply-input').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendFn();
      }
    };
  }
  refreshIcons();
}

// ---- 9. STAFF MANAGEMENT (Admin Only) ----
async function renderStaffManagementPage(el) {
  const staff = await api('/api/staff');
  const vehicles = getVehicleLocations();

  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-primary btn-sm" id="btn-add-staff"><i data-lucide="user-plus"></i> Add Staff Account</button>`;
  document.getElementById('btn-add-staff').onclick = () => {
    openModal({
      title: 'Create Staff Account',
      bodyHtml: `
        <div class="grid-2">
          <div class="form-row"><label>Full Name</label><input id="st-name" placeholder="e.g. Boniventure Onyango" /></div>
          <div class="form-row"><label>Phone</label><input id="st-phone" placeholder="0700000000" /></div>
          <div class="form-row"><label>Email</label><input type="email" id="st-email" placeholder="staff@amanimotospares.co.ke" /></div>
          <div class="form-row"><label>Temporary Password</label><input type="password" id="st-pw" placeholder="Min 6 characters" /></div>
          <div class="form-row">
            <label>Role</label>
            <select id="st-role">
              <option value="wholesale_staff">Wholesale Staff</option>
              <option value="retail_cashier">Retail Cashier</option>
              <option value="inventory_manager">Inventory Manager</option>
              <option value="administrator">Administrator</option>
            </select>
          </div>
          <div class="form-row"><label>Department</label><input id="st-dept" value="Wholesale" /></div>
        </div>
        <div class="form-row">
          <label>Assigned Vehicle / Route (for Wholesale Staff)</label>
          <select id="st-loc">
            <option value="">None / Unassigned</option>
            ${vehicles.map(v => `<option value="${v.id}">${esc(v.name)} — ${esc(v.salesman_name)}</option>`).join('')}
          </select>
        </div>
      `,
      footHtml: `<button class="btn" id="st-cancel">Cancel</button><button class="btn btn-primary" id="st-save">Create Account</button>`
    });
    document.getElementById('st-cancel').onclick = closeModal;
    document.getElementById('st-save').onclick = async () => {
      try {
        await api('/api/staff', {
          method: 'POST',
          body: JSON.stringify({
            full_name: document.getElementById('st-name').value,
            phone: document.getElementById('st-phone').value,
            email: document.getElementById('st-email').value,
            password: document.getElementById('st-pw').value,
            role: document.getElementById('st-role').value,
            department: document.getElementById('st-dept').value,
            assigned_location_id: document.getElementById('st-loc').value || null
          })
        });
        closeModal();
        toast('Staff account created');
        await renderStaffManagementPage(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Staff Directory (${staff.length})</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Department</th><th>Assigned Vehicle</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>
          ${staff.map(s => {
            const loc = state.locations.find(l => l.id === s.assigned_location_id);
            return `<tr>
              <td><strong>${esc(s.full_name)}</strong><div class="text-muted" style="font-size:11.5px;">${esc(s.phone || '')}</div></td>
              <td>${esc(s.email)}</td>
              <td><span class="badge badge-neutral">${esc(ROLE_LABELS[s.role] || s.role)}</span></td>
              <td>${esc(s.department)}</td>
              <td>${esc(loc?.name || '-')}</td>
              <td><span class="badge ${s.is_active ? 'badge-success' : 'badge-danger'}">${s.is_active ? 'Active' : 'Disabled'}</span></td>
              <td>
                ${s.id !== state.user?.id ? `<button class="btn btn-sm ${s.is_active ? 'btn-danger' : 'btn-primary'}" data-toggle-staff="${s.id}" data-active="${s.is_active}">${s.is_active ? 'Disable' : 'Activate'}</button>` : '<span class="text-muted">You</span>'}
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>
    </div>
  `;

  el.querySelectorAll('[data-toggle-staff]').forEach(btn => {
    btn.onclick = async () => {
      try {
        const nextActive = btn.dataset.active !== 'true';
        await api(`/api/staff/${btn.dataset.toggleStaff}`, {
          method: 'PATCH',
          body: JSON.stringify({ is_active: nextActive })
        });
        toast(`Staff account ${nextActive ? 'activated' : 'disabled'}`);
        renderStaffManagementPage(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

// ---- 10. AUDIT LOGS (Admin Only) ----
async function renderAuditLogsPage(el) {
  const logs = await api('/api/audit-logs');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">System Audit Trail (${logs.length})</span></div>
      ${logs.length === 0 ? '<div class="empty-box">No audit records yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
          <tbody>
            ${logs.map(l => `
              <tr>
                <td>${new Date(l.created_at).toLocaleString()}</td>
                <td><strong>${esc(l.actor)}</strong></td>
                <td><span class="badge badge-neutral">${esc(l.action)}</span></td>
                <td>${esc(l.entity_type)}</td>
                <td><code>${esc(JSON.stringify(l.details || {}))}</code></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
}

// ============================================================================
// WHOLESALE STOCK CONTROL, CUSTOMER ORDERS, RETURNS & RECONCILIATION
// ============================================================================

async function renderWsShopStock(el) {
  const items = await api('/api/wholesale/shop-stock');
  const search = (renderWsShopStock._q || '').toLowerCase();
  const filtered = items.filter(i =>
    !search ||
    i.name.toLowerCase().includes(search) ||
    i.part_number.toLowerCase().includes(search) ||
    (i.brand || '').toLowerCase().includes(search)
  );

  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-primary btn-sm" id="ss-go-req"><i data-lucide="clipboard-plus"></i> Request Stock</button>
    <button class="btn btn-gold btn-sm" id="ss-go-ord"><i data-lucide="shopping-bag"></i> New Customer Order</button>
  `;
  document.getElementById('ss-go-req').onclick = () => navigate('ws-request-stock');
  document.getElementById('ss-go-ord').onclick = () => navigate('ws-customer-orders');

  el.innerHTML = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Main Shop Available Stock (Read-Only · ${filtered.length} SKUs)</span>
        <input id="ss-search" placeholder="Search parts, brand, or code..." value="${esc(renderWsShopStock._q || '')}" style="max-width:280px;" />
      </div>
      ${filtered.length === 0 ? '<div class="empty-box">No matching products found.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Part #</th><th>Product</th><th>Brand</th><th>Category</th><th>Wholesale Price</th><th>Available in Shop</th><th>Action</th></tr></thead>
          <tbody>
            ${filtered.map(p => `
              <tr>
                <td><code>${esc(p.part_number)}</code></td>
                <td><strong>${esc(p.name)}</strong></td>
                <td>${esc(p.brand || '-')}</td>
                <td>${esc(p.category_name)}</td>
                <td><strong>${kes(p.wholesale_price)}</strong></td>
                <td><span class="badge ${p.shop_stock > 0 ? 'badge-success' : 'badge-danger'}">${p.shop_stock}</span></td>
                <td>
                  <button class="btn btn-sm btn-primary" data-add-req="${p.id}" ${p.shop_stock <= 0 ? 'disabled' : ''}>+ Request</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
  document.getElementById('ss-search').oninput = (e) => {
    renderWsShopStock._q = e.target.value;
    renderWsShopStock(el);
  };
  el.querySelectorAll('[data-add-req]').forEach(b => {
    b.onclick = () => {
      const p = items.find(x => x.id === b.dataset.addReq);
      if (!p) return;
      state.reqDraft = state.reqDraft || [];
      if (!state.reqDraft.some(x => x.product_id === p.id)) {
        state.reqDraft.push({ product_id: p.id, name: p.name, max: p.shop_stock, quantity: 1 });
      }
      toast(`${p.name} added to Stock Request`);
      navigate('ws-request-stock');
    };
  });
}

async function renderWsRequestStock(el) {
  const items = await api('/api/wholesale/shop-stock');
  const vehicles = getVehicleLocations();
  state.reqDraft = state.reqDraft || [];

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Submit Stock Request to Administrator</span></div>
      ${vehicles.length === 0 ? '<div class="empty-box">No assigned vehicle location found. Contact an administrator.</div>' : `
        <div class="grid-2">
          <div class="form-row">
            <label>Assigned Vehicle</label>
            <select id="rq-veh">
              ${vehicles.map(v => `<option value="${v.id}">${esc(v.name)} — ${esc(v.salesman_name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-row"><label>Notes for Administrator</label><input id="rq-notes" placeholder="e.g. Nakuru route restock" /></div>
        </div>
        <div class="flex mt-1">
          <select id="rq-prod" style="flex:2;min-width:220px;">
            ${items.filter(p => p.shop_stock > 0).map(p => `<option value="${p.id}">${esc(p.name)} (Shop Avail: ${p.shop_stock} · ${kes(p.wholesale_price)})</option>`).join('')}
          </select>
          <input type="number" id="rq-qty" min="1" value="1" style="width:110px;" />
          <button class="btn btn-sm btn-primary" id="rq-add">+ Add Item</button>
        </div>
        ${state.reqDraft.length > 0 ? `
          <table class="mt-2"><thead><tr><th>Product</th><th>Requested Qty</th><th></th></tr></thead><tbody>
          ${state.reqDraft.map((it, idx) => `
            <tr>
              <td><strong>${esc(it.name)}</strong></td>
              <td><input type="number" min="1" value="${it.quantity}" style="width:95px;" data-rq-qty="${idx}" /></td>
              <td><button class="btn btn-sm btn-danger" data-rq-rm="${idx}">Remove</button></td>
            </tr>
          `).join('')}
          </tbody></table>
          <button class="btn btn-gold mt-2" id="rq-submit">Submit Stock Request</button>
        ` : '<div class="empty-box mt-2">Add products above to build your stock request.</div>'}
      `}
    </div>
  `;

  const addBtn = document.getElementById('rq-add');
  if (addBtn) {
    addBtn.onclick = () => {
      const pid = document.getElementById('rq-prod').value;
      const p = items.find(x => x.id === pid);
      const qty = parseInt(document.getElementById('rq-qty').value, 10);
      if (!p || !(qty > 0)) return toast('Select product and valid quantity', 'error');
      const existing = state.reqDraft.find(x => x.product_id === pid);
      if (existing) existing.quantity += qty;
      else state.reqDraft.push({ product_id: pid, name: p.name, quantity: qty });
      renderWsRequestStock(el);
    };
  }
  el.querySelectorAll('[data-rq-qty]').forEach(inp => inp.onchange = () => {
    state.reqDraft[+inp.dataset.rqQty].quantity = Math.max(1, parseInt(inp.value, 10) || 1);
  });
  el.querySelectorAll('[data-rq-rm]').forEach(b => b.onclick = () => {
    state.reqDraft.splice(+b.dataset.rqRm, 1);
    renderWsRequestStock(el);
  });
  const subBtn = document.getElementById('rq-submit');
  if (subBtn) {
    subBtn.onclick = async () => {
      try {
        await api('/api/stock-requests', {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            vehicle_location_id: document.getElementById('rq-veh').value,
            notes: document.getElementById('rq-notes').value,
            items: state.reqDraft.map(i => ({ product_id: i.product_id, quantity: i.quantity }))
          })
        });
        state.reqDraft = [];
        toast('Stock request submitted for administrator review');
        navigate('ws-my-requests');
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

async function renderWsMyRequests(el) {
  const reqs = await api('/api/stock-requests');
  const badge = (s) => s === 'Issued' || s === 'Approved' ? 'badge-success' : s === 'Rejected' ? 'badge-danger' : 'badge-warning';
  el.innerHTML = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">My Stock Requests (${reqs.length})</span>
        <button class="btn btn-sm btn-primary" id="mr-new">+ New Request</button>
      </div>
      ${reqs.length === 0 ? '<div class="empty-box">No stock requests submitted yet.</div>' : reqs.map(r => `
        <div class="card mb-2" style="background:#FAFBF9;">
          <div class="flex-between mb-1">
            <div><strong>${esc(r.request_no)}</strong> · ${new Date(r.created_at).toLocaleString()}</div>
            <span class="badge ${badge(r.status)}">${esc(r.status)}</span>
          </div>
          ${r.notes ? `<div class="text-muted mb-1">${esc(r.notes)}</div>` : ''}
          <table>
            <thead><tr><th>Product</th><th>Requested</th><th>Approved</th><th>Issued</th><th>Rejected</th><th>Reason</th></tr></thead>
            <tbody>
              ${(r.items || []).map(it => `
                <tr>
                  <td>${esc(it.product_name)}</td>
                  <td>${it.requested_qty}</td>
                  <td><strong>${it.approved_qty}</strong></td>
                  <td class="text-success"><strong>${it.issued_qty}</strong></td>
                  <td class="text-danger">${it.rejected_qty}</td>
                  <td>${esc(it.rejection_reason || '-')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `).join('')}
    </div>
  `;
  document.getElementById('mr-new').onclick = () => navigate('ws-request-stock');
}

async function renderWsCustomerOrders(el) {
  const [orders, shopItems] = await Promise.all([
    api('/api/wholesale/orders'),
    api('/api/wholesale/shop-stock')
  ]);
  const vehicles = getVehicleLocations();
  state.ordDraft = state.ordDraft || [];

  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-gold btn-sm" id="ord-new-btn"><i data-lucide="plus"></i> New Customer Order</button>`;
  document.getElementById('ord-new-btn').onclick = () => {
    state.ordDraft = [];
    let prodFilter = '';
    const showCreateModal = () => {
      const filteredShop = shopItems.filter(p =>
        !prodFilter || (p.name + ' ' + p.part_number + ' ' + p.brand).toLowerCase().includes(prodFilter.toLowerCase())
      );
      openModal({
        title: 'New Direct Customer Order (Fulfilled from Main Shop)',
        wide: true,
        bodyHtml: `
          <div class="alert-banner mb-2" style="background:var(--cream);border-left:3px solid var(--gold);padding:8px 12px;border-radius:6px;font-size:0.85rem;">
            <strong>Direct Shop Fulfilment:</strong> Ordered items are checked against <strong>Main Shop Inventory</strong> and issued directly by the Administrator against this order (separate from general vehicle stock).
          </div>
          <div class="grid-2">
            <div class="form-row">
              <label>Customer</label>
              <div class="flex">
                <select id="co-cust" style="flex:1;">
                  ${state.customers.map(c => `<option value="${c.id}">${esc(c.name)} (${esc(c.phone || 'No phone')})</option>`).join('')}
                </select>
                <button type="button" class="btn btn-sm" id="co-new-cust">+ New</button>
              </div>
            </div>
            <div class="form-row">
              <label>Order Notes</label>
              <input id="co-notes" placeholder="Delivery instructions or customer notes" />
            </div>
          </div>
          <div id="co-quick-cust" class="card mb-2 hidden" style="padding:10px;background:#FAFBF9;">
            <div class="grid-2">
              <input id="co-nc-name" placeholder="Customer / Garage Name" />
              <div class="flex">
                <input id="co-nc-phone" placeholder="Phone (e.g. 07...)" style="flex:1;" />
                <button type="button" class="btn btn-sm btn-primary" id="co-nc-save">Save</button>
              </div>
            </div>
          </div>
          <div class="form-row">
            <label>Search Main Shop Catalogue</label>
            <input id="co-search" value="${esc(prodFilter)}" placeholder="Search part name, number, or brand..." />
          </div>
          <div class="flex">
            <select id="co-prod" style="flex:2;min-width:220px;">
              ${filteredShop.map(p => `<option value="${p.id}">${esc(p.name)} — ${kes(p.wholesale_price)} (Shop Stock: ${p.shop_stock})</option>`).join('')}
            </select>
            <input type="number" id="co-qty" min="1" value="1" style="width:95px;" />
            <button type="button" class="btn btn-sm btn-primary" id="co-add">+ Add</button>
          </div>
          <table class="mt-2"><thead><tr><th>Product</th><th>Price</th><th>Qty</th><th>Total</th><th></th></tr></thead><tbody id="co-lines">
            ${state.ordDraft.map((it, idx) => `<tr><td>${esc(it.name)}</td><td>${kes(it.unit_price)}</td><td>${it.quantity}</td><td>${kes(it.unit_price * it.quantity)}</td><td><button type="button" class="btn btn-sm btn-danger" data-co-rm="${idx}">×</button></td></tr>`).join('')}
          </tbody></table>
        `,
        footHtml: `
          <button class="btn" id="co-cancel">Cancel</button>
          <button class="btn" id="co-save-draft">Save as Draft</button>
          <button class="btn btn-primary" id="co-submit">Submit for Approval</button>
        `
      });
      document.getElementById('co-cancel').onclick = closeModal;
      document.getElementById('co-new-cust').onclick = () => document.getElementById('co-quick-cust').classList.toggle('hidden');
      document.getElementById('co-nc-save').onclick = async () => {
        try {
          const name = document.getElementById('co-nc-name').value.trim();
          const phone = document.getElementById('co-nc-phone').value.trim();
          if (!name) return toast('Enter customer name', 'error');
          const created = await api('/api/customers', { method: 'POST', body: JSON.stringify({ name, phone }) });
          state.customers.push(created);
          toast('Customer registered');
          showCreateModal();
        } catch (err) { toast(err.message, 'error'); }
      };
      document.getElementById('co-search').oninput = (e) => {
        prodFilter = e.target.value;
        const sel = document.getElementById('co-prod');
        const list = shopItems.filter(p => !prodFilter || (p.name + ' ' + p.part_number + ' ' + p.brand).toLowerCase().includes(prodFilter.toLowerCase()));
        sel.innerHTML = list.map(p => `<option value="${p.id}">${esc(p.name)} — ${kes(p.wholesale_price)} (Shop Stock: ${p.shop_stock})</option>`).join('');
      };
      document.getElementById('co-add').onclick = () => {
        const pid = document.getElementById('co-prod').value;
        const p = shopItems.find(x => x.id === pid);
        const qty = parseInt(document.getElementById('co-qty').value, 10);
        if (!p || !(qty > 0)) return;
        state.ordDraft.push({ product_id: pid, name: p.name, unit_price: p.wholesale_price, quantity: qty });
        showCreateModal();
      };
      document.querySelectorAll('[data-co-rm]').forEach(b => b.onclick = () => {
        state.ordDraft.splice(+b.dataset.coRm, 1);
        showCreateModal();
      });
      const saveOrd = async (submit) => {
        try {
          const cid = document.getElementById('co-cust').value;
          const cust = state.customers.find(c => c.id === cid);
          await api('/api/wholesale/orders', {
            method: 'POST',
            body: JSON.stringify({
              idempotency_key: crypto.randomUUID(),
              customer_id: cid || null,
              customer_name: cust?.name || 'Walk-in',
              vehicle_location_id: vehicles[0]?.id || null,
              notes: document.getElementById('co-notes').value,
              submit,
              items: state.ordDraft
            })
          });
          closeModal();
          toast(submit ? 'Order submitted for administrator approval' : 'Order saved as draft');
          renderWsCustomerOrders(el);
        } catch (err) { toast(err.message, 'error'); }
      };
      document.getElementById('co-save-draft').onclick = () => saveOrd(false);
      document.getElementById('co-submit').onclick = () => saveOrd(true);
    };
    showCreateModal();
  };

  const statusBadge = (s) => ['Completed'].includes(s) ? 'badge-success' : ['Cancelled', 'Awaiting Return', 'Awaiting Return Resolution'].includes(s) ? 'badge-danger' : 'badge-warning';

  el.innerHTML = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Direct Customer Orders — Main Shop Fulfilment (${orders.length})</span>
      </div>
      ${orders.length === 0 ? '<div class="empty-box">No customer orders yet. Click "New Customer Order" above to order directly from Main Shop stock.</div>' : orders.map(o => `
        <div class="card mb-2" style="background:#FAFBF9;">
          <div class="flex-between mb-1">
            <div><strong>${esc(o.order_no)}</strong> · ${esc(o.customer_name)} · Total: <strong>${kes(o.total_amount)}</strong></div>
            <div class="flex">
              <span class="badge ${statusBadge(o.status)}">${esc(o.status)}</span>
              ${o.status === 'Draft' ? `<button class="btn btn-sm btn-primary" data-ord-sub="${o.id}">Submit for Approval</button>` : ''}
              ${o.status === 'Awaiting Wholesaler Receipt' || (['Ready for Collection', 'Partially Fulfilled'].includes(o.status) && !o.worker_receipt_confirmed) ? `<button class="btn btn-sm btn-gold" data-ord-rcpt="${o.id}">Confirm Receipt of Issued Goods</button>` : ''}
              ${['Ready for Customer Collection', 'Ready for Collection'].includes(o.status) && o.worker_receipt_confirmed ? `<button class="btn btn-sm btn-primary" data-ord-col="${o.id}">Record Customer Collection & Payment</button>` : ''}
              ${['Awaiting Return', 'Awaiting Return Resolution'].includes(o.status) ? `<button class="btn btn-sm btn-danger" data-ord-ret="${o.id}">Resolve Declined Items</button>` : ''}
              ${o.status === 'Partially Completed' && Number(o.outstanding_amount) > 0 ? `<button class="btn btn-sm btn-gold" data-ord-pay="${o.id}">Record Payment</button>` : ''}
            </div>
          </div>
          <table>
            <thead><tr><th>Product</th><th>Price</th><th>Requested</th><th>Approved</th><th>Issued</th><th>Accepted</th><th>Declined</th><th>Status</th></tr></thead>
            <tbody>
              ${(o.items || []).map(it => `
                <tr>
                  <td>${esc(it.product_name)}</td>
                  <td>${kes(it.unit_price)}</td>
                  <td>${it.requested_qty}</td>
                  <td>${it.approved_qty}</td>
                  <td><strong>${it.issued_qty}</strong></td>
                  <td class="text-success">${it.accepted_qty}</td>
                  <td class="text-danger">${it.declined_qty}</td>
                  <td>${esc(it.item_status)}${it.rejection_reason ? ` <span class="text-muted">(${esc(it.rejection_reason)})</span>` : ''}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          ${o.accepted_amount > 0 || o.paid_amount > 0 || o.outstanding_amount > 0 ? `<div class="mt-1 text-muted">Amount Due: <strong>${kes(o.accepted_amount)}</strong> · Paid: <strong>${kes(o.paid_amount)}</strong> · Outstanding: <strong class="text-danger">${kes(o.outstanding_amount)}</strong></div>` : ''}
        </div>
      `).join('')}
    </div>
  `;

  el.querySelectorAll('[data-ord-sub]').forEach(b => b.onclick = async () => {
    try {
      await api(`/api/wholesale/orders/${b.dataset.ordSub}`, { method: 'PATCH', body: JSON.stringify({ submit: true }) });
      toast('Order submitted for administrator approval');
      renderWsCustomerOrders(el);
    } catch (err) { toast(err.message, 'error'); }
  });
  el.querySelectorAll('[data-ord-rcpt]').forEach(b => b.onclick = async () => {
    try {
      await api(`/api/wholesale/orders/${b.dataset.ordRcpt}/confirm-receipt`, { method: 'POST' });
      toast('Receipt of issued goods confirmed — ready for customer collection');
      renderWsCustomerOrders(el);
    } catch (err) { toast(err.message, 'error'); }
  });
  el.querySelectorAll('[data-ord-col]').forEach(b => b.onclick = () => {
    const order = orders.find(x => x.id === b.dataset.ordCol);
    if (!order) return;
    const issuedItems = order.items.filter(i => i.issued_qty > 0);
    const calcDue = () => issuedItems.reduce((s, i) => {
      const val = parseInt(document.querySelector(`[data-col-item="${i.id}"]`)?.value ?? i.issued_qty, 10) || 0;
      return s + val * Number(i.unit_price);
    }, 0);
    openModal({
      title: `Customer Collection & Payment — ${order.order_no}`,
      wide: true,
      bodyHtml: `
        <table><thead><tr><th>Product</th><th>Issued</th><th>Customer Accepted Qty</th></tr></thead><tbody>
        ${issuedItems.map(i => `
          <tr>
            <td>${esc(i.product_name)} (${kes(i.unit_price)})</td>
            <td>${i.issued_qty}</td>
            <td><input type="number" min="0" max="${i.issued_qty}" value="${i.issued_qty}" data-col-item="${i.id}" style="width:95px;" /></td>
          </tr>
        `).join('')}
        </tbody></table>
        <div class="mt-2"><strong>Accepted Amount Due: <span id="col-due">${kes(issuedItems.reduce((s, i) => s + i.issued_qty * Number(i.unit_price), 0))}</span></strong></div>
        <div class="grid-2 mt-2">
          <div class="form-row">
            <label>Payment Method</label>
            <select id="col-meth">
              <option value="cash">Cash</option>
              <option value="mpesa">M-Pesa</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="credit">Unpaid / Credit</option>
            </select>
          </div>
          <div class="form-row"><label>Amount Received (KES)</label><input type="number" id="col-paid" min="0" step="0.01" value="${issuedItems.reduce((s, i) => s + i.issued_qty * Number(i.unit_price), 0)}" /></div>
          <div class="form-row"><label>Payment Reference</label><input id="col-ref" placeholder="M-Pesa code or bank ref" /></div>
          <div class="form-row"><label>Payment Date</label><input type="date" id="col-date" value="${new Date().toISOString().split('T')[0]}" /></div>
        </div>
      `,
      footHtml: `<button class="btn" id="col-c">Cancel</button><button class="btn btn-primary" id="col-s">Confirm Collection & Payment</button>`
    });
    document.querySelectorAll('[data-col-item]').forEach(inp => inp.oninput = () => {
      const due = calcDue();
      document.getElementById('col-due').textContent = kes(due);
      document.getElementById('col-paid').value = due.toFixed(2);
    });
    document.getElementById('col-c').onclick = closeModal;
    document.getElementById('col-s').onclick = async () => {
      try {
        const items = [...document.querySelectorAll('[data-col-item]')].map(inp => ({
          item_id: inp.dataset.colItem,
          accepted_qty: parseInt(inp.value, 10) || 0
        }));
        await api(`/api/wholesale/orders/${order.id}/collection`, {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            items,
            payment_method: document.getElementById('col-meth').value,
            amount_paid: parseFloat(document.getElementById('col-paid').value) || 0,
            payment_reference: document.getElementById('col-ref').value,
            payment_date: document.getElementById('col-date').value
          })
        });
        closeModal();
        toast('Customer collection & payment recorded');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  el.querySelectorAll('[data-ord-ret]').forEach(b => b.onclick = () => {
    const order = orders.find(x => x.id === b.dataset.ordRet);
    const declined = (order?.items || []).filter(i => i.declined_qty > 0 && !i.return_resolved);
    if (!declined.length) return toast('No unresolved declined items');
    openModal({
      title: `Resolve Declined Items — ${order.order_no}`,
      wide: true,
      bodyHtml: `
        <table><thead><tr><th>Product</th><th>Declined Qty</th><th>Destination</th><th>Reason</th></tr></thead><tbody>
        ${declined.map(i => `
          <tr>
            <td>${esc(i.product_name)}</td>
            <td>${i.declined_qty}</td>
            <td>
              <select data-res-dest="${i.id}">
                <option value="return_to_shop">Return to Main Shop (Requires Admin Receipt)</option>
                <option value="return_to_vehicle">Return to My Vehicle Stock</option>
                <option value="damaged">Damaged / Defective (Quarantine)</option>
              </select>
            </td>
            <td><input data-res-reason="${i.id}" placeholder="Reason for decline / defect" value="Customer declined item" /></td>
          </tr>
        `).join('')}
        </tbody></table>
      `,
      footHtml: `<button class="btn" id="res-c">Cancel</button><button class="btn btn-primary" id="res-s">Submit Return Decisions</button>`
    });
    document.getElementById('res-c').onclick = closeModal;
    document.getElementById('res-s').onclick = async () => {
      try {
        const resolutions = declined.map(i => ({
          item_id: i.id,
          quantity: i.declined_qty,
          destination: document.querySelector(`[data-res-dest="${i.id}"]`).value,
          reason: document.querySelector(`[data-res-reason="${i.id}"]`).value
        }));
        await api(`/api/wholesale/orders/${order.id}/resolve-declines`, {
          method: 'POST',
          body: JSON.stringify({ idempotency_key: crypto.randomUUID(), resolutions })
        });
        closeModal();
        toast('Declined item returns recorded');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  el.querySelectorAll('[data-ord-pay]').forEach(b => b.onclick = () => {
    const order = orders.find(x => x.id === b.dataset.ordPay);
    if (!order) return;
    openModal({
      title: `Record Payment — ${order.order_no} (Outstanding: ${kes(order.outstanding_amount)})`,
      bodyHtml: `
        <div class="form-row"><label>Payment Method</label><select id="op-meth"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option><option value="bank_transfer">Bank Transfer</option></select></div>
        <div class="form-row"><label>Amount Paid (KES)</label><input type="number" id="op-amt" min="0.01" max="${order.outstanding_amount}" step="0.01" value="${order.outstanding_amount}" /></div>
        <div class="form-row"><label>Payment Reference</label><input id="op-ref" placeholder="M-Pesa or bank ref" /></div>
        <div class="form-row"><label>Payment Date</label><input type="date" id="op-date" value="${new Date().toISOString().split('T')[0]}" /></div>
      `,
      footHtml: `<button class="btn" id="op-c">Cancel</button><button class="btn btn-primary" id="op-s">Record Payment</button>`
    });
    document.getElementById('op-c').onclick = closeModal;
    document.getElementById('op-s').onclick = async () => {
      try {
        await api(`/api/wholesale/orders/${order.id}/payment`, {
          method: 'POST',
          body: JSON.stringify({
            idempotency_key: crypto.randomUUID(),
            payment_method: document.getElementById('op-meth').value,
            amount_paid: parseFloat(document.getElementById('op-amt').value) || 0,
            payment_reference: document.getElementById('op-ref').value,
            payment_date: document.getElementById('op-date').value
          })
        });
        closeModal();
        toast('Payment recorded');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderWsReturns(el) {
  const [custReturns, shopReturns] = await Promise.all([
    api('/api/wholesale/customer-returns'),
    api('/api/wholesale/shop-returns')
  ]);
  const vehicles = getVehicleLocations();
  const vehId = vehicles[0]?.id || '';
  const onVehicle = state.products.filter(p => getStockAt(p.id, vehId) > 0);

  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><span class="card-title">Record Customer Rejected / Returned Item</span></div>
        <div class="form-row"><label>Vehicle</label><select id="cr-veh">${vehicles.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></div>
        <div class="form-row"><label>Product</label><select id="cr-prod">${state.products.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
        <div class="grid-2">
          <div class="form-row"><label>Quantity</label><input type="number" id="cr-qty" min="1" value="1" /></div>
          <div class="form-row"><label>Condition</label><select id="cr-cond"><option value="sellable">Sellable (Restore to Vehicle)</option><option value="damaged">Damaged (Send to Quarantine)</option></select></div>
        </div>
        <div class="form-row"><label>Reason</label><input id="cr-reason" placeholder="e.g. Customer declined item or defective" /></div>
        <button class="btn btn-primary" id="cr-submit">Record Customer Return</button>
      </div>

      <div class="card">
        <div class="card-header"><span class="card-title">Request Return to Main Shop</span></div>
        <div class="form-row"><label>Vehicle</label><select id="sr-veh">${vehicles.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></div>
        <div class="form-row"><label>Product on Vehicle</label><select id="sr-prod">${onVehicle.length ? onVehicle.map(p => `<option value="${p.id}">${esc(p.name)} (On Veh: ${getStockAt(p.id, vehId)})</option>`).join('') : '<option value="">No stock on vehicle</option>'}</select></div>
        <div class="grid-2">
          <div class="form-row"><label>Quantity</label><input type="number" id="sr-qty" min="1" value="1" /></div>
          <div class="form-row"><label>Condition</label><select id="sr-cond"><option value="sellable">Sellable</option><option value="damaged">Damaged / Defective</option></select></div>
        </div>
        <div class="form-row"><label>Notes</label><input id="sr-notes" placeholder="e.g. Unsold route stock" /></div>
        <button class="btn btn-gold" id="sr-submit" ${onVehicle.length ? '' : 'disabled'}>Submit Return to Main Shop</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Return to Shop Requests (${shopReturns.length})</span></div>
      <table><thead><tr><th>Return #</th><th>Date</th><th>Items</th><th>Status</th></tr></thead><tbody>
      ${shopReturns.map(r => `<tr><td><strong>${esc(r.return_no)}</strong></td><td>${new Date(r.created_at).toLocaleDateString()}</td><td>${(r.items || []).map(i => `${i.requested_qty}× ${esc(i.product_name)} (${i.condition})`).join(', ')}</td><td><span class="badge badge-neutral">${esc(r.status)}</span></td></tr>`).join('')}
      </tbody></table>
    </div>
  `;

  document.getElementById('cr-submit').onclick = async () => {
    try {
      await api('/api/wholesale/customer-returns', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          vehicle_location_id: document.getElementById('cr-veh').value,
          product_id: document.getElementById('cr-prod').value,
          quantity: parseInt(document.getElementById('cr-qty').value, 10),
          condition: document.getElementById('cr-cond').value,
          reason: document.getElementById('cr-reason').value
        })
      });
      toast('Customer return recorded');
      await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  };

  document.getElementById('sr-submit').onclick = async () => {
    try {
      await api('/api/wholesale/shop-returns', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          vehicle_location_id: document.getElementById('sr-veh').value,
          notes: document.getElementById('sr-notes').value,
          items: [{
            product_id: document.getElementById('sr-prod').value,
            quantity: parseInt(document.getElementById('sr-qty').value, 10),
            condition: document.getElementById('sr-cond').value,
            reason: document.getElementById('sr-notes').value
          }]
        })
      });
      toast('Shop return request submitted to administrator');
      await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  };
}

// ---- ADMINISTRATOR WHOLESALE CONTROL VIEWS ----
async function renderAdminStockRequests(el) {
  const reqs = await api('/api/stock-requests');
  const pending = reqs.filter(r => ['Pending', 'Partially Approved'].includes(r.status));
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Pending Stock Requests (${pending.length})</span></div>
      ${pending.length === 0 ? '<div class="empty-box">No pending stock requests to review.</div>' : pending.map(r => `
        <div class="card mb-2" style="background:#FAFBF9;">
          <div class="flex-between mb-1">
            <div><strong>${esc(r.request_no)}</strong> · Requester: <strong>${esc(r.requester_name)}</strong> · ${new Date(r.created_at).toLocaleString()}</div>
            <span class="badge badge-warning">${esc(r.status)}</span>
          </div>
          <table>
            <thead><tr><th>Product</th><th>Shop Avail</th><th>Requested</th><th>Approve Qty</th><th>Rejection Reason</th></tr></thead>
            <tbody>
              ${(r.items || []).map(it => `
                <tr>
                  <td>${esc(it.product_name)}</td>
                  <td><strong>${it.shop_available ?? 0}</strong></td>
                  <td>${it.requested_qty}</td>
                  <td><input type="number" min="0" max="${it.requested_qty}" value="${Math.min(it.requested_qty, it.shop_available ?? 0)}" data-app-${r.id}="${it.id}" style="width:90px;" /></td>
                  <td><input placeholder="Reason if < requested" data-rej-${r.id}="${it.id}" /></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <div class="mt-2"><button class="btn btn-primary btn-sm" data-rev-req="${r.id}">Save Approval Decision</button></div>
        </div>
      `).join('')}
    </div>
  `;

  el.querySelectorAll('[data-rev-req]').forEach(btn => {
    btn.onclick = async () => {
      const rid = btn.dataset.revReq;
      const items = [...document.querySelectorAll(`[data-app-${rid}]`)].map(inp => ({
        item_id: inp.dataset[`app${rid}`] || inp.getAttribute(`data-app-${rid}`),
        approved_qty: parseInt(inp.value, 10) || 0,
        rejection_reason: document.querySelector(`[data-rej-${rid}="${inp.getAttribute(`data-app-${rid}`)}"]`)?.value || ''
      }));
      try {
        await api(`/api/stock-requests/${rid}/review`, { method: 'POST', body: JSON.stringify({ items }) });
        toast('Approval saved. Go to Stock Issuance to confirm physical handover.');
        renderAdminStockRequests(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderAdminStockIssuance(el) {
  const reqs = await api('/api/stock-requests');
  const ready = reqs.filter(r => ['Approved', 'Partially Approved', 'Partially Issued'].includes(r.status));
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Confirm Physical Stock Issuance (${ready.length})</span></div>
      ${ready.length === 0 ? '<div class="empty-box">No approved requests awaiting physical issuance.</div>' : ready.map(r => `
        <div class="card mb-2" style="background:#FAFBF9;">
          <div class="flex-between mb-1">
            <div><strong>${esc(r.request_no)}</strong> · To: <strong>${esc(r.requester_name)}</strong></div>
            <span class="badge badge-neutral">${esc(r.status)}</span>
          </div>
          <table>
            <thead><tr><th>Product</th><th>Shop Avail</th><th>Approved</th><th>Already Issued</th><th>Issue Now</th></tr></thead>
            <tbody>
              ${(r.items || []).filter(i => i.approved_qty > i.issued_qty).map(it => {
                const rem = it.approved_qty - it.issued_qty;
                return `
                  <tr>
                    <td>${esc(it.product_name)}</td>
                    <td><strong>${it.shop_available ?? 0}</strong></td>
                    <td>${it.approved_qty}</td>
                    <td>${it.issued_qty}</td>
                    <td><input type="number" min="0" max="${Math.min(rem, it.shop_available ?? 0)}" value="${Math.min(rem, it.shop_available ?? 0)}" data-iss-${r.id}="${it.id}" style="width:90px;" /></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
          <div class="mt-2"><button class="btn btn-gold btn-sm" data-issue-req="${r.id}">Confirm Physical Handover (Shop → Vehicle)</button></div>
        </div>
      `).join('')}
    </div>
  `;

  el.querySelectorAll('[data-issue-req]').forEach(btn => {
    btn.onclick = async () => {
      const rid = btn.dataset.issueReq;
      const items = [...document.querySelectorAll(`[data-iss-${rid}]`)].map(inp => ({
        item_id: inp.getAttribute(`data-iss-${rid}`),
        issued_qty: parseInt(inp.value, 10) || 0
      }));
      try {
        await api(`/api/stock-requests/${rid}/issue`, {
          method: 'POST',
          body: JSON.stringify({ idempotency_key: crypto.randomUUID(), items })
        });
        toast('Physical stock issued to vehicle!');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderAdminWholesaleOrders(el) {
  const orders = await api('/api/wholesale/orders');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Customer Order Fulfilment — Direct from Shop Inventory (${orders.length})</span></div>
      ${orders.length === 0 ? '<div class="empty-box">No customer orders submitted yet.</div>' : orders.map(o => `
        <div class="card mb-2" style="background:#FAFBF9;">
          <div class="flex-between mb-1">
            <div><strong>${esc(o.order_no)}</strong> · Customer: <strong>${esc(o.customer_name)}</strong> · Salesperson: <strong>${esc(o.salesperson_name)}</strong> · Date: ${esc((o.created_at || '').slice(0, 10))}</div>
            <span class="badge badge-neutral">${esc(o.status)}</span>
          </div>
          <table>
            <thead><tr><th>Product</th><th>Shop Avail</th><th>Requested</th><th>Approved Qty</th><th>Issued Qty</th><th>Reason</th></tr></thead>
            <tbody>
              ${(o.items || []).map(it => `
                <tr>
                  <td>${esc(it.product_name)}</td>
                  <td>${it.shop_available ?? 0}</td>
                  <td>${it.requested_qty}</td>
                  <td>${['Pending Approval', 'Pending Fulfilment'].includes(o.status) ? `<input type="number" min="0" max="${it.requested_qty}" value="${Math.min(it.requested_qty, it.shop_available ?? 0)}" data-app-${o.id}="${it.id}" style="width:85px;" />` : `<strong>${it.approved_qty}</strong>`}</td>
                  <td>${o.status === 'Awaiting Physical Issuance' && it.approved_qty > 0 ? `<input type="number" min="0" max="${Math.min(it.approved_qty, it.shop_available ?? 0)}" value="${Math.min(it.approved_qty, it.shop_available ?? 0)}" data-iss-${o.id}="${it.id}" style="width:85px;" />` : `<strong>${it.issued_qty}</strong>`}</td>
                  <td>${['Pending Approval', 'Pending Fulfilment'].includes(o.status) ? `<input placeholder="Reason if reduced/rejected" data-arej-${o.id}="${it.id}" />` : esc(it.rejection_reason || '-')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <div class="mt-2 flex">
            ${['Pending Approval', 'Pending Fulfilment'].includes(o.status) ? `<button class="btn btn-primary btn-sm" data-rev-ord="${o.id}">Step 1: Approve Quantities (No Stock Deducted)</button>` : ''}
            ${o.status === 'Awaiting Physical Issuance' ? `<button class="btn btn-gold btn-sm" data-iss-ord="${o.id}">Step 2: Confirm Physical Issuance (Deduct Shop Stock)</button>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  `;

  el.querySelectorAll('[data-rev-ord]').forEach(btn => {
    btn.onclick = async () => {
      const oid = btn.dataset.revOrd;
      const items = [...document.querySelectorAll(`[data-app-${oid}]`)].map(inp => ({
        item_id: inp.getAttribute(`data-app-${oid}`),
        approved_qty: parseInt(inp.value, 10) || 0,
        rejection_reason: document.querySelector(`[data-arej-${oid}="${inp.getAttribute(`data-app-${oid}`)}"]`)?.value || ''
      }));
      try {
        await api(`/api/wholesale/orders/${oid}/review`, { method: 'POST', body: JSON.stringify({ items }) });
        toast('Order quantities approved — ready for physical issuance');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  el.querySelectorAll('[data-iss-ord]').forEach(btn => {
    btn.onclick = async () => {
      const oid = btn.dataset.issOrd;
      const items = [...document.querySelectorAll(`[data-iss-${oid}]`)].map(inp => ({
        item_id: inp.getAttribute(`data-iss-${oid}`),
        issued_qty: parseInt(inp.value, 10) || 0
      }));
      try {
        await api(`/api/wholesale/orders/${oid}/issue`, {
          method: 'POST',
          body: JSON.stringify({ idempotency_key: crypto.randomUUID(), items })
        });
        toast('Physical stock issued from Shop Counter — awaiting wholesaler receipt');
        await renderCurrentPage();
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderAdminReturnsReversals(el) {
  const [shopReturns, damaged, voids] = await Promise.all([
    api('/api/wholesale/shop-returns'),
    api('/api/damaged-stock'),
    api('/api/wholesale/void-requests')
  ]);
  const prodMap = new Map(state.products.map(p => [p.id, p.name]));

  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Return to Main Shop Requests (${shopReturns.filter(r => r.status === 'Pending').length} pending)</span></div>
      ${shopReturns.filter(r => r.status === 'Pending').length === 0 ? '<div class="empty-box">No pending shop return requests.</div>' : shopReturns.filter(r => r.status === 'Pending').map(r => `
        <div class="card mb-2" style="background:#FAFBF9;">
          <div class="flex-between mb-1"><strong>${esc(r.return_no)}</strong> · From: ${esc(r.requester_name)}</div>
          <table><thead><tr><th>Product</th><th>Requested</th><th>Received Qty</th><th>Condition</th></tr></thead><tbody>
          ${(r.items || []).map(i => `
            <tr>
              <td>${esc(i.product_name)}</td>
              <td>${i.requested_qty}</td>
              <td><input type="number" min="0" max="${i.requested_qty}" value="${i.requested_qty}" data-sr-recv="${i.id}" style="width:90px;" /></td>
              <td><select data-sr-cond="${i.id}"><option value="sellable" ${i.condition === 'sellable' ? 'selected' : ''}>Sellable (Shop)</option><option value="damaged" ${i.condition === 'damaged' ? 'selected' : ''}>Damaged (Quarantine)</option></select></td>
            </tr>
          `).join('')}
          </tbody></table>
          <button class="btn btn-primary btn-sm mt-2" data-sr-comp="${r.id}">Confirm Receipt & Complete Return</button>
        </div>
      `).join('')}
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Damaged / Quarantine Stock (${damaged.length})</span></div>
      ${damaged.length === 0 ? '<div class="empty-box">No items in quarantine.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Product</th><th>Qty</th><th>Employee</th><th>Reason</th><th>Decision</th></tr></thead>
          <tbody>
            ${damaged.map(d => `
              <tr>
                <td>${esc(d.incident_date)}</td>
                <td><strong>${esc(prodMap.get(d.product_id) || d.product_id)}</strong></td>
                <td>${d.quantity}</td>
                <td>${esc(d.employee_name)}</td>
                <td>${esc(d.return_reason)}</td>
                <td>
                  ${d.decision === 'Pending' ? `
                    <select data-dmg-sel="${d.id}" style="width:170px;">
                      <option value="Restored to Sellable">Restore to Sellable</option>
                      <option value="Repaired">Repaired (Restore)</option>
                      <option value="Return to Supplier">Return to Supplier</option>
                      <option value="Written Off">Write Off</option>
                    </select>
                    <button class="btn btn-sm btn-primary" data-dmg-dec="${d.id}">Apply</button>
                  ` : `<span class="badge badge-neutral">${esc(d.decision)}</span>`}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">Wholesale Sale Void Requests (${voids.length})</span></div>
      ${voids.length === 0 ? '<div class="empty-box">No sale void requests.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr><th>Receipt</th><th>Requester</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${voids.map(v => `
              <tr>
                <td><strong>${esc(v.receipt_no)}</strong></td>
                <td>${esc(v.requester_name)}</td>
                <td>${esc(v.reason)}</td>
                <td><span class="badge ${v.status === 'Approved' ? 'badge-success' : v.status === 'Rejected' ? 'badge-danger' : 'badge-warning'}">${esc(v.status)}</span></td>
                <td>
                  ${v.status === 'Pending' ? `
                    <button class="btn btn-sm btn-danger" data-vd-app="${v.id}">Approve Void</button>
                    <button class="btn btn-sm" data-vd-rej="${v.id}">Reject</button>
                  ` : esc(v.reviewed_by || '-')}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;

  el.querySelectorAll('[data-sr-comp]').forEach(btn => btn.onclick = async () => {
    const id = btn.dataset.srComp;
    const sr = shopReturns.find(x => x.id === id);
    const items = (sr?.items || []).map(i => ({
      item_id: i.id,
      received_qty: parseInt(document.querySelector(`[data-sr-recv="${i.id}"]`).value, 10) || 0,
      condition: document.querySelector(`[data-sr-cond="${i.id}"]`).value
    }));
    try {
      await api(`/api/wholesale/shop-returns/${id}/complete`, { method: 'POST', body: JSON.stringify({ idempotency_key: crypto.randomUUID(), items }) });
      toast('Shop return completed'); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });

  el.querySelectorAll('[data-dmg-dec]').forEach(btn => btn.onclick = async () => {
    const id = btn.dataset.dmgDec;
    const decision = document.querySelector(`[data-dmg-sel="${id}"]`).value;
    try {
      await api(`/api/damaged-stock/${id}/decide`, { method: 'POST', body: JSON.stringify({ idempotency_key: crypto.randomUUID(), decision }) });
      toast(`Quarantine stock marked: ${decision}`); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });

  el.querySelectorAll('[data-vd-app], [data-vd-rej]').forEach(btn => btn.onclick = async () => {
    const id = btn.dataset.vdApp || btn.dataset.vdRej;
    const decision = btn.dataset.vdApp ? 'Approved' : 'Rejected';
    try {
      await api(`/api/wholesale/void-requests/${id}/decide`, { method: 'POST', body: JSON.stringify({ idempotency_key: crypto.randomUUID(), decision }) });
      toast(`Void request ${decision}`); await renderCurrentPage();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function renderAdminWsReconciliation(el) {
  const rows = await api('/api/wholesale/reconciliation');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Wholesale Worker Financial & Stock Reconciliation</span></div>
      ${rows.length === 0 ? '<div class="empty-box">No wholesale vehicles registered yet.</div>' : `
        <div class="table-wrap"><table>
          <thead><tr>
            <th>Vehicle / Salesman</th><th>Issued Units</th><th>Sales</th><th>Cust Returns</th>
            <th>Shop Returns</th><th>Damaged</th><th>Remaining</th><th>Open Orders</th>
            <th>Collected</th><th>Cust Balance</th><th>Comm Due</th>
          </tr></thead>
          <tbody>
            ${rows.map(r => `
              <tr>
                <td><strong>${esc(r.vehicle_name)}</strong><div class="text-muted" style="font-size:11.5px;">${esc(r.salesman_name)}</div></td>
                <td>${r.issued_units}</td>
                <td>${r.completed_sales_count} (${kes(r.completed_sales_total)})</td>
                <td>${r.customer_returns_units}</td>
                <td>${r.shop_returns_completed}</td>
                <td>${r.damaged_units}</td>
                <td><strong>${r.remaining_vehicle_units}</strong></td>
                <td>${r.outstanding_orders_count}</td>
                <td class="text-success"><strong>${kes(r.payments_collected)}</strong></td>
                <td class="text-danger">${kes(r.outstanding_customer_balances)}</td>
                <td><strong>${kes(r.commission_due)}</strong></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `}
    </div>
  `;
}

// ============================================================================
// AUTHENTICATION UI & SESSION BOOTSTRAP
// ============================================================================
function showAuthShell(mode = 'login', recoveryToken = '') {
  if (state.stopRealtime) {
    state.stopRealtime();
    state.stopRealtime = null;
  }
  document.getElementById('app').classList.add('hidden');
  document.getElementById('auth-shell').classList.remove('hidden');
  renderAuthForm(mode, recoveryToken);
}

function showAppShell() {
  document.getElementById('auth-shell').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  if (state.stopRealtime) state.stopRealtime();
  state.stopRealtime = startRealtimeMessages({
    url: state.realtime?.url,
    anonKey: state.realtime?.anonKey,
    accessToken: state.accessToken,
    onEvent: async (ev) => {
      if (!state.user) return;
      try {
        const res = await api('/api/messages/unread-count');
        const prev = state.unreadMessages;
        state.unreadMessages = Number(res.unread || 0);
        if (state.unreadMessages !== prev) {
          renderSidebar();
          if (state.unreadMessages > prev && state.page !== 'messages') {
            toast('New message received in Amani Messages', 'warning');
          }
        }
        if (state.page === 'messages' && ev.type === 'postgres_changes') {
          await renderMessagesPage(document.getElementById('page-content'));
        }
      } catch { /* silent */ }
    }
  });
}

function renderAuthForm(mode = 'login', recoveryToken = '', message = '', isError = false) {
  const panel = document.getElementById('auth-form-panel');
  const alertHtml = message
    ? `<div class="${isError ? 'auth-error' : 'auth-info'}">${esc(message)}</div>`
    : '';

  if (mode === 'bootstrap') {
    panel.innerHTML = `
      <h2 class="auth-heading">Initial Administrator Setup</h2>
      <p class="auth-subheading">Create the primary administrator account for Amani MotoSpares. This setup runs once.</p>
      ${alertHtml}
      <form id="auth-bootstrap-form">
        <div class="form-row"><label>Full Name</label><input id="bs-name" required placeholder="e.g. Amani Director" /></div>
        <div class="form-row"><label>Work Email</label><input type="email" id="bs-email" required placeholder="admin@amanimotospares.co.ke" /></div>
        <div class="form-row">
          <label>Password (min 6 characters)</label>
          <div class="pw-input-wrap">
            <input type="password" id="bs-pw" required minlength="6" placeholder="Create strong password" />
            <button type="button" class="pw-toggle-btn" data-toggle-pw="bs-pw"><i data-lucide="eye"></i></button>
          </div>
        </div>
        <button type="submit" class="btn btn-primary w-100 mt-2" id="bs-submit">Create Administrator Account</button>
      </form>
    `;
    bindPwToggles(panel);
    document.getElementById('auth-bootstrap-form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('bs-submit');
      btn.disabled = true; btn.textContent = 'Creating account...';
      try {
        const res = await api('/api/auth/bootstrap-admin', {
          method: 'POST',
          body: JSON.stringify({
            full_name: document.getElementById('bs-name').value,
            email: document.getElementById('bs-email').value,
            password: document.getElementById('bs-pw').value
          })
        });
        await onAuthenticated(res);
      } catch (err) {
        renderAuthForm('bootstrap', '', err.message, true);
      }
    };
    refreshIcons();
    return;
  }

  if (mode === 'forgot') {
    panel.innerHTML = `
      <h2 class="auth-heading">Reset Password</h2>
      <p class="auth-subheading">Enter your staff email address to receive a password reset link.</p>
      ${alertHtml}
      <form id="auth-forgot-form">
        <div class="form-row"><label>Email Address</label><input type="email" id="fp-email" required placeholder="you@amanimotospares.co.ke" /></div>
        <button type="submit" class="btn btn-primary w-100 mt-1" id="fp-submit">Send Reset Link</button>
      </form>
      <div class="mt-2" style="text-align:center;">
        <button type="button" class="auth-link-btn" id="back-to-login">Back to sign in</button>
      </div>
    `;
    document.getElementById('back-to-login').onclick = () => renderAuthForm('login');
    document.getElementById('auth-forgot-form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('fp-submit');
      btn.disabled = true; btn.textContent = 'Sending...';
      try {
        const res = await api('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: document.getElementById('fp-email').value })
        });
        renderAuthForm('login', '', res.message || 'Check your email for reset instructions.', false);
      } catch (err) {
        renderAuthForm('forgot', '', err.message, true);
      }
    };
    refreshIcons();
    return;
  }

  if (mode === 'recovery') {
    panel.innerHTML = `
      <h2 class="auth-heading">Set New Password</h2>
      <p class="auth-subheading">Enter a new password for your Amani MotoSpares account.</p>
      ${alertHtml}
      <form id="auth-rec-form">
        <div class="form-row">
          <label>New Password</label>
          <div class="pw-input-wrap">
            <input type="password" id="rec-pw" required minlength="6" placeholder="Min 6 characters" />
            <button type="button" class="pw-toggle-btn" data-toggle-pw="rec-pw"><i data-lucide="eye"></i></button>
          </div>
        </div>
        <button type="submit" class="btn btn-primary w-100 mt-1" id="rec-submit">Update Password</button>
      </form>
    `;
    bindPwToggles(panel);
    document.getElementById('auth-rec-form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('rec-submit');
      btn.disabled = true; btn.textContent = 'Updating...';
      try {
        await api('/api/auth/update-password', {
          method: 'POST',
          body: JSON.stringify({ access_token: recoveryToken, password: document.getElementById('rec-pw').value })
        });
        window.location.hash = '';
        renderAuthForm('login', '', 'Password updated! Please sign in with your new password.', false);
      } catch (err) {
        renderAuthForm('recovery', recoveryToken, err.message, true);
      }
    };
    refreshIcons();
    return;
  }

  panel.innerHTML = `
    <h2 class="auth-heading">Staff Sign In</h2>
    <p class="auth-subheading">Access your Amani MotoSpares workspace</p>
    ${alertHtml}
    <form id="auth-login-form">
      <div class="form-row">
        <label>Email Address</label>
        <input type="email" id="login-email" required autocomplete="email" placeholder="name@amanimotospares.co.ke" />
      </div>
      <div class="form-row">
        <label>Password</label>
        <div class="pw-input-wrap">
          <input type="password" id="login-pw" required autocomplete="current-password" placeholder="Enter your password" />
          <button type="button" class="pw-toggle-btn" data-toggle-pw="login-pw" aria-label="Toggle password visibility"><i data-lucide="eye"></i></button>
        </div>
      </div>
      <div class="auth-options-row">
        <label class="auth-checkbox"><input type="checkbox" id="login-remember" checked /> Remember session</label>
        <button type="button" class="auth-link-btn" id="forgot-pw-btn">Forgot password?</button>
      </div>
      <button type="submit" class="btn btn-primary w-100" id="login-submit">Sign In</button>
    </form>
  `;
  bindPwToggles(panel);
  document.getElementById('forgot-pw-btn').onclick = () => renderAuthForm('forgot');
  document.getElementById('auth-login-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById('login-submit');
    btn.disabled = true; btn.textContent = 'Signing in...';
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: document.getElementById('login-email').value,
          password: document.getElementById('login-pw').value,
          remember: document.getElementById('login-remember').checked
        })
      });
      await onAuthenticated(res);
    } catch (err) {
      renderAuthForm('login', '', err.message, true);
    }
  };
  refreshIcons();
}

function bindPwToggles(container) {
  container.querySelectorAll('[data-toggle-pw]').forEach(btn => {
    btn.onclick = () => {
      const inp = document.getElementById(btn.dataset.togglePw);
      const isPw = inp.type === 'password';
      inp.type = isPw ? 'text' : 'password';
      btn.innerHTML = `<i data-lucide="${isPw ? 'eye-off' : 'eye'}"></i>`;
      refreshIcons();
    };
  });
}

async function onAuthenticated(sessionRes) {
  state.user = sessionRes.user;
  state.accessToken = sessionRes.access_token;
  state.realtime = sessionRes.realtime;
  showAppShell();
  await navigate(getDefaultPageForRole(state.user.role));
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  state.accessToken = null;
  showAuthShell('login');
}

async function checkSession() {
  if (window.location.hash.includes('type=recovery')) {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = hashParams.get('access_token');
    if (token) {
      showAuthShell('recovery', token);
      return;
    }
  }
  try {
    const res = await api('/api/auth/session');
    if (res.authenticated && res.user) {
      await onAuthenticated(res);
    } else if (res.needsBootstrap) {
      showAuthShell('bootstrap');
    } else {
      showAuthShell('login');
    }
  } catch (err) {
    showAuthShell('login');
  }
}

// ============================================================================
// INIT
// ============================================================================
document.getElementById('sidebar-collapse-btn').onclick = () => {
  document.getElementById('app').classList.toggle('sidebar-collapsed');
};
document.getElementById('mobile-menu-btn').onclick = () => {
  document.getElementById('sidebar').classList.add('mobile-open');
  document.getElementById('sidebar-backdrop').classList.add('visible');
};
document.getElementById('sidebar-backdrop').onclick = () => {
  document.getElementById('sidebar').classList.remove('mobile-open');
  document.getElementById('sidebar-backdrop').classList.remove('visible');
};

window.addEventListener('load', refreshIcons);
checkSession();
