/* שכבת מסד הנתונים — שני מנועים באותו API:
   - ללא DATABASE_URL: SQLite מקומי (sql.js) — כמו עד היום (backend/chofesh.db)
   - עם DATABASE_URL (Supabase Postgres): חיבור לענן
   ה-API אחיד ואסינכרוני: await db.prepare(sql).get/all/run(params), await db.exec(sql).
   (במנוע ה-SQLite הפעולות סינכרוניות בפועל — await עליהן שקוף.) */

const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, 'chofesh.db');

let dbInstance = null;
function getDB() { return dbInstance; }

/* ---------- SQLite (sql.js) — עטיפה סינכרונית בסגנון better-sqlite3 ---------- */
class SqliteDB {
  constructor(sqlJsDb, saveFn) {
    this._db = sqlJsDb;
    this._save = saveFn;
    this.kind = 'sqlite';
  }
  exec(sql) { this._db.run(sql); return this; }
  prepare(sql) {
    const db = this._db;
    const save = this._save;
    return {
      run(...params) {
        db.run(sql, params.flat());
        const idRes = db.exec('SELECT last_insert_rowid() as id');
        const changesRes = db.exec('SELECT changes() as c');
        save();
        return {
          lastInsertRowid: idRes[0]?.values[0]?.[0] ?? 0,
          changes: changesRes[0]?.values[0]?.[0] ?? 0,
        };
      },
      get(...params) {
        const stmt = db.prepare(sql);
        stmt.bind(params.flat());
        if (stmt.step()) { const row = stmt.getAsObject(); stmt.free(); return row; }
        stmt.free();
        return undefined;
      },
      all(...params) {
        const results = db.exec(sql, params.flat());
        if (!results.length) return [];
        const cols = results[0].columns;
        return results[0].values.map((row) => {
          const obj = {};
          cols.forEach((c, i) => { obj[c] = row[i]; });
          return obj;
        });
      },
    };
  }
}

/* ---------- Postgres (Supabase) — אותו API, מבוסס pg Pool ---------- */
class PostgresDB {
  constructor(pool) {
    this.pool = pool;
    this.kind = 'postgres';
  }
  _translate(sql) {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  }
  prepare(sql) {
    const pool = this.pool;
    const text = this._translate(sql);
    const isInsert = /^\s*insert\b/i.test(text) && !/returning/i.test(text);
    return {
      async run(...params) {
        const p = params.flat();
        if (isInsert) {
          try {
            const r = await pool.query(`${text} RETURNING id`, p);
            return { lastInsertRowid: r.rows[0]?.id ?? 0, changes: r.rowCount ?? 0 };
          } catch (e) {
            if (!/column "id" does not exist/i.test(e.message)) throw e;
          }
        }
        const r = await pool.query(text, p);
        return { lastInsertRowid: 0, changes: r.rowCount ?? 0 };
      },
      async get(...params) {
        const r = await pool.query(text, params.flat());
        return r.rows[0];
      },
      async all(...params) {
        const r = await pool.query(text, params.flat());
        return r.rows;
      },
    };
  }
  async exec(sql) { await this.pool.query(sql); return this; }
}

/* ---------- סכימה (README §13) — היררכיה: לקוח → (רשות) → דוח → מוסד → סל → תנועה ----------
   serialPk/now מותאמים למנוע; שאר הטיפוסים משותפים. */
