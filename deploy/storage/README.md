# Persistent test volumes

`provision-test-quotas.sh` creates separate preallocated ext4 filesystems for the
remote test API's existing artifact (4 GiB), project workspace (4 GiB), and plugin
configuration (256 MiB) directories. Their inode limits are 262144/262144/16384.
The script refuses active consumers, verifies a checksum copy, and retains each
original directory beside the new mount. It does not delete the recovery copies.
This caps arbitrary file writers, including container bind mounts; it is a shared
volume limit, not an individual project's logical quota.

Run with host storage administrator authority, only while the test API is stopped.
These exact host paths intentionally do not accept a caller-supplied target.
The private API YAML must list each container-visible path under
`persistentMountLimits` with its `maxBytes` and `maxInodes`. Startup verifies the
actual filesystem: if boot did not mount an image, admission fails closed.
The API/agent containers do not receive mounting privileges.

Rollback: stop all consumers, unmount the bounded target, remove only its empty
mountpoint, rename the retained `.pre-quota-20261013` directory back, and restore
the corresponding fstab entry from `quota-images/fstab.before`. Retain the ext4
image as a recovery copy if it received new writes. Do not merge divergent copies
or discard newer data without a deliberate reconciliation.
