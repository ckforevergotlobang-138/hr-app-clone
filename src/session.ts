import { createContext, useContext } from 'react';
import type { Company, Employee, Role } from './types';

export type Session = {
  company: Company; companies: Company[]; role: Role; isAdmin: boolean; isOwner: boolean;
  me: Employee | null; people: Employee[]; isManager: boolean;
  person: (id: string | null) => Employee | undefined;
  reload: () => Promise<void>; switchCompany: (id: string) => void;
};
export const SessionContext = createContext<Session | null>(null);
export const useSession = () => useContext(SessionContext)!;
