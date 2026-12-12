-- ============================================================================
-- AMANI MOTOSPARES - AUTHENTICATION, RBAC, TRANSFERS & STAFF MESSAGING
-- Migration 004: Staff Profiles, Commission Confidentiality RLS,
--                Atomic Location Transfers, and Amani Messages + Realtime
-- ============================================================================

-- 1. Staff Profiles (linked 1:1 with Supabase Auth users)
CREATE TABLE IF NOT EXISTS staff_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN (
    'administrator',
    'wholesale_staff',
    'retail_cashier',
    'inventory_manager'
  )),
  department TEXT NOT NULL DEFAULT 'Operations',
  assigned_location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_profiles_role ON staff_profiles (role, is_active);

-- 2. Helper functions for RLS policies
CREATE OR REPLACE FUNCTION auth_staff_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM staff_profiles WHERE id = auth.uid() AND is_active = TRUE LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION auth_assigned_location_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT assigned_location_id FROM staff_profiles WHERE id = auth.uid() AND is_active = TRUE LIMIT 1;
$$;

ALTER TABLE staff_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_profiles_self_select ON staff_profiles;
CREATE POLICY staff_profiles_self_select ON staff_profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR auth_staff_role() = 'administrator');

DROP POLICY IF EXISTS staff_profiles_admin_all ON staff_profiles;
CREATE POLICY staff_profiles_admin_all ON staff_profiles
  FOR ALL TO authenticated
  USING (auth_staff_role() = 'administrator')
  WITH CHECK (auth_staff_role() = 'administrator');

-- 3. Commission Confidentiality at Database Level
-- Only administrators can read or modify commissions.
DROP POLICY IF EXISTS commissions_admin_only ON commissions;
CREATE POLICY commissions_admin_only ON commissions
  FOR ALL TO authenticated
  USING (auth_staff_role() = 'administrator')
  WITH CHECK (auth_staff_role() = 'administrator');

-- Safe worker view for wholesale sales (explicitly excludes commission, cost, profit)
CREATE OR REPLACE VIEW wholesale_sales_worker_view AS
SELECT
  id,
  receipt_no,
  location_id,
  salesman_name,
  customer_id,
  customer_name,
  total,
  cash_amount,
  mobile_amount,
  credit_amount,
  settled,
  settlement_id,
  status,
  sale_date,
  created_at
FROM wholesale_sales;

-- Role-scoped RLS policies for authenticated direct-DB access
DROP POLICY IF EXISTS wholesale_sales_role_select ON wholesale_sales;
CREATE POLICY wholesale_sales_role_select ON wholesale_sales
  FOR SELECT TO authenticated
  USING (
    auth_staff_role() = 'administrator'
    OR (
      auth_staff_role() = 'wholesale_staff'
      AND (auth_assigned_location_id() IS NULL OR location_id = auth_assigned_location_id())
    )
  );

DROP POLICY IF EXISTS inventory_locations_role_select ON inventory_locations;
CREATE POLICY inventory_locations_role_select ON inventory_locations
  FOR SELECT TO authenticated
  USING (
    auth_staff_role() IN ('administrator', 'inventory_manager', 'retail_cashier')
    OR (
      auth_staff_role() = 'wholesale_staff'
      AND (auth_assigned_location_id() IS NULL OR id = auth_assigned_location_id())
    )
  );

DROP POLICY IF EXISTS inventory_balances_role_select ON inventory_balances;
CREATE POLICY inventory_balances_role_select ON inventory_balances
  FOR SELECT TO authenticated
  USING (
    auth_staff_role() IN ('administrator', 'inventory_manager', 'retail_cashier')
    OR (
      auth_staff_role() = 'wholesale_staff'
      AND (auth_assigned_location_id() IS NULL OR location_id = auth_assigned_location_id())
    )
  );

-- 4. Inventory Transfers Enhancements
ALTER TABLE inventory_movements
  ADD COLUMN IF NOT EXISTS responsible_employee TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS transfer_date DATE NOT NULL DEFAULT CURRENT_DATE;

ALTER TABLE inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_movement_type_check;
ALTER TABLE inventory_movements ADD CONSTRAINT inventory_movements_movement_type_check
  CHECK (movement_type IN (
    'purchase_receive',
    'retail_sale',
    'wholesale_sale',
    'vehicle_load',
    'vehicle_unload',
    'location_transfer',
    'retail_return',
    'wholesale_return',
    'stock_adjustment',
    'shortage_writeoff',
    'sale_revoke'
  ));

