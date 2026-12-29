import "server-only";

import { parseLibrarySavePracticeId } from "@/lib/library/saves-api";
import {
  createLibrarySaveAsync,
  createSupabaseLibrarySavesStore,
  deleteLibrarySaveAsync,
} from "@/lib/library/saves";
import { readMaxAuthenticatedPost } from "@/lib/max/authenticated-post";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

export const dynamic = "force-dynamic";
export { setResolveMaxNativeUserForTests } from "@/lib/max/session-binding";

function fail(reason: string, status: number) {
  return Response.json(
    { ok: false, reason },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const authenticated = await readMaxAuthenticatedPost(request, ["practiceId"]);
  if (!authenticated.ok) return authenticated.response;

  const practiceId = parseLibrarySavePracticeId(authenticated.body.practiceId);
  if (!practiceId || typeof authenticated.body.saved !== "boolean") {
    return fail("invalid_request", 400);
  }

  try {
    const store = createSupabaseLibrarySavesStore(createServiceRoleClient());
    if (authenticated.body.saved) {
      await createLibrarySaveAsync(store, {
        userId: authenticated.userId,
        practiceId,
      });
    } else {
      await deleteLibrarySaveAsync(store, {
        userId: authenticated.userId,
        practiceId,
      });
    }
  } catch {
    return fail("storage_unavailable", 503);
  }

  return Response.json(
    { ok: true, practiceId, saved: authenticated.body.saved },
    { headers: { "Cache-Control": "no-store" } },
  );
}
