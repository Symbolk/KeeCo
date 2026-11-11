import { createContext, useContext } from 'react';
import { type AuthChallengeReason } from '@keeco/shared/api/session';

export interface AuthChallengeValue {
  loginOpen: boolean;
  requestLogin: (reason?: AuthChallengeReason | 'manual') => void;
  closeLogin: () => void;
}

export const AuthChallengeContext = createContext<AuthChallengeValue | null>(null);

const inactiveAuthChallenge: AuthChallengeValue = {
  loginOpen: false,
  requestLogin: () => undefined,
  closeLogin: () => undefined
};

export function useAuthChallenge(): AuthChallengeValue {
  return useContext(AuthChallengeContext) ?? inactiveAuthChallenge;
}
