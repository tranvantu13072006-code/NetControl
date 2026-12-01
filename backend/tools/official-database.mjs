import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import mysql from 'mysql2/promise';

export const officialTarget = Object.freeze({ host:'127.0.0.1', port:3306, database:'netcontrol_main' });
export const officialDatabaseUser = 'netcontrol_main_app';

export function requireOfficialDatabase(config) {
  if (!config) throw new Error('DEMO_OFFICIAL_CONFIG_REQUIRED');
  return config;
}

export async function readOfficialDatabase(lab) {
  const path = join(lab.lab, 'official-database.json');
  try {
    if (!(await lstat(path)).isFile()) throw new Error('DEMO_OFFICIAL_CONFIG_INVALID');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  let config;
  try { config = JSON.parse(await readFile(path,'utf8')); }
  catch { throw new Error('DEMO_OFFICIAL_CONFIG_INVALID'); }
  if (config?.version !== 1 || config.user !== officialDatabaseUser || !/^[a-f0-9]{64}$/.test(config.password ?? '') ||
      typeof config.datadir !== 'string' || !config.datadir) throw new Error('DEMO_OFFICIAL_CONFIG_INVALID');
  return { options:{ ...officialTarget,user:config.user,password:config.password,charset:'utf8mb4',connectionLimit:5,multipleStatements:false },
    datadir:config.datadir };
}

export async function connectOfficialDatabase({ options, datadir }) {
  let db;
  try {
    db = await mysql.createConnection({ host:options.host,port:options.port,database:options.database,
      user:options.user,password:options.password,charset:options.charset,connectTimeout:2500 });
    const [[row]] = await db.query('SELECT DATABASE() AS schemaName, @@port AS port, @@datadir AS datadir');
    if (row.schemaName !== officialTarget.database || Number(row.port) !== officialTarget.port ||
        resolve(row.datadir).toLowerCase() !== resolve(datadir).toLowerCase()) throw new Error('DEMO_OFFICIAL_DB_MISMATCH');
    return db;
  } catch (error) {
    await db?.end().catch(() => {});
    if (error.message === 'DEMO_OFFICIAL_DB_MISMATCH') throw error;
    throw new Error({ ECONNREFUSED:'DEMO_OFFICIAL_DB_STOPPED', ETIMEDOUT:'DEMO_OFFICIAL_DB_STOPPED',
      ER_BAD_DB_ERROR:'DEMO_OFFICIAL_DB_MISSING', ER_ACCESS_DENIED_ERROR:'DEMO_OFFICIAL_DB_AUTH' }[error.code] ?? 'DEMO_OFFICIAL_DB_UNAVAILABLE');
  }
}

export async function verifyOfficialDatabase(config) {
  const db = await connectOfficialDatabase(config);
  await db.end();
}
