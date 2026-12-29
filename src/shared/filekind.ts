/** Which changed files matter for "what does this affect?". A file the map cites always counts, whatever it is. */

export type FileKind = "code" | "test" | "other";

const OTHER_EXT = /\.(md|mdx|markdown|rst|adoc|txt|pdf|docx?|css|scss|sass|less|styl|png|jpe?g|gif|svg|webp|avif|ico|bmp|mp4|webm|mp3|wav|woff2?|ttf|otf|eot|map|snap|lock|log)$/i;
const OTHER_NAME = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum|licen[cs]e|notice|authors|codeowners|\.gitignore|\.gitattributes|\.editorconfig|\.prettierrc[^/]*|\.prettierignore|\.eslintignore|\.dockerignore|\.ds_store)$/i;
const OTHER_DIR = /(^|\/)(docs|node_modules|dist|build|coverage|__generated__|generated|\.next|\.github|\.vscode|\.idea)\//i;
const GENERATED = /(\.min\.(js|css)|\.generated\.\w+|\.gen\.\w+|_pb2(_grpc)?\.pyi?|\.pb\.go|\.g\.dart|\.d\.ts)$/i;
const TEST = /(^|\/)(tests?|__tests__|e2e|spec|cypress|fixtures|__mocks__)\/|\.(test|spec|cy|stories)\.\w+$|(^|\/)(test_[^/]*|[^/]*_test|conftest|tests)\.\w+$/i;

/** `docs/`, `*.sql`, `apps/legacy/**`. A pattern without "/" matches the name in any folder. */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/\\/g, "/").replace(/^\.?\//, "");
  if (g.endsWith("/")) g += "**";
  const body = g.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]]/g, (m) => (m === "**/" ? "(?:[^/]+/)*" : m === "**" ? ".*" : m === "*" ? "[^/]*" : m === "?" ? "[^/]" : `\\${m}`));
  return new RegExp(`${g.includes("/") ? "^" : "(?:^|/)"}${body}$`);
}

export function fileKinds(ignore: readonly string[] = []): (file: string) => FileKind {
  const mine = ignore.filter((g) => g.trim()).map(globToRegExp);
  return (file) => {
    if (mine.some((r) => r.test(file))) return "other";
    if (TEST.test(file)) return "test";
    return OTHER_EXT.test(file) || OTHER_NAME.test(file) || OTHER_DIR.test(file) || GENERATED.test(file) ? "other" : "code";
  };
}
