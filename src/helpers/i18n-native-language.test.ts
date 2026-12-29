import { expect, mock, spyOn, test } from "bun:test";

test("the native side receives the language at startup and on every change", async () => {
  const invokes: Array<{ command: string; args?: unknown }> = [];
  let failure: string | undefined;
  mock.module("@tauri-apps/api/core", () => ({
    invoke: async (command: string, args?: unknown) => {
      invokes.push({ command, args });
      if (failure) throw failure;
    },
  }));
  const consoleError = spyOn(console, "error").mockImplementation(() => {});

  try {
    // The query gives this test its own copy, so the startup call is always seen.
    const { changeLanguage, language } = await import("./i18n?native-language");
    await Bun.sleep(0);
    expect(["en", "es", "pt"]).toContain(language());
    expect(invokes).toEqual([{ command: "set_language", args: { language: language() } }]);

    changeLanguage("es");
    await Bun.sleep(0);
    expect(invokes.slice(1)).toEqual([{ command: "set_language", args: { language: "es" } }]);
    expect(consoleError).not.toHaveBeenCalled();

    failure = "unsupported language";
    changeLanguage("en");
    await Bun.sleep(0);
    expect(invokes.slice(2)).toEqual([{ command: "set_language", args: { language: "en" } }]);
    expect(language()).toBe("en");
    expect(consoleError).toHaveBeenCalledTimes(1);
  } finally {
    consoleError.mockRestore();
    mock.restore();
  }
});
