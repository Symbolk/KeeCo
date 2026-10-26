import { newEntityId } from '@keeco/ids';
import { cloudCredentialWorld } from './cloud-credentials.js';

/** Original account registration in a fully migrated, disposable cloud schema. */
export async function pgResourceHost() {
  const world = await cloudCredentialWorld();
  try {
    const response = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'handoff@example.test', password: 'Isolated-handoff-password-123' }
    });
    if (response.statusCode !== 201) throw new Error(response.body);
    const account = (
      await world.pool.query(
        'SELECT a.id account_id,u.id user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1',
        [response.json().accountId]
      )
    ).rows[0]!;
    const owner = {
      tenantId: String(account.tenant_id),
      userId: String(account.user_id),
      accountId: String(account.account_id),
      pairingId: newEntityId(),
      grantId: newEntityId()
    };
    const nodeId = (await world.app.inject('/api/v1/connection-instance')).json()
      .instanceId as string;
    return {
      ...world,
      owner,
      nodeId,
      principal: { user: { id: owner.userId, tenantId: owner.tenantId } }
    };
  } catch (error) {
    await world.close();
    throw error;
  }
}
