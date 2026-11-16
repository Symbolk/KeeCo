"""Host bindings for the embedded long-term service. The caller supplies authorized storage."""


def sum_hits(values):
    return sum(values) if len(values) else 0


class CommandStore:
    def __init__(self, commit):
        self.commit = commit
        self.receipt = None

    async def save(self, content, *, scope="", profile=None, session_id=None, kind="", metadata=None):
        self.receipt = await self.commit(scope, profile, content)
        return self.receipt.id

    async def forget(self, item_id, *, hard=False):
        self.receipt = await self.commit(item_id, hard)
        return True


class RankedSource:
    def __init__(self, key):
        self.key = key

    def model_dump(self):
        return self.key


def _row_to_item(row, *, score=0):
    return RankedSource(row[0])


class AuthorizedSnapshot:
    def __init__(self, materials):
        # Only the source key and content columns are read by the lexical scorer.
        self.rows = [[m.key, None, None, None, None, None, m.text] for m in materials]

    async def recall(self, query, *, profile=None, session_id=None, top_k=8, kinds=None,
                     scope_filter=None, include_archived=False):
        scored = _score_lexical(self.rows, qvec=None, lexical_query=query)
        scored.sort(key=lambda pair: -pair[0])
        return [pair[1] for pair in scored[:top_k]]


def service(store):
    memory = MemoryService()
    memory.long_term = store
    memory._default_profile = None
    return memory


async def saveDocument(scope, profile, text, commit):
    store = CommandStore(commit)
    await service(store).save(text, scope=scope, profile=profile, kind="summary")
    return store.receipt


async def forgetDocument(key, commit):
    store = CommandStore(commit)
    await service(store).forget(key, hard=True)
    return store.receipt


async def recallDocuments(query, materials):
    return await service(AuthorizedSnapshot(materials)).recall(query[:500])
