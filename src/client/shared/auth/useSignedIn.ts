import { useAuth } from '@keeco/shared/auth';

export function useSignedIn(): boolean {
  return useAuth().status === 'authenticated';
}
