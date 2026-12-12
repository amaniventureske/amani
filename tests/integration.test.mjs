import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DataService, round2, costInclTax } from '../server/data-service.mjs';
import { createAppServer } from '../server/server.mjs';

/**
 * In-memory PostgreSQL/Supabase RPC simulator for offline verification of
 * server routes, DataService logic, idempotency, concurrency, and accounting math.
 * (Live Supabase PostgreSQL execution requires the user's .env credentials.)
 */
class MemorySupabaseAdapter {
  constructor() {
    this.tables = {
      categories: [],
      products: [],
      inventory_locations: [
        { id: crypto.randomUUID(), name: 'Shop Counter', location_type: 'shop', salesman_name: '', phone: '', status: 'active', is_default_shop: true },
        { id: crypto.randomUUID(), name: 'Damaged / Quarantine', location_type: 'quarantine', salesman_name: '', phone: '', status: 'active', is_default_shop: false }
      ],
      inventory_balances: [],
      inventory_movements: [],
      customers: [],
      suppliers: [],
      purchases: [],
      purchase_items: [],
      retail_sales: [],
      wholesale_sales: [],
      sale_items: [],
      payments: [],
      returns: [],
      settlements: [],
      commissions: [],
      expenses: [],
      customer_ledgers: [],
      cash_events: [],
      audit_records: [],
      staff_profiles: [],
      staff_conversations: [],
      staff_messages: [],
      stock_requests: [],
      stock_request_items: [],
      wholesale_orders: [],
      wholesale_order_items: [],
      fulfilment_records: [],
      customer_collections: [],
      customer_returns: [],
      shop_returns: [],
      shop_return_items: [],
      damaged_stock: [],
      sale_void_requests: [],
      system_settings: [
        { key: 'business', value: { name: 'Amani MotoSpares', legal_name: 'AMANI VENTURES', vat_rate: 0.16, commission_rate: 0.30 } },
        { key: 'receipt_counters', value: { retail: 1000, wholesale: 1000, settlement: 100 } },
        { key: 'wholesale_control_counters', value: { stock_request: 100, order: 100, shop_return: 100 } }
      ]
    };
    this.authUsers = new Map();
    this.tokens = new Map();
  }

  async adminCreateUser({ email, password, full_name = '' }) {
    for (const u of this.authUsers.values()) {
      if (u.email === email) throw new Error('User already registered');
    }
    const id = crypto.randomUUID();
    const user = { id, email, password, user_metadata: { full_name } };
    this.authUsers.set(id, user);
    return user;
  }

  async adminUpdateUser(userId, payload) {
    const u = this.authUsers.get(userId);
    if (!u) throw new Error('User not found');
    if (payload.password) u.password = payload.password;
    return u;
  }

  async signInWithPassword(email, password) {
    const user = [...this.authUsers.values()].find(u => u.email === email && u.password === password);
    if (!user) {
      const err = new Error('Invalid login credentials');
      err.status = 400;
      throw err;
    }
    const token = `tok_${crypto.randomUUID()}`;
    const refresh = `rt_${crypto.randomUUID()}`;
    this.tokens.set(token, user.id);
    return { access_token: token, refresh_token: refresh, user: { id: user.id, email: user.email } };
  }

  async getUser(accessToken) {
    const uid = this.tokens.get(accessToken);
    if (!uid) throw new Error('Invalid token');
    const u = this.authUsers.get(uid);
    return { id: u.id, email: u.email };
  }

  async refreshSession() { throw new Error('No refresh'); }
  async recoverPassword() { return { ok: true }; }
  async updatePassword() { return { ok: true }; }

  _filter(rows, queryString) {
    if (!queryString || queryString === 'select=*') return [...rows];
    let out = [...rows];
    const parts = queryString.split('&');
    for (const p of parts) {
      if (p.startsWith('order=') || p.startsWith('limit=') || p.startsWith('select=')) continue;
      const eq = p.indexOf('=');
      if (eq === -1) continue;
      const col = p.slice(0, eq);
      const expr = p.slice(eq + 1);
      if (expr.startsWith('eq.')) {
        const raw = expr.slice(3);
        const val = raw === 'true' ? true : raw === 'false' ? false : raw;
        out = out.filter(r => String(r[col]) === String(val));
      }
    }
    for (const p of parts) {
      if (p.startsWith('limit=')) {
        out = out.slice(0, parseInt(p.slice(6), 10));
      }
    }
    return out;
  }

  async select(table, queryString = 'select=*') {
    return this._filter(this.tables[table] || [], queryString).map(r => structuredClone(r));
  }

