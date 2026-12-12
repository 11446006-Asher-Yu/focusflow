ALTER TABLE users
    ADD COLUMN character JSONB CHECK (jsonb_typeof(character) = 'object');
