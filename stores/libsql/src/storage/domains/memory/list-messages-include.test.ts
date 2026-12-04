import { createMessagesListIncludeResourceScopeTest } from '@internal/storage-test-utils';
import type { Client } from '@libsql/client';
import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MemoryLibSQL } from './index';

const TEST_DB_URL = 'file::memory:?cache=shared';

describe('MemoryLibSQL', () => {
  let client: Client;
  let store: MemoryLibSQL;

  beforeEach(async () => {
    client = createClient({ url: TEST_DB_URL });
    store = new MemoryLibSQL({ client, maxRetries: 1, initialBackoffMs: 10 });
    await store.init();
  });

  afterEach(() => {
    client.close();
  });

  // A separate compound SELECT term per message hit SQLite's 500-term limit (#32480).
  it('recovers more than 500 explicitly included messages from a stored thread', async () => {
    const threadId = 'long-thread';
    const resourceId = 'long-thread-owner';
    const createdAt = new Date('2026-01-01T00:00:00Z');
    await store.saveThread({
      thread: { id: threadId, resourceId, title: 'Long thread', createdAt, updatedAt: createdAt },
    });
    const messages = Array.from({ length: 501 }, (_, index) => ({
      id: `message-${String(index).padStart(3, '0')}`,
      threadId,
      resourceId,
      role: 'user' as const,
      createdAt: new Date(createdAt.getTime() + Math.floor(index / 2) * 1000),
      content: { format: 2 as const, parts: [{ type: 'text' as const, text: `Message ${index}` }] },
    }));
    for (let start = 0; start < messages.length; start += 100) {
      await store.saveMessages({ messages: messages.slice(start, start + 100) });
    }

    const ids = messages.map(message => message.id);
    const include = [...ids, ids[0]!, 'missing-message'].map(id => ({ id }));
    const result = await store.listMessages({
      threadId,
      resourceId,
      perPage: 0,
      orderBy: { field: 'createdAt', direction: 'ASC' },
      include,
    });

    expect(result.messages.map(message => message.id)).toEqual(ids);
    expect(result.hasMore).toBe(false);

    const otherResource = await store.listMessagesByResourceId({
      resourceId: 'another-owner',
      perPage: 0,
      include,
    });
    expect(otherResource.messages).toEqual([]);
  });

  createMessagesListIncludeResourceScopeTest({ getMemoryStorage: () => store });
});
