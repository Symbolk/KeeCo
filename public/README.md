# Client static release assets

Public root for the client application: avatars, logos and collaboration
fixtures referenced by absolute URL paths (`/keeco.png`, …). Vite copies
this directory into the served build at `dist/client`; the Node gateway serves
that output. `public/ui/` remains reserved for the legacy
`npm run frontend:import` release import and is not read by the gateway any
more.
