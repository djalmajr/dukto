import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncIosLocalizations } from "./sync-ios-localizations.mjs";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

const MAIN_GROUP = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const EXPECTED: Record<string, string> = {
  en: "Dukto needs access to your local network to discover and transfer files with nearby devices.",
  pt: "O Dukto precisa acessar a rede local para encontrar aparelhos próximos e trocar arquivos com eles.",
  es: "Dukto necesita acceder a la red local para encontrar dispositivos cercanos e intercambiar archivos con ellos.",
};

function stringsFile(language: string, key = "NSLocalNetworkUsageDescription", value?: string) {
  return `"${key}" = "${value ?? EXPECTED[language]}";\n`;
}

function freshProject() {
  return `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tobjects = {
/* Begin PBXBuildFile section */
\t\t11111111111111111111111111111111 /* dummy in Resources */ = {isa = PBXBuildFile; fileRef = 22222222222222222222222222222222 /* dummy */; };
/* End PBXBuildFile section */

/* Begin PBXFileReference section */
\t\t22222222222222222222222222222222 /* dummy */ = {isa = PBXFileReference; path = dummy.txt; sourceTree = "<group>"; };
/* End PBXFileReference section */

/* Begin PBXGroup section */
\t\t${MAIN_GROUP} = {
\t\t\tisa = PBXGroup;
\t\t\tchildren = (
\t\t\t\t22222222222222222222222222222222 /* dummy */,
\t\t\t);
\t\t\tsourceTree = "<group>";
\t\t};
/* End PBXGroup section */

/* Begin PBXProject section */
\t\t33333333333333333333333333333333 /* Project object */ = {
\t\t\tisa = PBXProject;
\t\t\tattributes = {
\t\t\t\tLastUpgradeCheck = 1430;
\t\t\t};
\t\t\tdevelopmentRegion = en;
\t\t\tknownRegions = (
\t\t\t\tBase,
\t\t\t\ten,
\t\t\t);
\t\t\tmainGroup = ${MAIN_GROUP};
\t\t};
/* End PBXProject section */

/* Begin PBXResourcesBuildPhase section */
\t\t44444444444444444444444444444444 /* Resources */ = {
\t\t\tisa = PBXResourcesBuildPhase;
\t\t\tfiles = (
\t\t\t\t11111111111111111111111111111111 /* dummy in Resources */,
\t\t\t);
\t\t};
/* End PBXResourcesBuildPhase section */

/* Begin XCBuildConfiguration section */
\t\t55555555555555555555555555555555 /* debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tname = debug;
\t\t};
/* End XCBuildConfiguration section */
\t};
\trootObject = 33333333333333333333333333333333;
}
`;
}

async function makeFixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "dukto-ios-localizations-"));
  temporaryDirectories.push(directory);
  const source = path.join(directory, "source");
  const target = path.join(directory, "gen", "apple");
  for (const language of Object.keys(EXPECTED)) {
    await mkdir(path.join(source, `${language}.lproj`), { recursive: true });
    await writeFile(
      path.join(source, `${language}.lproj`, "InfoPlist.strings"),
      stringsFile(language),
    );
  }
  await mkdir(path.join(target, "dukto.xcodeproj"), { recursive: true });
  const projectPath = path.join(target, "dukto.xcodeproj", "project.pbxproj");
  await writeFile(projectPath, freshProject());
  return { directory, source, target, projectPath };
}

async function readProject(projectPath: string) {
  return readFile(projectPath, "utf8");
}

test("adds the InfoPlist.strings variant group and copies all three languages", async () => {
  // Mutation captured: dropping the variant group, a language, or the Resources entry leaves the prompt unlocalized.
  const { source, target, projectPath } = await makeFixture();

  expect(await syncIosLocalizations(source, target)).toBe(true);

  const project = await readProject(projectPath);
  expect(project).toContain("isa = PBXVariantGroup;");
  expect(project).toContain("name = InfoPlist.strings;");
  for (const language of Object.keys(EXPECTED)) {
    expect(project).toContain(`path = ${language}.lproj/InfoPlist.strings`);
    expect(project).toMatch(new RegExp(`^\\t{4}${language},$`, "m"));
    expect(
      await readFile(path.join(target, `${language}.lproj`, "InfoPlist.strings"), "utf8"),
    ).toBe(stringsFile(language));
  }
  const resourcesSection = project.slice(
    project.indexOf("/* Begin PBXResourcesBuildPhase section */"),
    project.indexOf("/* End PBXResourcesBuildPhase section */"),
  );
  expect(resourcesSection).toContain("/* InfoPlist.strings in Resources */");
  expect(project.match(/name = InfoPlist\.strings;/g)).toHaveLength(1);
});

test("second run changes nothing", async () => {
  const { source, target, projectPath } = await makeFixture();
  expect(await syncIosLocalizations(source, target)).toBe(true);
  const projectAfterFirst = await readProject(projectPath);
  const copied = new Map<string, string>();
  for (const language of Object.keys(EXPECTED)) {
    copied.set(
      language,
      await readFile(path.join(target, `${language}.lproj`, "InfoPlist.strings"), "utf8"),
    );
  }

  expect(await syncIosLocalizations(source, target)).toBe(true);

  expect(await readProject(projectPath)).toBe(projectAfterFirst);
  for (const language of Object.keys(EXPECTED)) {
    expect(
      await readFile(path.join(target, `${language}.lproj`, "InfoPlist.strings"), "utf8"),
    ).toBe(copied.get(language));
  }
});

test("returns false when no iPhone project exists", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "dukto-ios-localizations-empty-"));
  temporaryDirectories.push(directory);
  const source = path.join(directory, "source");
  const target = path.join(directory, "gen", "apple");

  expect(await syncIosLocalizations(source, target)).toBe(false);
  expect(existsSync(target)).toBe(false);
});

