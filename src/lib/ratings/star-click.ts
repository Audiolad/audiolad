import { applyOptimisticPracticeRatingAggregate } from "@/lib/ratings/aggregate";
import {
  putOwnPracticeRating,
  RATING_NOT_ELIGIBLE_COPY,
  RATING_THANKS_COPY,
} from "@/lib/ratings/client";
import type {
  PracticeRatingAggregate,
  PracticeRatingPutState,
} from "@/lib/ratings/types";
import { EMPTY_RATING_AGGREGATE } from "@/lib/ratings/types";

export type PracticeRatingStarClickAction = "sign_in" | "put" | "ignore";

export type PracticeRatingUiState = {
  stars: number | null;
  ratingEligible: boolean;
  message: string | null;
  pendingStars: number | null;
  aggregate: PracticeRatingAggregate;
};

/**
 * Click decision for PDP stars.
 * Authenticated users always PUT. Local GET `ratingEligible` is advisory only
 * and must not block a click after listen-stats becomes eligible on this page.
 */
export function resolvePracticeRatingStarClick(input: {
  isAuthenticated: boolean;
  isPending: boolean;
}): PracticeRatingStarClickAction {
  if (input.isPending) {
    return "ignore";
  }

  if (!input.isAuthenticated) {
    return "sign_in";
  }

  return "put";
}

export function messageForPracticeRatingError(
  error: string | undefined,
): string {
  if (error === "rating_not_eligible") {
    return RATING_NOT_ELIGIBLE_COPY;
  }

  if (error === "unlinked") {
    return "Свяжите MAX с аккаунтом AudioLad в профиле мини-приложения, чтобы сохранить оценку.";
  }
  if (["unauthorized", "empty_init_data", "missing_user", "missing_user_id"].includes(error ?? "")) {
    return "Войдите в аккаунт AudioLad. В MAX откройте мини-приложение заново, чтобы обновить сессию.";
  }
  if (["expired", "future", "invalid_hash", "missing_hash"].includes(error ?? "")) {
    return "Сессия MAX недействительна или истекла. Закройте и заново откройте мини-приложение.";
  }
  if (["forbidden_host", "forbidden_origin"].includes(error ?? "")) {
    return "Откройте AudioLad через мини-приложение MAX и попробуйте ещё раз.";
  }
  if (error === "forbidden") {
    return "Сейчас у вас нет доступа к оценке этой практики. Проверьте доступ в аккаунте.";
  }
  if (error === "rate_limited") {
    return "Слишком много попыток. Подождите минуту и попробуйте ещё раз.";
  }
  if (error === "not_found") {
    return "Практика больше недоступна. Обновите страницу.";
  }
  if (error === "invalid_stars") {
    return "Выберите оценку от 1 до 5 звёзд.";
  }
  return "Не удалось сохранить оценку. Попробуйте ещё раз.";
}

export function applyOptimisticPracticeRating(
  state: PracticeRatingUiState,
  nextStars: number,
): PracticeRatingUiState {
  return {
    ...state,
    pendingStars: nextStars,
    stars: nextStars,
    message: null,
    aggregate: applyOptimisticPracticeRatingAggregate(
      state.aggregate,
      state.stars,
      nextStars,
    ),
  };
}

export function applyPracticeRatingPutSuccess(
  stars: number,
  aggregate: PracticeRatingAggregate = EMPTY_RATING_AGGREGATE,
): PracticeRatingUiState {
  return {
    stars,
    ratingEligible: true,
    message: RATING_THANKS_COPY,
    pendingStars: null,
    aggregate,
  };
}

export function applyPracticeRatingPutFailure(
  previousStars: number | null,
  previousEligible: boolean,
  error: string | undefined,
  previousAggregate: PracticeRatingAggregate = EMPTY_RATING_AGGREGATE,
): PracticeRatingUiState {
  return {
    stars: previousStars,
    ratingEligible: previousEligible,
    message: messageForPracticeRatingError(error),
    pendingStars: null,
    aggregate: previousAggregate,
  };
}

export type PracticeRatingPutFn = (
  apiPath: string,
  stars: number,
) => Promise<PracticeRatingPutState>;

/**
 * Authenticated star click: always PUT. Server re-checks eligibility.
 */
export async function runAuthenticatedPracticeRatingClick(input: {
  apiPath: string;
  currentStars: number | null;
  ratingEligible: boolean;
  currentAggregate?: PracticeRatingAggregate;
  nextStars: number;
  put?: PracticeRatingPutFn;
}): Promise<PracticeRatingUiState> {
  const previousAggregate = input.currentAggregate ?? EMPTY_RATING_AGGREGATE;

  try {
    const put = input.put ?? putOwnPracticeRating;
    const result = await put(input.apiPath, input.nextStars);
    return applyPracticeRatingPutSuccess(result.stars, result.aggregate);
  } catch (error) {
    const code =
      error && typeof error === "object" && "error" in error
        ? String((error as { error?: string }).error)
        : undefined;
    return applyPracticeRatingPutFailure(
      input.currentStars,
      input.ratingEligible,
      code,
      previousAggregate,
    );
  }
}
