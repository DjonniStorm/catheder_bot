export interface ParserRules {
  cards: string;
  link: string;
  listingTitle: string;
  listingText: string;
  listingDate: string;
  details: { title: string; text: string; date: string };
  pagination: { selector: string; maxPages: number };
}

export const loadParserRules = (sourceUrl: string, cards: string): ParserRules | undefined => {
  if (new URL(sourceUrl).hostname !== "is.ulstu.ru") {
    return undefined;
  }
  return {
    cards,
    link: 'a[href^="/news/view/"]',
    listingTitle: ".card-title",
    listingText: ".card-text",
    listingDate: "time",
    details: { title: "main .view h5", text: "main .view .text-lead", date: "main .view time" },
    pagination: { selector: ".pagination a[href]", maxPages: 2 },
  };
};
