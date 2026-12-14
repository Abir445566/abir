export interface Party {
  id: string;
  party_name: string;
  contact_person: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  is_active: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface PartyBalance extends Party {
  opening_balance: number;
  total_received: number;
  total_replacement_paid: number;
  closing_balance: number;
  products_count: number;
  last_transaction_date: string | null;
  transaction_count: number;
}

export interface Product {
  id: string;
  product_name: string;
  category: string | null;
  description: string | null;
  is_active: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductUsage extends Product {
  parties_count: number;
  transactions_count: number;
  total_received: number;
  total_replacement_paid: number;
  net_quantity: number;
  last_used_date: string | null;
}

export interface TransactionItem {
  id: string;
  transaction_id: string;
  product_id: string;
  product_name: string;
  received_quantity: number;
  replacement_paid_quantity: number;
  reference_number: string | null;
  notes: string | null;
}

export interface TransactionRow {
  id: string;
  party_id: string;
  party_name: string;
  transaction_date: string;
  reference_number: string | null;
  notes: string | null;
  source: 'manual' | 'excel_import';
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items: TransactionItem[];
}

export interface LedgerRow {
  row_type: 'transaction' | 'opening';
  line_id: string;
  transaction_id: string | null;
  entry_date: string;
  product_id: string;
  product_name: string;
  opening_quantity: number;
  previous_balance: number;
  received_quantity: number;
  replacement_paid_quantity: number;
  closing_balance: number;
  reference_number: string | null;
  notes: string | null;
  created_at: string;
}

export interface ProductSummaryRow {
  product_id: string;
  product_name: string;
  category: string | null;
  opening_balance: number;
  total_received: number;
  total_replacement_paid: number;
  current_balance: number;
  last_transaction_date: string | null;
  transaction_count: number;
}

export interface DashboardData {
  kpis: {
    total_received: number;
    total_replacement_paid: number;
    total_outstanding: number;
    total_parties: number;
    active_parties: number;
    total_products: number;
    total_transactions: number;
  };
  donut: { name: string; value: number }[];
  monthly: { month: string; received: number; paid: number; transactions: number; lines: number }[];
  party_outstanding: { party_id: string; party_name: string; balance: number }[];
  product_outstanding: { product_id: string; product_name: string; category: string | null; balance: number }[];
  top_parties: { party_id: string; party_name: string; balance: number }[];
  monthly_activity: { month: string; transactions: number; lines: number }[];
}

export interface ReportLine {
  line_id: string;
  transaction_id: string;
  transaction_date: string;
  party_id: string;
  party_name: string;
  product_id: string;
  product_name: string;
  category: string | null;
  received_quantity: number;
  replacement_paid_quantity: number;
  reference_number: string | null;
  notes: string | null;
}

export interface AuditLogRow {
  id: string;
  user_id: string | null;
  user_email: string | null;
  action: 'create' | 'update' | 'delete';
  entity_type: string;
  entity_id: string | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: string;
}

export interface OpeningBalance {
  id: string;
  party_id: string;
  product_id: string;
  opening_date: string;
  opening_quantity: number;
  notes: string | null;
  created_at: string;
}

export interface ImportBatch {
  id: string;
  file_name: string | null;
  file_path: string | null;
  sheet_name: string | null;
  party_id: string | null;
  imported_by: string | null;
  summary: Record<string, unknown>;
  created_at: string;
}