function schemaSQL(pg) {
  const PK = pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT';
  const NOW = pg ? 'created_at timestamptz DEFAULT now()' : "created_at TEXT DEFAULT (datetime('now'))";
  return `
    CREATE TABLE IF NOT EXISTS clients (
      ${PK}, name TEXT NOT NULL,
      has_vat INTEGER NOT NULL DEFAULT 0,
      cluster_number INTEGER, notes TEXT, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS authorities (
      ${PK}, client_id INTEGER NOT NULL, name TEXT NOT NULL, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS reports (
      ${PK}, client_id INTEGER NOT NULL, authority_id INTEGER,
      framework TEXT NOT NULL, program TEXT NOT NULL DEFAULT 'base15',
      extension_days INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft',
      has_cost_report INTEGER DEFAULT 0, has_ledger INTEGER DEFAULT 0, has_participants INTEGER DEFAULT 0,
      budget_file_name TEXT, budget_file_path TEXT, parent_tariff REAL DEFAULT 0, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS institutions (
      ${PK}, report_id INTEGER NOT NULL, symbol TEXT NOT NULL, name TEXT DEFAULT '',
      size_type TEXT DEFAULT 'small', status TEXT DEFAULT 'muchshar',
      children_count INTEGER DEFAULT 0, children_regular INTEGER DEFAULT 0, children_special INTEGER DEFAULT 0,
      budget_total REAL DEFAULT 0, actual_total REAL DEFAULT 0, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS baskets (
      ${PK}, institution_id INTEGER NOT NULL, basket_type TEXT NOT NULL,
      budget_amount REAL DEFAULT 0, actual_amount REAL DEFAULT 0, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS transactions (
      ${PK}, basket_id INTEGER NOT NULL, source_type TEXT NOT NULL, source_ref TEXT,
      employee_id TEXT, amount REAL NOT NULL DEFAULT 0, hours REAL, description TEXT, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS client_mappings (
      ${PK}, client_id INTEGER NOT NULL, mapping_type TEXT NOT NULL,
      map_key TEXT NOT NULL, map_value TEXT NOT NULL, ${NOW},
      UNIQUE(client_id, mapping_type, map_key)
    );
    CREATE TABLE IF NOT EXISTS cost_files (
      ${PK}, client_id INTEGER NOT NULL, filename TEXT NOT NULL, software TEXT,
      sheets_used TEXT, row_count INTEGER DEFAULT 0, routed INTEGER DEFAULT 0, payer TEXT, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS ledger_files (
      ${PK}, report_id INTEGER NOT NULL, filename TEXT NOT NULL,
      card_count INTEGER DEFAULT 0, payer TEXT, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS ledger_cards (
      ${PK}, ledger_file_id INTEGER NOT NULL, report_id INTEGER NOT NULL,
      card_key TEXT, card_name TEXT, debit REAL DEFAULT 0, credit REAL DEFAULT 0, net REAL DEFAULT 0,
      basket_type TEXT, ${NOW}
    );
    CREATE TABLE IF NOT EXISTS cost_rows (
      ${PK}, cost_file_id INTEGER NOT NULL, client_id INTEGER NOT NULL, report_id INTEGER,
      emp_id TEXT, emp_name TEXT, first_name TEXT, last_name TEXT,
      dept TEXT, inst_symbol TEXT, component_names TEXT,
      gross REAL, cost REAL, hours REAL,
      symbol_override TEXT, staff_type TEXT, role TEXT,
      moved_from_dept TEXT, moved_from_symbol TEXT, move_declined INTEGER DEFAULT 0, ${NOW}
    );
  `;
}

