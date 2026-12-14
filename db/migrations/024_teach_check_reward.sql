-- 024：校園地圖「老師驗收」答對的學分幣（未拍板（candidate），預設 5 枚，可由管理員／老師在獎勵規則調整）
-- 新增獎勵來源 teach_check：同一次教 AI 學弟的練習只發一次（source_ref = teach_check:<session_id>）。
ALTER TABLE coin_transactions DROP CONSTRAINT IF EXISTS coin_transactions_source_type_check;
ALTER TABLE coin_transactions ADD CONSTRAINT coin_transactions_source_type_check CHECK (source_type IN (
    'video_complete', 'ask', 'teach', 'teach_assignment_bonus', 'teach_check',
    'peer_accepted', 'peer_recommended', 'purchase', 'refund',
    'teacher_grant', 'teacher_revoke', 'reward_reversal'));
ALTER TABLE reward_rules DROP CONSTRAINT IF EXISTS reward_rules_source_type_check;
ALTER TABLE reward_rules ADD CONSTRAINT reward_rules_source_type_check CHECK (source_type IN (
    'video_complete', 'ask', 'teach', 'teach_assignment_bonus', 'teach_check', 'peer_accepted', 'peer_recommended'));