test("fails when the project exists but has no Resources build phase", async () => {
  const { source, target, projectPath } = await makeFixture();
  const original = await readProject(projectPath);
  await writeFile(
    projectPath,
    original.replace(
      /\/\* Begin PBXResourcesBuildPhase section \*\/[\s\S]*?\/\* End PBXResourcesBuildPhase section \*\/\n/,
      "",
    ),
  );

  await expect(syncIosLocalizations(source, target)).rejects.toThrow(/PBXResourcesBuildPhase/);
  expect(existsSync(path.join(target, "en.lproj"))).toBe(false);
});

test("fails when a language source is missing", async () => {
  const { source, target, projectPath } = await makeFixture();
  const original = await readProject(projectPath);
  await rm(path.join(source, "es.lproj"), { recursive: true });

  await expect(syncIosLocalizations(source, target)).rejects.toThrow(
    /missing Apple localization source/,
  );
  expect(await readProject(projectPath)).toBe(original);
  expect(existsSync(path.join(target, "en.lproj"))).toBe(false);
});

test("fails when the key is misspelled", async () => {
  const { source, target, projectPath } = await makeFixture();
  const original = await readProject(projectPath);
  await writeFile(
    path.join(source, "pt.lproj", "InfoPlist.strings"),
    stringsFile("pt", "NSLocalNetworkUsageDescripton"),
  );

  await expect(syncIosLocalizations(source, target)).rejects.toThrow(/must contain exactly one/);
  expect(await readProject(projectPath)).toBe(original);
  expect(existsSync(path.join(target, "pt.lproj"))).toBe(false);
});

describe("stops when a reference to the texts is gone", () => {
  const broken: [name: string, from: RegExp, to: string, message: RegExp][] = [
    [
      "from the Resources phase",
      /^\t{4}\w+ \/\* InfoPlist\.strings in Resources \*\/,\n/m,
      "",
      /not in the Resources phase/,
    ],
    [
      "from the main group",
      /^\t{4}\w+ \/\* InfoPlist\.strings \*\/,\n/m,
      "",
      /not in the main group/,
    ],
    ["from the group of the texts", /^\t{4}\w+ \/\* es \*\/,\n/m, "", /group has no es file/],
    ["to the file of a language", /^\t\t\w+ \/\* pt \*\/ = .*\n/m, "", /missing the pt file/],
    [
      "to the build file",
      /^\t\t\w+ \/\* InfoPlist\.strings in Resources \*\/ = .*\n/m,
      "",
      /no build/,
    ],
    ["from the known regions", /^\t{4}es,\n/m, "", /knownRegions has no es/],
  ];

  for (const [name, from, to, message] of broken) {
    test(name, async () => {
      const { source, target, projectPath } = await makeFixture();
      await syncIosLocalizations(source, target);
      const project = await readProject(projectPath);
      expect(project).toMatch(from);
      await writeFile(projectPath, project.replace(from, to));

      await expect(syncIosLocalizations(source, target)).rejects.toThrow(message);
    });
  }

  test("before the first change, when the Resources phase has no list", async () => {
    const { source, target, projectPath } = await makeFixture();
    const project = freshProject().replace(/\t{3}files = \([^)]*\);\n/, "");
    await writeFile(projectPath, project);

    await expect(syncIosLocalizations(source, target)).rejects.toThrow(/no files list/);
    expect(await readProject(projectPath)).toBe(project);
  });

  test("with two Resources phases, because one of them is not of the app", async () => {
    const { source, target, projectPath } = await makeFixture();
    const project = freshProject().replace(
      "/* Begin PBXResourcesBuildPhase section */\n",
      "$&\t\t66666666666666666666666666666666 /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t);\n\t\t};\n",
    );
    await writeFile(projectPath, project);

    await expect(syncIosLocalizations(source, target)).rejects.toThrow(/found 2/);
    expect(await readProject(projectPath)).toBe(project);
  });
});

describe("single source", () => {
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));

  function read(relativePath: string) {
    return readFileSync(path.join(repoRoot, relativePath), "utf8");
  }

  test("apple files carry the exact texts and the English fallback is unchanged", async () => {
    for (const [language, expected] of Object.entries(EXPECTED)) {
      const content = await readFile(
        path.join(repoRoot, `src-tauri/apple/${language}.lproj/InfoPlist.strings`),
        "utf8",
      );
      expect(content.match(/"NSLocalNetworkUsageDescription"/g)).toHaveLength(1);
      expect(content).toContain(`"NSLocalNetworkUsageDescription" = "${expected}";`);
    }
    for (const plist of ["src-tauri/Info.ios.plist", "src-tauri/Info.mas.plist"]) {
      expect(read(plist)).toMatch(
        new RegExp(
          `<key>NSLocalNetworkUsageDescription</key>\\s*<string>${EXPECTED.en.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</string>`,
        ),
      );
    }
  });

  test("macOS bundle files point at the same sources in Contents/Resources", async () => {
    const macos = JSON.parse(read("src-tauri/tauri.macos.conf.json"));
    expect(macos.bundle.macOS.files).toEqual({
      "Resources/en.lproj/InfoPlist.strings": "apple/en.lproj/InfoPlist.strings",
      "Resources/es.lproj/InfoPlist.strings": "apple/es.lproj/InfoPlist.strings",
      "Resources/pt.lproj/InfoPlist.strings": "apple/pt.lproj/InfoPlist.strings",
    });
    for (const source of Object.values(macos.bundle.macOS.files) as string[]) {
      expect(existsSync(path.join(repoRoot, "src-tauri", source))).toBe(true);
    }
    expect(read("src-tauri/tauri.conf.json")).toContain("node scripts/sync-ios-localizations.mjs");
  });
});
