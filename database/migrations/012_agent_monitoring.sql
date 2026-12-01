CREATE TABLE IF NOT EXISTS agent_pairings (
  machine_id VARCHAR(32) NOT NULL PRIMARY KEY,
  digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  issued_by INT UNSIGNED NOT NULL,
  INDEX (expires_at),
  FOREIGN KEY (machine_id) REFERENCES machines(machine_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_devices (
  machine_id VARCHAR(32) NOT NULL PRIMARY KEY,
  device_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  public_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  enrolled_at BIGINT NOT NULL,
  credential_version INT UNSIGNED NOT NULL DEFAULT 1,
  revoked_at BIGINT NULL,
  last_seen_at BIGINT NULL,
  generation CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  sequence_no BIGINT UNSIGNED NOT NULL DEFAULT 0,
  graceful_stop BOOLEAN NOT NULL DEFAULT FALSE,
  inventory JSON NULL,
  telemetry JSON NULL,
  telemetry_at BIGINT NULL,
  telemetry_generation CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  quality JSON NULL,
  FOREIGN KEY (machine_id) REFERENCES machines(machine_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_audit (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  machine_id VARCHAR(32) NOT NULL,
  device_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  event_type VARCHAR(32) NOT NULL,
  actor_id INT UNSIGNED NULL,
  observed_at BIGINT NOT NULL,
  INDEX (machine_id, audit_id),
  INDEX (device_id, event_type),
  INDEX (observed_at),
  FOREIGN KEY (machine_id) REFERENCES machines(machine_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_incidents (
  incident_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  machine_id VARCHAR(32) NOT NULL,
  category VARCHAR(32) NOT NULL,
  evidence VARCHAR(40) NOT NULL,
  opened_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  resolved_at BIGINT NULL,
  active_key TINYINT NULL DEFAULT 1,
  UNIQUE KEY active_incident (machine_id, category, active_key),
  INDEX (resolved_at),
  INDEX (machine_id, updated_at),
  FOREIGN KEY (machine_id) REFERENCES machines(machine_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
