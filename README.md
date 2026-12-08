# game003 — 服を着て動く人のポリゴン

人のポリゴンモデルを作り、服を着せ、動かすためのプロジェクトです。
Three.js を使い、「服を着た人が動く」ことが理論的にどこまでできるかを探ります。

game002（一指組手）の延長ではなく、新しく作り直すプロジェクトです。game002 は参考としてだけ使います。

## 考え方

- 服は腕や腰に貼り付けるのではなく、骨格の「ハンガー」に掛ける。
- ハンガーになるのは、筋肉の薄い骨の稜線（鎖骨・肩峰・肩甲棘、首の付け根、骨盤のライン）。
- 最初の目標は「上半身の幽霊」。肩甲骨・鎖骨・胸郭でできたハンガーに服を掛け、袖に腕を通す。皮膚や筋肉はまだ付けない。
- 筋肉の厚みは、あとから重ねる層として扱う。

## 中身

| フォルダ | 内容 |
| --- | --- |
| [design/upperbody/](design/upperbody/index.html) | 上半身骨格の設計図（2D）。肩甲骨・鎖骨・胸郭のハンガーと服の掛け方 |
| [design/head/](design/head/index.html) | 頭の設計図（2D）。頭蓋・顎・首の関節 |
| [design/lowerbody/](design/lowerbody/index.html) | 腰から下の設計図（2D）。骨盤・脚・足、腰のハンガー、ズボン・スカート・袴 |
| [design/arms/](design/arms/index.html) | 腕と手の設計図（2D）。前腕のねじれ、握り・人差し指・親指の3値の手、袖と袖口 |
| [three/skeleton/](three/skeleton/index.html) | 上半身の幽霊 3D骨格。Three.js による骨格だけのモデル（`skel.js` がリグ本体） |
| [three/fullbody/](three/fullbody/index.html) | 全身の 3D骨格。上半身の幽霊に頭蓋・下顎・骨盤・脚・足・前腕のねじれ・手を足したもの（`body.js` がリグ本体、`app.js` が操作盤とデモ動作） |
| [three/accessories/](three/accessories/index.html) | 全身の骨格に付ける靴・手袋・帽子（髪）・仮面。骨に固定した殻で、関節をまたぐところ（母趾球・指・手首）だけ曲げる。`gear.js` の `ITEMS` に足せば品目が増える。リグは `../fullbody/body.js` をそのまま使う |

## 見かた

どのページもビルド不要の HTML で、ブラウザで開くだけで見られます。
3D 骨格は Three.js を CDN（jsDelivr）から読み込み、`skel.js` を ES モジュールとして読むため、
ファイルを直接開くのではなくローカルサーバー経由で開いてください。

```sh
python3 -m http.server 8000
# http://localhost:8000/ を開く
```

GitHub Pages を有効にすれば、そのまま公開することもできます。
