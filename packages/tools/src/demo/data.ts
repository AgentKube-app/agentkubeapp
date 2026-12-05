// Demo data for the shipped example (Northwind Health): patients, invoices, appointments.
// Lives in Postgres when DATABASE_URL is set (tables demo_*, created and seeded on first start), else in memory.
// The built-in MCP server (demo/mcp.ts) answers the example agents' tools from it. docs/public/reference/deploy.md "Demo data".

export interface DemoPatient { id: string; name: string; dob: string; phone: string; insurance: string; member_id: string }
export interface DemoInvoice { invoice: string; patient_id: string; date: string; service: string; amount: number; insurance_paid: number; balance: number; status: 'open' | 'paid' | 'disputed' }
export interface DemoAppointment { id: string; patient_id: string; at: string; provider: string; reason: string; status: 'booked' | 'done' | 'cancelled' }

export const DEMO_PATIENTS: DemoPatient[] = [
  { id: 'p-1001', name: 'Dana Whitfield', dob: '1986-04-12', phone: '312-555-0142', insurance: 'BlueCross PPO', member_id: 'BC-88213' },
  { id: 'p-1002', name: 'Marcus Lee', dob: '1979-11-03', phone: '773-555-0177', insurance: 'Aetna HMO', member_id: 'AE-10457' },
  { id: 'p-1003', name: 'Priya Natarajan', dob: '1992-07-21', phone: '847-555-0119', insurance: 'UnitedHealthcare', member_id: 'UH-55902' },
  { id: 'p-1004', name: 'Tomás Rivera', dob: '1968-01-30', phone: '312-555-0188', insurance: 'Medicare', member_id: 'MC-77310' },
  { id: 'p-1005', name: 'Evelyn Park', dob: '2001-09-09', phone: '708-555-0133', insurance: 'Self-pay', member_id: '' },
];

export const DEMO_INVOICES: DemoInvoice[] = [
  { invoice: 'INV-24011', patient_id: 'p-1001', date: '2026-09-02', service: 'Annual physical', amount: 240, insurance_paid: 190, balance: 50, status: 'open' },
  { invoice: 'INV-24012', patient_id: 'p-1001', date: '2026-09-02', service: 'Lab panel', amount: 180, insurance_paid: 180, balance: 0, status: 'paid' },
  { invoice: 'INV-24020', patient_id: 'p-1002', date: '2026-09-14', service: 'Urgent visit', amount: 320, insurance_paid: 0, balance: 320, status: 'disputed' },
  { invoice: 'INV-24033', patient_id: 'p-1003', date: '2026-09-21', service: 'Specialist consult', amount: 410, insurance_paid: 328, balance: 82, status: 'open' },
  { invoice: 'INV-24041', patient_id: 'p-1004', date: '2026-10-01', service: 'Follow-up visit', amount: 150, insurance_paid: 120, balance: 30, status: 'open' },
  { invoice: 'INV-24050', patient_id: 'p-1005', date: '2026-10-05', service: 'Sports physical', amount: 95, insurance_paid: 0, balance: 95, status: 'open' },
];

export const DEMO_APPOINTMENTS: DemoAppointment[] = [
  { id: 'a-501', patient_id: 'p-1001', at: '2026-10-20T09:30:00', provider: 'Dr. Okafor', reason: 'Results review', status: 'booked' },
  { id: 'a-502', patient_id: 'p-1002', at: '2026-10-15T14:00:00', provider: 'Dr. Patel', reason: 'Knee pain follow-up', status: 'booked' },
  { id: 'a-503', patient_id: 'p-1003', at: '2026-09-21T11:00:00', provider: 'Dr. Okafor', reason: 'Consult', status: 'done' },
  { id: 'a-504', patient_id: 'p-1004', at: '2026-10-22T08:15:00', provider: 'Nurse Alvarez', reason: 'Blood pressure check', status: 'booked' },
];

export interface DemoData {
  findPatient(name: string, dob?: string): Promise<DemoPatient[]>;
  lookupInvoice(invoice: string, name?: string): Promise<(DemoInvoice & { patient: string }) | null>;
  listAppointments(patientName: string): Promise<(DemoAppointment & { patient: string })[]>;
  bookAppointment(patientName: string, at: string, reason: string, provider?: string): Promise<DemoAppointment | { error: string }>;
  applyRefund(invoice: string, amount: number, reason?: string): Promise<(DemoInvoice & { new_balance: number; refunded: number }) | null>;
  close(): Promise<void>;
  readonly kind: 'postgres' | 'memory';
}