/* מיגרציות עדינות למסדים קיימים (עמודות שנוספו אחרי הסכימה הראשונית) */
async function migrate(db) {
  const pg = db.kind === 'postgres';
  const add = async (table, col) => {
    try { await db.exec(`ALTER TABLE ${table} ADD COLUMN ${pg ? 'IF NOT EXISTS ' : ''}${col}`); }
    catch { /* קיים כבר (sqlite) */ }
  };
  for (const c of ['children_regular INTEGER DEFAULT 0', 'children_special INTEGER DEFAULT 0',
    'budget_total REAL DEFAULT 0', 'actual_total REAL DEFAULT 0',
    // דיווחי שכר רכז/סגן מלשונית איוש המשרות — לפיצול הניצול במכתב כמו בדוח הביצוע
    'staff_coord_reported REAL DEFAULT 0', 'staff_dep_reported REAL DEFAULT 0',
    'staff_coord_budget REAL DEFAULT 0', 'staff_dep_budget REAL DEFAULT 0',
    // שורות התשלום מקובץ המשרד (כלל רעות 16.9): "סה"כ לתשלום בתוספת גמישות 25%"
    // + "תוספת סייעות רפואיות או אישיות" — המקור ל"צפוי לקבל" בדוח שלב 2
    'payment_total REAL', 'payment_aides REAL', 'payment_note TEXT',
    // ביצוע השכר בקובץ (הדרכה + רכזים + סגנים, עמודת "ביצוע בפועל") — לבקרת
    // דוח ביצוע מול דוח עלות; actual_total הוא "סה"כ נטו" (אחרי גבייה מהורים)
    'salary_actual REAL']) await add('institutions', c);
  for (const c of ['budget_file_name TEXT', 'budget_file_path TEXT', 'parent_tariff REAL DEFAULT 0']) await add('reports', c);
  // הערכת עלות שכר רשות (כשאין דוח עלות מהרשות) — סכום סופי לדוח הביצוע,
  // סל (instruction/coordinator), הערה, ופיצול ידני פר סמל (JSON) בבתי"ס
  for (const c of ['authority_estimate REAL DEFAULT 0', 'authority_estimate_basket TEXT',
    'authority_estimate_note TEXT', 'authority_estimate_split TEXT',
    // מתי הועלה דוח הביצוע הסופי (אחרי שלב 2, נשמר באקסל) — ממנו סכומי התשלום
    'final_file_at TEXT',
    // מתי הופק דוח הביצוע מהמערכת (ייצוא) — השכר לפי מוסד ובדיקות שלב 2 מעודכנים לפיו (רעות 19.10)
    'exported_at TEXT']) await add('reports', c);
  for (const c of ['symbol_override TEXT', 'staff_type TEXT', 'role TEXT',
    'moved_from_dept TEXT', 'moved_from_symbol TEXT', 'move_declined INTEGER DEFAULT 0']) await add('cost_rows', c);
  await add('cost_files', 'payer TEXT');
  // "הסכום המירבי המוכר" של הסל מקובץ המשרד (ניהול ותפעול במכתב ללקוח — אור עקיבא 26.10)
  await add('baskets', 'recognized_amount REAL');
  await add('ledger_files', 'payer TEXT');
  // מע"מ ברמת קובץ העלות (לביא/אביב 13.10): עובדי קבלן שמגיש חשבונית — העלות
  // המוכרת כוללת מע"מ גם כשהלקוח עצמו לא חייב; הדגל מועתק לשורות הקובץ
  await add('cost_files', 'vat INTEGER DEFAULT 0');
  await add('cost_rows', 'vat INTEGER DEFAULT 0');
  // לשונית ניהול הלקוח: דריסת שלב ידנית + הערות (NULL = שלב אוטומטי)
  await add('clients', 'manage_status TEXT');
  await add('clients', 'manage_notes TEXT');
  // צ'ק-ליסט הניהול המלא (JSON): הצעת מחיר/חשבון/מייל/חומר/מי מטפל/אנשי קשר...
  await add('clients', 'manage_data TEXT');
  await add('clients', 'email TEXT'); // כתובת לשליחת מכתבים ללקוח (רעות 20.12.2026)
  await add('clients', 'enrich_split TEXT'); // פיצול כרטסת העשרה כללית: 'headroom' = 75% לכולם והיתרה למיצוי (רעות 19.10, לביא)
  // שם הגן/בי"ס כפי שמופיע בשורת העובד בדוח העלות — לשיוך סמל אוטומטי מול ההרשמה
  await add('cost_rows', 'inst_name TEXT');
  // ניוד בין פרויקטים (15 יום ↔ הרחבה באותה רשות): מקור + דחיית המלצה
  await add('cost_rows', 'moved_from_report INTEGER');
  await add('cost_rows', 'cross_declined INTEGER DEFAULT 0');
  // סייעות רפואיות/אישיות (תל מונד 20.10): ת.ז תלמיד וימי העסקה מדוח העלות → לשונית (7)
  await add('cost_rows', 'student_id TEXT');
  await add('cost_rows', 'days REAL');
  // התאמת ברוטו שעתי (עד 5 ₪) שאושרה — כדי שבקרת ה-140% של המשרד תעבור
  await add('cost_rows', 'gross_bump REAL DEFAULT 0');
  // תעריפים ידניים (כלל רעות 22.9): שעות/ברוטו-שעתי/עלות-שעתית שנקבעו במסך
  // נכתבים על השורה עצמה (gross/cost/hours) — כאן נשמרים ערכי המקור לשחזור
  await add('cost_rows', 'manual_rates TEXT');
  // טקסט התפקיד כפי שבדוח השכר (עמודת "תפקיד") — למשל "מפעילת חוג", שאינם
  // מדווחים בדוח הביצוע (כלל רעות 5.10)
  await add('cost_rows', 'role_text TEXT');
  // הסבר לשורה בקובץ המשרד ("הסבר במידה ולא תקין") — למשל עובדת זרה עם דרכון
  // במקום ת.ז (לביא, רעות 8.10); נכתב לעמודת ההסבר של לשונית כח האדם
  await add('cost_rows', 'exp_note TEXT');
  // שיוך ידני של כרטיס כרטסת (העשרה/ארוחות בוקר...) לסמל בי"ס — כששם הכרטיס
  // לא תואם לשם בקובץ המשרד ("תת רזיאל" מול "יסודי ממד"); נלמד ללקוח לפי מפתח הכרטיס
  await add('ledger_cards', 'symbol_override TEXT');
  // קובץ דוח הביצוע של המשרד נשמר גם במסד (טבלה נפרדת — לא מכבידה על שליפות
  // הדוחות) — הדיסק של Render מתאפס בכל פריסה והקובץ חיוני לייצוא
  await db.exec(`CREATE TABLE IF NOT EXISTS report_files (
    report_id INTEGER PRIMARY KEY, data ${pg ? 'BYTEA' : 'BLOB'}
  )`);
  // תנועות הכרטיס (רעות 7.10): כרטיס מאוחד שבו סמל בית הספר כתוב באסמכתא של
  // כל תנועה מתפצל בין בתי הספר לפי התנועות. refs = מועמדי סמל (JSON),
  // symbol_override = שיוך ידני של תנועה בלי סמל
  await db.exec(`CREATE TABLE IF NOT EXISTS ledger_card_tx (
    ${pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT'}, card_id INTEGER NOT NULL,
    refs TEXT, details TEXT, debit REAL DEFAULT 0, credit REAL DEFAULT 0, symbol_override TEXT
  )`);
  await db.exec('CREATE INDEX IF NOT EXISTS ledger_card_tx_card ON ledger_card_tx (card_id)');
  // שלב 3 — מכתבי זכאות של משרד החינוך (רעות 14.12.2026): המכתב, הפריטים
  // לפי מוסד/גנים במרוכז (עם "סה"כ לתשלום בתוספת גמישות"), והקובץ המקורי
  // ב-Postgres REAL הוא float4 (6-7 ספרות) — סכומים של מיליונים מאבדים אגורות
  const NUM = pg ? 'DOUBLE PRECISION' : 'REAL';
  await db.exec(`CREATE TABLE IF NOT EXISTS entitlement_letters (
    ${pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT'}, client_id INTEGER NOT NULL, authority_id INTEGER,
    filename TEXT, letter_date TEXT, authority_name TEXT, beneficiary_symbol TEXT, period_from TEXT, period_to TEXT,
    total_entitlement ${NUM}, appeal_deadline TEXT, submitted_at TEXT, summaries TEXT, warnings TEXT, note TEXT,
    ${pg ? 'created_at timestamptz DEFAULT now()' : "created_at TEXT DEFAULT (datetime('now'))"}
  )`);
  await db.exec(`CREATE TABLE IF NOT EXISTS entitlement_items (
    ${pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT'}, letter_id INTEGER NOT NULL, report_id INTEGER,
    framework TEXT, status_type TEXT, symbol TEXT, name TEXT, days INTEGER, staffing_ok INTEGER,
    kids_reported ${NUM}, kids_control ${NUM}, kids_eligible ${NUM}, net_actual ${NUM}, net_normative ${NUM}, flex_addition ${NUM}, state_share ${NUM},
    payment_total ${NUM}, payment_aides ${NUM}, baskets TEXT
  )`);
  await db.exec('CREATE INDEX IF NOT EXISTS entitlement_items_letter ON entitlement_items (letter_id)');
  // מית"ר (רעות 20.12.2026): צילומי "ריכוז תשלומים" למוטב של המכתב — להשוואה האם הכסף הגיע
  await db.exec(`CREATE TABLE IF NOT EXISTS mitar_snapshots (
    ${pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT'}, letter_id INTEGER NOT NULL, beneficiary TEXT, name TEXT, edition TEXT,
    rows TEXT, fetched_at TEXT
  )`);
  await db.exec('CREATE INDEX IF NOT EXISTS mitar_snapshots_letter ON mitar_snapshots (letter_id)');
  // תור בקשות משיכה ממית"ר (21.12.2026): אתר המשרד חוסם את השרת בחו"ל (503), לכן סוכן במחשב המשרד מושך ומחזיר
  await db.exec(`CREATE TABLE IF NOT EXISTS mitar_requests (
    ${pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT'}, letter_id INTEGER NOT NULL, beneficiary TEXT, status TEXT DEFAULT 'pending',
    requested_at TEXT, done_at TEXT, error TEXT
  )`);
  await db.exec('CREATE INDEX IF NOT EXISTS mitar_requests_status ON mitar_requests (status)');
  // יומן שליחת מכתבי זכאות ללקוחות במייל מהתוכנה
  await db.exec(`CREATE TABLE IF NOT EXISTS entitlement_mail_log (
    ${pg ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT'}, letter_id INTEGER NOT NULL, client_id INTEGER, sent_to TEXT, cc TEXT, subject TEXT, message_id TEXT, sent_at TEXT
  )`);
  for (const c of ['program TEXT', 'note TEXT', 'kids_detail TEXT']) await add('entitlement_items', c); // תשפ"ו: תקופה לכל מוסד; הערה (אין זכאות); פירוט ילדים רגיל/מיוחד
  await add('entitlement_letters', 'extras TEXT'); // תוספות לזכאות (רכז רשותי, סייעות)
  // הטבלאות שנוצרו לפני התיקון (14.12) עם REAL — מומרות (אידמפוטנטי)
  if (pg) {
    for (const c of ['kids_reported', 'kids_control', 'kids_eligible', 'net_actual', 'net_normative', 'flex_addition', 'state_share', 'payment_total', 'payment_aides']) {
      try { await db.exec(`ALTER TABLE entitlement_items ALTER COLUMN ${c} TYPE DOUBLE PRECISION`); } catch { /* כבר הומר */ }
    }
    try { await db.exec('ALTER TABLE entitlement_letters ALTER COLUMN total_entitlement TYPE DOUBLE PRECISION'); } catch { /* כבר הומר */ }
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS entitlement_letter_blobs (letter_id INTEGER PRIMARY KEY, data ${pg ? 'BYTEA' : 'BLOB'})`);
  // אבטחה: RLS דולק בכל הטבלאות (שער הרגרסיה בודק); השרת מתחבר כבעלים ולכן אינו מושפע
  if (pg) for (const t of ['entitlement_letters', 'entitlement_items', 'entitlement_letter_blobs', 'mitar_snapshots', 'entitlement_mail_log', 'mitar_requests']) { try { await db.exec(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`); } catch { /* כבר דולק */ } }
  // נגזרות קובץ המשרד (מוסדות, שיוכי עובדים, הוצאות...) כ-JSON — כדי לא
  // לפענח מחדש את הקובץ אחרי כל אתחול (lib/fileMetaStore.js)
  await db.exec(`CREATE TABLE IF NOT EXISTS report_file_meta (
    report_id INTEGER NOT NULL, mode TEXT NOT NULL, file_name TEXT, data TEXT,
    PRIMARY KEY (report_id, mode)
  )`);
  // קובץ דוח העלות המקורי — לשיוך עמודות ידני וקליטה מחדש
  await db.exec(`CREATE TABLE IF NOT EXISTS cost_file_blobs (
    cost_file_id INTEGER PRIMARY KEY, data ${pg ? 'BYTEA' : 'BLOB'}
  )`);
}

