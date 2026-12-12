-- ============================================================================
-- AMANI MOTOSPARES - WHOLESALE STOCK CONTROL, CUSTOMER ORDERS & RETURNS
-- Migration 005: Stock Requests, Controlled Issuance, Wholesale Orders,
--                Customer Collections, Shop Returns, Quarantine & Voiding
-- ============================================================================

-- 1. Extend location types & movement types & payment methods
ALTER TABLE inventory_locations DROP CONSTRAINT IF EXISTS inventory_locations_location_type_check;
ALTER TABLE inventory_locations ADD CONSTRAINT inventory_locations_location_type_check
  CHECK (location_type IN ('shop', 'vehicle', 'quarantine'));

INSERT INTO inventory_locations (name, location_type, is_default_shop, status)
VALUES ('Damaged / Quarantine', 'quarantine', FALSE, 'active')
ON CONFLICT (name) DO NOTHING;

ALTER TABLE inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_movement_type_check;
ALTER TABLE inventory_movements ADD CONSTRAINT inventory_movements_movement_type_check
  CHECK (movement_type IN (
    'purchase_receive',
    'retail_sale',
    'wholesale_sale',
    'vehicle_load',
    'vehicle_unload',
    'location_transfer',
    'stock_request_issue',
    'order_fulfilment_issue',
    'customer_return_vehicle',
    'shop_return',
    'quarantine_in',
    'quarantine_restore',
    'quarantine_writeoff',
    'quarantine_supplier_return',
    'sale_void',
    'retail_return',
    'wholesale_return',
    'stock_adjustment',
    'shortage_writeoff',
    'sale_revoke'
  ));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
  CHECK (method IN ('cash', 'mobile_money', 'mpesa', 'bank_transfer', 'credit', 'commission_offset'));

-- Seed counters for new documents
INSERT INTO system_settings (key, value)
VALUES ('wholesale_control_counters', '{"stock_request":1000,"order":1000,"shop_return":1000}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION next_control_no(p_key TEXT, p_prefix TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_num INTEGER;
BEGIN
  UPDATE system_settings
  SET value = jsonb_set(
    value,
    ARRAY[p_key],
    to_jsonb(COALESCE((value ->> p_key)::INTEGER, 1000) + 1)
  ),
  updated_at = NOW()
  WHERE key = 'wholesale_control_counters'
  RETURNING (value ->> p_key)::INTEGER INTO v_num;

  RETURN p_prefix || '-' || v_num::TEXT;
END;
$$;

-- 2. Stock Requests & Items
CREATE TABLE IF NOT EXISTS stock_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no TEXT NOT NULL UNIQUE,
  requester_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE RESTRICT,
  requester_name TEXT NOT NULL,
  vehicle_location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN (
    'Pending', 'Partially Approved', 'Approved', 'Issued', 'Partially Issued', 'Rejected'
  )),
  notes TEXT NOT NULL DEFAULT '',
  approved_by TEXT DEFAULT '',
  approved_at TIMESTAMPTZ,
  issued_by TEXT DEFAULT '',
  issued_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stock_req_requester ON stock_requests (requester_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stock_request_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES stock_requests(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  requested_qty INTEGER NOT NULL CHECK (requested_qty > 0),
  approved_qty INTEGER NOT NULL DEFAULT 0 CHECK (approved_qty >= 0),
  issued_qty INTEGER NOT NULL DEFAULT 0 CHECK (issued_qty >= 0),
  rejected_qty INTEGER NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN (
    'Pending', 'Approved', 'Partially Approved', 'Rejected', 'Issued'
  )),
  rejection_reason TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stock_req_items_req ON stock_request_items (request_id);

-- 3. Wholesale Customer Orders & Items & Fulfilment & Collections
CREATE TABLE IF NOT EXISTS wholesale_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no TEXT NOT NULL UNIQUE,
  salesperson_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE RESTRICT,
  salesperson_name TEXT NOT NULL,
  vehicle_location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN (
    'Draft',
    'Pending Fulfilment',
    'Partially Fulfilled',
    'Ready for Collection',
    'Partially Completed',
    'Completed',
    'Cancelled',
    'Awaiting Return Resolution'
  )),
  notes TEXT NOT NULL DEFAULT '',
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  accepted_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (accepted_amount >= 0),
  paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  outstanding_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (outstanding_amount >= 0),
  worker_receipt_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  worker_receipt_at TIMESTAMPTZ,
  approved_by TEXT DEFAULT '',
  issued_by TEXT DEFAULT '',
  issued_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ws_orders_salesperson ON wholesale_orders (salesperson_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wholesale_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES wholesale_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  requested_qty INTEGER NOT NULL CHECK (requested_qty > 0),
  approved_qty INTEGER NOT NULL DEFAULT 0 CHECK (approved_qty >= 0),
  issued_qty INTEGER NOT NULL DEFAULT 0 CHECK (issued_qty >= 0),
  rejected_qty INTEGER NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  accepted_qty INTEGER NOT NULL DEFAULT 0 CHECK (accepted_qty >= 0),
  declined_qty INTEGER NOT NULL DEFAULT 0 CHECK (declined_qty >= 0),
  rejection_reason TEXT NOT NULL DEFAULT '',
  item_status TEXT NOT NULL DEFAULT 'Pending'
);
CREATE INDEX IF NOT EXISTS idx_ws_order_items_order ON wholesale_order_items (order_id);

