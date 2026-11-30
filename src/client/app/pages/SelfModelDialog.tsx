import { ProviderModelDialog } from '@keeco/components/advanced/ProviderModelDialog';
import { selfMaasProvidersApi } from '@keeco/shared/api';
import { useCreateSelfMaasModel, useUpdateSelfMaasModel } from '@keeco/shared/hooks';
import type { ComponentProps } from 'react';

type Props = Omit<
  ComponentProps<typeof ProviderModelDialog>,
  'scope' | 'discover' | 'create' | 'update'
>;

export function SelfModelDialog(props: Props) {
  const create = useCreateSelfMaasModel();
  const update = useUpdateSelfMaasModel();
  return (
    <ProviderModelDialog
      {...props}
      scope="personal"
      discover={selfMaasProvidersApi.discoverModels}
      create={create}
      update={update}
    />
  );
}
