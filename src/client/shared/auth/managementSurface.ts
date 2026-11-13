import { useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useContext } from 'react';
import { AuthContext } from '@keeco/shared/auth/AuthContext';

/** Backend capabilities select management entry. UI container and screen size
 * do not confer or remove authority; resource authorization still runs on the server. */
export function hasManagementSurface(
  user:
    | { kind?: string; productSurface?: 'application' | 'web'; managementAvailable?: boolean }
    | null
    | undefined
): boolean {
  return user?.managementAvailable ?? user?.productSurface === 'web';
}

export function useManagementSurface(): boolean {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  return hasManagementSurface(auth?.user);
}
