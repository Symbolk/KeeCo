import { useContext } from 'react';
import { speechModelPreferenceKey } from '../api/speechModelPreference';
import { AuthContext } from '../auth/AuthContext';
import { authSubjectId } from '../auth/subject';

export function useSpeechModelPreferenceKey(): string | undefined {
  const subject = authSubjectId(useContext(AuthContext)?.user);
  return subject ? speechModelPreferenceKey(subject) : undefined;
}
