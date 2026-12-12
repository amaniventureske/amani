import crypto from 'node:crypto';

const VAT_RATE = 0.16;

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function costInclTax(costExTax) {
  return round2((Number(costExTax) || 0) * (1 + VAT_RATE));
}

export class DataService {
  constructor(db) {
    this.db = db;
  }

  async getShopLocation() {
    const rows = await this.db.select('inventory_locations', 'is_default_shop=eq.true&limit=1');
    if (!rows.length) throw new Error('Default Shop Counter location not found');
    return rows[0];
  }

  _isAdmin(actor) {
    return !actor || actor.role === 'administrator';
  }

  _sanitizeWholesaleSale(sale, actor) {
    if (!sale || this._isAdmin(actor)) return sale;
    const copy = { ...sale };
    delete copy.commission;
    delete copy.cost;
    delete copy.profit;
    return copy;
  }

  _sanitizeSettlement(stl, actor) {
    if (!stl || this._isAdmin(actor)) return stl;
    const copy = { ...stl };
    delete copy.commission_adjustment;
    delete copy.cost;
    delete copy.gross_profit;
    delete copy.net_profit;
    return copy;
  }

  _forbidden(msg = 'You do not have permission to perform this action') {
    const err = new Error(msg);
    err.status = 403;
    return err;
  }

  async getBootstrap(actor = null) {
    const role = actor?.role || 'administrator';
    const [
      categories,
      products,
      allLocations,
      allBalances,
      customers,
      suppliers,
      settingsRows
    ] = await Promise.all([
      this.db.select('categories', 'order=name.asc'),
      this.db.select('products', 'order=part_number.asc'),
      this.db.select('inventory_locations', 'order=is_default_shop.desc,name.asc'),
      this.db.select('inventory_balances', 'select=*'),
      role === 'inventory_manager' ? Promise.resolve([]) : this.db.select('customers', 'order=name.asc'),
      (role === 'administrator' || role === 'inventory_manager') ? this.db.select('suppliers', 'order=name.asc') : Promise.resolve([]),
      this.db.select('system_settings', 'select=*')
    ]);

    let locations = allLocations;
    let balances = allBalances;
    if (role === 'wholesale_staff') {
      if (actor.assigned_location_id) {
        locations = allLocations.filter(l => l.id === actor.assigned_location_id);
        balances = allBalances.filter(b => b.location_id === actor.assigned_location_id);
      } else {
        locations = allLocations.filter(l => l.location_type === 'vehicle');
        const locIds = new Set(locations.map(l => l.id));
        balances = allBalances.filter(b => locIds.has(b.location_id));
      }
    }

    const settings = {};
    for (const row of settingsRows) {
      if (row.key === 'business' && role !== 'administrator') {
        const biz = { ...row.value };
        delete biz.commission_rate;
        settings[row.key] = biz;
      } else {
        settings[row.key] = row.value;
      }
    }

    const unread_messages = actor?.id ? await this.getUnreadMessageCount(actor) : 0;

    return {
      categories,
      products,
      locations,
      balances,
      customers,
      suppliers,
      settings,
      unread_messages
    };
  }

  // ---- Categories ----
  async listCategories() {
    return this.db.select('categories', 'order=name.asc');
  }

  async createCategory({ name, description = '' }) {
    if (!name?.trim()) throw new Error('Category name is required');
    const [created] = await this.db.insert('categories', { name: name.trim(), description: description.trim() });
    return created;
  }

  async deleteCategory(id) {
    await this.db.remove('categories', `id=eq.${id}`);
    return { deleted: true };
  }

  // ---- Products (One Authoritative Catalogue) ----
  async listProducts() {
    return this.db.select('products', 'order=part_number.asc');
  }

  async _nextPartCodes() {
    const products = await this.db.select('products', 'select=part_number,code');
    let maxNum = 0;
    for (const p of products) {
      const n1 = parseInt(String(p.part_number || '').replace(/\D/g, ''), 10);
      const n2 = parseInt(String(p.code || '').replace(/\D/g, ''), 10);
      if (Number.isFinite(n1) && n1 > maxNum) maxNum = n1;
      if (Number.isFinite(n2) && n2 > maxNum) maxNum = n2;
    }
    const next = maxNum + 1;
    const pad = String(next).padStart(3, '0');
    return { part_number: `P${pad}`, code: `C${pad}` };
  }

  async createProduct(payload) {
    const { name, category_id = null, brand = '', cost_ex_tax, wholesale_price, retail_price, min_stock = 5, initial_shop_stock = 0 } = payload;
    if (!name?.trim()) throw new Error('Product name is required');
    const costEx = Number(cost_ex_tax);
    const wholesale = Number(wholesale_price);
    const retail = Number(retail_price);
    const minStock = parseInt(min_stock, 10) || 0;
    const initStock = parseInt(initial_shop_stock, 10) || 0;
    if (!(costEx > 0) || !(wholesale > 0) || !(retail > 0)) {
      throw new Error('Cost, wholesale price, and retail price must be greater than zero');
    }
    if (minStock < 0 || initStock < 0) throw new Error('Stock quantities cannot be negative');

    const auto = await this._nextPartCodes();
    const [product] = await this.db.insert('products', {
      part_number: payload.part_number?.trim() || auto.part_number,
      code: payload.code?.trim() || auto.code,
      name: name.trim(),
      category_id: category_id || null,
      brand: brand.trim(),
      cost_ex_tax: round2(costEx),
      wholesale_price: round2(wholesale),
      retail_price: round2(retail),
      min_stock: minStock
    });

    const shop = await this.getShopLocation();
    await this.db.upsert('inventory_balances', {
      product_id: product.id,
      location_id: shop.id,
      quantity: initStock
    }, 'product_id,location_id');

    if (initStock > 0) {
      await this.db.insert('inventory_movements', {
        product_id: product.id,
        to_location_id: shop.id,
        movement_type: 'stock_adjustment',
        quantity: initStock,
        unit_cost: costInclTax(costEx),
        reference_type: 'opening_stock',
        reference_id: product.id,
        reason: 'Initial opening stock'
      });
    }

    return product;
  }

  async updateProduct(id, payload) {
    const update = {};
    if (payload.name !== undefined) update.name = payload.name.trim();
    if (payload.category_id !== undefined) update.category_id = payload.category_id || null;
    if (payload.brand !== undefined) update.brand = payload.brand.trim();
    if (payload.cost_ex_tax !== undefined) update.cost_ex_tax = round2(payload.cost_ex_tax);
    if (payload.wholesale_price !== undefined) update.wholesale_price = round2(payload.wholesale_price);
    if (payload.retail_price !== undefined) update.retail_price = round2(payload.retail_price);
    if (payload.min_stock !== undefined) update.min_stock = parseInt(payload.min_stock, 10) || 0;
    if (payload.is_active !== undefined) update.is_active = Boolean(payload.is_active);
    update.updated_at = new Date().toISOString();

    const [updated] = await this.db.update('products', `id=eq.${id}`, update);
    return updated;
  }

  async bulkImportProducts(csvText) {
    const lines = String(csvText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let added = 0;
    let skipped = 0;
    for (const line of lines) {
      const cols = line.split(',').map(c => c.trim());
      if (cols.length < 5) { skipped++; continue; }
      const [name, brand, costInclStr, wholesaleStr, retailStr, stockStr] = cols;
      if (!name || name.toLowerCase() === 'name') continue;
      const costIncl = parseFloat(costInclStr) || 0;
      const wholesale = parseFloat(wholesaleStr) || 0;
      const retail = parseFloat(retailStr) || 0;
      const stock = parseInt(stockStr, 10) || 0;
      if (!(costIncl > 0) || !(wholesale > 0) || !(retail > 0)) { skipped++; continue; }
      await this.createProduct({
        name,
        brand: brand || '',
        cost_ex_tax: round2(costIncl / (1 + VAT_RATE)),
        wholesale_price: wholesale,
        retail_price: retail,
        initial_shop_stock: Math.max(0, stock)
      });
      added++;
    }
    return { added, skipped };
  }

  // ---- Locations (Shop + Vehicles/Routes) ----
  async listLocations(actor = null) {
    const locs = await this.db.select('inventory_locations', 'order=is_default_shop.desc,name.asc');
    if (actor?.role === 'wholesale_staff') {
      if (actor.assigned_location_id) {
        return locs.filter(l => l.id === actor.assigned_location_id);
      }
      return locs.filter(l => l.location_type === 'vehicle');
    }
    return locs;
  }

  async createVehicleLocation({ name, salesman_name, phone = '' }) {
    if (!name?.trim() || !salesman_name?.trim()) {
      throw new Error('Vehicle name and salesman name are required');
    }
    const [loc] = await this.db.insert('inventory_locations', {
      name: name.trim(),
      location_type: 'vehicle',
      salesman_name: salesman_name.trim(),
      phone: phone.trim(),
      status: 'active',
      is_default_shop: false
    });
    return loc;
  }

  async updateVehicleLocation(id, payload) {
    const update = {};
    if (payload.name !== undefined) update.name = payload.name.trim();
    if (payload.salesman_name !== undefined) update.salesman_name = payload.salesman_name.trim();
    if (payload.phone !== undefined) update.phone = payload.phone.trim();
    if (payload.status !== undefined) update.status = payload.status;
    update.updated_at = new Date().toISOString();
    const [loc] = await this.db.update('inventory_locations', `id=eq.${id}`, update);
    return loc;
  }

  // ---- Inventory Balances, Movements, Transfers & Adjustments ----
  async listBalances(actor = null) {
    const bals = await this.db.select('inventory_balances', 'select=*');
    if (actor?.role === 'wholesale_staff' && actor.assigned_location_id) {
      return bals.filter(b => b.location_id === actor.assigned_location_id);
    }
    return bals;
  }

  async listMovements(limit = 200, actor = null) {
    const movs = await this.db.select('inventory_movements', `order=created_at.desc&limit=${limit}`);
    if (actor?.role === 'wholesale_staff' && actor.assigned_location_id) {
      return movs.filter(m => m.from_location_id === actor.assigned_location_id || m.to_location_id === actor.assigned_location_id);
    }
    return movs;
  }

  async transferStock(payload, actor = null) {
    const {
      idempotency_key,
      from_location_id,
      to_location_id,
      items,
      responsible_employee,
      transfer_date,
      reason
    } = payload;
    if (!from_location_id || !to_location_id || !Array.isArray(items) || !items.length) {
      throw new Error('Source location, destination location, and at least one item are required');
    }
    return this.db.rpc('rpc_transfer_stock', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_from_location_id: from_location_id,
      p_to_location_id: to_location_id,
      p_items: items,
      p_responsible_employee: responsible_employee || actor?.full_name || 'Staff',
      p_transfer_date: transfer_date || new Date().toISOString().split('T')[0],
      p_reason: reason || ''
    });
  }

