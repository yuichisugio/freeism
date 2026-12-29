/** そのまま出してよいHTML。 */
export class Html {
  constructor(private readonly text: string) {}
  toString() {
    return this.text;
  }
}

type Part = Html | string | number | false | null | undefined | Part[];

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

const render = (part: Part): string => {
  if (Array.isArray(part)) return part.map(render).join("");
  if (part instanceof Html) return part.toString();
  if (part === false || part === null || part === undefined) return "";
  return String(part).replace(/[&<>"]/g, (character) => entities[character]!);
};

/**
 * HTMLを組み立てる。
 * 埋め込む文字は、GitHub名などもそのまま渡せるように、すべて置き換える。
 */
export const html = (strings: TemplateStringsArray, ...parts: Part[]) =>
  new Html(strings.reduce((text, string, index) => text + render(parts[index - 1]) + string));