/* זריעת דמו קלה — רק במסד SQLite מקומי ריק (הענן מתמלא ממיגרציית הנתונים) */
async function seedDB(db) {
  const existing = await db.prepare('SELECT COUNT(*) as c FROM clients').get();
  if (existing && Number(existing.c) > 0) return;
  const c1 = (await db.prepare('INSERT INTO clients (name, has_vat, cluster_number) VALUES (?, ?, ?)').run('עמותת כנפיים', 1, 6)).lastInsertRowid;
  const c2 = (await db.prepare('INSERT INTO clients (name, has_vat, cluster_number) VALUES (?, ?, ?)').run('רשת מוסדות הצפון', 0, 4)).lastInsertRowid;
  const a0 = (await db.prepare('INSERT INTO authorities (client_id, name) VALUES (?, ?)').run(c1, 'נתניה')).lastInsertRowid;
  await db.prepare("INSERT INTO reports (client_id, authority_id, framework, program) VALUES (?, ?, 'gardens', 'base15')").run(c1, a0);
  const a1 = (await db.prepare('INSERT INTO authorities (client_id, name) VALUES (?, ?)').run(c2, 'מעלה אדומים')).lastInsertRowid;
  await db.prepare("INSERT INTO reports (client_id, authority_id, framework, program) VALUES (?, ?, 'gardens', 'base15')").run(c2, a1);
  await db.prepare("INSERT INTO reports (client_id, authority_id, framework, program, extension_days) VALUES (?, ?, 'schools', 'extension', 6)").run(c2, a1);
}

