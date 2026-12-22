import axios from 'axios';

// בפיתוח: שרת מקומי; בענן (build): אותו דומיין
export const API_BASE = import.meta.env.PROD ? '/api' : 'http://localhost:3101/api';
const api = axios.create({ baseURL: API_BASE });

/* שרת ה-Render החינמי נרדם אחרי רבע שעה ללא שימוש; הבקשה הראשונה אליו נכשלת
   או אורכת עד דקה. שתי הגנות: (1) פינג התעוררות ברגע שהאפליקציה נפתחת,
   (2) לפני העלאת קובץ ממתינים שהשרת יענה ל-health כדי שההעלאה לא תיפול. */
const ping = () => fetch(`${API_BASE}/health`).then((r) => r.ok);
if (import.meta.env.PROD) ping().catch(() => {});

export async function wakeServer(): Promise<void> {
  for (let i = 0; i < 9; i++) {
    try { if (await ping()) return; } catch { /* עדיין מתעורר */ }
    await new Promise((r) => setTimeout(r, 8000));
  }
  throw Object.assign(new Error('server asleep'), {
    response: { data: { error: 'השרת בענן לא מגיב — נסי לרענן את הדף ולנסות שוב בעוד דקה.' } },
  });
}

/* תשובת שגיאה בלי JSON (למשל 502 בזמן שהשרת מתעורר, או ניתוק) → הודעה ברורה */
api.interceptors.response.use(undefined, (e) => {
  const hasJsonError = typeof e?.response?.data === 'object' && e.response.data?.error;
  if (!hasJsonError) {
    e.response = {
      ...(e.response || {}),
      data: { error: 'השרת בענן התעורר משינה באמצע הבקשה — המתיני חצי דקה ונסי שוב.' },
    };
  }
  return Promise.reject(e);
});

export type Health = {
  bucket: 'open' | 'near' | 'blocked' | 'ready' | 'submitted';
  bucketLabel: string;
  completion: number;
  ingest: { participants: boolean; cost_report: boolean; ledger: boolean };
  present: number;
  exceptions: { errors: number; warnings: number };
  costWorkers: number;
  costTotal: number;
  institutions: number;
  underUtilization: number | null;
  todos: string[];
};

export type Report = {
  id: number;
  client_id: number;
  authority_id: number | null;
  framework: 'schools' | 'gardens' | 'prep';
  program: string;
  extension_days: number;
  status: string;
  label: string;
  program_type: 'schools_gardens' | 'summer_prep';
  ingest: { cost_report: boolean; ledger: boolean; participants: boolean };
  health?: Health;
};

export type Alert = { urgency: number; level: 'err' | 'warn' | 'ok'; reportId: number; clientId: number; text: string };
export type DashStatus = {
  buckets: Record<string, number>;
  bucketLabels: Record<string, string>;
  alerts: Alert[];
  alertsTotal: number;
  moneyOnTable: number;
  totalReports: number;
  pipeline?: {
    counts: Record<string, number>;
    labels: Record<string, string>;
    clients: { id: number; name: string; stage: string; stageLabel: string; manual: boolean }[];
  };
};

export type Authority = { id: number; client_id: number; name: string; reports: Report[] };

export type ManageData = {
  quote_sent?: boolean; quote_signed?: boolean; budget_built?: boolean; invoice_sent?: boolean;
  docs_mail_sent?: boolean; material_arrived?: boolean; material_date?: string;
  got_exec_reports?: boolean; got_cost_reports?: boolean;
  handler?: string; price?: string;
  email1?: string; phone1?: string; email2?: string; phone2?: string;
  [k: string]: any;
};

export type ClientNode = {
  id: number;
  name: string;
  has_vat: boolean;
  enrich_split?: 'children' | 'headroom' | null; // פיצול כרטסת העשרה כללית (19.10): headroom = 75% לכולם והיתרה למיצוי
  cluster_number: number | null;
  notes: string | null;
  stage?: string;
  stageLabel?: string;
  stageLabels?: Record<string, string>;
  manage_status?: string | null;
  manage_notes?: string | null;
  manageData?: ManageData;
  alerts?: Alert[];
  directReports: Report[];
  authorities: Authority[];
};

