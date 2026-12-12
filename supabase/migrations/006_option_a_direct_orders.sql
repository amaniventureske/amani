-- ============================================================================
-- AMANI MOTOSPARES - OPTION A: DIRECT CUSTOMER ORDER FULFILMENT FROM SHOP
-- Migration 006: Separates General Vehicle Stock Requests from Direct
-- Customer Orders fulfilled directly from Shop Counter inventory.
-- ============================================================================

-- 1. Update wholesale_orders status constraint to support all Option A statuses
ALTER TABLE wholesale_orders DROP CONSTRAINT IF EXISTS wholesale_orders_status_check;
ALTER TABLE wholesale_orders ADD CONSTRAINT wholesale_orders_status_check CHECK (status IN (
  'Draft',
  'Pending Approval',
  'Pending Fulfilment',
  'Partially Approved',
  'Approved',
  'Awaiting Physical Issuance',
  'Partially Fulfilled',
  'Awaiting Wholesaler Receipt',
  'Ready for Collection',
  'Ready for Customer Collection',
  'Partially Completed',
  'Awaiting Return',
  'Awaiting Return Resolution',
  'Completed',
  'Cancelled'
));

ALTER TABLE wholesale_orders
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'direct_shop';

ALTER TABLE wholesale_order_items
  ADD COLUMN IF NOT EXISTS returned_qty INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS return_destination TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS return_resolved BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Allow direct-order fulfilment records without adding stock to a vehicle
ALTER TABLE fulfilment_records
  ALTER COLUMN vehicle_location_id DROP NOT NULL;

ALTER TABLE fulfilment_records
  ADD COLUMN IF NOT EXISTS source_location_id UUID REFERENCES inventory_locations(id) ON DELETE SET NULL;

-- 3. Allow shop_returns from direct customer-order declines (not only vehicle returns)
ALTER TABLE shop_returns
  ALTER COLUMN vehicle_location_id DROP NOT NULL;

ALTER TABLE shop_returns
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'vehicle_return',
  ADD COLUMN IF NOT EXISTS order_id UUID REFERENCES wholesale_orders(id) ON DELETE SET NULL;

