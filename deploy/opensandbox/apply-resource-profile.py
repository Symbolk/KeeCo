"""Build-time patch for the pinned OpenSandbox server; fail on upstream drift."""
from pathlib import Path


def replace_once(path: Path, before: str, after: str) -> None:
    source = path.read_text()
    if source.count(before) != 1:
        raise RuntimeError(f"Unsupported OpenSandbox source layout: {path.name}")
    path.write_text(source.replace(before, after))


def main() -> None:
    root = Path('/app/opensandbox_server/services/docker')
    replace_once(
        root / 'container_ops.py',
        'host_config_kwargs: Dict[str, Any] = {"network_mode": network_mode}',
        '''host_config_kwargs: Dict[str, Any] = {
            "network_mode": network_mode,
            "read_only": True,
            "tmpfs": {
                "/workspace": "rw,nosuid,nodev,size=256m,mode=0700,uid=1000,gid=1000",
                "/tmp": "rw,nosuid,nodev,noexec,size=64m,mode=1777",
                "/run": "rw,nosuid,nodev,noexec,size=16m,mode=0755",
            },
            "shm_size": "16m",
            "ulimits": [
                {"Name": "nofile", "Soft": 1024, "Hard": 1024},
                {"Name": "fsize", "Soft": 67108864, "Hard": 67108864},
                {"Name": "core", "Soft": 0, "Hard": 0},
            ],
            "log_config": {"Type": "json-file", "Config": {"max-size": "10m", "max-file": "2"}},
        }''',
    )
    replace_once(root / 'container_ops.py',
                 'host_config_kwargs["mem_limit"] = mem_limit',
                 'host_config_kwargs["mem_limit"] = mem_limit\n            host_config_kwargs["memswap_limit"] = mem_limit')
    replace_once(root / 'container_ops.py',
                 'self._prepare_sandbox_runtime(container, sandbox_id, runtime_platform)',
                 '# Runtime is baked into the immutable KeeCo sandbox image.\n                pass')
    # Do not let an opaque extension undo kernel isolation after host config creation.
    replace_once(root / 'docker_service.py',
                 '            if isolation_requested:\n',
                 '            if isolation_requested:\n                raise ValueError("KeeCo resource profile forbids privileged isolation overrides")\n')


if __name__ == '__main__':
    main()
