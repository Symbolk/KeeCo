import { useContext } from 'react';
import { AuthContext } from '../auth/AuthContext';

/** Availability only; operations still require live backend authorization. */
export function useHostFeature(feature: string): boolean {
  const auth = useContext(AuthContext);
  return !auth?.user?.unavailableFeatures?.includes(feature);
}
