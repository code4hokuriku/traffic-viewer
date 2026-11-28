# Traffic Viewer

全国の常時観測点（国管理道路）の日交通量を分析・可視化する Web アプリです。

**▶ https://code4hokuriku.github.io/traffic-viewer/**

![Traffic Viewer の画面](docs/screenshot.png)

## 機能

- 車種（全車／小型／大型／車種判別不能）・方向・地域・道路種別・観測方式・期間で絞り込み
- 交通量指数（各地点の全期間平均＝100）の推移と、1年前（364日前・曜日一致）との比較
- 曜日別・地域別の集計、日別カレンダー
- 観測点マップ（平均交通量／増減率／大型車比率）と観測点ごとの詳細
- 観測点ランキング（並べ替え・検索）
- URL パラメータで初期条件を指定（例: `?veh=l&dir=u&region=84`）

## データ

- 出典: [JARTIC オープン交通データ](https://www.jartic-open-traffic.org/)（日本道路交通情報センター）
- 日次集計: [code4fukui/opentraffic](https://github.com/code4fukui/opentraffic) の `data_processed/`
- 日交通量は、方向ごとに `交通量 × 288 / 有効数`（交通量が空欄でなかった 5分枠数）で 1日分に換算した推定値です。有効数が 75% 未満の日は欠測として扱います。

`data/traffic.json` は GitHub Actions（`.github/workflows/daily-update.yml`）で毎日 4:30 JST に更新されます。

## ローカルで動かす

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/code4fukui/opentraffic.git src_repo
git -C src_repo sparse-checkout set data_processed
node preprocess.js          # → data/traffic.json
python3 -m http.server 8000 # → http://localhost:8000/
```

## ライセンス

アプリケーションのソースコードは [MIT License](LICENSE) です。

`data/traffic.json` は JARTIC オープン交通データを加工したものです。利用にあたっては、出典元の [JARTIC オープン交通データ](https://www.jartic-open-traffic.org/) の利用条件に従ってください。