const norm = (s: string) => s.trim().toLowerCase();
const matchName = (p: DemoPatient, name: string) => { const n = norm(name); return !!n && (norm(p.name) === n || norm(p.name).includes(n) || n.split(/\s+/).every((w) => norm(p.name).includes(w))); };

export class MemoryDemo implements DemoData {
  readonly kind = 'memory' as const;
  private patients = DEMO_PATIENTS.map((p) => ({ ...p }));
  private invoices = DEMO_INVOICES.map((i) => ({ ...i }));
  private appointments = DEMO_APPOINTMENTS.map((a) => ({ ...a }));
  async findPatient(name: string, dob?: string) {
    return this.patients.filter((p) => matchName(p, name) && (!dob || p.dob === dob.trim()));
  }
  async lookupInvoice(invoice: string, name?: string) {
    const inv = this.invoices.find((i) => norm(i.invoice) === norm(invoice) || norm(i.invoice) === norm('INV-' + invoice));
    if (!inv) return null;
    const patient = this.patients.find((p) => p.id === inv.patient_id)!;
    if (name && !matchName(patient, name)) return null;
    return { ...inv, patient: patient.name };
  }
  async listAppointments(patientName: string) {
    const ids = new Set(this.patients.filter((p) => matchName(p, patientName)).map((p) => p.id));
    return this.appointments.filter((a) => ids.has(a.patient_id)).map((a) => ({ ...a, patient: this.patients.find((p) => p.id === a.patient_id)!.name }));
  }
  async bookAppointment(patientName: string, at: string, reason: string, provider = 'Dr. Okafor') {
    const [p] = this.patients.filter((x) => matchName(x, patientName));
    if (!p) return { error: `no patient named "${patientName}"` };
    if (Number.isNaN(Date.parse(at))) return { error: `"${at}" is not a date and time` };
    const appt: DemoAppointment = { id: `a-${500 + this.appointments.length + 1}`, patient_id: p.id, at, provider, reason, status: 'booked' };
    this.appointments.push(appt);
    return appt;
  }
  async applyRefund(invoice: string, amount: number, reason?: string) {
    const inv = this.invoices.find((i) => norm(i.invoice) === norm(invoice) || norm(i.invoice) === norm('INV-' + invoice));
    if (!inv) return null;
    inv.balance = Math.max(0, inv.balance - amount);
    if (inv.balance === 0) inv.status = 'paid';
    void reason;
    return { ...inv, new_balance: inv.balance, refunded: amount };
  }
  async close() { /* nothing */ }
}

const SCHEMA = `
create table if not exists demo_patients (id text primary key, name text not null, dob date not null, phone text, insurance text, member_id text);
create table if not exists demo_invoices (invoice text primary key, patient_id text references demo_patients(id), date date, service text, amount numeric, insurance_paid numeric, balance numeric, status text);
create table if not exists demo_appointments (id text primary key, patient_id text references demo_patients(id), at timestamp, provider text, reason text, status text);
`;

