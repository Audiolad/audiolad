import { handlePlaylistAuthorPages } from "@/lib/playlists/author-page-api";
import { createClientFromRequest } from "@/lib/supabase/request-client";

type Context = { params: Promise<{ id: string }> };
async function handle(request: Request, context: Context) {
  const { id } = await context.params;
  return handlePlaylistAuthorPages(request, id, await createClientFromRequest(request));
}
export const GET = handle;
export const PATCH = handle;
