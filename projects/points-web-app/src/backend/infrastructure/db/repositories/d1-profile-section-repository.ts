import type {
  ProfileConnectionItem,
  ProfilePointItem,
  ProfilePointPackages,
  ProfileSectionRepository,
} from "../../../usecases/ports/profile-section-repository";

/**
 * プロフィールのポイント一覧・公式パッケージ・連携情報の区画を、D1から読む。
 * 評価軸ごとの残高・公式パッケージの登録・Accounts連携の表はまだないため、どの利用者も区画の項目を持たない。
 * それぞれの表を作るときに、その区画の読み出しをここへ加える。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export class D1ProfileSectionRepository implements ProfileSectionRepository {
  async listPoints(): Promise<ProfilePointItem[]> {
    return [];
  }

  async findPointPackages(): Promise<ProfilePointPackages> {
    return {
      autoDistributionEnabled: null,
      distributionBasis: null,
      distributionValue: null,
      effectiveAt: null,
      items: [],
    };
  }

  async listConnections(): Promise<ProfileConnectionItem[]> {
    return [];
  }

  async holdsPoints(): Promise<boolean> {
    return false;
  }
}
