#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Text on a picture for the plugins (shared/plugin-ocr.js, capability `screen`): PaddleOCR
# (https://github.com/PaddlePaddle/PaddleOCR), on any computer where it's installed, kept running so its models
# load once, JSON lines both ways:
#   {"id": n, "cmd": "info"} -> {"id": n, "ok": true, "gpu": bool, "gpu_name": "...", "gpu_mem_mb": n, "device": the default}
#   {"id": n, "cmd": "ocr", "path": "...png", "lang": "es", "device": "gpu" | "cpu" | ""} ->
#   {"id": n, "ok": true, "language": "es", "device": "gpu:0" | "cpu", "lines": [{"text", "score",
#     "x", "y", "w", "h",            the line's box (PaddleOCR's rec_boxes: x1, y1, x2, y2), in the picture's pixels
#     "poly": [[x, y] × 4],         its quadrilateral (rec_polys: top left, top right, bottom right, bottom left),
#                                   which follows rotated or slanted text
#     "words": [{"text", "x", "y", "w", "h", "poly"?}]}]}   word boxes when PaddleOCR gives them (return_word_box)
# Run by shared/plugin-ocr.js with the Python that has PaddleOCR (shared/plugin-ocr.js paddlePython), with -I.
# Without PaddleOCR it says so ({"event": "unavailable"}) and exits. The models are PaddleOCR's own,
# downloaded by it at first use.
# Where: a CUDA GPU when PaddlePaddle's GPU build sees one (TWINDESK_PADDLEOCR_DEVICE: gpu:0 | cpu to choose),
# with the server detection model; else the CPU with the mobile one (TWINDESK_PADDLEOCR_DET: another model).
import json
import os
import sys

os.environ.setdefault('PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK', 'True')  # no network check at every start
try:
    from paddleocr import PaddleOCR
except Exception as e:  # noqa: BLE001
    print(json.dumps({'event': 'unavailable', 'why': 'PaddleOCR isn’t installed for this Python (%s)' % str(e)[:200]}), flush=True)
    sys.exit(3)

engines = {}
onednn = [True]  # PaddlePaddle 3.3's oneDNN kernels fail on CPU ("ConvertPirAttribute2RuntimeAttribute"): off then


def gpu():
    try:
        import paddle
        if paddle.is_compiled_with_cuda() and paddle.device.cuda.device_count() > 0:
            return paddle.device.cuda.get_device_name(0) or 'GPU'
    except Exception:  # noqa: BLE001
        pass
    return ''


GPU = gpu()


