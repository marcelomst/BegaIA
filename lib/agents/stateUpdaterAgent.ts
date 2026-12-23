// Path: /root/begasist/lib/agents/stateUpdaterAgent.ts
import type { WriteObservation } from "@/lib/experimental/sinRda/capture";
import { upsertConvState } from "@/lib/db/convState";

export async function updateConversationState(hotelId: string, conversationId: string, patch: any, observation?: WriteObservation) {
    return observation === undefined ? upsertConvState(hotelId, conversationId, patch)
        : upsertConvState(hotelId, conversationId, patch, observation);
}