export type Dashboard = {
  clients: number;
  authorities: number;
  reports: number;
  status: DashStatus;
};

export const getTree = () => api.get<ClientNode[]>('/clients/tree').then((r) => r.data);
export const getDashboard = () => api.get<Dashboard>('/clients/dashboard').then((r) => r.data);
export const getClient = (id: number) => api.get<ClientNode>(`/clients/${id}`).then((r) => r.data);
export const createClient = (body: any) => api.post('/clients', body).then((r) => r.data);
export const updateClient = (id: number, body: any) => api.put(`/clients/${id}`, body).then((r) => r.data);
export const deleteClient = (id: number) => api.delete(`/clients/${id}`).then((r) => r.data);
export const createAuthority = (clientId: number, name: string) =>
  api.post(`/clients/${clientId}/authorities`, { name }).then((r) => r.data);
export const deleteAuthority = (id: number) => api.delete(`/authorities/${id}`).then((r) => r.data);
export const createReport = (body: any) => api.post('/reports', body).then((r) => r.data);
export const getReport = (id: number) => api.get(`/reports/${id}`).then((r) => r.data);
export const updateReport = (id: number, body: any) => api.put(`/reports/${id}`, body).then((r) => r.data);
export const deleteReport = (id: number) => api.delete(`/reports/${id}`).then((r) => r.data);
// הערכת עלות שכר רשות (למכתב בלבד) — גנים: amount; בתי"ס: split = { סמל: סכום }
export const saveAuthorityEstimate = (id: number, body: { amount: number; basket?: string; note?: string; split?: Record<string, number> | null }) =>
  api.put(`/reports/${id}/authority-estimate`, body).then((r) => r.data);

/* ---------- קליטת דוחות עלות + ניתוב (צעד 3) ---------- */
export type RouteTarget = { id: number; label: string; authorityName: string | null };
export type DeptRow = { dept: string; workers: number; cost: number; hours: number; proposedReportId: number | null; learned?: boolean };
export type CostFile = {
  id: number; filename: string; software: string | null; sheetsUsed: string[];
  rowCount: number; routed: boolean; routedRows?: number; payer?: string | null; vat?: boolean; created_at?: string;
};
export const setCostFilePayer = (fileId: number, payer: string | null) =>
  api.put(`/cost-files/${fileId}/payer`, { payer }).then((r) => r.data);
/* קובץ "כולל מע"מ" — עובדי קבלן שמגיש חשבונית (לביא/אביב): העלות המוכרת ×1.18 */
export const setCostFileVat = (fileId: number, vat: boolean) =>
  api.put(`/cost-files/${fileId}/vat`, { vat }).then((r) => r.data);
export const setLedgerFilePayer = (fileId: number, payer: string | null) =>
  api.put(`/ledger-files/${fileId}/payer`, { payer }).then((r) => r.data);
export type RoutingResponse = { file: CostFile; departments: DeptRow[]; reports: RouteTarget[] };

export const uploadCostFile = async (clientId: number, file: File): Promise<RoutingResponse> => {
  await wakeServer();
  const fd = new FormData();
  fd.append('file', file);
  return api.post(`/clients/${clientId}/cost-files`, fd).then((r) => r.data);
};
/* שיוך עמודות ידני: כותרת בדוח העלות → שדה במערכת (נלמד ללקוח) */
export type ColumnHeader = { index: number; key: string; label: string; samples: string[] };
export type ColumnsInfo = {
  sheet: string; fields: { key: string; label: string }[]; headers: ColumnHeader[]; mapping: Record<string, string>;
  sheets?: string[]; // כל הלשוניות בקובץ עם שורת כותרות — אפשר להחליף את הלשונית המוצגת
  sheetsUsed?: string[]; // הלשוניות שנקלטו בפועל
};
export const getCostFileColumns = (fileId: number, sheet?: string): Promise<ColumnsInfo> =>
  api.get(`/cost-files/${fileId}/columns`, { params: sheet ? { sheet } : {} }).then((r) => r.data);
