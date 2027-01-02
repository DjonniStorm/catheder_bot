import { match } from "ts-pattern";

import type { News, NewsFilters } from "@catheder/shared";

export const defaultNewsFilters: NewsFilters = {
  categories: [],
  includeKeywords: [],
  excludeKeywords: [],
  sources: [],
  minImportance: "any",
};

const normalized = (value: string): string => value.trim().toLocaleLowerCase();

const containsKeyword = (news: News, keyword: string): boolean => {
  const haystack = normalized(`${news.title}\n${news.text}\n${news.url}`);
  return haystack.includes(normalized(keyword));
};

export const newsFilterReason = (news: News, filters: NewsFilters): string | null => {
  const include = filters.includeKeywords.filter(Boolean);
  const exclude = filters.excludeKeywords.filter(Boolean);
  return match({
    hasExcludedKeyword: exclude.some((keyword) => containsKeyword(news, keyword)),
    hasIncludedKeyword:
      include.length === 0 || include.some((keyword) => containsKeyword(news, keyword)),
    hasAllowedSource:
      filters.sources.length === 0 ||
      filters.sources.some((source) => source === "department" || news.url.includes(source)),
  })
    .with({ hasExcludedKeyword: true }, () => "Совпало слово из списка исключений")
    .with({ hasIncludedKeyword: false }, () => "Нет ни одного слова из фильтра")
    .with({ hasAllowedSource: false }, () => "Источник не входит в фильтр чата")
    .otherwise(() => null);
};

export const parseNewsFilters = (value: string | null): NewsFilters => {
  if (value === null) {
    return { ...defaultNewsFilters };
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null) {
      return { ...defaultNewsFilters };
    }
    const record = parsed as Partial<NewsFilters>;
    const strings = (entry: unknown): string[] =>
      Array.isArray(entry) ? entry.filter((item): item is string => typeof item === "string") : [];
    return {
      categories: strings(record.categories),
      includeKeywords: strings(record.includeKeywords),
      excludeKeywords: strings(record.excludeKeywords),
      sources: strings(record.sources),
      minImportance:
        record.minImportance === "important" || record.minImportance === "critical"
          ? record.minImportance
          : "any",
    };
  } catch {
    return { ...defaultNewsFilters };
  }
};
