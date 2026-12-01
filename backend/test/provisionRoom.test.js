import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { standardMachineIds } from '../../shared/roomPlan.js';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { provisionMissingMachines, roomInventory } from '../src/db/provision-room.js';

test('Provision inserts missing machines once and rolls back partial insert in an isolated MariaDB schema', {
  skip: process.env.NETCONTROL_TEST_PROVISION !== '1',
}, async () => {
  const config = readConfig();
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.db.host));
  const schema = `netcontrol_room_test_${randomBytes(6).toString('hex')}`;
  const pool = createPool(config);
  let db, created = false;
  try {
    db = await pool.getConnection();
    await db.query(`CREATE DATABASE ${schema}`);
    created = true;
    await db.changeUser({ database: schema });
    await db.query(`CREATE TABLE machines (machine_id VARCHAR(32) PRIMARY KEY, display_name VARCHAR(100) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    await db.query(`CREATE TABLE history (machine_id VARCHAR(32), FOREIGN KEY (machine_id) REFERENCES machines(machine_id)) ENGINE=InnoDB`);
    await db.query("INSERT INTO machines (machine_id,display_name) VALUES ('PC-01','Old label'),('tech_fixture','Technical')");
    await db.query("INSERT INTO history VALUES ('tech_fixture')");
    await db.query("CREATE TRIGGER test_reject BEFORE INSERT ON machines FOR EACH ROW BEGIN IF NEW.machine_id = 'PC-03' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture'; END IF; END");
    await assert.rejects(provisionMissingMachines(db), { sqlState: '45000' });
    const [[rolledBack]] = await db.query('SELECT COUNT(*) AS total FROM machines');
    assert.equal(rolledBack.total, 2);
    await db.query('DROP TRIGGER test_reject');
    const provision = await provisionMissingMachines(db);
    assert.equal(provision.added.length, 29);
    assert.deepEqual(provision.after.standard, standardMachineIds);
    assert.deepEqual(provision.after.outside, ['tech_fixture']);
    const second = await provisionMissingMachines(db);
    assert.deepEqual(second.added, []);
    assert.equal(second.after.total, 31);
    const [[label]] = await db.query("SELECT display_name AS name FROM machines WHERE machine_id='PC-01'");
    assert.equal(label.name, 'Old label');
    const [[retained]] = await db.query('SELECT machine_id AS id FROM history');
    assert.equal(retained.id, 'tech_fixture');
  } finally {
    if (created) await db.query(`DROP DATABASE ${schema}`);
    db?.release();
    await pool.end();
  }
});

test('Inventory accepts only the 30 canonical identifiers and preserves unknown records', () => {
  const inventory = roomInventory([{ machineId: 'PC-01' }, { machineId: 'PC-30' }, { machineId: 'PC-31' }, { machineId: 'pc-02' }]);
  assert.deepEqual(inventory.standard, ['PC-01', 'PC-30']);
  assert.deepEqual(inventory.outside, ['PC-31', 'pc-02']);
  assert.equal(inventory.missing.length, 28);
});
