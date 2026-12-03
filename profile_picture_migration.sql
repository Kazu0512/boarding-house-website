USE boarding_house;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS profile_picture_path VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS profile_picture_type VARCHAR(100) NULL;

ALTER TABLE tenant_accounts
  ADD COLUMN IF NOT EXISTS profile_picture_path VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS profile_picture_type VARCHAR(100) NULL;
