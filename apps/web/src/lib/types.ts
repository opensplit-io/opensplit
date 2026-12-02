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
  /** On the operator's ADMIN_EMAILS list: shows the admin panel. The admin API checks again. */
  isAdmin?: boolean;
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

export interface ReceiptExtra {
  kind: 'tax' | 'tip' | 'service' | 'discount' | 'other';
  amount?: string;
  percent?: string;
}

export interface Receipt {
  id: string;
  groupId: string | null;
  expenseId: string | null;
  createdBy: string;
  status: 'draft' | 'reading' | 'claiming' | 'saved' | 'failed';
  hasImage: boolean;
  currency: string;
  merchant: string | null;
  receiptDate: string | null;
  printedTotal: number | null;
  reconciled: boolean | null;
  version: number;
  people: User[];
  items: { id: string; name: string; amount: number; quantity: number; claims: { userId: string; weight: string }[] }[];
  extras: ReceiptExtra[];
  subtotal: number;
  extrasTotal: number;
  grandTotal: number;
  unclaimed: number;
  /** True when every item is claimed and the shares are final. */
  exact: boolean;
  shares: { userId: string; items: number; total: number }[];
}

/** The one thing OpenSplit sells: a one-time pack of receipt credits. */
export interface Pack {
  credits: number;
  /** Display price, e.g. "$20". The stores show their own local price. */
  price: string;
}

export interface AiStatus {
  /** Receipts left: one credit reads one receipt (rescans and "assign in words" on it are free). */
  credits: number;
  pack: Pack;
  spentMicros: number;
  keys: { provider: 'anthropic' | 'openai'; hint: string; model: string | null; createdAt: number }[];
  availability: { available: boolean; reason: string | null; via: 'own' | 'server' | 'operator' | 'shared' | null };
  /** In a group: whether I let the other members use my credits here (off unless turned on). */
  sharing?: boolean | null;
}

export interface Billing {
  credits: number;
  pack: Pack;
  /** Purchases, refunds and the welcome credits, newest first. */
  history: { delta: number; reason: 'welcome' | 'purchase' | 'refund' | 'grant'; source: 'app_store' | 'play' | 'stripe' | 'manual' | null; createdAt: number }[];
  appAccountToken: string;
  products: { apple: string; play: string };
  stripe: { available: boolean };
  play: { available: boolean };
}

/** One customer in the admin panel. Credits are receipts; money is US cents or millionths of a dollar. */
export interface AdminCustomer {
  id: string;
  name: string;
  email: string | null;
  createdAt: number;
  /** Packs bought, and packs refunded. */
  topUps: number;
  refunds: number;
  /** (topUps - refunds) x the $20 list price, in cents. */
  paidCents: number;
  topUpCredits: number;
  /** Free packs from the admin panel, and all free credits (packs and dev grants). */
  freePacks: number;
  freeCredits: number;
  /** Receipts charged to this person's credits. */
  creditsUsed: number;
  aiCalls: number;
  /** What the operator's AI calls charged to this person cost, in millionths of a dollar. */
  aiCostMicros: number;
  balance: number;
  lastTopUpAt: number | null;
}

export interface AdminCustomers {
  customers: AdminCustomer[];
  totals: { customers: number; paying: number; paidCents: number; aiCostMicros: number; creditsUsed: number; outstandingCredits: number };
  pack: Pack;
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
