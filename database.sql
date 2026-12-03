CREATE DATABASE IF NOT EXISTS boarding_house
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE boarding_house;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(60) NOT NULL DEFAULT 'House manager',
  profile_picture_path VARCHAR(255) NULL,
  profile_picture_type VARCHAR(100) NULL,
  preferred_city VARCHAR(120) NOT NULL DEFAULT '',
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Manila',
  date_time_format VARCHAR(32) NOT NULL DEFAULT 'dd/MM/yyyy HH:mm',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY users_email_unique (email)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rooms (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_number VARCHAR(20) NOT NULL,
  room_type VARCHAR(40) NOT NULL,
  capacity TINYINT UNSIGNED NOT NULL DEFAULT 1,
  monthly_rent DECIMAL(10, 2) NOT NULL DEFAULT 0,
  status ENUM('available', 'occupied', 'maintenance') NOT NULL DEFAULT 'available',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY rooms_room_number_unique (room_number)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tenants (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  room_id INT UNSIGNED NULL,
  monthly_rent DECIMAL(10, 2) NOT NULL DEFAULT 0,
  lease_start DATE NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY tenants_room_id_index (room_id),
  KEY tenants_active_index (active),
  CONSTRAINT tenants_room_id_foreign
    FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tenant_accounts (
  tenant_id INT UNSIGNED NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  profile_picture_path VARCHAR(255) NULL,
  profile_picture_type VARCHAR(100) NULL,
  preferred_city VARCHAR(120) NOT NULL DEFAULT '',
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Manila',
  date_time_format VARCHAR(32) NOT NULL DEFAULT 'dd/MM/yyyy HH:mm',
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

CREATE TABLE IF NOT EXISTS payments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id INT UNSIGNED NOT NULL,
  due_date DATE NOT NULL,
  amount DECIMAL(10, 2) NOT NULL,
  status ENUM('pending', 'paid', 'overdue') NOT NULL DEFAULT 'pending',
  payment_method ENUM('cash', 'gcash', 'bank', 'paypal', 'maya') NULL,
  reference_number VARCHAR(120) NULL,
  payment_note VARCHAR(500) NULL,
  submitted_at DATETIME NULL,
  attachment_name VARCHAR(255) NULL,
  attachment_path VARCHAR(255) NULL,
  attachment_type VARCHAR(100) NULL,
  attachment_size INT UNSIGNED NULL,
  paid_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY payments_tenant_due_index (tenant_id, due_date),
  KEY payments_status_due_index (status, due_date),
  CONSTRAINT payments_tenant_id_foreign
    FOREIGN KEY (tenant_id) REFERENCES tenants (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS maintenance_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id INT UNSIGNED NULL,
  title VARCHAR(160) NOT NULL,
  location VARCHAR(120) NOT NULL,
  description TEXT NULL,
  priority ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'medium',
  status ENUM('new', 'in_progress', 'scheduled', 'completed') NOT NULL DEFAULT 'new',
  reported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY maintenance_status_reported_index (status, reported_at),
  KEY maintenance_tenant_id_index (tenant_id),
  CONSTRAINT maintenance_tenant_id_foreign
    FOREIGN KEY (tenant_id) REFERENCES tenants (id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS property_settings (
  id TINYINT UNSIGNED NOT NULL,
  property_name VARCHAR(120) NOT NULL,
  address VARCHAR(255) NOT NULL DEFAULT '',
  gcash_name VARCHAR(120) NOT NULL DEFAULT '',
  gcash_number VARCHAR(80) NOT NULL DEFAULT '',
  paypal_name VARCHAR(120) NOT NULL DEFAULT '',
  paypal_email VARCHAR(190) NOT NULL DEFAULT '',
  maya_name VARCHAR(120) NOT NULL DEFAULT '',
  maya_number VARCHAR(80) NOT NULL DEFAULT '',
  bank_name VARCHAR(120) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(120) NOT NULL DEFAULT '',
  bank_account_number VARCHAR(120) NOT NULL DEFAULT '',
  cash_instructions VARCHAR(500) NOT NULL DEFAULT '',
  PRIMARY KEY (id)
) ENGINE=InnoDB;

INSERT IGNORE INTO property_settings (id, property_name, address)
VALUES (1, 'TCC Boarding House', '');

INSERT IGNORE INTO rooms (room_number, room_type, capacity, monthly_rent, status) VALUES
  ('108', 'Single', 1, 780.00, 'available'),
  ('115', 'Single', 1, 800.00, 'available'),
  ('204', 'Double', 2, 850.00, 'available'),
  ('206', 'Single', 1, 760.00, 'available'),
  ('312', 'Shared', 2, 920.00, 'available');
