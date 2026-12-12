-- ============================================================================
-- AMANI MOTOSPARES UNIFIED PLATFORM - SUPABASE POSTGRESQL SCHEMA
-- Migration 001: Initial Relational Schema, Constraints, Indexes & Security
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Categories
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Products (ONE authoritative catalogue shared by POS & Wholesale)
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  part_number TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  brand TEXT NOT NULL DEFAULT '',
  cost_ex_tax NUMERIC(12,2) NOT NULL CHECK (cost_ex_tax >= 0),
  wholesale_price NUMERIC(12,2) NOT NULL CHECK (wholesale_price >= 0),
  retail_price NUMERIC(12,2) NOT NULL CHECK (retail_price >= 0),
  min_stock INTEGER NOT NULL DEFAULT 5 CHECK (min_stock >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_products_name ON products (LOWER(name));
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category_id);

-- 3. Inventory Locations (Shop counter + Salesperson vehicles)
CREATE TABLE IF NOT EXISTS inventory_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  location_type TEXT NOT NULL CHECK (location_type IN ('shop', 'vehicle')),
  salesman_name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  is_default_shop BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_single_default_shop
  ON inventory_locations (is_default_shop) WHERE is_default_shop = TRUE;

-- 4. Inventory Balances (Stock by Product + Location, protected against negative stock)
CREATE TABLE IF NOT EXISTS inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  vehicle_selling_price NUMERIC(12,2) CHECK (vehicle_selling_price IS NULL OR vehicle_selling_price >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, location_id)
);
CREATE INDEX IF NOT EXISTS idx_balances_location ON inventory_balances (location_id);
CREATE INDEX IF NOT EXISTS idx_balances_product ON inventory_balances (product_id);

-- 5. Inventory Movements (Full audit trail for every stock change)
CREATE TABLE IF NOT EXISTS inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  from_location_id UUID REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  to_location_id UUID REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'purchase_receive',
    'retail_sale',
    'wholesale_sale',
    'vehicle_load',
    'vehicle_unload',
    'retail_return',
    'wholesale_return',
    'stock_adjustment',
    'shortage_writeoff',
    'sale_revoke'
  )),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  reference_type TEXT DEFAULT '',
  reference_id UUID,
  reason TEXT DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_movements_product_date ON inventory_movements (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_movements_type_date ON inventory_movements (movement_type, created_at DESC);

-- 6. Customers (Shared across POS & Wholesale)
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  id_number TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  customer_type TEXT NOT NULL DEFAULT 'retail' CHECK (customer_type IN ('retail', 'wholesale', 'both')),
  preferred_location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL,
  credit_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_balance >= 0),
  total_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  last_visit DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers (LOWER(name));

-- 7. Suppliers
CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  contact TEXT DEFAULT '',
  balance_owed NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance_owed >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Purchases & Purchase Items
CREATE TABLE IF NOT EXISTS purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  receipt_no TEXT DEFAULT '',
  total_ex_tax NUMERIC(12,2) NOT NULL CHECK (total_ex_tax >= 0),
  vat_amount NUMERIC(12,2) NOT NULL CHECK (vat_amount >= 0),
  total_incl_tax NUMERIC(12,2) NOT NULL CHECK (total_incl_tax >= 0),
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  balance_owed NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance_owed >= 0),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'partial', 'paid')),
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases (purchase_date DESC);

CREATE TABLE IF NOT EXISTS purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_ex_tax NUMERIC(12,2) NOT NULL CHECK (unit_cost_ex_tax >= 0),
  unit_cost_incl_tax NUMERIC(12,2) NOT NULL CHECK (unit_cost_incl_tax >= 0),
  line_total_incl_tax NUMERIC(12,2) NOT NULL CHECK (line_total_incl_tax >= 0)
);

-- 9. Retail Sales (POS exclusively)
CREATE TABLE IF NOT EXISTS retail_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no TEXT NOT NULL UNIQUE,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT 'Walk-in',
  price_mode TEXT NOT NULL DEFAULT 'retail' CHECK (price_mode IN ('retail', 'wholesale')),
  total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  total_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  cash_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
  mobile_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (mobile_amount >= 0),
  credit_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  returned_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (returned_amount >= 0),
  net_total NUMERIC(12,2) NOT NULL CHECK (net_total >= 0),
  status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'partial', 'pending_credit', 'revoked')),
  operator_label TEXT NOT NULL DEFAULT 'Shop Counter',
  sale_date DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_retail_sales_date ON retail_sales (sale_date DESC, created_at DESC);

-- 10. Settlements (Wholesale route reconciliation)
CREATE TABLE IF NOT EXISTS settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no TEXT NOT NULL UNIQUE,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  salesman_name TEXT NOT NULL,
  revenue NUMERIC(12,2) NOT NULL DEFAULT 0,
  cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  gross_profit NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_collected NUMERIC(12,2) NOT NULL DEFAULT 0,
  mobile_collected NUMERIC(12,2) NOT NULL DEFAULT 0,
  credit_given NUMERIC(12,2) NOT NULL DEFAULT 0,
  expenses_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_profit NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0,
  expected_cash NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_received NUMERIC(12,2) NOT NULL DEFAULT 0,
  shortfall NUMERIC(12,2) NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_settlements_location_date ON settlements (location_id, settled_at DESC);

-- 11. Wholesale Sales (Wholesale exclusively)
CREATE TABLE IF NOT EXISTS wholesale_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no TEXT NOT NULL UNIQUE,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  salesman_name TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT 'Walk-in',
  total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  profit NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
  mobile_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (mobile_amount >= 0),
  credit_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  settled BOOLEAN NOT NULL DEFAULT FALSE,
  settlement_id UUID REFERENCES settlements(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'revoked')),
  sale_date DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wholesale_sales_loc_date ON wholesale_sales (location_id, sale_date DESC);