CREATE TABLE IF NOT EXISTS fulfilment_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES wholesale_orders(id) ON DELETE CASCADE,
  issued_by_id UUID REFERENCES staff_profiles(id) ON DELETE SET NULL,
  issued_by_name TEXT NOT NULL,
  vehicle_location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES wholesale_orders(id) ON DELETE CASCADE,
  recorded_by_id UUID REFERENCES staff_profiles(id) ON DELETE SET NULL,
  recorded_by_name TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  collection_type TEXT NOT NULL CHECK (collection_type IN ('full', 'partial', 'declined')),
  accepted_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (accepted_amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'mpesa', 'mobile_money', 'bank_transfer', 'credit')),
  payment_reference TEXT NOT NULL DEFAULT '',
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  outstanding_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (outstanding_amount >= 0),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT NOT NULL DEFAULT '',
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Customer Returns to Vehicle & Returns to Main Shop
CREATE TABLE IF NOT EXISTS customer_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES wholesale_orders(id) ON DELETE SET NULL,
  wholesale_sale_id UUID REFERENCES wholesale_sales(id) ON DELETE SET NULL,
  vehicle_location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  recorded_by_id UUID REFERENCES staff_profiles(id) ON DELETE SET NULL,
  recorded_by_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  return_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (return_amount >= 0),
  reason TEXT NOT NULL,
  condition TEXT NOT NULL DEFAULT 'sellable' CHECK (condition IN ('sellable', 'damaged')),
  restored_to_vehicle BOOLEAN NOT NULL DEFAULT FALSE,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shop_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no TEXT NOT NULL UNIQUE,
  vehicle_location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  requester_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE RESTRICT,
  requester_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN (
    'Pending', 'Approved', 'Partially Approved', 'Rejected', 'Completed'
  )),
  notes TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shop_return_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_return_id UUID NOT NULL REFERENCES shop_returns(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  requested_qty INTEGER NOT NULL CHECK (requested_qty > 0),
  received_qty INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  rejected_qty INTEGER NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  condition TEXT NOT NULL DEFAULT 'sellable' CHECK (condition IN ('sellable', 'damaged')),
  decision TEXT NOT NULL DEFAULT 'Pending' CHECK (decision IN ('Pending', 'Approved', 'Rejected')),
  reason TEXT NOT NULL DEFAULT ''
);

