// Path: /root/begasist/lib/agents/knowledgeBaseAgent.ts
// Minimal KnowledgeBaseAgent: classify → resolve → retrieve → answer

import { ChatOpenAI } from "@langchain/openai";
import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { classifyQuery } from "@/lib/classifier";
import { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";
import { searchFromAstra } from "@/lib/retrieval";
import { curatedPrompts, defaultPrompt, promptMetadata } from "@/lib/prompts";
import { DefaultKnowledgeBaseHydrator } from "@/lib/kb/knowledgeBaseHydrator";
import type { ChannelType } from "@/types/kb";

import {
    lateralResolutionFailure, lateralRetrievalReason, assessLateral, compatibleLateralRoute, renderLateral,
    type LateralContext, type LateralAssessment, type LateralTrace,
} from "@/lib/kb/createLateralFactualAssessment";

export type KnowledgeAnswer = {
    ok: boolean;
    hotelId: string;
    category: string;
    promptKey: string | null;
    lang: string;
    retrieved: string[];
    contentTitle?: string | null;
    contentBody?: string | null;
    answer: string | null;
    lateral?: {
        routeOrigin?: LateralTrace["route_origin"];
        originalPromptKey: string | null;
        effectiveCategory: string;
        effectivePromptKey: string;
        enabled: boolean;
        assessment: LateralAssessment;
    };
    debug?: Record<string, any>;
};

// Only metadata identifiers may enter the routing log, never arbitrary model output.
function traceRoute(category?: string, promptKey?: string | null) {
    const known = category && Object.hasOwn(promptMetadata, category) ? category : null;
    return [known, known && promptKey && promptMetadata[known].includes(promptKey) ? promptKey : null] as const;
}

const hydrator = new DefaultKnowledgeBaseHydrator();

export async function answerWithKnowledge(args: {
    lateral?: LateralContext;
    question: string;
    hotelId: string;
    desiredLang?: string; // es/en/pt preferred; falls back to registry/override
    override?: { category?: string; promptKey?: string };
    conversationHistory?: Array<HumanMessage | AIMessage>;
}): Promise<KnowledgeAnswer> {
    const { question, hotelId, desiredLang, override, conversationHistory } = args;

    const assessment = args.lateral && assessLateral(args.lateral, hotelId);
    const deterministic = assessment?.subject === "wifi" && assessment.proposition === "existence" &&
        assessment.category === "amenities_info" && assessment.source === "hotel_config" &&
        Boolean(assessment.evidenceRef) &&
        (assessment.status === "confirmed_positive" || assessment.status === "confirmed_negative");
    const explicit = override?.category !== undefined || override?.promptKey !== undefined;
    const selected = override?.category && override.promptKey
        ? { category: override.category, promptKey: override.promptKey }
        : deterministic && !explicit ? { category: "amenities", promptKey: "amenities_list" } : null;
    const trace: LateralTrace = args.lateral?.trace ?? {};
    if (assessment) {
        trace.route_origin = explicit ? "explicit_precedence" : deterministic ? "deterministic_lateral" : "classifier";
        trace.classifier_invoked = !selected && !deterministic;
        trace.classified_category = trace.classified_promptKey = null;
        trace.factual_status = assessment.status;
        trace.factual_source = assessment.source;
        trace.evidence_ref = assessment.evidenceRef ?? null;
        trace.generation_invoked = trace.retrieval_scope_verified = false;
        trace.tenant_match = !!hotelId && hotelId !== "system" && args.lateral?.config?.hotelId === hotelId;
        trace.rejection_reason = "classification_error";
    }
    // A partial precedence cannot be completed by a guessed or generated identity.
    if (deterministic && explicit && !selected) {
        trace.rejection_reason = override?.category ? "missing_original_prompt_key" : "incompatible_original_route";
        throw new Error("incomplete_lateral_precedence");
    }
    const cls = selected ?? await classifyQuery(question, hotelId);
    const category = override?.category ?? cls.category;
    const promptKey = override?.promptKey ?? cls.promptKey ?? null;
    if (assessment) {
        if (!selected) [trace.classified_category, trace.classified_promptKey] = traceRoute(cls.category, cls.promptKey);
        [trace.requested_category, trace.requested_promptKey] = traceRoute(category, promptKey);
        trace.rejection_reason = "resolution_error";
    }

    // 2) Resolve effective routing, retriever and content (hotel/system)
    const resolved = await resolveCategoryForHotel({
        hotelId,
        category,
        promptKey: promptKey || "kb_general",
        desiredLang,
    });

    // Enforce promptKey consistency with metadata and choose a safe template fallback.
    // Priority:
    // 1) explicit valid promptKey
    // 2) resolved router promptKey (if available)
    // 3) kb_general
    // 4) first metadata key for the category (legacy last resort, non-retrieval only)
    const validPK = promptKey && promptMetadata[category]?.includes(promptKey);
    const resolvedPromptKey =
        typeof resolved.router?.promptKey === "string" && resolved.router.promptKey.trim()
            ? resolved.router.promptKey.trim()
            : null;
    const safeFallbackPromptKey = "kb_general";
    const legacyMetadataFallback =
        category === "retrieval_based" ? null : (promptMetadata[category]?.[0] ?? null);
    const finalPromptKey = validPK
        ? promptKey
        : ((resolvedPromptKey || safeFallbackPromptKey)
            || legacyMetadataFallback);

    let lateral: KnowledgeAnswer["lateral"];
    if (args.lateral && assessment) {
        const q = args.lateral.question;
        const route = resolved.router && { ...resolved.router };
        [trace.effective_category, trace.effective_promptKey] = traceRoute(route?.category, route?.promptKey);
        const targetLang = desiredLang ?? "";
        trace.language_match = targetLang === resolved.lang;
        const originalKey = promptKey ?? (category === "retrieval_based" ? "kb_general" : null);
        let reason = !originalKey ? "missing_original_prompt_key"
            : !compatibleLateralRoute(q, category, originalKey) || !promptMetadata[category]?.includes(originalKey)
                ? "incompatible_original_route" : lateralResolutionFailure(resolved, {
                    hotelId, category, promptKey: originalKey, targetLang,
                }, "origin");
        if (!reason && !compatibleLateralRoute(q, route.category, route.promptKey)) reason = "incompatible_effective_route";
        if (!reason && q.subject === "wifi" && q.proposition === "existence" && q.category !== "amenities_info")
            reason = "incompatible_original_route";
        // Do not follow a second redirect or bypass the destination's policy.
        if (!reason && (route.category !== category || route.promptKey !== originalKey)) {
            const target = await resolveCategoryForHotel({
                hotelId, category: route.category, promptKey: route.promptKey, desiredLang,
            });
            reason = lateralResolutionFailure(target, {
                hotelId, category: route.category, promptKey: route.promptKey, targetLang,
            }, "terminal");
        }
        if (reason === "tenant_mismatch") trace.tenant_match = false;
        if (reason === "language_mismatch") trace.language_match = false;
        const enabled = reason === null;
        trace.route_enabled = enabled;
        trace.rejection_reason = reason;
        lateral = {
            originalPromptKey: promptKey, effectiveCategory: route?.category, effectivePromptKey: route?.promptKey,
            enabled, assessment, routeOrigin: trace.route_origin,
        };
        if (!enabled) return {
            ok: true, hotelId, category, promptKey: finalPromptKey, lang: resolved.lang, retrieved: [], lateral,
            answer: renderLateral(q, desiredLang ?? resolved.lang),
        };
    }

    // 2.b: intentar obtener contenido hidratado de plantillas (machineBody + grafo/PMS)
    let hydratedTemplateText: string | null = null;
    try {
        const hydrated = await hydrator.getHydratedContent({
            hotelId,
            categoryId: category,
            lang: resolved.lang,
            channel: "web" as ChannelType,
        });
        hydratedTemplateText = hydrated.text;
    } catch {
        hydratedTemplateText = null;
    }

    // 3) Retrieve KB chunks from vector store filtered by resolved.retriever
    const topK = Math.max(1, resolved.retriever?.topK ?? 6);
    const filters = lateral ? {
        category: lateral.effectiveCategory,
        promptKey: lateral.effectivePromptKey,
        targetLang: desiredLang,
    } : {
        category: resolved.router?.category ?? category,
        promptKey: resolved.router?.promptKey ?? (finalPromptKey || "kb_general"),
        targetLang: resolved.lang,
    };
    let retrieved: string[] = [];
    try {
        const results = lateral
            ? await searchFromAstra(question, hotelId, filters, desiredLang, { createLateral: true })
            : await searchFromAstra(question, hotelId, filters, resolved.lang);
        if (lateral && !Array.isArray(results)) throw new Error("invalid_lateral_retrieval_result");
        retrieved = Array.isArray(results) ? results.slice(0, topK) : [];
    } catch (error) {
        if (args.lateral) {
            trace.rejection_reason = lateralRetrievalReason(error);
            throw error;
        }
        retrieved = [];
    }

    if (lateral) trace.retrieval_scope_verified = true;
    if (deterministic && lateral) {
        return {
            ok: true, hotelId, category, promptKey: finalPromptKey, lang: resolved.lang, retrieved, lateral,
            answer: renderLateral(assessment, resolved.lang, assessment),
            debug: { classified: null, filters },
        };
    }

    // 4) Compose prompt: combinamos plantilla hidratada + chunks de retrieval
    const promptTemplate = (finalPromptKey && curatedPrompts[finalPromptKey]) || defaultPrompt;

    const contextBlocks: string[] = [];
    if (hydratedTemplateText && hydratedTemplateText.trim().length > 0) {
        contextBlocks.push(hydratedTemplateText);
    }
    if (retrieved && retrieved.length) {
        contextBlocks.push(retrieved.join("\n\n"));
    }

    const combinedContext =
        contextBlocks.length > 0 ? contextBlocks.join("\n\n") : "(sin resultados)";

    const prompt = String(promptTemplate)
        .replace("{{retrieved}}", combinedContext)
        .replace("{{query}}", question);

    // 5) LLM answer
    let answer: string | null = null;
    try {
        const model = new ChatOpenAI({
            modelName: process.env.LLM_KB_MODEL || "gpt-4o-mini",
            temperature: 0.2,
        });
        const scopedSystem =
            category === "amenities"
                ? "Eres un asistente del hotel. Responde claro y profesional usando sólo el contexto disponible. Mantén el foco en amenities/horarios y no agregues recomendaciones de actividades, eventos o paseos."
                : "Eres un asistente del hotel. Responde claro y profesional usando sólo el contexto disponible.";
        if (lateral) trace.generation_invoked = true;
        const res = await model.invoke([
            new SystemMessage(scopedSystem),
            ...(conversationHistory || []),
            new HumanMessage(prompt),
        ]);
        answer = typeof res.content === "string" ? res.content : JSON.stringify(res.content);
    } catch (error) {
        if (args.lateral) {
            trace.rejection_reason = "generation_error";
            throw error;
        }
        answer = null;
    }

    // Only the structured assessment can supply the guest-facing facts.
    if (args.lateral && lateral) {
        answer = renderLateral(args.lateral.question, desiredLang ?? resolved.lang, lateral.assessment);
    }

    // 6) Build response
    return {
        ok: true,
        hotelId,
        category,
        promptKey: finalPromptKey,
        lang: resolved.lang,
        retrieved,
        contentTitle: resolved.content?.title ?? null,
        contentBody: resolved.content?.body ?? null,
        answer,
        ...(lateral ? { lateral } : {}),
        debug: {
            classified: cls,
            resolved,
            filters,
            usedPromptTemplate: finalPromptKey || "default",
            usedHydratedTemplate: Boolean(hydratedTemplateText),
        },
    };
}