CREATE OR REPLACE FUNCTION rpc_transfer_stock(
  p_idempotency_key TEXT,
  p_from_location_id UUID,
  p_to_location_id UUID,
  p_items JSONB,
  p_responsible_employee TEXT DEFAULT '',
  p_transfer_date DATE DEFAULT CURRENT_DATE,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_from_loc RECORD;
  v_to_loc RECORD;
  v_item JSONB;
  v_product RECORD;
  v_from_bal RECORD;
  v_qty INTEGER;
  v_count INTEGER := 0;
  v_actor TEXT := COALESCE(NULLIF(TRIM(p_responsible_employee), ''), 'Staff');
  v_tdate DATE := COALESCE(p_transfer_date, CURRENT_DATE);
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM inventory_movements WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  IF p_from_location_id = p_to_location_id THEN
    RAISE EXCEPTION 'Source and destination locations must be different';
  END IF;

  SELECT * INTO v_from_loc FROM inventory_locations WHERE id = p_from_location_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source location not found';
  END IF;

  SELECT * INTO v_to_loc FROM inventory_locations WHERE id = p_to_location_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Destination location not found';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Transfer quantity must be greater than zero';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    SELECT * INTO v_from_bal FROM inventory_balances
    WHERE product_id = v_product.id AND location_id = p_from_location_id FOR UPDATE;
    IF NOT FOUND OR v_from_bal.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock at % for % (available: %, requested: %)',
        v_from_loc.name, v_product.name, COALESCE(v_from_bal.quantity, 0), v_qty;
    END IF;

    UPDATE inventory_balances
    SET quantity = quantity - v_qty, updated_at = NOW()
    WHERE product_id = v_product.id AND location_id = p_from_location_id;

    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (v_product.id, p_to_location_id, v_qty)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity,
        updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, from_location_id, to_location_id, movement_type, quantity,
      unit_cost, reference_type, reason, responsible_employee, transfer_date, idempotency_key
    ) VALUES (
      v_product.id, p_from_location_id, p_to_location_id, 'location_transfer', v_qty,
      ROUND(v_product.cost_ex_tax * 1.16, 2), 'transfer',
      COALESCE(NULLIF(TRIM(p_reason), ''), v_from_loc.name || ' -> ' || v_to_loc.name),
      v_actor, v_tdate,
      CASE WHEN v_count = 0 THEN p_idempotency_key ELSE NULL END
    );

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES (
    'inventory_transfer', p_to_location_id, 'transfer', v_actor,
    jsonb_build_object(
      'from', v_from_loc.name,
      'to', v_to_loc.name,
      'items_count', v_count,
      'transfer_date', v_tdate
    )
  );

  RETURN jsonb_build_object('duplicate', FALSE, 'items_transferred', v_count);
END;
$$;

-- 5. Internal Staff Messaging ("Amani Messages")
CREATE TABLE IF NOT EXISTS staff_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN (
    'Stock Issue',
    'Customer Issue',
    'Payment Issue',
    'Technical Support',
    'General'
  )),
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Resolved')),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_preview TEXT NOT NULL DEFAULT '',
  unread_by_admin INTEGER NOT NULL DEFAULT 0 CHECK (unread_by_admin >= 0),
  unread_by_employee INTEGER NOT NULL DEFAULT 0 CHECK (unread_by_employee >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_conv_emp ON staff_conversations (employee_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_conv_status ON staff_conversations (status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS staff_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES staff_conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES staff_profiles(id) ON DELETE RESTRICT,
  sender_name TEXT NOT NULL DEFAULT '',
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL CHECK (char_length(trim(body)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_messages_conv ON staff_messages (conversation_id, created_at ASC);

ALTER TABLE staff_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_messages ENABLE ROW LEVEL SECURITY;

-- Conversations RLS: workers see/create only their own; admins see/manage all
DROP POLICY IF EXISTS staff_conv_select ON staff_conversations;
CREATE POLICY staff_conv_select ON staff_conversations
  FOR SELECT TO authenticated
  USING (employee_id = auth.uid() OR auth_staff_role() = 'administrator');

DROP POLICY IF EXISTS staff_conv_insert ON staff_conversations;
CREATE POLICY staff_conv_insert ON staff_conversations
  FOR INSERT TO authenticated
  WITH CHECK (employee_id = auth.uid() OR auth_staff_role() = 'administrator');

DROP POLICY IF EXISTS staff_conv_update_admin ON staff_conversations;
CREATE POLICY staff_conv_update_admin ON staff_conversations
  FOR UPDATE TO authenticated
  USING (auth_staff_role() = 'administrator')
  WITH CHECK (auth_staff_role() = 'administrator');

-- Messages RLS: workers see only messages in their own conversations, cannot impersonate, cannot edit/delete
DROP POLICY IF EXISTS staff_msg_select ON staff_messages;
CREATE POLICY staff_msg_select ON staff_messages
  FOR SELECT TO authenticated
  USING (
    auth_staff_role() = 'administrator'
    OR EXISTS (
      SELECT 1 FROM staff_conversations c
      WHERE c.id = staff_messages.conversation_id
        AND c.employee_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS staff_msg_insert ON staff_messages;
CREATE POLICY staff_msg_insert ON staff_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND (
      auth_staff_role() = 'administrator'
      OR EXISTS (
        SELECT 1 FROM staff_conversations c
        WHERE c.id = staff_messages.conversation_id
          AND c.employee_id = auth.uid()
      )
    )
  );

-- Enable Supabase Realtime for live messaging updates
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE staff_conversations;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE staff_messages;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
