import { standardMachineIds } from '../shared/roomPlan.js';

const timestamp = Date.UTC(2026, 10, 26, 5);
const requestId = 'f25b571c-c47b-4b87-882c-46c76a541859';

export async function addScenario(db) {
  const [[target]] = await db.query('SELECT DATABASE() AS schemaName');
  if (target.schemaName !== 'netcontrol_final_demo') throw Error('SUBMISSION_SCENARIO_TARGET_INVALID');
  await db.beginTransaction();
  try {
    const [[user]] = await db.execute("SELECT user_id AS id FROM users WHERE username='demo_guest' AND role='customer' FOR UPDATE");
    const [[admin]] = await db.execute("SELECT user_id AS id FROM users WHERE username='demo_admin' AND role='admin'");
    if (!user || !admin) throw Error('SUBMISSION_SCENARIO_ACCOUNTS_MISSING');
    const [[old]] = await db.execute('SELECT order_id FROM orders WHERE customer_user_id=? AND request_id=?',[user.id,requestId]);
    if (old) { await db.commit(); return 'SCENARIO_ALREADY_LOADED'; }
    const [[pack]] = await db.execute("SELECT package_id AS id,name,price_vnd AS price FROM time_packages WHERE name=? AND duration_minutes=30 AND enabled=TRUE",['Gói 30 phút']);
    const [[product]] = await db.execute("SELECT product_id AS id,name,price_vnd AS price FROM products WHERE name=? AND enabled=TRUE",['Nước suối']);
    if (!pack || !product) throw Error('SUBMISSION_SCENARIO_CATALOG_MISSING');
    const machine = standardMachineIds.at(-1), deadline = timestamp + 30*60_000;
    const [session] = await db.execute("INSERT INTO sessions (machine_id,user_id,package_id,package_name,price_vnd,started_at,expires_at,status,ended_at) VALUES (?,?,?,?,?,?,?,'ended',?)",
      [machine,user.id,pack.id,pack.name,pack.price,timestamp,deadline,deadline-60_000]);
    const [order] = await db.execute("INSERT INTO orders (customer_user_id,session_id,machine_at_order,request_id,total_vnd,status,created_at,updated_at,handled_by,payment_method,payment_status,paid_at,payment_confirmed_by,payment_mode) VALUES (?,?,?,?,?,'delivered',?,?,?,'cash','paid',?,?,'demo')",
      [user.id,session.insertId,machine,requestId,product.price,timestamp+60_000,timestamp+180_000,admin.id,timestamp+120_000,admin.id]);
    await db.execute('INSERT INTO order_items (order_id,product_id,quantity,product_name,unit_price_vnd,line_total_vnd) VALUES (?,?,1,?,?,?)',
      [order.insertId,product.id,product.name,product.price,product.price]);
    await db.execute("INSERT INTO order_payment_events (order_id,actor_user_id,event_type,payment_method,amount_vnd,occurred_at) VALUES (?,?,'payment_confirmed','cash',?,?)",
      [order.insertId,admin.id,product.price,timestamp+120_000]);
    await db.commit();
    return 'SCENARIO_LOADED';
  } catch (error) { await db.rollback(); throw error; }
}
