import { expect, test } from "bun:test";
import { pageLanguage } from "./page-language";

test("the page tells that its Portuguese is from Brazil", () => {
  expect(pageLanguage("pt")).toBe("pt-BR");
  expect(pageLanguage("en")).toBe("en");
  expect(pageLanguage("es")).toBe("es");
});
