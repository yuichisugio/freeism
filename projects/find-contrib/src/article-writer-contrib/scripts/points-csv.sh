#!/bin/bash

#--------------------------------------
# Pointsの直接評価に登録するCSVを出すファイル
#--------------------------------------

set -euo pipefail

#--------------------------------------
# 1人を1行にし、1,000行ごとにpoints-1.csv、points-2.csvと分けて出す関数
# 点が0の人は出さない
# 仕様: docs/specification/v0.2/scripts-and-site.ja.md の「Pointsに登録するCSV」
#--------------------------------------
function write_points_csv() {

  # 引数
  local INPUT_PATH="$1" OUTPUT_PATH="$2" MONTH="$3" CRITERION_ID="$4"
  local HEADER='"recipientProfileUrl","recipientAccountsOrigin","recipientAccountsUserId","recipientProvider","recipientProviderAccountId","recipientProviderUsername","evaluationCriterionId","amount","evaluationAt","memo"'

  jq -r \
    --arg month "$MONTH" \
    --arg criterion_id "$CRITERION_ID" \
    '
      ("article-writer-contrib " + (.meta.search_names | join(", "))) as $memo
      | .data.user[]
      | (.contribution_point | round) as $amount
      | select($amount != 0)
      | ["https://zenn.dev/" + .username, "", "", "", "", "", $criterion_id, $amount, $month, $memo]
      | @csv
    ' "$INPUT_PATH" |
    awk -v header="$HEADER" -v path="$OUTPUT_PATH" '
      NR % 1000 == 1 { file = path "/points-" ++count ".csv"; print header >file }
      { print >file }
      END { print "Pointsに登録するCSV: " NR "人、" count + 0 "ファイル" }
    '
}