export class PostgresDemo implements DemoData {
  readonly kind = 'postgres' as const;
  private pool: import('pg').Pool | null = null;
  constructor(private connectionString: string) {}
  private async db() {
    if (!this.pool) {
      const pg = await import('pg');
      this.pool = new pg.default.Pool({ connectionString: this.connectionString });
      this.pool.on('error', () => undefined); // a dropped idle connection is replaced on the next query instead of ending the process
    }
    return this.pool;
  }
  /** Create the tables and insert the rows when the tables are empty. Safe to run on every start. */
  async seed(): Promise<{ seeded: boolean }> {
    const db = await this.db();
    await db.query(SCHEMA);
    const { rows } = await db.query('select count(*)::int as n from demo_patients');
    if (rows[0].n > 0) return { seeded: false };
    for (const p of DEMO_PATIENTS) await db.query('insert into demo_patients values ($1,$2,$3,$4,$5,$6)', [p.id, p.name, p.dob, p.phone, p.insurance, p.member_id]);
    for (const i of DEMO_INVOICES) await db.query('insert into demo_invoices values ($1,$2,$3,$4,$5,$6,$7,$8)', [i.invoice, i.patient_id, i.date, i.service, i.amount, i.insurance_paid, i.balance, i.status]);
    for (const a of DEMO_APPOINTMENTS) await db.query('insert into demo_appointments values ($1,$2,$3,$4,$5,$6)', [a.id, a.patient_id, a.at, a.provider, a.reason, a.status]);
    return { seeded: true };
  }
  async findPatient(name: string, dob?: string) {
    const db = await this.db();
    const words = norm(name).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const conds = words.map((_, i) => `lower(name) like $${i + 1}`);
    const params: unknown[] = words.map((w) => `%${w}%`);
    if (dob) { conds.push(`dob = $${params.length + 1}`); params.push(dob.trim()); }
    const { rows } = await db.query(`select id, name, to_char(dob,'YYYY-MM-DD') as dob, phone, insurance, member_id from demo_patients where ${conds.join(' and ')} order by name`, params);
    return rows as DemoPatient[];
  }
  async lookupInvoice(invoice: string, name?: string) {
    const db = await this.db();
    const key = norm(invoice).startsWith('inv-') ? norm(invoice) : 'inv-' + norm(invoice);
    const { rows } = await db.query(`select i.invoice, i.patient_id, to_char(i.date,'YYYY-MM-DD') as date, i.service, i.amount::float as amount, i.insurance_paid::float as insurance_paid, i.balance::float as balance, i.status, p.name as patient from demo_invoices i join demo_patients p on p.id = i.patient_id where lower(i.invoice) = $1`, [key]);
    const inv = rows[0] as (DemoInvoice & { patient: string }) | undefined;
    if (!inv) return null;
    if (name && !matchName({ name: inv.patient } as DemoPatient, name)) return null;
    return inv;
  }
  async listAppointments(patientName: string) {
    const db = await this.db();
    const patients = await this.findPatient(patientName);
    if (!patients.length) return [];
    const { rows } = await db.query(`select a.id, a.patient_id, to_char(a.at,'YYYY-MM-DD"T"HH24:MI:SS') as at, a.provider, a.reason, a.status, p.name as patient from demo_appointments a join demo_patients p on p.id = a.patient_id where a.patient_id = any($1) order by a.at`, [patients.map((p) => p.id)]);
    return rows as (DemoAppointment & { patient: string })[];
  }
  async bookAppointment(patientName: string, at: string, reason: string, provider = 'Dr. Okafor') {
    const [p] = await this.findPatient(patientName);
    if (!p) return { error: `no patient named "${patientName}"` };
    if (Number.isNaN(Date.parse(at))) return { error: `"${at}" is not a date and time` };
    const db = await this.db();
    const id = `a-${Date.now().toString(36)}`;
    await db.query('insert into demo_appointments values ($1,$2,$3,$4,$5,$6)', [id, p.id, at, provider, reason, 'booked']);
    return { id, patient_id: p.id, at, provider, reason, status: 'booked' as const };
  }
  async applyRefund(invoice: string, amount: number, reason?: string) {
    const db = await this.db();
    const key = norm(invoice).startsWith('inv-') ? norm(invoice) : 'inv-' + norm(invoice);
    const { rows } = await db.query(`update demo_invoices set balance = greatest(balance - $2, 0), status = case when greatest(balance - $2, 0) = 0 then 'paid' else status end where lower(invoice) = $1 returning invoice, patient_id, to_char(date,'YYYY-MM-DD') as date, service, amount::float as amount, insurance_paid::float as insurance_paid, balance::float as balance, status, balance::float as new_balance, $2::float as refunded`, [key, amount]);
    void reason;
    return (rows[0] as (DemoInvoice & { new_balance: number; refunded: number }) | undefined) ?? null;
  }
  async close() { await this.pool?.end(); this.pool = null; }
}

export async function openDemoData(connectionString: string | undefined, log: (m: string) => void = () => undefined): Promise<DemoData> {
  if (connectionString) {
    const pg = new PostgresDemo(connectionString);
    try {
      const r = await pg.seed();
      log(r.seeded ? 'demo: seeded patients, invoices and appointments into Postgres' : 'demo: Postgres tables already present');
      return pg;
    } catch (e) {
      log(`demo: Postgres unavailable (${(e as Error).message}); using in-memory data`);
      await pg.close().catch(() => undefined);
    }
  }
  return new MemoryDemo();
}
