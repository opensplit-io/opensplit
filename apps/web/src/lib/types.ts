/** Shapes of the API responses (see apps/api/src/routes). Amounts are integer minor units. */

export type Amounts = { currency: string; amount: number }[];

export type PaymentHandles = Partial<Record<'venmo' | 'paypal' | 'cashapp' | 'revolut' | 'upi' | 'monzo', string>>;

export interface User {
  id: string;
  name: string;
  email: string | null;
  avatarKey: string | null;
  isPlaceholder: boolean;
  paymentHandles: PaymentHandles;
}

export interface Me {
  id: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  avatarKey: string | null;
  defaultCurrency: string;
  timeZone: string;
  locale: string;
  emailRecoveryDisabled: boolean;
  paymentHandles: PaymentHandles;
}

export interface Transfer {
  from: string;
  to: string;
  currency: string;
  amount: number;
}

export type GroupType = 'home' | 'trip' | 'couple' | 'other';

export interface GroupSummary {
  id: string;
  name: string;
  type: GroupType;
  simplifyDebts: boolean;
  coverKey: string | null;
  defaultCurrency: string | null;
  version: number;
  updatedAt: number;
  balance: Amounts;
}

export type Member = User & { balance: Amounts };

/** A group's default split for new expenses. People not in `values` get the neutral value. */
export interface DefaultSplit {
  kind: 'equal' | 'percent' | 'shares';
  /** userId -> percent or shares (decimal strings). For equal: "0" leaves someone out. */
  values: Record<string, string>;
}

export interface Group {
  id: string;
  name: string;
  type: GroupType;
  simplifyDebts: boolean;
  whiteboard: string | null;
  coverKey: string | null;
  defaultCurrency: string | null;
  defaultSplit: DefaultSplit | null;
  createdBy: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  members: Member[];
  formerMembers: Member[];
  debts: Transfer[];
}

export interface Share {
  userId: string;
  paid: number;
  owed: number;
  net: number;
}

export interface Expense {
  id: string;
  groupId: string | null;
  description: string;
  currency: string;
  total: number;
  date: string;
  category: string;
  notes: string | null;
  isPayment: boolean;
  splitKind: 'equal' | 'exact' | 'percent' | 'shares' | 'adjustment' | 'reimbursement' | 'itemized' | 'payment';
  input: unknown;
  repeat: 'once' | 'weekly' | 'fortnightly' | 'monthly' | 'yearly';
  receiptKey: string | null;
  createdBy: string;
  updatedBy: string | null;
  version: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  shares: Share[];
  items: { name: string; amount: number; claims: { user: string; weight?: string }[] }[];
}

export interface PaymentInput {
  kind: 'payment';
  from: string;
  to: string;
  amount: string;
  currency: string;
}

export interface Friend extends User {
  isFriend: boolean;
  balance: Amounts;
  groups: { groupId: string | null; currency: string; amount: number }[];
}

export interface Balances {
  totals: { currency: string; owe: number; owed: number; net: number }[];
  /** All currencies in the user's default, at the latest rates (only when there are several). */
  converted: { currency: string; owe: number; owed: number; net: number; rateDate: string } | null;
  friends: { user: User; balance: Amounts }[];
  groups: { groupId: string; balance: Amounts }[];
}

export interface ActivityItem {
  id: string;
  kind: string;
  groupId: string | null;
  subjectId: string | null;
  actor: User | null;
  // Activity payloads differ by kind; activityText() reads them.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  createdAt: number;
  read: boolean;
}

export interface Comment {
  id: string;
  body: string;
  createdAt: number;
  user: User | null;
}

export interface HistoryEntry {
  version: number;
  action: 'updated' | 'deleted' | 'restored';
  changedBy: User | null;
  createdAt: number;
  before: Expense;
}

export interface Providers {
  passkey: boolean;
  google: boolean;
  apple: boolean;
  demo: boolean;
  origin: string;
}