export const remapCostFile = (fileId: number, assign: Record<string, string | null>) =>
  api.post(`/cost-files/${fileId}/remap`, { assign }).then((r) => r.data);

export const getCostFileRouting = (fileId: number): Promise<RoutingResponse> =>
  api.get(`/cost-files/${fileId}`).then((r) => r.data);
export const routeCostFile = (fileId: number, routing: Record<string, number | null>) =>
  api.post(`/cost-files/${fileId}/route`, { routing }).then((r) => r.data);
export const listCostFiles = (clientId: number): Promise<CostFile[]> =>
  api.get(`/clients/${clientId}/cost-files`).then((r) => r.data);
export const deleteCostFile = (fileId: number) => api.delete(`/cost-files/${fileId}`).then((r) => r.data);
export const getReportCosts = (reportId: number) => api.get(`/reports/${reportId}/costs`).then((r) => r.data);

/* ---------- מנוע התקציב (צעד 4) ---------- */
export const uploadBudgetFile = async (reportId: number, file: File) => {
  await wakeServer();
  const fd = new FormData();
  fd.append('file', file);
  return api.post(`/reports/${reportId}/budget-file`, fd).then((r) => r.data);
};
// דוח הביצוע הסופי (אחרי שלב 2, נשמר באקסל) — מחליף את הקובץ השמור; סכומי
// התשלום נלקחים ממנו כפי שהאקסל חישב
export const uploadFinalExecFile = async (reportId: number, file: File) => {
  await wakeServer();
  const fd = new FormData();
  fd.append('file', file);
  return api.post(`/reports/${reportId}/budget-file?final=1`, fd).then((r) => r.data);
};
export const getReportBudget = (reportId: number) => api.get(`/reports/${reportId}/budget`).then((r) => r.data);

/* ---------- הכנת דוח הביצוע וייצוא (צעד 9) ---------- */
export type PrepRow = {
  rowId: number; empId: string; name: string | null; firstName: string | null; lastName: string | null;
  dept: string; symbol: string | null; staffType: string | null; role: string | null; saved: boolean;
  clubOperator?: boolean; // מפעיל/ת חוג — לא נכתב לדוח הביצוע
  zeroCost?: boolean; // עלות מעביד 0 — לא נכתב לדוח הביצוע
  expNote?: string | null; // הסבר לשורה בקובץ המשרד
  noLead?: boolean; // הגן מסומן 1 בקובץ המשרד (המובילה אינה גננת) — "גננת" רק בתפקיד סייעת (כלל 14.10)
  execOnly?: boolean; // הגן בלשונית הביצוע (5) בלבד — אין לו הרשמה בלשונית (4) ולכן גם לא תקציב
  gross: number | null; cost: number | null; hours: number | null; hourlyGross: number | null; hourlyCost: number | null;
  movedFromReport?: number | null; // שורה שנוצרה מניוד שעות מדוח אחר
  transferHours?: number; // שעות שנוידו מהשורה הזו לדוח ההרחבה
  manualRates?: { orig: { gross: number | null; cost: number | null; hours: number | null }; auto?: 'cap' | 'cap-off'; capFrom?: number; rateCapped?: boolean } | null;
};
export type StaffType = { type: string; roles: string[] };
export type SalaryItem = { type: string; label: string; budget: number; actual: number; over: number; under: number };
export type SalaryCheck = {
  items: SalaryItem[]; flexBudget: number; flexUsedForSalary: number; flexRemaining: number;
  overflow: number; unfunded: number; alerts: { level: 'warn' | 'err'; text: string }[]; hasBudget: boolean;
};
export type Move = { rowId: number; name: string; cost: number; from: string; fromName: string; to: string; toName: string; reduces: number };
export type Recommendations = {
  relevant: boolean; reason?: string; unassigned?: number;
  perInst?: { symbol: string; name: string; cap: number; actual: number; over: number; slack: number }[];
  moves?: Move[]; overflowBefore?: number; overflowAfter?: number; recovered?: number;
};
export type PrepData = {
  rows: PrepRow[]; institutions: { symbol: string; name: string }[]; staffTypes: StaffType[];
  noLeadGardens?: string[]; // סמלי גנים שמסומנים 1 בקובץ המשרד — "גננת" בהם = תפקיד סייעת בלבד (כלל 14.10)
  execOnlyGardens?: string[]; // גנים שבלשונית הביצוע (5) אך לא בלשונית ההרשמה (4)
  extensionReportId?: number | null; // דוח ההרחבה המקביל — יעד ניוד שעות
  // השוואה מול לשונית כח האדם של קובץ הביצוע שהועלה (null = אין לשונית ממולאת)
  fileDiff?: {
    fileWorkers: number;
    missingInFile: { rowId: number; empId: string; name: string; dept: string; symbol: string | null; cost: number | null; hours: number | null }[];
    extraInFile: { empId: string; symbol: string | null; staffType: string | null; role: string | null }[];
  } | null;
  employer: string; hasBudgetFile: boolean; budgetFileName: string | null;
  salary: SalaryCheck; framework: string; recommendations: Recommendations;
  bumps?: BumpSuggestion[];
};
export type Assignment = {
  symbol: string | null; staffType: string | null; role: string | null;
  // תעריפים ידניים (כלל 22.9): נשלחים רק כשנערכו; null = שחזור ערכי דוח העלות
  hours?: number | null; hourlyGross?: number | null; hourlyCost?: number | null;
  // תיקון ת.ז לא תקינה (כלל 23.9): נשלח רק כשנערך — מעדכן את כל שורות העובד ונלמד
  empId?: string | null;
  // הסבר לשורה ("הסבר במידה ולא תקין" בקובץ המשרד) — נשלח רק כשנערך
  expNote?: string | null;
};
/* ניוד שעות של עובד/ת לדוח ההרחבה (0 = ביטול הניוד) — נשמר ושורד קליטה מחדש */
export const setHourTransfer = (reportId: number, empId: string, toReportId: number, hours: number) =>
  api.post(`/reports/${reportId}/hour-transfers`, { empId, toReportId, hours }).then((r) => r.data);
