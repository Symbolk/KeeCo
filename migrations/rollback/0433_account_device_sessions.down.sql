CREATE OR REPLACE FUNCTION keeco_peer_session_allowed(binding JSONB) RETURNS BOOLEAN
LANGUAGE SQL STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM identity_peer_grants g
   JOIN identity_system_instances n ON n.id=g.resource_id AND n.slot='local'
   JOIN identity_accounts a ON a.id=g.account_id AND a.status='active' AND a.authentication_mode='account'
   JOIN identity_login_devices d ON d.id=g.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
   JOIN identity_pairing_invitations p ON p.id=g.pairing_id AND p.account_id=a.id
     AND p.consumed_device_id=d.id AND p.revoked_at IS NULL AND p.purpose='device-connect'
   JOIN identity_device_credential_generations c ON c.device_id=d.id AND c.retired_at IS NULL
     AND c.issued_via='pairing:'||p.id
   WHERE g.id=binding->>'grantId' AND g.pairing_id=binding->>'pairingId'
     AND g.resource_id=binding->>'instanceId' AND g.account_id=binding->>'accountId'
     AND g.device_id=binding->>'deviceId' AND to_jsonb(g.revision)=binding->'revision'
     AND to_jsonb(c.generation)=binding->'credentialGeneration'
     AND g.action='session.access' AND g.revoked_at IS NULL
     AND g.expires_at>GREATEST(now(),COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now()))
     AND (c.expires_at IS NULL OR c.expires_at>GREATEST(now(),COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now())))
     AND g.scope_json->'session'->'sessionIds' ? (binding->>'sessionId')
     AND g.scope_json->'session'->'actions' ? 'input.submit'
 )
$$;
