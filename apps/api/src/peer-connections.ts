import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MaterialError } from '@keeco/artifacts';
import { PeerTrustError } from '@keeco/identity';
import type { PeerConnectionsService } from '@keeco/connections';

/** Local management only. Never mount these handlers on the LAN TLS server. */
export function registerPeerConnectionRoutes(
  app: FastifyInstance,
  deps: {
    actor(request: FastifyRequest): { ownerId?: string } | null;
    token(request: FastifyRequest): string;
    service(): PeerConnectionsService | undefined;
    vaultAvailable(): boolean;
  }
) {
  for (const action of [
    'status',
    'renew-certificate',
    'remote-services',
    'remote-invite',
    'remote-join',
    'remote-configure',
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
    'check-connection',
    'nearby-verify',
    'files-projects',
    'files-local-list'
  ]) {
    app.post(
      `/api/v1/connectors/devices/lan/${action}`,
      {
        bodyLimit: action === 'sessions-request' ? 393216 : 20000,
        onRequest: async (request, reply) => {
          if (!deps.actor(request)?.ownerId) return reply.code(401).send();
          if (request.headers.origin !== `${request.protocol}://${request.host}`)
            return reply.code(403).send();
        }
      },
      async (request, reply) => {
        if (
          action === 'sessions-request' &&
          !/^\/api\/v1\/sessions\/[a-f0-9-]{36}\/attachments\/[a-z]+$/.test(
            String((request.body as { path?: unknown })?.path ?? '')
          ) &&
          Buffer.byteLength(JSON.stringify(request.body ?? {})) > 20000
        )
          return reply
            .code(413)
            .send({ error: { code: 'peer_request_too_large', message: '请求过大' } });
        if (!deps.actor(request)?.ownerId) return reply.code(401).send();
        if (request.headers.origin !== `${request.protocol}://${request.host}`)
          return reply.code(403).send();
        reply.header('cache-control', 'no-store');
        const service = deps.service();
        if (!service) {
          const failure = deps.vaultAvailable()
            ? {
                code: 'plugin_unavailable',
                message: '设备连接插件暂不可用，请在插件中心查看状态。'
              }
            : { code: 'peer_vault_unavailable', message: '本机密钥库不可用' };
          if (action === 'status')
            return {
              available: false,
              listener: 'off',
              error: failure.code,
              endpoint: null,
              device: null,
              settings: null,
              pairs: []
            };
          return reply.code(503).send({ error: failure });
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
    peer_certificate_busy: '设备连接正在处理其他操作，请稍后重新签发。',
    peer_certificate_changed: '设备证书已变化，请刷新后核对。',
    peer_certificate_invalid: '设备证书无效或已到期，请在设备设置中重新签发并重新配对。',
    peer_local_auth_required: '请重新打开本机应用',
    peer_transfer_busy: '已有两个传输正在进行，请稍后重试',
    peer_rate_limited: '操作过于频繁，请稍后重试',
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
    peer_tls_connection_failed: '暂时连不上这台设备，请确认对方已打开 KeeCo 后重试',
    peer_audit_unavailable: '连接记录暂时无法保存，请检查本机存储',
    peer_result_unknown: '连接中断，操作结果待确认。请重新查看当前任务或文件状态，勿重复提交',
    peer_ice_candidate_denied: '对方提供了不允许访问的网络地址，连接已停止',
    peer_ice_server_invalid: '连接服务的直连配置不可用，请联系服务管理员',
    peer_ice_negotiation_expired: '连接设置已改变，请重新连接',
    peer_webrtc_not_approved: '尚未允许直连，请在两台设备的连接方式中设置',
    peer_relay_reconnecting: '连接服务正在恢复，请稍后重试',
    peer_tls_identity_failed: '无法确认对方身份，连接已停止。请重新核对设备',
    peer_remote_upgrade_required: '连接服务需要升级后才能连接不同网络的设备',
    peer_remote_service_required: '请先连接一个双方都能使用的服务',
    peer_remote_service_mismatch: '两台设备需要选择同一个连接服务',
    peer_relay_unavailable: '连接服务暂不可用，请稍后重试',
    peer_invitation_invalid: '连接码无法识别，请重新复制完整内容',
    peer_certificate_mismatch: '设备身份与连接码不一致，连接已停止',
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
