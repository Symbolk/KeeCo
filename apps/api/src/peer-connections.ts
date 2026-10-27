import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MaterialError } from '@keeco/artifacts';
import { PeerTrustError } from '@keeco/identity';
import type { PeerConnectionsService } from '@keeco/connections';

/** Local management only. Never mount these handlers on the LAN TLS server. */
export function registerPeerConnectionRoutes(
  app: FastifyInstance,
  deps: {
    actor(request: FastifyRequest): { accountId?: string } | null;
    token(request: FastifyRequest): string;
    service(): PeerConnectionsService | undefined;
  }
) {
  for (const action of [
    'status',
    'sessions-list',
    'sessions-request',
    'relay',
    'webrtc',
    'sync-resources',
    'configure',
    'prepare',
    'invite',
    'cancel-invite',
    'preview',
    'join',
    'sync',
    'decide',
    'revoke',
    'grant',
    'revoke-grant',
    'inspect',
    'files-projects',
    'files-local-list'
  ]) {
    app.post(
      `/api/v1/connectors/devices/lan/${action}`,
      { bodyLimit: 20000 },
      async (request, reply) => {
        if (!deps.actor(request)?.accountId) return reply.code(401).send();
        if (request.headers.origin !== `${request.protocol}://${request.host}`)
          return reply.code(403).send();
        reply.header('cache-control', 'no-store');
        const service = deps.service();
        if (!service) {
          if (action === 'status')
            return {
              available: false,
              listener: 'off',
              error: 'peer_vault_unavailable',
              endpoint: null,
              device: null,
              settings: null,
              pairs: []
            };
          return reply
            .code(503)
            .send({ error: { code: 'peer_vault_unavailable', message: '本机密钥库不可用' } });
        }
        try {
          return await service.command(deps.token(request), action, request.body ?? {});
        } catch (error) {
          const failure =
            error instanceof PeerTrustError
              ? error
              : error instanceof MaterialError
                ? new PeerTrustError(error.code, error.status)
                : new PeerTrustError('peer_service_unavailable', 503);
          return reply
            .code(failure.statusCode)
            .send({ error: { code: failure.code, message: peerErrorMessage(failure.code) } });
        }
      }
    );
  }
}

function peerErrorMessage(code: string): string {
  const messages: Record<string, string> = {
    peer_local_auth_required: '请重新打开本机应用',
    peer_transfer_busy: '已有两个传输正在进行，请稍后重试',
    peer_transfer_conflict: '源文件版本不一致，请重新选择文件',
    peer_files_unavailable: '此设备不支持本地文件',
    peer_capability_unavailable: '对方不支持文件传输',
    material_not_permitted: '传输已取消、过期或无权访问',
    material_digest_mismatch: '文件校验失败',
    material_conflict: '传输状态冲突',
    material_too_large: '传输空间不足或文件超过 32 MiB',
    material_invalid: '传输参数无效',
    peer_network_unavailable: '请连接 Wi-Fi 后重试',
    peer_same_network_required: '请让两台设备连接同一个 Wi-Fi 后重试',
    peer_interface_unavailable: '网络已变化，请重试',
    peer_listener_required: '请先开启局域网连接',
    peer_listener_unavailable: '监听端口不可用',
    peer_tls_connection_failed: '安全连接失败，请核对地址和设备证书',
    peer_certificate_invalid: '设备证书无效或已过期',
    peer_certificate_mismatch: '设备身份不匹配',
    peer_invitation_unavailable: '配对邀请无效或已使用',
    peer_invitation_expired: '配对邀请已过期',
    peer_grant_unavailable: '对方未授权或授权已到期',
    peer_not_authorized: '设备未配对或已撤销',
    peer_grant_exists: '已有授权，请先撤销再调整',
    peer_pair_not_pending: '配对申请已处理或过期',
    peer_endpoint_outside_interface: '设备不在所选局域网',
    peer_request_invalid: '输入无效',
    peer_resource_denied: '此操作未获授权',
    peer_endpoint_unavailable: '对端地址不可用',
    peer_pair_conflict: '配对信息冲突',
    peer_local_confirmation_required: '请在本机确认配对'
  };
  return messages[code] ?? '设备连接暂不可用';
}
