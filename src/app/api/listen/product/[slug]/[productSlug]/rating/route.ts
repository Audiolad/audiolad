import { observeListenApi } from "@/lib/listen/api-diagnostics";
import {
  handlePracticeRatingGet,
  handlePracticeRatingPut,
} from "@/lib/ratings/route";

type RouteContext = {
  params: Promise<{ slug: string; productSlug: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  return observeListenApi("/api/listen/product/[author]/[product]/rating", "GET", async () => {
    const { slug: authorSlug, productSlug } = await context.params;
    return handlePracticeRatingGet(request, authorSlug, productSlug);
  });
}

export async function PUT(request: Request, context: RouteContext) {
  return observeListenApi("/api/listen/product/[author]/[product]/rating", "PUT", async () => {
    const { slug: authorSlug, productSlug } = await context.params;
    return handlePracticeRatingPut(request, authorSlug, productSlug);
  });
}