-- 12. Sale Items (Shared structure for Retail & Wholesale line items)
CREATE TABLE IF NOT EXISTS sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_channel TEXT NOT NULL CHECK (sale_channel IN ('retail', 'wholesale')),
  retail_sale_id UUID REFERENCES retail_sales(id) ON DELETE CASCADE,
  wholesale_sale_id UUID REFERENCES wholesale_sales(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  product_code TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  unit_cost NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
  line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
  returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0 AND returned_qty <= quantity),
  CHECK (
    (sale_channel = 'retail' AND retail_sale_id IS NOT NULL AND wholesale_sale_id IS NULL) OR
    (sale_channel = 'wholesale' AND wholesale_sale_id IS NOT NULL AND retail_sale_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_sale_items_retail ON sale_items (retail_sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_wholesale ON sale_items (wholesale_sale_id);

-- 13. Payments (All inbound & outbound payment records)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_scope TEXT NOT NULL CHECK (payment_scope IN (
    'retail_sale', 'wholesale_sale', 'customer_debt', 'supplier_payment', 'commission_payout'
  )),
  retail_sale_id UUID REFERENCES retail_sales(id) ON DELETE CASCADE,
  wholesale_sale_id UUID REFERENCES wholesale_sales(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  supplier_id UUID REFERENCES suppliers(id) ON DELETE SET NULL,
  salesman_name TEXT DEFAULT '',
  method TEXT NOT NULL CHECK (method IN ('cash', 'mobile_money', 'credit', 'commission_offset')),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  notes TEXT DEFAULT '',
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_scope_date ON payments (payment_scope, payment_date DESC);

-- 14. Returns (POS & Wholesale)
CREATE TABLE IF NOT EXISTS returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel TEXT NOT NULL CHECK (channel IN ('retail', 'wholesale')),
  retail_sale_id UUID REFERENCES retail_sales(id) ON DELETE CASCADE,
  wholesale_sale_id UUID REFERENCES wholesale_sales(id) ON DELETE CASCADE,
  sale_item_id UUID NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  unit_cost NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
  refund_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  cash_refund NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cash_refund >= 0),
  mobile_refund NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (mobile_refund >= 0),
  credit_refund NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_refund >= 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  return_date DATE NOT NULL DEFAULT CURRENT_DATE,
  resolved_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_returns_status_date ON returns (status, return_date DESC);

-- 15. Commissions (Per-salesman ledger)
CREATE TABLE IF NOT EXISTS commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  salesman_name TEXT NOT NULL UNIQUE,
  location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL,
  total_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  earned_commission NUMERIC(12,2) NOT NULL DEFAULT 0,
  expense_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  payments_made NUMERIC(12,2) NOT NULL DEFAULT 0,
  debt_owed NUMERIC(12,2) NOT NULL DEFAULT 0,
  debt_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance_due NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. Expenses (Shop operating expenses & wholesale trip expenses)
CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL CHECK (scope IN ('shop', 'wholesale_trip')),
  location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL,
  settlement_id UUID REFERENCES settlements(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'general',
  description TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'mobile_money')),
  settled BOOLEAN NOT NULL DEFAULT FALSE,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_expenses_scope_date ON expenses (scope, expense_date DESC);

-- 17. Customer Ledgers (Every debit/credit affecting customer balance)
CREATE TABLE IF NOT EXISTS customer_ledgers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('retail', 'wholesale')),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('credit_sale', 'payment', 'return_credit', 'adjustment')),
  reference_id UUID,
  debit_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
  credit_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  running_balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (running_balance >= 0),
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_ledgers_cust ON customer_ledgers (customer_id, created_at DESC);

-- 18. Cash Events (Cash drawer, Mobile Money & Vehicle float handovers)
CREATE TABLE IF NOT EXISTS cash_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL CHECK (scope IN ('shop', 'wholesale_float')),
  location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL,
  account TEXT NOT NULL CHECK (account IN ('cash', 'mobile_money')),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'retail_sale', 'wholesale_sale', 'debt_payment', 'supplier_payment',
    'expense', 'return_refund', 'float_given', 'cash_handover', 'manual_adjustment'
  )),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reference_id UUID,
  notes TEXT DEFAULT '',
  event_date DATE NOT NULL DEFAULT CURRENT_DATE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cash_events_date ON cash_events (event_date DESC, created_at DESC);

-- 19. Audit Records
CREATE TABLE IF NOT EXISTS audit_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id UUID,
  action TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'system',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_records (created_at DESC);

-- 20. System Settings
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed ONLY the default Shop Counter location and VAT/Commission settings (empty inventory)
INSERT INTO inventory_locations (name, location_type, is_default_shop, status)
VALUES ('Shop Counter', 'shop', TRUE, 'active')
ON CONFLICT (name) DO NOTHING;

INSERT INTO system_settings (key, value)
VALUES
  ('business', '{"name":"Amani MotoSpares","legal_name":"AMANI VENTURES","phone":"0748201687","email":"amaniventureske@gmail.com","currency":"KES","vat_rate":0.16,"commission_rate":0.30}'::jsonb),
  ('receipt_counters', '{"retail":1000,"wholesale":1000,"settlement":100}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- SECURITY: Enable Row Level Security on ALL tables with NO anon/public access.
-- Only the server-side backend (using SUPABASE_SERVICE_ROLE_KEY) can mutate or read.
-- ============================================================================
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE retail_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE wholesale_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_ledgers ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;
