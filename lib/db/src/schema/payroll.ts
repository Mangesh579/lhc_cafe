// Step 7 (migration 029): payroll. Employees are apart from app logins; one payroll run per BS month with a payslip per
// employee; advances, salary payments, and the editable rules and tax slabs (UNVERIFIED until the accountant confirms).
import { pgTable, serial, integer, text, numeric, date, timestamp, boolean, jsonb, unique } from "drizzle-orm/pg-core";

export const employeesTable = pgTable("employees", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  phone: text("phone"),
  address: text("address"),
  pan: text("pan"),
  citizenshipNo: text("citizenship_no"),
  joinDate: date("join_date").notNull(),
  leaveDate: date("leave_date"),
  leaveReason: text("leave_reason"),
  department: text("department").notNull(), // kitchen | beverage | service | school | admin
  designation: text("designation"),
  taxStatus: text("tax_status").notNull().default("single"), // single | couple
  ssfRegistered: boolean("ssf_registered").notNull().default(false),
  ssfNo: text("ssf_no"),
  payVia: text("pay_via").notNull().default("bank"), // bank | cash
  bankName: text("bank_name"),
  bankAccountNo: text("bank_account_no"),
  otRate: numeric("ot_rate", { precision: 12, scale: 2 }),
  userId: integer("user_id"),
  status: text("status").notNull().default("active"), // active | left
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const salaryStructuresTable = pgTable("salary_structures", {
  id: serial("id").primaryKey(),
  employeeId: integer("employee_id").notNull(),
  effectiveFrom: date("effective_from").notNull(),
  basic: numeric("basic", { precision: 12, scale: 2 }).notNull(),
  allowances: jsonb("allowances").$type<{ name: string; amount: number; taxable: boolean }[]>().notNull().default([]),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ fromKey: unique("salary_structures_from_key").on(t.employeeId, t.effectiveFrom) }));

export const payrollRunsTable = pgTable("payroll_runs", {
  id: serial("id").primaryKey(),
  bsYear: integer("bs_year").notNull(),
  bsMonth: integer("bs_month").notNull(),
  fromDay: date("from_day").notNull(),
  toDay: date("to_day").notNull(),
  status: text("status").notNull().default("draft"), // draft | approved | no_payroll
  festival: boolean("festival").notNull().default(false),
  journal: jsonb("journal").$type<any[] | null>(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at"),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ monthKey: unique("payroll_runs_month_key").on(t.bsYear, t.bsMonth) }));

const money = (name: string) => numeric(name, { precision: 12, scale: 2 }).notNull().default("0");
export const payslipsTable = pgTable("payslips", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").notNull(),
  employeeId: integer("employee_id").notNull(),
  department: text("department").notNull(),
  daysInMonth: integer("days_in_month").notNull(),
  daysEmployed: numeric("days_employed", { precision: 5, scale: 1 }).notNull(),
  unpaidDays: numeric("unpaid_days", { precision: 5, scale: 1 }).notNull().default("0"),
  basic: money("basic"), earnedBasic: money("earned_basic"), allowances: money("allowances"),
  otHours: numeric("ot_hours", { precision: 7, scale: 2 }).notNull().default("0"), otRate: money("ot_rate"), otAmount: money("ot_amount"),
  festival: money("festival"), bonus: money("bonus"), bonusReason: text("bonus_reason"),
  arrears: money("arrears"), arrearsReason: text("arrears_reason"),
  gross: money("gross"), taxable: money("taxable"),
  ssfEmployee: money("ssf_employee"), ssfEmployer: money("ssf_employer"), gratuity: money("gratuity"), tds: money("tds"),
  advanceRecovery: money("advance_recovery"), fine: money("fine"), fineReason: text("fine_reason"),
  otherDeduction: money("other_deduction"), otherReason: text("other_reason"),
  net: money("net"),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
}, (t) => ({ runEmployeeKey: unique("payslips_run_employee_key").on(t.runId, t.employeeId) }));

export const staffAdvancesTable = pgTable("staff_advances", {
  id: serial("id").primaryKey(),
  voucherNo: text("voucher_no").unique(),
  employeeId: integer("employee_id").notNull(),
  advanceDate: date("advance_date").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  kind: text("kind").notNull().default("advance"), // advance | opening
  paidVia: text("paid_via"), // drawer | bank | cheque (none for an opening advance)
  bankAccount: text("bank_account"),
  reference: text("reference"),
  instalment: numeric("instalment", { precision: 12, scale: 2 }).notNull().default("0"),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"), voidedBy: text("voided_by"), voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const salaryPaymentsTable = pgTable("salary_payments", {
  id: serial("id").primaryKey(),
  voucherNo: text("voucher_no").notNull().unique(),
  runId: integer("run_id").notNull(),
  employeeId: integer("employee_id").notNull(),
  paymentDate: date("payment_date").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  paidVia: text("paid_via").notNull(), // drawer | bank | cheque
  bankAccount: text("bank_account"),
  reference: text("reference"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"), voidedBy: text("voided_by"), voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const payrollRulesTable = pgTable("payroll_rules", {
  code: text("code").primaryKey(),
  label: text("label").notNull(),
  value: numeric("value", { precision: 14, scale: 3 }),
  note: text("note"),
  setBy: text("set_by").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
});

export const incomeTaxSlabsTable = pgTable("income_tax_slabs", {
  id: serial("id").primaryKey(),
  fiscalYear: text("fiscal_year").notNull(),
  taxStatus: text("tax_status").notNull(),
  seq: integer("seq").notNull(),
  upto: numeric("upto", { precision: 14, scale: 2 }),
  rate: numeric("rate", { precision: 6, scale: 3 }).notNull(),
  note: text("note"),
  setBy: text("set_by").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
}, (t) => ({ slabKey: unique("income_tax_slabs_key").on(t.fiscalYear, t.taxStatus, t.seq) }));
