import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock embeddings and ChatOpenAI to avoid network and satisfy translation module imports
vi.mock('@langchain/openai', () => ({
    OpenAIEmbeddings: class {
        async embedQuery(_q: string) { return Array(1536).fill(0.1); }
    },
    ChatOpenAI: class {
        constructor(_opts?: any) { }
        async invoke(_msgs: any) { return { content: '' }; }
    }
}));

// In-memory fake collection that supports find(...).toArray() with includeSimilarity shape
class FakeCollection {
    docs: any[] = [];
    constructor(docs: any[]) { this.docs = docs; }
    async insertOne(doc: any) { this.docs.push(doc); return { acknowledged: true }; }
    find(filter: Record<string, any> = {}, opts: any = {}) {
        const filtered = this.docs.filter(d => {
            for (const [k, v] of Object.entries(filter)) {
                if (d[k] !== v) return false;
            }
            return true;
        });
        const includeSim = !!opts?.includeSimilarity;
        const byCategory = typeof filter.category === 'string';
        return {
            async toArray() {
                if (includeSim && byCategory) {
                    // Collection.find returns WithSim records after SDK deserialization.
                    return filtered.map(d => ({ ...d, $similarity: 0.99 }));
                }
                // For other cases (including final fallback), return top-level docs
                return filtered;
            }
        } as any;
    }
}

// Mock getHotelAstraCollection to return our fake collection
const fakeDocsBase = ['es', 'pt', 'en'].map((targetLang, i) => ({
    _id: String(i + 1), hotelId: 'h1', version: 'v1', uploadedAt: new Date(2025, 0, 1, 0, 0, i).toISOString(),
    category: 'retrieval_based', promptKey: 'kb_general', audience: 'public',
    originalName: 'kb_general.' + targetLang + '.txt', text: 'DOC ' + targetLang.toUpperCase(), targetLang, $vector: Array(1536).fill(0.1),
}));
let fakeCol!: FakeCollection;

vi.mock('@/lib/astra/connection', () => ({
    getAstraDB: () => ({ collection: (name: string) => ({
        findOne: async (key: object) => name === 'hotel_version_index' ? { ...key, currentVersion: 'v1' } : null,
    }) }),
    getHotelAstraCollection: (_hotelId: string) => fakeCol,
}));

import { searchFromAstra } from '@/lib/retrieval';

describe('searchFromAstra language filter', () => {
    beforeEach(() => {
        fakeCol = new FakeCollection([...fakeDocsBase]);
    });

    it('filters by userLang (pt) when supported', async () => {
        const results = await searchFromAstra('qualquer', 'h1', { category: 'retrieval_based' }, 'pt');
        expect(results).toEqual(['DOC PT']);
    });

    it('filters by userLang (es)', async () => {
        const results = await searchFromAstra('consulta', 'h1', { category: 'retrieval_based' }, 'es');
        expect(results).toEqual(['DOC ES']);
    });

    it('filters by userLang (en)', async () => {
        const results = await searchFromAstra('any', 'h1', { category: 'retrieval_based' }, 'en');
        expect(results).toEqual(['DOC EN']);
    });

    it('falls back to no filter when userLang not supported and no filters.targetLang', async () => {
        // userLang=it (unsupported) => no targetLang added; baseFilter only hotelId+version+category
        const results = await searchFromAstra('ciao', 'h1', { category: 'retrieval_based' }, 'it');
        expect(results).toEqual(['DOC ES', 'DOC PT', 'DOC EN']);
    });
});

it('excludes unknown audience, internal records and other hotels', async () => {
    const base = fakeDocsBase[0];
    fakeCol = new FakeCollection([
        base, { ...base, audience: 'unknown' }, { ...base, audience: 'internal' },
        { ...base, hotelId: 'h2' }, { ...base, category: 'support', promptKey: 'channel_manager' },
        { ...base, promptKey: undefined, audience: undefined },
    ]);
    expect(await searchFromAstra('consulta', 'h1', {}, 'es')).toEqual(['DOC ES']);
});
