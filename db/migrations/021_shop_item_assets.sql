-- 021：家具商品圖片、刪除商品、工作室擺放已購家具
-- 1) 帳本加「商品名稱快照」：商品刪除後，交易紀錄仍看得出當時買了什麼。
-- 2) 帳本仍然只新增；唯一允許的 UPDATE 是刪除商品時外鍵 ON DELETE SET NULL 把 item_id 清成 NULL，
--    其餘欄位必須完全不變。DELETE 一律擋下。

ALTER TABLE coin_transactions ADD COLUMN IF NOT EXISTS item_title VARCHAR(80);

ALTER TABLE coin_transactions DISABLE TRIGGER coin_transactions_no_change;
UPDATE coin_transactions t SET item_title = i.title
  FROM shop_items i WHERE i.item_id = t.item_id AND t.item_title IS NULL;
ALTER TABLE coin_transactions ENABLE TRIGGER coin_transactions_no_change;

CREATE OR REPLACE FUNCTION coin_transactions_append_only() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.item_id IS NOT NULL AND NEW.item_id IS NULL
       AND (to_jsonb(NEW) - 'item_id') = (to_jsonb(OLD) - 'item_id') THEN
        RETURN NEW;   -- 商品刪除時 ON DELETE SET NULL；名稱已在 item_title 留存
    END IF;
    RAISE EXCEPTION 'coin_transactions 只能新增，不能修改或刪除';
END;
$$ LANGUAGE plpgsql;
