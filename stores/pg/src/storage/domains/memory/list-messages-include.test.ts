import { randomUUID } from 'node:crypto';
import { createMessagesListIncludeResourceScopeTest } from '@internal/storage-test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { connectionString } from '../../test-utils';
import { MemoryPG } from './index';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SCHEMA_NAME = 'list_messages_include';

describe('MemoryPG', () => {
  let pool: Pool;
  let store: MemoryPG;

  beforeAll(async () => {
    pool = new Pool({ connectionString });
    store = new MemoryPG({ pool, schemaName: SCHEMA_NAME });
    await store.init();
  });

  afterAll(async () => {
    await pool.end();
  });

  // A timestamp match could select the other row instead of the requested ID (#33098).
  it('returns the explicitly included message when two messages share a timestamp', async () => {
    const threadId = randomUUID();
    const resourceId = randomUUID();
    const createdAt = new Date('2025-01-01T00:00:00Z');
    await store.saveThread({
      thread: { id: threadId, resourceId, title: 'Timestamp tie', createdAt, updatedAt: createdAt },
    });
    const ids = [`${threadId}-a`, `${threadId}-b`];
    await store.saveMessages({
      messages: ids.map(id => ({
        id,
        threadId,
        resourceId,
        role: 'user',
        createdAt,
        content: { format: 2, parts: [{ type: 'text', text: id }] },
      })),
    });

    const include = [{ id: ids[0]! }, { id: ids[0]! }, { id: 'missing-id' }];
    const byThread = await store.listMessages({ threadId, resourceId, perPage: 0, include });
    const byResource = await store.listMessagesByResourceId({ resourceId, perPage: 0, include });
    expect(byThread.messages.map(message => message.id)).toEqual([ids[0]]);
    expect(byResource.messages.map(message => message.id)).toEqual([ids[0]]);
    const otherResource = await store.listMessagesByResourceId({ resourceId: randomUUID(), perPage: 0, include });
    expect(otherResource.messages).toEqual([]);
  });

  createMessagesListIncludeResourceScopeTest({ getMemoryStorage: () => store });
});