export const getReportPrep = (reportId: number): Promise<PrepData> =>
  api.get(`/reports/${reportId}/prep`).then((r) => r.data);
export const saveReportPrep = (reportId: number, assignments: Record<string, Assignment>) =>
  api.put(`/reports/${reportId}/prep`, { assignments }).then((r) => r.data);
export const exportReportUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/export`;

/* הורדת הייצוא ישירות (blob) — window.open אחרי await ארוך נחסם כחלון
   קופץ על ידי כרום, ולכן לפעמים "לא קרה כלום" */
export const downloadExport = async (reportId: number) => {
  const res = await api.get(`/reports/${reportId}/export`, { responseType: 'blob' });
  const dispo: string = res.headers['content-disposition'] || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(dispo);
  const name = m ? decodeURIComponent(m[1]) : `דוח ביצוע ממולא - ${reportId}.xlsx`;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

/* ---------- כרטסות + התאמה (צעד 6) ---------- */
export type LedgerCard = {
  id: number; ledger_file_id: number; card_key: string; card_name: string;
  debit: number; credit: number; net: number; basket_type: string | null;
  // בתי"ס: שיוך הכרטיס לבי"ס — symbol_override ידני ('general' = כללי),
  // autoSymbol לפי השם, symbol = השיוך בפועל (null = מתחלק בין כל בתי הספר)
  symbol_override?: string | null; autoSymbol?: string | null; symbol?: string | null;
  // כרטיס מאוחד: סמל בית הספר באסמכתא של כל תנועה — פיצול לפי התנועות
  split?: {
    bySymbol: Record<string, number>; unassignedNet: number; unassignedCount: number;
    tx: { id: number; details: string; net: number; symbol: string | null; method: 'ref' | 'manual' | null; ambiguous: string[] | null }[];
  } | null;
};
export const setLedgerTxSymbol = (txId: number, symbol: string | null) =>
  api.put(`/ledger-tx/${txId}/symbol`, { symbol }).then((r) => r.data);
export type LedgerCheck = { id: string; title?: string; level: 'ok' | 'warn' | 'err'; text: string; a: number; b: number; diff: number };
export type PayerRow = {
  payer: string; rows: number; hours: number; costNet: number; reported: number;
  ledgerSalary: number | null; diff: number | null; level: 'ok' | 'warn' | 'err' | 'none';
};
export type LedgerData = {
  files: { id: number; filename: string; card_count: number; payer?: string | null; created_at: string }[];
  knownPayers?: string[]; // לבחירת משלם לכרטסת — כמו בקבצי העלות
  costPayers?: string[];  // המשלמים שהוגדרו בדוחות העלות של הדוח
  cards: LedgerCard[];
  institutions?: { symbol: string; name: string }[]; // בתי"ס — לבחירת שיוך כרטיס
  basketOptions: { value: string; label: string }[];
  hasVat: boolean;
  reconcile: {
    hasLedger: boolean;
    byBasket?: { type: string; label: string; amount: number }[];
    unassigned?: number; ledgerSalary?: number; costTotal?: number;
    execActual?: number; expectedExec?: number; hasVat?: boolean;
    // התאמת שכר לפי בתי ספר (בתי"ס/מכינות עם כרטסות שכר) — סיכום שורה אחת
    salaryMatch?: { level: 'ok' | 'warn' | 'err'; text: string; modes: string[] } | null;
    checks?: LedgerCheck[];
  };
  payerMatrix?: { rows: PayerRow[]; hasVat: boolean; multi?: boolean };
  expenseMatrix?: {
    rows: { key: string; label: string; ledger: number; expected: number; file: number | null; diff: number | null; level: 'ok' | 'warn' | 'err' | 'none' }[];
    hasVat: boolean; hasFile: boolean;
  };
};
export const uploadLedgerFile = async (reportId: number, file: File) => {
  await wakeServer();
  const fd = new FormData();
  fd.append('file', file);
  return api.post(`/reports/${reportId}/ledger-file`, fd).then((r) => r.data);
};
export const getReportLedger = (reportId: number): Promise<LedgerData> =>
  api.get(`/reports/${reportId}/ledger`).then((r) => r.data);
export const setLedgerCardBasket = (cardId: number, basket_type: string | null) =>
  api.put(`/ledger-cards/${cardId}`, { basket_type }).then((r) => r.data);
export const deleteLedgerFile = (fileId: number) => api.delete(`/ledger-files/${fileId}`).then((r) => r.data);
// שיוך כרטיס לבי"ס: סמל / 'general' (כללי) / null (חזרה לאוטומטי לפי השם)
export const setLedgerCardSymbol = (cardId: number, symbol: string | null) =>
  api.put(`/ledger-cards/${cardId}/symbol`, { symbol }).then((r) => r.data);

/* ---------- מסמך שלב 1 + החלטת לקוח על ניוד ---------- */
export const stage1DocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/stage1-doc`;

