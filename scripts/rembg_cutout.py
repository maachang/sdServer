#!/usr/bin/env python3
"""
rembg_cutout.py

AI 切り抜きモデル (BiRefNet / rembg) による背景除去ツール。
背景の色や種類に依存せず、被写体の形から切り抜くため、背景色が被写体へ混ざる影響を受けない。
（マゼンタ背景の画像でも、通常の背景の画像でも、すでに作成済みの画像でも使える）

実行: scripts/rembg_venv/bin/python scripts/rembg_cutout.py 入力.png -o 出力.png
モデルは環境変数 U2NET_HOME 配下 (data/rembg) から読み込む。

終了コード: 0=成功 / 3=すでに透過済みの画像（処理すると壊れるため処理しない）
"""
import sys
import argparse
import numpy as np
from PIL import Image

# 重いライブラリ（scipy / rembg / onnxruntime）は、透過済み画像の判定より後に読み込む（load_heavy_modules）。
# 透過済みの画像を拒否するだけなのに、読み込みで数秒待たされてからエラーになるのを避けるため。
ndimage = None
remove = None
new_session = None
bleed = None


def load_heavy_modules():
    global ndimage, remove, new_session, bleed
    from scipy import ndimage as _ndimage
    from rembg import remove as _remove, new_session as _new_session
    from bleed_transparent_rgb import bleed as _bleed
    ndimage, remove, new_session, bleed = _ndimage, _remove, _new_session, _bleed


MODEL_NAME = 'birefnet-general-lite'

# 最大の塊に対する面積比がこの値未満の、離れた小さな塊はゴミ（背景のモヤ等の誤検出）として透明にする
MIN_COMPONENT_RATIO = 0.10


def remove_small_components(rgba):
    """アルファの連結成分のうち、最大の塊の MIN_COMPONENT_RATIO 未満の塊を透明にする"""
    mask = rgba[:, :, 3] > 16
    labels, n = ndimage.label(mask, structure=np.ones((3, 3)))
    if n <= 1:
        return rgba
    sizes = ndimage.sum(mask, labels, range(1, n + 1))
    keep = np.concatenate(([False], sizes >= sizes.max() * MIN_COMPONENT_RATIO))
    # 小さな塊を消す（縁の微弱なアルファも巻き込むため膨張させる。残す塊の画素は除外）
    mask_keep = keep[labels]
    drop = ndimage.binary_dilation(mask & ~mask_keep, iterations=2) & ~mask_keep
    rgba = rgba.copy()
    rgba[drop, 3] = 0
    return rgba


# 端に接する塊のうち、白に近い画素(各チャンネルの最小値がこの値以上)がこの割合以上なら、背景の誤検出として透明にする
# ※ 0.5 だと白い被写体（画像542: 雪の中の白い花で白画素63%）まで消えて全部透明になるため、ほぼ全体が白い塊だけを対象にする
#   （既存のクリーン出力6枚の実測: 端に接する塊の白割合は 0〜0.03 と 0.63(画像542)。誤検出の背景は全体がほぼ白）
EDGE_WHITE_MIN = 200
EDGE_WHITE_RATIO = 0.9


def remove_edge_white_components(rgba):
    """画像の端に接し、ほぼ白い塊（クリーン出力の白背景の誤検出）を透明にする"""
    mask = rgba[:, :, 3] > 16
    labels, n = ndimage.label(mask, structure=np.ones((3, 3)))
    if n == 0:
        return rgba
    border = np.unique(np.concatenate((labels[0], labels[-1], labels[:, 0], labels[:, -1])))
    whitish = rgba[:, :, :3].min(axis=2) >= EDGE_WHITE_MIN
    rgba = rgba.copy()
    for lab in border:
        if lab == 0:
            continue
        comp = labels == lab
        if whitish[comp].mean() >= EDGE_WHITE_RATIO:
            rgba[ndimage.binary_dilation(comp, iterations=2) & (labels != lab) & ~mask | comp, 3] = 0
    return rgba


# 元画像で「ほぼ白」とみなす基準（各チャンネルの最小値がこの値以上）
BORDER_WHITE_MIN = 235


# 端とのつながりを判定する前に、白い領域を縮める幅（画像の短辺に対する比率。512px なら 8px）
# ※ 白い服（画像371・214・213・352）は背景と境目で白がつながるため、縮めずに端からたどると服の白い部分まで消える。
#   縮めて細い接触部を切ってから端につなげ、元の大きさへ戻すことで、服は残し広い白背景だけを除去する。
#   既存10枚の実測: 0(現行)→1.3〜1.7% の消失が 5px で0.3〜0.7%、8px で0.2〜0.5% に減り、それ以外の画像は 0〜12px で結果が変わらなかった
BORDER_WHITE_ERODE_RATIO = 8 / 512