  async insert(table, payload) {
    const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...structuredClone(payload) };
    if (table === 'products' && row.is_active === undefined) row.is_active = true;
    if (table === 'damaged_stock' && row.decision === undefined) row.decision = 'Pending';
    this.tables[table].push(row);
    return [structuredClone(row)];
  }

  async update(table, matchQuery, payload) {
    const matched = this._filter(this.tables[table], matchQuery);
    const ids = new Set(matched.map(m => m.id || m.key));
    const updated = [];
    for (const row of this.tables[table]) {
      if (ids.has(row.id || row.key)) {
        Object.assign(row, structuredClone(payload));
        updated.push(structuredClone(row));
      }
    }
    return updated;
  }

  async upsert(table, payload, onConflict = '') {
    const cols = onConflict ? onConflict.split(',') : [];
    const existing = cols.length
      ? this.tables[table].find(r => cols.every(c => String(r[c]) === String(payload[c])))
      : null;
    if (existing) {
      Object.assign(existing, structuredClone(payload));
      return [structuredClone(existing)];
    }
    return this.insert(table, payload);
  }

  async remove(table, matchQuery) {
    const matched = this._filter(this.tables[table], matchQuery);
    const ids = new Set(matched.map(m => m.id));
    this.tables[table] = this.tables[table].filter(r => !ids.has(r.id));
    return matched;
  }

  _nextReceipt(counterKey, prefix) {
    const row = this.tables.system_settings.find(s => s.key === 'receipt_counters');
    row.value[counterKey] = (row.value[counterKey] || 1000) + 1;
    return `${prefix}${row.value[counterKey]}`;
  }

  async rpc(fnName, p = {}) {
    const shop = this.tables.inventory_locations.find(l => l.is_default_shop);
    const today = new Date().toISOString().split('T')[0];

    if (fnName === 'rpc_receive_purchase') {
      const existing = this.tables.purchases.find(x => x.idempotency_key === p.p_idempotency_key);
      if (existing) return { duplicate: true, purchase: existing };
      const sup = this.tables.suppliers.find(s => s.id === p.p_supplier_id);
      if (!sup) throw new Error('Supplier not found');
      let totalEx = 0, totalIncl = 0;
      for (const it of p.p_items) {
        totalEx += it.unit_cost_ex_tax * it.quantity;
        totalIncl += costInclTax(it.unit_cost_ex_tax) * it.quantity;
      }
      const vat = round2(totalIncl - totalEx);
      const bal = Math.max(0, round2(totalIncl - (p.p_amount_paid || 0)));
      const [purchase] = await this.insert('purchases', {
        supplier_id: sup.id, location_id: shop.id, receipt_no: p.p_receipt_no || '',
        total_ex_tax: round2(totalEx), vat_amount: vat, total_incl_tax: round2(totalIncl),
        amount_paid: round2(p.p_amount_paid || 0), balance_owed: bal,
        status: bal === 0 ? 'paid' : 'partial', purchase_date: today, idempotency_key: p.p_idempotency_key
      });
      for (const it of p.p_items) {
        const prod = this.tables.products.find(x => x.id === it.product_id);
        prod.cost_ex_tax = round2(it.unit_cost_ex_tax);
        const cur = this.tables.inventory_balances.find(b => b.product_id === prod.id && b.location_id === shop.id);
        if (cur) cur.quantity += it.quantity;
        else await this.insert('inventory_balances', { product_id: prod.id, location_id: shop.id, quantity: it.quantity, vehicle_selling_price: null });
        await this.insert('inventory_movements', {
          product_id: prod.id, from_location_id: null, to_location_id: shop.id,
          movement_type: 'purchase_receive', quantity: it.quantity, unit_cost: costInclTax(it.unit_cost_ex_tax),
          reference_type: 'purchase', reference_id: purchase.id, reason: `Received from ${sup.name}`
        });
      }
      sup.balance_owed = round2(Number(sup.balance_owed) + bal);
      return { duplicate: false, purchase };
    }

    if (fnName === 'rpc_create_retail_sale') {
      const existing = this.tables.retail_sales.find(x => x.idempotency_key === p.p_idempotency_key);
      if (existing) return { duplicate: true, sale: existing };
      let total = 0;
      for (const it of p.p_items) {
        const bal = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === shop.id);
        if (!bal || bal.quantity < it.quantity) throw new Error('Insufficient shop stock');
        total += it.unit_price * it.quantity;
      }
      total = round2(total);
      const receipt = this._nextReceipt('retail', 'RCP-');
      const [sale] = await this.insert('retail_sales', {
        receipt_no: receipt, location_id: shop.id, customer_id: p.p_customer_id,
        customer_name: p.p_customer_name || 'Walk-in', price_mode: p.p_price_mode,
        total, total_paid: round2(p.p_cash_amount + p.p_mobile_amount),
        cash_amount: round2(p.p_cash_amount), mobile_amount: round2(p.p_mobile_amount),
        credit_amount: round2(p.p_credit_amount), returned_amount: 0, net_total: total,
        status: p.p_credit_amount > 0 ? 'partial' : 'complete', sale_date: today, idempotency_key: p.p_idempotency_key
      });
      for (const it of p.p_items) {
        const prod = this.tables.products.find(x => x.id === it.product_id);
        const bal = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === shop.id);
        bal.quantity -= it.quantity;
        await this.insert('sale_items', {
          sale_channel: 'retail', retail_sale_id: sale.id, wholesale_sale_id: null,
          product_id: prod.id, product_name: prod.name, product_code: prod.code,
          quantity: it.quantity, unit_price: it.unit_price, unit_cost: costInclTax(prod.cost_ex_tax),
          line_total: round2(it.unit_price * it.quantity), returned_qty: 0
        });
        await this.insert('inventory_movements', {
          product_id: prod.id, from_location_id: shop.id, to_location_id: null,
          movement_type: 'retail_sale', quantity: it.quantity, unit_cost: costInclTax(prod.cost_ex_tax),
          reference_type: 'retail_sale', reference_id: sale.id, reason: `POS Sale ${receipt}`
        });
      }
      if (p.p_cash_amount > 0) await this.insert('cash_events', { scope: 'shop', location_id: shop.id, account: 'cash', direction: 'in', event_type: 'retail_sale', amount: p.p_cash_amount, event_date: today });
      if (p.p_mobile_amount > 0) await this.insert('cash_events', { scope: 'shop', location_id: shop.id, account: 'mobile_money', direction: 'in', event_type: 'retail_sale', amount: p.p_mobile_amount, event_date: today });
      if (p.p_credit_amount > 0 && p.p_customer_id) {
        const cust = this.tables.customers.find(c => c.id === p.p_customer_id);
        cust.credit_balance = round2(Number(cust.credit_balance) + p.p_credit_amount);
      }
      return { duplicate: false, sale };
    }

    if (fnName === 'rpc_load_vehicle_stock') {
      if (this.tables.inventory_movements.some(m => m.idempotency_key === p.p_idempotency_key)) return { duplicate: true };
      for (const it of p.p_items) {
        const sb = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === shop.id);
        if (!sb || sb.quantity < it.quantity) throw new Error('Insufficient shop stock');
        sb.quantity -= it.quantity;
        const vb = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === p.p_vehicle_location_id);
        if (vb) { vb.quantity += it.quantity; vb.vehicle_selling_price = it.selling_price ?? vb.vehicle_selling_price; }
        else await this.insert('inventory_balances', { product_id: it.product_id, location_id: p.p_vehicle_location_id, quantity: it.quantity, vehicle_selling_price: it.selling_price });
        await this.insert('inventory_movements', {
          product_id: it.product_id, from_location_id: shop.id, to_location_id: p.p_vehicle_location_id,
          movement_type: 'vehicle_load', quantity: it.quantity, unit_cost: 0,
          reference_type: 'vehicle_load', reference_id: p.p_vehicle_location_id, reason: 'Loaded onto vehicle', idempotency_key: p.p_idempotency_key
        });
      }
      return { duplicate: false };
    }

    if (fnName === 'rpc_create_wholesale_sale') {
      const existing = this.tables.wholesale_sales.find(x => x.idempotency_key === p.p_idempotency_key);
      if (existing) return { duplicate: true, sale: existing };
      const veh = this.tables.inventory_locations.find(l => l.id === p.p_vehicle_location_id);
      let total = 0, cost = 0;
      for (const it of p.p_items) {
        const vb = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === veh.id);
        if (!vb || vb.quantity < it.quantity) throw new Error('Insufficient vehicle stock');
        const prod = this.tables.products.find(x => x.id === it.product_id);
        total += it.unit_price * it.quantity;
        cost += costInclTax(prod.cost_ex_tax) * it.quantity;
      }
      total = round2(total); cost = round2(cost);
      const profit = round2(total - cost);
      const commission = profit > 0 ? round2(profit * 0.30) : 0;
      const receipt = this._nextReceipt('wholesale', 'WSL-');
      const [sale] = await this.insert('wholesale_sales', {
        receipt_no: receipt, location_id: veh.id, salesman_name: veh.salesman_name,
        customer_id: p.p_customer_id, customer_name: p.p_customer_name || 'Walk-in',
        total, cost, profit, commission,
        cash_amount: round2(p.p_cash_amount), mobile_amount: round2(p.p_mobile_amount), credit_amount: round2(p.p_credit_amount),
        settled: false, status: 'complete', sale_date: today, idempotency_key: p.p_idempotency_key
      });
      for (const it of p.p_items) {
        const prod = this.tables.products.find(x => x.id === it.product_id);
        const vb = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === veh.id);
        vb.quantity -= it.quantity;
        await this.insert('sale_items', {
          sale_channel: 'wholesale', retail_sale_id: null, wholesale_sale_id: sale.id,
          product_id: prod.id, product_name: prod.name, product_code: prod.code,
          quantity: it.quantity, unit_price: it.unit_price, unit_cost: costInclTax(prod.cost_ex_tax),
          line_total: round2(it.unit_price * it.quantity), returned_qty: 0
        });
        await this.insert('inventory_movements', {
          product_id: prod.id, from_location_id: veh.id, to_location_id: null,
          movement_type: 'wholesale_sale', quantity: it.quantity, unit_cost: costInclTax(prod.cost_ex_tax),
          reference_type: 'wholesale_sale', reference_id: sale.id, reason: `Wholesale ${receipt}`
        });
      }
      let comm = this.tables.commissions.find(c => c.salesman_name === veh.salesman_name);
      if (comm) {
        comm.total_sales = round2(comm.total_sales + total);
        comm.earned_commission = round2(comm.earned_commission + commission);
        comm.balance_due = round2(comm.balance_due + commission);
      } else {
        await this.insert('commissions', {
          salesman_name: veh.salesman_name, location_id: veh.id,
          total_sales: total, earned_commission: commission, expense_deduction: 0,
          payments_made: 0, debt_owed: 0, debt_paid: 0, balance_due: commission
        });
      }
      return { duplicate: false, sale };
    }

    if (fnName === 'rpc_decide_return') {
      const ret = this.tables.returns.find(r => r.id === p.p_return_id);
      if (ret.status !== 'pending') return { already_decided: true, return: ret };
      if (p.p_decision === 'rejected') { ret.status = 'rejected'; return { already_decided: false, return: ret }; }
      const item = this.tables.sale_items.find(i => i.id === ret.sale_item_id);
      item.returned_qty += ret.quantity;
      const sb = this.tables.inventory_balances.find(b => b.product_id === ret.product_id && b.location_id === shop.id);
      sb.quantity += ret.quantity;
      const refund = round2(ret.unit_price * ret.quantity);
      if (ret.channel === 'retail') {
        const rs = this.tables.retail_sales.find(s => s.id === ret.retail_sale_id);
        rs.returned_amount = round2(rs.returned_amount + refund);
        rs.net_total = Math.max(0, round2(rs.total - rs.returned_amount));
        await this.insert('cash_events', { scope: 'shop', location_id: shop.id, account: 'cash', direction: 'out', event_type: 'return_refund', amount: refund, event_date: today });
      }
      ret.status = 'approved';
      ret.refund_amount = refund;
      return { already_decided: false, return: ret };
    }

    if (fnName === 'rpc_record_settlement') {
      const veh = this.tables.inventory_locations.find(l => l.id === p.p_vehicle_location_id);
      const unsettled = this.tables.wholesale_sales.filter(s => s.location_id === veh.id && !s.settled);
      const exps = this.tables.expenses.filter(e => e.scope === 'wholesale_trip' && e.location_id === veh.id && !e.settled);
      const rev = unsettled.reduce((s, x) => s + x.total, 0);
      const cost = unsettled.reduce((s, x) => s + x.cost, 0);
      const cash = unsettled.reduce((s, x) => s + x.cash_amount, 0);
      const exp = exps.reduce((s, x) => s + x.amount, 0);
      const commAdj = round2(exp * 0.30);
      const expCash = round2(cash - exp);
      const shortfall = Math.max(0, round2(expCash - p.p_amount_received));
      const [sett] = await this.insert('settlements', {
        receipt_no: this._nextReceipt('settlement', 'STL-'), location_id: veh.id, salesman_name: veh.salesman_name,
        revenue: rev, cost, gross_profit: round2(rev - cost), cash_collected: cash, mobile_collected: 0, credit_given: 0,
        expenses_total: exp, net_profit: round2(rev - cost - exp), commission_adjustment: commAdj,
        expected_cash: expCash, amount_received: p.p_amount_received, shortfall
      });
      unsettled.forEach(s => { s.settled = true; s.settlement_id = sett.id; });
      exps.forEach(e => { e.settled = true; e.settlement_id = sett.id; });
      const comm = this.tables.commissions.find(c => c.salesman_name === veh.salesman_name);
      if (comm) {
        comm.expense_deduction = round2(comm.expense_deduction + commAdj);
        comm.balance_due = round2(comm.balance_due - commAdj);
      }
      return { duplicate: false, settlement: sett };
    }

    if (fnName === 'rpc_adjust_stock') {
      if (this.tables.inventory_movements.some(m => m.idempotency_key === p.p_idempotency_key)) return { duplicate: true };
      const bal = this.tables.inventory_balances.find(b => b.product_id === p.p_product_id && b.location_id === p.p_location_id);
      const next = (bal?.quantity || 0) + p.p_delta;
      if (next < 0) throw new Error('Stock cannot go negative');
      bal.quantity = next;
      await this.insert('inventory_movements', {
        product_id: p.p_product_id, movement_type: 'stock_adjustment', quantity: Math.abs(p.p_delta),
        reason: p.p_reason, idempotency_key: p.p_idempotency_key
      });
      return { duplicate: false, new_quantity: next };
    }

    if (fnName === 'rpc_transfer_stock') {
      if (p.p_idempotency_key && this.tables.inventory_movements.some(m => m.idempotency_key === p.p_idempotency_key)) {
        return { duplicate: true };
      }
      if (p.p_from_location_id === p.p_to_location_id) {
        throw new Error('Source and destination locations must be different');
      }
      let count = 0;
      for (const it of p.p_items) {
        const fromBal = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === p.p_from_location_id);
        if (!fromBal || fromBal.quantity < it.quantity) throw new Error('Insufficient stock at source location');
        fromBal.quantity -= it.quantity;
        let toBal = this.tables.inventory_balances.find(b => b.product_id === it.product_id && b.location_id === p.p_to_location_id);
        if (!toBal) {
          toBal = { id: crypto.randomUUID(), product_id: it.product_id, location_id: p.p_to_location_id, quantity: 0, vehicle_selling_price: null };
          this.tables.inventory_balances.push(toBal);
        }
        toBal.quantity += it.quantity;
        this.tables.inventory_movements.push({
          id: crypto.randomUUID(),
          product_id: it.product_id,
          from_location_id: p.p_from_location_id,
          to_location_id: p.p_to_location_id,
          movement_type: 'location_transfer',
          quantity: it.quantity,
          responsible_employee: p.p_responsible_employee || 'Staff',
          transfer_date: p.p_transfer_date || new Date().toISOString().split('T')[0],
          reason: p.p_reason || '',
          idempotency_key: count === 0 ? p.p_idempotency_key : null,
          created_at: new Date().toISOString()
        });
        count++;
      }
      return { duplicate: false, items_transferred: count };
    }

    if (fnName === 'next_control_no') {
      const row = this.tables.system_settings.find(s => s.key === 'wholesale_control_counters');
      row.value[p.p_key] = (row.value[p.p_key] || 100) + 1;
      return `${p.p_prefix}-${row.value[p.p_key]}`;
    }

    if (fnName === 'rpc_issue_stock_request') {
      if (p.p_idempotency_key && this.tables.inventory_movements.some(m => m.idempotency_key === p.p_idempotency_key)) {
        return { duplicate: true };
      }
      const req = this.tables.stock_requests.find(r => r.id === p.p_request_id);
      if (!req) throw new Error('Stock request not found');
      let totalIssued = 0;
      for (const it of p.p_items) {
        const issueQty = Number(it.issued_qty || 0);
        if (issueQty <= 0) continue;
        const ri = this.tables.stock_request_items.find(x => x.id === it.item_id && x.request_id === p.p_request_id);
        if (!ri) throw new Error('Stock request item not found');
        if (ri.approved_qty <= 0) throw new Error('Item must be approved before issuing');
        if (ri.issued_qty + issueQty > ri.approved_qty) throw new Error('Cannot issue more than approved quantity');
        const sb = this.tables.inventory_balances.find(b => b.product_id === ri.product_id && b.location_id === shop.id);
        if (!sb || sb.quantity < issueQty) throw new Error('Insufficient shop stock');
        sb.quantity -= issueQty;
        let vb = this.tables.inventory_balances.find(b => b.product_id === ri.product_id && b.location_id === req.vehicle_location_id);
        if (vb) vb.quantity += issueQty;
        else await this.insert('inventory_balances', { product_id: ri.product_id, location_id: req.vehicle_location_id, quantity: issueQty, vehicle_selling_price: null });
        ri.issued_qty += issueQty;
        ri.status = ri.issued_qty >= ri.approved_qty ? 'Issued' : ri.status;
        await this.insert('inventory_movements', {
          product_id: ri.product_id, from_location_id: shop.id, to_location_id: req.vehicle_location_id,
          movement_type: 'stock_request_issue', quantity: issueQty,
          reference_type: 'stock_request', reference_id: req.id,
          reason: `Issued ${req.request_no}`, responsible_employee: p.p_issued_by_name,
          idempotency_key: totalIssued === 0 ? p.p_idempotency_key : null
        });
        totalIssued += issueQty;
      }
      if (totalIssued === 0) throw new Error('Specify at least one approved item quantity to issue');
      const allIssued = !this.tables.stock_request_items.some(x => x.request_id === p.p_request_id && x.approved_qty > x.issued_qty);
      req.status = allIssued ? 'Issued' : 'Partially Issued';
      req.issued_by = p.p_issued_by_name;
      req.issued_at = new Date().toISOString();
      await this.insert('audit_records', { entity_type: 'stock_request', entity_id: req.id, action: 'issue', actor: p.p_issued_by_name, details: { units_issued: totalIssued } });
      return { duplicate: false, units_issued: totalIssued };
    }

    if (fnName === 'rpc_issue_wholesale_order') {
      if (p.p_idempotency_key && this.tables.fulfilment_records.some(f => f.idempotency_key === p.p_idempotency_key)) {
        return { duplicate: true };
      }
      const order = this.tables.wholesale_orders.find(o => o.id === p.p_order_id);
      if (!order) throw new Error('Wholesale order not found');
      let totalIssued = 0;
      for (const it of p.p_items) {
        const oi = this.tables.wholesale_order_items.find(x => x.id === it.item_id && x.order_id === p.p_order_id);
        if (!oi) throw new Error('Order item not found');
        const issueQty = Number(it.issued_qty || 0);
        if (issueQty <= 0) continue;
        if (oi.approved_qty <= 0) throw new Error('Item must be approved before physical issuance');
        if (oi.issued_qty + issueQty > oi.approved_qty) throw new Error('Cannot issue more than approved quantity');
        const sb = this.tables.inventory_balances.find(b => b.product_id === oi.product_id && b.location_id === shop.id);
        if (!sb || sb.quantity < issueQty) throw new Error('Insufficient shop stock');
        // Deduct ONLY from Shop Counter — DO NOT add to vehicle_location_id
        sb.quantity -= issueQty;
        await this.insert('inventory_movements', {
          product_id: oi.product_id, from_location_id: shop.id, to_location_id: null,
          movement_type: 'order_fulfilment_issue', quantity: issueQty,
          reference_type: 'wholesale_order', reference_id: order.id,
          reason: `Direct order issuance ${order.order_no}`, responsible_employee: p.p_issued_by_name
        });
        oi.issued_qty += issueQty;
        oi.item_status = 'Issued';
        totalIssued += issueQty;
      }
      if (totalIssued === 0) throw new Error('Specify at least one approved item quantity to issue');
      await this.insert('fulfilment_records', {
        order_id: order.id, issued_by_id: p.p_issued_by_id, issued_by_name: p.p_issued_by_name,
        source_location_id: shop.id, vehicle_location_id: order.vehicle_location_id || null,
        items_json: p.p_items, notes: p.p_notes || '', idempotency_key: p.p_idempotency_key
      });
      order.status = 'Awaiting Wholesaler Receipt';
      order.issued_by = p.p_issued_by_name;
      order.issued_at = new Date().toISOString();
      return { duplicate: false, units_issued: totalIssued, status: 'Awaiting Wholesaler Receipt' };
    }

    if (fnName === 'rpc_record_customer_collection') {
      if (p.p_idempotency_key && this.tables.customer_collections.some(c => c.idempotency_key === p.p_idempotency_key)) {
        return { duplicate: true };
      }
      const order = this.tables.wholesale_orders.find(o => o.id === p.p_order_id);
      if (!order) throw new Error('Wholesale order not found');
      if (!order.worker_receipt_confirmed) throw new Error('Wholesaler must confirm receipt first');
      let acceptedTotal = 0;
      let anyDeclined = false;
      let allDeclined = true;
      for (const it of p.p_items) {
        const oi = this.tables.wholesale_order_items.find(x => x.id === it.item_id && x.order_id === p.p_order_id);
        if (!oi) throw new Error('Order item not found');
        const accQty = Number(it.accepted_qty || 0);
        if (accQty < 0 || accQty > oi.issued_qty) throw new Error('Accepted quantity exceeds issued quantity');
        const decQty = Math.max(0, oi.issued_qty - accQty);
        if (decQty > 0) anyDeclined = true;
        if (accQty > 0) {
          allDeclined = false;
          acceptedTotal += accQty * oi.unit_price;
          await this.insert('inventory_movements', {
            product_id: oi.product_id, from_location_id: null, to_location_id: null,
            movement_type: 'wholesale_order_sale', quantity: accQty,
            reference_type: 'wholesale_order', reference_id: order.id,
            reason: `Customer accepted on ${order.order_no}`, responsible_employee: p.p_recorded_by_name
          });
        }
        oi.accepted_qty = accQty;
        oi.declined_qty = decQty;
        oi.item_status = accQty === 0 ? 'Declined' : decQty > 0 ? 'Partially Accepted' : 'Collected';
      }
      acceptedTotal = round2(acceptedTotal);
      const paid = round2(p.p_amount_paid || 0);
      const outstanding = Math.max(0, round2(acceptedTotal - paid));
      const colType = allDeclined ? 'declined' : anyDeclined ? 'partial' : 'full';
      const newStatus = anyDeclined ? 'Awaiting Return' : outstanding > 0 ? 'Partially Completed' : 'Completed';
      await this.insert('customer_collections', {
        order_id: order.id, recorded_by_id: p.p_recorded_by_id, recorded_by_name: p.p_recorded_by_name,
        customer_id: order.customer_id, collection_type: colType, accepted_amount: acceptedTotal,
        payment_method: p.p_payment_method, payment_reference: p.p_payment_reference || '',
        amount_paid: paid, outstanding_amount: outstanding, payment_date: p.p_payment_date || today,
        notes: p.p_notes || '', items_json: p.p_items, idempotency_key: p.p_idempotency_key
      });
      if (paid > 0) {
        await this.insert('payments', {
          payment_scope: 'wholesale_sale', customer_id: order.customer_id, salesman_name: order.salesperson_name,
          method: p.p_payment_method, amount: paid, notes: `Order ${order.order_no}`, payment_date: p.p_payment_date || today
        });
      }
      if (outstanding > 0 && order.customer_id) {
        const cust = this.tables.customers.find(c => c.id === order.customer_id);
        cust.credit_balance = round2(Number(cust.credit_balance || 0) + outstanding);
        cust.total_paid = round2(Number(cust.total_paid || 0) + paid);
        await this.insert('customer_ledgers', {
          customer_id: order.customer_id, channel: 'wholesale', entry_type: 'credit_sale',
          reference_id: order.id, debit_amount: outstanding, running_balance: cust.credit_balance, notes: `Order ${order.order_no}`
        });
      }
      order.accepted_amount = acceptedTotal;
      order.paid_amount = paid;
      order.outstanding_amount = outstanding;
      order.status = newStatus;
      return { duplicate: false, status: newStatus, accepted_amount: acceptedTotal, outstanding_amount: outstanding };
    }

    if (fnName === 'rpc_record_customer_return') {
      if (p.p_idempotency_key && this.tables.customer_returns.some(r => r.idempotency_key === p.p_idempotency_key)) {
        return { duplicate: true };
      }
      const prod = this.tables.products.find(x => x.id === p.p_product_id);
      if (!prod) throw new Error('Product not found');
      const retAmt = round2(prod.wholesale_price * p.p_quantity);
      const [ret] = await this.insert('customer_returns', {
        order_id: p.p_order_id, wholesale_sale_id: p.p_wholesale_sale_id, vehicle_location_id: p.p_vehicle_location_id,
        product_id: p.p_product_id, recorded_by_id: p.p_recorded_by_id, recorded_by_name: p.p_recorded_by_name,
        quantity: p.p_quantity, unit_price: prod.wholesale_price, return_amount: retAmt,
        reason: p.p_reason, condition: p.p_condition, restored_to_vehicle: p.p_condition === 'sellable',
        idempotency_key: p.p_idempotency_key
      });
      if (p.p_condition === 'sellable') {
        let vb = this.tables.inventory_balances.find(b => b.product_id === p.p_product_id && b.location_id === p.p_vehicle_location_id);
        if (vb) vb.quantity += p.p_quantity;
        else await this.insert('inventory_balances', { product_id: p.p_product_id, location_id: p.p_vehicle_location_id, quantity: p.p_quantity });
        await this.insert('inventory_movements', {
          product_id: p.p_product_id, from_location_id: null, to_location_id: p.p_vehicle_location_id,
          movement_type: 'customer_return_vehicle', quantity: p.p_quantity, reference_type: 'customer_return', reference_id: ret.id,
          reason: p.p_reason, responsible_employee: p.p_recorded_by_name
        });
      } else {
        const qLoc = this.tables.inventory_locations.find(l => l.location_type === 'quarantine');
        let qb = this.tables.inventory_balances.find(b => b.product_id === p.p_product_id && b.location_id === qLoc.id);
        if (qb) qb.quantity += p.p_quantity;
        else await this.insert('inventory_balances', { product_id: p.p_product_id, location_id: qLoc.id, quantity: p.p_quantity });
        await this.insert('inventory_movements', {
          product_id: p.p_product_id, from_location_id: null, to_location_id: qLoc.id,
          movement_type: 'quarantine_in', quantity: p.p_quantity, reference_type: 'customer_return', reference_id: ret.id,
          reason: p.p_reason, responsible_employee: p.p_recorded_by_name
        });
        await this.insert('damaged_stock', {
          product_id: p.p_product_id, location_id: qLoc.id, quantity: p.p_quantity,
          source_transaction_type: 'customer_return', source_transaction_id: ret.id,
          return_reason: p.p_reason, defect_description: p.p_reason,
          employee_id: p.p_recorded_by_id, employee_name: p.p_recorded_by_name, decision: 'Pending'
        });
      }
      return { duplicate: false, return_id: ret.id };
    }

    if (fnName === 'rpc_complete_shop_return') {
      if (p.p_idempotency_key && this.tables.inventory_movements.some(m => m.idempotency_key === p.p_idempotency_key)) {
        return { duplicate: true };
      }
      const sr = this.tables.shop_returns.find(r => r.id === p.p_shop_return_id);
      if (!sr) throw new Error('Shop return request not found');
      const qLoc = this.tables.inventory_locations.find(l => l.location_type === 'quarantine');
      let totalRecv = 0;
      for (const it of p.p_items) {
        const sri = this.tables.shop_return_items.find(x => x.id === it.item_id && x.shop_return_id === p.p_shop_return_id);
        if (!sri) throw new Error('Shop return item not found');
        const recvQty = Number(it.received_qty || 0);
        const cond = it.condition || sri.condition;
        if (recvQty > 0) {
          if (sr.source_type !== 'order_decline' && sr.vehicle_location_id) {
            const vb = this.tables.inventory_balances.find(b => b.product_id === sri.product_id && b.location_id === sr.vehicle_location_id);
            if (!vb || vb.quantity < recvQty) throw new Error('Insufficient vehicle stock');
            vb.quantity -= recvQty;
          }
          if (sr.order_id) {
            const oi = this.tables.wholesale_order_items.find(x => x.order_id === sr.order_id && x.product_id === sri.product_id);
            if (oi) { oi.returned_qty = (oi.returned_qty || 0) + recvQty; oi.return_resolved = true; }
          }
          const destId = cond === 'sellable' ? shop.id : qLoc.id;
          let db = this.tables.inventory_balances.find(b => b.product_id === sri.product_id && b.location_id === destId);
          if (db) db.quantity += recvQty;
          else await this.insert('inventory_balances', { product_id: sri.product_id, location_id: destId, quantity: recvQty });
          await this.insert('inventory_movements', {
            product_id: sri.product_id, from_location_id: sr.vehicle_location_id, to_location_id: destId,
            movement_type: cond === 'sellable' ? 'shop_return' : 'quarantine_in', quantity: recvQty,
            reference_type: 'shop_return', reference_id: sr.id, reason: `Return ${sr.return_no}`,
            responsible_employee: p.p_reviewed_by_name, idempotency_key: totalRecv === 0 ? p.p_idempotency_key : null
          });
          if (cond !== 'sellable') {
            await this.insert('damaged_stock', {
              product_id: sri.product_id, location_id: qLoc.id, quantity: recvQty,
              source_transaction_type: 'shop_return', source_transaction_id: sr.id,
              return_reason: it.reason || sri.reason, defect_description: it.reason || sri.reason,
              employee_id: sr.requester_id, employee_name: sr.requester_name, decision: 'Pending'
            });
          }
          totalRecv += recvQty;
        }
        sri.received_qty = recvQty;
        sri.rejected_qty = Math.max(0, sri.requested_qty - recvQty);
        sri.condition = cond;
        sri.decision = recvQty > 0 ? 'Approved' : 'Rejected';
      }
      sr.status = totalRecv > 0 ? 'Completed' : 'Rejected';
      if (sr.order_id) {
        const ord = this.tables.wholesale_orders.find(o => o.id === sr.order_id);
        const pending = this.tables.wholesale_order_items.some(x => x.order_id === sr.order_id && x.declined_qty > 0 && !x.return_resolved);
        if (ord && !pending && ['Awaiting Return', 'Awaiting Return Resolution'].includes(ord.status)) {
          ord.status = Number(ord.outstanding_amount || 0) > 0 ? 'Partially Completed' : 'Completed';
        }
      }
      sr.reviewed_by = p.p_reviewed_by_name;
      sr.reviewed_at = new Date().toISOString();
      return { duplicate: false, units_received: totalRecv };
    }

    if (fnName === 'rpc_decide_damaged_stock') {
      const ds = this.tables.damaged_stock.find(d => d.id === p.p_damaged_id);
      if (!ds) throw new Error('Damaged stock record not found');
      if (ds.decision !== 'Pending') throw new Error('Already resolved');
      const qb = this.tables.inventory_balances.find(b => b.product_id === ds.product_id && b.location_id === ds.location_id);
      if (qb && qb.quantity >= ds.quantity) qb.quantity -= ds.quantity;
      if (['Restored to Sellable', 'Repaired'].includes(p.p_decision)) {
        const sb = this.tables.inventory_balances.find(b => b.product_id === ds.product_id && b.location_id === shop.id);
        if (sb) sb.quantity += ds.quantity;
        else await this.insert('inventory_balances', { product_id: ds.product_id, location_id: shop.id, quantity: ds.quantity });
      }
      ds.decision = p.p_decision;
      ds.decided_by = p.p_decided_by_name;
      ds.decided_at = new Date().toISOString();
      ds.decision_notes = p.p_notes || '';
      return { duplicate: false, decision: p.p_decision };
    }

    if (fnName === 'rpc_decide_sale_void') {
      const vr = this.tables.sale_void_requests.find(v => v.id === p.p_void_request_id);
      if (!vr) throw new Error('Void request not found');
      if (vr.status !== 'Pending') throw new Error('Already decided');
      if (p.p_decision === 'Rejected') {
        vr.status = 'Rejected';
        vr.reviewed_by = p.p_reviewed_by_name;
        vr.review_notes = p.p_review_notes || '';
        return { status: 'Rejected' };
      }
      const sale = this.tables.wholesale_sales.find(s => s.id === vr.wholesale_sale_id);
      if (!sale) throw new Error('Wholesale sale not found');
      if (sale.status === 'revoked') throw new Error('Sale is already revoked');
      sale.status = 'revoked';
      const saleItems = this.tables.sale_items.filter(si => si.wholesale_sale_id === sale.id);
      for (const si of saleItems) {
        const qtyToRestore = si.quantity - (si.returned_qty || 0);
        let vb = this.tables.inventory_balances.find(b => b.product_id === si.product_id && b.location_id === sale.location_id);
        if (vb) vb.quantity += qtyToRestore;
        else await this.insert('inventory_balances', { product_id: si.product_id, location_id: sale.location_id, quantity: qtyToRestore });
        await this.insert('inventory_movements', {
          product_id: si.product_id, from_location_id: null, to_location_id: sale.location_id,
          movement_type: 'sale_void', quantity: qtyToRestore, reference_type: 'wholesale_sale', reference_id: sale.id,
          reason: `Void ${sale.receipt_no}`, responsible_employee: p.p_reviewed_by_name
        });
      }
      if (sale.commission > 0) {
        const comm = this.tables.commissions.find(c => c.salesman_name === sale.salesman_name);
        if (comm) {
          comm.total_sales = Math.max(0, round2(comm.total_sales - sale.total));
          comm.earned_commission = Math.max(0, round2(comm.earned_commission - sale.commission));
          comm.balance_due = round2(comm.balance_due - sale.commission);
        }
      }
      vr.status = 'Approved';
      vr.reviewed_by = p.p_reviewed_by_name;
      vr.review_notes = p.p_review_notes || '';
      await this.insert('audit_records', { entity_type: 'wholesale_sale', entity_id: sale.id, action: 'void_approved', actor: p.p_reviewed_by_name, details: { receipt_no: sale.receipt_no } });
      return { status: 'Approved', receipt_no: sale.receipt_no };
    }

    throw new Error(`Unimplemented RPC in test adapter: ${fnName}`);
  }
}

