import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  documentWrite: vi.fn(),
  getCassandraClientMock: vi.fn(),
  insertedTextDocs: [] as any[],
  insertedVectorDocs: [] as any[],
  registryDocs: [] as any[],
}));

vi.mock("@langchain/openai", () => ({
  OpenAIEmbeddings: class {
    async embedQuery() {
      return Array(1536).fill(0.1);
    }
  },
}));

vi.mock("@/lib/astra/connection", () => ({
  getCassandraClient: mocks.getCassandraClientMock,
  getHotelAstraCollection: vi.fn(),
  getAstraDB: () => ({
    collection: (name: string) => {
      if (name === "hotel_version_index") return { findOne: async () => null };
      if (name === "hotel_text_collection") {
        return { insertOne: mocks.documentWrite };
      }
      if (name === "category_registry") {
        return {
          findOne: async (query: any) =>
            mocks.registryDocs.find((doc) => doc.categoryId === query.categoryId) ?? null,
          insertOne: async (doc: any) => {
            mocks.registryDocs.push(doc);
            return { insertedId: "registry-1" };
          },
        };
      }
      return {
        findOne: async () => null,
        insertOne: async (doc: any) => {
          mocks.insertedVectorDocs.push(doc);
          return { insertedId: doc._id };
        },
        replaceOne: async (_filter: any, doc: any) => {
          mocks.insertedVectorDocs.push(doc);
          return { modifiedCount: 1 };
        },
      };
    },
  }),
}));

import { loadDocumentFileForHotel } from "@/lib/retrieval";

describe("retrieval version consistency", () => {
  beforeEach(async () => {
    mocks.insertedTextDocs.length = 0;
    mocks.insertedVectorDocs.length = 0;
    mocks.registryDocs.length = 0;
    mocks.getCassandraClientMock.mockReset();
    mocks.getCassandraClientMock.mockReturnValue({
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      batch: vi.fn(async (statements) => {
        for (const {query, params} of statements) {
          expect(query).toContain('"hotel_text_collection"');
          expect(query).toContain('("hotelId","originalName",version,"chunkIndex",id,author,"targetLang","textPart","uploadedAt",uploader)');
          const [hotelId,originalName,version,chunkIndex,id,author,targetLang,textPart,uploadedAt,uploader] = params;
          mocks.insertedTextDocs.push({hotelId,originalName,version,chunkIndex,id,author,targetLang,textPart,uploadedAt,uploader});
        }
      }),
      shutdown: vi.fn(),
    });
  });

  it("vectoriza hotel_content existente con la misma versión fuente y metadata trazable", async () => {
    const textContent = "Aeropuertos cercanos: MVD y PDP. Transfer privado, taxi y bus disponibles.";
    const result = await loadDocumentFileForHotel({
      hotelId: "hotel999",
      textContent,
      originalName: "arrivals_transport.es.txt",
      enforcedCategory: "retrieval_based",
      enforcedPromptKey: "arrivals_transport",
      targetLang: "es",
      versionOverride: "v4",
      metadata: {
        fromHotelContent: true,
        sourceVersion: "v4",
      },
    });

    expect(result.version).toBe("v4");
    expect(mocks.insertedTextDocs).toHaveLength(1);
    expect(mocks.insertedTextDocs[0]).toMatchObject({
      hotelId: "hotel999",
      originalName: "arrivals_transport.es.txt",
      version: "v4",
      targetLang: "es",
    });
    expect(mocks.insertedVectorDocs).toHaveLength(1);
    expect(mocks.insertedVectorDocs[0]).toMatchObject({
      hotelId: "hotel999",
      category: "retrieval_based",
      promptKey: "arrivals_transport",
      targetLang: "es",
      version: "v4",
      sourceVersion: "v4",
      vectorVersion: "v4",
      fromHotelContent: true,
    });
    expect(mocks.insertedVectorDocs[0].text).toContain("MVD");
    expect(mocks.insertedVectorDocs[0].text).toContain("PDP");
    expect(mocks.getCassandraClientMock).toHaveBeenCalledTimes(1);
    const client = mocks.getCassandraClientMock.mock.results[0].value;
    expect(client.execute).toHaveBeenCalledWith(expect.stringContaining('WHERE "hotelId"=? AND "originalName"=? AND version=?'),
      ["hotel999", "arrivals_transport.es.txt", "v4"], {prepare:true});
    expect(client.batch).toHaveBeenCalledWith([expect.objectContaining({query:expect.stringMatching(/^INSERT INTO/)})], {prepare:true,logged:true});
    expect(mocks.documentWrite).not.toHaveBeenCalled();
    expect(mocks.insertedTextDocs[0]).toMatchObject({chunkIndex:0,textPart:textContent});
    expect(mocks.insertedVectorDocs[0].originalName).toBe(mocks.insertedTextDocs[0].originalName);
    expect(mocks.insertedVectorDocs[0].$vector).toHaveLength(1536);
    expect(mocks.insertedVectorDocs[0].text).toBe(textContent);
  });
});