async function initDatabase() {
  if (process.env.DATABASE_URL) {
    // ---- Supabase Postgres ----
    const { Pool } = require('pg');
    // דרך Hyperdrive (Cloudflare Workers) הערוץ המקומי אינו TLS — ההצפנה
    // מול Supabase מטופלת ע"י הפלטפורמה; SSL כפוי שם מפיל את החיבור
    const viaHyperdrive = process.env.PG_VIA_HYPERDRIVE === '1'
      || /\.hyperdrive\.local\b/.test(process.env.DATABASE_URL);
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: viaHyperdrive ? undefined : { rejectUnauthorized: false },
      max: 5,
    });
    // חיבור רדום שנסגר מצד Supabase (ריסטרט/השהיה/תחזוקה) — בלי מאזין זה
    // התהליך כולו קורס; ה-Pool כבר זורק את החיבור ופותח חדש בשאילתה הבאה
    pool.on('error', (err) => {
      console.warn('DB: idle connection dropped —', err.message);
    });
    const db = new PostgresDB(pool);
    await db.exec(schemaSQL(true));
    await migrate(db);
    dbInstance = db;
    console.log('DB: Supabase Postgres');
    return db;
  }

  // ---- SQLite מקומי (כמו עד היום) ----
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const sqlJsDb = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  const saveFn = () => fs.writeFileSync(DB_PATH, Buffer.from(sqlJsDb.export()));
  const db = new SqliteDB(sqlJsDb, saveFn);
  db.exec(schemaSQL(false));
  await migrate(db);
  await seedDB(db);
  saveFn();
  dbInstance = db;
  console.log('DB: SQLite מקומי (chofesh.db)');
  return db;
}

module.exports = { initDatabase, getDB, schemaSQL };