test('Full end-to-end Amani MotoSpares business workflows, atomicity, idempotency & math', async () => {
  const adapter = new MemorySupabaseAdapter();
  const service = new DataService(adapter);
  const server = createAppServer(service);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const reqAs = async (token, urlPath, method = 'GET', body = null) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, data: await res.json() };
  };

  try {
    // 0. Health & Unauthenticated Rejection
    const health = await reqAs(null, '/api/health');
    assert.equal(health.status, 200);
    const unauth = await reqAs(null, '/api/bootstrap');
    assert.equal(unauth.status, 401);

    // Bootstrap first administrator
    const bs = await reqAs(null, '/api/auth/bootstrap-admin', 'POST', {
      full_name: 'Admin Director',
      email: 'admin@amanimotospares.co.ke',
      password: 'password123'
    });
    assert.equal(bs.status, 201);
    const adminToken = bs.data.access_token;
    const req = (urlPath, method = 'GET', body = null) => reqAs(adminToken, urlPath, method, body);

    // Second bootstrap attempt must fail with 403
    const bs2 = await reqAs(null, '/api/auth/bootstrap-admin', 'POST', {
      full_name: 'Hacker', email: 'hacker@evil.com', password: 'password123'
    });
    assert.equal(bs2.status, 403);

    // 1. Starts with empty inventory
    const boot = await req('/api/bootstrap');
    assert.equal(boot.status, 200);
    assert.equal(boot.data.products.length, 0);
    assert.equal(boot.data.locations.length, 2);
    assert.equal(boot.data.locations[0].name, 'Shop Counter');

    // 2. Create category, product, supplier, vehicle, customer
    const cat = await req('/api/categories', 'POST', { name: 'Brakes' });
    assert.equal(cat.status, 201);

    const prod = await req('/api/products', 'POST', {
      name: 'Honda Brake Pad',
      category_id: cat.data.id,
      brand: 'Honda',
      cost_ex_tax: 500, // incl 16% VAT = 580
      wholesale_price: 700,
      retail_price: 900,
      min_stock: 5,
      initial_shop_stock: 0
    });
    assert.equal(prod.status, 201);
    assert.equal(prod.data.part_number, 'P001');

    const sup = await req('/api/suppliers', 'POST', { name: 'Nairobi Spares Ltd', contact: '0700000000' });
    assert.equal(sup.status, 201);

    // 3. Receive Purchase of 20 units @ 500 ex-tax (580 incl VAT = 11,600 KES)
    const purchaseKey = crypto.randomUUID();
    const pur = await req('/api/purchases', 'POST', {
      idempotency_key: purchaseKey,
      supplier_id: sup.data.id,
      receipt_no: 'INV-100',
      amount_paid: 5000,
      payment_method: 'cash',
      items: [{ product_id: prod.data.id, quantity: 20, unit_cost_ex_tax: 500 }]
    });
    assert.equal(pur.status, 201);
    assert.equal(pur.data.purchase.total_incl_tax, 11600);
    assert.equal(pur.data.purchase.balance_owed, 6600);

    // 4. Duplicate purchase submission is idempotent
    const purDup = await req('/api/purchases', 'POST', {
      idempotency_key: purchaseKey,
      supplier_id: sup.data.id,
      receipt_no: 'INV-100',
      amount_paid: 5000,
      items: [{ product_id: prod.data.id, quantity: 20, unit_cost_ex_tax: 500 }]
    });
    assert.equal(purDup.data.duplicate, true);

    // 5. Register vehicle & load 8 units from shop -> vehicle (shop should have 12, vehicle 8)
    const veh = await req('/api/locations', 'POST', { name: 'Car 1 - KCB 123A', salesman_name: 'Brian', phone: '0711111111' });
    assert.equal(veh.status, 201);

    const loadRes = await req('/api/wholesale/load', 'POST', {
      idempotency_key: crypto.randomUUID(),
      vehicle_location_id: veh.data.id,
      items: [{ product_id: prod.data.id, quantity: 8, selling_price: 750 }]
    });
    assert.equal(loadRes.status, 200);

    // 6. POS Retail Sale of 2 units @ 900 = 1800 KES (shop drops 12 -> 10)
    const posKey = crypto.randomUUID();
    const posSale = await req('/api/pos/sales', 'POST', {
      idempotency_key: posKey,
      price_mode: 'retail',
      cash_amount: 1800,
      mobile_amount: 0,
      credit_amount: 0,
      items: [{ product_id: prod.data.id, quantity: 2, unit_price: 900 }]
    });
    assert.equal(posSale.status, 201);
    assert.equal(posSale.data.sale.receipt_no, 'RCP-1001');

    // Duplicate POS submission check
    const posDup = await req('/api/pos/sales', 'POST', {
      idempotency_key: posKey,
      price_mode: 'retail',
      cash_amount: 1800,
      items: [{ product_id: prod.data.id, quantity: 2, unit_price: 900 }]
    });
    assert.equal(posDup.data.duplicate, true);

    // 7. Negative stock protection (try selling 999 units from shop)
    const negAttempt = await req('/api/pos/sales', 'POST', {
      idempotency_key: crypto.randomUUID(),
      price_mode: 'retail',
      cash_amount: 900,
      items: [{ product_id: prod.data.id, quantity: 999, unit_price: 900 }]
    });
    assert.equal(negAttempt.status, 400);

    // 8. Wholesale Sale of 3 units @ 750 = 2250 KES (cost 3*580=1740, profit=510, comm 30%=153)
    const wsSale = await req('/api/wholesale/sales', 'POST', {
      idempotency_key: crypto.randomUUID(),
      vehicle_location_id: veh.data.id,
      cash_amount: 2250,
      mobile_amount: 0,
      credit_amount: 0,
      items: [{ product_id: prod.data.id, quantity: 3, unit_price: 750 }]
    });
    assert.equal(wsSale.status, 201);
    assert.equal(wsSale.data.sale.receipt_no, 'WSL-1001');
    assert.equal(wsSale.data.sale.profit, 510);
    assert.equal(wsSale.data.sale.commission, 153);

    // 9. Trip expense 100 KES -> settlement deducts 30% (30 KES) from commission -> net comm 123 KES
    await req('/api/expenses', 'POST', {
      scope: 'wholesale_trip',
      location_id: veh.data.id,
      category: 'fuel',
      description: 'Fuel',
      amount: 100
    });
    const sett = await req('/api/wholesale/settlements', 'POST', {
      idempotency_key: crypto.randomUUID(),
      vehicle_location_id: veh.data.id,
      amount_received: 2150
    });
    assert.equal(sett.status, 201);
    assert.equal(sett.data.settlement.expected_cash, 2150);
    assert.equal(sett.data.settlement.commission_adjustment, 30);

    const comms = await req('/api/wholesale/commissions');
    assert.equal(comms.data[0].balance_due, 123);

    // 10. POS Return of 1 unit (shop goes 10 -> 11, cash drawer drops 1800 -> 900)
    const posSalesList = await req('/api/pos/sales');
    const saleItemId = posSalesList.data[0].items[0].id;
    const ret = await req('/api/returns', 'POST', {
      channel: 'retail',
      retail_sale_id: posSale.data.sale.id,
      sale_item_id: saleItemId,
      quantity: 1,
      reason: 'Wrong fit'
    });
    assert.equal(ret.status, 201);
    const decided = await req(`/api/returns/${ret.data.id}/decide`, 'POST', { decision: 'approved' });
    assert.equal(decided.data.return.status, 'approved');

    // Verify final balances & reports
    const balances = await req('/api/inventory/balances');
    const shopBal = balances.data.find(b => b.location_id === boot.data.locations[0].id);
    const vehBal = balances.data.find(b => b.location_id === veh.data.id);
    assert.equal(shopBal.quantity, 11); // 20 - 8 - 2 + 1
    assert.equal(vehBal.quantity, 5);  // 8 - 3

    const cash = await req('/api/cash-balances');
    assert.equal(cash.data.cash, 900); // 1800 - 900 refund

    const report = await req('/api/reports');
    assert.equal(report.data.revenue.retail, 900);
    assert.equal(report.data.revenue.wholesale, 2250);
    assert.equal(report.data.revenue.total, 3150);

    // 11. Register 2nd Vehicle & Create Staff Accounts for all 3 non-admin roles
    const veh2 = await req('/api/locations', 'POST', { name: 'Car 2 - KDD 999B', salesman_name: 'Peter Otieno', phone: '0722000000' });
    assert.equal(veh2.status, 201);

    const wsStaff = await req('/api/staff', 'POST', {
      full_name: 'Boniventure Onyango',
      email: 'boni@amanimotospares.co.ke',
      password: 'password123',
      role: 'wholesale_staff',
      department: 'Wholesale',
      assigned_location_id: veh.data.id
    });
    assert.equal(wsStaff.status, 201);

    const cashierStaff = await req('/api/staff', 'POST', {
      full_name: 'Grace Wanjiku',
      email: 'grace@amanimotospares.co.ke',
      password: 'password123',
      role: 'retail_cashier',
      department: 'Counter POS'
    });
    assert.equal(cashierStaff.status, 201);

    const invStaff = await req('/api/staff', 'POST', {
      full_name: 'Samuel Kiprop',
      email: 'samuel@amanimotospares.co.ke',
      password: 'password123',
      role: 'inventory_manager',
      department: 'Warehouse'
    });
    assert.equal(invStaff.status, 201);

    const wsLogin = await reqAs(null, '/api/auth/login', 'POST', { email: 'boni@amanimotospares.co.ke', password: 'password123' });
    const cashierLogin = await reqAs(null, '/api/auth/login', 'POST', { email: 'grace@amanimotospares.co.ke', password: 'password123' });
    const invLogin = await reqAs(null, '/api/auth/login', 'POST', { email: 'samuel@amanimotospares.co.ke', password: 'password123' });
    const wsToken = wsLogin.data.access_token;
    const cashierToken = cashierLogin.data.access_token;
    const invToken = invLogin.data.access_token;

    // 12. Commission Confidentiality & RBAC Enforcement
    assert.equal((await reqAs(wsToken, '/api/wholesale/commissions')).status, 403);
    assert.equal((await reqAs(cashierToken, '/api/wholesale/commissions')).status, 403);
    assert.equal((await reqAs(invToken, '/api/wholesale/commissions')).status, 403);
    assert.equal((await reqAs(wsToken, '/api/staff')).status, 403);
    assert.equal((await reqAs(wsToken, '/api/audit-logs')).status, 403);
    assert.equal((await reqAs(wsToken, '/api/pos/sales')).status, 403);
    assert.equal((await reqAs(cashierToken, '/api/reports')).status, 403);
    assert.equal((await reqAs(cashierToken, '/api/wholesale/sales')).status, 403);

    // Wholesale worker sees ONLY assigned vehicle and ZERO commission/profit/cost fields
    const wsBoot = await reqAs(wsToken, '/api/bootstrap');
    assert.equal(wsBoot.data.locations.length, 1);
    assert.equal(wsBoot.data.locations[0].id, veh.data.id);
    assert.equal(wsBoot.data.settings.business.commission_rate, undefined);

    const wsOrdersView = await reqAs(wsToken, '/api/wholesale/sales');
    assert.equal(wsOrdersView.status, 200);
    assert.equal(wsOrdersView.data[0].commission, undefined);
    assert.equal(wsOrdersView.data[0].profit, undefined);
    assert.equal(wsOrdersView.data[0].cost, undefined);

    // Wholesale worker cannot sell from another vehicle
    const wsCrossVeh = await reqAs(wsToken, '/api/wholesale/sales', 'POST', {
      vehicle_location_id: veh2.data.id,
      cash_amount: 750,
      items: [{ product_id: prod.data.id, quantity: 1, unit_price: 750 }]
    });
    assert.equal(wsCrossVeh.status, 403);

    // 13. Inventory Manager Atomic Stock Transfer (Shop -> Car 2)
    const trRes = await reqAs(invToken, '/api/inventory/transfer', 'POST', {
      idempotency_key: crypto.randomUUID(),
      from_location_id: boot.data.locations[0].id,
      to_location_id: veh2.data.id,
      responsible_employee: 'Samuel Kiprop',
      transfer_date: '2026-12-11',
      reason: 'Route 2 dispatch',
      items: [{ product_id: prod.data.id, quantity: 4 }]
    });
    assert.equal(trRes.status, 200, JSON.stringify(trRes.data));
    assert.equal(trRes.data.items_transferred, 1);

    // 14. Amani Messages (Worker <-> Admin, Isolation & Status Workflow)
    const convCreate = await reqAs(wsToken, '/api/messages/conversations', 'POST', {
      category: 'Stock Issue',
      subject: 'Brake pads stock check',
      body: 'Need 10 more brake pads loaded tomorrow.'
    });
    assert.equal(convCreate.status, 201);
    const convId = convCreate.data.conversation.id;

    // Another worker (cashier) CANNOT read or reply to wholesale worker's conversation
    assert.equal((await reqAs(cashierToken, `/api/messages/conversations/${convId}`)).status, 403);
    assert.equal((await reqAs(cashierToken, `/api/messages/conversations/${convId}/messages`, 'POST', { body: 'Snooping' })).status, 403);

    // Worker CANNOT change status
    assert.equal((await reqAs(wsToken, `/api/messages/conversations/${convId}/status`, 'PATCH', { status: 'Resolved' })).status, 403);

    // Admin sees conversation, replies, and marks In Progress
    const adminInbox = await req('/api/messages/conversations?category=Stock%20Issue');
    assert.equal(adminInbox.data.length, 1);
    assert.equal(adminInbox.data[0].employee_name, 'Boniventure Onyango');

    const adminReply = await req(`/api/messages/conversations/${convId}/messages`, 'POST', {
      body: 'Approved. Inventory manager will transfer 10 units at 8am.'
    });
    assert.equal(adminReply.status, 201);

    const statusUpdate = await req(`/api/messages/conversations/${convId}/status`, 'PATCH', { status: 'In Progress' });
    assert.equal(statusUpdate.data.status, 'In Progress');

    // Worker sees unread count = 1, then reads thread and unread drops to 0
    const unreadBefore = await reqAs(wsToken, '/api/messages/unread-count');
    assert.equal(unreadBefore.data.unread, 1);
    const threadRead = await reqAs(wsToken, `/api/messages/conversations/${convId}`);
    assert.equal(threadRead.data.messages.length, 2);
    const unreadAfter = await reqAs(wsToken, '/api/messages/unread-count');
    assert.equal(unreadAfter.data.unread, 0);

    // 15. Phase 3: Wholesale Stock Control, Customer Orders, Returns, Quarantine, Void & Reconciliation
    // Worker has read-only Shop Stock access
    const shopStockView = await reqAs(wsToken, '/api/wholesale/shop-stock');
    assert.equal(shopStockView.status, 200);
    assert.equal(shopStockView.data[0].shop_stock, 7); // 11 - 4 transferred to Car 2

    // Worker CANNOT load stock directly, approve requests, fulfil orders, view reconciliation, or decide voids
    assert.equal((await reqAs(wsToken, '/api/wholesale/load', 'POST', { vehicle_location_id: veh.data.id, items: [{ product_id: prod.data.id, quantity: 1 }] })).status, 403);
    assert.equal((await reqAs(wsToken, '/api/wholesale/reconciliation')).status, 403);
    assert.equal((await reqAs(wsToken, '/api/damaged-stock')).status, 403);

    // 15a. Stock Request -> Admin Review -> Separate Physical Issue (Shop 7 -> 5, Car 1: 5 -> 7)
    const srCreate = await reqAs(wsToken, '/api/stock-requests', 'POST', {
      notes: 'Urgent route replenishment',
      items: [{ product_id: prod.data.id, quantity: 3 }]
    });
    assert.equal(srCreate.status, 201);
    assert.equal(srCreate.data.request_no, 'SRQ-101');

    // Worker cannot review or issue own request
    assert.equal((await reqAs(wsToken, `/api/stock-requests/${srCreate.data.id}/review`, 'POST', { items: [] })).status, 403);
    assert.equal((await reqAs(wsToken, `/api/stock-requests/${srCreate.data.id}/issue`, 'POST', { items: [] })).status, 403);

    const srList = await req('/api/stock-requests');
    const srItemId = srList.data[0].items[0].id;
    const srReview = await req(`/api/stock-requests/${srCreate.data.id}/review`, 'POST', {
      items: [{ item_id: srItemId, approved_qty: 2, rejection_reason: 'Leave 5 in shop' }]
    });
    assert.equal(srReview.data.status, 'Partially Approved');

    const srIssue = await req(`/api/stock-requests/${srCreate.data.id}/issue`, 'POST', {
      items: [{ item_id: srItemId, issued_qty: 2 }]
    });
    assert.equal(srIssue.status, 200);
    assert.equal(srIssue.data.units_issued, 2);

    // 15b. OPTION A (TEST 1-9): Direct Customer Order Fulfilment from Shop Inventory
    // TEST 1: Wholesaler with ZERO vehicle stock creates & submits a customer order from Shop Stock
    const wsZero = await req('/api/staff', 'POST', {
      full_name: 'Mary Akinyi',
      email: 'mary@amanimotospares.co.ke',
      password: 'password123',
      role: 'wholesale_staff',
      department: 'Wholesale',
      assigned_location_id: null
    });
    assert.equal(wsZero.status, 201);
    const wsZeroLogin = await reqAs(null, '/api/auth/login', 'POST', { email: 'mary@amanimotospares.co.ke', password: 'password123' });
    const wsZeroToken = wsZeroLogin.data.access_token;

    const wsCust = await reqAs(wsZeroToken, '/api/customers', 'POST', { name: 'Nakuru Auto Garage', phone: '0733111222' });
    assert.equal(wsCust.status, 201);

    // Shop stock is currently 5 (11 - 4 Car 2 - 2 SRQ-101)
    const shopStockBefore = (await reqAs(wsZeroToken, '/api/wholesale/shop-stock')).data[0].shop_stock;
    assert.equal(shopStockBefore, 5);

    const ordDraft = await reqAs(wsZeroToken, '/api/wholesale/orders', 'POST', {
      customer_id: wsCust.data.id,
      customer_name: 'Nakuru Auto Garage',
      notes: 'Direct shop order with 0 vehicle stock',
      submit: false,
      items: [{ product_id: prod.data.id, quantity: 3, unit_price: 750 }]
    });
    assert.equal(ordDraft.status, 201);
    assert.equal(ordDraft.data.status, 'Draft');

    const ordSubmitted = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}`, 'PATCH', { submit: true });
    assert.equal(ordSubmitted.data.status, 'Pending Approval');

    // TEST 8: Another worker (wsToken) CANNOT access/update Mary's order or approve/modify shop stock
    assert.equal((await reqAs(wsToken, `/api/wholesale/orders/${ordDraft.data.id}`, 'PATCH', { cancel: true })).status, 403);
    assert.equal((await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/review`, 'POST', { items: [] })).status, 403);
    assert.equal((await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/issue`, 'POST', { items: [] })).status, 403);

    // TEST 2: Admin partially approves order (3 -> 2). Shop stock MUST NOT change on approval!
    const ordList = await req('/api/wholesale/orders');
    const ordItemId = ordList.data[0].items[0].id;
    const ordReview = await req(`/api/wholesale/orders/${ordDraft.data.id}/review`, 'POST', {
      items: [{ item_id: ordItemId, approved_qty: 2, rejection_reason: 'Leave reserve in shop' }]
    });
    assert.equal(ordReview.status, 200);
    assert.equal(ordReview.data.status, 'Awaiting Physical Issuance');
    assert.equal((await reqAs(wsZeroToken, '/api/wholesale/shop-stock')).data[0].shop_stock, 5);

    // Cannot issue more than approved (3 > 2)
    const overIssue = await req(`/api/wholesale/orders/${ordDraft.data.id}/issue`, 'POST', {
      items: [{ item_id: ordItemId, issued_qty: 3 }]
    });
    assert.equal(overIssue.status, 400);

    // TEST 3 & TEST 9: Admin confirms physical issuance (2 units) with idempotency -> Shop drops 5 -> 3
    const issueKey = crypto.randomUUID();
    const ordIssue = await req(`/api/wholesale/orders/${ordDraft.data.id}/issue`, 'POST', {
      idempotency_key: issueKey,
      items: [{ item_id: ordItemId, issued_qty: 2 }],
      notes: 'Handed to Mary'
    });
    assert.equal(ordIssue.status, 200);
    assert.equal(ordIssue.data.units_issued, 2);
    assert.equal(ordIssue.data.status, 'Awaiting Wholesaler Receipt');
    assert.equal((await reqAs(wsZeroToken, '/api/wholesale/shop-stock')).data[0].shop_stock, 3);

    // Duplicate issuance is idempotent
    const ordIssueDup = await req(`/api/wholesale/orders/${ordDraft.data.id}/issue`, 'POST', {
      idempotency_key: issueKey,
      items: [{ item_id: ordItemId, issued_qty: 2 }]
    });
    assert.equal(ordIssueDup.data.duplicate, true);
    assert.equal((await reqAs(wsZeroToken, '/api/wholesale/shop-stock')).data[0].shop_stock, 3);

    // TEST 4: Wholesaler confirms receipt; Car 1 vehicle stock does NOT increase (remains 7)
    const ordReceipt = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/confirm-receipt`, 'POST');
    assert.equal(ordReceipt.data.worker_receipt_confirmed, true);
    assert.equal(ordReceipt.data.status, 'Ready for Customer Collection');
    const car1BalBefore = (await req('/api/inventory/balances')).data.find(b => b.location_id === veh.data.id).quantity;
    assert.equal(car1BalBefore, 7);

    // TEST 5 & TEST 7 & TEST 9: Customer accepts 1 unit (@ 750), declines 1 unit; partial payment 500 via M-Pesa -> 250 outstanding
    const colKey = crypto.randomUUID();
    const colRes = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/collection`, 'POST', {
      idempotency_key: colKey,
      items: [{ item_id: ordItemId, accepted_qty: 1 }],
      payment_method: 'mpesa',
      amount_paid: 500,
      payment_reference: 'MPESA-OPT-A',
      payment_date: '2026-12-11',
      notes: 'Customer accepted 1 unit'
    });
    assert.equal(colRes.status, 200);
    assert.equal(colRes.data.status, 'Awaiting Return');
    assert.equal(colRes.data.accepted_amount, 750);
    assert.equal(colRes.data.outstanding_amount, 250);

    // Duplicate collection is idempotent
    const colDup = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/collection`, 'POST', {
      idempotency_key: colKey,
      items: [{ item_id: ordItemId, accepted_qty: 1 }],
      payment_method: 'mpesa',
      amount_paid: 500
    });
    assert.equal(colDup.data.duplicate, true);

    // TEST 6: Declined 1 unit returned to Main Shop -> Shop stays 3 until Admin confirms receipt -> Shop becomes 4!
    const declRes = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/resolve-declines`, 'POST', {
      idempotency_key: crypto.randomUUID(),
      resolutions: [{ item_id: ordItemId, quantity: 1, destination: 'return_to_shop', reason: 'Customer only needed 1' }]
    });
    assert.equal(declRes.status, 200);
    assert.equal(declRes.data.awaiting_shop_confirmation, true);
    assert.equal((await reqAs(wsZeroToken, '/api/wholesale/shop-stock')).data[0].shop_stock, 3);

    const pendingShopRets = await req('/api/wholesale/shop-returns');
    const declRet = pendingShopRets.data.find(r => r.order_id === ordDraft.data.id);
    const declRetComp = await req(`/api/wholesale/shop-returns/${declRet.id}/complete`, 'POST', {
      idempotency_key: crypto.randomUUID(),
      items: [{ item_id: declRet.items[0].id, received_qty: 1, condition: 'sellable', reason: 'Good condition' }]
    });
    assert.equal(declRetComp.data.units_received, 1);
    assert.equal((await reqAs(wsZeroToken, '/api/wholesale/shop-stock')).data[0].shop_stock, 4);

    // TEST 7 (continued) & TEST 9: Follow-up payment of 250 clears outstanding balance & marks Completed (idempotent)
    const payKey = crypto.randomUUID();
    const payRes = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/payment`, 'POST', {
      idempotency_key: payKey,
      payment_method: 'cash',
      amount_paid: 250,
      payment_reference: 'CASH-BAL'
    });
    assert.equal(payRes.status, 200);
    assert.equal(payRes.data.outstanding_amount, 0);
    assert.equal(payRes.data.status, 'Completed');
    const payDup = await reqAs(wsZeroToken, `/api/wholesale/orders/${ordDraft.data.id}/payment`, 'POST', {
      idempotency_key: payKey,
      payment_method: 'cash',
      amount_paid: 250
    });
    assert.equal(payDup.data.duplicate, true);

    // 15c. Quarantine & Vehicle Return to Main Shop (TEST 10 & Quarantine check)
    const custRetDamaged = await reqAs(wsToken, '/api/wholesale/customer-returns', 'POST', {
      product_id: prod.data.id,
      quantity: 1,
      condition: 'damaged',
      reason: 'Cracked friction plate'
    });
    assert.equal(custRetDamaged.status, 201);
    const dmgList = await req('/api/damaged-stock');
    assert.equal(dmgList.data.length, 1);
    const dmgDecision = await req(`/api/damaged-stock/${dmgList.data[0].id}/decide`, 'POST', {
      decision: 'Restored to Sellable',
      notes: 'Repackaged'
    });
    assert.equal(dmgDecision.data.decision, 'Restored to Sellable');

    // Return to Main Shop from Car 1 (1 unit)
    const shopRetCreate = await reqAs(wsToken, '/api/wholesale/shop-returns', 'POST', {
      notes: 'Returning unsold stock',
      items: [{ product_id: prod.data.id, quantity: 1, condition: 'sellable', reason: 'Excess' }]
    });
    assert.equal(shopRetCreate.status, 201);
    const srList2 = await req('/api/wholesale/shop-returns');
    const vehRet = srList2.data.find(r => r.id === shopRetCreate.data.id);
    const srComplete = await req(`/api/wholesale/shop-returns/${vehRet.id}/complete`, 'POST', {
      items: [{ item_id: vehRet.items[0].id, received_qty: 1, condition: 'sellable', reason: 'Verified' }]
    });
    assert.equal(srComplete.data.units_received, 1);

    // 15d. Wholesale Sale Void Request
    const voidReq = await reqAs(wsToken, '/api/wholesale/void-requests', 'POST', {
      wholesale_sale_id: wsSale.data.sale.id,
      reason: 'Wrong customer billed'
    });
    assert.equal(voidReq.status, 201);
    const voidDecide = await req(`/api/wholesale/void-requests/${voidReq.data.id}/decide`, 'POST', {
      decision: 'Approved',
      review_notes: 'Confirmed mistake'
    });
    assert.equal(voidDecide.data.status, 'Approved');
    const salesAfterVoid = await req('/api/wholesale/sales');
    assert.equal(salesAfterVoid.data[0].status, 'revoked');

    // 15e. Admin Wholesale Reconciliation
    const recon = await req('/api/wholesale/reconciliation');
    assert.equal(recon.status, 200);
    const car1Recon = recon.data.find(r => r.location_id === veh.data.id);
    assert.equal(car1Recon.issued_units, 10); // 8 initial load + 2 SRQ-101 (direct order did NOT enter Car 1!)
    assert.equal(car1Recon.shop_returns_completed, 1);
  } finally {
    server.close();
  }
});
