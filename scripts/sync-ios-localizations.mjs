import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDirectory = path.join(root, "src-tauri", "apple");
const targetDirectory = path.join(root, "src-tauri", "gen", "apple");

export const LANGUAGES = ["en", "pt", "es"];
export const LOCALIZATION_KEY = "NSLocalNetworkUsageDescription";
export const LOCALIZATION_FILE = "InfoPlist.strings";

function objectId(kind, language = "") {
  return createHash("sha256")
    .update(`dukto-apple-localization:${kind}:${language}`)
    .digest("hex")
    .slice(0, 24)
    .toUpperCase();
}

function fileReferenceId(language) {
  return objectId("file-reference", language);
}

function variantGroupId() {
  return objectId("variant-group");
}

function buildFileId() {
  return objectId("build-file");
}

function fail(message) {
  throw new Error(`sync-ios-localizations: ${message}`);
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

function insertBeforeOnce(text, marker, insertion, what) {
  if (countOccurrences(text, marker) !== 1)
    fail(`expected one ${what} marker, found ${countOccurrences(text, marker)}`);
  return text.replace(marker, `${insertion}${marker}`);
}

function readLocalizedText(content, language) {
  const pattern = new RegExp(`"${LOCALIZATION_KEY}"\\s*=\\s*"([^"]*)";`, "g");
  const matches = [...content.matchAll(pattern)];
  if (matches.length !== 1) {
    fail(
      `src-tauri/apple/${language}.lproj/${LOCALIZATION_FILE} must contain exactly one "${LOCALIZATION_KEY}" entry`,
    );
  }
  const value = matches[0][1];
  if (!value)
    fail(
      `src-tauri/apple/${language}.lproj/${LOCALIZATION_FILE} has an empty "${LOCALIZATION_KEY}" value`,
    );
  return value;
}

async function loadSources(source) {
  const contents = new Map();
  for (const language of LANGUAGES) {
    const file = path.join(source, `${language}.lproj`, LOCALIZATION_FILE);
    let content;
    try {
      content = await readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT")
        fail(`missing Apple localization source: ${path.relative(root, file) || file}`);
      throw error;
    }
    readLocalizedText(content, language);
    contents.set(language, content);
  }
  return contents;
}

function blockBetween(text, startMarker, endMarker, what) {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker, start);
  if (start === -1 || end === -1) fail(`missing ${what}`);
  return { start, end, body: text.slice(start, end) };
}

function appendListEntry(text, listOpen, entry) {
  const close = text.indexOf(");", listOpen);
  if (close === -1) fail("list has no closing );");
  const newline = text.lastIndexOf("\n", close);
  if (newline <= listOpen) fail("list has no entry line before its closing );");
  return text.slice(0, newline + 1) + entry + text.slice(newline + 1);
}

function addToKnownRegions(text) {
  const { body } = blockBetween(text, "knownRegions = (", ");", "knownRegions");
  const present = new Set([...body.matchAll(/^\s*([A-Za-z-]+),/gm)].map((match) => match[1]));
  let patched = text;
  for (const language of LANGUAGES) {
    if (present.has(language)) continue;
    patched = appendListEntry(
      patched,
      patched.indexOf("knownRegions = ("),
      `\t\t\t\t${language},\n`,
    );
  }
  return patched;
}

function addToResourcesPhase(text, buildId) {
  const { start, end } = blockBetween(
    text,
    "/* Begin PBXResourcesBuildPhase section */",
    "/* End PBXResourcesBuildPhase section */",
    "PBXResourcesBuildPhase section",
  );
  const section = text.slice(start, end);
  const filesStart = section.indexOf("files = (");
  if (filesStart === -1) fail("PBXResourcesBuildPhase has no files list");
  if (section.includes(buildId)) return text;
  const patchedSection = appendListEntry(
    section,
    filesStart,
    `\t\t\t\t${buildId} /* ${LOCALIZATION_FILE} in Resources */,\n`,
  );
  return text.slice(0, start) + patchedSection + text.slice(end);
}

function addToMainGroup(text, variantId) {
  const mainGroup = text.match(/\bmainGroup = ([A-F0-9]{24,32});/);
  if (!mainGroup) fail("PBXProject has no mainGroup");
  const groupId = mainGroup[1];
  const anchor = `\t\t${groupId} = {`;
  const groupStart = text.indexOf(anchor);
  if (groupStart === -1) fail(`mainGroup ${groupId} has no PBXGroup definition`);
  const childrenStart = text.indexOf("children = (", groupStart);
  if (childrenStart === -1) fail("mainGroup has no children list");
  const childrenEnd = text.indexOf(");", childrenStart);
  if (childrenEnd === -1) fail("mainGroup has no children list");
  if (text.slice(childrenStart, childrenEnd).includes(variantId)) return text;
  return appendListEntry(text, childrenStart, `\t\t\t\t${variantId} /* ${LOCALIZATION_FILE} */,\n`);
}

