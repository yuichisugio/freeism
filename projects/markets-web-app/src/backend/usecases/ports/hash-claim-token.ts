/** 落札証明のトークンの平文から、保存と照合に使う鍵付きのハッシュを求める。 */
export type HashClaimToken = (token: string) => string;
