// Legacy-mini fixture: a reduced mirror of TongminLAIC-AI-Platform used by the
// migration ledger tests. The tree is materialized into an exclusive temp
// directory per test — no .go files or go.mod ever live in this repository
// (the repo excludes Go sources), and no real config, secret, database or
// data volume is ever touched.
//
// Content is deliberately shaped to exercise the scanner: create→rename→drop
// and drop→recreate chains, guarded and dynamic DDL, temp tables, a guarded
// background-task registration, ticker loops, async capture, a platform store
// writer, pg_notify emitters, plugin/SDK/scratch/snapshot main.go trees, and
// basename collisions across different modules.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Writes the fixture tree under the given (empty, temp) root. */
export function writeLegacyMini(root: string): void {
  const file = (relative: string, content: string): void => {
    const target = path.join(root, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };

  // --- backend commands -----------------------------------------------------
  file(
    'backend/cmd/tlaic-api/main.go',
    `package main

import (
	"os"
	"os/signal"
	"syscall"
)

func main() {
	ctx, stop := signal.NotifyContext(nil, os.Interrupt, syscall.SIGTERM)
	defer stop()
	_ = ctx
	println("api")
}
`
  );
  file(
    'backend/cmd/tlaic-gateway/main.go',
    `package main

func main() { println("gateway") }
`
  );
  file(
    'backend/cmd/tlaic-agent-dataize/main.go',
    `package main

// one-shot plan/apply CLI, not a resident worker
func main() { println("dataize") }
`
  );
  file(
    'backend/go.mod',
    `module tlaic/backend

go 1.26
`
  );

  // --- migrations ------------------------------------------------------------
  file(
    'backend/migrations/0001_init.sql',
    `CREATE TABLE tenants (
  id text PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE users (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id)
);

CREATE TABLE dropped_again (
  id text PRIMARY KEY
);
`
  );
  file(
    'backend/migrations/0002_rename.sql',
    `-- plain rename: users becomes members
ALTER TABLE users RENAME TO members;
`
  );
  file(
    'backend/migrations/0003_drop.sql',
    `-- end of the create -> rename -> drop chain
DROP TABLE IF EXISTS members;

-- dropped here, recreated in 0004: final state must be live
DROP TABLE IF EXISTS dropped_again;
`
  );
  file(
    'backend/migrations/0004_recreate.sql',
    `CREATE TABLE IF NOT EXISTS dropped_again (
  id text PRIMARY KEY,
  note text
);
`
  );
  file(
    'backend/migrations/0005_dynamic.sql',
    `-- dynamic DDL: table name is a literal but column types come from format args
DO $migration$
BEGIN
  EXECUTE format('CREATE TABLE IF NOT EXISTS dyn_things(tenant_id %s NOT NULL,request_id text NOT NULL,PRIMARY KEY(tenant_id,request_id))', tenant_type);
END
$migration$;
`
  );
  file(
    'backend/migrations/0006_temp_and_guarded.sql',
    `CREATE TABLE model_price (
  id text PRIMARY KEY
);

-- temp scratch table inside one migration
CREATE TEMP TABLE tmp_seed (
  id text PRIMARY KEY
);

-- conditional rename guarded by to_regclass checks
DO $migration$
BEGIN
  IF to_regclass('public.model_price') IS NOT NULL
     AND to_regclass('public.model_price_tiers') IS NULL THEN
    ALTER TABLE model_price RENAME TO model_price_tiers;
  END IF;
END
$migration$;
`
  );
  file(
    'backend/migrations/0007_asselect.sql',
    `-- result table: name is literal, column shape comes from the query
CREATE TABLE derived_summary AS
SELECT tenant_id, count(*) AS runs
FROM members
GROUP BY tenant_id;
`
  );
  file(
    'backend/migrations/0008_multiline.sql',
    `-- rename split across two lines: must still parse
ALTER TABLE legacy_thing
  RENAME TO modern_thing;
`
  );
  file(
    'backend/migrations/0009_residue.sql',
    `-- literal create plus dynamic SQL the parser cannot attribute
CREATE TABLE residue_host (
  id text PRIMARY KEY
);

DO $migration$
BEGIN
  EXECUTE format('ALTER TABLE %I RENAME TO %I', 'legacy_thing', 'renamed_target');
END
$migration$;
`
  );
  file(
    'backend/migrations/0010_live.sql',
    `-- production table that a shadow copy tries to DROP: sets are separate
CREATE TABLE product_rows (
  id text PRIMARY KEY
);
`
  );

  // --- shadow / unknown migration sets (folded separately, never merged) ----
  // Codex repro: a shadow backend/migrations under a hidden directory. It
  // must NOT change the production lifecycle of product_rows, and its own
  // entries must point at the REAL .snapshot paths.
  file(
    '.snapshot/backend/migrations/9999_shadow.sql',
    `DROP TABLE product_rows;

CREATE TABLE shadow_only (
  id text PRIMARY KEY
);
`
  );
  // Same migration basename as backend/migrations/0002_rename.sql with
  // different content: identity must not collide or cross-contaminate.
  file(
    '.snapshot/backend/migrations/0002_rename.sql',
    `CREATE TABLE divergent (
  id text PRIMARY KEY
);
`
  );
  // Unknown-scope migration set: kept as candidates, flagged for review.
  file(
    'somesdk/module/migrations/0001_sdk.sql',
    `CREATE TABLE sdk_things (
  id text PRIMARY KEY
);
`
  );

  // Data dump outside any migrations directory: must never be read.
  file(
    'opsdata/dump.sql',
    `INSERT INTO product_rows (id) VALUES ('dump-row-1');
INSERT INTO product_rows (id) VALUES ('dump-row-2');
`
  );

  // --- writers ---------------------------------------------------------------
  file(
    'backend/internal/bootstrap/apiprocess/bundle.go',
    `package apiprocess

// Fixture mirror of the legacy bootstrap: two unconditional background task
// registrations and one conditional (guarded) registration.

func buildBundle() {
	backgroundTasks := make([]func(), 0, 6)
	backgroundTasks = append(backgroundTasks, func() {
		if err := knowledgeModule.RunLifecycle(executionCtx); err != nil {
			logger.Warn("knowledge lifecycle stopped")
		}
	})
	backgroundTasks = append(backgroundTasks, func() {
		if err := messagingModule.Dispatcher.Run(executionCtx); err != nil {
			logger.Warn("messaging outbound dispatcher stopped")
		}
	})
	if experimentationAPI.Settlements != nil {
		backgroundTasks = append(backgroundTasks, func() {
			if err := experimentationAPI.Settlements.Run(executionCtx); err != nil {
				logger.Warn("experimentation settlement sweep failed")
			}
		})
	}
	for _, task := range backgroundTasks {
		go task()
	}
	_ = executionCtx
}
`
  );
  file(
    'backend/internal/modules/orchestration/module.go',
    `package orchestration

import "time"

// Fixture mirror of the attachment parsing recovery loop.

func runModule(ctxDone <-chan struct{}) {
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			recoverPendingParsing(32)
			select {
			case <-ctxDone:
				return
			case <-ticker.C:
			}
		}
	}()
}
`
  );
  file(
    'backend/internal/modules/gateway/service/llm_payload_capture.go',
    `package service

import "time"

// Fixture mirror of AsyncLLMPayloadCapture.

type AsyncLLMPayloadCapture struct {
	store  LLMPayloadStore
	events chan payloadEvent
}

func (capture *AsyncLLMPayloadCapture) flushLoop(done <-chan struct{}) {
	ticker := time.NewTicker(capture.cfg.FlushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-done:
			return
		case <-ticker.C:
			capture.drain()
		}
	}
}
`
  );
  file(
    'backend/internal/platform/harnessintegration/control_store.go',
    `package harnessintegration

// Fixture mirror of the harness control store: mode control state and lease
// writes against two authoritative tables.

func (store *ControlStore) Save(scope string) error {
	_, err := store.query.Exec(nil,
		'INSERT INTO runtime_mode_controls(tenant_id, actor_id, run_id) VALUES($1,$2,$3)',
		scope, scope, scope)
	if err != nil {
		return err
	}
	_, err = store.query.Exec(nil,
		'UPDATE runtime_mode_control_leases SET expires_at = now() WHERE owner_token = $1',
		scope)
	return err
}
`
  );
  file(
    'backend/internal/modules/orchestration/repository/postgres/run.go',
    `package postgres

// Fixture mirror of a pg_notify wake emitter.

func notifyRunEvent(exec Executor, channel string) error {
	_, err := exec.Exec(nil, 'SELECT pg_notify($1, $2)', channel, "{}")
	return err
}
`
  );
  file(
    'backend/internal/modules/orchestration/repository/postgres/helper.go',
    `package postgres

// not a main package; must be ignored by the tool scanner
`
  );

  // --- file storage surfaces ---------------------------------------------------
  file(
    'backend/internal/modules/orchestration/integration/attachmentfs/store.go',
    `package attachmentfs

// Fixture mirror of the attachment filesystem store.

func NewStore(root string) (*Store, error) {
	return &Store{root: root}, nil
}
`
  );
  file(
    'backend/internal/bootstrap/apiprocess/plugin_bundle_storage.go',
    `package apiprocess

// Fixture mirror of the signed-bundle repository registration.

func registerPluginBundleStorage(module Module, cfg ArtifactConfig) error {
	return module.RegisterSignedBundleRepository(cfg.Root, cfg.PublisherKeys)
}
`
  );
  file(
    'backend/internal/modules/pluginruntime/integration/codestore/filesystem/store.go',
    `package filesystem

// Fixture mirror of the os.Root-based code store.

func New(rootPath string) (*Store, error) {
	return &Store{root: rootPath}, nil
}
`
  );
  file(
    'backend/internal/modules/pluginhost/integration/httpauthority/handler.go',
    `package httpauthority

// Fixture mirror of the HTTP authority state directory config.

type Config struct {
	StateDirectory string
}
`
  );
  file(
    'backend/internal/platform/config/config.go',
    `package config

// Fixture mirror of the runtime data root default.

func defaults() string {
	runtimeDataRoot := "/var/lib/tlaic/runtime"
	return runtimeDataRoot
}
`
  );
  file(
    'backend/internal/modules/pluginruntime/integration/distribution/store.go',
    `package distribution

// Fixture mirror of the distribution store.

type Store struct{ root string }

func NewDistributionStore(root string) *Store { return &Store{root: root} }
`
  );

  // --- plugin / tool / scratch / snapshot trees --------------------------------
  file(
    'plugins/builtin/channel/demo/cmd/plugin/main.go',
    `package main

func main() { println("channel demo plugin") }
`
  );
  file(
    'plugins/builtin/channel/demo/go.mod',
    `module tlaic/plugins/channel-demo

go 1.26
`
  );
  file(
    'plugins/tools/cmd/conformance/main.go',
    `package main

func main() { println("conformance") }
`
  );
  file(
    'plugins/tools/go.mod',
    `module tlaic/plugins/tools

go 1.26
`
  );
  // Same directory basename as backend/cmd/tlaic-api but a different module:
  // the scanner must keep both as distinct candidates with distinct ids.
  file(
    '.codex-docs-release/backend/cmd/tlaic-api/main.go',
    `package main

func main() { println("frozen snapshot copy") }
`
  );
  file(
    '.codex-docs-release/backend/go.mod',
    `module tlaic/backend-release

go 1.26
`
  );
  file(
    '.local/probe/main.go',
    `package main

func main() { println("scratch probe") }
`
  );
  // Scratch diagnostic whose NAME ends in main.go — not a main.go file and
  // not a tool candidate, even though it declares package main.
  file(
    '.local/probe/diagnose-main.go',
    `package main

func diagnose() { println("not an entry point") }
`
  );

  // --- deploy / config (placeholders only) --------------------------------------
  file(
    'deploy/compose/docker-compose.yml',
    `name: fixture
services:
  api:
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /var/lib/tlaic/runtime:/var/lib/tlaic/runtime
      - plugin_code:/var/lib/tlaic/plugin-code
      - code_workspace_projects:/var/lib/tlaic/code-workspace
`
  );
  file(
    'backend/config.example.yaml',
    `# Fixture mirror of the shipped example config: placeholders only.
sandbox:
  storage_path: /tmp/tlaic-runtime
plugins:
  artifacts:
    root: /var/lib/tlaic/plugins
`
  );
}