def remove_border_white_background(rgba, src_rgb):
    """元画像で、画像の端から「ほぼ白」だけでつながっている領域を背景として透明にする（クリーン出力のみ）

    モデルが白い背景を被写体と誤検出して不透明のまま残すことがある（画像263: 左上〜上辺・左辺の白）ため、
    クリーン出力の前提（白い単色背景）を使って、モデルの出力に関係なく確実に取り除く。
    端につながっていない白（被写体の内側の白い部分）は対象外。

    白い被写体（白い服など）が背景と細くつながって一緒に消えないよう、白い領域を縮めてから端とのつながりを判定し、
    その結果を白い領域の範囲内で元の大きさへ戻す。
    """
    whitish = src_rgb.min(axis=2) >= BORDER_WHITE_MIN
    r = max(1, round(min(whitish.shape) * BORDER_WHITE_ERODE_RATIO))
    # 画像の端自体は縮めない（border_value=1）。端の白から判定を始めるため
    core = ndimage.binary_erosion(whitish, iterations=r, border_value=1)
    labels, n = ndimage.label(core)
    if n == 0:
        return rgba
    border = np.unique(np.concatenate((labels[0], labels[-1], labels[:, 0], labels[:, -1])))
    border = border[border != 0]
    if border.size == 0:
        return rgba
    region = ndimage.binary_dilation(np.isin(labels, border), iterations=r, mask=whitish)
    rgba = rgba.copy()
    rgba[region, 3] = 0
    return rgba


# 「白い被写体」とみなす基準: モデルが被写体とした画素のうち、白に近い画素(各チャンネル最小値がWHITE_SUBJECT_MIN以上)の割合
# ※ 白い被写体（白い服・白い馬・白い花）は、色では白い背景と区別できず、白を背景として消す後処理が被写体まで消してしまう。
#   モデル出力自体は正しいため、白い被写体と判定したら、その後処理を省略する（既存の実測: 白い被写体6枚は18.8〜59.9%、正常な画像は 0〜2.2%）
WHITE_SUBJECT_MIN = 200
WHITE_SUBJECT_RATIO = 0.10
# 白い被写体のとき、余白を何倍にして再実行するか（短辺の20% → 30%）
WHITE_SUBJECT_PAD_SCALE = 1.5


def is_white_subject(rgba, src_rgb):
    """モデルが被写体とした部分に、白に近い画素が一定割合以上あるか（白い被写体か）を判定"""
    subject = rgba[:, :, 3] > 16
    if not subject.any():
        return False
    return (src_rgb.min(axis=2)[subject] >= WHITE_SUBJECT_MIN).mean() >= WHITE_SUBJECT_RATIO


def main():
    parser = argparse.ArgumentParser(description="BiRefNet background removal")
    parser.add_argument("input", help="Path to input image")
    parser.add_argument("-o", "--output", required=True, help="Path to output PNG")
    parser.add_argument("--pad", type=int, default=0,
                        help="四方に足す白い余白の幅(px)。被写体が画像の端に接していても切り抜けるようにする（処理後に元の大きさへ戻す）")
    args = parser.parse_args()

    src_img = Image.open(args.input)

    # 透過済みの画像（実際に透明な画素が一定割合以上ある）は、透明部が不透明な色で埋まって壊れるため処理しない
    #   ※ SD サーバーの出力は RGBA でも実際には不透明なことがあるため、アルファの有無ではなく透明画素の割合で判定する
    if src_img.mode in ('RGBA', 'LA') or 'transparency' in src_img.info:
        alpha_arr = np.array(src_img.convert('RGBA'))[:, :, 3]
        if (alpha_arr < 128).mean() >= 0.005:
            sys.stderr.write("ALREADY_TRANSPARENT\n")
            sys.exit(3)

    load_heavy_modules()
    session = new_session(MODEL_NAME)
    rgb = src_img.convert('RGB')
    pad = max(0, args.pad)

    def run_model(pad_px):
        img = rgb
        if pad_px > 0:
            # 四方に白の余白を足してから処理する（被写体が画像の端まで続くと、モデルが輪郭を捉えられず誤って透過するため）
            img = Image.new('RGB', (rgb.width + pad_px * 2, rgb.height + pad_px * 2), (255, 255, 255))
            img.paste(rgb, (pad_px, pad_px))
        res = remove(img, session=session)
        if pad_px > 0:
            # 足した余白を取り除いて元の大きさに戻す
            res = res.crop((pad_px, pad_px, res.width - pad_px, res.height - pad_px))
        return res

    out = run_model(pad)

    # 完全透明部の RGB を近傍の不透明色で埋める（縮小時に元の背景色が輪郭へ混ざるのを防ぐ）
    arr = np.array(out.convert('RGBA'))
    if pad > 0:
        # クリーン出力（白背景）の場合のみ、端につながる白い背景を確実に除去し、
        # さらに端に接する白い塊（背景の誤検出）を除去
        src_rgb = np.array(src_img.convert('RGB'))
        if is_white_subject(arr, src_rgb):
            # 白い被写体: 白を背景として消す後処理を省略し、モデル出力を使う（呼び出し側へ通知）
            sys.stderr.write("WHITE_SUBJECT_MODE\n")
            # 白い被写体は白背景と溶け合ってモデルが欠けた出力を返しやすく、余白幅でも結果が変わる（画像668: 短辺の20%で白目が欠け、30%で正常）。
            # そのため余白を広げて再実行し、その結果を使う
            arr = np.array(run_model(round(pad * WHITE_SUBJECT_PAD_SCALE)).convert('RGBA'))
        else:
            arr = remove_border_white_background(arr, src_rgb)
            arr = remove_edge_white_components(arr)
    out = Image.fromarray(bleed(remove_small_components(arr)))
    out.save(args.output, format='PNG')


if __name__ == "__main__":
    main()
