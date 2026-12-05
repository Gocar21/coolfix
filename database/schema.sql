-- CoolFix: solo aircon, refrigerator and water pump service business
-- MySQL / MariaDB schema (XAMPP). One owner-technician; no staff tables.
-- Every statement is safe to run again: tables are only created when missing.

CREATE TABLE IF NOT EXISTS owner (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  username VARCHAR(60) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_owner_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
  skey VARCHAR(60) NOT NULL PRIMARY KEY,
  svalue TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(40) NOT NULL DEFAULT '',
  email VARCHAR(120) NOT NULL DEFAULT '',
  address VARCHAR(255) NOT NULL DEFAULT '',
  landmark VARCHAR(255) NOT NULL DEFAULT '',
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_customers_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS equipment (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  customer_id INT UNSIGNED NOT NULL,
  type ENUM('aircon','refrigerator','waterpump','other') NOT NULL DEFAULT 'aircon',
  brand VARCHAR(80) NOT NULL DEFAULT '',
  model VARCHAR(80) NOT NULL DEFAULT '',
  serial_no VARCHAR(80) NOT NULL DEFAULT '',
  capacity VARCHAR(60) NOT NULL DEFAULT '',
  location VARCHAR(120) NOT NULL DEFAULT '',
  install_date DATE NULL,
  maintenance_months TINYINT UNSIGNED NULL,
  last_service_date DATE NULL,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_equipment_customer (customer_id),
  CONSTRAINT fk_equipment_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS services (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category ENUM('aircon','refrigerator','waterpump','maintenance','urgent') NOT NULL DEFAULT 'aircon',
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  duration_mins SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  description TEXT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(40) NOT NULL DEFAULT '',
  name VARCHAR(160) NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT '',
  unit VARCHAR(20) NOT NULL DEFAULT 'pc',
  qty DECIMAL(10,2) NOT NULL DEFAULT 0,
  reorder_level DECIMAL(10,2) NOT NULL DEFAULT 0,
  cost DECIMAL(10,2) NOT NULL DEFAULT 0,
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  supplier VARCHAR(120) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Calendar entries. kind = service (customer job), personal, block (unavailable),
-- rest (rest day) or emergency (slot kept free for urgent call-outs).
CREATE TABLE IF NOT EXISTS appointments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  kind ENUM('service','personal','block','rest','emergency') NOT NULL DEFAULT 'service',
  title VARCHAR(160) NOT NULL DEFAULT '',
  customer_id INT UNSIGNED NULL,
  equipment_id INT UNSIGNED NULL,
  service_id INT UNSIGNED NULL,
  contact_phone VARCHAR(40) NOT NULL DEFAULT '',
  equipment_type VARCHAR(20) NOT NULL DEFAULT '',
  brand_model VARCHAR(160) NOT NULL DEFAULT '',
  service_name VARCHAR(160) NOT NULL DEFAULT '',
  category ENUM('aircon','refrigerator','waterpump','maintenance','urgent') NULL,
  address VARCHAR(255) NOT NULL DEFAULT '',
  landmark VARCHAR(255) NOT NULL DEFAULT '',
  appt_date DATE NOT NULL,
  start_time TIME NOT NULL DEFAULT '08:00:00',
  duration_mins SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  travel_mins SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  all_day TINYINT(1) NOT NULL DEFAULT 0,
  description TEXT NULL,
  status ENUM('Pending','Confirmed','On the Way','In Progress','Completed','Cancelled','Rescheduled') NOT NULL DEFAULT 'Pending',
  notes TEXT NULL,
  repair_notes TEXT NULL,
  request_id INT UNSIGNED NULL,
  job_id INT UNSIGNED NULL,
  series_id VARCHAR(36) NULL,
  repeat_rule VARCHAR(20) NULL,
  overlap_override TINYINT(1) NOT NULL DEFAULT 0,
  rescheduled_from VARCHAR(20) NULL,
  completed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_appointments_date (appt_date, start_time),
  KEY idx_appointments_series (series_id),
  KEY idx_appointments_customer (customer_id),
  CONSTRAINT fk_appointments_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_appointments_equipment FOREIGN KEY (equipment_id) REFERENCES equipment (id) ON DELETE SET NULL,
  CONSTRAINT fk_appointments_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS service_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  customer_id INT UNSIGNED NOT NULL,
  equipment_id INT UNSIGNED NULL,
  service_id INT UNSIGNED NULL,
  service_name VARCHAR(160) NOT NULL DEFAULT '',
  category ENUM('aircon','refrigerator','waterpump','maintenance','urgent') NULL,
  description TEXT NULL,
  priority ENUM('Normal','Urgent') NOT NULL DEFAULT 'Normal',
  status ENUM('Pending','Scheduled','In Progress','Completed','Cancelled') NOT NULL DEFAULT 'Pending',
  appointment_id INT UNSIGNED NULL,
  requested_at DATE NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_requests_status (status),
  CONSTRAINT fk_requests_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_requests_equipment FOREIGN KEY (equipment_id) REFERENCES equipment (id) ON DELETE SET NULL,
  CONSTRAINT fk_requests_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS job_orders (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  request_id INT UNSIGNED NULL,
  appointment_id INT UNSIGNED NULL,
  customer_id INT UNSIGNED NOT NULL,
  equipment_id INT UNSIGNED NULL,
  service_id INT UNSIGNED NULL,
  service_name VARCHAR(160) NOT NULL DEFAULT '',
  status ENUM('Pending','In Progress','Completed','Cancelled') NOT NULL DEFAULT 'Pending',
  diagnosis TEXT NULL,
  work_done TEXT NULL,
  labor DECIMAL(10,2) NOT NULL DEFAULT 0,
  started_at DATETIME NULL,
  completed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_jobs_status (status),
  CONSTRAINT fk_jobs_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_jobs_equipment FOREIGN KEY (equipment_id) REFERENCES equipment (id) ON DELETE SET NULL,
  CONSTRAINT fk_jobs_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS job_parts (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  job_id INT UNSIGNED NOT NULL,
  item_id INT UNSIGNED NULL,
  name VARCHAR(160) NOT NULL,
  qty DECIMAL(10,2) NOT NULL DEFAULT 1,
  unit_price DECIMAL(10,2) NOT NULL DEFAULT 0,
  CONSTRAINT fk_parts_job FOREIGN KEY (job_id) REFERENCES job_orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_parts_item FOREIGN KEY (item_id) REFERENCES inventory (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_movements (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  item_id INT UNSIGNED NOT NULL,
  delta DECIMAL(10,2) NOT NULL,
  reason VARCHAR(160) NOT NULL DEFAULT '',
  job_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_moves_item FOREIGN KEY (item_id) REFERENCES inventory (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quotations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  customer_id INT UNSIGNED NOT NULL,
  job_id INT UNSIGNED NULL,
  quote_date DATE NOT NULL,
  valid_until DATE NULL,
  discount DECIMAL(10,2) NOT NULL DEFAULT 0,
  status ENUM('Draft','Sent','Accepted','Declined') NOT NULL DEFAULT 'Draft',
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_quotes_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_quotes_job FOREIGN KEY (job_id) REFERENCES job_orders (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quotation_items (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  quotation_id INT UNSIGNED NOT NULL,
  description VARCHAR(255) NOT NULL,
  qty DECIMAL(10,2) NOT NULL DEFAULT 1,
  unit_price DECIMAL(10,2) NOT NULL DEFAULT 0,
  sort SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_qitems_quote FOREIGN KEY (quotation_id) REFERENCES quotations (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  customer_id INT UNSIGNED NOT NULL,
  job_id INT UNSIGNED NULL,
  quotation_id INT UNSIGNED NULL,
  invoice_date DATE NOT NULL,
  due_date DATE NULL,
  discount DECIMAL(10,2) NOT NULL DEFAULT 0,
  is_void TINYINT(1) NOT NULL DEFAULT 0,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_invoices_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_invoices_job FOREIGN KEY (job_id) REFERENCES job_orders (id) ON DELETE SET NULL,
  CONSTRAINT fk_invoices_quote FOREIGN KEY (quotation_id) REFERENCES quotations (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoice_items (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_id INT UNSIGNED NOT NULL,
  description VARCHAR(255) NOT NULL,
  qty DECIMAL(10,2) NOT NULL DEFAULT 1,
  unit_price DECIMAL(10,2) NOT NULL DEFAULT 0,
  sort SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_iitems_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  invoice_id INT UNSIGNED NOT NULL,
  pay_date DATE NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  method ENUM('Cash','GCash','Maya','Bank transfer','Card','Check') NOT NULL DEFAULT 'Cash',
  reference VARCHAR(80) NOT NULL DEFAULT '',
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS expenses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  exp_date DATE NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT 'Other',
  description VARCHAR(255) NOT NULL,
  vendor VARCHAR(120) NOT NULL DEFAULT '',
  amount DECIMAL(10,2) NOT NULL,
  job_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_expenses_job FOREIGN KEY (job_id) REFERENCES job_orders (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS warranties (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(20) NULL,
  customer_id INT UNSIGNED NOT NULL,
  equipment_id INT UNSIGNED NULL,
  job_id INT UNSIGNED NULL,
  coverage VARCHAR(160) NOT NULL DEFAULT 'Parts and labor',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_warranties_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_warranties_equipment FOREIGN KEY (equipment_id) REFERENCES equipment (id) ON DELETE SET NULL,
  CONSTRAINT fk_warranties_job FOREIGN KEY (job_id) REFERENCES job_orders (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Read / dismissed state for in-app reminders (the reminders themselves are worked out from the data).
CREATE TABLE IF NOT EXISTS notification_state (
  nkey VARCHAR(120) NOT NULL PRIMARY KEY,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  dismissed TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_log (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  entity VARCHAR(30) NOT NULL,
  entity_id INT UNSIGNED NOT NULL,
  action VARCHAR(40) NOT NULL,
  detail VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_activity_entity (entity, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Upgrades for databases created by an earlier version (existing records are kept).
-- Version 2: landmark / directions for finding the customer's house.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS landmark VARCHAR(255) NOT NULL DEFAULT '' AFTER address;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS landmark VARCHAR(255) NOT NULL DEFAULT '' AFTER address;

-- Version 3: customer portal (client accounts, messages, online bookings).
CREATE TABLE IF NOT EXISTS client_accounts (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_id INT UNSIGNED NOT NULL,
  phone_key VARCHAR(20) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NULL,
  UNIQUE KEY uq_client_customer (customer_id),
  UNIQUE KEY uq_client_phone (phone_key),
  CONSTRAINT fk_client_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_id INT UNSIGNED NOT NULL,
  sender VARCHAR(10) NOT NULL,
  kind VARCHAR(10) NOT NULL DEFAULT 'text',
  body TEXT NOT NULL,
  appointment_id INT UNSIGNED NULL,
  invoice_id INT UNSIGNED NULL,
  amount DECIMAL(10,2) NULL,
  method VARCHAR(20) NOT NULL DEFAULT '',
  reference VARCHAR(80) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  owner_read_at DATETIME NULL,
  client_read_at DATETIME NULL,
  KEY idx_messages_customer (customer_id, id),
  CONSTRAINT fk_messages_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Failed sign-ins and new portal sign-ups from the last day, to slow down guessing and spam. Not part of backups.
CREATE TABLE IF NOT EXISTS auth_log (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(20) NOT NULL,
  ident VARCHAR(120) NOT NULL,
  ip VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  KEY idx_auth_log_ip (ip, created_at),
  KEY idx_auth_log_ident (scope, ident, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phones and computers that get alerts when customers act in the portal. Not part of backups.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  endpoint_hash CHAR(64) NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh VARCHAR(120) NOT NULL,
  auth VARCHAR(60) NOT NULL,
  label VARCHAR(80) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_ok_at DATETIME NULL,
  UNIQUE KEY uq_push_endpoint (endpoint_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE customers ADD COLUMN IF NOT EXISTS portal_code VARCHAR(12) NULL AFTER notes;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'owner' AFTER portal_code;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'owner' AFTER status;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'owner' AFTER status;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS preferred_date DATE NULL AFTER requested_at;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS preferred_window VARCHAR(20) NOT NULL DEFAULT '' AFTER preferred_date;
