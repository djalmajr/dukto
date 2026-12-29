/** The language tag of the page. A screen reader picks the voice from it. */
export function pageLanguage(language: string) {
  return language === "pt" ? "pt-BR" : language;
}