-- 5. Damaged / Quarantine Stock & Sale Void Requests
CREATE TABLE IF NOT EXISTS damaged_stock (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  source_transaction_type TEXT NOT NULL DEFAULT '',
  source_transaction_id UUID,
  return_reason TEXT NOT NULL DEFAULT '',
  defect_description TEXT NOT NULL DEFAULT '',
  employee_id UUID REFERENCES staff_profiles(id) ON DELETE SET NULL,
  employee_name TEXT NOT NULL DEFAULT '',
  incident_date DATE NOT NULL DEFAULT CURRENT_DATE,
  decision TEXT NOT NULL DEFAULT 'Pending' CHECK (decision IN (
    'Pending', 'Return to Supplier', 'Repaired', 'Written Off', 'Restored to Sellable'
  )),
  decided_by TEXT DEFAULT '',
  decided_at TIMESTAMPTZ,
  decision_notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sale_void_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wholesale_sale_id UUID NOT NULL REFERENCES wholesale_sales(id) ON DELETE RESTRICT,
  receipt_no TEXT NOT NULL,
  requester_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE RESTRICT,
  requester_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  reviewed_by TEXT DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. RLS on all new tables
ALTER TABLE stock_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE wholesale_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE wholesale_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE fulfilment_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE damaged_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_void_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stock_requests_role_policy ON stock_requests;
CREATE POLICY stock_requests_role_policy ON stock_requests
  FOR ALL TO authenticated
  USING (auth_staff_role() = 'administrator' OR requester_id = auth.uid())
  WITH CHECK (auth_staff_role() = 'administrator' OR requester_id = auth.uid());

DROP POLICY IF EXISTS wholesale_orders_role_policy ON wholesale_orders;
CREATE POLICY wholesale_orders_role_policy ON wholesale_orders
  FOR ALL TO authenticated
  USING (auth_staff_role() = 'administrator' OR salesperson_id = auth.uid())
  WITH CHECK (auth_staff_role() = 'administrator' OR salesperson_id = auth.uid());

DROP POLICY IF EXISTS damaged_stock_admin_only ON damaged_stock;
CREATE POLICY damaged_stock_admin_only ON damaged_stock
  FOR ALL TO authenticated
  USING (auth_staff_role() = 'administrator')
  WITH CHECK (auth_staff_role() = 'administrator');

-- ============================================================================
-- 7. ATOMIC RPCs FOR CONTROLLED WHOLESALE STOCK & ORDERS
-- ============================================================================

-- A. Confirm Physical Issuance for an Approved Stock Request (Shop -> Assigned Vehicle)
CREATE OR REPLACE FUNCTION rpc_issue_stock_request(
  p_idempotency_key TEXT,
  p_request_id UUID,
  p_issued_by_name TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_req RECORD;
  v_shop_id UUID;
  v_item JSONB;
  v_req_item RECORD;
  v_prod RECORD;
  v_shop_bal RECORD;
  v_issue_qty INTEGER;
  v_total_issued INTEGER := 0;
  v_all_issued BOOLEAN := TRUE;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    IF EXISTS (SELECT 1 FROM inventory_movements WHERE idempotency_key = p_idempotency_key) THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT * INTO v_req FROM stock_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock request not found'; END IF;
  IF v_req.status IN ('Rejected', 'Issued') THEN
    RAISE EXCEPTION 'Stock request is already %', v_req.status;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_issue_qty := COALESCE((v_item ->> 'issued_qty')::INTEGER, 0);
    IF v_issue_qty <= 0 THEN CONTINUE; END IF;

    SELECT * INTO v_req_item FROM stock_request_items
    WHERE id = (v_item ->> 'item_id')::UUID AND request_id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stock request item not found'; END IF;

    IF v_req_item.approved_qty <= 0 THEN
      RAISE EXCEPTION 'Item % must be approved before issuing', v_req_item.product_name;
    END IF;
    IF v_req_item.issued_qty + v_issue_qty > v_req_item.approved_qty THEN
      RAISE EXCEPTION 'Cannot issue more than approved quantity for %', v_req_item.product_name;
    END IF;

    SELECT * INTO v_prod FROM products WHERE id = v_req_item.product_id FOR UPDATE;
    SELECT * INTO v_shop_bal FROM inventory_balances
    WHERE product_id = v_req_item.product_id AND location_id = v_shop_id FOR UPDATE;
    IF NOT FOUND OR v_shop_bal.quantity < v_issue_qty THEN
      RAISE EXCEPTION 'Insufficient shop stock for % (available: %, requested: %)',
        v_req_item.product_name, COALESCE(v_shop_bal.quantity, 0), v_issue_qty;
    END IF;

    UPDATE inventory_balances
    SET quantity = quantity - v_issue_qty, updated_at = NOW()
    WHERE product_id = v_req_item.product_id AND location_id = v_shop_id;

    INSERT INTO inventory_balances (product_id, location_id, quantity, vehicle_selling_price)
    VALUES (v_req_item.product_id, v_req.vehicle_location_id, v_issue_qty, v_prod.wholesale_price)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity,
        updated_at = NOW();

    UPDATE stock_request_items
    SET issued_qty = issued_qty + v_issue_qty,
        status = CASE WHEN issued_qty + v_issue_qty >= approved_qty THEN 'Issued' ELSE status END,
        updated_at = NOW()
    WHERE id = v_req_item.id;

    INSERT INTO inventory_movements (
      product_id, from_location_id, to_location_id, movement_type, quantity,
      unit_cost, reference_type, reference_id, reason, responsible_employee, idempotency_key
    ) VALUES (
      v_req_item.product_id, v_shop_id, v_req.vehicle_location_id, 'stock_request_issue', v_issue_qty,
      ROUND(v_prod.cost_ex_tax * 1.16, 2), 'stock_request', p_request_id,
      'Issued ' || v_req.request_no, p_issued_by_name,
      CASE WHEN v_total_issued = 0 THEN p_idempotency_key ELSE NULL END
    );
    v_total_issued := v_total_issued + v_issue_qty;
  END LOOP;

  IF v_total_issued = 0 THEN
    RAISE EXCEPTION 'Specify at least one approved item quantity to issue';
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM stock_request_items
    WHERE request_id = p_request_id AND approved_qty > issued_qty
  ) INTO v_all_issued;

  UPDATE stock_requests
  SET status = CASE WHEN v_all_issued THEN 'Issued' ELSE 'Partially Issued' END,
      issued_by = p_issued_by_name,
      issued_at = NOW(),
      updated_at = NOW()
  WHERE id = p_request_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('stock_request', p_request_id, 'issue', p_issued_by_name,
    jsonb_build_object('request_no', v_req.request_no, 'units_issued', v_total_issued));

  RETURN jsonb_build_object('duplicate', FALSE, 'units_issued', v_total_issued);
END;
$$;

-- B. Fulfil Wholesale Order (Admin confirms physical handover: Shop -> Worker Vehicle)
CREATE OR REPLACE FUNCTION rpc_fulfil_wholesale_order(
  p_idempotency_key TEXT,
  p_order_id UUID,
  p_issued_by_id UUID,
  p_issued_by_name TEXT,
  p_items JSONB,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_order RECORD;
  v_shop_id UUID;
  v_item JSONB;
  v_oi RECORD;
  v_prod RECORD;
  v_shop_bal RECORD;
  v_issue_qty INTEGER;
  v_rej_qty INTEGER;
  v_total_issued INTEGER := 0;
  v_any_rejected BOOLEAN := FALSE;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    IF EXISTS (SELECT 1 FROM fulfilment_records WHERE idempotency_key = p_idempotency_key) THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT * INTO v_order FROM wholesale_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wholesale order not found'; END IF;
  IF v_order.vehicle_location_id IS NULL THEN
    RAISE EXCEPTION 'Order must be linked to an assigned vehicle location before fulfilment';
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_oi FROM wholesale_order_items
    WHERE id = (v_item ->> 'item_id')::UUID AND order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order item not found'; END IF;

    v_issue_qty := COALESCE((v_item ->> 'issued_qty')::INTEGER, 0);
    v_rej_qty := GREATEST(0, v_oi.requested_qty - v_issue_qty);
    IF v_rej_qty > 0 THEN v_any_rejected := TRUE; END IF;

    IF v_issue_qty > 0 THEN
      SELECT * INTO v_prod FROM products WHERE id = v_oi.product_id FOR UPDATE;
      SELECT * INTO v_shop_bal FROM inventory_balances
      WHERE product_id = v_oi.product_id AND location_id = v_shop_id FOR UPDATE;
      IF NOT FOUND OR v_shop_bal.quantity < v_issue_qty THEN
        RAISE EXCEPTION 'Insufficient shop stock for % (available: %, requested: %)',
          v_oi.product_name, COALESCE(v_shop_bal.quantity, 0), v_issue_qty;
      END IF;

      UPDATE inventory_balances
      SET quantity = quantity - v_issue_qty, updated_at = NOW()
      WHERE product_id = v_oi.product_id AND location_id = v_shop_id;

      INSERT INTO inventory_balances (product_id, location_id, quantity, vehicle_selling_price)
      VALUES (v_oi.product_id, v_order.vehicle_location_id, v_issue_qty, v_oi.unit_price)
      ON CONFLICT (product_id, location_id) DO UPDATE
      SET quantity = inventory_balances.quantity + EXCLUDED.quantity,
          updated_at = NOW();

      INSERT INTO inventory_movements (
        product_id, from_location_id, to_location_id, movement_type, quantity,
        unit_cost, reference_type, reference_id, reason, responsible_employee
      ) VALUES (
        v_oi.product_id, v_shop_id, v_order.vehicle_location_id, 'order_fulfilment_issue', v_issue_qty,
        ROUND(v_prod.cost_ex_tax * 1.16, 2), 'wholesale_order', p_order_id,
        'Fulfilment ' || v_order.order_no, p_issued_by_name
      );
      v_total_issued := v_total_issued + v_issue_qty;
    END IF;

    UPDATE wholesale_order_items
    SET approved_qty = v_issue_qty,
        issued_qty = v_issue_qty,
        rejected_qty = v_rej_qty,
        rejection_reason = COALESCE(v_item ->> 'rejection_reason', ''),
        item_status = CASE WHEN v_issue_qty = 0 THEN 'Rejected' WHEN v_rej_qty > 0 THEN 'Partially Fulfilled' ELSE 'Issued' END
    WHERE id = v_oi.id;
  END LOOP;

  INSERT INTO fulfilment_records (
    order_id, issued_by_id, issued_by_name, vehicle_location_id, items_json, notes, idempotency_key
  ) VALUES (
    p_order_id, p_issued_by_id, p_issued_by_name, v_order.vehicle_location_id, p_items, COALESCE(p_notes, ''), p_idempotency_key
  );

  UPDATE wholesale_orders
  SET status = CASE WHEN v_total_issued = 0 THEN 'Cancelled' WHEN v_any_rejected THEN 'Partially Fulfilled' ELSE 'Ready for Collection' END,
      approved_by = p_issued_by_name,
      issued_by = p_issued_by_name,
      issued_at = NOW(),
      updated_at = NOW()
  WHERE id = p_order_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('wholesale_order', p_order_id, 'fulfil', p_issued_by_name,
    jsonb_build_object('order_no', v_order.order_no, 'units_issued', v_total_issued));

  RETURN jsonb_build_object('duplicate', FALSE, 'units_issued', v_total_issued);
END;
$$;

-- C. Record Customer Collection & Payment (deducts accepted_qty from vehicle stock)
CREATE OR REPLACE FUNCTION rpc_record_customer_collection(
  p_idempotency_key TEXT,
  p_order_id UUID,
  p_recorded_by_id UUID,
  p_recorded_by_name TEXT,
  p_items JSONB,
  p_payment_method TEXT,
  p_amount_paid NUMERIC,
  p_payment_reference TEXT DEFAULT '',
  p_payment_date DATE DEFAULT CURRENT_DATE,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_order RECORD;
  v_item JSONB;
  v_oi RECORD;
  v_acc_qty INTEGER;
  v_dec_qty INTEGER;
  v_veh_bal RECORD;
  v_accepted_total NUMERIC(12,2) := 0;
  v_outstanding NUMERIC(12,2) := 0;
  v_any_declined BOOLEAN := FALSE;
  v_all_declined BOOLEAN := TRUE;
  v_col_type TEXT;
  v_new_status TEXT;
  v_cust RECORD;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    IF EXISTS (SELECT 1 FROM customer_collections WHERE idempotency_key = p_idempotency_key) THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT * INTO v_order FROM wholesale_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wholesale order not found'; END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_oi FROM wholesale_order_items
    WHERE id = (v_item ->> 'item_id')::UUID AND order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order item not found'; END IF;

    v_acc_qty := COALESCE((v_item ->> 'accepted_qty')::INTEGER, 0);
    v_dec_qty := GREATEST(0, v_oi.issued_qty - v_acc_qty);
    IF v_acc_qty > v_oi.issued_qty THEN
      RAISE EXCEPTION 'Accepted quantity exceeds issued quantity for %', v_oi.product_name;
    END IF;
    IF v_dec_qty > 0 THEN v_any_declined := TRUE; END IF;
    IF v_acc_qty > 0 THEN v_all_declined := FALSE; END IF;

    IF v_acc_qty > 0 THEN
      SELECT * INTO v_veh_bal FROM inventory_balances
      WHERE product_id = v_oi.product_id AND location_id = v_order.vehicle_location_id FOR UPDATE;
      IF NOT FOUND OR v_veh_bal.quantity < v_acc_qty THEN
        RAISE EXCEPTION 'Insufficient vehicle stock for %', v_oi.product_name;
      END IF;
      UPDATE inventory_balances
      SET quantity = quantity - v_acc_qty, updated_at = NOW()
      WHERE product_id = v_oi.product_id AND location_id = v_order.vehicle_location_id;

      INSERT INTO inventory_movements (
        product_id, from_location_id, movement_type, quantity,
        reference_type, reference_id, reason, responsible_employee
      ) VALUES (
        v_oi.product_id, v_order.vehicle_location_id, 'wholesale_sale', v_acc_qty,
        'wholesale_order', p_order_id, 'Customer collection ' || v_order.order_no, p_recorded_by_name
      );
      v_accepted_total := v_accepted_total + (v_acc_qty * v_oi.unit_price);
    END IF;

    UPDATE wholesale_order_items
    SET accepted_qty = v_acc_qty,
        declined_qty = v_dec_qty,
        item_status = CASE WHEN v_acc_qty = 0 THEN 'Declined' WHEN v_dec_qty > 0 THEN 'Partially Accepted' ELSE 'Collected' END
    WHERE id = v_oi.id;
  END LOOP;

  v_accepted_total := ROUND(v_accepted_total, 2);
  v_outstanding := GREATEST(0, ROUND(v_accepted_total - COALESCE(p_amount_paid, 0), 2));
  v_col_type := CASE WHEN v_all_declined THEN 'declined' WHEN v_any_declined THEN 'partial' ELSE 'full' END;
  v_new_status := CASE
    WHEN v_any_declined THEN 'Awaiting Return Resolution'
    WHEN v_outstanding > 0 THEN 'Partially Completed'
    ELSE 'Completed'
  END;

  INSERT INTO customer_collections (
    order_id, recorded_by_id, recorded_by_name, customer_id, collection_type,
    accepted_amount, payment_method, payment_reference, amount_paid, outstanding_amount,
    payment_date, notes, items_json, idempotency_key
  ) VALUES (
    p_order_id, p_recorded_by_id, p_recorded_by_name, v_order.customer_id, v_col_type,
    v_accepted_total, p_payment_method, COALESCE(p_payment_reference, ''), COALESCE(p_amount_paid, 0),
    v_outstanding, COALESCE(p_payment_date, CURRENT_DATE), COALESCE(p_notes, ''), p_items, p_idempotency_key
  );

  IF COALESCE(p_amount_paid, 0) > 0 THEN
    INSERT INTO payments (
      payment_scope, customer_id, salesman_name, method, amount, notes, payment_date
    ) VALUES (
      'wholesale_sale', v_order.customer_id, v_order.salesperson_name, p_payment_method,
      p_amount_paid, 'Order ' || v_order.order_no || ' ' || COALESCE(p_payment_reference, ''),
      COALESCE(p_payment_date, CURRENT_DATE)
    );
  END IF;

  IF v_outstanding > 0 AND v_order.customer_id IS NOT NULL THEN
    SELECT * INTO v_cust FROM customers WHERE id = v_order.customer_id FOR UPDATE;
    UPDATE customers
    SET credit_balance = credit_balance + v_outstanding,
        total_paid = total_paid + COALESCE(p_amount_paid, 0),
        last_visit = COALESCE(p_payment_date, CURRENT_DATE),
        updated_at = NOW()
    WHERE id = v_order.customer_id;

    INSERT INTO customer_ledgers (
      customer_id, channel, entry_type, reference_id, debit_amount, running_balance, notes
    ) VALUES (
      v_order.customer_id, 'wholesale', 'credit_sale', p_order_id, v_outstanding,
      v_cust.credit_balance + v_outstanding, 'Order ' || v_order.order_no
    );
  END IF;

  UPDATE wholesale_orders
  SET accepted_amount = v_accepted_total,
      paid_amount = COALESCE(p_amount_paid, 0),
      outstanding_amount = v_outstanding,
      status = v_new_status,
      updated_at = NOW()
  WHERE id = p_order_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('wholesale_order', p_order_id, 'customer_collection', p_recorded_by_name,
    jsonb_build_object('order_no', v_order.order_no, 'accepted_amount', v_accepted_total, 'paid', p_amount_paid, 'outstanding', v_outstanding));

  RETURN jsonb_build_object('duplicate', FALSE, 'status', v_new_status, 'accepted_amount', v_accepted_total, 'outstanding_amount', v_outstanding);
END;
$$;

-- D. Record Customer Rejected / Returned Item (Sellable -> Vehicle; Damaged -> Quarantine)
CREATE OR REPLACE FUNCTION rpc_record_customer_return(
  p_idempotency_key TEXT,
  p_order_id UUID,
  p_wholesale_sale_id UUID,
  p_vehicle_location_id UUID,
  p_product_id UUID,
  p_quantity INTEGER,
  p_reason TEXT,
  p_condition TEXT,
  p_recorded_by_id UUID,
  p_recorded_by_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_quarantine_id UUID;
  v_prod RECORD;
  v_ret_id UUID;
  v_unit_price NUMERIC(12,2);
  v_ret_amt NUMERIC(12,2);
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    IF EXISTS (SELECT 1 FROM customer_returns WHERE idempotency_key = p_idempotency_key) THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT * INTO v_prod FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
  v_unit_price := v_prod.wholesale_price;
  v_ret_amt := ROUND(v_unit_price * p_quantity, 2);

  INSERT INTO customer_returns (
    order_id, wholesale_sale_id, vehicle_location_id, product_id,
    recorded_by_id, recorded_by_name, quantity, unit_price, return_amount,
    reason, condition, restored_to_vehicle, idempotency_key
  ) VALUES (
    p_order_id, p_wholesale_sale_id, p_vehicle_location_id, p_product_id,
    p_recorded_by_id, p_recorded_by_name, p_quantity, v_unit_price, v_ret_amt,
    p_reason, p_condition, (p_condition = 'sellable'), p_idempotency_key
  ) RETURNING id INTO v_ret_id;

  IF p_condition = 'sellable' THEN
    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (p_product_id, p_vehicle_location_id, p_quantity)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity,
        updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, to_location_id, movement_type, quantity,
      reference_type, reference_id, reason, responsible_employee
    ) VALUES (
      p_product_id, p_vehicle_location_id, 'customer_return_vehicle', p_quantity,
      'customer_return', v_ret_id, p_reason, p_recorded_by_name
    );
  ELSE
    SELECT id INTO v_quarantine_id FROM inventory_locations WHERE location_type = 'quarantine' LIMIT 1;
    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (p_product_id, v_quarantine_id, p_quantity)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity,
        updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, to_location_id, movement_type, quantity,
      reference_type, reference_id, reason, responsible_employee
    ) VALUES (
      p_product_id, v_quarantine_id, 'quarantine_in', p_quantity,
      'customer_return', v_ret_id, p_reason, p_recorded_by_name
    );

    INSERT INTO damaged_stock (
      product_id, location_id, quantity, source_transaction_type, source_transaction_id,
      return_reason, defect_description, employee_id, employee_name
    ) VALUES (
      p_product_id, v_quarantine_id, p_quantity, 'customer_return', v_ret_id,
      p_reason, p_reason, p_recorded_by_id, p_recorded_by_name
    );
  END IF;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('customer_return', v_ret_id, 'record', p_recorded_by_name,
    jsonb_build_object('product', v_prod.name, 'qty', p_quantity, 'condition', p_condition));

  RETURN jsonb_build_object('duplicate', FALSE, 'return_id', v_ret_id);
END;
$$;

-- E. Complete Return to Main Shop (Admin confirms actual receipt from vehicle)
CREATE OR REPLACE FUNCTION rpc_complete_shop_return(
  p_idempotency_key TEXT,
  p_shop_return_id UUID,
  p_reviewed_by_name TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_sr RECORD;
  v_shop_id UUID;
  v_quarantine_id UUID;
  v_item JSONB;
  v_sri RECORD;
  v_veh_bal RECORD;
  v_recv_qty INTEGER;
  v_cond TEXT;
  v_total_recv INTEGER := 0;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    IF EXISTS (SELECT 1 FROM inventory_movements WHERE idempotency_key = p_idempotency_key) THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT * INTO v_sr FROM shop_returns WHERE id = p_shop_return_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shop return request not found'; END IF;
  IF v_sr.status IN ('Completed', 'Rejected') THEN
    RAISE EXCEPTION 'Shop return is already %', v_sr.status;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
  SELECT id INTO v_quarantine_id FROM inventory_locations WHERE location_type = 'quarantine' LIMIT 1;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_sri FROM shop_return_items
    WHERE id = (v_item ->> 'item_id')::UUID AND shop_return_id = p_shop_return_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Shop return item not found'; END IF;

    v_recv_qty := COALESCE((v_item ->> 'received_qty')::INTEGER, 0);
    v_cond := COALESCE(v_item ->> 'condition', v_sri.condition);
    IF v_recv_qty > v_sri.requested_qty THEN
      RAISE EXCEPTION 'Received quantity cannot exceed requested quantity for %', v_sri.product_name;
    END IF;

    IF v_recv_qty > 0 THEN
      SELECT * INTO v_veh_bal FROM inventory_balances
      WHERE product_id = v_sri.product_id AND location_id = v_sr.vehicle_location_id FOR UPDATE;
      IF NOT FOUND OR v_veh_bal.quantity < v_recv_qty THEN
        RAISE EXCEPTION 'Insufficient vehicle stock for %', v_sri.product_name;
      END IF;

      UPDATE inventory_balances
      SET quantity = quantity - v_recv_qty, updated_at = NOW()
      WHERE product_id = v_sri.product_id AND location_id = v_sr.vehicle_location_id;

      IF v_cond = 'sellable' THEN
        INSERT INTO inventory_balances (product_id, location_id, quantity)
        VALUES (v_sri.product_id, v_shop_id, v_recv_qty)
        ON CONFLICT (product_id, location_id) DO UPDATE
        SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

        INSERT INTO inventory_movements (
          product_id, from_location_id, to_location_id, movement_type, quantity,
          reference_type, reference_id, reason, responsible_employee, idempotency_key
        ) VALUES (
          v_sri.product_id, v_sr.vehicle_location_id, v_shop_id, 'shop_return', v_recv_qty,
          'shop_return', p_shop_return_id, 'Return ' || v_sr.return_no, p_reviewed_by_name,
          CASE WHEN v_total_recv = 0 THEN p_idempotency_key ELSE NULL END
        );
      ELSE
        INSERT INTO inventory_balances (product_id, location_id, quantity)
        VALUES (v_sri.product_id, v_quarantine_id, v_recv_qty)
        ON CONFLICT (product_id, location_id) DO UPDATE
        SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

        INSERT INTO inventory_movements (
          product_id, from_location_id, to_location_id, movement_type, quantity,
          reference_type, reference_id, reason, responsible_employee, idempotency_key
        ) VALUES (
          v_sri.product_id, v_sr.vehicle_location_id, v_quarantine_id, 'quarantine_in', v_recv_qty,
          'shop_return', p_shop_return_id, 'Damaged return ' || v_sr.return_no, p_reviewed_by_name,
          CASE WHEN v_total_recv = 0 THEN p_idempotency_key ELSE NULL END
        );

        INSERT INTO damaged_stock (
          product_id, location_id, quantity, source_transaction_type, source_transaction_id,
          return_reason, defect_description, employee_id, employee_name
        ) VALUES (
          v_sri.product_id, v_quarantine_id, v_recv_qty, 'shop_return', p_shop_return_id,
          COALESCE(v_item ->> 'reason', v_sri.reason), COALESCE(v_item ->> 'reason', v_sri.reason),
          v_sr.requester_id, v_sr.requester_name
        );
      END IF;
      v_total_recv := v_total_recv + v_recv_qty;
    END IF;

    UPDATE shop_return_items
    SET received_qty = v_recv_qty,
        rejected_qty = GREATEST(0, requested_qty - v_recv_qty),
        condition = v_cond,
        decision = CASE WHEN v_recv_qty > 0 THEN 'Approved' ELSE 'Rejected' END,
        reason = COALESCE(v_item ->> 'reason', reason)
    WHERE id = v_sri.id;
  END LOOP;

  UPDATE shop_returns
  SET status = CASE WHEN v_total_recv > 0 THEN 'Completed' ELSE 'Rejected' END,
      reviewed_by = p_reviewed_by_name,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_shop_return_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('shop_return', p_shop_return_id, 'complete', p_reviewed_by_name,
    jsonb_build_object('return_no', v_sr.return_no, 'units_received', v_total_recv));

  RETURN jsonb_build_object('duplicate', FALSE, 'units_received', v_total_recv);
END;
$$;

-- F. Decide Damaged / Quarantine Stock
CREATE OR REPLACE FUNCTION rpc_decide_damaged_stock(
  p_idempotency_key TEXT,
  p_damaged_id UUID,
  p_decision TEXT,
  p_decided_by_name TEXT,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_ds RECORD;
  v_shop_id UUID;
  v_q_bal RECORD;
  v_mv_type TEXT;
BEGIN
  SELECT * INTO v_ds FROM damaged_stock WHERE id = p_damaged_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Damaged stock record not found'; END IF;
  IF v_ds.decision <> 'Pending' THEN
    RAISE EXCEPTION 'Damaged stock record already resolved as %', v_ds.decision;
  END IF;

  SELECT * INTO v_q_bal FROM inventory_balances
  WHERE product_id = v_ds.product_id AND location_id = v_ds.location_id FOR UPDATE;
  IF FOUND AND v_q_bal.quantity >= v_ds.quantity THEN
    UPDATE inventory_balances SET quantity = quantity - v_ds.quantity, updated_at = NOW()
    WHERE product_id = v_ds.product_id AND location_id = v_ds.location_id;
  END IF;

  IF p_decision IN ('Restored to Sellable', 'Repaired') THEN
    SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (v_ds.product_id, v_shop_id, v_ds.quantity)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();
    v_mv_type := 'quarantine_restore';
  ELSIF p_decision = 'Return to Supplier' THEN
    v_mv_type := 'quarantine_supplier_return';
  ELSE
    v_mv_type := 'quarantine_writeoff';
  END IF;

  INSERT INTO inventory_movements (
    product_id, from_location_id, to_location_id, movement_type, quantity,
    reference_type, reference_id, reason, responsible_employee, idempotency_key
  ) VALUES (
    v_ds.product_id, v_ds.location_id,
    CASE WHEN p_decision IN ('Restored to Sellable', 'Repaired') THEN v_shop_id ELSE NULL END,
    v_mv_type, v_ds.quantity, 'damaged_stock', p_damaged_id,
    p_decision || ': ' || COALESCE(p_notes, ''), p_decided_by_name, p_idempotency_key
  );

  UPDATE damaged_stock
  SET decision = p_decision,
      decided_by = p_decided_by_name,
      decided_at = NOW(),
      decision_notes = COALESCE(p_notes, '')
  WHERE id = p_damaged_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('damaged_stock', p_damaged_id, 'decide', p_decided_by_name,
    jsonb_build_object('decision', p_decision, 'qty', v_ds.quantity));

  RETURN jsonb_build_object('duplicate', FALSE, 'decision', p_decision);
END;
$$;

-- G. Approve / Reject Wholesale Sale Void Request (Preserves original sale, creates reversal)
CREATE OR REPLACE FUNCTION rpc_decide_sale_void(
  p_idempotency_key TEXT,
  p_void_request_id UUID,
  p_decision TEXT,
  p_reviewed_by_name TEXT,
  p_review_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_vr RECORD;
  v_sale RECORD;
  v_si RECORD;
  v_cust RECORD;
BEGIN
  SELECT * INTO v_vr FROM sale_void_requests WHERE id = p_void_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Void request not found'; END IF;
  IF v_vr.status <> 'Pending' THEN
    RAISE EXCEPTION 'Void request already %', v_vr.status;
  END IF;

  IF p_decision = 'Rejected' THEN
    UPDATE sale_void_requests
    SET status = 'Rejected', reviewed_by = p_reviewed_by_name, reviewed_at = NOW(), review_notes = COALESCE(p_review_notes, '')
    WHERE id = p_void_request_id;
    RETURN jsonb_build_object('status', 'Rejected');
  END IF;

  SELECT * INTO v_sale FROM wholesale_sales WHERE id = v_vr.wholesale_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wholesale sale not found'; END IF;
  IF v_sale.status = 'revoked' THEN
    RAISE EXCEPTION 'Sale is already voided/revoked';
  END IF;

  -- Preserve original sale, mark status = 'revoked'
  UPDATE wholesale_sales SET status = 'revoked' WHERE id = v_sale.id;

  -- Restore items to vehicle stock
  FOR v_si IN SELECT * FROM sale_items WHERE wholesale_sale_id = v_sale.id
  LOOP
    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (v_si.product_id, v_sale.location_id, v_si.quantity - v_si.returned_qty)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, to_location_id, movement_type, quantity,
      reference_type, reference_id, reason, responsible_employee
    ) VALUES (
      v_si.product_id, v_sale.location_id, 'sale_void', (v_si.quantity - v_si.returned_qty),
      'wholesale_sale', v_sale.id, 'Void ' || v_sale.receipt_no || ': ' || v_vr.reason, p_reviewed_by_name
    );
  END LOOP;

  -- Reverse customer credit if any
  IF v_sale.credit_amount > 0 AND v_sale.customer_id IS NOT NULL THEN
    SELECT * INTO v_cust FROM customers WHERE id = v_sale.customer_id FOR UPDATE;
    UPDATE customers
    SET credit_balance = GREATEST(0, credit_balance - v_sale.credit_amount), updated_at = NOW()
    WHERE id = v_sale.customer_id;

    INSERT INTO customer_ledgers (
      customer_id, channel, entry_type, reference_id, credit_amount, running_balance, notes
    ) VALUES (
      v_sale.customer_id, 'wholesale', 'adjustment', v_sale.id, v_sale.credit_amount,
      GREATEST(0, v_cust.credit_balance - v_sale.credit_amount), 'Void ' || v_sale.receipt_no
    );
  END IF;

  -- Reverse commission accrual if not settled
  IF v_sale.commission > 0 THEN
    UPDATE commissions
    SET total_sales = GREATEST(0, total_sales - v_sale.total),
        earned_commission = GREATEST(0, earned_commission - v_sale.commission),
        balance_due = balance_due - v_sale.commission,
        updated_at = NOW()
    WHERE salesman_name = v_sale.salesman_name;
  END IF;

  UPDATE sale_void_requests
  SET status = 'Approved', reviewed_by = p_reviewed_by_name, reviewed_at = NOW(), review_notes = COALESCE(p_review_notes, '')
  WHERE id = p_void_request_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('wholesale_sale', v_sale.id, 'void_approved', p_reviewed_by_name,
    jsonb_build_object('receipt_no', v_sale.receipt_no, 'reason', v_vr.reason, 'total_reversed', v_sale.total));

  RETURN jsonb_build_object('status', 'Approved', 'receipt_no', v_sale.receipt_no);
END;
$$;