/* ---------- ניוד בין פרויקטים + התאמות ברוטו + שיוך אוטומטי ---------- */
export type CrossMove = { rowId: number; name: string; cost: number; fromReportId: number; fromLabel: string; toReportId: number; toLabel: string; reduces: number };
export type CrossPair = { authority: string | null; from: { reportId: number; label: string; overflow: number }; to: { reportId: number; label: string; slack: number }; moves: CrossMove[] };
export const getCrossMoves = (clientId: number): Promise<{ pairs: CrossPair[] }> =>
  api.get(`/clients/${clientId}/cross-moves`).then((r) => r.data);
export const applyCrossMove = (clientId: number, rowId: number, toReportId: number, decision: 'move' | 'decline') =>
  api.post(`/clients/${clientId}/cross-moves/apply`, { rowId, toReportId, decision }).then((r) => r.data);
export type BumpSuggestion = { rowId: number; name: string; dept: string; hourlyGross: number; hourlyCostVat: number; bump: number; applied: boolean };
export const applyBumps = (reportId: number, rowIds: number[]) =>
  api.post(`/reports/${reportId}/apply-bumps`, { rowIds }).then((r) => r.data);
export const autoAssign = (reportId: number) =>
  api.post(`/reports/${reportId}/auto-assign`).then((r) => r.data);