def gpu_mem():
    try:
        import paddle
        return int(paddle.device.cuda.get_device_properties(0).total_memory // (1024 * 1024)) if GPU else 0
    except Exception:  # noqa: BLE001
        return 0
DEVICE = os.environ.get('TWINDESK_PADDLEOCR_DEVICE', '') or ('gpu:0' if GPU else 'cpu')


def engine(lang, dev):
    if (lang, dev) not in engines:
        det = os.environ.get('TWINDESK_PADDLEOCR_DET') or ('PP-OCRv5_server_det' if dev.startswith('gpu') else 'PP-OCRv5_mobile_det')
        engines[(lang, dev)] = PaddleOCR(lang=lang, device=dev, text_detection_model_name=det, use_doc_orientation_classify=False,
                                         use_doc_unwarping=False, use_textline_orientation=False, return_word_box=True,
                                         enable_mkldnn=onednn[0])
    return engines[(lang, dev)]


def predict(lang, dev, path):
    try:
        return list(engine(lang, dev).predict(path))
    except NotImplementedError as e:
        if 'ConvertPirAttribute' not in str(e) or not onednn[0]:
            raise
        onednn[0] = False  # once, for every language from now on
        engines.clear()
        return list(engine(lang, dev).predict(path))


def plain(v):
    return v.tolist() if hasattr(v, 'tolist') else v


def box_of(points):
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return {'x': int(round(min(xs))), 'y': int(round(min(ys))), 'w': int(round(max(xs) - min(xs))), 'h': int(round(max(ys) - min(ys)))}


def read(c):
    path = str(c.get('path') or '')
    if not os.path.isfile(path):
        raise Exception('no picture')
    lang = str(c.get('lang') or 'en')
    want = str(c.get('device') or '')
    if want.startswith('gpu') and not GPU:
        raise Exception('no GPU here')
    dev = 'gpu:0' if want.startswith('gpu') else 'cpu' if want == 'cpu' else DEVICE
    try:
        results = predict(lang, dev, path)
    except NotImplementedError:
        raise
    except Exception:  # noqa: BLE001 (a language PaddleOCR doesn't have: its English)
        if lang == 'en':
            raise
        lang = 'en'
        results = predict(lang, dev, path)
    lines = []
    width = height = None
    for res in results:
        r = res.json.get('res', res.json) if hasattr(res, 'json') and isinstance(res.json, dict) else dict(res)
        texts = plain(r.get('rec_texts') or [])
        scores = plain(r.get('rec_scores') or [])
        polys = [plain(p) for p in (r.get('rec_polys') or [])]
        boxes = plain(r.get('rec_boxes') if r.get('rec_boxes') is not None else [])
        wtexts = r.get('text_word') or []
        wboxes = r.get('text_word_boxes') or []
        shape = r.get('input_img_shape') or (r.get('doc_preprocessor_res') or {}).get('output_img_shape')
        if shape:
            height, width = int(shape[0]), int(shape[1])
        for i, text in enumerate(texts):
            if not str(text).strip():
                continue
            poly = [[int(round(x)), int(round(y))] for x, y in polys[i]] if i < len(polys) else None
            if i < len(boxes) and len(boxes[i]) == 4:
                x1, y1, x2, y2 = boxes[i]
                b = {'x': int(round(x1)), 'y': int(round(y1)), 'w': int(round(x2 - x1)), 'h': int(round(y2 - y1))}
            elif poly:
                b = box_of(poly)
            else:
                continue
            line = dict(text=str(text), score=round(float(scores[i]), 3) if i < len(scores) else None, **b)
            if poly:
                line['poly'] = poly
            words = []
            if i < len(wtexts) and i < len(wboxes):
                for wt, wb in zip(plain(wtexts[i]), plain(wboxes[i])):
                    if not str(wt).strip():
                        continue
                    wb = plain(wb)
                    if len(wb) == 4 and not isinstance(wb[0], (list, tuple)):  # x1, y1, x2, y2
                        words.append({'text': str(wt), 'x': int(round(wb[0])), 'y': int(round(wb[1])), 'w': int(round(wb[2] - wb[0])), 'h': int(round(wb[3] - wb[1]))})
                    elif len(wb) >= 4:  # a quadrilateral
                        q = [[int(round(x)), int(round(y))] for x, y in wb[:4]]
                        words.append(dict(text=str(wt), poly=q, **box_of(q)))
            line['words'] = words
            lines.append(line)
    out = {'language': lang, 'device': dev, 'lines': lines}
    if width:
        out.update(width=width, height=height)
    return out


def main():
    print(json.dumps({'event': 'ready'}), flush=True)
    for raw in sys.stdin:
        try:
            c = json.loads(raw)
        except Exception:  # noqa: BLE001
            continue
        rid = c.get('id')
        try:
            if c.get('cmd') == 'info':
                r = {'gpu': bool(GPU), 'gpu_name': GPU, 'gpu_mem_mb': gpu_mem(), 'device': DEVICE}
            elif c.get('cmd') == 'ocr':
                r = read(c)
            else:
                raise Exception('unknown command')
            r.update(id=rid, ok=True)
        except Exception as e:  # noqa: BLE001
            r = {'id': rid, 'ok': False, 'error': str(e)[:300]}
        print(json.dumps(r), flush=True)


if __name__ == '__main__':
    main()
