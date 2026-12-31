import { For, createMemo } from "solid-js";
import { type InlinePart, parseReleaseNotes } from "~/helpers/release-notes";

function renderInline(parts: InlinePart[]) {
  return (
    <For each={parts}>
      {(part) => {
        if (part.kind === "strong") return <strong>{part.text}</strong>;
        if (part.kind === "code") return <code class="font-mono">{part.text}</code>;
        return <>{part.text}</>;
      }}
    </For>
  );
}

/**
 * Draws the release notes of the update dialog as real elements: the parser
 * decides the structure and nothing here passes network text through HTML.
 * The text can change while the dialog is open; the component just follows it.
 */
function ReleaseNotes(props: { text: string }) {
  const blocks = createMemo(() => parseReleaseNotes(props.text));
  return (
    <div class="break-words space-y-2">
      <For each={blocks()}>
        {(block) => {
          if (block.kind === "heading") {
            return <h3 class="font-medium">{renderInline(block.content)}</h3>;
          }
          if (block.kind === "paragraph") {
            return <p>{renderInline(block.content)}</p>;
          }
          const items = () => (
            <For each={block.items}>{(item) => <li>{renderInline(item)}</li>}</For>
          );
          return block.ordered ? (
            <ol class="list-decimal space-y-1 pl-4">{items()}</ol>
          ) : (
            <ul class="list-disc space-y-1 pl-4">{items()}</ul>
          );
        }}
      </For>
    </div>
  );
}

export default ReleaseNotes;
