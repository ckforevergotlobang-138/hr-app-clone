export type Role = 'owner' | 'admin' | 'employee';
export type Company = { id: string; name: string; uen: string | null; address: string | null; cpf_submission_no: string | null; payday: number; hours_per_day: number; default_work_days: number[] };
export type Employee = {
  id: string; company_id: string; user_id: string | null; employee_no: string; full_name: string; email: string; phone: string | null;
  job_title: string | null; department_id: string | null; manager_id: string | null; employment_type: string; join_date: string;
  last_day: string | null; work_days: number[];
};
export type PrivateInfo = {
  employee_id: string; birth_date: string | null; residency: 'citizen' | 'pr' | 'foreigner'; pr_start_date: string | null; nric_fin: string | null;
  work_pass_type: string | null; pass_expiry: string | null; bank_name: string | null; bank_account: string | null; shg_fund: string; foreign_levy_monthly: number;
};
export type Basis = 'monthly' | 'daily' | 'hourly';
export type Salary = { id: string; effective_from: string; basis: Basis; rate: number; note: string | null };
export type PayItem = { id: string; kind: 'earning' | 'deduction'; label: string; amount: number; cpf_payable: boolean; prorate: boolean; effective_from: string; effective_to: string | null };
export type LeaveType = { id: string; name: string; rule: string; paid: boolean; day_count: string; days_per_year: number; yearly_increment: number; max_days: number | null; min_service_months: number; requires_document: boolean; active: boolean; sort_order: number };
export type Balance = { leave_type_id: string; name: string; rule: string; paid: boolean; requires_document: boolean; entitled: number | null; taken: number; pending: number; remaining: number | null };
export type LeaveRequest = {
  id: string; employee_id: string; leave_type_id: string; start_date: string; end_date: string; half_day: 'none' | 'am' | 'pm'; days: number;
  reason: string | null; document_path: string | null; status: string; decision_note: string | null; created_at: string;
};
export type ClaimType = { id: string; name: string; monthly_limit: number | null; requires_receipt: boolean; active: boolean };
export type Claim = {
  id: string; employee_id: string; claim_type_id: string; expense_date: string; amount: number; gst_amount: number | null; merchant: string | null;
  description: string | null; receipt_path: string | null; status: string; decision_note: string | null; created_at: string;
};
export type Run = { id: string; period: string; payment_date: string; status: 'draft' | 'finalised' | 'paid'; paid_at: string | null };
export type Entry = {
  id: string; run_id: string; employee_id: string; units_worked: number; ot_hours: number; basis: Basis | null; rate: number | null; ot_rate: number | null;
  gross_pay: number; ordinary_wages: number; additional_wages: number; cpf_employee: number; cpf_employer: number; sdl: number; foreign_levy: number;
  shg_fund: string; shg_amount: number; other_deductions: number; reimbursements: number; net_pay: number; warnings: string[];
};
export type Line = { id: string; entry_id: string; kind: 'earning' | 'deduction' | 'reimbursement'; wage_class: string; label: string; amount: number; is_manual: boolean; sort_order: number };
export type Away = { employee_id: string; full_name: string; start_date: string; end_date: string; half_day: string };
