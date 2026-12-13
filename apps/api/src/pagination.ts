import type { PageQuery } from "./database";
import { ApiError } from "./errors";

export const MAX_PAGE_SIZE = 100;
export const MAX_PAGE_OFFSET = 10_000;

function parseParameter(
  search: URLSearchParams,
  name: string,
  defaultValue: number,
  maximum: number,
  minimum: number,
): number {
  const values = search.getAll(name);
  if (values.length > 1) {
    throw new ApiError(400, "INVALID_QUERY", `Query parameter '${name}' must appear once`);
  }
  const value = values[0];
  if (value === undefined) {
    return defaultValue;
  }
  if (!/^\d+$/.test(value)) {
    throw new ApiError(400, "INVALID_QUERY", `Query parameter '${name}' must be an integer`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ApiError(
      400,
      "INVALID_QUERY",
      `Query parameter '${name}' must be between ${minimum} and ${maximum}`,
    );
  }
  return parsed;
}

export function parsePage(url: string): PageQuery {
  const search = new URL(url).searchParams;
  for (const key of search.keys()) {
    if (key !== "limit" && key !== "offset") {
      throw new ApiError(400, "INVALID_QUERY", `Unsupported query parameter '${key}'`);
    }
  }

  return {
    limit: parseParameter(search, "limit", 20, MAX_PAGE_SIZE, 1),
    offset: parseParameter(search, "offset", 0, MAX_PAGE_OFFSET, 0),
  };
}

export function pageInfo(page: PageQuery, hasMore: boolean) {
  const nextOffset = page.offset + page.limit;
  return {
    limit: page.limit,
    offset: page.offset,
    hasMore,
    nextOffset: hasMore && nextOffset <= MAX_PAGE_OFFSET ? nextOffset : null,
  };
}
