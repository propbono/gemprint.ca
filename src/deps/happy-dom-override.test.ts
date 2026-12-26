// @vitest-environment node
import { createHeadlessEditor } from "@lexical/headless";
import { withDOM } from "@lexical/headless/dom";
import { $generateHtmlFromNodes } from "@lexical/html";
import { Window } from "happy-dom";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

describe("@lexical/headless + happy-dom 21 override compatibility", () => {
  it("provides every DOM API @lexical/headless 0.50 consumes", () => {
    const window = new Window();

    expect(window.document).toBeDefined();
    expect(typeof window.MutationObserver).toBe("function");
    expect(typeof window.DOMParser).toBe("function");
    expect(typeof window.getComputedStyle).toBe("function");
    expect(typeof window.happyDOM.close).toBe("function");

    const style = window.getComputedStyle(window.document.createElement("div"));
    expect(style).toBeDefined();

    window.happyDOM.close();
  });

  it("converts a Lexical editor state to HTML through withDOM", () => {
    const editor = createHeadlessEditor();

    const html = withDOM(() => {
      editor.update(
        () => {
          const paragraph = $createParagraphNode();
          paragraph.append($createTextNode("Hello, Gemprint!"));
          $getRoot().append(paragraph);
        },
        { discrete: true }
      );
      return editor.read(() => $generateHtmlFromNodes(editor, null));
    });

    expect(html).toContain("<p");
    expect(html).toContain("Hello, Gemprint!");
  });
});
