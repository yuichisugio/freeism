#!/usr/bin/env node
// GitHubの代わりに、FAKE_GITHUBのJSONから答えるgh。
// GraphQLと同じく、問い合わせに書いた項目だけを返す。
import { appendFileSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args[0] === "auth") process.exit(0);

const fields = {};
args.forEach((arg, index) => {
  if (arg !== "-f" && arg !== "-F") return;
  const [, name, value] = args[index + 1].match(/^([^=]+)=([\s\S]*)$/);
  fields[name] = value;
});
const { query } = fields;
const github = JSON.parse(readFileSync(process.env.FAKE_GITHUB, "utf8"));

/** 問い合わせに書いていない項目を除く。 */
const pick = (value) => {
  if (Array.isArray(value)) return value.map(pick);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => new RegExp(`\\b${key}\\b`).test(query))
      .map(([key, child]) => [key, pick(child)]),
  );
};
/** 1ページに収まる一覧。 */
const connection = (nodes = []) => ({
  totalCount: nodes.length,
  pageInfo: { hasNextPage: false, endCursor: null },
  nodes: pick(nodes),
});
const reply = (data) => {
  const body = { data };
  console.log(JSON.stringify(args.includes("--slurp") ? [body] : body));
};

if (query.includes("rateLimit")) {
  console.log(5000);
} else if (query.includes("history(")) {
  reply({ repository: { ref: { target: { history: connection(github.commits) } } } });
} else if (query.includes("ref(qualifiedName")) {
  console.log(fields.qualified === "refs/heads/main");
} else if (query.includes("sponsorshipsAsMaintainer")) {
  reply({ repositoryOwner: { sponsorshipsAsMaintainer: connection(github.sponsors) } });
} else if (fields.node_id) {
  const [, name] = query.match(/(\w+)\(\s*first: \$perPage/);
  appendFileSync(process.env.FAKE_GITHUB_LOG, `${fields.node_id} ${name}\n`);
  const { [name]: nodes, ...node } = github.nodes[fields.node_id] ?? {};
  reply({ node: { ...pick(node), [name]: connection(nodes) } });
} else {
  const [, name] = query.match(/(\w+)\(\s*first: \$perPage/) ?? [];
  reply({ repository: { ...pick(github.repository), ...(name && { [name]: connection(github[name]) }) } });
}
