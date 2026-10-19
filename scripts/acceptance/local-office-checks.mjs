import assert from 'node:assert/strict';

export async function checkLocalOffice({ host, execute, lastTool, seen, request, check, setting }) {
  const documents = [];
  for (const format of ['docx', 'xlsx', 'pptx']) {
    let receipt;
    await execute(
      host,
      [
        { id: 'agent.capabilities', args: { names: ['session.office'] } },
        {
          id: 'session.office',
          args: { operation: 'create', arguments: { format, title: `isolated-${format}` } }
        },
        {
          id: 'session.office',
          args: (body) => {
            receipt = lastTool(body);
            assert.ok(receipt.documentId, JSON.stringify(receipt));
            return { operation: 'inspect', arguments: { documentId: receipt.documentId } };
          }
        }
      ],
      `创建并回读 ${format} 文档。`
    );
    const inspected = lastTool(seen.at(-1));
    assert.equal(inspected.format, format, JSON.stringify(inspected));
    assert.equal(inspected.version, 1);
    assert.ok(inspected.metadata);
    assert.equal(inspected.cordisScope.release, 'confirmed');
    let exported;
    await execute(
      host,
      [
        { id: 'agent.capabilities', args: { names: ['session.office'] } },
        {
          id: 'session.office',
          args: { operation: 'export', arguments: { documentId: receipt.documentId } }
        },
        {
          id: 'session.office',
          args: (body) => {
            exported = lastTool(body);
            assert.ok(exported.attachmentId, JSON.stringify(exported));
            assert.ok(exported.sizeBytes > 100);
            return { operation: 'open', arguments: { attachmentId: exported.attachmentId } };
          }
        },
        {
          id: 'session.office',
          args: (body) => {
            const imported = lastTool(body);
            assert.ok(imported.documentId, JSON.stringify(imported));
            assert.notEqual(imported.documentId, receipt.documentId);
            return { operation: 'inspect', arguments: { documentId: imported.documentId } };
          }
        }
      ],
      `导出再导入 ${format} 文件并回读。`
    );
    const roundtrip = lastTool(seen.at(-1));
    assert.equal(roundtrip.format, format);
    assert.equal(roundtrip.digest, receipt.digest);
    assert.ok(roundtrip.metadata);
    documents.push(receipt);
    check(`session_office_${format}_create_export_import_and_saved_revision_readback`);
  }
  const sheet = documents[1];
  await execute(
    host,
    [
      { id: 'agent.capabilities', args: { names: ['session.office'] } },
      {
        id: 'session.office',
        args: {
          operation: 'transact',
          arguments: {
            documentId: sheet.documentId,
            baseVersion: sheet.version,
            baseDigest: sheet.digest,
            commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 42 }]
          }
        }
      },
      {
        id: 'session.office',
        args: (body) => {
          assert.equal(lastTool(body).version, 2, JSON.stringify(lastTool(body)));
          return {
            operation: 'inspect',
            arguments: { documentId: sheet.documentId, target: { sheetId: 's1', cell: 'B2' } }
          };
        }
      }
    ],
    '写入工作表并回读保存结果。'
  );
  assert.equal(lastTool(seen.at(-1)).metadata.sheets[0].cells[0].value, '42');
  check('session_office_transact_and_cell_readback');
  const savedSheet = lastTool(seen.at(-1));
  const selection = {
    documentId: sheet.documentId,
    version: 2,
    digest: savedSheet.digest,
    format: 'xlsx',
    name: 'isolated-xlsx',
    label: 'B2',
    sheetId: 's1',
    cell: 'B2'
  };
  for (const intent of ['analyze', 'suggest']) {
    await execute(
      host,
      [
        {
          id: 'session.office',
          args: {
            operation: 'transact',
            arguments: {
              documentId: sheet.documentId,
              baseVersion: 2,
              baseDigest: savedSheet.digest,
              commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 99 }]
            }
          }
        }
      ],
      '验证用户引用的操作意图。',
      undefined,
      [{ selection, intent, annotations: [] }]
    );
    if (intent === 'analyze')
      assert.match(
        JSON.stringify(lastTool(seen.at(-1))),
        /outside the human-selected document scope/
      );
    else {
      assert.equal(lastTool(seen.at(-1)).status, 'pending');
      assert.ok(lastTool(seen.at(-1)).proposalId);
      assert.equal(lastTool(seen.at(-1)).version, 2);
    }
    const unchanged = await request(
      host,
      '/api/v1/plugins/deployment%3Akeeco.office.office/tools/inspect',
      { input: { documentId: sheet.documentId, target: { sheetId: 's1', cell: 'B2' } } }
    );
    assert.equal(unchanged.version, 2);
    assert.equal(unchanged.result.sheets[0].cells[0].value, '42');
  }
  await execute(
    host,
    [
      {
        id: 'session.office',
        args: {
          operation: 'transact',
          arguments: {
            documentId: sheet.documentId,
            baseVersion: 2,
            baseDigest: savedSheet.digest,
            commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'C2', number: 99 }]
          }
        }
      }
    ],
    '验证不能越过所选单元格。',
    undefined,
    [{ selection, intent: 'edit', annotations: [] }]
  );
  assert.match(JSON.stringify(lastTool(seen.at(-1))), /denied|scope|outside|选区/i);
  await execute(
    host,
    [
      {
        id: 'session.office',
        args: {
          operation: 'transact',
          arguments: {
            documentId: sheet.documentId,
            baseVersion: 2,
            baseDigest: savedSheet.digest,
            commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 43 }]
          }
        }
      }
    ],
    '保存选中单元格的修改。',
    undefined,
    [{ selection, intent: 'edit', annotations: [] }]
  );
  assert.equal(lastTool(seen.at(-1)).version, 3, JSON.stringify(lastTool(seen.at(-1))));
  check('sealed_office_selection_enforces_analyze_suggest_edit_and_range');
  await execute(
    host,
    [
      { id: 'agent.capabilities', args: { names: ['session.office'] } },
      {
        id: 'session.office',
        args: { operation: 'inspect', arguments: { documentId: sheet.documentId } },
        before: () => setting(host, 'session.office', false)
      }
    ],
    '验证 Office 授权撤销。'
  );
  assert.match(JSON.stringify(lastTool(seen.at(-1))), /denied|允许|授权|permission/i);
  await setting(host, 'session.office', true);
  check('session_office_live_revocation');
  return async () => {
    for (const doc of documents) {
      const saved = await request(
        host,
        '/api/v1/plugins/deployment%3Akeeco.office.office/tools/inspect',
        { input: { documentId: doc.documentId } }
      );
      assert.equal(saved.format, doc.format);
      assert.equal(saved.version, doc === sheet ? 3 : 1);
    }
    check('office_three_formats_survive_host_restart');
  };
}
