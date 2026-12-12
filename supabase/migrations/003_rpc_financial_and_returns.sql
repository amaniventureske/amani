-- ============================================================================
-- AMANI MOTOSPARES UNIFIED PLATFORM - ATOMIC RPCs (PART 2)
-- Migration 003: Adjustments, Returns, Settlements, Payments, Expenses & Revokes
-- ============================================================================

-- 1. ATOMIC STOCK ADJUSTMENT (Add / Deduct / Write-off with negative stock guard)
CREATE OR REPLACE FUNCTION rpc_adjust_stock(
  p_idempotency_key TEXT,
  p_product_id UUID,
  p_location_id UUID,
  p_delta INTEGER,
  p_reason TEXT,
  p_movement_type TEXT DEFAULT 'stock_adjustment'
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_product RECORD;
  v_bal RECORD;
  v_new_qty INTEGER;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM inventory_movements WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  IF p_delta = 0 THEN
    RAISE EXCEPTION 'Adjustment quantity cannot be zero';
  END IF;

  SELECT * INTO v_product FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found';
  END IF;

  SELECT * INTO v_bal FROM inventory_balances
  WHERE product_id = p_product_id AND location_id = p_location_id FOR UPDATE;

  v_new_qty := COALESCE(v_bal.quantity, 0) + p_delta;
  IF v_new_qty < 0 THEN
    RAISE EXCEPTION 'Stock cannot go negative for % (current: %, delta: %)',
      v_product.name, COALESCE(v_bal.quantity, 0), p_delta;
  END IF;

  INSERT INTO inventory_balances (product_id, location_id, quantity)
  VALUES (p_product_id, p_location_id, v_new_qty)
  ON CONFLICT (product_id, location_id) DO UPDATE
  SET quantity = v_new_qty, updated_at = NOW();

  INSERT INTO inventory_movements (
    product_id,
    from_location_id,
    to_location_id,
    movement_type,
    quantity,
    unit_cost,
    reference_type,
    reference_id,
    reason,
    idempotency_key
  ) VALUES (
    p_product_id,
    CASE WHEN p_delta < 0 THEN p_location_id ELSE NULL END,
    CASE WHEN p_delta > 0 THEN p_location_id ELSE NULL END,
    p_movement_type,
    ABS(p_delta),
    ROUND(v_product.cost_ex_tax * 1.16, 2),
    'stock_adjustment',
    p_location_id,
    COALESCE(NULLIF(p_reason, ''), 'Manual stock adjustment'),
    NULLIF(p_idempotency_key, '')
  );

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('inventory_balance', p_product_id, 'adjust', 'system', jsonb_build_object('location_id', p_location_id, 'delta', p_delta, 'new_qty', v_new_qty, 'reason', p_reason));

  RETURN jsonb_build_object('duplicate', FALSE, 'new_quantity', v_new_qty);
END;
$$;

-- 2. ATOMIC RETURN APPROVAL / REJECTION
CREATE OR REPLACE FUNCTION rpc_decide_return(
  p_return_id UUID,
  p_decision TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_ret RECORD;
  v_shop_id UUID;
  v_item RECORD;
  v_rsale RECORD;
  v_wsale RECORD;
  v_refund NUMERIC(12,2);
  v_cash_ref NUMERIC(12,2) := 0;
  v_mob_ref NUMERIC(12,2) := 0;
  v_cred_ref NUMERIC(12,2) := 0;
  v_cust RECORD;
  v_profit_rev NUMERIC(12,2);
  v_comm_rev NUMERIC(12,2);
BEGIN
  SELECT * INTO v_ret FROM returns WHERE id = p_return_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return record not found';
  END IF;
  IF v_ret.status <> 'pending' THEN
    RETURN jsonb_build_object('already_decided', TRUE, 'return', to_jsonb(v_ret));
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE returns SET status = 'rejected', resolved_at = NOW() WHERE id = p_return_id;
    SELECT * INTO v_ret FROM returns WHERE id = p_return_id;
    RETURN jsonb_build_object('already_decided', FALSE, 'return', to_jsonb(v_ret));
  END IF;

  IF p_decision <> 'approved' THEN
    RAISE EXCEPTION 'Invalid return decision: %', p_decision;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;
  SELECT * INTO v_item FROM sale_items WHERE id = v_ret.sale_item_id FOR UPDATE;
  IF (v_item.returned_qty + v_ret.quantity) > v_item.quantity THEN
    RAISE EXCEPTION 'Return quantity exceeds remaining returnable quantity';
  END IF;

  v_refund := ROUND(v_ret.unit_price * v_ret.quantity, 2);

  -- Restore returned stock to Shop Counter
  INSERT INTO inventory_balances (product_id, location_id, quantity)
  VALUES (v_ret.product_id, v_shop_id, v_ret.quantity)
  ON CONFLICT (product_id, location_id) DO UPDATE
  SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

  UPDATE sale_items SET returned_qty = returned_qty + v_ret.quantity WHERE id = v_item.id;

  IF v_ret.channel = 'retail' THEN
    SELECT * INTO v_rsale FROM retail_sales WHERE id = v_ret.retail_sale_id FOR UPDATE;
    IF v_rsale.total > 0 THEN
      v_cash_ref := ROUND(v_refund * v_rsale.cash_amount / v_rsale.total, 2);
      v_mob_ref := ROUND(v_refund * v_rsale.mobile_amount / v_rsale.total, 2);
      v_cred_ref := GREATEST(0, v_refund - v_cash_ref - v_mob_ref);
    END IF;

    UPDATE retail_sales
    SET returned_amount = returned_amount + v_refund,
        net_total = GREATEST(0, total - (returned_amount + v_refund))
    WHERE id = v_rsale.id;

    IF v_cash_ref > 0 THEN
      INSERT INTO cash_events (scope, location_id, account, direction, event_type, amount, reference_id, notes)
      VALUES ('shop', v_shop_id, 'cash', 'out', 'return_refund', v_cash_ref, p_return_id, 'Return ' || v_rsale.receipt_no);
    END IF;
    IF v_mob_ref > 0 THEN
      INSERT INTO cash_events (scope, location_id, account, direction, event_type, amount, reference_id, notes)
      VALUES ('shop', v_shop_id, 'mobile_money', 'out', 'return_refund', v_mob_ref, p_return_id, 'Return ' || v_rsale.receipt_no);
    END IF;
    IF v_cred_ref > 0 AND v_rsale.customer_id IS NOT NULL THEN
      SELECT * INTO v_cust FROM customers WHERE id = v_rsale.customer_id FOR UPDATE;
      UPDATE customers SET credit_balance = GREATEST(0, credit_balance - v_cred_ref), updated_at = NOW() WHERE id = v_cust.id;
      INSERT INTO customer_ledgers (customer_id, channel, entry_type, reference_id, credit_amount, running_balance, notes)
      VALUES (v_cust.id, 'retail', 'return_credit', p_return_id, v_cred_ref, GREATEST(0, v_cust.credit_balance - v_cred_ref), 'Return ' || v_rsale.receipt_no);
    END IF;

    INSERT INTO inventory_movements (product_id, to_location_id, movement_type, quantity, unit_cost, reference_type, reference_id, reason)
    VALUES (v_ret.product_id, v_shop_id, 'retail_return', v_ret.quantity, v_ret.unit_cost, 'return', p_return_id, v_ret.reason);
  ELSE
    SELECT * INTO v_wsale FROM wholesale_sales WHERE id = v_ret.wholesale_sale_id FOR UPDATE;
    v_profit_rev := (v_ret.unit_price - v_ret.unit_cost) * v_ret.quantity;
    v_comm_rev := CASE WHEN v_profit_rev > 0 THEN ROUND(v_profit_rev * 0.30, 2) ELSE 0 END;

    UPDATE commissions
    SET total_sales = total_sales - v_refund,
        earned_commission = earned_commission - v_comm_rev,
        balance_due = balance_due - v_comm_rev,
        updated_at = NOW()
    WHERE salesman_name = v_wsale.salesman_name;

    INSERT INTO inventory_movements (product_id, to_location_id, movement_type, quantity, unit_cost, reference_type, reference_id, reason)
    VALUES (v_ret.product_id, v_shop_id, 'wholesale_return', v_ret.quantity, v_ret.unit_cost, 'return', p_return_id, v_ret.reason);
  END IF;

  UPDATE returns
  SET status = 'approved',
      refund_amount = v_refund,
      cash_refund = v_cash_ref,
      mobile_refund = v_mob_ref,
      credit_refund = v_cred_ref,
      resolved_at = NOW()
  WHERE id = p_return_id;

  SELECT * INTO v_ret FROM returns WHERE id = p_return_id;
  RETURN jsonb_build_object('already_decided', FALSE, 'return', to_jsonb(v_ret));
END;
$$;

-- 3. ATOMIC WHOLESALE SETTLEMENT
CREATE OR REPLACE FUNCTION rpc_record_settlement(
  p_idempotency_key TEXT,
  p_vehicle_location_id UUID,
  p_amount_received NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_vehicle RECORD;
  v_receipt_no TEXT;
  v_sett_id UUID;
  v_rev NUMERIC(12,2) := 0;
  v_cost NUMERIC(12,2) := 0;
  v_cash NUMERIC(12,2) := 0;
  v_mobile NUMERIC(12,2) := 0;
  v_credit NUMERIC(12,2) := 0;
  v_exp NUMERIC(12,2) := 0;
  v_gross NUMERIC(12,2);
  v_net NUMERIC(12,2);
  v_comm_adj NUMERIC(12,2);
  v_exp_cash NUMERIC(12,2);
  v_shortfall NUMERIC(12,2);
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM settlements WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object('duplicate', TRUE, 'settlement', to_jsonb(v_existing));
    END IF;
  END IF;

  SELECT * INTO v_vehicle FROM inventory_locations WHERE id = p_vehicle_location_id AND location_type = 'vehicle' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle location not found';
  END IF;

  SELECT
    COALESCE(SUM(total), 0),
    COALESCE(SUM(cost), 0),
    COALESCE(SUM(cash_amount), 0),
    COALESCE(SUM(mobile_amount), 0),
    COALESCE(SUM(credit_amount), 0)
  INTO v_rev, v_cost, v_cash, v_mobile, v_credit
  FROM wholesale_sales
  WHERE location_id = p_vehicle_location_id AND settled = FALSE AND status = 'complete';

  SELECT COALESCE(SUM(amount), 0) INTO v_exp
  FROM expenses
  WHERE scope = 'wholesale_trip' AND location_id = p_vehicle_location_id AND settled = FALSE;

  v_gross := v_rev - v_cost;
  v_net := v_gross - v_exp;
  v_comm_adj := ROUND(v_exp * 0.30, 2);
  v_exp_cash := v_cash - v_exp;
  v_shortfall := GREATEST(0, v_exp_cash - COALESCE(p_amount_received, 0));
  v_receipt_no := next_receipt_no('settlement', 'STL-');

  INSERT INTO settlements (
    receipt_no, location_id, salesman_name, revenue, cost, gross_profit,
    cash_collected, mobile_collected, credit_given, expenses_total, net_profit,
    commission_adjustment, expected_cash, amount_received, shortfall, idempotency_key
  ) VALUES (
    v_receipt_no, p_vehicle_location_id, v_vehicle.salesman_name, v_rev, v_cost, v_gross,
    v_cash, v_mobile, v_credit, v_exp, v_net, v_comm_adj, v_exp_cash,
    COALESCE(p_amount_received, 0), v_shortfall, NULLIF(p_idempotency_key, '')
  ) RETURNING id INTO v_sett_id;

  UPDATE wholesale_sales
  SET settled = TRUE, settlement_id = v_sett_id
  WHERE location_id = p_vehicle_location_id AND settled = FALSE AND status = 'complete';

  UPDATE expenses
  SET settled = TRUE, settlement_id = v_sett_id
  WHERE scope = 'wholesale_trip' AND location_id = p_vehicle_location_id AND settled = FALSE;

  IF v_comm_adj > 0 OR v_shortfall > 0.5 THEN
    INSERT INTO commissions (salesman_name, location_id, expense_deduction, debt_owed, balance_due)
    VALUES (v_vehicle.salesman_name, p_vehicle_location_id, v_comm_adj, CASE WHEN v_shortfall > 0.5 THEN v_shortfall ELSE 0 END, -v_comm_adj)
    ON CONFLICT (salesman_name) DO UPDATE
    SET expense_deduction = commissions.expense_deduction + v_comm_adj,
        debt_owed = commissions.debt_owed + CASE WHEN v_shortfall > 0.5 THEN v_shortfall ELSE 0 END,
        balance_due = commissions.balance_due - v_comm_adj,
        updated_at = NOW();
  END IF;

  SELECT * INTO v_existing FROM settlements WHERE id = v_sett_id;
  RETURN jsonb_build_object('duplicate', FALSE, 'settlement', to_jsonb(v_existing));
END;
$$;
