import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import * as v from "valibot";

import { findAmountTextIssue } from "../../../shared/utils/amount-text";
import {
  AUTO_DISTRIBUTION_TARGET_LIMIT,
  DISTRIBUTION_BASES,
} from "../../domain/auto-distribution/auto-distribution-setting";
import { parseAmount } from "../../domain/money/amount";
import { replaceAutoDistributionSetting } from "../../usecases/auto-distribution/replace-auto-distribution-setting";
import type { AutoDistributionSettingRepository } from "../../usecases/ports/auto-distribution-setting-repository";
import type { LogWriter } from "../../usecases/ports/log-writer";
import type { PointPackageRepository } from "../../usecases/ports/point-package-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { successResponse } from "../success-response";

/**
 * 自動分配の設定の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface AutoDistributionSettingRouteDependencies {
  createAutoDistributionSettingRepository: (env: Env) => AutoDistributionSettingRepository;
  createPointPackageRepository: (env: Env) => PointPackageRepository;
  logWriter: LogWriter;
}

/**
 * 分配する割合または固定額。
 * 金額の文字列と同じ書式と桁数を検査してから十進数へ変え、0以上に限る。
 * 割合の上限は、決め方と合わせて検査する。
 */
const distributionValueSchema = v.pipe(
  v.string(),
  v.check((text) => findAmountTextIssue(text) === null),
  v.transform(parseAmount),
  v.check((value) => value.isGreaterThanOrEqualTo(0)),
);

/**
 * 登録する公式パッケージと配分割合。
 * 配分割合は正の安全整数とする。
 */
const targetSchema = v.object({
  pointPackageId: v.pipe(v.string(), v.nonEmpty()),
  weight: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});

/**
 * 設定の保存が受け付ける本文。
 * 登録は0〜100件とし、同じパッケージを重ねて指定した2件目以降の要素を入力エラーの項目とする。
 * 決め方と値は組で指定し、有効にするときは必須とする。
 * 有効にできるのは登録が1件以上のときだけとし、`PERCENT`の値は100以下とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
const settingSchema = v.pipe(
  v.object({
    enabled: v.boolean(),
    distributionBasis: v.optional(v.picklist(DISTRIBUTION_BASES)),
    distributionValue: v.optional(distributionValueSchema),
    targets: v.pipe(
      v.array(targetSchema),
      v.maxLength(AUTO_DISTRIBUTION_TARGET_LIMIT),
      v.checkItems(
        (target, index, targets) =>
          targets.findIndex((other) => other.pointPackageId === target.pointPackageId) === index,
      ),
    ),
  }),
  v.forward(
    v.check(
      (setting) =>
        (setting.distributionBasis === undefined) === (setting.distributionValue === undefined),
    ),
    ["distributionValue"],
  ),
  v.forward(
    v.check((setting) => !setting.enabled || setting.distributionBasis !== undefined),
    ["distributionBasis"],
  ),
  v.forward(
    v.check((setting) => !setting.enabled || setting.targets.length > 0),
    ["targets"],
  ),
  v.forward(
    v.check(
      (setting) =>
        setting.distributionBasis !== "PERCENT" ||
        setting.distributionValue === undefined ||
        setting.distributionValue.isLessThanOrEqualTo(100),
    ),
    ["distributionValue"],
  ),
);

/**
 * 本人の公式パッケージ・自動分配の設定の経路を作る。
 * 本人認証とし、退会済みの本人は共通の処理が拒否する。
 * 現在の設定は、利用者のプロフィールの取得で返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージ自動分配の設定のapi
 * @see ./auto-distribution-setting-routes.worker.test.ts
 */
export function createAutoDistributionSettingRoutes(
  dependencies: AutoDistributionSettingRouteDependencies,
) {
  // operationId: replaceAutoDistributionSetting
  return new Hono<V1Env>().put(
    "/me/auto-distribution-setting",
    jsonBody(),
    sValidator("json", settingSchema, validationHook),
    async (c) => {
      const { enabled, distributionBasis, distributionValue, targets } = c.req.valid("json");
      const data = await replaceAutoDistributionSetting(
        {
          autoDistributionSettings: dependencies.createAutoDistributionSettingRepository(c.env),
          pointPackages: dependencies.createPointPackageRepository(c.env),
          logWriter: dependencies.logWriter,
        },
        {
          userId: sessionUserOf(c).id,
          settings: {
            enabled,
            distributionBasis: distributionBasis ?? null,
            distributionValue: distributionValue ?? null,
            targets,
          },
          audit: auditContextOf(c),
        },
      );
      return successResponse(c, data);
    },
  );
}