export const deleteCostRow = (reportId: number, rowId: number) =>
  api.delete(`/reports/${reportId}/cost-rows/${rowId}`).then((r) => r.data);
export const deleteCostRows = (reportId: number, rowIds: number[]): Promise<{ ok: boolean; deleted: number }> =>
  api.post(`/reports/${reportId}/cost-rows/delete-many`, { rowIds }).then((r) => r.data);
export type NewWorker = {
  name: string; empId?: string; dept?: string; symbol?: string | null;
  staffType?: string | null; role?: string | null; hours?: number; gross?: number; cost?: number;
  hourlyGross?: number; hourlyCost?: number; // תעריפים לשעה — הסה"כ מחושב בשרת: תעריף × שעות
};
export const addWorker = (reportId: number, w: NewWorker) =>
  api.post(`/reports/${reportId}/workers`, w).then((r) => r.data);
export const costMatchDocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/cost-match-doc`;
export const enrichMatchDocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/enrich-match-doc`;
export const stage2DocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/stage2-doc`;
export const clientStage2DocUrl = (clientId: number) => `${API_BASE}/clients/${clientId}/stage2-doc`;
// דוחות הבקרות המפורטים (פנימיים) — לצד מכתבי התשלום הקצרים
export const stage2DetailDocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/stage2-detail-doc`;
export const clientStage2DetailDocUrl = (clientId: number) => `${API_BASE}/clients/${clientId}/stage2-detail-doc`;

