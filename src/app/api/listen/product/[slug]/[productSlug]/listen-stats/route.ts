import { observeListenApi } from "@/lib/listen/api-diagnostics";
import { handleListenStatsGet, handleListenStatsPut } from "@/lib/listen/listen-stats-route";

type RouteContext = {
  params: Promise<{ slug: string; productSlug: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  return observeListenApi("/api/listen/product/[author]/[product]/listen-stats", "GET", async () => {
    const { slug: authorSlug, productSlug } = await context.params;
    return handleListenStatsGet(request, authorSlug, productSlug);
  });
}

export async function PUT(request: Request, context: RouteContext) {
  return observeListenApi("/api/listen/product/[author]/[product]/listen-stats", "PUT", async () => {
    const { slug: authorSlug, productSlug } = await context.params;
    return handleListenStatsPut(request, authorSlug, productSlug);
  });
}
