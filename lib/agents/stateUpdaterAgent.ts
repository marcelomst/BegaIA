// Path: /root/begasist/lib/agents/stateUpdaterAgent.ts
import type { FocalWriteLabel } from "@/lib/experimental/sinRda/capture";
import { upsertConvState } from "@/lib/db/convState";

export async function updateConversationState(hotelId: string, conversationId: string, patch: any, label?: FocalWriteLabel) {
    return label === undefined ? upsertConvState(hotelId, conversationId, patch)
        : upsertConvState(hotelId, conversationId, patch, label);
}
