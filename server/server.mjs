import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile, SupabaseAdminClient } from './supabase.mjs';
import { DataService } from './data-service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

loadEnvFile(path.join(ROOT_DIR, '.env'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildSessionCookies(accessToken, refreshToken, remember = true) {
  const maxAge = remember ? '; Max-Age=2592000' : '';
  return [
    `amani_at=${encodeURIComponent(accessToken)}; Path=/; HttpOnly; SameSite=Lax${maxAge}`,
    `amani_rt=${encodeURIComponent(refreshToken || '')}; Path=/; HttpOnly; SameSite=Lax${maxAge}`,
    `amani_rem=${remember ? '1' : '0'}; Path=/; HttpOnly; SameSite=Lax${maxAge}`
  ];
}

function clearSessionCookies() {
  return [
    'amani_at=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    'amani_rt=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    'amani_rem=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
  ];
}

function requireRole(actor, allowedRoles) {
  if (!actor) {
    const err = new Error('Authentication required');
    err.status = 401;
    throw err;
  }
  if (!allowedRoles.includes(actor.role)) {
    const err = new Error('You do not have permission to access this resource');
    err.status = 403;
    throw err;
  }
}

export function createAppServer(service) {
  const tokenCache = new Map();
  async function resolveActor(req) {
    const cookies = parseCookies(req);
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : null;
    let accessToken = bearer || cookies.amani_at || null;
    let refreshedCookies = null;

    if (!accessToken && !cookies.amani_rt) {
      return { actor: null, accessToken: null, refreshedCookies: null };
    }

    let authUser = null;
    if (accessToken) {
      const cached = tokenCache.get(accessToken);
      if (cached && cached.expiresAt > Date.now()) {
        authUser = cached.user;
      } else {
        try {
          authUser = await service.db.getUser(accessToken);
          if (authUser?.id) {
            tokenCache.set(accessToken, { user: authUser, expiresAt: Date.now() + 60000 });
          }
        } catch {
          tokenCache.delete(accessToken);
          authUser = null;
        }
      }
    }

    if (!authUser && cookies.amani_rt) {
      try {
        const refreshed = await service.db.refreshSession(cookies.amani_rt);
        if (refreshed?.access_token && refreshed?.user) {
          accessToken = refreshed.access_token;
          authUser = refreshed.user;
          refreshedCookies = buildSessionCookies(
            refreshed.access_token,
            refreshed.refresh_token || cookies.amani_rt,
            cookies.amani_rem !== '0'
          );
        }
      } catch {
        authUser = null;
      }
    }

    if (!authUser?.id) {
      return { actor: null, accessToken: null, refreshedCookies: null };
    }

    const profile = await service.getStaffProfileById(authUser.id);
    if (!profile || !profile.is_active) {
      return { actor: null, accessToken: null, refreshedCookies: null, inactive: Boolean(profile && !profile.is_active) };
    }
    return { actor: profile, accessToken, refreshedCookies };
  }

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    // API Routes
    if (pathname.startsWith('/api/')) {
      try {
        if (req.method === 'GET' && pathname === '/api/health') {
          await service.getShopLocation();
          return sendJson(res, 200, { ok: true, database: 'supabase' });
        }

        // ---- Public Auth Routes ----
        if (req.method === 'GET' && pathname === '/api/auth/session') {
          const { actor, accessToken, refreshedCookies, inactive } = await resolveActor(req);
          const extra = refreshedCookies ? { 'Set-Cookie': refreshedCookies } : {};
          if (!actor) {
            const count = await service.countStaffProfiles();
            return sendJson(res, 200, {
              authenticated: false,
              needsBootstrap: count === 0,
              inactive: Boolean(inactive)
            }, extra);
          }
          return sendJson(res, 200, {
            authenticated: true,
            user: actor,
            access_token: accessToken,
            realtime: {
              url: service.db.baseUrl,
              anonKey: service.db.anonKey || ''
            }
          }, extra);
        }

        if (req.method === 'POST' && pathname === '/api/auth/login') {
          const { email, password, remember = true } = await readBody(req);
          if (!email?.trim() || !password) {
            return sendJson(res, 400, { error: 'Email and password are required' });
          }
          const session = await service.db.signInWithPassword(email.trim().toLowerCase(), password);
          const userId = session?.user?.id;
          if (!userId || !session?.access_token) {
            return sendJson(res, 401, { error: 'Invalid email or password' });
          }
          const profile = await service.getStaffProfileById(userId);
          if (!profile) {
            return sendJson(res, 403, { error: 'Account is not registered in Amani MotoSpares staff directory' });
          }
          if (!profile.is_active) {
            return sendJson(res, 403, { error: 'This staff account has been deactivated. Contact an administrator.' });
          }
          await service.db.insert('audit_records', {
            entity_type: 'auth',
            entity_id: profile.id,
            action: 'login',
            actor: profile.full_name,
            details: { role: profile.role }
          });
          return sendJson(res, 200, {
            authenticated: true,
            user: profile,
            access_token: session.access_token,
            realtime: {
              url: service.db.baseUrl,
              anonKey: service.db.anonKey || ''
            }
          }, { 'Set-Cookie': buildSessionCookies(session.access_token, session.refresh_token, Boolean(remember)) });
        }

        if (req.method === 'POST' && pathname === '/api/auth/logout') {
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookies() });
        }

        if (req.method === 'POST' && pathname === '/api/auth/forgot-password') {
          const { email } = await readBody(req);
          if (!email?.trim()) return sendJson(res, 400, { error: 'Email is required' });
          const origin = `http://${req.headers.host || '127.0.0.1:3000'}`;
          await service.db.recoverPassword(email.trim().toLowerCase(), origin);
          return sendJson(res, 200, { ok: true, message: 'Password reset instructions have been sent if the email exists.' });
        }

        if (req.method === 'POST' && pathname === '/api/auth/update-password') {
          const { access_token, password } = await readBody(req);
          if (!access_token || !password || password.length < 6) {
            return sendJson(res, 400, { error: 'Valid recovery token and password (min 6 characters) are required' });
          }
          await service.db.updatePassword(access_token, password);
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && pathname === '/api/auth/bootstrap-admin') {
          const body = await readBody(req);
          const profile = await service.bootstrapFirstAdmin(body);
          const session = await service.db.signInWithPassword(profile.email, body.password);
          return sendJson(res, 201, {
            authenticated: true,
            user: profile,
            access_token: session.access_token,
            realtime: {
              url: service.db.baseUrl,
              anonKey: service.db.anonKey || ''
            }
          }, { 'Set-Cookie': buildSessionCookies(session.access_token, session.refresh_token, true) });
        }

        // ---- Authenticated Routes ----
        const { actor, refreshedCookies } = await resolveActor(req);
        if (!actor) {
          return sendJson(res, 401, { error: 'Authentication required' });
        }
        if (refreshedCookies) {
          res.setHeader('Set-Cookie', refreshedCookies);
        }

        if (req.method === 'GET' && pathname === '/api/bootstrap') {
          return sendJson(res, 200, await service.getBootstrap(actor));
        }

        if (req.method === 'GET' && pathname === '/api/reports') {
          requireRole(actor, ['administrator', 'wholesale_staff', 'inventory_manager']);
          const from = reqUrl.searchParams.get('from');
          const to = reqUrl.searchParams.get('to');
          return sendJson(res, 200, await service.getReports({ from, to }, actor));
        }

        // Categories
        if (req.method === 'GET' && pathname === '/api/categories') {
          return sendJson(res, 200, await service.listCategories());
        }
        if (req.method === 'POST' && pathname === '/api/categories') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 201, await service.createCategory(await readBody(req)));
        }
        if (req.method === 'DELETE' && pathname.startsWith('/api/categories/')) {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.deleteCategory(pathname.split('/').pop()));
        }

        // Products
        if (req.method === 'GET' && pathname === '/api/products') {
          return sendJson(res, 200, await service.listProducts());
        }
        if (req.method === 'POST' && pathname === '/api/products') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 201, await service.createProduct(await readBody(req)));
        }
        if (req.method === 'POST' && pathname === '/api/products/bulk') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          const { csv } = await readBody(req);
          return sendJson(res, 200, await service.bulkImportProducts(csv));
        }
        if (req.method === 'PATCH' && pathname.startsWith('/api/products/')) {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.updateProduct(pathname.split('/').pop(), await readBody(req)));
        }

        // Locations & Inventory
        if (req.method === 'GET' && pathname === '/api/locations') {
          return sendJson(res, 200, await service.listLocations(actor));
        }
        if (req.method === 'POST' && pathname === '/api/locations') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 201, await service.createVehicleLocation(await readBody(req)));
        }
        if (req.method === 'PATCH' && pathname.startsWith('/api/locations/')) {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.updateVehicleLocation(pathname.split('/').pop(), await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/inventory/balances') {
          return sendJson(res, 200, await service.listBalances(actor));
        }
        if (req.method === 'GET' && pathname === '/api/inventory/movements') {
          requireRole(actor, ['administrator', 'inventory_manager', 'wholesale_staff']);
          return sendJson(res, 200, await service.listMovements(200, actor));
        }
        if (req.method === 'POST' && pathname === '/api/inventory/adjust') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.adjustStock(await readBody(req)));
        }
        if (req.method === 'POST' && pathname === '/api/inventory/transfer') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.transferStock(await readBody(req), actor));
        }

        // POS
        if (req.method === 'GET' && pathname === '/api/pos/sales') {
          requireRole(actor, ['administrator', 'retail_cashier']);
          return sendJson(res, 200, await service.listRetailSales());
        }
        if (req.method === 'POST' && pathname === '/api/pos/sales') {
          requireRole(actor, ['administrator', 'retail_cashier']);
          const body = await readBody(req);
          body.operator_label = body.operator_label || actor.full_name;
          return sendJson(res, 201, await service.createRetailSale(body));
        }

        // Wholesale
        if (req.method === 'GET' && pathname === '/api/wholesale/sales') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listWholesaleSales(200, actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/sales') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 201, await service.createWholesaleSale(await readBody(req), actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/load') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.loadVehicleStock(await readBody(req)));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/unload') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.unloadVehicleStock(await readBody(req)));
        }
        if (req.method === 'PATCH' && pathname === '/api/wholesale/vehicle-price') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.updateVehicleItemPrice(await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/wholesale/settlements') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listSettlements(actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/settlements') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 201, await service.recordSettlement(await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/wholesale/commissions') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 200, await service.listCommissions(actor));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/commissions/') && pathname.endsWith('/pay')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.payCommission(id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/commissions/') && pathname.endsWith('/deduct-debt')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.deductCommissionDebt(id, await readBody(req)));
        }

        // Returns (POS & Wholesale)
        if (req.method === 'GET' && pathname === '/api/returns') {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          const channel = reqUrl.searchParams.get('channel');
          return sendJson(res, 200, await service.listReturns(channel));
        }
        if (req.method === 'POST' && pathname === '/api/returns') {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          return sendJson(res, 201, await service.submitReturn(await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/returns/') && pathname.endsWith('/decide')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[3];
          const { decision } = await readBody(req);
          return sendJson(res, 200, await service.decideReturn(id, decision));
        }

        // Customers
        if (req.method === 'GET' && pathname === '/api/customers') {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          return sendJson(res, 200, await service.listCustomers());
        }
        if (req.method === 'POST' && pathname === '/api/customers') {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          return sendJson(res, 201, await service.createCustomer(await readBody(req)));
        }
        if (req.method === 'PATCH' && pathname.startsWith('/api/customers/')) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.updateCustomer(pathname.split('/').pop(), await readBody(req)));
        }
        if (req.method === 'GET' && pathname.startsWith('/api/customers/') && pathname.endsWith('/ledger')) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          const id = pathname.split('/')[3];
          return sendJson(res, 200, await service.getCustomerLedger(id));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/customers/') && pathname.endsWith('/payment')) {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          const id = pathname.split('/')[3];
          return sendJson(res, 200, await service.recordCustomerPayment(id, await readBody(req)));
        }

        // Suppliers & Purchases
        if (req.method === 'GET' && pathname === '/api/suppliers') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.listSuppliers());
        }
        if (req.method === 'POST' && pathname === '/api/suppliers') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 201, await service.createSupplier(await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/suppliers/') && pathname.endsWith('/payment')) {
          requireRole(actor, ['administrator', 'inventory_manager']);
          const id = pathname.split('/')[3];
          return sendJson(res, 200, await service.paySupplier(id, await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/purchases') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 200, await service.listPurchases());
        }
        if (req.method === 'POST' && pathname === '/api/purchases') {
          requireRole(actor, ['administrator', 'inventory_manager']);
          return sendJson(res, 201, await service.receivePurchase(await readBody(req)));
        }

        // Expenses & Cash
        if (req.method === 'GET' && pathname === '/api/expenses') {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          const scope = reqUrl.searchParams.get('scope');
          return sendJson(res, 200, await service.listExpenses(scope));
        }
        if (req.method === 'POST' && pathname === '/api/expenses') {
          requireRole(actor, ['administrator', 'retail_cashier', 'wholesale_staff']);
          return sendJson(res, 201, await service.recordExpense(await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/cash-events') {
          requireRole(actor, ['administrator', 'retail_cashier']);
          return sendJson(res, 200, await service.listCashEvents());
        }
        if (req.method === 'POST' && pathname === '/api/cash-events') {
          requireRole(actor, ['administrator', 'retail_cashier']);
          return sendJson(res, 201, await service.recordCashEvent(await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/cash-balances') {
          requireRole(actor, ['administrator', 'retail_cashier']);
          return sendJson(res, 200, await service.getCashBalances());
        }

        // Staff Management & Audit Logs (Admin only)
        if (req.method === 'GET' && pathname === '/api/staff') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 200, await service.listStaffProfiles(actor));
        }
        if (req.method === 'POST' && pathname === '/api/staff') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 201, await service.createStaffMember(actor, await readBody(req)));
        }
        if (req.method === 'PATCH' && pathname.startsWith('/api/staff/')) {
          requireRole(actor, ['administrator']);
          return sendJson(res, 200, await service.updateStaffMember(actor, pathname.split('/').pop(), await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/audit-logs') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 200, await service.listAuditLogs(actor));
        }

        // Amani Messages (All authenticated staff + admin)
        if (req.method === 'GET' && pathname === '/api/messages/unread-count') {
          return sendJson(res, 200, { unread: await service.getUnreadMessageCount(actor) });
        }
        if (req.method === 'GET' && pathname === '/api/messages/conversations') {
          const filters = {
            category: reqUrl.searchParams.get('category') || '',
            status: reqUrl.searchParams.get('status') || '',
            employee_id: reqUrl.searchParams.get('employee_id') || '',
            search: reqUrl.searchParams.get('search') || ''
          };
          return sendJson(res, 200, await service.listConversations(actor, filters));
        }
        if (req.method === 'POST' && pathname === '/api/messages/conversations') {
          return sendJson(res, 201, await service.createConversation(actor, await readBody(req)));
        }
        if (req.method === 'GET' && pathname.startsWith('/api/messages/conversations/') && pathname.split('/').length === 5) {
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.listMessages(actor, id));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/messages/conversations/') && pathname.endsWith('/messages')) {
          const id = pathname.split('/')[4];
          const { body } = await readBody(req);
          return sendJson(res, 201, await service.sendMessage(actor, id, body));
        }
        if (req.method === 'PATCH' && pathname.startsWith('/api/messages/conversations/') && pathname.endsWith('/status')) {
          const id = pathname.split('/')[4];
          const { status } = await readBody(req);
          return sendJson(res, 200, await service.updateConversationStatus(actor, id, status));
        }

        // ---- Wholesale Stock Control, Orders, Returns, Quarantine & Reconciliation ----
        if (req.method === 'GET' && pathname === '/api/wholesale/shop-stock') {
          requireRole(actor, ['administrator', 'wholesale_staff', 'inventory_manager']);
          return sendJson(res, 200, await service.getShopStockForWholesale());
        }

        // Stock Requests
        if (req.method === 'GET' && pathname === '/api/stock-requests') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listStockRequests(actor));
        }
        if (req.method === 'POST' && pathname === '/api/stock-requests') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 201, await service.createStockRequest(actor, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/stock-requests/') && pathname.endsWith('/review')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[3];
          return sendJson(res, 200, await service.reviewStockRequest(actor, id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/stock-requests/') && pathname.endsWith('/issue')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[3];
          return sendJson(res, 200, await service.issueStockRequest(actor, id, await readBody(req)));
        }

        // Wholesale Customer Orders & Fulfilment & Collections
        if (req.method === 'GET' && pathname === '/api/wholesale/orders') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listWholesaleOrders(actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/orders') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 201, await service.createWholesaleOrder(actor, await readBody(req)));
        }
        if (req.method === 'PATCH' && pathname.startsWith('/api/wholesale/orders/') && pathname.split('/').length === 5) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.updateWholesaleOrder(actor, id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/orders/') && pathname.endsWith('/review')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.reviewWholesaleOrder(actor, id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/orders/') && pathname.endsWith('/issue')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.issueWholesaleOrder(actor, id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/orders/') && pathname.endsWith('/confirm-receipt')) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.confirmOrderReceipt(actor, id));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/orders/') && pathname.endsWith('/collection')) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.recordCustomerCollection(actor, id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/orders/') && pathname.endsWith('/resolve-declines')) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.resolveOrderDeclines(actor, id, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/orders/') && pathname.endsWith('/payment')) {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.recordOrderPayment(actor, id, await readBody(req)));
        }

        // Customer Returns to Vehicle, Shop Returns, Quarantine & Void Requests
        if (req.method === 'GET' && pathname === '/api/wholesale/customer-returns') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listCustomerReturns(actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/customer-returns') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 201, await service.recordCustomerReturn(actor, await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/wholesale/shop-returns') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listShopReturns(actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/shop-returns') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 201, await service.createShopReturn(actor, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/shop-returns/') && pathname.endsWith('/complete')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.completeShopReturn(actor, id, await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/damaged-stock') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 200, await service.listDamagedStock(actor));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/damaged-stock/') && pathname.endsWith('/decide')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[3];
          return sendJson(res, 200, await service.decideDamagedStock(actor, id, await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/wholesale/void-requests') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 200, await service.listVoidRequests(actor));
        }
        if (req.method === 'POST' && pathname === '/api/wholesale/void-requests') {
          requireRole(actor, ['administrator', 'wholesale_staff']);
          return sendJson(res, 201, await service.createVoidRequest(actor, await readBody(req)));
        }
        if (req.method === 'POST' && pathname.startsWith('/api/wholesale/void-requests/') && pathname.endsWith('/decide')) {
          requireRole(actor, ['administrator']);
          const id = pathname.split('/')[4];
          return sendJson(res, 200, await service.decideVoidRequest(actor, id, await readBody(req)));
        }
        if (req.method === 'GET' && pathname === '/api/wholesale/reconciliation') {
          requireRole(actor, ['administrator']);
          return sendJson(res, 200, await service.getWholesaleReconciliation(actor));
        }

        // Settings (Admin only)
        if (req.method === 'PATCH' && pathname === '/api/settings') {
          requireRole(actor, ['administrator']);
          const { key, value } = await readBody(req);
          await service.db.upsert('system_settings', { key, value, updated_at: new Date().toISOString() }, 'key');
          return sendJson(res, 200, { ok: true });
        }

        return sendJson(res, 404, { error: `Unknown endpoint: ${pathname}` });
      } catch (err) {
        if ((err.status || 400) >= 500 || pathname.startsWith('/api/auth/')) {
          console.error(`[API] ${req.method} ${pathname} ->`, err.message);
        }
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    // Static file serving
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexPath).pipe(res);
  });
}

// Start server only when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  if (!url || !key || url.includes('your-project-ref')) {
    console.error('❌ Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
    console.error('   Copy .env.example to .env and add your real Supabase project credentials.');
    process.exit(1);
  }
  const db = new SupabaseAdminClient(url, key, anonKey);
  const service = new DataService(db);
  const server = createAppServer(service);
  const port = parseInt(process.env.PORT || '3000', 10);
  const host = process.env.HOST || '127.0.0.1';
  server.listen(port, host, () => {
    console.log(`✅ Amani MotoSpares Platform running at http://${host}:${port}`);
    console.log('🔒 Supabase service-role credentials are isolated server-side.');
  });
}