  async adjustStock({ idempotency_key, product_id, location_id, delta, reason, movement_type = 'stock_adjustment' }) {
    return this.db.rpc('rpc_adjust_stock', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_product_id: product_id,
      p_location_id: location_id,
      p_delta: parseInt(delta, 10),
      p_reason: reason || 'Manual stock adjustment',
      p_movement_type: movement_type
    });
  }

  async loadVehicleStock({ idempotency_key, vehicle_location_id, items }) {
    return this.db.rpc('rpc_load_vehicle_stock', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_vehicle_location_id: vehicle_location_id,
      p_items: items
    });
  }

  async unloadVehicleStock({ idempotency_key, vehicle_location_id, items }) {
    return this.db.rpc('rpc_unload_vehicle_stock', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_vehicle_location_id: vehicle_location_id,
      p_items: items
    });
  }

  async updateVehicleItemPrice({ vehicle_location_id, product_id, selling_price }) {
    const price = round2(selling_price);
    if (!(price > 0)) throw new Error('Selling price must be greater than zero');
    const [updated] = await this.db.update(
      'inventory_balances',
      `location_id=eq.${vehicle_location_id}&product_id=eq.${product_id}`,
      { vehicle_selling_price: price, updated_at: new Date().toISOString() }
    );
    return updated;
  }

  // ---- POS Retail Sales ----
  async listRetailSales(limit = 200) {
    const sales = await this.db.select('retail_sales', `order=created_at.desc&limit=${limit}`);
    const items = await this.db.select('sale_items', 'sale_channel=eq.retail');
    const bySale = new Map();
    for (const it of items) {
      if (!bySale.has(it.retail_sale_id)) bySale.set(it.retail_sale_id, []);
      bySale.get(it.retail_sale_id).push(it);
    }
    return sales.map(s => ({ ...s, items: bySale.get(s.id) || [] }));
  }

  async createRetailSale(payload) {
    return this.db.rpc('rpc_create_retail_sale', {
      p_idempotency_key: payload.idempotency_key || crypto.randomUUID(),
      p_price_mode: payload.price_mode || 'retail',
      p_customer_id: payload.customer_id || null,
      p_customer_name: payload.customer_name || 'Walk-in',
      p_cash_amount: round2(payload.cash_amount || 0),
      p_mobile_amount: round2(payload.mobile_amount || 0),
      p_credit_amount: round2(payload.credit_amount || 0),
      p_items: payload.items || [],
      p_operator_label: payload.operator_label || 'Shop Counter'
    });
  }

  // ---- Wholesale Sales ----
  async listWholesaleSales(limit = 200, actor = null) {
    let q = `order=created_at.desc&limit=${limit}`;
    if (actor?.role === 'wholesale_staff' && actor.assigned_location_id) {
      q = `location_id=eq.${actor.assigned_location_id}&${q}`;
    }
    const sales = await this.db.select('wholesale_sales', q);
    const items = await this.db.select('sale_items', 'sale_channel=eq.wholesale');
    const bySale = new Map();
    for (const it of items) {
      if (!bySale.has(it.wholesale_sale_id)) bySale.set(it.wholesale_sale_id, []);
      bySale.get(it.wholesale_sale_id).push(it);
    }
    return sales.map(s => ({ ...this._sanitizeWholesaleSale(s, actor), items: bySale.get(s.id) || [] }));
  }

  async createWholesaleSale(payload, actor = null) {
    if (actor?.role === 'wholesale_staff' && actor.assigned_location_id && payload.vehicle_location_id !== actor.assigned_location_id) {
      throw this._forbidden('Wholesale staff can only record sales from their assigned vehicle/location');
    }
    const res = await this.db.rpc('rpc_create_wholesale_sale', {
      p_idempotency_key: payload.idempotency_key || crypto.randomUUID(),
      p_vehicle_location_id: payload.vehicle_location_id,
      p_customer_id: payload.customer_id || null,
      p_customer_name: payload.customer_name || 'Walk-in',
      p_cash_amount: round2(payload.cash_amount || 0),
      p_mobile_amount: round2(payload.mobile_amount || 0),
      p_credit_amount: round2(payload.credit_amount || 0),
      p_items: payload.items || []
    });
    if (res && res.sale) {
      res.sale = this._sanitizeWholesaleSale(res.sale, actor);
    }
    return res;
  }

  // ---- Returns ----
  async listReturns(channel = null) {
    const q = channel ? `channel=eq.${channel}&order=created_at.desc` : 'order=created_at.desc';
    return this.db.select('returns', q);
  }

  async submitReturn(payload) {
    const { channel, retail_sale_id = null, wholesale_sale_id = null, sale_item_id, quantity, reason, idempotency_key } = payload;
    const qty = parseInt(quantity, 10);
    if (!sale_item_id || !(qty > 0) || !reason?.trim()) {
      throw new Error('Sale item, valid quantity, and reason are required');
    }
    const [saleItem] = await this.db.select('sale_items', `id=eq.${sale_item_id}`);
    if (!saleItem) throw new Error('Sale item not found');
    const remaining = saleItem.quantity - saleItem.returned_qty;
    if (qty > remaining) throw new Error(`Only ${remaining} unit(s) remain returnable`);

    const shop = await this.getShopLocation();
    let locationId = shop.id;
    let customerId = null;
    if (channel === 'wholesale') {
      const [ws] = await this.db.select('wholesale_sales', `id=eq.${wholesale_sale_id}`);
      locationId = ws?.location_id || shop.id;
      customerId = ws?.customer_id || null;
    } else {
      const [rs] = await this.db.select('retail_sales', `id=eq.${retail_sale_id}`);
      customerId = rs?.customer_id || null;
    }

    const [created] = await this.db.insert('returns', {
      channel,
      retail_sale_id,
      wholesale_sale_id,
      sale_item_id,
      product_id: saleItem.product_id,
      location_id: locationId,
      customer_id: customerId,
      quantity: qty,
      unit_price: saleItem.unit_price,
      unit_cost: saleItem.unit_cost,
      reason: reason.trim(),
      status: 'pending',
      idempotency_key: idempotency_key || crypto.randomUUID()
    });
    return created;
  }

  async decideReturn(id, decision) {
    return this.db.rpc('rpc_decide_return', {
      p_return_id: id,
      p_decision: decision
    });
  }

  // ---- Customers & Ledgers ----
  async listCustomers() {
    return this.db.select('customers', 'order=name.asc');
  }

  async createCustomer(payload) {
    if (!payload.name?.trim()) throw new Error('Customer name is required');
    const [created] = await this.db.insert('customers', {
      name: payload.name.trim(),
      id_number: (payload.id_number || '').trim(),
      phone: (payload.phone || '').trim(),
      customer_type: payload.customer_type || 'retail',
      preferred_location_id: payload.preferred_location_id || null,
      last_visit: new Date().toISOString().split('T')[0]
    });
    return created;
  }

  async updateCustomer(id, payload) {
    const update = { updated_at: new Date().toISOString() };
    if (payload.name !== undefined) update.name = payload.name.trim();
    if (payload.id_number !== undefined) update.id_number = payload.id_number.trim();
    if (payload.phone !== undefined) update.phone = payload.phone.trim();
    if (payload.customer_type !== undefined) update.customer_type = payload.customer_type;
    const [updated] = await this.db.update('customers', `id=eq.${id}`, update);
    return updated;
  }

  async getCustomerLedger(customerId) {
    return this.db.select('customer_ledgers', `customer_id=eq.${customerId}&order=created_at.desc`);
  }

  async recordCustomerPayment(customerId, { amount, method = 'cash', channel = 'retail', notes = '', idempotency_key }) {
    const amt = round2(amount);
    if (!(amt > 0)) throw new Error('Payment amount must be greater than zero');
    const [cust] = await this.db.select('customers', `id=eq.${customerId}`);
    if (!cust) throw new Error('Customer not found');
    if (amt > Number(cust.credit_balance)) {
      throw new Error(`Payment (${amt}) exceeds current balance (${cust.credit_balance})`);
    }
    const newBal = round2(Number(cust.credit_balance) - amt);
    await this.db.update('customers', `id=eq.${customerId}`, {
      credit_balance: newBal,
      total_paid: round2(Number(cust.total_paid) + amt),
      updated_at: new Date().toISOString()
    });
    await this.db.insert('payments', {
      payment_scope: 'customer_debt',
      customer_id: customerId,
      method,
      amount: amt,
      notes,
      idempotency_key: idempotency_key || crypto.randomUUID()
    });
    await this.db.insert('customer_ledgers', {
      customer_id: customerId,
      channel,
      entry_type: 'payment',
      debit_amount: 0,
      credit_amount: amt,
      running_balance: newBal,
      notes: notes || `Debt payment (${method})`
    });
    const shop = await this.getShopLocation();
    await this.db.insert('cash_events', {
      scope: 'shop',
      location_id: shop.id,
      account: method === 'mobile_money' ? 'mobile_money' : 'cash',
      direction: 'in',
      event_type: 'debt_payment',
      amount: amt,
      reference_id: customerId,
      notes: `${cust.name} debt payment`
    });
    return { customer_id: customerId, new_balance: newBal };
  }

  // ---- Suppliers & Purchases ----
  async listSuppliers() {
    return this.db.select('suppliers', 'order=name.asc');
  }

  async createSupplier({ name, contact = '', balance_owed = 0 }) {
    if (!name?.trim()) throw new Error('Supplier name is required');
    const [created] = await this.db.insert('suppliers', {
      name: name.trim(),
      contact: contact.trim(),
      balance_owed: round2(balance_owed)
    });
    return created;
  }

  async paySupplier(supplierId, { amount, method = 'cash', notes = '', idempotency_key }) {
    const amt = round2(amount);
    if (!(amt > 0)) throw new Error('Payment amount must be greater than zero');
    const [sup] = await this.db.select('suppliers', `id=eq.${supplierId}`);
    if (!sup) throw new Error('Supplier not found');
    if (amt > Number(sup.balance_owed)) throw new Error('Payment exceeds supplier balance');

    const newBal = round2(Number(sup.balance_owed) - amt);
    await this.db.update('suppliers', `id=eq.${supplierId}`, {
      balance_owed: newBal,
      updated_at: new Date().toISOString()
    });
    await this.db.insert('payments', {
      payment_scope: 'supplier_payment',
      supplier_id: supplierId,
      method,
      amount: amt,
      notes,
      idempotency_key: idempotency_key || crypto.randomUUID()
    });
    const shop = await this.getShopLocation();
    await this.db.insert('cash_events', {
      scope: 'shop',
      location_id: shop.id,
      account: method === 'mobile_money' ? 'mobile_money' : 'cash',
      direction: 'out',
      event_type: 'supplier_payment',
      amount: amt,
      reference_id: supplierId,
      notes: `Paid supplier ${sup.name}`
    });
    return { supplier_id: supplierId, new_balance: newBal };
  }

  async listPurchases(limit = 100) {
    return this.db.select('purchases', `order=created_at.desc&limit=${limit}`);
  }

  async receivePurchase(payload) {
    return this.db.rpc('rpc_receive_purchase', {
      p_idempotency_key: payload.idempotency_key || crypto.randomUUID(),
      p_supplier_id: payload.supplier_id,
      p_receipt_no: payload.receipt_no || '',
      p_amount_paid: round2(payload.amount_paid || 0),
      p_payment_method: payload.payment_method || 'cash',
      p_items: payload.items || []
    });
  }

  // ---- Settlements, Commissions, Expenses & Cash Events ----
  async listSettlements(actor = null) {
    let q = 'order=settled_at.desc';
    if (actor?.role === 'wholesale_staff' && actor.assigned_location_id) {
      q = `location_id=eq.${actor.assigned_location_id}&${q}`;
    }
    const rows = await this.db.select('settlements', q);
    return rows.map(r => this._sanitizeSettlement(r, actor));
  }

  async recordSettlement(payload) {
    return this.db.rpc('rpc_record_settlement', {
      p_idempotency_key: payload.idempotency_key || crypto.randomUUID(),
      p_vehicle_location_id: payload.vehicle_location_id,
      p_amount_received: round2(payload.amount_received || 0)
    });
  }

  async listCommissions(actor = null) {
    if (!this._isAdmin(actor)) {
      throw this._forbidden('Commission information is strictly confidential to administrators');
    }
    return this.db.select('commissions', 'order=salesman_name.asc');
  }

  async payCommission(commissionId, { amount, method = 'cash', notes = '', idempotency_key }) {
    const amt = round2(amount);
    if (!(amt > 0)) throw new Error('Payout amount must be greater than zero');
    const [comm] = await this.db.select('commissions', `id=eq.${commissionId}`);
    if (!comm) throw new Error('Commission record not found');

    const [updated] = await this.db.update('commissions', `id=eq.${commissionId}`, {
      payments_made: round2(Number(comm.payments_made) + amt),
      balance_due: round2(Number(comm.balance_due) - amt),
      updated_at: new Date().toISOString()
    });
    await this.db.insert('payments', {
      payment_scope: 'commission_payout',
      salesman_name: comm.salesman_name,
      method,
      amount: amt,
      notes,
      idempotency_key: idempotency_key || crypto.randomUUID()
    });
    return updated;
  }

  async deductCommissionDebt(commissionId, { amount }) {
    const amt = round2(amount);
    if (!(amt > 0)) throw new Error('Deduction amount must be greater than zero');
    const [comm] = await this.db.select('commissions', `id=eq.${commissionId}`);
    if (!comm) throw new Error('Commission record not found');
    const owed = round2(Number(comm.debt_owed) - Number(comm.debt_paid));
    if (amt > owed) throw new Error(`Amount exceeds owed debt (${owed})`);

    const [updated] = await this.db.update('commissions', `id=eq.${commissionId}`, {
      debt_paid: round2(Number(comm.debt_paid) + amt),
      balance_due: round2(Number(comm.balance_due) - amt),
      updated_at: new Date().toISOString()
    });
    return updated;
  }

  async listExpenses(scope = null) {
    const q = scope ? `scope=eq.${scope}&order=created_at.desc` : 'order=created_at.desc';
    return this.db.select('expenses', q);
  }

  async recordExpense(payload) {
    const amt = round2(payload.amount);
    if (!(amt > 0) || !payload.description?.trim()) {
      throw new Error('Description and valid amount are required');
    }
    const scope = payload.scope || 'shop';
    const method = payload.payment_method || 'cash';
    const shop = await this.getShopLocation();
    const locationId = payload.location_id || shop.id;

    const [created] = await this.db.insert('expenses', {
      scope,
      location_id: locationId,
      category: (payload.category || 'general').trim(),
      description: payload.description.trim(),
      amount: amt,
      payment_method: method,
      idempotency_key: payload.idempotency_key || crypto.randomUUID()
    });

    if (scope === 'shop') {
      await this.db.insert('cash_events', {
        scope: 'shop',
        location_id: shop.id,
        account: method === 'mobile_money' ? 'mobile_money' : 'cash',
        direction: 'out',
        event_type: 'expense',
        amount: amt,
        reference_id: created.id,
        notes: payload.description.trim()
      });
    }
    return created;
  }

  async listCashEvents(limit = 200) {
    return this.db.select('cash_events', `order=created_at.desc&limit=${limit}`);
  }

  async recordCashEvent(payload) {
    const amt = round2(payload.amount);
    if (!(amt > 0)) throw new Error('Amount must be greater than zero');
    const [created] = await this.db.insert('cash_events', {
      scope: payload.scope || 'shop',
      location_id: payload.location_id || null,
      account: payload.account || 'cash',
      direction: payload.direction || 'in',
      event_type: payload.event_type || 'manual_adjustment',
      amount: amt,
      notes: (payload.notes || '').trim(),
      idempotency_key: payload.idempotency_key || crypto.randomUUID()
    });
    return created;
  }

  async getCashBalances() {
    const events = await this.db.select('cash_events', 'scope=eq.shop');
    let cash = 0;
    let mobile_money = 0;
    for (const ev of events) {
      const sign = ev.direction === 'in' ? 1 : -1;
      if (ev.account === 'cash') cash += sign * Number(ev.amount);
      else if (ev.account === 'mobile_money') mobile_money += sign * Number(ev.amount);
    }
    return { cash: round2(cash), mobile_money: round2(mobile_money) };
  }

  // ---- Reports & Analytics (Calculated from actual database records) ----
  async getReports({ from = null, to = null } = {}, actor = null) {
    const role = actor?.role || 'administrator';
    if (role === 'retail_cashier') {
      throw this._forbidden('Reports are restricted for retail cashiers');
    }
    const [
      retailSales,
      wholesaleSales,
      saleItems,
      expenses,
      returns,
      products,
      balances,
      locations,
      customers,
      suppliers,
      commissions,
      cashBalances
    ] = await Promise.all([
      this.db.select('retail_sales', 'select=*'),
      this.db.select('wholesale_sales', 'select=*'),
      this.db.select('sale_items', 'select=*'),
      this.db.select('expenses', 'select=*'),
      this.db.select('returns', 'select=*'),
      this.db.select('products', 'select=*'),
      this.db.select('inventory_balances', 'select=*'),
      this.db.select('inventory_locations', 'select=*'),
      this.db.select('customers', 'select=*'),
      this.db.select('suppliers', 'select=*'),
      this.db.select('commissions', 'select=*'),
      this.getCashBalances()
    ]);

    const inRange = (dateStr) => {
      if (!from && !to) return true;
      const d = String(dateStr || '').slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    };

    const rSales = retailSales.filter(s => s.status !== 'revoked' && inRange(s.sale_date));
    const wSales = wholesaleSales.filter(s => s.status !== 'revoked' && inRange(s.sale_date));
    const exps = expenses.filter(e => inRange(e.expense_date));
    const rets = returns.filter(r => r.status === 'approved' && inRange(r.return_date));

    const rSaleIds = new Set(rSales.map(s => s.id));
    const wSaleIds = new Set(wSales.map(s => s.id));

    let retailRevenue = 0;
    let retailCash = 0;
    let retailMobile = 0;
    let retailCredit = 0;
    for (const s of rSales) {
      retailRevenue += Number(s.net_total);
      retailCash += Number(s.cash_amount);
      retailMobile += Number(s.mobile_amount);
      retailCredit += Number(s.credit_amount);
    }

    let wholesaleRevenue = 0;
    let wholesaleCost = 0;
    let wholesaleCash = 0;
    let wholesaleMobile = 0;
    let wholesaleCredit = 0;
    let wholesaleCommission = 0;
    for (const s of wSales) {
      wholesaleRevenue += Number(s.total);
      wholesaleCost += Number(s.cost);
      wholesaleCash += Number(s.cash_amount);
      wholesaleMobile += Number(s.mobile_amount);
      wholesaleCredit += Number(s.credit_amount);
      wholesaleCommission += Number(s.commission);
    }

    let retailGrossProfit = 0;
    const itemVolumes = new Map();
    for (const it of saleItems) {
      const inRet = it.sale_channel === 'retail' && rSaleIds.has(it.retail_sale_id);
      const inWh = it.sale_channel === 'wholesale' && wSaleIds.has(it.wholesale_sale_id);
      if (!inRet && !inWh) continue;
      const netQty = Math.max(0, Number(it.quantity) - Number(it.returned_qty || 0));
      itemVolumes.set(it.product_id, (itemVolumes.get(it.product_id) || 0) + netQty);
      if (inRet) {
        retailGrossProfit += (Number(it.unit_price) - Number(it.unit_cost)) * netQty;
      }
    }

    const wholesaleGrossProfit = wholesaleRevenue - wholesaleCost;
    const totalExpenses = exps.reduce((sum, e) => sum + Number(e.amount), 0);
    const totalRevenue = round2(retailRevenue + wholesaleRevenue);
    const totalGrossProfit = round2(retailGrossProfit + wholesaleGrossProfit);
    const totalNetProfit = round2(totalGrossProfit - totalExpenses - wholesaleCommission);

    const shopLoc = locations.find(l => l.is_default_shop);
    let shopStockValue = 0;
    let vehicleStockValue = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    const prodMap = new Map(products.map(p => [p.id, p]));
    const shopQtyByProd = new Map();
    for (const b of balances) {
      const p = prodMap.get(b.product_id);
      if (!p) continue;
      const val = Number(b.quantity) * costInclTax(p.cost_ex_tax);
      if (shopLoc && b.location_id === shopLoc.id) {
        shopStockValue += val;
        shopQtyByProd.set(b.product_id, Number(b.quantity));
      } else {
        vehicleStockValue += val;
      }
    }
    for (const p of products) {
      const q = shopQtyByProd.get(p.id) || 0;
      if (q <= 0) outOfStockCount++;
      else if (q <= p.min_stock) lowStockCount++;
    }

    const totalCustomerDebt = customers.reduce((s, c) => s + Number(c.credit_balance), 0);
    const totalSupplierOwed = suppliers.reduce((s, sup) => s + Number(sup.balance_owed), 0);
    const totalCommissionDue = commissions.reduce((s, c) => s + Number(c.balance_due), 0);

    const productPerformance = products.map(p => ({
      id: p.id,
      part_number: p.part_number,
      name: p.name,
      shop_stock: shopQtyByProd.get(p.id) || 0,
      min_stock: p.min_stock,
      sold_qty: itemVolumes.get(p.id) || 0
    }));

    const base = {
      revenue: {
        total: totalRevenue,
        retail: round2(retailRevenue),
        wholesale: round2(wholesaleRevenue)
      },
      payments: {
        retail: { cash: round2(retailCash), mobile_money: round2(retailMobile), credit: round2(retailCredit) },
        wholesale: { cash: round2(wholesaleCash), mobile_money: round2(wholesaleMobile), credit: round2(wholesaleCredit) }
      },
      inventory: {
        total_products: products.length,
        shop_stock_value: round2(shopStockValue),
        vehicle_stock_value: round2(vehicleStockValue),
        low_stock_count: lowStockCount,
        out_of_stock_count: outOfStockCount
      },
      counts: {
        retail_sales: rSales.length,
        wholesale_sales: wSales.length,
        approved_returns: rets.length
      },
      fast_moving: [...productPerformance].sort((a, b) => b.sold_qty - a.sold_qty).slice(0, 5),
      slow_moving: [...productPerformance].sort((a, b) => a.sold_qty - b.sold_qty).slice(0, 5)
    };

    if (role === 'administrator') {
      base.profit = {
        retail_gross: round2(retailGrossProfit),
        wholesale_gross: round2(wholesaleGrossProfit),
        total_gross: totalGrossProfit,
        expenses: round2(totalExpenses),
        commissions: round2(wholesaleCommission),
        net: totalNetProfit
      };
      base.balances = {
        cash_drawer: cashBalances.cash,
        mobile_money: cashBalances.mobile_money,
        customer_credit_owed: round2(totalCustomerDebt),
        supplier_balance_owed: round2(totalSupplierOwed),
        commission_balance_due: round2(totalCommissionDue)
      };
    } else if (role === 'inventory_manager') {
      base.balances = {
        supplier_balance_owed: round2(totalSupplierOwed)
      };
    } else if (role === 'wholesale_staff') {
      const scopedSales = actor.assigned_location_id
        ? wSales.filter(s => s.location_id === actor.assigned_location_id)
        : wSales;
      base.revenue = {
        total: round2(scopedSales.reduce((sum, s) => sum + Number(s.total), 0)),
        retail: 0,
        wholesale: round2(scopedSales.reduce((sum, s) => sum + Number(s.total), 0))
      };
      base.payments = {
        retail: { cash: 0, mobile_money: 0, credit: 0 },
        wholesale: {
          cash: round2(scopedSales.reduce((sum, s) => sum + Number(s.cash_amount), 0)),
          mobile_money: round2(scopedSales.reduce((sum, s) => sum + Number(s.mobile_amount), 0)),
          credit: round2(scopedSales.reduce((sum, s) => sum + Number(s.credit_amount), 0))
        }
      };
      base.counts = {
        retail_sales: 0,
        wholesale_sales: scopedSales.length,
        approved_returns: 0
      };
    }

    return base;
  }

  // ---- Audit Logs (Administrator only) ----
  async listAuditLogs(actor = null, limit = 200) {
    if (!this._isAdmin(actor)) {
      throw this._forbidden('Audit logs are restricted to administrators');
    }
    return this.db.select('audit_records', `order=created_at.desc&limit=${limit}`);
  }

  // ---- Staff Management (Administrator only) ----
  async countStaffProfiles() {
    const rows = await this.db.select('staff_profiles', 'select=id');
    return rows.length;
  }

  async getStaffProfileById(id) {
    const rows = await this.db.select('staff_profiles', `id=eq.${id}&limit=1`);
    return rows[0] || null;
  }

  async listStaffProfiles(actor = null) {
    if (!this._isAdmin(actor)) {
      throw this._forbidden('Staff management is restricted to administrators');
    }
    return this.db.select('staff_profiles', 'order=created_at.asc');
  }

  async bootstrapFirstAdmin({ email, password, full_name, phone = '' }) {
    const existing = await this.countStaffProfiles();
    if (existing > 0) {
      throw this._forbidden('Initial administrator has already been configured');
    }
    if (!email?.trim() || !password || password.length < 6 || !full_name?.trim()) {
      throw new Error('Full name, valid email, and password (min 6 chars) are required');
    }
    const cleanEmail = email.trim().toLowerCase();
    let userId = null;
    try {
      const authRes = await this.db.adminCreateUser({
        email: cleanEmail,
        password,
        full_name: full_name.trim()
      });
      userId = authRes?.id || authRes?.user?.id;
    } catch (err) {
      if (String(err.message || '').toLowerCase().includes('already') && typeof this.db.adminFindUserByEmail === 'function') {
        const existingAuth = await this.db.adminFindUserByEmail(cleanEmail);
        if (existingAuth?.id) {
          await this.db.adminUpdateUser(existingAuth.id, { password, email_confirm: true });
          userId = existingAuth.id;
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }
    if (!userId) throw new Error('Failed to create Supabase Auth administrator user');
    const [profile] = await this.db.insert('staff_profiles', {
      id: userId,
      email: email.trim().toLowerCase(),
      full_name: full_name.trim(),
      phone: phone.trim(),
      role: 'administrator',
      department: 'Management',
      is_active: true
    });
    await this.db.insert('audit_records', {
      entity_type: 'staff_profile',
      entity_id: userId,
      action: 'bootstrap_admin',
      actor: full_name.trim(),
      details: { email: profile.email, role: 'administrator' }
    });
    return profile;
  }

  async createStaffMember(actor, payload) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can create staff accounts');
    const { email, password, full_name, phone = '', role, department = 'Operations', assigned_location_id = null } = payload;
    if (!email?.trim() || !password || password.length < 6 || !full_name?.trim()) {
      throw new Error('Full name, email, and password (min 6 characters) are required');
    }
    const validRoles = ['administrator', 'wholesale_staff', 'retail_cashier', 'inventory_manager'];
    if (!validRoles.includes(role)) {
      throw new Error('Invalid staff role');
    }
    const authRes = await this.db.adminCreateUser({
      email: email.trim().toLowerCase(),
      password,
      full_name: full_name.trim()
    });
    const userId = authRes?.id || authRes?.user?.id;
    if (!userId) throw new Error('Failed to create Supabase Auth user');

    const [profile] = await this.db.insert('staff_profiles', {
      id: userId,
      email: email.trim().toLowerCase(),
      full_name: full_name.trim(),
      phone: phone.trim(),
      role,
      department: department.trim() || 'Operations',
      assigned_location_id: assigned_location_id || null,
      is_active: true
    });
    await this.db.insert('audit_records', {
      entity_type: 'staff_profile',
      entity_id: userId,
      action: 'create',
      actor: actor.full_name,
      details: { email: profile.email, role, department: profile.department }
    });
    return profile;
  }

  async updateStaffMember(actor, id, payload) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can update staff accounts');
    const update = { updated_at: new Date().toISOString() };
    if (payload.full_name !== undefined) update.full_name = payload.full_name.trim();
    if (payload.phone !== undefined) update.phone = payload.phone.trim();
    if (payload.role !== undefined) update.role = payload.role;
    if (payload.department !== undefined) update.department = payload.department.trim();
    if (payload.assigned_location_id !== undefined) update.assigned_location_id = payload.assigned_location_id || null;
    if (payload.is_active !== undefined) update.is_active = Boolean(payload.is_active);
    const [updated] = await this.db.update('staff_profiles', `id=eq.${id}`, update);
    if (payload.new_password && payload.new_password.length >= 6) {
      await this.db.adminUpdateUser(id, { password: payload.new_password });
    }
    await this.db.insert('audit_records', {
      entity_type: 'staff_profile',
      entity_id: id,
      action: 'update',
      actor: actor.full_name,
      details: update
    });
    return updated;
  }

  // ---- Internal Staff Messaging (Amani Messages) ----
  async getUnreadMessageCount(actor) {
    if (!actor?.id) return 0;
    if (actor.role === 'administrator') {
      const rows = await this.db.select('staff_conversations', 'select=unread_by_admin');
      return rows.reduce((s, r) => s + Number(r.unread_by_admin || 0), 0);
    }
    const rows = await this.db.select('staff_conversations', `employee_id=eq.${actor.id}&select=unread_by_employee`);
    return rows.reduce((s, r) => s + Number(r.unread_by_employee || 0), 0);
  }

  async listConversations(actor, filters = {}) {
    const isAdmin = actor.role === 'administrator';
    const q = isAdmin
      ? 'order=last_message_at.desc'
      : `employee_id=eq.${actor.id}&order=last_message_at.desc`;
    let convs = await this.db.select('staff_conversations', q);

    const profiles = isAdmin
      ? await this.db.select('staff_profiles', 'select=id,full_name,email,role,department')
      : [actor];
    const pMap = new Map(profiles.map(p => [p.id, p]));

    let enriched = convs.map(c => {
      const emp = pMap.get(c.employee_id) || {};
      return {
        ...c,
        employee_name: emp.full_name || 'Staff Member',
        employee_email: emp.email || '',
        employee_role: emp.role || '',
        employee_department: emp.department || ''
      };
    });

    if (filters.category) {
      enriched = enriched.filter(c => c.category === filters.category);
    }
    if (filters.status) {
      enriched = enriched.filter(c => c.status === filters.status);
    }
    if (isAdmin && filters.employee_id) {
      enriched = enriched.filter(c => c.employee_id === filters.employee_id);
    }
    if (filters.search) {
      const term = filters.search.toLowerCase();
      enriched = enriched.filter(c =>
        (c.subject || '').toLowerCase().includes(term) ||
        (c.last_message_preview || '').toLowerCase().includes(term) ||
        (c.employee_name || '').toLowerCase().includes(term) ||
        (c.category || '').toLowerCase().includes(term)
      );
    }
    return enriched;
  }

  async createConversation(actor, { subject = '', category = 'General', body }) {
    const validCategories = ['Stock Issue', 'Customer Issue', 'Payment Issue', 'Technical Support', 'General'];
    if (!validCategories.includes(category)) {
      throw new Error('Invalid message category');
    }
    if (!body?.trim()) {
      throw new Error('Message body is required');
    }
    const now = new Date().toISOString();
    const preview = body.trim().slice(0, 140);
    const [conv] = await this.db.insert('staff_conversations', {
      employee_id: actor.id,
      subject: subject.trim() || `${category} Inquiry`,
      category,
      status: 'Open',
      last_message_at: now,
      last_message_preview: preview,
      unread_by_admin: 1,
      unread_by_employee: 0
    });
    const [msg] = await this.db.insert('staff_messages', {
      conversation_id: conv.id,
      sender_id: actor.id,
      sender_name: actor.full_name,
      sender_role: actor.role,
      body: body.trim()
    });
    return { conversation: conv, message: msg };
  }

  async listMessages(actor, conversationId) {
    const [conv] = await this.db.select('staff_conversations', `id=eq.${conversationId}&limit=1`);
    if (!conv) throw new Error('Conversation not found');
    if (actor.role !== 'administrator' && conv.employee_id !== actor.id) {
      throw this._forbidden('You can only view your own conversations');
    }
    const messages = await this.db.select('staff_messages', `conversation_id=eq.${conversationId}&order=created_at.asc`);
    if (actor.role === 'administrator' && Number(conv.unread_by_admin) > 0) {
      await this.db.update('staff_conversations', `id=eq.${conversationId}`, { unread_by_admin: 0 });
    } else if (actor.role !== 'administrator' && Number(conv.unread_by_employee) > 0) {
      await this.db.update('staff_conversations', `id=eq.${conversationId}`, { unread_by_employee: 0 });
    }
    return { conversation: conv, messages };
  }

  async sendMessage(actor, conversationId, body) {
    if (!body?.trim()) throw new Error('Message cannot be empty');
    const [conv] = await this.db.select('staff_conversations', `id=eq.${conversationId}&limit=1`);
    if (!conv) throw new Error('Conversation not found');
    if (actor.role !== 'administrator' && conv.employee_id !== actor.id) {
      throw this._forbidden('You cannot post to another employee conversation');
    }
    const now = new Date().toISOString();
    const [msg] = await this.db.insert('staff_messages', {
      conversation_id: conversationId,
      sender_id: actor.id,
      sender_name: actor.full_name,
      sender_role: actor.role,
      body: body.trim()
    });
    const convUpdate = {
      last_message_at: now,
      last_message_preview: body.trim().slice(0, 140),
      updated_at: now
    };
    if (actor.role === 'administrator') {
      convUpdate.unread_by_employee = Number(conv.unread_by_employee || 0) + 1;
      convUpdate.unread_by_admin = 0;
    } else {
      convUpdate.unread_by_admin = Number(conv.unread_by_admin || 0) + 1;
      convUpdate.unread_by_employee = 0;
    }
    await this.db.update('staff_conversations', `id=eq.${conversationId}`, convUpdate);
    return msg;
  }

  async updateConversationStatus(actor, conversationId, status) {
    if (!this._isAdmin(actor)) {
      throw this._forbidden('Only administrators can change conversation status');
    }
    if (!['Open', 'In Progress', 'Resolved'].includes(status)) {
      throw new Error('Status must be Open, In Progress, or Resolved');
    }
    const [updated] = await this.db.update('staff_conversations', `id=eq.${conversationId}`, {
      status,
      updated_at: new Date().toISOString()
    });
    return updated;
  }

  // ---- Wholesale Stock Control: Read-Only Shop Stock ----
  async getShopStockForWholesale() {
    const shop = await this.getShopLocation();
    const [products, balances, categories] = await Promise.all([
      this.db.select('products', 'is_active=eq.true&order=name.asc'),
      this.db.select('inventory_balances', `location_id=eq.${shop.id}`),
      this.db.select('categories', 'order=name.asc')
    ]);
    const balMap = new Map(balances.map(b => [b.product_id, Number(b.quantity)]));
    const catMap = new Map(categories.map(c => [c.id, c.name]));
    return products.map(p => ({
      id: p.id,
      part_number: p.part_number,
      code: p.code,
      name: p.name,
      brand: p.brand,
      category_name: catMap.get(p.category_id) || 'General',
      wholesale_price: Number(p.wholesale_price),
      shop_stock: balMap.get(p.id) || 0
    }));
  }

  // ---- Stock Requests (Wholesaler requests -> Admin reviews/approves -> Admin physically issues) ----
  async listStockRequests(actor) {
    const isAdmin = this._isAdmin(actor);
    const q = isAdmin ? 'order=created_at.desc' : `requester_id=eq.${actor.id}&order=created_at.desc`;
    const [reqs, items, shop] = await Promise.all([
      this.db.select('stock_requests', q),
      this.db.select('stock_request_items', 'select=*'),
      this.getShopLocation()
    ]);
    const shopBals = isAdmin ? await this.db.select('inventory_balances', `location_id=eq.${shop.id}`) : [];
    const balMap = new Map(shopBals.map(b => [b.product_id, Number(b.quantity)]));
    const byReq = new Map();
    for (const it of items) {
      if (!byReq.has(it.request_id)) byReq.set(it.request_id, []);
      byReq.get(it.request_id).push({
        ...it,
        shop_available: isAdmin ? (balMap.get(it.product_id) || 0) : undefined
      });
    }
    return reqs.map(r => ({ ...r, items: byReq.get(r.id) || [] }));
  }

  async createStockRequest(actor, payload) {
    const { vehicle_location_id, notes = '', items = [], idempotency_key } = payload;
    const vehId = (actor?.role === 'wholesale_staff' && actor.assigned_location_id)
      ? actor.assigned_location_id
      : vehicle_location_id;
    if (!vehId) throw new Error('Assigned vehicle location is required');
    if (!Array.isArray(items) || !items.length) throw new Error('Select at least one product');

    const reqNo = await this.db.rpc('next_control_no', { p_key: 'stock_request', p_prefix: 'SRQ' });
    const [created] = await this.db.insert('stock_requests', {
      request_no: typeof reqNo === 'string' ? reqNo : `SRQ-${Date.now().toString().slice(-5)}`,
      requester_id: actor.id,
      requester_name: actor.full_name,
      vehicle_location_id: vehId,
      status: 'Pending',
      notes: notes.trim(),
      idempotency_key: idempotency_key || crypto.randomUUID()
    });

    const prods = await this.db.select('products', 'select=id,name');
    const pMap = new Map(prods.map(p => [p.id, p.name]));
    for (const it of items) {
      const qty = parseInt(it.quantity, 10);
      if (!(qty > 0)) throw new Error('Requested quantity must be greater than zero');
      await this.db.insert('stock_request_items', {
        request_id: created.id,
        product_id: it.product_id,
        product_name: pMap.get(it.product_id) || it.product_name || 'Part',
        requested_qty: qty,
        approved_qty: 0,
        issued_qty: 0,
        rejected_qty: 0,
        status: 'Pending'
      });
    }
    await this.db.insert('audit_records', {
      entity_type: 'stock_request',
      entity_id: created.id,
      action: 'create',
      actor: actor.full_name,
      details: { request_no: created.request_no, items_count: items.length }
    });
    return created;
  }

  async reviewStockRequest(actor, requestId, { items = [] }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can approve or reject stock requests');
    const [req] = await this.db.select('stock_requests', `id=eq.${requestId}&limit=1`);
    if (!req) throw new Error('Stock request not found');
    const existingItems = await this.db.select('stock_request_items', `request_id=eq.${requestId}`);
    const itemMap = new Map(existingItems.map(i => [i.id, i]));

    let totalApproved = 0;
    let totalRejected = 0;
    const now = new Date().toISOString();

    for (const it of items) {
      const cur = itemMap.get(it.item_id);
      if (!cur) continue;
      const appQty = Math.max(0, Math.min(cur.requested_qty, parseInt(it.approved_qty, 10) || 0));
      const rejQty = cur.requested_qty - appQty;
      totalApproved += appQty;
      totalRejected += rejQty;
      const itemStatus = appQty === 0 ? 'Rejected' : rejQty > 0 ? 'Partially Approved' : 'Approved';
      await this.db.update('stock_request_items', `id=eq.${cur.id}`, {
        approved_qty: appQty,
        rejected_qty: rejQty,
        rejection_reason: (it.rejection_reason || '').trim(),
        status: itemStatus,
        updated_at: now
      });
    }

    const reqStatus = totalApproved === 0 ? 'Rejected' : totalRejected > 0 ? 'Partially Approved' : 'Approved';
    const [updated] = await this.db.update('stock_requests', `id=eq.${requestId}`, {
      status: reqStatus,
      approved_by: actor.full_name,
      approved_at: now,
      updated_at: now
    });
    await this.db.insert('audit_records', {
      entity_type: 'stock_request',
      entity_id: requestId,
      action: 'review',
      actor: actor.full_name,
      details: { request_no: req.request_no, status: reqStatus, totalApproved, totalRejected }
    });
    return updated;
  }

  async issueStockRequest(actor, requestId, { items = [], idempotency_key }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can issue physical stock');
    return this.db.rpc('rpc_issue_stock_request', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_request_id: requestId,
      p_issued_by_name: actor.full_name,
      p_items: items
    });
  }

  // ---- Wholesale Orders, Fulfilment & Customer Collections ----
  async listWholesaleOrders(actor) {
    const isAdmin = this._isAdmin(actor);
    const q = isAdmin ? 'order=created_at.desc' : `salesperson_id=eq.${actor.id}&order=created_at.desc`;
    const [orders, items, collections, shop] = await Promise.all([
      this.db.select('wholesale_orders', q),
      this.db.select('wholesale_order_items', 'select=*'),
      this.db.select('customer_collections', 'order=created_at.desc'),
      this.getShopLocation()
    ]);
    const shopBals = isAdmin ? await this.db.select('inventory_balances', `location_id=eq.${shop.id}`) : [];
    const balMap = new Map(shopBals.map(b => [b.product_id, Number(b.quantity)]));

    const itemsByOrder = new Map();
    for (const it of items) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id).push({
        ...it,
        shop_available: isAdmin ? (balMap.get(it.product_id) || 0) : undefined
      });
    }
    const colsByOrder = new Map();
    for (const c of collections) {
      if (!colsByOrder.has(c.order_id)) colsByOrder.set(c.order_id, []);
      colsByOrder.get(c.order_id).push(c);
    }
    return orders.map(o => ({
      ...o,
      items: itemsByOrder.get(o.id) || [],
      collections: colsByOrder.get(o.id) || []
    }));
  }

  async createWholesaleOrder(actor, payload) {
    const { customer_id = null, customer_name = 'Walk-in', vehicle_location_id = null, notes = '', submit = false, items = [], idempotency_key } = payload;
    if (!Array.isArray(items) || !items.length) throw new Error('Add at least one product to the order');
    const vehId = (actor?.role === 'wholesale_staff' && actor.assigned_location_id)
      ? actor.assigned_location_id
      : vehicle_location_id;

    const prods = await this.db.select('products', 'select=id,name,wholesale_price');
    const pMap = new Map(prods.map(p => [p.id, p]));
    let total = 0;
    const prepared = items.map(it => {
      const p = pMap.get(it.product_id);
      if (!p) throw new Error('Product not found');
      const qty = parseInt(it.quantity, 10);
      if (!(qty > 0)) throw new Error('Quantity must be greater than zero');
      const price = round2(it.unit_price ?? p.wholesale_price);
      total += qty * price;
      return { product_id: p.id, product_name: p.name, unit_price: price, requested_qty: qty };
    });

    const orderNo = await this.db.rpc('next_control_no', { p_key: 'order', p_prefix: 'ORD' });
    const [created] = await this.db.insert('wholesale_orders', {
      order_no: typeof orderNo === 'string' ? orderNo : `ORD-${Date.now().toString().slice(-5)}`,
      salesperson_id: actor.id,
      salesperson_name: actor.full_name,
      vehicle_location_id: vehId || null,
      customer_id: customer_id || null,
      customer_name: customer_name.trim() || 'Walk-in',
      order_type: 'direct_shop',
      status: submit ? 'Pending Approval' : 'Draft',
      notes: notes.trim(),
      total_amount: round2(total),
      idempotency_key: idempotency_key || crypto.randomUUID()
    });

    for (const line of prepared) {
      await this.db.insert('wholesale_order_items', {
        order_id: created.id,
        ...line,
        approved_qty: 0,
        issued_qty: 0,
        rejected_qty: 0,
        accepted_qty: 0,
        declined_qty: 0,
        returned_qty: 0,
        return_destination: '',
        return_resolved: false,
        item_status: submit ? 'Pending' : 'Draft'
      });
    }
    return created;
  }

  async updateWholesaleOrder(actor, orderId, payload) {
    const [order] = await this.db.select('wholesale_orders', `id=eq.${orderId}&limit=1`);
    if (!order) throw new Error('Order not found');
    if (!this._isAdmin(actor) && order.salesperson_id !== actor.id) {
      throw this._forbidden('You can only update your own orders');
    }
    const update = { updated_at: new Date().toISOString() };
    if (payload.submit && order.status === 'Draft') update.status = 'Pending Approval';
    if (payload.cancel && ['Draft', 'Pending Approval', 'Pending Fulfilment', 'Approved', 'Partially Approved', 'Awaiting Physical Issuance'].includes(order.status)) {
      update.status = 'Cancelled';
    }
    if (payload.notes !== undefined) update.notes = payload.notes.trim();
    const [updated] = await this.db.update('wholesale_orders', `id=eq.${orderId}`, update);
    return updated;
  }

  async reviewWholesaleOrder(actor, orderId, { items = [] }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can approve or reject customer orders');
    const [order] = await this.db.select('wholesale_orders', `id=eq.${orderId}&limit=1`);
    if (!order) throw new Error('Wholesale order not found');
    if (!['Pending Approval', 'Pending Fulfilment', 'Partially Approved', 'Approved'].includes(order.status)) {
      throw new Error(`Order ${order.order_no} cannot be reviewed in status ${order.status}`);
    }
    const existingItems = await this.db.select('wholesale_order_items', `order_id=eq.${orderId}`);
    const itemMap = new Map(existingItems.map(i => [i.id, i]));
    let totalApproved = 0;
    let totalRejected = 0;
    const now = new Date().toISOString();

    for (const it of items) {
      const cur = itemMap.get(it.item_id);
      if (!cur) continue;
      const appQty = Math.max(0, Math.min(cur.requested_qty, parseInt(it.approved_qty, 10) || 0));
      const rejQty = cur.requested_qty - appQty;
      totalApproved += appQty;
      totalRejected += rejQty;
      await this.db.update('wholesale_order_items', `id=eq.${cur.id}`, {
        approved_qty: appQty,
        rejected_qty: rejQty,
        rejection_reason: (it.rejection_reason || '').trim(),
        item_status: appQty === 0 ? 'Rejected' : rejQty > 0 ? 'Partially Approved' : 'Approved'
      });
    }

    const nextStatus = totalApproved === 0 ? 'Cancelled' : 'Awaiting Physical Issuance';
    const [updated] = await this.db.update('wholesale_orders', `id=eq.${orderId}`, {
      status: nextStatus,
      approved_by: actor.full_name,
      approved_at: now,
      updated_at: now
    });
    await this.db.insert('audit_records', {
      entity_type: 'wholesale_order',
      entity_id: orderId,
      action: 'review',
      actor: actor.full_name,
      details: { order_no: order.order_no, status: nextStatus, totalApproved, totalRejected }
    });
    return { ...updated, approval_summary: totalApproved === 0 ? 'Rejected' : totalRejected > 0 ? 'Partially Approved' : 'Approved' };
  }

  async issueWholesaleOrder(actor, orderId, { items = [], notes = '', idempotency_key }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can confirm physical stock issuance');
    return this.db.rpc('rpc_issue_wholesale_order', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_order_id: orderId,
      p_issued_by_id: actor.id,
      p_issued_by_name: actor.full_name,
      p_items: items,
      p_notes: notes
    });
  }

  async confirmOrderReceipt(actor, orderId) {
    const [order] = await this.db.select('wholesale_orders', `id=eq.${orderId}&limit=1`);
    if (!order) throw new Error('Order not found');
    if (!this._isAdmin(actor) && order.salesperson_id !== actor.id) {
      throw this._forbidden('Only the assigned salesperson or administrator can confirm receipt');
    }
    if (!order.issued_at) {
      throw new Error('Cannot confirm receipt before administrator physically issues the order');
    }
    const [updated] = await this.db.update('wholesale_orders', `id=eq.${orderId}`, {
      worker_receipt_confirmed: true,
      worker_receipt_at: new Date().toISOString(),
      status: 'Ready for Customer Collection',
      updated_at: new Date().toISOString()
    });
    await this.db.insert('audit_records', {
      entity_type: 'wholesale_order',
      entity_id: orderId,
      action: 'confirm_receipt',
      actor: actor.full_name,
      details: { order_no: order.order_no }
    });
    return updated;
  }

  async resolveOrderDeclines(actor, orderId, { resolutions = [], idempotency_key }) {
    const [order] = await this.db.select('wholesale_orders', `id=eq.${orderId}&limit=1`);
    if (!order) throw new Error('Order not found');
    if (!this._isAdmin(actor) && order.salesperson_id !== actor.id) {
      throw this._forbidden('You can only resolve declined items on your own orders');
    }
    const items = await this.db.select('wholesale_order_items', `order_id=eq.${orderId}`);
    const itemMap = new Map(items.map(i => [i.id, i]));
    const shopReturnLines = [];
    let immediateResolvedCount = 0;

    for (const res of resolutions) {
      const oi = itemMap.get(res.item_id);
      if (!oi || !(oi.declined_qty > 0) || oi.return_resolved) continue;
      const qty = Math.min(oi.declined_qty, parseInt(res.quantity || oi.declined_qty, 10) || 0);
      if (qty <= 0) continue;
      const dest = res.destination; // 'return_to_shop' | 'return_to_vehicle' | 'damaged'
      const reason = (res.reason || 'Customer declined item').trim();

      if (dest === 'return_to_shop') {
        shopReturnLines.push({ product_id: oi.product_id, product_name: oi.product_name, quantity: qty, condition: 'sellable', reason });
        await this.db.update('wholesale_order_items', `id=eq.${oi.id}`, { return_destination: 'return_to_shop' });
      } else if (dest === 'return_to_vehicle') {
        const vehId = order.vehicle_location_id || actor.assigned_location_id;
        if (!vehId) throw new Error('No assigned vehicle location found for return to vehicle');
        await this.db.rpc('rpc_record_customer_return', {
          p_idempotency_key: `${idempotency_key || crypto.randomUUID()}-${oi.id}`,
          p_order_id: orderId,
          p_wholesale_sale_id: null,
          p_vehicle_location_id: vehId,
          p_product_id: oi.product_id,
          p_quantity: qty,
          p_reason: reason,
          p_condition: 'sellable',
          p_recorded_by_id: actor.id,
          p_recorded_by_name: actor.full_name
        });
        await this.db.update('wholesale_order_items', `id=eq.${oi.id}`, {
          returned_qty: (oi.returned_qty || 0) + qty,
          return_destination: 'return_to_vehicle',
          return_resolved: true
        });
        immediateResolvedCount++;
      } else if (dest === 'damaged') {
        const vehId = order.vehicle_location_id || actor.assigned_location_id;
        await this.db.rpc('rpc_record_customer_return', {
          p_idempotency_key: `${idempotency_key || crypto.randomUUID()}-${oi.id}`,
          p_order_id: orderId,
          p_wholesale_sale_id: null,
          p_vehicle_location_id: vehId || (await this.getShopLocation()).id,
          p_product_id: oi.product_id,
          p_quantity: qty,
          p_reason: reason,
          p_condition: 'damaged',
          p_recorded_by_id: actor.id,
          p_recorded_by_name: actor.full_name
        });
        await this.db.update('wholesale_order_items', `id=eq.${oi.id}`, {
          returned_qty: (oi.returned_qty || 0) + qty,
          return_destination: 'damaged',
          return_resolved: true
        });
        immediateResolvedCount++;
      }
    }

    let createdShopReturn = null;
    if (shopReturnLines.length) {
      const retNo = await this.db.rpc('next_control_no', { p_key: 'shop_return', p_prefix: 'RTN' });
      const [sr] = await this.db.insert('shop_returns', {
        return_no: typeof retNo === 'string' ? retNo : `RTN-${Date.now().toString().slice(-5)}`,
        source_type: 'order_decline',
        order_id: orderId,
        vehicle_location_id: order.vehicle_location_id || null,
        requester_id: actor.id,
        requester_name: actor.full_name,
        status: 'Pending',
        notes: `Declined items from ${order.order_no}`,
        idempotency_key: idempotency_key || crypto.randomUUID()
      });
      for (const line of shopReturnLines) {
        await this.db.insert('shop_return_items', {
          shop_return_id: sr.id,
          product_id: line.product_id,
          product_name: line.product_name,
          requested_qty: line.quantity,
          condition: line.condition,
          reason: line.reason
        });
      }
      createdShopReturn = sr;
    }

    const updatedItems = await this.db.select('wholesale_order_items', `order_id=eq.${orderId}`);
    const stillUnresolved = updatedItems.some(i => i.declined_qty > 0 && !i.return_resolved);
    if (!stillUnresolved) {
      const finalStatus = Number(order.outstanding_amount || 0) > 0 ? 'Partially Completed' : 'Completed';
      await this.db.update('wholesale_orders', `id=eq.${orderId}`, { status: finalStatus, updated_at: new Date().toISOString() });
    }

    return { ok: true, shop_return: createdShopReturn, immediate_resolved: immediateResolvedCount, awaiting_shop_confirmation: shopReturnLines.length > 0 };
  }

  async recordOrderPayment(actor, orderId, payload) {
    const [order] = await this.db.select('wholesale_orders', `id=eq.${orderId}&limit=1`);
    if (!order) throw new Error('Order not found');
    if (!this._isAdmin(actor) && order.salesperson_id !== actor.id) {
      throw this._forbidden('You can only record payments on your own orders');
    }
    const amt = round2(payload.amount_paid || 0);
    if (!(amt > 0)) throw new Error('Payment amount must be greater than zero');
    const idemKey = payload.idempotency_key || crypto.randomUUID();
    const existing = await this.db.select('customer_collections', `idempotency_key=eq.${idemKey}&limit=1`);
    if (existing.length) return { duplicate: true };

    const newPaid = round2(Number(order.paid_amount || 0) + amt);
    const newOut = Math.max(0, round2(Number(order.accepted_amount || 0) - newPaid));
    const payDate = payload.payment_date || new Date().toISOString().split('T')[0];

    await this.db.insert('customer_collections', {
      order_id: orderId,
      recorded_by_id: actor.id,
      recorded_by_name: actor.full_name,
      customer_id: order.customer_id || null,
      collection_type: 'full',
      accepted_amount: Number(order.accepted_amount || 0),
      payment_method: payload.payment_method || 'cash',
      payment_reference: payload.payment_reference || '',
      amount_paid: amt,
      outstanding_amount: newOut,
      payment_date: payDate,
      notes: payload.notes || 'Subsequent order payment',
      items_json: [],
      idempotency_key: idemKey
    });

    await this.db.insert('payments', {
      payment_scope: 'wholesale_sale',
      customer_id: order.customer_id || null,
      salesman_name: order.salesperson_name,
      method: payload.payment_method || 'cash',
      amount: amt,
      notes: `Order ${order.order_no} ${payload.payment_reference || ''}`.trim(),
      payment_date: payDate
    });

    if (order.customer_id) {
      const [cust] = await this.db.select('customers', `id=eq.${order.customer_id}&limit=1`);
      if (cust) {
        const nextBal = Math.max(0, round2(Number(cust.credit_balance || 0) - amt));
        await this.db.update('customers', `id=eq.${cust.id}`, {
          credit_balance: nextBal,
          total_paid: round2(Number(cust.total_paid || 0) + amt),
          last_visit: payDate,
          updated_at: new Date().toISOString()
        });
        await this.db.insert('customer_ledgers', {
          customer_id: cust.id,
          channel: 'wholesale',
          entry_type: 'payment',
          reference_id: orderId,
          credit_amount: amt,
          running_balance: nextBal,
          notes: `Payment on ${order.order_no}`
        });
      }
    }

    const nextStatus = order.status === 'Awaiting Return'
      ? 'Awaiting Return'
      : (newOut > 0 ? 'Partially Completed' : 'Completed');
    await this.db.update('wholesale_orders', `id=eq.${orderId}`, {
      paid_amount: newPaid,
      outstanding_amount: newOut,
      status: nextStatus,
      updated_at: new Date().toISOString()
    });
    return { duplicate: false, paid_amount: newPaid, outstanding_amount: newOut, status: nextStatus };
  }

  async recordCustomerCollection(actor, orderId, payload) {
    const [order] = await this.db.select('wholesale_orders', `id=eq.${orderId}&limit=1`);
    if (!order) throw new Error('Order not found');
    if (!this._isAdmin(actor) && order.salesperson_id !== actor.id) {
      throw this._forbidden('You can only record collections on your own orders');
    }
    return this.db.rpc('rpc_record_customer_collection', {
      p_idempotency_key: payload.idempotency_key || crypto.randomUUID(),
      p_order_id: orderId,
      p_recorded_by_id: actor.id,
      p_recorded_by_name: actor.full_name,
      p_items: payload.items || [],
      p_payment_method: payload.payment_method || 'cash',
      p_amount_paid: round2(payload.amount_paid || 0),
      p_payment_reference: payload.payment_reference || '',
      p_payment_date: payload.payment_date || new Date().toISOString().split('T')[0],
      p_notes: payload.notes || ''
    });
  }

  // ---- Customer Returns to Vehicle, Shop Returns, Quarantine & Void Requests ----
  async listCustomerReturns(actor) {
    const q = this._isAdmin(actor) ? 'order=created_at.desc' : `recorded_by_id=eq.${actor.id}&order=created_at.desc`;
    return this.db.select('customer_returns', q);
  }

  async recordCustomerReturn(actor, payload) {
    const vehId = (actor?.role === 'wholesale_staff' && actor.assigned_location_id)
      ? actor.assigned_location_id
      : payload.vehicle_location_id;
    if (!vehId || !payload.product_id || !(parseInt(payload.quantity, 10) > 0) || !payload.reason?.trim()) {
      throw new Error('Vehicle, product, quantity, and reason are required');
    }
    return this.db.rpc('rpc_record_customer_return', {
      p_idempotency_key: payload.idempotency_key || crypto.randomUUID(),
      p_order_id: payload.order_id || null,
      p_wholesale_sale_id: payload.wholesale_sale_id || null,
      p_vehicle_location_id: vehId,
      p_product_id: payload.product_id,
      p_quantity: parseInt(payload.quantity, 10),
      p_reason: payload.reason.trim(),
      p_condition: payload.condition || 'sellable',
      p_recorded_by_id: actor.id,
      p_recorded_by_name: actor.full_name
    });
  }

  async listShopReturns(actor) {
    const q = this._isAdmin(actor) ? 'order=created_at.desc' : `requester_id=eq.${actor.id}&order=created_at.desc`;
    const [returns, items] = await Promise.all([
      this.db.select('shop_returns', q),
      this.db.select('shop_return_items', 'select=*')
    ]);
    const byId = new Map();
    for (const it of items) {
      if (!byId.has(it.shop_return_id)) byId.set(it.shop_return_id, []);
      byId.get(it.shop_return_id).push(it);
    }
    return returns.map(r => ({ ...r, items: byId.get(r.id) || [] }));
  }

  async createShopReturn(actor, payload) {
    const vehId = (actor?.role === 'wholesale_staff' && actor.assigned_location_id)
      ? actor.assigned_location_id
      : payload.vehicle_location_id;
    if (!vehId || !Array.isArray(payload.items) || !payload.items.length) {
      throw new Error('Vehicle location and at least one return item are required');
    }
    const retNo = await this.db.rpc('next_control_no', { p_key: 'shop_return', p_prefix: 'RTN' });
    const [created] = await this.db.insert('shop_returns', {
      return_no: typeof retNo === 'string' ? retNo : `RTN-${Date.now().toString().slice(-5)}`,
      vehicle_location_id: vehId,
      requester_id: actor.id,
      requester_name: actor.full_name,
      status: 'Pending',
      notes: (payload.notes || '').trim(),
      idempotency_key: payload.idempotency_key || crypto.randomUUID()
    });
    const prods = await this.db.select('products', 'select=id,name');
    const pMap = new Map(prods.map(p => [p.id, p.name]));
    for (const it of payload.items) {
      await this.db.insert('shop_return_items', {
        shop_return_id: created.id,
        product_id: it.product_id,
        product_name: pMap.get(it.product_id) || 'Part',
        requested_qty: parseInt(it.quantity, 10),
        condition: it.condition || 'sellable',
        reason: (it.reason || '').trim()
      });
    }
    return created;
  }

  async completeShopReturn(actor, shopReturnId, { items = [], idempotency_key }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can receive and complete shop returns');
    return this.db.rpc('rpc_complete_shop_return', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_shop_return_id: shopReturnId,
      p_reviewed_by_name: actor.full_name,
      p_items: items
    });
  }

  async listDamagedStock(actor) {
    if (!this._isAdmin(actor)) throw this._forbidden('Damaged stock quarantine management is restricted to administrators');
    return this.db.select('damaged_stock', 'order=created_at.desc');
  }

  async decideDamagedStock(actor, damagedId, { decision, notes = '', idempotency_key }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can decide damaged stock');
    return this.db.rpc('rpc_decide_damaged_stock', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_damaged_id: damagedId,
      p_decision: decision,
      p_decided_by_name: actor.full_name,
      p_notes: notes
    });
  }

  async listVoidRequests(actor) {
    const q = this._isAdmin(actor) ? 'order=created_at.desc' : `requester_id=eq.${actor.id}&order=created_at.desc`;
    return this.db.select('sale_void_requests', q);
  }

  async createVoidRequest(actor, { wholesale_sale_id, reason, notes = '', idempotency_key }) {
    if (!wholesale_sale_id || !reason?.trim()) throw new Error('Sale and reason are required');
    const [sale] = await this.db.select('wholesale_sales', `id=eq.${wholesale_sale_id}&limit=1`);
    if (!sale) throw new Error('Wholesale sale not found');
    const [created] = await this.db.insert('sale_void_requests', {
      wholesale_sale_id,
      receipt_no: sale.receipt_no,
      requester_id: actor.id,
      requester_name: actor.full_name,
      reason: reason.trim(),
      notes: notes.trim(),
      status: 'Pending',
      idempotency_key: idempotency_key || crypto.randomUUID()
    });
    return created;
  }

  async decideVoidRequest(actor, voidRequestId, { decision, review_notes = '', idempotency_key }) {
    if (!this._isAdmin(actor)) throw this._forbidden('Only administrators can approve or reject sale void requests');
    return this.db.rpc('rpc_decide_sale_void', {
      p_idempotency_key: idempotency_key || crypto.randomUUID(),
      p_void_request_id: voidRequestId,
      p_decision: decision,
      p_reviewed_by_name: actor.full_name,
      p_review_notes: review_notes
    });
  }

  // ---- Wholesale Reconciliation (Admin Only) ----
  async getWholesaleReconciliation(actor) {
    if (!this._isAdmin(actor)) throw this._forbidden('Wholesale reconciliation is restricted to administrators');
    const [locations, balances, movements, sales, orders, custReturns, shopReturns, damaged, commissions] = await Promise.all([
      this.db.select('inventory_locations', 'location_type=eq.vehicle&order=name.asc'),
      this.db.select('inventory_balances', 'select=*'),
      this.db.select('inventory_movements', 'select=*'),
      this.db.select('wholesale_sales', 'select=*'),
      this.db.select('wholesale_orders', 'select=*'),
      this.db.select('customer_returns', 'select=*'),
      this.db.select('shop_returns', 'select=*'),
      this.db.select('damaged_stock', 'select=*'),
      this.db.select('commissions', 'select=*')
    ]);
    const commMap = new Map(commissions.map(c => [c.salesman_name, c]));

    return locations.map(loc => {
      const locId = loc.id;
      const issuedUnits = movements
        .filter(m => m.to_location_id === locId && ['vehicle_load', 'stock_request_issue', 'order_fulfilment_issue', 'location_transfer'].includes(m.movement_type))
        .reduce((s, m) => s + Number(m.quantity), 0);
      const locSales = sales.filter(s => s.location_id === locId && s.status !== 'revoked');
      const locOrders = orders.filter(o => o.vehicle_location_id === locId);
      const remainingUnits = balances.filter(b => b.location_id === locId).reduce((s, b) => s + Number(b.quantity), 0);
      const custRetUnits = custReturns.filter(r => r.vehicle_location_id === locId).reduce((s, r) => s + Number(r.quantity), 0);
      const shopRetCount = shopReturns.filter(r => r.vehicle_location_id === locId && r.status === 'Completed').length;
      const dmgUnits = damaged.filter(d => d.employee_name === loc.salesman_name).reduce((s, d) => s + Number(d.quantity), 0);
      const paymentsCollected = round2(
        locSales.reduce((s, x) => s + Number(x.cash_amount) + Number(x.mobile_amount), 0) +
        locOrders.reduce((s, o) => s + Number(o.paid_amount || 0), 0)
      );
      const outstandingCustBal = round2(
        locSales.reduce((s, x) => s + Number(x.credit_amount), 0) +
        locOrders.reduce((s, o) => s + Number(o.outstanding_amount || 0), 0)
      );
      const comm = commMap.get(loc.salesman_name);

      return {
        location_id: locId,
        vehicle_name: loc.name,
        salesman_name: loc.salesman_name,
        issued_units: issuedUnits,
        completed_sales_count: locSales.length,
        completed_sales_total: round2(locSales.reduce((s, x) => s + Number(x.total), 0)),
        customer_returns_units: custRetUnits,
        shop_returns_completed: shopRetCount,
        damaged_units: dmgUnits,
        remaining_vehicle_units: remainingUnits,
        outstanding_orders_count: locOrders.filter(o => !['Completed', 'Cancelled'].includes(o.status)).length,
        payments_collected: paymentsCollected,
        outstanding_customer_balances: outstandingCustBal,
        commission_earned: comm ? Number(comm.earned_commission) : 0,
        commission_due: comm ? Number(comm.balance_due) : 0
      };
    });
  }

}
