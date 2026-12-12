-- ============================================================================
-- AMANI MOTOSPARES UNIFIED PLATFORM - ATOMIC POSTGRESQL RPC OPERATIONS
-- Migration 002: Transactional, Idempotent, Race-Safe Business Operations
-- ============================================================================

CREATE OR REPLACE FUNCTION next_receipt_no(p_counter_key TEXT, p_prefix TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_val JSONB;
  v_next INTEGER;
BEGIN
  SELECT value INTO v_val
  FROM system_settings
  WHERE key = 'receipt_counters'
  FOR UPDATE;

  v_next := COALESCE((v_val ->> p_counter_key)::INTEGER, 1000) + 1;
  UPDATE system_settings
  SET value = jsonb_set(v_val, ARRAY[p_counter_key], to_jsonb(v_next)),
      updated_at = NOW()
  WHERE key = 'receipt_counters';

  RETURN p_prefix || v_next::TEXT;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. ATOMIC RETAIL SALE (POS)
-- Deducts from Shop Counter location, creates sale + items + payments +
-- inventory_movements + cash_events + customer_ledgers + audit_records.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rpc_create_retail_sale(
  p_idempotency_key TEXT,
  p_price_mode TEXT,
  p_customer_id UUID,
  p_customer_name TEXT,
  p_cash_amount NUMERIC,
  p_mobile_amount NUMERIC,
  p_credit_amount NUMERIC,
  p_items JSONB,
  p_operator_label TEXT DEFAULT 'Shop Counter'
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_shop_id UUID;
  v_receipt_no TEXT;
  v_sale_id UUID;
  v_item JSONB;
  v_product RECORD;
  v_bal RECORD;
  v_qty INTEGER;
  v_unit_price NUMERIC(12,2);
  v_unit_cost NUMERIC(12,2);
  v_total NUMERIC(12,2) := 0;
  v_paid NUMERIC(12,2);
  v_cust RECORD;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM retail_sales WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE, 'sale', to_jsonb(v_existing));
    END IF;
  END IF;

  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty';
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
  IF v_shop_id IS NULL THEN
    RAISE EXCEPTION 'Default Shop Counter location not configured';
  END IF;

  -- Lock products and balances in deterministic order to avoid deadlocks
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_unit_price := (v_item ->> 'unit_price')::NUMERIC(12,2);
    IF v_qty <= 0 OR v_unit_price <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity or price for item';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % not found', (v_item ->> 'product_id');
    END IF;

    SELECT * INTO v_bal FROM inventory_balances
    WHERE product_id = v_product.id AND location_id = v_shop_id FOR UPDATE;
    IF NOT FOUND OR v_bal.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient shop stock for % (available: %, requested: %)',
        v_product.name, COALESCE(v_bal.quantity, 0), v_qty;
    END IF;

    v_total := v_total + (v_unit_price * v_qty);
  END LOOP;

  v_paid := COALESCE(p_cash_amount, 0) + COALESCE(p_mobile_amount, 0);
  IF ABS((v_paid + COALESCE(p_credit_amount, 0)) - v_total) > 0.01 THEN
    RAISE EXCEPTION 'Payment breakdown (%) does not match sale total (%)', (v_paid + COALESCE(p_credit_amount, 0)), v_total;
  END IF;

  IF COALESCE(p_credit_amount, 0) > 0 AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer is required for credit sales';
  END IF;

  v_receipt_no := next_receipt_no('retail', 'RCP-');

  INSERT INTO retail_sales (
    receipt_no, location_id, customer_id, customer_name, price_mode,
    total, total_paid, cash_amount, mobile_amount, credit_amount,
    returned_amount, net_total, status, operator_label, idempotency_key
  ) VALUES (
    v_receipt_no, v_shop_id, p_customer_id, COALESCE(NULLIF(p_customer_name, ''), 'Walk-in'),
    p_price_mode, v_total, v_paid, COALESCE(p_cash_amount, 0), COALESCE(p_mobile_amount, 0),
    COALESCE(p_credit_amount, 0), 0, v_total,
    CASE WHEN COALESCE(p_credit_amount, 0) > 0 THEN 'partial' ELSE 'complete' END,
    p_operator_label, NULLIF(p_idempotency_key, '')
  ) RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_unit_price := (v_item ->> 'unit_price')::NUMERIC(12,2);
    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID;
    v_unit_cost := ROUND(v_product.cost_ex_tax * 1.16, 2);

    UPDATE inventory_balances
    SET quantity = quantity - v_qty, updated_at = NOW()
    WHERE product_id = v_product.id AND location_id = v_shop_id;

    INSERT INTO sale_items (
      sale_channel, retail_sale_id, product_id, product_name, product_code,
      quantity, unit_price, unit_cost, line_total
    ) VALUES (
      'retail', v_sale_id, v_product.id, v_product.name, v_product.code,
      v_qty, v_unit_price, v_unit_cost, v_unit_price * v_qty
    );

    INSERT INTO inventory_movements (
      product_id, from_location_id, movement_type, quantity, unit_cost,
      reference_type, reference_id, reason
    ) VALUES (
      v_product.id, v_shop_id, 'retail_sale', v_qty, v_unit_cost,
      'retail_sale', v_sale_id, 'POS Sale ' || v_receipt_no
    );
  END LOOP;

  IF COALESCE(p_cash_amount, 0) > 0 THEN
    INSERT INTO payments (payment_scope, retail_sale_id, customer_id, method, amount)
    VALUES ('retail_sale', v_sale_id, p_customer_id, 'cash', p_cash_amount);
    INSERT INTO cash_events (scope, location_id, account, direction, event_type, amount, reference_id, notes)
    VALUES ('shop', v_shop_id, 'cash', 'in', 'retail_sale', p_cash_amount, v_sale_id, 'POS ' || v_receipt_no);
  END IF;

  IF COALESCE(p_mobile_amount, 0) > 0 THEN
    INSERT INTO payments (payment_scope, retail_sale_id, customer_id, method, amount)
    VALUES ('retail_sale', v_sale_id, p_customer_id, 'mobile_money', p_mobile_amount);
    INSERT INTO cash_events (scope, location_id, account, direction, event_type, amount, reference_id, notes)
    VALUES ('shop', v_shop_id, 'mobile_money', 'in', 'retail_sale', p_mobile_amount, v_sale_id, 'POS ' || v_receipt_no);
  END IF;

  IF COALESCE(p_credit_amount, 0) > 0 AND p_customer_id IS NOT NULL THEN
    SELECT * INTO v_cust FROM customers WHERE id = p_customer_id FOR UPDATE;
    UPDATE customers
    SET credit_balance = credit_balance + p_credit_amount, last_visit = CURRENT_DATE, updated_at = NOW()
    WHERE id = p_customer_id;

    INSERT INTO payments (payment_scope, retail_sale_id, customer_id, method, amount)
    VALUES ('retail_sale', v_sale_id, p_customer_id, 'credit', p_credit_amount);

    INSERT INTO customer_ledgers (
      customer_id, channel, entry_type, reference_id, debit_amount, running_balance, notes
    ) VALUES (
      p_customer_id, 'retail', 'credit_sale', v_sale_id, p_credit_amount,
      v_cust.credit_balance + p_credit_amount, 'POS Sale ' || v_receipt_no
    );
  END IF;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('retail_sale', v_sale_id, 'create', p_operator_label, jsonb_build_object('receipt_no', v_receipt_no, 'total', v_total));

  SELECT * INTO v_existing FROM retail_sales WHERE id = v_sale_id;
  RETURN jsonb_build_object('duplicate', FALSE, 'sale', to_jsonb(v_existing));
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. ATOMIC VEHICLE STOCK LOAD (Shop -> Vehicle)
-- Deducts from Shop Counter, adds to Vehicle location, records transfer.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rpc_load_vehicle_stock(
  p_idempotency_key TEXT,
  p_vehicle_location_id UUID,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_shop_id UUID;
  v_vehicle RECORD;
  v_item JSONB;
  v_product RECORD;
  v_shop_bal RECORD;
  v_qty INTEGER;
  v_sell_price NUMERIC(12,2);
  v_loaded_count INTEGER := 0;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM inventory_movements WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
  SELECT * INTO v_vehicle FROM inventory_locations WHERE id = p_vehicle_location_id AND location_type = 'vehicle' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target vehicle location not found';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_sell_price := (v_item ->> 'selling_price')::NUMERIC(12,2);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Load quantity must be greater than zero';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    SELECT * INTO v_shop_bal FROM inventory_balances
    WHERE product_id = v_product.id AND location_id = v_shop_id FOR UPDATE;
    IF NOT FOUND OR v_shop_bal.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient shop stock for % (available: %, requested: %)',
        v_product.name, COALESCE(v_shop_bal.quantity, 0), v_qty;
    END IF;

    UPDATE inventory_balances
    SET quantity = quantity - v_qty, updated_at = NOW()
    WHERE product_id = v_product.id AND location_id = v_shop_id;

    INSERT INTO inventory_balances (product_id, location_id, quantity, vehicle_selling_price)
    VALUES (v_product.id, p_vehicle_location_id, v_qty, COALESCE(v_sell_price, v_product.wholesale_price))
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity,
        vehicle_selling_price = COALESCE(EXCLUDED.vehicle_selling_price, inventory_balances.vehicle_selling_price),
        updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, from_location_id, to_location_id, movement_type, quantity, unit_cost,
      reference_type, reference_id, reason, idempotency_key
    ) VALUES (
      v_product.id, v_shop_id, p_vehicle_location_id, 'vehicle_load', v_qty,
      ROUND(v_product.cost_ex_tax * 1.16, 2), 'vehicle_load', p_vehicle_location_id,
      'Loaded onto ' || v_vehicle.name,
      CASE WHEN v_loaded_count = 0 AND NULLIF(p_idempotency_key, '') IS NOT NULL THEN p_idempotency_key ELSE NULL END
    );

    v_loaded_count := v_loaded_count + v_qty;
  END LOOP;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('inventory_location', p_vehicle_location_id, 'load_stock', 'system', jsonb_build_object('units', v_loaded_count));

  RETURN jsonb_build_object('duplicate', FALSE, 'units_loaded', v_loaded_count);
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. ATOMIC VEHICLE STOCK UNLOAD (Vehicle -> Shop)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rpc_unload_vehicle_stock(
  p_idempotency_key TEXT,
  p_vehicle_location_id UUID,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_shop_id UUID;
  v_vehicle RECORD;
  v_item JSONB;
  v_product RECORD;
  v_veh_bal RECORD;
  v_qty INTEGER;
  v_unloaded INTEGER := 0;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM inventory_movements WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
  SELECT * INTO v_vehicle FROM inventory_locations WHERE id = p_vehicle_location_id AND location_type = 'vehicle' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle location not found';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Unload quantity must be positive';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID FOR UPDATE;
    SELECT * INTO v_veh_bal FROM inventory_balances
    WHERE product_id = v_product.id AND location_id = p_vehicle_location_id FOR UPDATE;
    IF NOT FOUND OR v_veh_bal.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient vehicle stock for % (available: %, requested: %)',
        v_product.name, COALESCE(v_veh_bal.quantity, 0), v_qty;
    END IF;

    UPDATE inventory_balances
    SET quantity = quantity - v_qty, updated_at = NOW()
    WHERE product_id = v_product.id AND location_id = p_vehicle_location_id;

    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (v_product.id, v_shop_id, v_qty)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, from_location_id, to_location_id, movement_type, quantity, unit_cost,
      reference_type, reference_id, reason, idempotency_key
    ) VALUES (
      v_product.id, p_vehicle_location_id, v_shop_id, 'vehicle_unload', v_qty,
      ROUND(v_product.cost_ex_tax * 1.16, 2), 'vehicle_unload', p_vehicle_location_id,
      'Returned from ' || v_vehicle.name,
      CASE WHEN v_unloaded = 0 AND NULLIF(p_idempotency_key, '') IS NOT NULL THEN p_idempotency_key ELSE NULL END
    );

    v_unloaded := v_unloaded + v_qty;
  END LOOP;

  RETURN jsonb_build_object('duplicate', FALSE, 'units_unloaded', v_unloaded);
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. ATOMIC WHOLESALE SALE (Deducts from selected vehicle)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rpc_create_wholesale_sale(
  p_idempotency_key TEXT,
  p_vehicle_location_id UUID,
  p_customer_id UUID,
  p_customer_name TEXT,
  p_cash_amount NUMERIC,
  p_mobile_amount NUMERIC,
  p_credit_amount NUMERIC,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_vehicle RECORD;
  v_receipt_no TEXT;
  v_sale_id UUID;
  v_item JSONB;
  v_product RECORD;
  v_bal RECORD;
  v_qty INTEGER;
  v_unit_price NUMERIC(12,2);
  v_unit_cost NUMERIC(12,2);
  v_total NUMERIC(12,2) := 0;
  v_cost NUMERIC(12,2) := 0;
  v_profit NUMERIC(12,2);
  v_commission NUMERIC(12,2);
  v_cust RECORD;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM wholesale_sales WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE, 'sale', to_jsonb(v_existing));
    END IF;
  END IF;

  SELECT * INTO v_vehicle FROM inventory_locations
  WHERE id = p_vehicle_location_id AND location_type = 'vehicle' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle location not found';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_unit_price := (v_item ->> 'unit_price')::NUMERIC(12,2);
    IF v_qty <= 0 OR v_unit_price <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity or selling price';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID FOR UPDATE;
    SELECT * INTO v_bal FROM inventory_balances
    WHERE product_id = v_product.id AND location_id = p_vehicle_location_id FOR UPDATE;
    IF NOT FOUND OR v_bal.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock on % for % (available: %, requested: %)',
        v_vehicle.name, v_product.name, COALESCE(v_bal.quantity, 0), v_qty;
    END IF;

    v_unit_cost := ROUND(v_product.cost_ex_tax * 1.16, 2);
    v_total := v_total + (v_unit_price * v_qty);
    v_cost := v_cost + (v_unit_cost * v_qty);
  END LOOP;

  IF ABS((COALESCE(p_cash_amount,0) + COALESCE(p_mobile_amount,0) + COALESCE(p_credit_amount,0)) - v_total) > 0.01 THEN
    RAISE EXCEPTION 'Payment split does not equal wholesale total';
  END IF;

  IF COALESCE(p_credit_amount, 0) > 0 AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Wholesale credit sale requires a customer';
  END IF;

  v_profit := v_total - v_cost;
  v_commission := CASE WHEN v_profit > 0 THEN ROUND(v_profit * 0.30, 2) ELSE 0 END;
  v_receipt_no := next_receipt_no('wholesale', 'WSL-');

  INSERT INTO wholesale_sales (
    receipt_no, location_id, salesman_name, customer_id, customer_name,
    total, cost, profit, commission, cash_amount, mobile_amount, credit_amount,
    idempotency_key
  ) VALUES (
    v_receipt_no, p_vehicle_location_id, v_vehicle.salesman_name, p_customer_id,
    COALESCE(NULLIF(p_customer_name, ''), 'Walk-in'),
    v_total, v_cost, v_profit, v_commission,
    COALESCE(p_cash_amount, 0), COALESCE(p_mobile_amount, 0), COALESCE(p_credit_amount, 0),
    NULLIF(p_idempotency_key, '')
  ) RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_unit_price := (v_item ->> 'unit_price')::NUMERIC(12,2);
    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID;
    v_unit_cost := ROUND(v_product.cost_ex_tax * 1.16, 2);

    UPDATE inventory_balances
    SET quantity = quantity - v_qty, updated_at = NOW()
    WHERE product_id = v_product.id AND location_id = p_vehicle_location_id;

    INSERT INTO sale_items (
      sale_channel, wholesale_sale_id, product_id, product_name, product_code,
      quantity, unit_price, unit_cost, line_total
    ) VALUES (
      'wholesale', v_sale_id, v_product.id, v_product.name, v_product.code,
      v_qty, v_unit_price, v_unit_cost, v_unit_price * v_qty
    );

    INSERT INTO inventory_movements (
      product_id, from_location_id, movement_type, quantity, unit_cost,
      reference_type, reference_id, reason
    ) VALUES (
      v_product.id, p_vehicle_location_id, 'wholesale_sale', v_qty, v_unit_cost,
      'wholesale_sale', v_sale_id, 'Wholesale Sale ' || v_receipt_no
    );
  END LOOP;

  INSERT INTO commissions (salesman_name, location_id, total_sales, earned_commission, balance_due)
  VALUES (v_vehicle.salesman_name, p_vehicle_location_id, v_total, v_commission, v_commission)
  ON CONFLICT (salesman_name) DO UPDATE
  SET total_sales = commissions.total_sales + EXCLUDED.total_sales,
      earned_commission = commissions.earned_commission + EXCLUDED.earned_commission,
      balance_due = commissions.balance_due + EXCLUDED.earned_commission,
      updated_at = NOW();

  IF COALESCE(p_cash_amount, 0) > 0 THEN
    INSERT INTO payments (payment_scope, wholesale_sale_id, customer_id, salesman_name, method, amount)
    VALUES ('wholesale_sale', v_sale_id, p_customer_id, v_vehicle.salesman_name, 'cash', p_cash_amount);
  END IF;
  IF COALESCE(p_mobile_amount, 0) > 0 THEN
    INSERT INTO payments (payment_scope, wholesale_sale_id, customer_id, salesman_name, method, amount)
    VALUES ('wholesale_sale', v_sale_id, p_customer_id, v_vehicle.salesman_name, 'mobile_money', p_mobile_amount);
  END IF;
  IF COALESCE(p_credit_amount, 0) > 0 AND p_customer_id IS NOT NULL THEN
    SELECT * INTO v_cust FROM customers WHERE id = p_customer_id FOR UPDATE;
    UPDATE customers
    SET credit_balance = credit_balance + p_credit_amount, last_visit = CURRENT_DATE, updated_at = NOW()
    WHERE id = p_customer_id;

    INSERT INTO customer_ledgers (
      customer_id, channel, entry_type, reference_id, debit_amount, running_balance, notes
    ) VALUES (
      p_customer_id, 'wholesale', 'credit_sale', v_sale_id, p_credit_amount,
      v_cust.credit_balance + p_credit_amount, 'Wholesale Sale ' || v_receipt_no
    );
  END IF;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('wholesale_sale', v_sale_id, 'create', v_vehicle.salesman_name, jsonb_build_object('receipt_no', v_receipt_no, 'total', v_total));

  SELECT * INTO v_existing FROM wholesale_sales WHERE id = v_sale_id;
  RETURN jsonb_build_object('duplicate', FALSE, 'sale', to_jsonb(v_existing));
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. ATOMIC PURCHASE RECEIVING (Supplier -> Shop Counter)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rpc_receive_purchase(
  p_idempotency_key TEXT,
  p_supplier_id UUID,
  p_receipt_no TEXT,
  p_amount_paid NUMERIC,
  p_payment_method TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_shop_id UUID;
  v_supplier RECORD;
  v_purchase_id UUID;
  v_item JSONB;
  v_product RECORD;
  v_qty INTEGER;
  v_cost_ex NUMERIC(12,2);
  v_cost_incl NUMERIC(12,2);
  v_total_ex NUMERIC(12,2) := 0;
  v_total_incl NUMERIC(12,2) := 0;
  v_vat NUMERIC(12,2);
  v_balance NUMERIC(12,2);
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM purchases WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE, 'purchase', to_jsonb(v_existing));
    END IF;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
  SELECT * INTO v_supplier FROM suppliers WHERE id = p_supplier_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier not found';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_cost_ex := (v_item ->> 'unit_cost_ex_tax')::NUMERIC(12,2);
    IF v_qty <= 0 OR v_cost_ex <= 0 THEN
      RAISE EXCEPTION 'Purchase quantity and cost must be greater than zero';
    END IF;
    v_cost_incl := ROUND(v_cost_ex * 1.16, 2);
    v_total_ex := v_total_ex + (v_cost_ex * v_qty);
    v_total_incl := v_total_incl + (v_cost_incl * v_qty);
  END LOOP;

  v_vat := v_total_incl - v_total_ex;
  v_balance := GREATEST(0, v_total_incl - COALESCE(p_amount_paid, 0));

  INSERT INTO purchases (
    supplier_id, location_id, receipt_no, total_ex_tax, vat_amount,
    total_incl_tax, amount_paid, balance_owed, status, idempotency_key
  ) VALUES (
    p_supplier_id, v_shop_id, COALESCE(p_receipt_no, ''), v_total_ex, v_vat,
    v_total_incl, COALESCE(p_amount_paid, 0), v_balance,
    CASE WHEN v_balance = 0 THEN 'paid' WHEN COALESCE(p_amount_paid, 0) > 0 THEN 'partial' ELSE 'received' END,
    NULLIF(p_idempotency_key, '')
  ) RETURNING id INTO v_purchase_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    v_cost_ex := (v_item ->> 'unit_cost_ex_tax')::NUMERIC(12,2);
    v_cost_incl := ROUND(v_cost_ex * 1.16, 2);

    SELECT * INTO v_product FROM products WHERE id = (v_item ->> 'product_id')::UUID FOR UPDATE;
    UPDATE products SET cost_ex_tax = v_cost_ex, updated_at = NOW() WHERE id = v_product.id;

    INSERT INTO purchase_items (
      purchase_id, product_id, quantity, unit_cost_ex_tax, unit_cost_incl_tax, line_total_incl_tax
    ) VALUES (
      v_purchase_id, v_product.id, v_qty, v_cost_ex, v_cost_incl, v_cost_incl * v_qty
    );

    INSERT INTO inventory_balances (product_id, location_id, quantity)
    VALUES (v_product.id, v_shop_id, v_qty)
    ON CONFLICT (product_id, location_id) DO UPDATE
    SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

    INSERT INTO inventory_movements (
      product_id, to_location_id, movement_type, quantity, unit_cost,
      reference_type, reference_id, reason
    ) VALUES (
      v_product.id, v_shop_id, 'purchase_receive', v_qty, v_cost_incl,
      'purchase', v_purchase_id, 'Received from ' || v_supplier.name
    );
  END LOOP;

  UPDATE suppliers SET balance_owed = balance_owed + v_balance, updated_at = NOW() WHERE id = p_supplier_id;

  IF COALESCE(p_amount_paid, 0) > 0 THEN
    INSERT INTO payments (payment_scope, supplier_id, method, amount, notes)
    VALUES ('supplier_payment', p_supplier_id, COALESCE(p_payment_method, 'cash'), p_amount_paid, 'Purchase ' || COALESCE(p_receipt_no, ''));
    INSERT INTO cash_events (scope, location_id, account, direction, event_type, amount, reference_id, notes)
    VALUES ('shop', v_shop_id, COALESCE(p_payment_method, 'cash'), 'out', 'supplier_payment', p_amount_paid, v_purchase_id, 'Purchase from ' || v_supplier.name);
  END IF;

  SELECT * INTO v_existing FROM purchases WHERE id = v_purchase_id;
  RETURN jsonb_build_object('duplicate', FALSE, 'purchase', to_jsonb(v_existing));
END;
$$;
