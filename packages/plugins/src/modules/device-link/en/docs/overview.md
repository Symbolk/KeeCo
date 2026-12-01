# Using KeeCo device connections

## Pairing

1. Create a pairing invitation on one device and hand it to the other.
2. The other device can preview where the invitation comes from before joining.
3. Both devices keep a record of the pairing, and either side can revoke it at any time.

## Resource and session access

After pairing, choose which resources, conversations and operations this device opens to the other. Grant them one by one and withdraw them whenever you like; the other device reaches only what was explicitly granted.

## Network and diagnostics

- View the connection state of this device and its paired devices.
- Choose which network the device connection listens on.
- Renew the device certificate so the connection stays trusted.
- Set up a relay when two devices cannot connect directly.

## Boundaries

Connections are encrypted and rely on device certificates. After a pairing is revoked or access withdrawn, the other device can no longer reach the resources involved.
