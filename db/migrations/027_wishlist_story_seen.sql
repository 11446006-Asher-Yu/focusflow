-- 027：商店的「我的收藏」（願望清單），以及角色劇情的觀看紀錄
-- wishlist_items：學生先收藏還沒買的商品，學分幣夠了再買；買下時移除，商品刪除時一併刪除（CASCADE）。
-- user_items.story_seen_at：劇情商品第一次在校園地圖看完的時間；看過後錢包才出現「回顧劇情」。
BEGIN;
CREATE TABLE IF NOT EXISTS wishlist_items (
    user_id     BIGINT      NOT NULL REFERENCES users(user_id)      ON DELETE CASCADE,
    item_id     BIGINT      NOT NULL REFERENCES shop_items(item_id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS wishlist_items_item_idx ON wishlist_items (item_id);
ALTER TABLE user_items ADD COLUMN IF NOT EXISTS story_seen_at TIMESTAMPTZ;
COMMIT;
