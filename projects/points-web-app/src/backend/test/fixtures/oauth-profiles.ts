import { faker } from "@faker-js/faker";
import { Factory } from "fishery";

/**
 * GoogleのIDトークンに入る本人情報のうち、テストで使う項目。
 */
export interface GoogleTestProfile {
  sub: string;
  email: string;
  name: string;
  picture: string;
}

/**
 * GitHubの`/user`が返す本人情報のうち、テストで使う項目。
 */
export interface GitHubTestProfile {
  id: number;
  login: string;
  name: string;
  email: string;
  avatar_url: string;
}

/**
 * Googleの本人情報を作る。
 * `sub`は同じテストファイルの中で重ならない値にする。
 */
export const googleProfileFactory = Factory.define<GoogleTestProfile>(({ sequence }) => ({
  sub: `1098765432100000${sequence}`,
  email: faker.internet.email(),
  name: faker.person.fullName(),
  picture: faker.image.avatar(),
}));

/**
 * GitHubの本人情報を作る。
 * 数値の`id`は同じテストファイルの中で重ならない値にする。
 */
export const githubProfileFactory = Factory.define<GitHubTestProfile>(({ sequence }) => ({
  id: 58_000_000 + sequence,
  login: faker.internet.username(),
  name: faker.person.fullName(),
  email: faker.internet.email(),
  avatar_url: faker.image.avatar(),
}));