-- 4. Atomic RPC: Confirm Physical Issuance for an Approved Customer Order
--    Deducts ONLY from Shop Counter. Does NOT add to general vehicle inventory.
CREATE OR REPLACE FUNCTION rpc_issue_wholesale_order(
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
  v_total_issued INTEGER := 0;
BEGIN
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    IF EXISTS (SELECT 1 FROM fulfilment_records WHERE idempotency_key = p_idempotency_key) THEN
      RETURN jsonb_build_object('duplicate', TRUE);
    END IF;
  END IF;

  SELECT * INTO v_order FROM wholesale_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wholesale order not found'; END IF;
  IF v_order.status NOT IN ('Approved', 'Partially Approved', 'Awaiting Physical Issuance', 'Pending Approval', 'Pending Fulfilment') THEN
    RAISE EXCEPTION 'Order % cannot be issued in status %', v_order.order_no, v_order.status;
  END IF;

  SELECT id INTO v_shop_id FROM inventory_locations WHERE is_default_shop = TRUE LIMIT 1;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_oi FROM wholesale_order_items
    WHERE id = (v_item ->> 'item_id')::UUID AND order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order item not found'; END IF;

    v_issue_qty := COALESCE((v_item ->> 'issued_qty')::INTEGER, 0);
    IF v_issue_qty <= 0 THEN CONTINUE; END IF;

    IF v_oi.approved_qty <= 0 THEN
      RAISE EXCEPTION 'Item % must be approved before physical issuance', v_oi.product_name;
    END IF;
    IF v_oi.issued_qty + v_issue_qty > v_oi.approved_qty THEN
      RAISE EXCEPTION 'Cannot issue more than approved quantity for % (approved: %)', v_oi.product_name, v_oi.approved_qty;
    END IF;

    SELECT * INTO v_prod FROM products WHERE id = v_oi.product_id FOR UPDATE;
    SELECT * INTO v_shop_bal FROM inventory_balances
    WHERE product_id = v_oi.product_id AND location_id = v_shop_id FOR UPDATE;
    IF NOT FOUND OR v_shop_bal.quantity < v_issue_qty THEN
      RAISE EXCEPTION 'Insufficient shop stock for % (available: %, requested: %)',
        v_oi.product_name, COALESCE(v_shop_bal.quantity, 0), v_issue_qty;
    END IF;

    -- Deduct ONLY from Main Shop Inventory; DO NOT add to vehicle inventory
    UPDATE inventory_balances
    SET quantity = quantity - v_issue_qty, updated_at = NOW()
    WHERE product_id = v_oi.product_id AND location_id = v_shop_id;

    INSERT INTO inventory_movements (
      product_id, from_location_id, to_location_id, movement_type, quantity,
      unit_cost, reference_type, reference_id, reason, responsible_employee
    ) VALUES (
      v_oi.product_id, v_shop_id, NULL, 'order_fulfilment_issue', v_issue_qty,
      ROUND(v_prod.cost_ex_tax * 1.16, 2), 'wholesale_order', p_order_id,
      'Direct order issuance ' || v_order.order_no || ' to ' || v_order.salesperson_name, p_issued_by_name
    );

    UPDATE wholesale_order_items
    SET issued_qty = issued_qty + v_issue_qty,
        item_status = 'Issued'
    WHERE id = v_oi.id;

    v_total_issued := v_total_issued + v_issue_qty;
  END LOOP;

  IF v_total_issued = 0 THEN
    RAISE EXCEPTION 'Specify at least one approved item quantity to issue';
  END IF;

  INSERT INTO fulfilment_records (
    order_id, issued_by_id, issued_by_name, source_location_id, vehicle_location_id,
    items_json, notes, idempotency_key
  ) VALUES (
    p_order_id, p_issued_by_id, p_issued_by_name, v_shop_id, v_order.vehicle_location_id,
    p_items, COALESCE(p_notes, ''), p_idempotency_key
  );

  UPDATE wholesale_orders
  SET status = 'Awaiting Wholesaler Receipt',
      issued_by = p_issued_by_name,
      issued_at = NOW(),
      updated_at = NOW()
  WHERE id = p_order_id;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('wholesale_order', p_order_id, 'physical_issue', p_issued_by_name,
    jsonb_build_object('order_no', v_order.order_no, 'units_issued', v_total_issued, 'salesperson', v_order.salesperson_name));

  RETURN jsonb_build_object('duplicate', FALSE, 'units_issued', v_total_issued, 'status', 'Awaiting Wholesaler Receipt');
END;
$$;

-- 5. Update rpc_record_customer_collection for Option A (items held in order custody, not vehicle stock)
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
  IF NOT v_order.worker_receipt_confirmed THEN
    RAISE EXCEPTION 'Wholesaler must confirm receipt of issued items before recording customer collection';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_oi FROM wholesale_order_items
    WHERE id = (v_item ->> 'item_id')::UUID AND order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order item not found'; END IF;

    v_acc_qty := COALESCE((v_item ->> 'accepted_qty')::INTEGER, 0);
    IF v_acc_qty < 0 OR v_acc_qty > v_oi.issued_qty THEN
      RAISE EXCEPTION 'Accepted quantity (%) must be between 0 and issued quantity (%) for %',
        v_acc_qty, v_oi.issued_qty, v_oi.product_name;
    END IF;
    v_dec_qty := GREATEST(0, v_oi.issued_qty - v_acc_qty);
    IF v_dec_qty > 0 THEN v_any_declined := TRUE; END IF;
    IF v_acc_qty > 0 THEN
      v_all_declined := FALSE;
      v_accepted_total := v_accepted_total + (v_acc_qty * v_oi.unit_price);
      INSERT INTO inventory_movements (
        product_id, movement_type, quantity,
        reference_type, reference_id, reason, responsible_employee
      ) VALUES (
        v_oi.product_id, 'wholesale_order_sale', v_acc_qty,
        'wholesale_order', p_order_id, 'Customer accepted on ' || v_order.order_no, p_recorded_by_name
      );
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
    WHEN v_any_declined THEN 'Awaiting Return'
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

-- 6. Update rpc_complete_shop_return to support both vehicle_return and order_decline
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
  v_order RECORD;
  v_pending_returns BOOLEAN;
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
      -- Only deduct from vehicle if this is a vehicle_return (not an order_decline)
      IF v_sr.source_type <> 'order_decline' AND v_sr.vehicle_location_id IS NOT NULL THEN
        SELECT * INTO v_veh_bal FROM inventory_balances
        WHERE product_id = v_sri.product_id AND location_id = v_sr.vehicle_location_id FOR UPDATE;
        IF NOT FOUND OR v_veh_bal.quantity < v_recv_qty THEN
          RAISE EXCEPTION 'Insufficient vehicle stock for %', v_sri.product_name;
        END IF;
        UPDATE inventory_balances
        SET quantity = quantity - v_recv_qty, updated_at = NOW()
        WHERE product_id = v_sri.product_id AND location_id = v_sr.vehicle_location_id;
      END IF;

      IF v_cond = 'sellable' THEN
        INSERT INTO inventory_balances (product_id, location_id, quantity)
        VALUES (v_sri.product_id, v_shop_id, v_recv_qty)
        ON CONFLICT (product_id, location_id) DO UPDATE
        SET quantity = inventory_balances.quantity + EXCLUDED.quantity, updated_at = NOW();

        INSERT INTO inventory_movements (
          product_id, from_location_id, to_location_id, movement_type, quantity,
          reference_type, reference_id, reason, responsible_employee, idempotency_key
        ) VALUES (
          v_sri.product_id,
          CASE WHEN v_sr.source_type = 'order_decline' THEN NULL ELSE v_sr.vehicle_location_id END,
          v_shop_id, 'shop_return', v_recv_qty,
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
          v_sri.product_id,
          CASE WHEN v_sr.source_type = 'order_decline' THEN NULL ELSE v_sr.vehicle_location_id END,
          v_quarantine_id, 'quarantine_in', v_recv_qty,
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

      -- Mark corresponding order item return as resolved if linked to an order
      IF v_sr.order_id IS NOT NULL THEN
        UPDATE wholesale_order_items
        SET returned_qty = returned_qty + v_recv_qty,
            return_resolved = TRUE
        WHERE order_id = v_sr.order_id AND product_id = v_sri.product_id;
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

  -- If linked to an order, check if all declined items on that order are now resolved
  IF v_sr.order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM wholesale_orders WHERE id = v_sr.order_id FOR UPDATE;
    SELECT EXISTS (
      SELECT 1 FROM wholesale_order_items
      WHERE order_id = v_sr.order_id AND declined_qty > 0 AND return_resolved = FALSE
    ) INTO v_pending_returns;
    IF NOT v_pending_returns AND v_order.status IN ('Awaiting Return', 'Awaiting Return Resolution') THEN
      UPDATE wholesale_orders
      SET status = CASE WHEN v_order.outstanding_amount > 0 THEN 'Partially Completed' ELSE 'Completed' END,
          updated_at = NOW()
      WHERE id = v_sr.order_id;
    END IF;
  END IF;

  INSERT INTO audit_records (entity_type, entity_id, action, actor, details)
  VALUES ('shop_return', p_shop_return_id, 'complete', p_reviewed_by_name,
    jsonb_build_object('return_no', v_sr.return_no, 'units_received', v_total_recv));

  RETURN jsonb_build_object('duplicate', FALSE, 'units_received', v_total_recv);
END;
$$;