/* הורדת קובץ אקסל מהשרת בשם שהשרת נתן (filename*) */
const downloadXlsx = async (path: string, fallback: string) => {
  const res = await api.get(path, { responseType: 'blob' });
  const dispo: string = res.headers['content-disposition'] || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(dispo);
  const name = m ? decodeURIComponent(m[1]) : fallback;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
/* דוח התאמת ההעשרה כקובץ אקסל — הורדה ישירה */
export const downloadEnrichMatchXlsx = (reportId: number) =>
  downloadXlsx(`/reports/${reportId}/enrich-match-xlsx`, `דוח התאמת העשרה - ${reportId}.xlsx`);
/* דוח התאמת שכר לבתי ספר (כרטסת השכר מול דוח העלות פר סמל מוסד) — דף להדפסה + אקסל */
export const salaryMatchDocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/salary-match-doc`;
/* התאמת כרטסות משותפות לסמלי מוסד: הכרטסות שמתפרסות על כמה בתי ספר, הסכום לכל סמל, וסה"כ תואם */
export const sharedCardsDocUrl = (reportId: number) => `${API_BASE}/reports/${reportId}/shared-cards-doc`;
export const downloadSharedCardsXlsx = (reportId: number) =>
  downloadXlsx(`/reports/${reportId}/shared-cards-xlsx`, `התאמת כרטסות משותפות - ${reportId}.xlsx`);
export const downloadSalaryMatchXlsx = (reportId: number) =>
  downloadXlsx(`/reports/${reportId}/salary-match-xlsx`, `דוח התאמת שכר לבתי ספר - ${reportId}.xlsx`);

/* דוח ההתאמה כקובץ אקסל — הורדה ישירה (blob) */
export const downloadCostMatchXlsx = async (reportId: number) => {
  const res = await api.get(`/reports/${reportId}/cost-match-xlsx`, { responseType: 'blob' });
  const dispo: string = res.headers['content-disposition'] || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(dispo);
  const name = m ? decodeURIComponent(m[1]) : `דוח התאמה לדוח עלות - ${reportId}.xlsx`;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
/* הקובץ המקורי של דוח העלות עם השינויים הידניים בלבד (סמל / ת.ז / שעות) — כלל רעות 15.10 */
export const downloadCostFileAssigned = async (fileId: number) => {
  const res = await api.get(`/cost-files/${fileId}/assigned-xlsx`, { responseType: 'blob' });
  const dispo: string = res.headers['content-disposition'] || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(dispo);
  const name = m ? decodeURIComponent(m[1]) : `דוח עלות עם השיוכים - ${fileId}.xlsx`;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  let patched: { symbol: number; id: number; hours: number } | null = null;
  try { patched = JSON.parse(res.headers['x-patched'] || 'null'); } catch { /* אין */ }
  return patched;
};
/* דוח עלות לאחר שיוכים — כל עובד/ת עם הבי"ס הסופי (כלל 17.9) */
export const downloadCostAssignedXlsx = async (reportId: number) => {
  const res = await api.get(`/reports/${reportId}/cost-assigned-xlsx`, { responseType: 'blob' });
  const dispo: string = res.headers['content-disposition'] || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(dispo);
  const name = m ? decodeURIComponent(m[1]) : `דוח עלות לאחר שיוכים - ${reportId}.xlsx`;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

/* טבלת יעדי הכרטסות (סעיף 5 במכתב) כקובץ אקסל מעוצב — הורדה ישירה */
export const downloadTargetsXlsx = async (reportId: number) => {
  const res = await api.get(`/reports/${reportId}/targets-xlsx`, { responseType: 'blob' });
  const dispo: string = res.headers['content-disposition'] || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(dispo);
  const name = m ? decodeURIComponent(m[1]) : `יעדי כרטסות - ${reportId}.xlsx`;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

export const applyMove = (reportId: number, rowId: number, decision: 'move' | 'decline', toSymbol?: string) =>
  api.post(`/reports/${reportId}/apply-move`, { rowId, decision, toSymbol }).then((r) => r.data);

/* ---------- שלב 3 — מכתבי זכאות של משרד החינוך ---------- */
export type EntitlementBasket = { actual: number | null; normative: number | null; pct: number | null; recognized: number | null; unused: number | null };
export type EntitlementExtra = { label: string; final: number | null; completion: number | null };
export type EntitlementRow = {
  note?: string | null;
  why?: string;
  operators?: { client: string; ours: number; ministry?: number; kids?: number; why?: string | null }[] | null;
  itemId: number; symbol: string | null; name: string; statusType: string | null;
  ministry: number | null; ministryAides: number; ours: number | null; oursAides: number; diff: number | null; pct: number | null; significant: boolean;
  ownMinistry?: number | null; ownOurs?: number | null; ownDiff?: number | null; ownPct?: number | null;
  kids: { reported: number | null; control: number | null; eligible: number | null; ours: number | null };
  netActual: number | null; netNormative: number | null; flexAddition: number | null; stateShare: number | null; staffingOk: number | null;
  baskets: Record<string, EntitlementBasket>; inSystem: boolean;
};
export type EntitlementReport = {
  reportId: number; label: string; framework: string; program: string; hasFinalFile: boolean; finalFileAt: string | null;
  rows: EntitlementRow[];
  totals: { ministry: number; ours: number; diff: number; ministryAides: number; oursAides: number; compared: number; missingOurs: number };
  notInLetter: { symbol: string; name: string; ours: number | null }[];
};
export type EntitlementSummary = { status: string; kids?: Record<string, number | null>; amounts?: Record<string, number | null> };
export type EntitlementLetter = {
  id: number; filename: string; letterDate: string | null; authority: string | null; beneficiarySymbol: string | null;
  periodFrom: string | null; periodTo: string | null; totalEntitlement: number | null; appealDeadline: string | null; submittedAt: string | null;
  createdAt: string; note: string | null; summaries: EntitlementSummary[]; warnings: string[]; extras?: EntitlementExtra[];
  reports: EntitlementReport[];
  unmatched: { symbol: string | null; name: string | null; framework: string; statusType: string | null; ministry: number | null }[];
  unmatchedTotal: number; unmatchedCount?: number; multiOperator?: boolean; ownTotal?: number;
};
export type EntitlementsData = { letters: EntitlementLetter[]; uncovered: { reportId: number; label: string; hasFinalFile: boolean }[]; thresholds: { pct: number; abs: number } };
export const getEntitlements = (clientId: number): Promise<EntitlementsData> => api.get(`/clients/${clientId}/entitlements`).then((r) => r.data);
export const uploadEntitlementLetter = async (clientId: number, file: File) => {
  await wakeServer();
  const fd = new FormData();
  fd.append('file', file);
  return api.post(`/clients/${clientId}/entitlement-letters`, fd).then((r) => r.data);
};
export const deleteEntitlementLetter = (id: number) => api.delete(`/entitlement-letters/${id}`).then((r) => r.data);
export const entitlementLetterPdfUrl = (id: number) => `${API_BASE}/entitlement-letters/${id}/pdf`;
export const entitlementClientLetterUrl = (clientId: number, id: number) => `${API_BASE}/clients/${clientId}/entitlement-letters/${id}/client-letter.docx`;
// מית"ר — ריכוז תשלומים למוטב של המכתב מול הזכאות במכתב
export type MitarTopic = { code: string; topic: string; due: number; paid: number; diff: number; lines: { code: string; topic: string; month: string; payMonth?: string; due: number; paid: number; diff: number; note: string }[] };
export type MitarComparison = {
  letter: { final: number; advance: number; completion: number; extrasCompletion: number; expected: number; extrasTotal?: number; expectedTotal?: number };
  mitar: { id: number; beneficiary: string; name: string; edition: string | null; fetchedAt: string; topics: MitarTopic[]; months?: { payMonth: string; due: number }[]; total: { due: number; paid: number; diff: number }; otherCount: number } | null;
  year?: number; fromMonth?: string; history?: boolean; basis?: number;
  diffDue?: number; diffPaid?: number;
  queued?: boolean; requestId?: number;
  queue?: { pending: { id: number; requestedAt: string } | null; lastError: { error: string; at: string } | null; agentSeenAt: string | null };
};
export const entitlementClientLetterHtmlUrl = (clientId: number, id: number) => `${API_BASE}/clients/${clientId}/entitlement-letters/${id}/client-letter.html`;
export type MailInfo = { configured: boolean; from: string | null; clientEmail: string; log: { id: number; sent_to: string; cc: string; subject: string; sent_at: string }[] };
export const getLetterMailInfo = (clientId: number, id: number): Promise<MailInfo> => api.get(`/clients/${clientId}/entitlement-letters/${id}/mail`).then((r) => r.data);
export const sendLetterMail = async (clientId: number, id: number, body: { to: string; cc?: string; subject?: string; message?: string }) => { await wakeServer(); return api.post(`/clients/${clientId}/entitlement-letters/${id}/mail`, body).then((r) => r.data); };
export const getMitar = (letterId: number): Promise<MitarComparison> => api.get(`/entitlement-letters/${letterId}/mitar`).then((r) => r.data);
export const fetchMitarNow = async (letterId: number, beneficiary?: string): Promise<MitarComparison> => { await wakeServer(); return api.post(`/entitlement-letters/${letterId}/mitar`, { beneficiary }).then((r) => r.data); };

/* מעקב כולל: כל הדוחות מול מכתבי הזכאות ומית"ר */
export type OverviewRow = {
  clientId: number; clientName: string; reportId: number; label: string; framework?: string; program?: string;
  hasFinalFile: boolean; finalFileAt?: string | null;
  letter: { id: number; date: string | null; authority: string | null; totalEntitlement: number | null; appealDeadline: string | null } | null;
  ministry: number | null; ours: number | null; diff: number | null; compared?: number; missingOurs?: number; significant?: number; notInLetter?: number;
  mitar: { history: boolean; transferred: number; basis: number; diff: number | null; fetchedAt: string; months: { payMonth: string; due: number }[] } | null;
};
export type EntitlementOverview = { generatedAt: string; rows: OverviewRow[]; summary: { reports: number; withFinal: number; withLetter: number; finalNoLetter: number; withShortfall: number; moneyMissing: number; noMitar: number } };
export const getEntitlementOverview = async (fresh = false): Promise<EntitlementOverview> => { await wakeServer(); return api.get('/entitlements/overview' + (fresh ? '?fresh=1' : ''), { timeout: 120000 }).then((r) => r.data); };

export default api;
