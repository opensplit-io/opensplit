import { createContext, useContext } from 'react';
import type { Me } from '../lib/types';

/** What the add-expense and settle-up dialogs should start with. */
export interface ExpenseDraft {
  groupId?: string | null;
  friendId?: string;
  /** Quick add / Cmd-K text, parsed into the form. */
  text?: string;
  /** Edit an existing expense. */
  expenseId?: string;
}

export interface SettleDraft {
  groupId?: string | null;
  friendId?: string;
}

export interface AppActions {
  me: Me;
  addExpense: (draft?: ExpenseDraft) => void;
  openExpense: (id: string) => void;
  settleUp: (draft?: SettleDraft) => void;
  openCommand: () => void;
}

export const AppContext = createContext<AppActions | null>(null);

export function useApp(): AppActions {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp outside AppLayout');
  return value;
}