function insertFileReferences(text) {
  const entries = LANGUAGES.map(
    (language) =>
      `\t\t${fileReferenceId(language)} /* ${language} */ = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = ${language}; path = ${language}.lproj/${LOCALIZATION_FILE}; sourceTree = "<group>"; };\n`,
  ).join("");
  return insertBeforeOnce(
    text,
    "/* End PBXFileReference section */",
    entries,
    "PBXFileReference section end",
  );
}

function insertBuildFile(text) {
  const entry = `\t\t${buildFileId()} /* ${LOCALIZATION_FILE} in Resources */ = {isa = PBXBuildFile; fileRef = ${variantGroupId()} /* ${LOCALIZATION_FILE} */; };\n`;
  return insertBeforeOnce(
    text,
    "/* End PBXBuildFile section */",
    entry,
    "PBXBuildFile section end",
  );
}

function insertVariantGroup(text) {
  const children = LANGUAGES.map(
    (language) => `\t\t\t\t${fileReferenceId(language)} /* ${language} */,\n`,
  ).join("");
  const object = `\t\t${variantGroupId()} /* ${LOCALIZATION_FILE} */ = {\n\t\t\tisa = PBXVariantGroup;\n\t\t\tchildren = (\n${children}\t\t\t);\n\t\t\tname = ${LOCALIZATION_FILE};\n\t\t\tsourceTree = "<group>";\n\t\t};\n`;
  if (text.includes("/* Begin PBXVariantGroup section */")) {
    return insertBeforeOnce(
      text,
      "/* End PBXVariantGroup section */",
      object,
      "PBXVariantGroup section end",
    );
  }
  const section = `/* Begin PBXVariantGroup section */\n${object}/* End PBXVariantGroup section */\n\n`;
  return insertBeforeOnce(
    text,
    "/* Begin XCBuildConfiguration section */",
    section,
    "XCBuildConfiguration section",
  );
}

function verifyPatched(text) {
  for (const language of LANGUAGES) {
    if (!text.includes(fileReferenceId(language)))
      fail(`patched project is missing the ${language} file reference`);
  }
  if (!text.includes(variantGroupId()))
    fail("patched project is missing the InfoPlist.strings variant group");
  if (!text.includes(buildFileId()))
    fail("patched project is missing the InfoPlist.strings build file");
  const { body } = blockBetween(text, "knownRegions = (", ");", "knownRegions");
  for (const language of LANGUAGES) {
    if (!new RegExp(`^\\s*${language},`, "m").test(body))
      fail(`patched project knownRegions is missing ${language}`);
  }
}

function patchProject(original) {
  const variantCount = countOccurrences(original, `name = ${LOCALIZATION_FILE};`);
  if (variantCount > 1)
    fail(`found ${variantCount} InfoPlist.strings variant groups; expected at most one`);
  if (variantCount === 1) {
    if (!original.includes("isa = PBXVariantGroup;")) {
      fail("found an InfoPlist.strings entry that is not a PBXVariantGroup");
    }
    for (const language of LANGUAGES) {
      if (!original.includes(fileReferenceId(language))) {
        fail(`existing InfoPlist.strings variant group is missing the ${language} file reference`);
      }
    }
    if (!original.includes(buildFileId()))
      fail("existing InfoPlist.strings variant group has no Resources build file");
    const { body } = blockBetween(original, "knownRegions = (", ");", "knownRegions");
    for (const language of LANGUAGES) {
      if (!new RegExp(`^\\s*${language},`, "m").test(body)) {
        fail(`existing InfoPlist.strings variant group has knownRegions missing ${language}`);
      }
    }
    return { text: original, changed: false };
  }
  const stray = [variantGroupId(), buildFileId(), ...LANGUAGES.map(fileReferenceId)].find((id) =>
    original.includes(id),
  );
  if (stray) fail(`project already contains localization object ${stray} without a variant group`);

  let patched = insertFileReferences(original);
  patched = insertBuildFile(patched);
  patched = insertVariantGroup(patched);
  patched = addToKnownRegions(patched);
  patched = addToResourcesPhase(patched, buildFileId());
  patched = addToMainGroup(patched, variantGroupId());
  verifyPatched(patched);
  return { text: patched, changed: patched !== original };
}

export async function syncIosLocalizations(source = sourceDirectory, target = targetDirectory) {
  const projectPath = path.join(target, "dukto.xcodeproj", "project.pbxproj");
  let original;
  try {
    original = await readFile(projectPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  const contents = await loadSources(source);
  const patched = patchProject(original);
  for (const language of LANGUAGES) {
    const directory = path.join(target, `${language}.lproj`);
    await mkdir(directory, { recursive: true });
    const destination = path.join(directory, LOCALIZATION_FILE);
    let existing;
    try {
      existing = await readFile(destination, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (existing !== contents.get(language)) await writeFile(destination, contents.get(language));
  }
  if (patched.changed) await writeFile(projectPath, patched.text);
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const synced = await syncIosLocalizations();
    if (synced)
      console.log("Synchronized iOS InfoPlist.strings localizations from src-tauri/apple");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
