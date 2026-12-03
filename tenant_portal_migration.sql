USE boarding_house;

CREATE TABLE IF NOT EXISTS tenant_accounts (
  tenant_id INT UNSIGNED NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id),
  CONSTRAINT tenant_accounts_tenant_id_foreign
    FOREIGN KEY (tenant_id) REFERENCES tenants (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tenant_invitations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY tenant_invitations_token_hash_unique (token_hash),
  KEY tenant_invitations_tenant_expiry_index (tenant_id, expires_at),
  CONSTRAINT tenant_invitations_tenant_id_foreign
    FOREIGN KEY (tenant_id) REFERENCES tenants (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

ALTER TABLE maintenance_requests
  ADD COLUMN IF NOT EXISTS tenant_id INT UNSIGNED NULL,
  ADD INDEX IF NOT EXISTS maintenance_tenant_id_index (tenant_id);

SET @maintenance_tenant_fk_exists = (
  SELECT COUNT(*)
  FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'maintenance_requests'
    AND CONSTRAINT_NAME = 'maintenance_tenant_id_foreign'
);
SET @maintenance_tenant_fk_sql = IF(
  @maintenance_tenant_fk_exists = 0,
  'ALTER TABLE maintenance_requests
     ADD CONSTRAINT maintenance_tenant_id_foreign
     FOREIGN KEY (tenant_id) REFERENCES tenants (id)
     ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1'
);
PREPARE maintenance_tenant_fk_statement FROM @maintenance_tenant_fk_sql;
EXECUTE maintenance_tenant_fk_statement;
DEALLOCATE PREPARE maintenance_tenant_fk_statement;
